-- 생산실적과 완료 시 폐기한 봉투를 한 번에 기록한다. 기존 수불을 보정하지 않는다.
create function public.finish_work_with_scrap(
  p_order_id uuid,p_good numeric,p_ng numeric,p_ng_type text,p_input_kg numeric,
  p_worker_id uuid,p_idempotency text,p_material_id uuid,p_extra numeric,
  p_direct boolean,p_ng_label text
) returns jsonb language plpgsql security invoker set search_path=pg_catalog,public,extensions
as $fw7$
declare
  src public.momos_orders%rowtype;
  o public.momos_orders%rowtype;
  k text := 'fw7:'||p_idempotency;
  req text := md5(jsonb_build_array(p_order_id,p_good,p_ng,p_ng_type,p_input_kg,p_worker_id,
                                   p_material_id,p_extra,p_direct,p_ng_label)::text);
  prev jsonb;
  r jsonb;
  b jsonb;
  before_ng numeric;
  deducted numeric := 0;
  net numeric;
  memo text;
  first_ng numeric;
  idx int;
  qty numeric;
  key7 text;
begin
  if p_order_id is null or p_material_id is null or nullif(btrim(p_idempotency),'') is null
     or p_direct is null or p_good is null or p_good<=0 or p_ng is null or p_extra is null
     or p_ng+p_extra<=0 or exists(select 1 from unnest(array[p_good,p_ng,p_extra]) as x(n)
       where n<0 or n<>trunc(n) or n::text in ('NaN','Infinity','-Infinity')) then
    return jsonb_build_object('ok',false,'code','bad_qty','message','양품과 부적합, 폐기 봉투 수량을 확인하세요.');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(k,0));
  -- 동일 번호에 다른 입력이 섞이면 기존 결과로 안내하지 않는다.
  if exists (select 1 from public.momos_idempotency_keys d
       where d.key like 'fw7:'||md5(p_idempotency)||':%' and d.key not in
       ('fw7:'||md5(p_idempotency)||':'||req,'fw7:'||md5(p_idempotency)||':'||req||':d',
        'fw7:'||md5(p_idempotency)||':'||req||':f')) then
    return jsonb_build_object('ok',false,'code','idem_mismatch','message','처음 입력한 폐기 수량 또는 작업 정보와 다릅니다.');
  end if;
  k := 'fw7:'||md5(p_idempotency)||':'||req;
  if public.idem_hit(case when p_direct then k else k||':d' end) is not null then
    return jsonb_build_object('ok',false,'code','idem_mismatch','message','완료 요청이 달라졌습니다. 지시 상태를 확인하세요.');
  end if;
  select * into src from public.momos_orders where id=p_order_id;
  if not found or nullif(btrim(src.order_no),'') is null or coalesce(src.machine,'') ~* '이카|ica'
     or not exists(select 1 from public.momos_products p join public.momos_materials m
                   on m.id=p_material_id and m.active is not false and m.kind in ('봉투','풀패키지')
                   where p.id=src.product_id and p.ica is not true
                     and m.id::text=any(public._lot_allowed_mats(p.id))) then
    return jsonb_build_object('ok',false,'code','invalid_bag','message','지시번호와 폐기할 봉투 연결을 확인하세요.');
  end if;
  begin
    if p_direct then
      r := public.finish_work_direct(p_order_id,p_good,p_ng,p_ng_type,p_input_kg,p_worker_id,k);
    else
      r := public.finish_work(p_order_id,p_good,p_ng,p_ng_type,p_input_kg,p_worker_id,k);
    end if;
    if r->'ok' is distinct from 'true'::jsonb then raise sqlstate 'P7102'; end if;
  exception when sqlstate 'P7102' then
    return coalesce(r,jsonb_build_object('ok',false,'message','완료 결과가 없어 저장을 취소했습니다.'));
  end;
  select * into o from public.momos_orders where id=p_order_id;
  if not found or o.log_id is null or o.log_id is distinct from (r->>'log_id')::uuid
     or o.product_id is distinct from src.product_id or o.order_no is distinct from src.order_no
     or coalesce(o.machine,'') ~* '이카|ica' or o.status not in ('생산완료','검수완료','출고완료')
     or (r->>'qty_done')::numeric is distinct from p_good or (r->>'qty_ng')::numeric is distinct from p_ng then
    raise exception '작업지시나 실적이 변경되었습니다. 중복 처리를 중단했습니다.';
  end if;
  -- 부적합은 완료 취소 뒤 재입력될 수 있으므로 동일 지시에서 이미 차감한 순수량을 제외한다.
  select greatest(0,-coalesce(sum(mv.qty),0)) into before_ng from public.momos_material_moves mv
  where ref=o.order_no and kind='폐기' and (note like '봉투 로스 · 부적합%' or note like '봉투 로스 취소 · 부적합%');
  first_ng := greatest(0,p_ng-before_ng);
  memo := btrim(o.order_no||' '||coalesce(o.product_name,''));
  for idx in 1..2 loop
    qty := case when idx=1 then first_ng else p_extra end;
    key7 := 'scrap:'||idx::text||':'||k||':'||req;
    if r->>'replayed'='true' then
      prev := public.idem_hit(key7);
      if (idx=2 and p_extra>0 and (prev->>'qty')::numeric is distinct from p_extra)
         or (idx=1 and p_ng>0 and before_ng<p_ng) then
        raise exception '이전 완료 결과와 폐기 봉투 기록이 일치하지 않습니다. 이력을 확인하세요.';
      end if;
      deducted := deducted+coalesce((prev->>'qty')::numeric,0);
      continue;
    end if;
    if qty<=0 then continue; end if;
    b := public.bag_loss_ex(p_material_id,qty,
      case when idx=1 then btrim('부적합 '||coalesce(p_ng_label,p_ng_type,'')) else '봉투만 폐기' end,
      memo,o.order_no,o.id,false,key7);
    if b->'ok' is distinct from 'true'::jsonb or b->>'replayed'='true'
       or (b->>'qty')::numeric is distinct from qty then
      raise exception '폐기 봉투를 기록하지 못해 생산 완료를 취소했습니다.';
    end if;
    deducted := deducted+qty;
  end loop;
  select stock into net from public.momos_materials where id=p_material_id;
  if r->>'replayed' is distinct from 'true' and (p_direct or src.status='대기') and net<0 then
    raise exception 'bag_short: 양품과 폐기 봉투를 합하면 봉투 재고가 부족합니다. 시작과 완료를 취소했습니다.';
  end if;
  return r||jsonb_build_object('bag',deducted,'bag_after',net);
end
$fw7$;

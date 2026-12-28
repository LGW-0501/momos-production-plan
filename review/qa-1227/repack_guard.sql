-- 등록과 봉투 수불은 하나의 트랜잭션이다. 기존 화면이 사용 중인 함수와 수불 자료는 그대로 둔다.
create function public.record_repack_with_bag(
  p_action text, p_material_id uuid, p_product_id uuid, p_qty numeric,
  p_idempotency text, p_details jsonb, p_order_id uuid default null
) returns jsonb
language plpgsql security invoker
set search_path=pg_catalog, public, extensions
as $pack$
declare
  k text;
  bag_key text;
  item public.momos_products%rowtype;
  src public.momos_orders%rowtype;
  dst public.momos_orders%rowtype;
  n numeric := (p_details->>'expected_qty')::numeric;
  result jsonb;
  movement jsonb;
  ref text;
  title text;
  why text;
  use_bag boolean := false;
  tid uuid;
begin
  if p_idempotency is null or btrim(p_idempotency)='' or p_qty is null or p_qty<=0
     or p_qty<>trunc(p_qty) or p_qty::text in ('NaN','Infinity','-Infinity')
     or p_action is null or p_action not in ('quality','resubmit','rework') or p_details is null
     or jsonb_typeof(p_details)<>'object' then
    return jsonb_build_object('ok',false,'code','invalid_pack','message','작업과 재포장 수량을 다시 확인하세요.');
  end if;
  k := 'pack5:' || p_action || ':' || p_idempotency;
  -- 같은 작업 키로 바뀐 수량·봉투를 제출해도 최초 저장 두 건과 일치해야 한다.
  bag_key := 'bag:' || k || ':' || md5(jsonb_build_array(p_material_id,p_product_id,p_qty,p_details,p_order_id)::text);
  perform pg_advisory_xact_lock(hashtextextended(k,0));
  select * into item from public.momos_products where id=p_product_id;
  if not found or item.ica is true or not exists (
    select 1 from public.momos_materials m where m.id=p_material_id and m.active is not false
      and m.kind in ('봉투','풀패키지') and m.id::text=any(public._lot_allowed_mats(item.id))
  ) then
    return jsonb_build_object('ok',false,'code','invalid_bag','message','품목에 연결된 사용 가능 봉투를 확인하세요. 등록하지 않았습니다.');
  end if;
  if p_action='rework' then
    if p_order_id is not null or coalesce(p_details->>'kind','') not in ('재포장','소분')
       or nullif(btrim(p_details->>'serial'),'') is null then
      return jsonb_build_object('ok',false,'code','bad_rework','message','재작업 구분과 일련번호를 확인하세요.');
    end if;
    result := public.do_rework(item.id,p_qty,p_details->>'kind',p_details->>'serial',p_details->'inputs',
       p_details->>'lot',p_details->>'note',(p_details->>'date')::date,k);
    if (result->>'ok') is distinct from 'true' then return result; end if;
    if result->>'serial' is distinct from p_details->>'serial' then raise exception '재작업 일련번호가 달라 저장을 중단했습니다.'; end if;
    ref := 'bl:rw:' || (result->>'serial');
    title := (result->>'serial') || ' ' || coalesce(item.name,'');
    why := '재작업(' || (p_details->>'kind') || ')';
    use_bag := p_details->>'kind'='소분';
  else
    if p_order_id is null or n is null or n<p_qty or n<>trunc(n) then
      return jsonb_build_object('ok',false,'code','bad_order','message','작업지시 수량을 다시 확인하세요.');
    end if;
    if p_action='quality' then
      result := public.repack_to_qc(p_order_id,p_qty,p_details->>'why',p_details->>'user_name',k);
    else
      result := public.resubmit_qc(p_order_id,p_details->>'note',p_details->>'user_name',k,p_qty,
                                   p_details->>'rest_action',p_details->>'merged_batch');
    end if;
    if (result->>'ok') is distinct from 'true' then return result; end if;
    tid := case when p_action='quality' then (result->>'target_id')::uuid else p_order_id end;
    -- 지시 잠금 완료 후 실제 분할 지시와 수량을 확인한다. 불일치 예외는 선행 등록도 되돌린다.
    select * into src from public.momos_orders where id=p_order_id;
    select * into dst from public.momos_orders where id=tid;
    if src.product_id is distinct from item.id or dst.product_id is distinct from item.id
       or coalesce(src.machine,'') ~* '이카|ica' or coalesce(dst.machine,'') ~* '이카|ica'
       or (tid<>p_order_id and dst.split_from is distinct from p_order_id)
       or (result->>'qty')::numeric is distinct from p_qty then
      raise exception '재포장 대상이 변경되었습니다. 주문과 봉투를 다시 확인하세요.';
    end if;
    if (result->>'replayed') is distinct from 'true' and
      (case when p_action='resubmit' then p_qty+(result->>'rest')::numeric
            when tid<>p_order_id then src.qty_done+dst.qty_done else dst.qty_done end is distinct from n
       or dst.qty_done is distinct from (case when p_action='quality' and tid=p_order_id then n else p_qty end)) then
       raise exception '작업지시 수량이 변경되어 등록을 취소했습니다. 수량을 다시 확인하세요.';
    end if;
    ref := coalesce(dst.order_no,'');
    title := btrim(ref || ' ' || coalesce(dst.product_name,item.name,''));
    why := '반려 재포장';
  end if;
  -- 두 처리 모두 처음이거나, 두 처리 모두 같은 요청의 재응답이어야 한다.
  movement := public.bag_loss_ex(p_material_id,p_qty,why,title,ref,tid,use_bag,bag_key);
  if movement->>'ok' is distinct from 'true' or (movement->>'qty')::numeric is distinct from p_qty then
    raise exception '봉투 수불을 저장하지 못해 등록도 취소했습니다. %', coalesce(movement->>'message','봉투와 작업 내역을 확인하세요.');
  end if;
  if coalesce(result->>'replayed','false')<>coalesce(movement->>'replayed','false') then
    raise exception '기존 요청과 봉투 기록이 일치하지 않습니다. 중복 등록을 중단했습니다.';
  end if;
  return result || jsonb_build_object('bag',p_qty,'bag_ref',ref);
end
$pack$;

-- 라벨 완료와 해당 작업의 폐기 봉투만 같은 트랜잭션으로 처리한다.
create function public.finish_label_with_bag(
  p_task_id uuid, p_done numeric, p_ng numeric, p_material_id uuid, p_bag_qty numeric,
  p_worker_id uuid, p_idempotency text
) returns jsonb language plpgsql security invoker set search_path=pg_catalog, public, extensions
as $done$
declare
  k text := 'label6:done:' || p_idempotency;
  bk text;
  t public.momos_material_tasks%rowtype;
  r jsonb;
  b jsonb;
begin
  if nullif(btrim(p_idempotency),'') is null or p_task_id is null or p_material_id is null
     or p_bag_qty is null or p_bag_qty<=0 or p_done is null or p_ng is null
     or exists (select 1 from unnest(array[p_done,p_ng,p_bag_qty]) as num(v)
                where v<0 or v<>trunc(v) or v::text in ('NaN','Infinity','-Infinity')) then
    return jsonb_build_object('ok',false,'code','invalid_qty','message','작업과 라벨·폐기 봉투 수량을 확인하세요.');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('label6:' || p_task_id::text,0));
  bk := 'bag:' || k || ':' || md5(jsonb_build_array(p_task_id,p_done,p_ng,p_material_id,p_bag_qty,p_worker_id)::text);
  -- 하위 처리 거절 시 선점한 요청 키도 함께 해제한다.
  begin
    r := public.finish_material_task(p_task_id,p_done,p_ng,p_worker_id,k);
    if r->>'ok' is distinct from 'true' then raise sqlstate 'P6101'; end if;
  exception when sqlstate 'P6101' then
    return coalesce(r,jsonb_build_object('ok',false,'message','작업 상태를 확인하세요.'));
  end;
  select * into t from public.momos_material_tasks where id=p_task_id;
  if not found or coalesce(t.task_type,'label')<>'label' or t.material_id=p_material_id
     or not exists (select 1 from public.momos_materials where id=t.material_id)
     or not exists (select 1 from public.momos_products p join public.momos_materials m
                      on m.id=p_material_id and m.id::text=any(public._lot_allowed_mats(p.id))
                    where p.id=t.product_id and p.ica is not true and m.active is not false
                      and m.kind in ('봉투','풀패키지'))
     or (r->>'used')::numeric is distinct from p_done+p_ng then
    raise exception '작업 품목과 봉투 연결이 달라 라벨 완료와 봉투 차감을 중단했습니다.';
  end if;
  b := public.bag_loss_ex(p_material_id,p_bag_qty,'라벨 작업',coalesce(t.product_name,''),
                          'bl:mt:'||p_task_id::text,null,false,bk);
  if b->>'ok' is distinct from 'true' or (b->>'qty')::numeric is distinct from p_bag_qty
     or coalesce(b->>'replayed','false')<>coalesce(r->>'replayed','false') then
    raise exception '폐기 봉투와 라벨 작업 결과가 일치하지 않아 저장을 취소했습니다.';
  end if;
  return r || jsonb_build_object('bag',p_bag_qty);
end
$done$;

-- 취소하는 회차의 완료 시각을 실제 반환 이력과 대조한다. 다른 회차는 복원 대상에서 뺀다.
create function public.revert_label_with_bag(
  p_task_id uuid, p_worker_id uuid, p_idempotency text, p_expected_end timestamptz
) returns jsonb language plpgsql security invoker set search_path=pg_catalog, public, extensions
as $back$
declare
  k text := 'label6:back:' || p_idempotency;
  link text := 'bl:mt:' || p_task_id::text;
  h public.momos_material_task_reverts%rowtype;
  x record;
  r jsonb;
  b jsonb;
  returned numeric := 0;
  ids uuid[] := '{}';
begin
  if p_task_id is null or (p_expected_end is not null and not isfinite(p_expected_end)) or nullif(btrim(p_idempotency),'') is null then
    return jsonb_build_object('ok',false,'code','bad_task','message','완료한 작업을 다시 확인하세요.');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('label6:' || p_task_id::text,0));
  -- 하위 처리 거절 시 선점한 요청 키도 함께 해제한다.
  begin
    r := public.revert_material_task(p_task_id,p_worker_id,k);
    if r->>'ok' is distinct from 'true' then raise sqlstate 'P6101'; end if;
  exception when sqlstate 'P6101' then
    return coalesce(r,jsonb_build_object('ok',false,'message','작업 상태를 확인하세요.'));
  end;
  select * into h from public.momos_material_task_reverts where id=(r->>'revert_id')::uuid;
  if not found or h.reverted_by is distinct from auth.uid() or h.task_id is distinct from p_task_id or h.task_type is distinct from 'label'
     or h.done_at is distinct from p_expected_end or h.reverted_at is null
     or (p_expected_end is null and coalesce(h.returned_qty,0)<>0)
     or (coalesce(h.returned_qty,0)>0 and not exists (select 1 from public.momos_materials where id=h.material_id)) then
    raise exception '완료 내역이 달라 취소를 중단했습니다. 해당 작업을 새로 확인하세요.';
  end if;
  if p_expected_end is null then
    return r || jsonb_build_object('bag',0,'bag_ids',ids);
  end if;
  if r->>'replayed'='true' then
    -- 같은 시각에 따로 복원된 수불을 이번 취소 결과로 표시하지 않는다.
    for x in select distinct material_id from public.momos_material_moves
             where ref=link and at=h.reverted_at and kind='폐기' and qty>0
               and note like '봉투 로스 취소 · 라벨 작업%' order by material_id
    loop
      b := public.idem_hit('bag:'||k||':'||x.material_id::text);
      if b->>'ok'='true' and (b->>'qty')::numeric<0 then
        returned := returned-(b->>'qty')::numeric;
        ids := array_append(ids,x.material_id);
      end if;
    end loop;
  else
    for x in select material_id,sum(qty) as net from public.momos_material_moves
             where ref=link and at>=h.done_at and kind='폐기'
               and (note like '봉투 로스 · 라벨 작업%' or note like '봉투 로스 취소 · 라벨 작업%')
             group by material_id having sum(qty)<0 order by material_id
    loop
      b := public.bag_loss_ex(x.material_id,x.net,'라벨 작업',coalesce(h.product_name,''),link,null,false,
                              'bag:'||k||':'||x.material_id::text);
      if b->>'ok' is distinct from 'true' or b->>'replayed'='true' or (b->>'qty')::numeric is distinct from x.net then
        raise exception '폐기 봉투를 복원할 수 없어 라벨 취소도 중단했습니다.';
      end if;
      returned := returned-x.net;
      ids := array_append(ids,x.material_id);
    end loop;
  end if;
  return r || jsonb_build_object('bag',returned,'bag_ids',ids);
end
$back$;

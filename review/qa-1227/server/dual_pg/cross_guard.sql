-- Preserve the three signatures, permissions and all existing records.
DO $guard31$
declare
  spec record;
  fn regprocedure;
  body0 text;
  ddl text;
  expected text;
begin
  perform pg_advisory_xact_lock(hashtextextended('momos:rework_log_guard_31', 0));
  for spec in select * from (values
    ('public.void_log(uuid,text,text)','126ce5424b413896ce8538050205f5f7',$anchor$  -- 되돌리기 (지우지 않고 반대 수불)$anchor$,$added$  -- 일반 취소/정정은 재작업의 투입과 산출을 한 쌍으로 되돌리지 못한다.
  if l.rework is true or l.source in ('rework','rework_undo')
     or exists (select 1 from public.momos_rework w where w.log_id=l.id) then
    return jsonb_build_object('ok',false,'code','reversal_conflict','message','재작업 산출 실적입니다. 재작업 내역에서 취소해 투입 완제품도 함께 복원하세요.');
  end if;
  if exists (select 1 from public.momos_rework_in i join public.momos_rework w on w.id=i.rework_id
              where i.log_id=l.id and w.cancelled_at is null) then
    return jsonb_build_object('ok',false,'code','reversal_conflict','message','재작업에 투입된 실적입니다. 해당 재작업을 먼저 취소하세요.');
  end if;
$added$),
    ('public.undo_rework(uuid,text,text)','aa5055f0571eb7480f9522b17cd78a9f',$anchor$  perform 1 from public.momos_products where id=w.product_id or id in$anchor$,$added$  -- 산출 실적을 잠근 뒤 기존 취소와 후속 투입을 다시 확인한다.
  if w.log_id is not null then
    perform 1 from public.momos_logs l where l.id=w.log_id for update;
    if not found or not exists (select 1 from public.momos_logs l where l.id=w.log_id
         and l.product_id=w.product_id and l.void_of is null and l.voided_at is null
         and l.status is distinct from 'void' and l.qty_ea=w.qty)
       or exists (select 1 from public.momos_logs v where v.void_of=w.log_id) then
      return jsonb_build_object('ok',false,'code','reversal_conflict','message','산출 실적이나 취소 이력을 대조할 수 없어 재작업 취소를 중단했습니다.');
    end if;
    if exists (select 1 from public.momos_rework_in i join public.momos_rework r on r.id=i.rework_id
                where i.log_id=w.log_id and r.id<>w.id and r.cancelled_at is null) then
      return jsonb_build_object('ok',false,'code','reversal_conflict','message','나중에 이 산출물을 사용한 재작업부터 취소하세요.');
    end if;
  end if;
$added$),
    ('public.do_rework(uuid,numeric,text,text,jsonb,text,text,date,text)','7619523c942088916fb38427a9685559',$anchor$  perform 1 from public.momos_products where id=p_out_product or id in$anchor$,$added$  -- 품목 재고보다 원본 실적을 먼저 잠근다. 실적을 지정하지 않은 투입은 기존 방식대로 처리한다.
  perform 1 from public.momos_logs l where l.id in
    (select nullif(x->>'log_id','')::uuid from jsonb_array_elements(p_inputs) x)
    order by l.id for update;
  if exists (
    select 1 from jsonb_array_elements(p_inputs) x
      left join public.momos_logs l on l.id=nullif(x->>'log_id','')::uuid
    where nullif(x->>'log_id','') is not null and
      (l.id is null or l.product_id is distinct from (x->>'product_id')::uuid
        or l.void_of is not null or l.voided_at is not null or l.status='void'
        or exists (select 1 from public.momos_logs v where v.void_of=l.id))
  ) then
    return jsonb_build_object('ok',false,'code','reversal_conflict','message','원 생산분이 취소되었거나 투입 품목과 맞지 않습니다. 일련번호를 다시 확인하세요.');
  end if;
$added$)
  ) as v(signature,base,anchor,added) loop
    fn:=spec.signature::regprocedure;
    select p.prosrc,pg_get_functiondef(p.oid) into strict body0,ddl from pg_proc p where p.oid=fn;
    if position(spec.added || spec.anchor in body0)>0 and md5(replace(body0,spec.added,''))=spec.base then continue; end if;
    if md5(body0)<>spec.base or cardinality(string_to_array(ddl,spec.anchor))<>2 then
      raise exception 'Original definition changed: %',spec.signature;
    end if;
    expected:=replace(body0,spec.anchor,spec.added || spec.anchor);
    execute replace(ddl,spec.anchor,spec.added || spec.anchor);
    if (select prosrc from pg_proc where oid=fn) is distinct from expected then
      raise exception 'Definition mismatch: %',spec.signature;
    end if;
  end loop;
end
$guard31$;

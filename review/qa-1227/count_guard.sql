-- 제조일별 실사 한 품목의 단계들을 하나의 트랜잭션에서만 적용한다.
create function public.cfe_yard_count_group(
  p_product_id uuid,p_date date,p_expected jsonb,p_steps jsonb,p_user_name text
) returns jsonb language plpgsql security invoker set search_path=pg_catalog,public,extensions
as $count13$
declare
  expected jsonb; actual jsonb; item jsonb; receipt jsonb;
  start_qty numeric; prev_qty numeric; target numeric; observed numeric;
  n int:=0;
  invalid jsonb:=jsonb_build_object('ok',false,'code','count_invalid','message','제조일별 실사 입력을 확인하세요. 반영하지 않았습니다.');
  stale jsonb:=jsonb_build_object('ok',false,'code','count_stale','message','출고장 묶음이나 잔량이 변경됐습니다. 이 품목은 반영하지 않았습니다. 새로고침 후 다시 확인하세요.');
begin
  if not (coalesce(public.may('stock'),false) or coalesce(public.may('qc'),false) or coalesce(public.may('work'),false)) then
    return jsonb_build_object('ok',false,'code','denied','message','재고 실사 권한이 없습니다.');
  end if;
  if p_product_id is null or p_date is null or jsonb_typeof(p_expected) is distinct from 'array'
    or jsonb_typeof(p_steps) is distinct from 'array' or p_steps='[]'::jsonb then return invalid; end if;
  perform pg_advisory_xact_lock(hashtextextended('momos:count-by-date:'||p_product_id::text,0));
  select coalesce(jsonb_agg(x order by x->>'id'),'[]'::jsonb) into expected from jsonb_array_elements(p_expected) x;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'left_qty',left_qty,'mfg_date',mfg_date,
      'serial',serial,'is_buf',is_buf) order by id::text),'[]'::jsonb),coalesce(sum(left_qty),0)
    into actual,start_qty from public.momos_cfe_lots where product_id=p_product_id and left_qty>0;
  if expected is distinct from actual then return stale; end if;
  prev_qty:=start_qty;
  begin
    for item in select value from jsonb_array_elements(p_steps) loop
      if jsonb_typeof(item->'counted') is distinct from 'number' then raise sqlstate 'P7131'; end if;
      target:=(item->>'counted')::numeric;
      if target<0 or target<>trunc(target) or (n>0 and target<=prev_qty)
        or (target<prev_qty and (item->>'mfg' is not null or item->>'serial' is not null))
        or (target>prev_qty and nullif(item->>'mfg','') is null)
        or (item->>'mfg' is not null and (item->>'mfg') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
        then raise sqlstate 'P7131'; end if;
      receipt:=public.cfe_yard_count(p_product_id,target,p_date,(item->>'mfg')::date,item->>'note',p_user_name,item->>'serial');
      if receipt->'ok' is distinct from 'true'::jsonb or (receipt->>'before')::numeric is distinct from prev_qty
        or (receipt->>'after')::numeric is distinct from target then raise sqlstate 'P7132'; end if;
      select coalesce(sum(left_qty),0) into observed from public.momos_cfe_lots where product_id=p_product_id;
      if observed is distinct from target then raise sqlstate 'P7132'; end if;
      prev_qty:=target;
      n:=n+1;
    end loop;
  exception
    when sqlstate 'P7131' or datetime_field_overflow or invalid_datetime_format then return invalid;
    when sqlstate 'P7132' then return stale;
  end;
  return jsonb_build_object('ok',true,'before',start_qty,'after',prev_qty,'steps',n);
end
$count13$;

-- 출고장 묶음. 작업자가 확인한 잔량과 실제 잠긴 행의 잔량이 달라지면 분개까지 되돌린다.
create function public.cfe_lot_out_checked(
  p_lot_id uuid, p_qty numeric, p_kind text, p_date date, p_note text, p_user_name text,
  p_expected_left numeric
) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,public,extensions
as $lot7$
declare
  r jsonb;
  stale jsonb := jsonb_build_object('ok',false,'code','stale_lot','message','묶음 잔량이 바뀌었습니다. 출고·사용 내역과 남은 수량을 다시 확인하세요.');
begin
  if p_lot_id is null or p_kind is null or p_kind not in ('dispatch','use')
     or p_qty is null or p_expected_left is null or p_qty<=0 or p_qty<>trunc(p_qty)
     or p_qty>p_expected_left or p_expected_left::text in ('NaN','Infinity','-Infinity') then
    return jsonb_build_object('ok',false,'code','bad_qty','message','묶음과 수량을 확인하세요.');
  end if;
  -- 기존 함수가 해당 묶음을 잠근 뒤 출고량과 처리 후 잔량을 반환한다.
  begin
    r := public.cfe_lot_out(p_lot_id,p_qty,p_kind,p_date,p_note,p_user_name);
    if r->>'ok'='false' then return r; end if;
    if r->'ok' is distinct from 'true'::jsonb or nullif(r->>'batch_id','') is null
       or (r->>'qty')::numeric is distinct from p_qty
       or (r->>'left')::numeric is distinct from p_expected_left-p_qty then
      raise sqlstate 'P7101';
    end if;
    return r;
  exception when sqlstate 'P7101' then return stale;
  end;
end
$lot7$;

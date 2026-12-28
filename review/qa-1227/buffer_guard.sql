-- 일부 사용한 묶음도 분리량만큼 최초 수량을 옮긴다. 과거 묶음의 값은 그대로 둔다.
do $fix$
declare
  p regprocedure := 'public.cfe_mark_buffer(uuid,numeric,boolean,text)'::regprocedure;
  src text := pg_get_functiondef(p);
  needle text := 'qty = qty - case when qty = left_qty then v_q else 0 end';
begin
  if (select md5(prosrc) from pg_proc where oid=p) <> 'f89b9a9c80e63550a7c23986e5a8d536'
     or cardinality(string_to_array(src,needle))<>2 then
    raise exception '묶음 이동 함수가 변경되어 반영을 중단했습니다.';
  end if;
  execute replace(src,needle,'qty = qty - v_q');
end
$fix$;

-- 요청한 묶음과 잔량을 확인하고, 원래 함수가 행을 잠근 뒤 분리한 결과까지 대조한다.
create function public.cfe_mark_buffer_checked(
  p_lot_id uuid, p_qty numeric, p_buf boolean, p_user_name text,
  p_expected_left numeric, p_shipment_id uuid
) returns jsonb language plpgsql security invoker set search_path=pg_catalog,public,extensions
as $buf9$
declare
  src public.momos_cfe_lots%rowtype;
  dst public.momos_cfe_lots%rowtype;
  r jsonb;
  stale jsonb := jsonb_build_object('ok',false,'code','stale_lot','message','묶음이 변경되었습니다. 여유분과 필요분 잔량을 다시 확인하세요.');
begin
  if p_lot_id is null or p_qty is null or p_expected_left is null or p_buf is null
     or p_qty<>trunc(p_qty) or p_qty<=0 or p_qty>p_expected_left
     or p_expected_left::text in ('NaN','Infinity','-Infinity') then return stale; end if;
  select * into src from public.momos_cfe_lots where id=p_lot_id;
  if not found or src.left_qty is distinct from p_expected_left or src.is_buf is not distinct from p_buf
     or src.shipment_id is distinct from p_shipment_id or src.qty is null or src.qty<src.left_qty then return stale; end if;
  begin
    r := public.cfe_mark_buffer(p_lot_id,p_qty,p_buf,p_user_name);
    if r->'ok'='false'::jsonb then return r; end if;
    if r->'ok' is distinct from 'true'::jsonb or (r->>'moved')::numeric is distinct from p_qty then
      raise sqlstate 'P7103';
    end if;
    select * into dst from public.momos_cfe_lots where id=p_lot_id;
    if not found then
      if src.qty<>p_qty or p_expected_left<>p_qty then raise sqlstate 'P7103'; end if;
    elsif dst.shipment_id is distinct from p_shipment_id or dst.product_id is distinct from src.product_id then
      raise sqlstate 'P7103';
    elsif dst.is_buf is not distinct from p_buf then
      if dst.left_qty is distinct from p_qty or p_expected_left<>p_qty or dst.qty is distinct from src.qty then raise sqlstate 'P7103'; end if;
    elsif dst.left_qty is distinct from p_expected_left-p_qty or dst.qty is distinct from src.qty-p_qty then
      raise sqlstate 'P7103';
    end if;
    return r;
  exception when sqlstate 'P7103' then return stale;
  end;
end
$buf9$;

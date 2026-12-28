-- 기존 화면 요청에도 쓰이는 차감 함수를 유지한다. 현재 화면에서 확인한 구분과 출고 번호까지 대조한다.
create function public.cfe_lot_out_reviewed(
  p_lot_id uuid, p_qty numeric, p_kind text, p_date date, p_note text, p_user_name text,
  p_expected_left numeric, p_is_buf boolean, p_shipment_id uuid
) returns jsonb language plpgsql security invoker set search_path=pg_catalog,public,extensions
as $review11$
declare
  r jsonb;
  stale jsonb := jsonb_build_object('ok',false,'code','stale_lot','message','묶음 구분이나 잔량이 바뀌었습니다. 필요분과 여유분을 다시 확인하세요.');
begin
  if p_is_buf is null then return stale; end if;
  begin
    r := public.cfe_lot_out_checked(p_lot_id,p_qty,p_kind,p_date,p_note,p_user_name,p_expected_left);
    if r->'ok' is distinct from 'true'::jsonb then return r; end if;
    -- 차감 함수가 잠근 행의 구분이 달라졌으면 이 요청의 수불과 감사 기록도 함께 취소한다.
    if not exists (select 1 from public.momos_cfe_lots where id=p_lot_id
        and is_buf=p_is_buf and shipment_id is not distinct from p_shipment_id) then
      raise sqlstate 'P7111';
    end if;
    return r;
  exception when sqlstate 'P7111' then return stale;
  end;
end
$review11$;

-- 두 단말이 같은 제품의 서로 다른 이동을 동시에 완료해도 주문에 필요한 수량은 남긴다.
create function public.cfe_auto_buffer_checked(
  p_shipment_id uuid,p_order_id uuid,p_product_id uuid,p_work_date date,p_log_id uuid,
  p_qty numeric,p_tally numeric,p_lots jsonb,p_user_name text
) returns jsonb language plpgsql security invoker set search_path=pg_catalog,public,extensions
as $auto11$
declare
  stale jsonb := jsonb_build_object('ok',false,'code','review_buffer','message','출고장 이동 내역과 여유분을 확인하세요.');
  actual jsonb; expected jsonb; total numeric; remaining numeric; reserved numeric;
  demand numeric; assigned numeric; goal numeric; moved numeric := 0;
  part numeric; l record; r jsonb;
begin
  if not (coalesce(public.may('ship'),false) or coalesce(public.may('qc'),false))
     or p_work_date is null or p_product_id is null or p_shipment_id is null or p_order_id is null
     or p_qty is null or p_qty<=0 or p_qty<>trunc(p_qty) or p_qty::text in ('NaN','Infinity','-Infinity')
     or p_tally is null or p_tally<0 or p_tally<>trunc(p_tally) or p_tally::text in ('NaN','Infinity','-Infinity')
     or jsonb_typeof(p_lots) is distinct from 'array' then return stale; end if;
  perform pg_advisory_xact_lock(hashtextextended('momos:yard-auto:'||p_product_id::text||':'||(p_work_date-date '2000-01-01')::text,0));
  if not exists (
    select 1 from public.momos_shipments s join public.momos_orders o on o.id=s.order_id
    where s.id=p_shipment_id and s.cancelled_at is null and o.id=p_order_id
      and o.status='출고완료' and o.product_id=p_product_id and s.product_id=p_product_id
      and o.qty_done=p_qty and s.qty=p_qty and o.work_date=p_work_date and o.log_id is not distinct from p_log_id
  ) then return stale; end if;
  select coalesce(sum(t.qty),0) into demand from public.momos_tallies t
    where t.product_id=p_product_id and t.date=p_work_date;
  if demand is distinct from p_tally then return stale; end if;
  select jsonb_agg(x order by x->>'id') into expected from jsonb_array_elements(p_lots) x;
  select jsonb_agg(jsonb_build_object('id',y.id,'qty',y.qty,'left_qty',y.left_qty,'is_buf',y.is_buf) order by y.id::text),
         sum(y.qty),coalesce(sum(y.left_qty) filter(where not y.is_buf),0),coalesce(sum(y.qty) filter(where y.is_buf),0)
    into actual,total,remaining,reserved
    from public.momos_cfe_lots y where y.shipment_id=p_shipment_id and y.src='ship' and y.product_id=p_product_id
      and y.order_id=p_order_id and y.is_buf is not null and y.qty>=y.left_qty and y.left_qty>=0;
  if actual is distinct from expected or total is distinct from p_qty then return stale; end if;
  -- 집계에 먼저 배정된 필요분은 동일 작업일의 유효한 원표별로 한 번만 센다.
  select coalesce(sum(a.used),0) into assigned from (
    select least(coalesce(sum(y.qty) filter(where not y.is_buf),0),
                greatest(0,s.qty-coalesce(sum(y.qty) filter(where y.is_buf),0))) as used
    from public.momos_shipments s join public.momos_orders o on o.id=s.order_id
    join public.momos_cfe_lots y on y.shipment_id=s.id and y.order_id=o.id and y.product_id=s.product_id and y.src='ship'
    where o.product_id=p_product_id and o.work_date=p_work_date and o.status='출고완료'
      and s.product_id=p_product_id and s.cancelled_at is null and o.id<>p_order_id
    group by s.id,s.qty
  ) a;
  goal := least(remaining,greatest(0,p_qty-greatest(0,demand-assigned)-reserved));
  if goal<>trunc(goal) then return stale; end if;
  begin
    for l in select y.id,y.left_qty from public.momos_cfe_lots y
      where y.shipment_id=p_shipment_id and y.order_id=p_order_id and y.product_id=p_product_id
        and y.src='ship' and not y.is_buf and y.left_qty>0 order by y.id loop
      exit when moved=goal;
      part:=least(l.left_qty,goal-moved);
      if not (expected @> jsonb_build_array(jsonb_build_object('id',l.id,'is_buf',false,'left_qty',l.left_qty))) then
        raise sqlstate 'P7112';
      end if;
      r:=public.cfe_mark_buffer_checked(l.id,part,true,p_user_name,l.left_qty,p_shipment_id);
      if r->'ok' is distinct from 'true'::jsonb or (r->>'moved')::numeric is distinct from part then
        raise sqlstate 'P7112';
      end if;
      moved:=moved+part;
    end loop;
    if moved<>goal or (select coalesce(sum(y.qty),0) from public.momos_cfe_lots y
       where y.shipment_id=p_shipment_id and y.is_buf)<>reserved+goal then raise sqlstate 'P7112'; end if;
    return jsonb_build_object('ok',true,'shipment_id',p_shipment_id,'moved',moved);
  exception when sqlstate 'P7112' then return stale;
  end;
end
$auto11$;

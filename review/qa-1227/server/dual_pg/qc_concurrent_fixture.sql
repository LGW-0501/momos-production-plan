-- Local isolated QA only. Synthetic rows and projection, no application secrets or source dumps.
-- Only the shared order lock and six split checks match the candidate. Actual RPCs are not installed.
-- The idempotency argument stays NULL here. Replay is covered separately by the in-memory suite.
CREATE SCHEMA qa_shipcheck;
CREATE TABLE qa_shipcheck.momos_orders(
  id integer PRIMARY KEY, status text, qty_done numeric, ship_split jsonb, pending numeric, ledger numeric, yard numeric
);
CREATE FUNCTION qa_shipcheck.reset() RETURNS void LANGUAGE sql SET search_path=qa_shipcheck,pg_catalog AS $$
  DELETE FROM momos_orders;
  INSERT INTO momos_orders VALUES(1,'생산완료',40,null,null,40,0);
$$;
CREATE FUNCTION qa_shipcheck.state() RETURNS jsonb LANGUAGE sql SET search_path=qa_shipcheck,pg_catalog AS $$
  SELECT jsonb_build_object('done',qty_done,'status',status,'ledger',ledger,'yard',yard,'flag',pending,'split',
    (SELECT coalesce(sum((e->>'qty')::numeric),0) FROM jsonb_array_elements(ship_split) e WHERE e->>'ch'<>'일반'))
    FROM momos_orders WHERE id=1
$$;
CREATE FUNCTION qa_shipcheck.act(op text,p_received_qty numeric) RETURNS jsonb LANGUAGE plpgsql SET search_path=qa_shipcheck,pg_catalog AS $body$
DECLARE
  o momos_orders%rowtype; p_order_id constant integer:=1; v_prev jsonb; v_qty numeric; v_rcv numeric;
  p_idempotency constant text:=NULL; v_sum numeric:=0; p_split jsonb; e jsonb;
BEGIN
  select * into o from momos_orders where id = p_order_id for update;
  IF NOT FOUND THEN RAISE EXCEPTION 'reset() missing'; END IF;
  IF op='ship' AND o.status<>'검수완료' OR op IN ('qc','ack','fix','flag') AND o.status<>'생산완료'
     OR op='split' AND o.status='출고완료' THEN
    RETURN jsonb_build_object('ok',false,'code','bad_status');
  END IF;
  IF op='split' THEN
    p_split:=jsonb_build_array(jsonb_build_object('ch','A','qty',least(25,p_received_qty)),
                               jsonb_build_object('ch','B','qty',greatest(0,p_received_qty-25)));
    for e in select * from jsonb_array_elements(p_split) loop
      if coalesce(e->>'ch','') <> '일반' then v_sum := v_sum + coalesce((e->>'qty')::numeric, 0); end if;
    end loop;
  if o.status='검수완료' and v_sum > coalesce(o.qty_done,0) then
    return jsonb_build_object('ok',false,'code','split_over',
      'message','출고처별 합계가 검수 수량을 초과합니다. 최신 수량을 확인하고 출고처 배분을 다시 확인하세요.');
  end if;
    UPDATE momos_orders SET ship_split=p_split WHERE id=o.id;
  ELSIF op='flag' THEN
  if jsonb_typeof(o.ship_split)='array' and (
    select coalesce(sum((item->>'qty')::numeric),0)
      from jsonb_array_elements(o.ship_split) item
      where item->>'ch'<>'일반'
  ) > p_received_qty then
    v_prev := jsonb_build_object('ok',false,'code','split_over',
      'message','출고처별 합계가 검수 수량을 초과합니다. 최신 수량을 확인하고 출고처 배분을 다시 확인하세요.');
    if p_idempotency is not null then perform public.idem_put(p_idempotency,'qc_flag_qty',o.id,v_prev); end if;
    return v_prev;
  end if;
    UPDATE momos_orders SET pending=p_received_qty WHERE id=o.id;
  ELSIF op='fix' THEN
  if jsonb_typeof(o.ship_split)='array' and (
    select coalesce(sum((item->>'qty')::numeric),0)
      from jsonb_array_elements(o.ship_split) item
      where item->>'ch'<>'일반'
  ) > p_received_qty then
    v_prev := jsonb_build_object('ok',false,'code','split_over',
      'message','출고처별 합계가 검수 수량을 초과합니다. 최신 수량을 확인하고 출고처 배분을 다시 확인하세요.');
    if p_idempotency is not null then perform public.idem_put(p_idempotency,'complete_qc_fix',o.id,v_prev); end if;
    return v_prev;
  end if;
    UPDATE momos_orders SET status='검수완료',pending=NULL,qty_done=p_received_qty,ledger=ledger+p_received_qty-o.qty_done WHERE id=o.id;
  ELSIF op='ack' THEN
    v_rcv:=o.pending;
    IF v_rcv IS NULL THEN RETURN jsonb_build_object('ok',false,'code','no_flag'); END IF;
  if jsonb_typeof(o.ship_split)='array' and (
    select coalesce(sum((item->>'qty')::numeric),0)
      from jsonb_array_elements(o.ship_split) item
      where item->>'ch'<>'일반'
  ) > v_rcv then
    v_prev := jsonb_build_object('ok',false,'code','split_over',
      'message','출고처별 합계가 검수 수량을 초과합니다. 최신 수량을 확인하고 출고처 배분을 다시 확인하세요.');
    if p_idempotency is not null then perform public.idem_put(p_idempotency,'qc_ack_qty',o.id,v_prev); end if;
    return v_prev;
  end if;
    UPDATE momos_orders SET status='검수완료',pending=NULL,qty_done=v_rcv,ledger=ledger+v_rcv-o.qty_done WHERE id=o.id;
  ELSIF op='qc' THEN
  if jsonb_typeof(o.ship_split)='array' and (
    select coalesce(sum((item->>'qty')::numeric),0)
      from jsonb_array_elements(o.ship_split) item
      where item->>'ch'<>'일반'
  ) > least(coalesce(o.qty_done,0),coalesce(p_received_qty,o.qty_done,0)) then
    v_prev := jsonb_build_object('ok',false,'code','split_over',
      'message','출고처별 합계가 검수 수량을 초과합니다. 최신 수량을 확인하고 출고처 배분을 다시 확인하세요.');
    if p_idempotency is not null then perform public.idem_put(p_idempotency,'complete_qc',o.id,v_prev); end if;
    return v_prev;
  end if;
    UPDATE momos_orders SET status='검수완료',pending=NULL WHERE id=o.id;
  ELSIF op='ship' THEN
    v_qty:=o.qty_done;
  if jsonb_typeof(o.ship_split)='array' and (
    select coalesce(sum((item->>'qty')::numeric),0)
      from jsonb_array_elements(o.ship_split) item
      where item->>'ch'<>'일반'
  ) > v_qty then
    v_prev := jsonb_build_object('ok',false,'code','split_over',
      'message','출고처별 합계가 검수 수량을 초과합니다. 최신 수량을 확인하고 출고처 배분을 다시 확인하세요.');
    return v_prev;
  end if;
    UPDATE momos_orders SET status='출고완료',yard=yard+v_qty,ledger=ledger-v_qty WHERE id=o.id;
  ELSE RAISE EXCEPTION 'Unknown fixture action %',op;
  END IF;
  RETURN jsonb_build_object('ok',true);
END
$body$;

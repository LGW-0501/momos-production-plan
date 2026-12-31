-- Synthetic projection only. No live RPCs, credentials, permissions or business data.
-- Two clients lock their own order before sharing one production log.
CREATE SCHEMA qa_partial;
CREATE TABLE qa_partial.momos_logs(id uuid PRIMARY KEY, qty_ea numeric, received_qty numeric);
CREATE TABLE qa_partial.momos_orders(
  id uuid PRIMARY KEY, split_from uuid, log_id uuid, qty_plan numeric, qty_done numeric,
  status text, pending numeric, manual boolean DEFAULT false
);
CREATE TABLE qa_partial.answers(token text PRIMARY KEY, result text);

CREATE FUNCTION qa_partial.key_id(i int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT lpad(i::text,32,'0')::uuid
$$;
CREATE FUNCTION qa_partial.reset(seed text) RETURNS void LANGUAGE plpgsql
SET search_path=qa_partial,pg_catalog AS $$
DECLARE
  base numeric := CASE seed WHEN 'single' THEN 40 WHEN 'pair' THEN 30 ELSE 35 END;
  start_status text := CASE seed WHEN 'single' THEN '생산완료' WHEN 'parent' THEN '생산완료'
                            WHEN 'shipped' THEN '출고완료' ELSE '검수완료' END;
BEGIN
  DELETE FROM answers;
  DELETE FROM momos_orders;
  DELETE FROM momos_logs;
  INSERT INTO momos_logs VALUES(key_id(9),40,CASE WHEN start_status='생산완료' THEN 0 ELSE base END);
  INSERT INTO momos_orders(id,split_from,log_id,qty_plan,qty_done,status)
    VALUES(key_id(1),NULL,key_id(9),40,base,start_status);
  IF seed<>'single' THEN
    INSERT INTO momos_orders VALUES(key_id(2),key_id(1),key_id(9),5,5,
      CASE WHEN seed='returned' THEN '생산중' ELSE '생산완료' END,
      CASE WHEN seed LIKE 'flag%' THEN substr(seed,5)::numeric END,seed='manual');
  END IF;
  IF seed='pair' THEN
    INSERT INTO momos_orders(id,split_from,log_id,qty_plan,qty_done,status)
      VALUES(key_id(3),key_id(1),key_id(9),5,5,'생산완료');
  END IF;
END $$;

CREATE FUNCTION qa_partial.state() RETURNS jsonb LANGUAGE sql SET search_path=qa_partial,pg_catalog AS $$
  SELECT jsonb_build_array(l.qty_ea,l.received_qty,
    jsonb_agg(jsonb_build_array(o.qty_done,o.status,o.pending) ORDER BY o.id))
  FROM momos_logs l JOIN momos_orders o ON l.id=o.log_id GROUP BY l.id
$$;

CREATE FUNCTION qa_partial.act(i int, op text, qty numeric, request_id text) RETURNS text LANGUAGE plpgsql
SET search_path=qa_partial,pg_catalog AS $$
DECLARE
  o momos_orders%rowtype;
  snapshot_order momos_orders%rowtype;
  requested numeric;
  passed numeric;
  prior text;
BEGIN
  IF op='reject' THEN
    SELECT * INTO STRICT snapshot_order FROM momos_orders WHERE id=key_id(i);
  END IF;
  SELECT * INTO STRICT o FROM momos_orders WHERE id=key_id(i) FOR UPDATE;
  -- Only exact duplicate requests are modeled, using a second lookup after the order lock.
  SELECT result INTO prior FROM answers WHERE token=request_id;
  IF FOUND THEN RETURN 'replay-'||prior; END IF;
  IF o.status<>(CASE WHEN op='resubmit' THEN '생산중' ELSE '생산완료' END) THEN
    RETURN 'bad_status';
  END IF;
  IF op='resubmit' THEN
    IF qty IS NOT NULL AND (qty<0 OR qty>coalesce(o.qty_done,0)
       OR qty<>trunc(qty) OR qty::text IN ('NaN','Infinity','-Infinity')) THEN
      RETURN 'split_limit';
    END IF;
    IF qty<o.qty_done THEN RETURN 'rest'; END IF; -- no explicit disposal in this fixture
    UPDATE momos_orders SET status='생산완료' WHERE id=o.id;
  ELSE
    IF op='reject' THEN
      IF snapshot_order IS DISTINCT FROM o THEN RETURN 'split_review'; END IF;
      IF qty<=0 OR qty>=o.qty_done OR qty<>trunc(qty) THEN RETURN 'bad_qty'; END IF;
      IF o.manual OR o.pending IS NOT NULL THEN RETURN 'split_review'; END IF;
    ELSIF op IN ('qc','flag','fix','ack') THEN
      requested:=CASE WHEN op='ack' THEN o.pending ELSE qty END;
      IF requested IS NOT NULL AND requested <> coalesce(o.qty_done,0)
         AND (o.split_from IS NOT NULL OR EXISTS (
           SELECT 1 FROM momos_orders so WHERE so.split_from=o.id AND so.log_id=o.log_id
         )) THEN
        INSERT INTO answers VALUES(request_id,'split_limit');
        RETURN 'split_limit';
      END IF;
      IF op='flag' THEN RAISE EXCEPTION 'expected a mismatched split request'; END IF;
    ELSE
      RAISE EXCEPTION 'unexpected operation %',op;
    END IF;
    PERFORM 1 FROM momos_logs WHERE id=o.log_id FOR UPDATE;
    IF op='reject' THEN
      INSERT INTO momos_orders(id,split_from,log_id,qty_plan,qty_done,status)
        VALUES(key_id(i+10),o.id,o.log_id,qty,qty,'생산중');
      UPDATE momos_orders SET status='검수완료',qty_done=o.qty_done-qty WHERE id=o.id;
    ELSE
      IF op='fix' AND requested<>o.qty_done THEN
        UPDATE momos_logs SET qty_ea=requested WHERE id=o.log_id;
        UPDATE momos_orders SET qty_done=requested WHERE id=o.id;
      END IF;
      UPDATE momos_orders SET status='검수완료' WHERE id=o.id;
    END IF;
    SELECT coalesce(sum(sx.qty_done),0) INTO passed FROM momos_orders sx
      WHERE sx.log_id=o.log_id AND sx.status IN ('검수완료','출고완료');
    UPDATE momos_logs SET received_qty=passed WHERE id=o.log_id;
  END IF;
  INSERT INTO answers VALUES(request_id,'ok');
  RETURN 'ok';
END $$;

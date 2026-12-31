-- Single-unit synthetic X-ray actions on the preceding partial QC fixture.
-- No live routines or permissions. An operator's decision is a fixture input.
CREATE SCHEMA qa_xray;
CREATE TABLE qa_xray.quality(
  id uuid PRIMARY KEY, qty int, decision text DEFAULT '', returned int DEFAULT 0, cancelled boolean DEFAULT false
);
CREATE TABLE qa_xray.history(pqc uuid, order_id uuid, mode text, qty int, delta int);
CREATE TABLE qa_xray.requests(token text PRIMARY KEY, outcome text);
CREATE FUNCTION qa_xray.reset(seed text) RETURNS void LANGUAGE plpgsql
SET search_path=qa_xray,qa_partial,pg_catalog AS $$
BEGIN
  DELETE FROM history;
  DELETE FROM quality;
  DELETE FROM requests;
  PERFORM qa_partial.reset(seed);
END $$;

CREATE FUNCTION qa_xray.act(mode text,i int,token_id text) RETURNS text LANGUAGE plpgsql
SET search_path=qa_xray,qa_partial,pg_catalog AS $$
DECLARE
  o momos_orders%rowtype;
  l momos_logs%rowtype;
  q quality%rowtype;
  target uuid:=key_id(i);
  pq uuid:=key_id(100+i);
  delta_qty int:=CASE WHEN mode IN ('undo','restore') THEN 1 ELSE -1 END;
  active_qty numeric;
  accepted numeric;
  prior text;
BEGIN
  IF mode IN ('qc4','qc5','reject') THEN
    RETURN qa_partial.act(i,CASE WHEN mode='reject' THEN mode ELSE 'qc' END,
             CASE mode WHEN 'qc4' THEN 4 WHEN 'qc5' THEN 5 ELSE 1 END,token_id);
  END IF;
  -- Only same-payload retries are modeled. Claim before taking the quality or order lock.
  INSERT INTO requests VALUES(token_id,NULL) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN
    SELECT outcome INTO STRICT prior FROM requests WHERE token=token_id;
    RETURN 'replay-'||prior;
  END IF;
  IF mode<>'xray' THEN
    SELECT * INTO STRICT q FROM quality WHERE id=pq FOR UPDATE;
    IF q.cancelled THEN RETURN 'already_cancelled'; END IF;
    IF mode='undo' AND q.returned>0 THEN RETURN 'returned'; END IF;
    IF mode='restore' THEN
      IF q.decision<>'clear' THEN RETURN 'no_judge'; END IF;
      IF q.returned>=q.qty THEN RETURN 'too_many'; END IF;
    ELSIF mode='recall' THEN
      IF q.decision<>'hold' THEN RETURN 'no_judge'; END IF;
      IF q.returned<1 THEN RETURN 'too_many'; END IF;
    ELSIF mode='link' THEN
      IF EXISTS(SELECT 1 FROM history WHERE pqc=pq) THEN RETURN 'not_unlinked'; END IF;
    ELSIF mode<>'undo' THEN
      RAISE EXCEPTION 'unsupported test action %',mode;
    END IF;
  END IF;
  SELECT * INTO STRICT o FROM momos_orders WHERE id=target FOR UPDATE;
  IF o.status NOT IN ('생산완료','검수완료') OR (mode='xray' AND o.status<>'생산완료') THEN
    RETURN 'bad_status';
  END IF;
  IF o.qty_done+delta_qty<=0 THEN RETURN 'too_many'; END IF;
  IF NOT (o.split_from IS NOT NULL OR EXISTS(
     SELECT 1 FROM momos_orders s WHERE s.split_from=o.id AND s.log_id=o.log_id)) THEN
    RAISE EXCEPTION 'expected a shared production log';
  END IF;
  SELECT * INTO STRICT l FROM momos_logs WHERE id=o.log_id FOR UPDATE;
  SELECT coalesce(sum(s.qty_done),0),
         coalesce(sum(s.qty_done) FILTER (WHERE s.status IN ('검수완료','출고완료')),0)
    INTO active_qty,accepted FROM momos_orders s
    WHERE s.log_id=o.log_id AND s.status NOT IN ('폐기','삭제');
  IF l.qty_ea IS NULL OR l.qty_ea<active_qty OR l.received_qty IS DISTINCT FROM accepted OR
     (mode IN ('undo','restore','recall') AND (
       (SELECT count(*) FROM history h WHERE h.pqc=pq AND h.mode='xray')<>1 OR
       NOT EXISTS(SELECT 1 FROM history h WHERE h.pqc=pq AND h.mode='xray'
                   AND h.order_id=target AND h.qty=q.qty) OR
       (SELECT coalesce(sum(h.delta),0) FROM history h WHERE h.pqc=pq
           AND h.mode IN ('restore','recall'))<>q.returned)) THEN
    UPDATE requests SET outcome='split_review' WHERE token=token_id;
    RETURN 'split_review';
  END IF;
  IF mode='xray' THEN
    INSERT INTO quality(id,qty) VALUES(pq,1);
  ELSIF mode='undo' THEN
    UPDATE quality SET cancelled=true WHERE id=pq;
  ELSIF mode IN ('restore','recall') THEN
    UPDATE quality SET returned=returned+delta_qty WHERE id=pq;
  END IF;
  UPDATE momos_logs SET qty_ea=l.qty_ea+delta_qty,
    received_qty=l.received_qty+CASE WHEN o.status='검수완료' THEN delta_qty ELSE 0 END
    WHERE id=o.log_id;
  UPDATE momos_orders SET qty_done=o.qty_done+delta_qty WHERE id=o.id;
  INSERT INTO history VALUES(pq,target,CASE WHEN mode='link' THEN 'xray' ELSE mode END,1,delta_qty);
  UPDATE requests SET outcome='ok' WHERE token=token_id;
  RETURN 'ok';
END $$;

CREATE FUNCTION qa_xray.state() RETURNS jsonb LANGUAGE sql SET search_path=qa_xray,qa_partial,pg_catalog AS $$
  SELECT jsonb_build_array(l.qty_ea,l.received_qty,
    (SELECT 40+coalesce(sum(delta),0) FROM history),
    (SELECT count(*) FROM history),
    (SELECT coalesce(jsonb_agg(jsonb_build_array(q.qty,q.returned,q.cancelled) ORDER BY q.id),'[]') FROM quality q),
    jsonb_agg(jsonb_build_array(o.qty_done,o.status) ORDER BY o.id))
  FROM momos_logs l JOIN momos_orders o ON l.id=o.log_id GROUP BY l.id
$$;

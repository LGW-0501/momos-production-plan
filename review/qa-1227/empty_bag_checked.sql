-- No changes to data at install. Keep the existing one-shot log/batch idempotency key.
CREATE FUNCTION public.empty_bag_to_log_checked(p_log_id uuid,p_mms_id uuid,p_expected numeric,p_expected_input numeric,p_reason text,p_idempotency text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $body$
DECLARE
  original numeric; balance numeric; prev jsonb; res jsonb; cid uuid;
  stale jsonb:=jsonb_build_object('ok',false,'code','stale_stock','message','배치 잔량이나 생산 투입량이 변경됐습니다. 새로고침 후 다시 확인하세요.');
BEGIN
  IF NOT coalesce(public.is_admin(),false) THEN RETURN public.deny_err('log'); END IF;
  IF p_log_id IS NULL OR p_mms_id IS NULL OR p_idempotency IS DISTINCT FROM 'eb-'||p_log_id::text||'-'||p_mms_id::text
    OR p_expected IS NULL OR NOT (p_expected>0 AND p_expected<1e12) OR round(p_expected,3)<>p_expected
    OR p_expected_input IS NULL OR NOT (p_expected_input>=0 AND p_expected_input<1e12) OR round(p_expected_input,3)<>p_expected_input
    THEN RETURN jsonb_build_object('ok',false,'code','invalid','message','배치 번호와 수량을 다시 확인하세요.'); END IF;
  SELECT coalesce(l.input_kg,0) INTO original FROM public.momos_logs l
    WHERE l.id=p_log_id AND l.void_of IS NULL AND coalesce(l.status,'')<>'void' FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM public.momos_logs v WHERE v.void_of=p_log_id) THEN
    RETURN jsonb_build_object('ok',false,'code','void','message','선택한 실적을 찾을 수 없거나 취소됐습니다.'); END IF;
  SELECT stock_kg INTO balance FROM public.momos_mms WHERE id=p_mms_id FOR UPDATE;
  IF NOT FOUND THEN RETURN stale; END IF;
  SELECT result INTO prev FROM public.momos_idempotency_keys WHERE key=p_idempotency;
  IF FOUND THEN
    IF balance=0 AND original=p_expected_input+p_expected AND prev->'ok'='true'::jsonb
       AND prev->'added_kg'=to_jsonb(p_expected) AND prev->'input_kg'=to_jsonb(original)
       THEN RETURN prev || jsonb_build_object('replayed',true); END IF;
    RETURN jsonb_build_object('ok',false,'code','duplicate','message','이 실적과 배치의 소진 정정 이력이 있습니다. 기존 내역을 확인하세요.');
  END IF;
  IF balance IS DISTINCT FROM p_expected OR original IS DISTINCT FROM p_expected_input THEN RETURN stale; END IF;
  SELECT c.id INTO cid FROM public.momos_consumptions c WHERE c.log_id=p_log_id AND c.mms_id=p_mms_id
    AND c.cancelled_at IS NULL AND c.used_kg>0 ORDER BY c.id LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','unlinked','message','이 배치를 사용한 유효한 생산 기록이 없습니다.'); END IF;
  res:=public.empty_bag_to_log(p_log_id,p_mms_id,p_reason,p_idempotency);
  IF res->'ok' IS DISTINCT FROM 'true'::jsonb OR res->'added_kg' IS DISTINCT FROM to_jsonb(balance)
    OR res->'input_kg' IS DISTINCT FROM to_jsonb(original+balance)
    OR (SELECT stock_kg FROM public.momos_mms WHERE id=p_mms_id) IS DISTINCT FROM 0
    OR (SELECT input_kg FROM public.momos_logs WHERE id=p_log_id) IS DISTINCT FROM original+balance
    THEN RAISE EXCEPTION '봉지 소진 정정 결과가 예상과 달라 취소했습니다.'; END IF;
  RETURN res;
END
$body$;
REVOKE ALL ON FUNCTION public.empty_bag_to_log_checked(uuid,uuid,numeric,numeric,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.empty_bag_to_log_checked(uuid,uuid,numeric,numeric,text,text) TO authenticated;

NOTIFY pgrst, 'reload schema';

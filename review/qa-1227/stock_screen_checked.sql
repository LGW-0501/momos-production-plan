-- Runtime functions only. No backfill or change to any ledger during deployment.
CREATE FUNCTION public.count_stock_to_log_checked(p_mms_id uuid, p_expected numeric, p_counted numeric, p_date date, p_note text, p_idempotency text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $body$
DECLARE
  book numeric; receipt jsonb; ticket text;
BEGIN
  IF NOT coalesce(public.may('stock'),false) THEN RETURN public.deny_err('stock'); END IF;
  IF p_mms_id IS NULL OR p_date IS DISTINCT FROM (now() AT TIME ZONE 'Asia/Seoul')::date
     OR p_counted IS NULL OR NOT (p_counted BETWEEN 0 AND 9007199254740) OR p_counted<>round(p_counted,3)
     OR p_expected IS NULL OR NOT (p_expected BETWEEN -9007199254740 AND 9007199254740)
     OR p_expected<>round(p_expected,3) OR coalesce(length(btrim(p_idempotency)),0) NOT BETWEEN 1 AND 150 THEN
    RETURN jsonb_build_object('ok',false,'code','invalid','message','오늘 날짜와 실측 수량을 확인하세요. 원두는 kg 단위로 소수점 셋째 자리까지 입력하세요.');
  END IF;
  SELECT stock_kg INTO book FROM public.momos_mms WHERE id=p_mms_id FOR UPDATE;
  IF NOT FOUND OR book IS NULL THEN
    RETURN jsonb_build_object('ok',false,'code','missing','message','해당 재고를 찾을 수 없습니다. 다시 조회하세요.');
  END IF;
  ticket := 'mms-actual:'||p_mms_id::text||':'||p_idempotency;
  SELECT result INTO receipt FROM public.momos_idempotency_keys WHERE key=ticket;
  IF FOUND THEN
    IF (receipt->>'before')::numeric IS DISTINCT FROM p_expected OR (receipt->>'after')::numeric IS DISTINCT FROM p_counted THEN
      RETURN jsonb_build_object('ok',false,'code','changed','message','이미 처리한 실사와 요청이 다릅니다. 다시 조회하세요.');
    END IF;
    RETURN receipt || jsonb_build_object('replayed', true);
  END IF;
  IF book IS DISTINCT FROM p_expected THEN
    RETURN jsonb_build_object('ok',false,'code','stale_stock','message','실사 중 장부가 변경됐습니다. 최신 재고를 확인하고 다시 실측하세요.');
  END IF;
  IF book = p_counted THEN
    receipt := jsonb_build_object('ok',true);
  ELSE
    receipt := public.count_stock_to_log(p_mms_id,p_counted,p_date,p_note,NULL);
    IF (receipt->>'ok') IS DISTINCT FROM 'true' THEN
      RETURN coalesce(receipt,jsonb_build_object('ok',false,'code','unconfirmed'));
    END IF;
  END IF;
  receipt := receipt || jsonb_build_object('before',book,'after',p_counted,'diff',p_counted-book);
  IF (SELECT stock_kg FROM public.momos_mms WHERE id=p_mms_id) IS DISTINCT FROM p_counted THEN
    RAISE EXCEPTION '실측 결과가 장부와 일치하지 않아 취소했습니다.';
  END IF;
  PERFORM public.idem_put(ticket,'count_stock_to_log_checked',p_mms_id,receipt);
  RETURN receipt;
END;
$body$;
REVOKE ALL ON FUNCTION public.count_stock_to_log_checked(uuid,numeric,numeric,date,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_stock_to_log_checked(uuid,numeric,numeric,date,text,text) TO authenticated;

CREATE FUNCTION public.count_product_stock_checked(p_product_id uuid, p_expected numeric, p_counted numeric, p_date date, p_note text, p_idempotency text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $body$
DECLARE
  book numeric; receipt jsonb; ticket text;
BEGIN
  IF NOT coalesce(public.may('stock'),false) THEN RETURN public.deny_err('stock'); END IF;
  IF p_product_id IS NULL OR p_date IS DISTINCT FROM (now() AT TIME ZONE 'Asia/Seoul')::date
     OR p_counted IS NULL OR NOT (p_counted BETWEEN 0 AND 9007199254740) OR p_counted<>round(p_counted,0)
     OR p_expected IS NULL OR NOT (p_expected BETWEEN -9007199254740 AND 9007199254740)
     OR p_expected<>round(p_expected,3) OR coalesce(length(btrim(p_idempotency)),0) NOT BETWEEN 1 AND 150 THEN
    RETURN jsonb_build_object('ok',false,'code','invalid','message','오늘 날짜와 실측 수량을 확인하세요. 완제품은 정수로 입력하세요.');
  END IF;
  SELECT cfe INTO book FROM public.momos_products WHERE id=p_product_id FOR UPDATE;
  IF NOT FOUND OR book IS NULL THEN
    RETURN jsonb_build_object('ok',false,'code','missing','message','해당 재고를 찾을 수 없습니다. 다시 조회하세요.');
  END IF;
  ticket := 'product-actual:'||p_product_id::text||':'||p_idempotency;
  SELECT result INTO receipt FROM public.momos_idempotency_keys WHERE key=ticket;
  IF FOUND THEN
    IF (receipt->>'before')::numeric IS DISTINCT FROM p_expected OR (receipt->>'after')::numeric IS DISTINCT FROM p_counted THEN
      RETURN jsonb_build_object('ok',false,'code','changed','message','이미 처리한 실사와 요청이 다릅니다. 다시 조회하세요.');
    END IF;
    RETURN receipt || jsonb_build_object('replayed', true);
  END IF;
  IF book IS DISTINCT FROM p_expected THEN
    RETURN jsonb_build_object('ok',false,'code','stale_stock','message','실사 중 장부가 변경됐습니다. 최신 재고를 확인하고 다시 실측하세요.');
  END IF;
  IF book = p_counted THEN
    receipt := jsonb_build_object('ok',true);
  ELSE
    receipt := public.count_product_stock(p_product_id,p_counted,p_date,p_note,NULL);
    IF (receipt->>'ok') IS DISTINCT FROM 'true' THEN
      RETURN coalesce(receipt,jsonb_build_object('ok',false,'code','unconfirmed'));
    END IF;
  END IF;
  receipt := receipt || jsonb_build_object('before',book,'after',p_counted,'diff',p_counted-book);
  IF (SELECT cfe FROM public.momos_products WHERE id=p_product_id) IS DISTINCT FROM p_counted THEN
    RAISE EXCEPTION '실측 결과가 장부와 일치하지 않아 취소했습니다.';
  END IF;
  PERFORM public.idem_put(ticket,'count_product_stock_checked',p_product_id,receipt);
  RETURN receipt;
END;
$body$;
REVOKE ALL ON FUNCTION public.count_product_stock_checked(uuid,numeric,numeric,date,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_product_stock_checked(uuid,numeric,numeric,date,text,text) TO authenticated;

-- Serialize changes to a single material's LOT list or one order assignment.
-- Existing set_setting performs the normal permission, audit and LOT checks.
CREATE FUNCTION public.set_lot_setting_checked(p_key text, p_expected jsonb, p_value jsonb,
    p_user_name text, p_material_id uuid, p_expected_stock numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $body$
DECLARE
  ledger jsonb; prior jsonb; edit jsonb; book numeric; result jsonb;
BEGIN
  IF p_key='mat_lots' THEN
    IF NOT (coalesce(public.may('work'),false) OR coalesce(public.may('plan'),false)) THEN
      RETURN public.deny_err('work');
    END IF;
    IF p_material_id IS NULL OR jsonb_typeof(p_value) IS DISTINCT FROM 'array'
       OR jsonb_typeof(p_expected) IS DISTINCT FROM 'array' THEN
      RETURN jsonb_build_object('ok',false,'code','invalid','message','LOT 목록을 확인하세요.');
    END IF;
    SELECT stock INTO book FROM public.momos_materials
      WHERE id=p_material_id AND active IS NOT FALSE AND merged_into IS NULL FOR UPDATE;
    IF NOT FOUND OR book IS NULL OR book IS DISTINCT FROM p_expected_stock THEN
      RETURN jsonb_build_object('ok',false,'code','stale_stock','message','재고가 변경됐습니다. 다시 조회한 뒤 LOT를 확인하세요.');
    END IF;
    SELECT value INTO ledger FROM public.momos_settings WHERE key=p_key FOR UPDATE;
    IF NOT FOUND OR jsonb_typeof(ledger) IS DISTINCT FROM 'object' THEN
      RETURN jsonb_build_object('ok',false,'code','missing','message','LOT 장부를 확인할 수 없습니다.');
    END IF;
    prior := coalesce(ledger->(p_material_id::text),'[]'::jsonb);
    edit := jsonb_set(ledger,ARRAY[p_material_id::text],p_value,true);
  ELSIF p_key ~ '^olot\.[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' THEN
    IF NOT (coalesce(public.may('work'),false) OR coalesce(public.may('qc'),false) OR coalesce(public.may('plan'),false)) THEN
      RETURN public.deny_err('work');
    END IF;
    IF jsonb_typeof(p_value->'rows') IS DISTINCT FROM 'array' OR p_material_id IS NOT NULL THEN
      RETURN jsonb_build_object('ok',false,'code','invalid','message','작업지시 LOT를 확인하세요.');
    END IF;
    PERFORM 1 FROM public.momos_orders WHERE id=substr(p_key,6)::uuid FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','missing','message','작업지시를 다시 조회하세요.'); END IF;
    SELECT value INTO prior FROM public.momos_settings WHERE key=p_key FOR UPDATE;
    edit := p_value;
  ELSE
    RETURN jsonb_build_object('ok',false,'code','invalid','message','LOT 입력 대상을 확인하세요.');
  END IF;
  IF prior IS DISTINCT FROM p_expected THEN
    RETURN jsonb_build_object('ok',false,'code','stale_lot','message','다른 작업으로 LOT가 변경됐습니다. 다시 조회하고 확인하세요.');
  END IF;
  result := public.set_setting(p_key,edit,p_user_name);
  IF (result->>'ok')='true' AND p_key='mat_lots' THEN
    RETURN result || jsonb_build_object('ledger',edit);
  END IF;
  RETURN result;
END;
$body$;
REVOKE ALL ON FUNCTION public.set_lot_setting_checked(text,jsonb,jsonb,text,uuid,numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_lot_setting_checked(text,jsonb,jsonb,text,uuid,numeric) TO authenticated;
NOTIFY pgrst, 'reload schema';

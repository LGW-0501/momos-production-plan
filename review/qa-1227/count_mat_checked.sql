-- 일반 부자재만 대상. 변경 이력이 있는 실사 요청은 행 잠금 안에서 판별하고 기존 수불 함수를 그대로 쓴다.
CREATE FUNCTION public.count_material_stock_checked(p_material_id uuid, p_expected numeric, p_counted numeric, p_date date, p_note text, p_idempotency text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  book_qty numeric; key_m text; receipt jsonb;
BEGIN
  IF NOT (coalesce(public.may('stock'),false) OR coalesce(public.may('work'),false)) THEN
    RETURN jsonb_build_object('ok',false,'code','denied','message','재고 실사 권한이 없습니다.');
  END IF;
  IF p_material_id IS NULL OR p_date IS NULL OR p_date>(now() AT TIME ZONE 'Asia/Seoul')::date
     OR p_counted IS NULL OR NOT (p_counted BETWEEN 0 AND 9007199254740) OR p_counted<>trunc(p_counted)
     OR p_expected IS NULL OR NOT (p_expected BETWEEN -9007199254740 AND 9007199254740) OR p_expected<>round(p_expected,3)
     OR coalesce(length(trim(p_idempotency)),0) NOT BETWEEN 1 AND 120 THEN
    RETURN jsonb_build_object('ok',false,'code','invalid','message','실사일과 부자재 실사 수량을 확인하세요. 0 이상의 정수로 입력하세요.');
  END IF;
  SELECT stock INTO book_qty FROM public.momos_materials
    WHERE id=p_material_id AND active IS NOT FALSE AND merged_into IS NULL
      AND NOT (coalesce(kind,'')='풀패키지' AND coalesce(code,'') IN ('CFE0004F','CFP0105'))
    FOR UPDATE;
  IF NOT FOUND OR book_qty IS NULL THEN
    RETURN jsonb_build_object('ok',false,'code','no_material','message','부자재 장부를 다시 확인하세요.');
  END IF;
  key_m := 'mat-check:'||p_material_id::text||':'||p_idempotency;
  SELECT result || jsonb_build_object('replayed',true) INTO receipt
    FROM public.momos_idempotency_keys WHERE key=key_m AND result IS NOT NULL;
  IF receipt IS NOT NULL THEN
    IF (receipt->>'before')::numeric IS DISTINCT FROM p_expected OR (receipt->>'after')::numeric IS DISTINCT FROM p_counted THEN
      RETURN jsonb_build_object('ok',false,'code','changed','message','실사 요청이 변경되어 보류했습니다.');
    END IF;
    RETURN receipt;
  END IF;
  IF book_qty IS DISTINCT FROM p_expected THEN
    RETURN jsonb_build_object('ok',false,'code','stale','message','실사 중 부자재 재고가 변경됐습니다. 새로고침 후 다시 실측하세요.');
  END IF;
  IF book_qty=p_counted THEN RETURN jsonb_build_object('ok',true,'before',book_qty,'after',book_qty); END IF;
  RETURN public.move_material_stock(p_material_id,'조정',p_counted-book_qty,p_note,'',p_date,key_m);
END $function$;
REVOKE ALL ON FUNCTION public.count_material_stock_checked(uuid,numeric,numeric,date,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_material_stock_checked(uuid,numeric,numeric,date,text,text) TO authenticated;

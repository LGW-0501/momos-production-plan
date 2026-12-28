-- 자동롤은 새 m 장부에서 시작한다. 종전 EA 장부, 기존 실적과 수불은 이관하지 않는다.
SET LOCAL lock_timeout = '5s';
DO $install$
DECLARE
  prod uuid; old_id uuid; roll_id uuid; line_id uuid; valve_id uuid;
BEGIN
  LOCK TABLE public.momos_materials, public.momos_bom IN SHARE ROW EXCLUSIVE MODE;
  SELECT id INTO STRICT prod FROM public.momos_products
    WHERE code='CFE0004F' AND name='원두 에스쇼콜라 사업자 1kg' AND spec_g=1000 AND ica AND NOT coalesce(off,false);
  SELECT id INTO STRICT old_id FROM public.momos_materials
    WHERE kind='풀패키지' AND code='CFE0004F' AND unit='EA' AND spec='1kg' AND active AND merged_into IS NULL;
  SELECT b.id INTO STRICT valve_id FROM public.momos_bom b JOIN public.momos_materials m ON m.id=b.material_id
    WHERE b.product_id=prod AND coalesce(b.set_name,'기본')='기본' AND m.name='이카 아로마밸브' AND b.qty=1 AND b.unit='EA';
  SELECT b.id INTO STRICT line_id FROM public.momos_bom b
    WHERE b.product_id=prod AND coalesce(b.set_name,'기본')='기본' AND b.id<>valve_id;
  IF NOT EXISTS (SELECT 1 FROM public.momos_materials WHERE upper(trim(code))='CFP0105') THEN
    IF NOT EXISTS (SELECT 1 FROM public.momos_bom WHERE id=line_id AND material_id=old_id AND qty=1 AND unit='EA') THEN
      RAISE EXCEPTION 'Unexpected ICA roll BOM';
    END IF;
    INSERT INTO public.momos_materials(id,code,name,kind,spec,unit,pack_qty,consume_at,active,note)
      VALUES(gen_random_uuid(),'CFP0105','에스쇼콜라 1kg 자동롤','풀패키지','1kg','m',1,'production',true,
        '사업자전용 1kg 자동롤 (0.4m/개). 최초 재고는 실측 후 반영') RETURNING id INTO roll_id;
    UPDATE public.momos_bom SET material_id=roll_id,material='에스쇼콜라 1kg 자동롤',qty=0.4,unit='m',
      note='에스쇼콜라 사업자전용 1kg 양품 1개당 0.4m'
      WHERE id=line_id AND material_id=old_id;
  END IF;
  SELECT id INTO STRICT roll_id FROM public.momos_materials WHERE upper(trim(code))='CFP0105';
  IF NOT EXISTS (
    SELECT 1 FROM public.momos_bom b JOIN public.momos_materials m ON b.material_id=m.id
    WHERE b.id=line_id AND b.material_id=roll_id AND b.unit='m' AND b.qty=0.4 AND m.kind='풀패키지'
      AND m.code='CFP0105' AND m.unit='m' AND m.active AND m.merged_into IS NULL AND m.spec='1kg'
      AND public._mat_consume_at(m.kind,m.consume_at)='production'
  ) OR EXISTS (SELECT 1 FROM public.momos_bom WHERE material_id=roll_id AND id<>line_id) THEN
    RAISE EXCEPTION 'Ambiguous automatic roll. No changes applied';
  END IF;
END $install$;

-- 쉽게 변하는 장부에 오래된 차이를 더하지 않는다. 잠금 안에서 재확인 후 기존 수불 함수를 한 번 호출한다.
CREATE OR REPLACE FUNCTION public.count_ica_roll_m(
 p_material_id uuid,p_expected numeric,p_counted numeric,p_date date,p_note text,p_idempotency text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $count$
DECLARE
  current_m numeric; key_m text; receipt jsonb;
BEGIN
  IF NOT (coalesce(public.may('stock'),false) OR coalesce(public.may('work'),false)) THEN
    RETURN jsonb_build_object('ok',false,'code','denied','message','재고 실사 권한이 없습니다.');
  END IF;
  IF p_material_id IS NULL OR p_date IS NULL OR p_date>(now() AT TIME ZONE 'Asia/Seoul')::date
     OR p_counted IS NULL OR NOT (p_counted BETWEEN 0 AND 9007199254740) OR p_counted<>round(p_counted,3)
     OR p_expected IS NULL OR NOT (p_expected BETWEEN -9007199254740 AND 9007199254740) OR p_expected<>round(p_expected,3)
     OR coalesce(length(trim(p_idempotency)),0) NOT BETWEEN 1 AND 120 THEN
    RETURN jsonb_build_object('ok',false,'code','invalid','message','실사일과 자동롤 길이를 확인하세요. 소수 셋째 자리까지 입력할 수 있습니다.');
  END IF;
  SELECT stock INTO current_m FROM public.momos_materials
    WHERE id=p_material_id AND code='CFP0105' AND kind='풀패키지' AND unit='m' AND active AND merged_into IS NULL FOR UPDATE;
  IF NOT FOUND OR current_m IS NULL THEN
    RETURN jsonb_build_object('ok',false,'code','no_roll','message','자동롤 장부를 다시 확인하세요.');
  END IF;
  key_m := 'roll-m:'||p_material_id::text||':'||p_idempotency;
  SELECT result || jsonb_build_object('replayed',true) INTO receipt
    FROM public.momos_idempotency_keys WHERE key=key_m AND result IS NOT NULL;
  IF receipt IS NOT NULL THEN
    IF (receipt->>'before')::numeric IS DISTINCT FROM p_expected OR (receipt->>'after')::numeric IS DISTINCT FROM p_counted THEN
      RETURN jsonb_build_object('ok',false,'code','changed','message','실사 요청이 변경되어 보류했습니다.');
    END IF;
    RETURN receipt;
  END IF;
  IF current_m IS DISTINCT FROM p_expected THEN
    RETURN jsonb_build_object('ok',false,'code','stale','message','실사 중 자동롤 재고가 변경됐습니다. 새로고침 후 다시 실측하세요.');
  END IF;
  IF current_m=p_counted THEN RETURN jsonb_build_object('ok',true,'before',current_m,'after',current_m); END IF;
  RETURN public.move_material_stock(p_material_id,'조정',p_counted-current_m,p_note,'CFP0105 실사',p_date,key_m);
END $count$;
REVOKE ALL ON FUNCTION public.count_ica_roll_m(uuid,numeric,numeric,date,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.count_ica_roll_m(uuid,numeric,numeric,date,text,text) TO authenticated;
NOTIFY pgrst, 'reload schema';

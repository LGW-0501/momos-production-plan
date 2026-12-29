-- 기준일 이후의 정상 수불을 유지한다. 후속 조정, 손실된 이력, 기준일 마감 근거가 없는 행은 보류한다.
CREATE FUNCTION public.material_count_history(p_date date, p_material_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $func$
DECLARE
  m record; r jsonb; rows_out jsonb:='[]'; close_qty numeric; evidence record;
  cutoff timestamptz := (p_date+1)::timestamp AT TIME ZONE 'Asia/Seoul';
  today_kst date := (now() AT TIME ZONE 'Asia/Seoul')::date;
BEGIN
  IF NOT (coalesce(public.may('stock'),false) OR coalesce(public.may('work'),false)) THEN
    RETURN jsonb_build_object('ok',false,'code','denied','message','재고 실사 권한을 확인하세요.');
  END IF;
  IF p_date IS NULL OR NOT isfinite(p_date) OR p_date>=today_kst OR coalesce(cardinality(p_material_ids),0) NOT BETWEEN 1 AND 2000 THEN
    RETURN jsonb_build_object('ok',false,'code','invalid','message','지난 실사일과 조회할 품목을 확인하세요.');
  END IF;
  FOR m IN SELECT ids.id,a.stock,a.active,a.merged_into,a.kind,a.code,a.unit,
      coalesce(a.kind='풀패키지' AND a.code='CFP0105' AND a.unit='m',false) meter
    FROM (SELECT DISTINCT unnest(p_material_ids) id) ids LEFT JOIN public.momos_materials a ON a.id=ids.id
  LOOP
    r:=jsonb_build_object('id',m.id,'current',m.stock,'meter',m.meter,'ok',false);
    IF m.stock IS NULL OR m.active IS FALSE OR m.merged_into IS NOT NULL OR
       (m.kind='풀패키지' AND (m.code='CFE0004F' OR (m.code='CFP0105' AND NOT m.meter))) THEN
      r:=r||jsonb_build_object('message','사용 중인 품목과 장부 단위를 확인하세요.');
    ELSE
      -- 거래일(date) 기준으로 되돌리되 기록 시각(at) 순서로 장부가 끊기지 않았는지 별도 대조.
      WITH moves AS (
        SELECT id, date, at, kind, qty, before, after
        FROM public.momos_material_moves
        WHERE coalesce(material_id,label_id)=m.id
      ), anchor AS (
        SELECT max(at) AS t FROM moves WHERE at<cutoff AND date<=p_date
      ), seq AS (
        SELECT x.*,a.t,lag(x.after) OVER (ORDER BY x.at,x.id) prev,
               row_number() OVER (ORDER BY x.at DESC,x.id DESC) rn,
               count(*) OVER (PARTITION BY x.at) peers
        FROM moves x CROSS JOIN anchor a WHERE x.at>=a.t OR x.at IS NULL OR x.date IS NULL OR x.date>p_date
      )
      SELECT max(t) anchor_at, max(after) FILTER (WHERE rn=1) last_stock,
        coalesce(sum(qty) FILTER(WHERE date>p_date),0) later_delta,
        bool_or(date>p_date AND (kind IS NULL OR kind NOT IN ('입고','생산사용','사용취소','폐기'))) subsequent_change,
        bool_or(at IS NULL OR date IS NULL OR before IS NULL OR after IS NULL OR qty IS NULL OR peers>1
          OR date>(at AT TIME ZONE 'Asia/Seoul')::date OR date>today_kst
          OR round(before+qty,3)<>after OR (prev IS NOT NULL AND before IS DISTINCT FROM prev)) broken
      INTO evidence FROM seq;
      close_qty:=m.stock-evidence.later_delta;
      IF evidence.subsequent_change THEN
        r:=r||jsonb_build_object('message','실사일 이후 다른 재고 조정이 있습니다. 후속 실사와 수불을 확인하세요.');
      ELSIF evidence.anchor_at IS NULL OR evidence.broken OR evidence.last_stock IS DISTINCT FROM m.stock
        OR NOT (close_qty BETWEEN -9007199254740 AND 9007199254740) OR close_qty<>round(close_qty,3) THEN
        r:=r||jsonb_build_object('message','당시 마감 수량을 확인할 수 없어 보류했습니다. 수불 이력을 확인하세요.');
      ELSE r:=r||jsonb_build_object('ok',true,'closing',close_qty);
      END IF;
    END IF;
    rows_out:=rows_out||jsonb_build_array(r);
  END LOOP;
  RETURN jsonb_build_object('ok',true,'rows',rows_out);
END $func$;
REVOKE ALL ON FUNCTION public.material_count_history(date,uuid[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.material_count_history(date,uuid[]) TO authenticated;

CREATE FUNCTION public.count_material_past_checked(p_material_id uuid,p_date date,p_expected numeric,
  p_closing numeric,p_counted numeric,p_note text,p_idempotency text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $func$
DECLARE
  now_qty numeric; dest numeric; receipt jsonb; history jsonb; k text; meter boolean;
BEGIN
  IF NOT (coalesce(public.may('stock'),false) OR coalesce(public.may('work'),false)) THEN
    RETURN jsonb_build_object('ok',false,'code','denied','message','재고 실사 권한을 확인하세요.');
  END IF;
  IF p_material_id IS NULL OR p_date IS NULL OR NOT isfinite(p_date) OR p_date>=(now() AT TIME ZONE 'Asia/Seoul')::date
     OR p_counted IS NULL OR NOT (p_counted BETWEEN 0 AND 9007199254740) OR p_counted<>round(p_counted,3)
     OR p_expected IS NULL OR NOT (p_expected BETWEEN -9007199254740 AND 9007199254740)
     OR p_closing IS NULL OR NOT (p_closing BETWEEN -9007199254740 AND 9007199254740)
     OR coalesce(length(trim(p_idempotency)),0) NOT BETWEEN 1 AND 120 THEN
    RETURN jsonb_build_object('ok',false,'code','invalid','message','실사일과 수량을 확인하세요.');
  END IF;
  SELECT stock,coalesce(kind='풀패키지' AND code='CFP0105' AND unit='m',false) INTO now_qty,meter
  FROM public.momos_materials WHERE id=p_material_id AND active IS NOT FALSE AND merged_into IS NULL FOR UPDATE;
  IF NOT FOUND OR now_qty IS NULL OR (NOT meter AND p_counted<>trunc(p_counted)) THEN
    RETURN jsonb_build_object('ok',false,'code','invalid','message','품목과 단위별 실사 수량을 확인하세요.');
  END IF;
  k:='mat-past:'||p_material_id::text||':'||p_idempotency;
  SELECT result INTO receipt FROM public.momos_idempotency_keys WHERE key=k;
  IF receipt IS NOT NULL THEN
    IF (receipt->>'before')::numeric IS DISTINCT FROM p_expected OR (receipt->>'closing')::numeric IS DISTINCT FROM p_closing
       OR (receipt->>'counted')::numeric IS DISTINCT FROM p_counted OR (receipt->>'day')::date IS DISTINCT FROM p_date THEN
      RETURN jsonb_build_object('ok',false,'code','changed','message','같은 실사 요청의 내용이 바뀌었습니다.');
    END IF;
    RETURN receipt||jsonb_build_object('replayed',true);
  END IF;
  history:=public.material_count_history(p_date,ARRAY[p_material_id])->'rows'->0;
  IF now_qty<>p_expected OR (history->>'ok')::boolean IS DISTINCT FROM true OR
     (history->>'closing')::numeric IS DISTINCT FROM p_closing OR (history->>'current')::numeric IS DISTINCT FROM p_expected THEN
    RETURN jsonb_build_object('ok',false,'code','stale','message',coalesce(history->>'message','마감 또는 현재 장부가 변경되어 보류했습니다. 다시 확인하세요.'));
  END IF;
  dest:=now_qty+(p_counted-p_closing);
  IF NOT (dest BETWEEN 0 AND 9007199254740) THEN
    RETURN jsonb_build_object('ok',false,'code','stock_short','message','현재 잔량과 실사 차이를 확인하세요. 재고가 음수가 되는 조정은 보류했습니다.');
  END IF;
  IF dest=now_qty THEN RETURN jsonb_build_object('ok',true,'before',now_qty,'after',dest); END IF;
  receipt:=public.move_material_stock(p_material_id,'조정',dest-now_qty,
    concat('과거 실사 ',p_date,' 마감 ',p_closing,' 실측 ',p_counted,' · ',p_note),
    CASE WHEN meter THEN 'CFP0105 실사' ELSE '' END,p_date,NULL);
  IF (receipt->>'ok')::boolean IS DISTINCT FROM true THEN RETURN receipt; END IF;
  IF (receipt->>'before')::numeric IS DISTINCT FROM now_qty OR (receipt->>'after')::numeric IS DISTINCT FROM dest THEN
    RAISE EXCEPTION '실사 수불 대조에 실패해 취소했습니다.';
  END IF;
  receipt:=receipt||jsonb_build_object('day',p_date,'closing',p_closing,'counted',p_counted);
  PERFORM public.idem_put(k,'count_material_past_checked',p_material_id,receipt);
  RETURN receipt;
END $func$;
REVOKE ALL ON FUNCTION public.count_material_past_checked(uuid,date,numeric,numeric,numeric,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.count_material_past_checked(uuid,date,numeric,numeric,numeric,text,text) TO authenticated;

-- 예전 화면의 과거 실사 요청은 현재 잔량을 덮지 않도록 차단한다.
CREATE OR REPLACE FUNCTION public.count_ica_roll_m(p_material_id uuid, p_expected numeric, p_counted numeric, p_date date, p_note text, p_idempotency text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  current_m numeric; key_m text; receipt jsonb;
BEGIN
  IF NOT (coalesce(public.may('stock'),false) OR coalesce(public.may('work'),false)) THEN
    RETURN jsonb_build_object('ok',false,'code','denied','message','재고 실사 권한이 없습니다.');
  END IF;
  IF p_date < (now() AT TIME ZONE 'Asia/Seoul')::date THEN
    RETURN jsonb_build_object('ok',false,'code','history_required','message','과거 실사는 최신 화면의 마감 대조 후 반영하세요.');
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
END $function$;
CREATE OR REPLACE FUNCTION public.count_material_stock_checked(p_material_id uuid, p_expected numeric, p_counted numeric, p_date date, p_note text, p_idempotency text)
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
  IF p_date < (now() AT TIME ZONE 'Asia/Seoul')::date THEN
    RETURN jsonb_build_object('ok',false,'code','history_required','message','과거 실사는 최신 화면의 마감 대조 후 반영하세요.');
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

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
  movement jsonb; moved jsonb; line jsonb; pos integer; delta numeric; units text;
  bad jsonb:=jsonb_build_object('ok',false,'code','invalid','message','LOT와 입고·폐기 수량을 다시 확인하세요.');
  ledger jsonb; prior jsonb; edit jsonb; book numeric; result jsonb;
BEGIN
  IF p_key='mat_lots' THEN
    IF NOT (coalesce(public.may('work'),false) OR coalesce(public.may('plan'),false)) THEN
      RETURN public.deny_err('work');
    END IF;
    IF jsonb_typeof(p_value)='object' AND p_value->>'op' in ('move_v1','edit_v1') THEN
      movement:=p_value;
      p_value:=movement->'rows';
    END IF;
    IF p_material_id IS NULL OR jsonb_typeof(p_value) IS DISTINCT FROM 'array'
       OR jsonb_typeof(p_expected) IS DISTINCT FROM 'array' THEN
      RETURN jsonb_build_object('ok',false,'code','invalid','message','LOT 목록을 확인하세요.');
    END IF;
    SELECT stock,unit INTO book,units FROM public.momos_materials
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
  -- One receipt edit may require both a new date and a reversal of the old date.
  -- All original movement rows remain in place, including the first receipt.
  IF movement->>'op'='edit_v1' THEN
    DECLARE
      src record; effective numeric; target numeric; fixes integer; before_day date; new_day date;
      lot_name text; reason text; idem text; step_before numeric; step_after numeric; old_line jsonb;
      target_id uuid; revised boolean; memo text; expected_change jsonb;
      stale_edit jsonb:=jsonb_build_object('ok',false,'code','stale_receipt','message','입고 원본 또는 정정 내역이 바뀌었습니다. 다시 조회하세요.');
    BEGIN
      IF jsonb_typeof(movement->'qty') IS DISTINCT FROM 'number' OR jsonb_typeof(movement->'prior_qty') IS DISTINCT FROM 'number'
         OR jsonb_typeof(movement->'idx') IS DISTINCT FROM 'number'
         OR jsonb_typeof(movement->'fix_count') IS DISTINCT FROM 'number'
         OR jsonb_typeof(movement->'token') IS DISTINCT FROM 'string'
         OR length(btrim(movement->>'token')) NOT BETWEEN 1 AND 128
         OR coalesce(movement->>'idx','') !~ '^(-1|[0-9]+)$'
         OR coalesce(movement->>'day','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
         OR nullif(btrim(movement->>'why'),'') IS NULL THEN RETURN bad; END IF;
      target_id:=(movement->>'id')::uuid;
      reason:=btrim(movement->>'why');
      target:=(movement->>'qty')::numeric;
      pos:=(movement->>'idx')::integer;
      new_day:=(movement->>'day')::date;
      IF target<0 OR target<>round(target,3) OR (units IS DISTINCT FROM 'm' AND target<>trunc(target))
         OR new_day>(now() at time zone 'Asia/Seoul')::date THEN RETURN bad; END IF;
      SELECT t.* INTO src FROM public.momos_material_moves t WHERE t.id=target_id
        AND t.material_id=p_material_id AND t.kind='입고' AND coalesce(t.ref,'') NOT LIKE 'infix:%' FOR UPDATE;
      IF NOT FOUND OR src.qty IS NULL OR src.qty<=0 THEN RETURN stale_edit; END IF;
      SELECT round(src.qty+coalesce(sum(t.qty),0),3),count(*) INTO effective,fixes
        FROM public.momos_material_moves t WHERE t.material_id=p_material_id AND t.kind='입고' AND t.ref='infix:'||src.id::text;
      lot_name:=coalesce(btrim(substring(src.note from '(?:^|·\s*)LOT\s+([^·]+)')),'');
      before_day:=coalesce(substring(src.note from '입고일\s*([0-9]{4}-[0-9]{2}-[0-9]{2})')::date,src.date);
      IF before_day IS NULL OR src.date IS NULL OR effective<=0 OR effective IS DISTINCT FROM (movement->>'prior_qty')::numeric
         OR before_day::text IS DISTINCT FROM movement->>'prior_day' OR lot_name IS DISTINCT FROM movement->>'lot'
         OR to_jsonb(fixes) IS DISTINCT FROM movement->'fix_count'
         OR EXISTS (SELECT 1 FROM public.momos_material_moves t WHERE t.material_id=p_material_id AND t.ref='inredate:'||src.id::text) THEN
        RETURN stale_edit;
      END IF;
      revised:=new_day<>before_day;
      delta:=target-effective;
      IF (delta=0 AND NOT revised) OR (target=0 AND revised) OR book+delta<0 THEN RETURN bad; END IF;
      IF pos=-1 THEN
        IF lot_name<>'' OR p_value IS DISTINCT FROM prior THEN RETURN bad; END IF;
      ELSE
        old_line:=prior->pos;
        IF lot_name='' OR old_line->>'lot' IS DISTINCT FROM lot_name OR (old_line->>'qty')::numeric IS DISTINCT FROM effective
           OR nullif(left(old_line->>'date',10),'')<>before_day::text
           OR old_line->>'link_id' IS NOT NULL OR old_line->>'note' LIKE '기존 재고%' OR old_line->>'end' IS NOT NULL
           OR greatest(coalesce((old_line->>'u0')::numeric,0),coalesce((old_line->>'loss')::numeric,0))>target
           OR (SELECT count(*) FROM jsonb_array_elements(prior) g(x)
               WHERE g.x->>'lot'=lot_name AND (g.x->>'qty')::numeric=effective
               AND coalesce(nullif(left(g.x->>'date',10),''),before_day::text)=before_day::text
               AND g.x->>'link_id' IS NULL AND coalesce(g.x->>'note','') NOT LIKE '기존 재고%')<>1 THEN RETURN stale_edit; END IF;
        expected_change:=CASE WHEN target=0 THEN prior-pos ELSE jsonb_set(prior,ARRAY[pos::text],
          old_line || jsonb_build_object('qty',target,'date',new_day::text),false) END;
        IF expected_change IS DISTINCT FROM p_value THEN RETURN bad; END IF;
      END IF;
      -- Share the original edit key with older clients. A stale repeat cannot write the second leg.
      idem:='infix-'||src.id::text||'-v'||fixes::text;
      step_before:=book;
      step_after:=book+delta;
      IF revised THEN
        memo:='발주 입고 '||target||coalesce(units,'')||CASE WHEN lot_name='' THEN '' ELSE ' · LOT '||lot_name END
               ||' · 입고일 '||new_day::text||' · 입고일 정정 (원 입고 '||before_day::text||') · '||reason;
        moved:=public.move_material_stock(p_material_id,'입고',target,memo,'inredate:'||src.id::text,new_day,idem);
        IF moved->'ok' IS DISTINCT FROM 'true'::jsonb OR moved->'replayed'='true'::jsonb
           OR moved->'before' IS DISTINCT FROM to_jsonb(book) OR moved->'after' IS DISTINCT FROM to_jsonb(book+target) THEN
          RAISE EXCEPTION USING ERRCODE='P3191';
        END IF;
        step_before:=book+target;
        idem:=idem||'-close';
        memo:='입고일 정정 '||before_day::text||' → '||new_day::text||' · '||reason;
      ELSE
        memo:=CASE WHEN target=0 THEN '입고 취소 '||effective||coalesce(units,'')
          ELSE '입고 수량 정정 '||effective||' → '||target||coalesce(units,'') END||' · '||reason;
      END IF;
      moved:=public.move_material_stock(p_material_id,'입고',step_after-step_before,memo,'infix:'||src.id::text,src.date,idem);
      IF moved->'ok' IS DISTINCT FROM 'true'::jsonb OR moved->'replayed'='true'::jsonb
         OR moved->'before' IS DISTINCT FROM to_jsonb(step_before) OR moved->'after' IS DISTINCT FROM to_jsonb(step_after) THEN
        RAISE EXCEPTION USING ERRCODE='P3191';
      END IF;
      IF pos<>-1 THEN
        result:=public.set_setting(p_key,edit,p_user_name);
        IF result->'ok' IS DISTINCT FROM 'true'::jsonb OR NOT EXISTS(SELECT 1 FROM public.momos_settings WHERE key=p_key AND value=edit) THEN
          RAISE EXCEPTION USING ERRCODE='P3191';
        END IF;
      END IF;
      IF NOT EXISTS(SELECT 1 FROM public.momos_materials WHERE id=p_material_id AND stock=step_after) THEN
        RAISE EXCEPTION USING ERRCODE='P3191';
      END IF;
      RETURN jsonb_build_object('ok',true,'before',book,'after',step_after,'lot_rows',p_value);
    EXCEPTION WHEN data_exception THEN RETURN bad;
              WHEN SQLSTATE 'P3191' THEN RETURN jsonb_build_object('ok',false,'code','review','message','입고와 LOT 정정이 함께 취소되었습니다. 최신 내역을 확인하세요.');
    END;
  END IF;
  -- The existing material and LOT locks and both optimistic checks precede either write.
  IF movement IS NOT NULL THEN
    BEGIN
      IF jsonb_typeof(movement->'qty') IS DISTINCT FROM 'number'
         OR jsonb_typeof(movement->'idx') IS DISTINCT FROM 'number'
         OR coalesce(movement->>'idx','') !~ '^[0-9]+$'
         OR jsonb_typeof(movement->'token') IS DISTINCT FROM 'string'
         OR length(btrim(movement->>'token'))=0 OR length(movement->>'token')>128 THEN RETURN bad; END IF;
      pos:=(movement->>'idx')::integer;
      delta:=(movement->>'qty')::numeric;
      line:=p_value->pos;
      IF delta=0 OR delta<>round(delta,3) OR (units IS DISTINCT FROM 'm' AND delta<>trunc(delta))
         OR jsonb_typeof(line) IS DISTINCT FROM 'object'
         OR nullif(btrim(line->>'lot'),'') IS NULL THEN RETURN bad; END IF;
      IF movement->>'kind'='입고' AND delta>0 THEN
        IF pos<>jsonb_array_length(prior) OR (p_value-pos) IS DISTINCT FROM prior
           OR line->'qty' IS DISTINCT FROM to_jsonb(delta)
           OR jsonb_typeof(line->'lot') IS DISTINCT FROM 'string'
           OR line - ARRAY['lot','qty','date','at','by']::text[] <> '{}'::jsonb THEN RETURN bad; END IF;
      ELSIF movement->>'kind'='폐기' AND delta<0 THEN
        IF jsonb_array_length(prior)<>jsonb_array_length(p_value) OR book+delta<0
           OR jsonb_typeof(line->'loss') IS DISTINCT FROM 'number'
           OR jsonb_typeof(line->'u0') IS DISTINCT FROM 'number'
           OR (line->>'loss')::numeric IS DISTINCT FROM coalesce((prior->pos->>'loss')::numeric,0)-delta
           OR (line->>'u0')::numeric < greatest(-delta,(line->>'loss')::numeric)
           OR (line->>'u0')::numeric > coalesce((line->>'qty')::numeric,0)
           OR (line-ARRAY['loss','u0','m0','cur','hold','hold_why','end']::text[]) IS DISTINCT FROM
              ((prior->pos)-ARRAY['loss','u0','m0','cur','hold','hold_why','end']::text[])
           OR EXISTS (SELECT 1 FROM generate_series(0,jsonb_array_length(prior)-1) AS g(i)
               WHERE i<>pos AND ((p_value->i)-'u0'-'m0') IS DISTINCT FROM ((prior->i)-'u0'-'m0')) THEN
          RETURN bad;
        END IF;
      ELSE RETURN bad;
      END IF;
    EXCEPTION WHEN data_exception THEN RETURN bad;
    END;
    BEGIN
      moved:=public.move_material_stock(p_material_id,movement->>'kind',delta,movement->>'note',null,null,
                                        'mi-pair-'||p_material_id::text||'-'||(movement->>'token'));
      IF moved->'ok' IS DISTINCT FROM 'true'::jsonb OR moved->'replayed'='true'::jsonb
         OR moved->'before' IS DISTINCT FROM to_jsonb(book) OR moved->'after' IS DISTINCT FROM to_jsonb(book+delta) THEN
        RAISE EXCEPTION USING ERRCODE='P3191';
      END IF;
      result:=public.set_setting(p_key,edit,p_user_name);
      IF result->'ok' IS DISTINCT FROM 'true'::jsonb
         OR NOT EXISTS (SELECT 1 FROM public.momos_settings WHERE key=p_key AND value=edit)
         OR NOT EXISTS (SELECT 1 FROM public.momos_materials WHERE id=p_material_id AND stock=book+delta) THEN
        RAISE EXCEPTION USING ERRCODE='P3191';
      END IF;
      RETURN moved || jsonb_build_object('lot_rows',p_value);
    EXCEPTION WHEN SQLSTATE 'P3191' THEN
      IF moved->'ok'='false'::jsonb THEN RETURN moved; END IF;
      RETURN jsonb_build_object('ok',false,'code','review','message','장부와 LOT를 함께 저장할 수 없습니다. 새로고침 후 확인하세요.');
    END;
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

-- Only the shared bean/roaster defaults. A missing settings row has SQL NULL as its expected value.
CREATE OR REPLACE FUNCTION public.set_roast_machine_weights_checked(
  p_value jsonb, p_expected jsonb, p_user_name text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $body$
DECLARE
  k constant text := 'roast.bean.machine.weights.v1';
  uuid_re constant text := '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$';
  invalid_pair constant jsonb := jsonb_build_object('ok',false,'code','invalid','message',
    '투입량과 배출량은 0.01~9999.99kg 범위로 입력하세요. 배출량은 투입량을 넘을 수 없습니다.');
  prior jsonb;
  result jsonb;
  b record;
  r record;
  bean_name text;
  machine_spec text;
  valid_ids text[];
  green_kg numeric;
  out_kg numeric;
BEGIN
  IF NOT (coalesce(public.may('roast'),false) OR coalesce(public.may('base'),false)) THEN
    RETURN public.deny_err('roast');
  END IF;
  IF jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN
    RETURN jsonb_build_object('ok',false,'code','invalid','message','원두별 설정 형식을 확인하세요.');
  END IF;

  -- The advisory lock also serializes the very first save, when no row exists to lock.
  PERFORM pg_advisory_xact_lock(hashtextextended(k,0));
  SELECT value INTO prior FROM public.momos_settings WHERE key = k FOR UPDATE;
  IF prior IS DISTINCT FROM p_expected OR (FOUND AND jsonb_typeof(prior) IS DISTINCT FROM 'object') THEN
    RETURN jsonb_build_object('ok',false,'code','changed','message','기준이 변경됐습니다. 최신 기준을 다시 불러오세요.');
  END IF;
  IF prior = p_value THEN RETURN jsonb_build_object('ok',true,'unchanged',true); END IF;

  -- Compare both sides so that removing a hidden/inactive pair cannot silently erase it.
  FOR b IN
    SELECT key AS id, o.value AS was, n.value AS val
      FROM jsonb_each(prior) o FULL JOIN jsonb_each(p_value) n USING (key)
      WHERE o.value IS DISTINCT FROM n.value
  LOOP
    IF b.id !~ uuid_re OR (b.was IS NOT NULL AND jsonb_typeof(b.was)<>'object')
       OR (b.val IS NOT NULL AND (jsonb_typeof(b.val)<>'object' OR b.val='{}'::jsonb)) THEN
      RETURN jsonb_build_object('ok',false,'code','invalid','message','원두와 로스터기 설정을 확인하세요.');
    END IF;
    SELECT name,machine INTO bean_name,machine_spec FROM public.momos_beans
      WHERE id::text=b.id AND btrim(name)<>'' AND coalesce(end_date,'') !~ '[^-[:space:]]' FOR SHARE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok',false,'code','bean','message','사용 중인 원두인지 확인하세요.');
    END IF;

    -- Same precedence as brAllowed: explicit rows, then recognized active machine names,
    -- then all active roasters when the bean has neither kind of rule.
    PERFORM 1 FROM public.momos_bean_roasters WHERE bean=bean_name FOR SHARE;
    IF FOUND THEN
      SELECT coalesce(array_agg(roaster_id::text),ARRAY[]::text[]) INTO valid_ids
        FROM public.momos_bean_roasters
        WHERE bean=bean_name AND coalesce(allowed,batch_kg>0,false);
    ELSE
      SELECT array_agg(m.id::text) INTO valid_ids
        FROM public.momos_roasters m
        WHERE m.active IS NOT FALSE AND upper(regexp_replace(m.name,'[[:space:]]','','g')) IN (
          SELECT upper(regexp_replace(substring(part FROM '^[[:space:]]*([A-Za-z]+[[:space:]]*[0-9]+)'),'[[:space:]]','','g'))
            FROM regexp_split_to_table(machine_spec,'[/,;]') AS parts(part)
        );
    END IF;

    FOR r IN
      SELECT key AS id, n.value AS val
        FROM jsonb_each(b.was) o FULL JOIN jsonb_each(b.val) n USING (key)
        WHERE o.value IS DISTINCT FROM n.value
    LOOP
      PERFORM 1 FROM public.momos_roasters
        WHERE id::text=r.id AND active IS NOT FALSE AND btrim(name)<>'' FOR SHARE;
      IF NOT FOUND OR r.id !~ uuid_re OR (valid_ids IS NOT NULL AND NOT (r.id=ANY(valid_ids))) THEN
        RETURN jsonb_build_object('ok',false,'code','roaster','message','원두에 허용된 가동 중인 로스터기를 선택하세요.');
      END IF;
      IF r.val IS NULL THEN CONTINUE; END IF;
      IF jsonb_typeof(r.val)<>'object' OR jsonb_typeof(r.val->'green') IS DISTINCT FROM 'number'
         OR jsonb_typeof(r.val->'out') IS DISTINCT FROM 'number' THEN RETURN invalid_pair; END IF;
      green_kg := (r.val->>'green')::numeric;
      out_kg := (r.val->>'out')::numeric;
      IF (r.val-'green'-'out')<>'{}'::jsonb OR green_kg NOT BETWEEN 0.01 AND 9999.99
         OR out_kg NOT BETWEEN 0.01 AND green_kg
         OR trunc(green_kg,2)<>green_kg OR trunc(out_kg,2)<>out_kg THEN RETURN invalid_pair; END IF;
    END LOOP;
  END LOOP;

  BEGIN
    result := public.set_setting(k,p_value,p_user_name);
    IF result->'ok' IS DISTINCT FROM 'true'::jsonb OR NOT EXISTS (
      SELECT 1 FROM public.momos_settings WHERE key=k AND value=p_value
    ) THEN
      RAISE SQLSTATE 'P2001';
    END IF;
  EXCEPTION WHEN SQLSTATE 'P2001' THEN
    RETURN jsonb_build_object('ok',false,'code','write','message','저장 결과가 일치하지 않아 변경을 취소했습니다.');
  END;
  RETURN jsonb_build_object('ok',true);
END;
$body$;
REVOKE ALL ON FUNCTION public.set_roast_machine_weights_checked(jsonb,jsonb,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_roast_machine_weights_checked(jsonb,jsonb,text) TO authenticated;
NOTIFY pgrst, 'reload schema';

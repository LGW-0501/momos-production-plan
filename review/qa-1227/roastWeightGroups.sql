-- One transaction for a single bean/date split across different machines. No receipts.
CREATE OR REPLACE FUNCTION public.save_roast_weight_groups(p_groups jsonb,p_idempotency text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $body$
DECLARE
  op constant text := 'save_roast_weight_groups';
  tag text;
  result jsonb;
  bean_name text;
  plan_day text;
  machine_spec text;
  valid_ids text[];
  machine_id text;
  seen text[] := ARRAY[]::text[];
  ids uuid[] := ARRAY[]::uuid[];
  new_id uuid;
  g jsonb;
  p jsonb;
  n integer;
  total integer := 0;
BEGIN
  IF NOT coalesce(public.may('roast'),false) THEN RETURN public.deny_err('roast'); END IF;
  IF nullif(btrim(p_idempotency),'') IS NULL OR length(p_idempotency)>150
     OR jsonb_typeof(p_groups) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION '로스팅 계획과 저장 요청을 확인하세요.';
  END IF;
  IF jsonb_array_length(p_groups) NOT BETWEEN 2 AND 99 THEN
    RAISE EXCEPTION '두 대 이상, 전체 99배치까지 등록할 수 있습니다.';
  END IF;
  bean_name := p_groups #>> '{0,p_plan,bean}';
  plan_day := p_groups #>> '{0,p_plan,plan_date}';
  FOR g IN SELECT value FROM jsonb_array_elements(p_groups) LOOP
    p := g->'p_plan';
    IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR jsonb_typeof(g->'p_rows') IS DISTINCT FROM 'array'
       OR g - ARRAY['p_plan','p_rows'] <> '{}'::jsonb
       OR jsonb_typeof(p->'bean') IS DISTINCT FROM 'string' OR p->>'bean' IS DISTINCT FROM bean_name
       OR jsonb_typeof(p->'plan_date') IS DISTINCT FROM 'string' OR p->>'plan_date' IS DISTINCT FROM plan_day
       OR jsonb_typeof(p->'roaster') IS DISTINCT FROM 'string' OR nullif(btrim(p->>'roaster'),'') IS NULL THEN
      RAISE EXCEPTION '원두와 날짜가 같고 로스터기가 지정된 신규 계획만 함께 저장할 수 있습니다.';
    END IF;
    n := jsonb_array_length(g->'p_rows');
    total := total+n;
    IF n=0 OR total>99 THEN RAISE EXCEPTION '기기별 1배치 이상, 전체 99배치까지 등록할 수 있습니다.'; END IF;
  END LOOP;

  -- Check the complete ordered request before inspecting the current master. A replay
  -- of a committed request returns the original IDs even if a machine was retired.
  tag := md5(p_groups::text);
  result := public.idem_claim(p_idempotency,op);
  IF result IS NOT NULL THEN
    IF result->>'group_request' IS DISTINCT FROM tag OR result->'ok' IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION '다른 저장 요청에 사용된 키입니다. 다시 조회하세요.';
    END IF;
    RETURN result-'group_request';
  END IF;

  SELECT machine INTO STRICT machine_spec FROM public.momos_beans
    WHERE name=bean_name AND btrim(name)<>'' AND coalesce(end_date,'') !~ '[^-[:space:]]' FOR SHARE;
  -- brAllowed uses explicit rows first, then recognized machine names, then all active machines.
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
  FOR g IN SELECT value FROM jsonb_array_elements(p_groups) LOOP
    p := g->'p_plan';
    SELECT id::text INTO STRICT machine_id FROM public.momos_roasters
      WHERE name=p->>'roaster' AND active IS NOT FALSE FOR SHARE;
    IF machine_id=ANY(seen) OR (valid_ids IS NOT NULL AND NOT (machine_id=ANY(valid_ids))) THEN
      RAISE EXCEPTION '허용된 로스터기별로 배치를 한 그룹으로 묶어 주세요.';
    END IF;
    seen := array_append(seen,machine_id);
    result := public.save_roast_weights(NULL,p,g->'p_rows',
      'rwg:'||md5(p_idempotency)||':'||cardinality(seen));
    -- A child failure is returned as JSON. Raise here to roll back earlier groups and all claims.
    IF result->'ok' IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION '%', coalesce(result->>'message','계획을 등록하지 못했습니다. 입력한 배치를 확인하세요.');
    END IF;
    new_id := (result->>'plan_id')::uuid;
    IF new_id IS NULL OR new_id=ANY(ids) OR result ? 'replayed'
       OR (result->>'lines')::integer IS DISTINCT FROM jsonb_array_length(g->'p_rows') THEN
      RAISE EXCEPTION '기기별 계획 또는 배치 수가 일치하지 않습니다. 다시 조회하세요.';
    END IF;
    ids := array_append(ids,new_id);
  END LOOP;
  result := jsonb_build_object('ok',true,'plan_ids',ids);
  PERFORM public.idem_put(p_idempotency,op,ids[1],result || jsonb_build_object('group_request',tag));
  RETURN result;
EXCEPTION
  WHEN no_data_found OR too_many_rows THEN
    RETURN jsonb_build_object('ok',false,'code','master','message','사용 중인 원두와 로스터기 이름을 확인하세요.');
  WHEN lock_not_available THEN
    RETURN jsonb_build_object('ok',false,'code','busy','message','다른 작업자가 변경 중입니다. 다시 조회하세요.');
  WHEN raise_exception THEN
    RETURN jsonb_build_object('ok',false,'code','roast_groups_rejected','message',SQLERRM);
  WHEN data_exception THEN
    RETURN jsonb_build_object('ok',false,'code','bad_input','message','배치, 날짜와 수량 형식을 확인하세요.');
END;
$body$;
REVOKE ALL ON FUNCTION public.save_roast_weight_groups(jsonb,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_roast_weight_groups(jsonb,text) TO authenticated;
NOTIFY pgrst, 'reload schema';

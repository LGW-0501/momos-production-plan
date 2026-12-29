-- 기존 CFP0105 장부의 미연결 길이에만 실물 LOT를 지정한다.
-- 재고/수불/지시/실사 쓰기 없음. 동일 물량은 입고로 다시 처리하지 않는다.
CREATE FUNCTION public.link_existing_roll_lot_checked(
  p_material_id uuid, p_expected numeric, p_rows jsonb, p_lot text, p_meters numeric,
  p_user_name text, p_idempotency text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $link$
DECLARE
  balance numeric; data jsonb; bins jsonb; prev jsonb; linked numeric; entry jsonb;
  sn text := btrim(p_lot);
  k text := p_material_id::text;
  worker text := btrim(p_user_name);
  stamp timestamptz := clock_timestamp();
BEGIN
  IF NOT (coalesce(public.may('work'),false) OR
          (coalesce(public.may('stock'),false) AND coalesce(public.may('plan'),false))) THEN
    RETURN jsonb_build_object('ok',false,'message','LOT 연결 권한을 확인하세요.');
  END IF;
  IF coalesce(sn,'')='' OR length(sn)>100 OR sn ~ '[[:cntrl:]·<>]' OR
     sn IN ('__proto__','constructor','prototype','toString','valueOf','hasOwnProperty') OR
     coalesce(worker,'')='' OR length(worker)>100 OR coalesce(length(p_idempotency),0) NOT BETWEEN 8 AND 120 OR
     p_meters IS NULL OR p_meters<=0 OR p_meters>=9007199254741 OR p_meters<>round(p_meters,3) OR
     jsonb_typeof(p_rows) IS DISTINCT FROM 'array' THEN
    RETURN jsonb_build_object('ok',false,'message','실물 LOT 번호, 작업자와 연결 길이를 확인하세요.');
  END IF;
  SELECT m.stock INTO balance FROM public.momos_materials m
    WHERE m.id=p_material_id AND m.code='CFP0105' AND m.kind='풀패키지'
      AND m.unit='m' AND m.active IS NOT FALSE AND m.merged_into IS NULL FOR UPDATE;
  IF NOT FOUND OR balance IS NULL OR balance<0 OR balance>=9007199254741 OR balance<>round(balance,3) THEN
    RETURN jsonb_build_object('ok',false,'message','자동롤 장부를 다시 확인하세요.');
  END IF;
  SELECT s.value INTO data FROM public.momos_settings s WHERE s.key='mat_lots' FOR UPDATE;
  IF NOT FOUND OR jsonb_typeof(data) IS DISTINCT FROM 'object' THEN
    RETURN jsonb_build_object('ok',false,'message','공용 LOT 장부를 확인할 수 없습니다.');
  END IF;
  bins := coalesce(data->k,'[]'::jsonb);
  IF jsonb_typeof(bins) IS DISTINCT FROM 'array' THEN
    RETURN jsonb_build_object('ok',false,'message','자동롤 LOT 목록을 확인하세요.');
  END IF;
  IF EXISTS (SELECT FROM jsonb_array_elements(bins) b WHERE
      coalesce(btrim(b->>'lot'),'')='' OR coalesce(b->>'qty','') !~ '^[0-9]+([.][0-9]{1,3})?$' OR
      coalesce(b->>'u0','0') !~ '^[0-9]+([.][0-9]+)?$' OR coalesce(b->>'m0','0') !~ '^[0-9]+([.][0-9]+)?$') THEN
    RETURN jsonb_build_object('ok',false,'message','기존 LOT의 번호나 길이를 확인하세요.');
  END IF;
  SELECT b INTO prev FROM jsonb_array_elements(bins) b WHERE b->>'link_id'=p_idempotency LIMIT 1;
  IF FOUND THEN
    IF prev->>'lot'=sn AND (prev->>'qty')::numeric=p_meters AND prev->>'by'=worker THEN
      RETURN jsonb_build_object('ok',true,'linked',prev,'replay',true);
    END IF;
    RETURN jsonb_build_object('ok',false,'message','이미 처리한 요청입니다. LOT 현황을 확인하세요.');
  END IF;
  IF balance IS DISTINCT FROM p_expected OR bins IS DISTINCT FROM p_rows THEN
    RETURN jsonb_build_object('ok',false,'code','stale','message','장부나 LOT가 변경되었습니다. 새로고침 후 다시 확인하세요.');
  END IF;
  IF EXISTS (SELECT FROM jsonb_array_elements(bins) b WHERE lower(btrim(b->>'lot'))=lower(sn)) THEN
    RETURN jsonb_build_object('ok',false,'message','이미 등록된 LOT입니다. 기존 LOT 이력을 확인하세요.');
  END IF;
  -- 현장 카드의 lotLedger 및 _olot_guard와 같은 사용량 배분. 보류·예약분도 연결된 재고다.
  WITH usage_by_lot AS (
    SELECT btrim(r->>'lot') lot, sum(greatest(0,(r->>'qty')::numeric)*0.4) used_m
    FROM public.momos_settings s JOIN public.momos_orders o ON s.key='olot.'||o.id::text
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.value->'rows')='array' THEN s.value->'rows' ELSE '[]'::jsonb END) r
    WHERE s.key LIKE 'olot.%' AND s.value->>'mid'=k AND o.status<>'폐기'
      AND (o.log_id IS NOT NULL OR o.status IN ('생산완료','검수완료','출고완료'))
    GROUP BY 1
  ), receipts AS (
    SELECT btrim(b->>'lot') lot,i, (b->>'qty')::numeric qty,
      coalesce((b->>'u0')::numeric,0) u0,coalesce((b->>'m0')::numeric,0) m0
    FROM jsonb_array_elements(bins) WITH ORDINALITY t(b,i)
  ), split AS (
    SELECT z.*,least(qty,greatest(0,coalesce(u.used_m,0)-coalesce(sum(qty) OVER
      (PARTITION BY z.lot ORDER BY i ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0))) mine
    FROM receipts z LEFT JOIN usage_by_lot u USING(lot)
  )
  SELECT least(balance,coalesce(sum(greatest(0,qty-greatest(0,u0)-greatest(0,mine-m0))),0)) INTO linked FROM split;
  IF p_meters>balance-linked THEN
    RETURN jsonb_build_object('ok',false,'message','장부의 LOT 미연결 잔량을 초과합니다.');
  END IF;
  entry:=jsonb_build_object('lot',sn,'qty',p_meters,'date',(stamp AT TIME ZONE 'Asia/Seoul')::date,
    'at',stamp,'by',worker,'note','기존 재고 연결','link_id',p_idempotency);
  UPDATE public.momos_settings SET value=jsonb_set(data,ARRAY[k],bins||jsonb_build_array(entry)),
    updated_at=clock_timestamp(),updated_by=worker WHERE key='mat_lots';
  PERFORM public.write_audit('기존 재고 LOT 연결','CFP0105',sn||' · '||p_meters||' m · 장부 변동 없음',worker);
  RETURN jsonb_build_object('ok',true,'linked',entry,'replay',false);
END;
$link$;
REVOKE ALL ON FUNCTION public.link_existing_roll_lot_checked(uuid,numeric,jsonb,text,numeric,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.link_existing_roll_lot_checked(uuid,numeric,jsonb,text,numeric,text,text) TO authenticated;
NOTIFY pgrst,'reload schema';

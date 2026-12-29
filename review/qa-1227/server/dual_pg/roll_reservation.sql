-- 현재 로그인과 저장 권한 및 완료 이력 검사는 유지한다. 진행 중인 자동롤 예약만 같은 자재 행을 잠가 대조한다.
CREATE OR REPLACE FUNCTION public._olot_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  k text := coalesce(new.key, old.key);
  o public.momos_orders%rowtype;
  v uuid;
  mid text;
  bins jsonb;
  req jsonb;
  balance numeric;
  refused boolean;
BEGIN
  IF k NOT LIKE 'olot.%' THEN RETURN coalesce(new, old); END IF;
  BEGIN v := substr(k, 6)::uuid; EXCEPTION WHEN invalid_text_representation THEN RETURN coalesce(new, old); END;
  SELECT * INTO o FROM public.momos_orders WHERE id = v;
  IF NOT FOUND THEN RETURN coalesce(new, old); END IF;
  IF o.status IN ('생산완료','검수완료','출고완료') THEN
    PERFORM public._lot_apply(o.id, o.order_no, public._lot_check(o.id, o.product_id, o.lot, CASE WHEN tg_op = 'DELETE' THEN null ELSE new.value END, true));
    RETURN coalesce(new, old);
  END IF;
  IF tg_op = 'DELETE' OR o.status='폐기' OR o.log_id IS NOT NULL THEN RETURN coalesce(new, old); END IF;
  mid := new.value->>'mid';
  req := new.value->'rows';
  IF mid IS NULL OR req IS NULL OR req='[]'::jsonb THEN RETURN new; END IF;

  -- 서로 다른 작업지시라도 현실의 한 롤을 함께 쓴다. 잠금 뒤 별도 SQL로 최근 저장된 예약까지 읽는다.
  SELECT m.stock INTO balance FROM public.momos_materials m
    WHERE m.id::text=mid AND m.code='CFP0105' AND m.kind='풀패키지' AND m.unit='m'
      AND m.active IS NOT FALSE AND m.merged_into IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN new; END IF;
  IF jsonb_typeof(req) IS DISTINCT FROM 'array' OR balance IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='P6401', MESSAGE='자동롤 장부와 LOT 입력을 다시 확인하세요.';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(req) r
             WHERE coalesce(btrim(r->>'lot'),'')='' OR coalesce(r->>'qty','') !~ '^[1-9][0-9]{0,15}$') THEN
    RAISE EXCEPTION USING ERRCODE='P6401', MESSAGE='자동롤 LOT와 양품 수량을 다시 확인하세요.';
  END IF;
  SELECT s.value->mid INTO bins FROM public.momos_settings s WHERE s.key='mat_lots' FOR SHARE;
  IF jsonb_typeof(bins) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION USING ERRCODE='P6401', MESSAGE='자동롤 입고 LOT를 다시 확인하세요.';
  END IF;

  -- 화면 lotLedger와 동일하게 완료된 사용량과 기준 스냅숏을 먼저 배분한다.
  -- 같은 번호가 여러 입고 행에 있어도 다른 지시의 예약은 한 번만 뺀다.
  WITH usage_by_lot AS (
    SELECT btrim(r->>'lot') AS lot,
      coalesce(sum(greatest(0,(r->>'qty')::numeric)*0.4) FILTER (WHERE done),0) AS used_m,
      coalesce(sum(greatest(0,(r->>'qty')::numeric)*0.4) FILTER (WHERE NOT done),0) AS held_m
    FROM (
      SELECT s.value, j.log_id IS NOT NULL OR j.status IN ('생산완료','검수완료','출고완료') AS done
      FROM public.momos_settings s JOIN public.momos_orders j ON s.key='olot.'||j.id::text
      WHERE s.key LIKE 'olot.%' AND s.value->>'mid'=mid AND j.status<>'폐기' AND j.id<>v
    ) active_orders
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(value->'rows')='array' THEN value->'rows' ELSE '[]'::jsonb END) r
    GROUP BY 1
  ), receipts AS (
    SELECT btrim(b->>'lot') lot, i, (b->>'qty')::numeric AS qty,
        coalesce((b->>'u0')::numeric,0) u0, coalesce((b->>'m0')::numeric,0) m0,
        CASE WHEN (b->>'hold')::boolean THEN 2 WHEN (b->>'cur')::boolean THEN 0 ELSE 1 END AS priority
    FROM jsonb_array_elements(bins) WITH ORDINALITY t(b,i)
  ), split AS (
    SELECT z.*, least(qty,greatest(0,u.used_m-coalesce(sum(qty) OVER
      (PARTITION BY z.lot ORDER BY i ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0))) mine
    FROM receipts z LEFT JOIN usage_by_lot u USING(lot)
  ), capacity AS (
    SELECT lot,i,priority,greatest(0,qty-greatest(0,u0)-greatest(0,mine-m0)) AS cap FROM split
  ), balances AS (
    -- 정방향 선입선출 차감과 같은 결과가 되도록 남은 재고를 역순으로 배분한다.
    SELECT lot,priority,least(cap,greatest(0,balance-coalesce(sum(cap) OVER
      (ORDER BY priority DESC,i DESC ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),0))) AS left_m FROM capacity
  ), available AS (
    SELECT lot, bool_or(priority=2) AS blocked, sum(round(left_m,3)) AS usable FROM balances GROUP BY lot
  ), requested AS (
    SELECT btrim(r->>'lot') lot, sum((r->>'qty')::numeric)*0.4 AS want FROM jsonb_array_elements(req) r GROUP BY 1
  )
  SELECT EXISTS(SELECT 1 FROM requested x LEFT JOIN available a USING(lot) LEFT JOIN usage_by_lot u USING(lot)
    WHERE a.lot IS NULL OR a.blocked OR x.want+coalesce(u.held_m,0)>a.usable) INTO refused;
  IF refused THEN
    RAISE EXCEPTION USING ERRCODE='P6401', MESSAGE='자동롤 LOT가 없거나 보류 중이거나 다른 지시의 예약을 제외한 잔량이 부족합니다. 새로고침 후 다시 지정하세요.';
  END IF;
  RETURN new;
END
$function$;

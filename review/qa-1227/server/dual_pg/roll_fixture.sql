-- Fixture to run only inside the disposable dual_pg database, after mat_races.
ALTER TABLE public.momos_materials ADD COLUMN IF NOT EXISTS unit text;
ALTER TABLE public.momos_orders ADD COLUMN IF NOT EXISTS order_no text, ADD COLUMN IF NOT EXISTS lot text;
CREATE TABLE public.momos_settings (key text PRIMARY KEY, value jsonb);
CREATE TABLE public.qa_roll_audit (code text);

CREATE FUNCTION public._lot_check(uuid,uuid,text,jsonb,boolean) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('code', CASE WHEN $4 IS NULL THEN 'delete' ELSE 'done' END);
$$;
CREATE FUNCTION public._lot_apply(uuid,text,jsonb) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.qa_roll_audit VALUES ($3->>'code');
$$;
INSERT INTO public.momos_materials(id,stock,kind,unit,code)
 VALUES (qa_id(73001),0.8,'풀패키지','m','CFP0105'),(qa_id(73002),0,'봉투','EA','QA-BAG');
INSERT INTO public.momos_orders(id,work_date,product_id,status,qty_done,log_id)
 SELECT public.qa_id(n),DATE '2020-01-01',public.qa_id(73003),'생산중',0,NULL
 FROM generate_series(73101,73105) n;

CREATE FUNCTION public.qa_roll_stock(p_stock numeric, p_lots jsonb DEFAULT '[{"lot":"A","qty":0.8}]') RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM public.momos_settings WHERE key LIKE 'olot.%';
  DELETE FROM public.qa_roll_audit;
  UPDATE public.momos_orders SET status='생산중',log_id=NULL WHERE product_id=public.qa_id(73003);
  UPDATE public.momos_materials SET stock=p_stock WHERE id=public.qa_id(73001);
  INSERT INTO public.momos_settings(key,value) VALUES ('mat_lots',jsonb_build_object(public.qa_id(73001)::text,p_lots))
    ON CONFLICT(key) DO UPDATE SET value=excluded.value;
END $$;
-- The trigger will see both INSERT and UPDATE when the reservation already exists.
CREATE FUNCTION public.qa_roll_save(n integer, rows_in jsonb, mid_in integer DEFAULT 73001) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.momos_settings(key,value) VALUES ('olot.'||public.qa_id(73100+n)::text,
      jsonb_build_object('mid',public.qa_id(mid_in)::text,'rows',rows_in))
    ON CONFLICT(key) DO UPDATE SET value=excluded.value;
  RETURN 'saved';
EXCEPTION WHEN SQLSTATE 'P6401' THEN RETURN 'blocked';
END $$;
CREATE FUNCTION public.qa_roll_one(n integer, q numeric, lot_in text DEFAULT 'A') RETURNS text LANGUAGE sql AS $$
  SELECT public.qa_roll_save(n,jsonb_build_array(jsonb_build_object('lot',lot_in,'qty',q)));
$$;
CREATE FUNCTION public.qa_roll_use() RETURNS numeric LANGUAGE sql AS $$
  SELECT coalesce(sum((r->>'qty')::numeric),0) FROM public.momos_settings s
    JOIN public.momos_orders j ON s.key='olot.'||j.id::text
    CROSS JOIN LATERAL jsonb_array_elements(s.value->'rows') r
    WHERE s.value->>'mid'=public.qa_id(73001)::text AND j.status='생산중' AND j.log_id IS NULL;
$$;

-- Disposable, newly initialized PostgreSQL database only. No network access needed.
-- Refuse pre-existing app schemas and unexpected connections before creating anything.
DO $guard$
BEGIN
  IF inet_server_addr() IS NOT NULL AND inet_server_addr()::text NOT IN ('127.0.0.1','::1') THEN
    RAISE EXCEPTION 'Offline database only';
  END IF;
  IF to_regnamespace('auth') IS NOT NULL OR to_regnamespace('qa_lab') IS NOT NULL
     OR EXISTS (SELECT FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r','p','v','m','f'))
     OR EXISTS (SELECT FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname ~ '^(admin_undo_carry|carry_batch_kg|write_audit|put_stock_move)$') THEN
    RAISE EXCEPTION 'A fresh disposable PostgreSQL database is required';
  END IF;
END
$guard$;
DO $r$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END
$r$;
CREATE SCHEMA qa_lab;
CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA public,auth TO authenticated, anon;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('qa_lab.uid',true),'')::uuid
$$;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce(auth.uid()='a0000000-0000-4000-8000-000000000001'::uuid, false)
$$;
CREATE FUNCTION public.actor_name(uuid) RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'qa-actor'::text $$;
CREATE TABLE qa_lab.audit_log (action text, target text, detail text, actor text);
CREATE FUNCTION public.write_audit(text,text,text,text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO qa_lab.audit_log VALUES ($1,$2,$3,$4)
$$;
CREATE TABLE public.momos_mms (
  id uuid PRIMARY KEY, bean text, roast_date date, batch numeric, stock_kg numeric, hold boolean DEFAULT false
);
CREATE TABLE public.momos_adjust (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text, ref_id uuid, bean text, batch_code text, batch_full text,
  roast_date date, batch numeric, adj_date date, before numeric, after numeric, delta numeric, note text, "user" text, at timestamptz
);
CREATE TABLE public.momos_stock_moves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text, ref_type text, ref_id uuid, mms_id uuid, bean text,
  qty numeric, unit text, reason text, note text, at timestamptz, reverses uuid REFERENCES public.momos_stock_moves(id)
);
CREATE TABLE public.momos_products (id uuid PRIMARY KEY,bean text);
CREATE TABLE public.momos_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), status text, serial_full text, serial text, batch_plan text,
  product_id uuid REFERENCES public.momos_products(id), order_no text
);
CREATE FUNCTION public.put_stock_move(text,text,uuid,uuid,uuid,uuid,text,numeric,text,text,text,date,text,uuid)
  RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.momos_stock_moves(kind,ref_type,ref_id,mms_id,bean,qty,unit,reason,note,at,reverses)
   VALUES ($1,$2,$3,$6,$7,$8,$9,$10,$11,now(),$14) RETURNING id
$$;
-- Invented source carries 8.125 kg into the destination's original 12.375 kg.
INSERT INTO public.momos_mms(id,bean,roast_date,batch,stock_kg) VALUES
 ('10000000-0000-4000-8000-000000000001','QA블렌드','2026-10-01',1,0),
 ('10000000-0000-4000-8000-000000000002','QA블렌드','2026-10-02',1,20.500);
INSERT INTO public.momos_products VALUES ('50000000-0000-4000-8000-000000000001','QA블렌드');
INSERT INTO public.momos_adjust VALUES
 ('20000000-0000-4000-8000-000000000001','잔량 이월(출)','10000000-0000-4000-8000-000000000001',
  'QA블렌드','QA블렌드-26100101','2026-10-01-01','2026-10-01',1,'2026-10-02',8.125,0,-8.125,
  '→ 2026-10-02-01 배치로 이월 · 시험','qa-operator','2026-10-02 09:00:00+09'),
 ('20000000-0000-4000-8000-000000000002','잔량 이월(입)','10000000-0000-4000-8000-000000000002',
  'QA블렌드','QA블렌드-26100201','2026-10-02-01','2026-10-02',1,'2026-10-02',12.375,20.500,8.125,
  '← 2026-10-01-01 배치에서 이월 · 시험','qa-operator','2026-10-02 09:00:00+09');
INSERT INTO public.momos_stock_moves(id,kind,ref_type,ref_id,mms_id,bean,qty,unit,reason,note,at)
SELECT CASE WHEN delta<0 THEN '30000000-0000-4000-8000-000000000001'::uuid ELSE '30000000-0000-4000-8000-000000000002'::uuid END,
       '원두','carry',id,ref_id,bean,delta,'kg',kind,note,at
FROM public.momos_adjust;
-- Fail exactly the second appended movement inside the RPC when requested.
CREATE FUNCTION qa_lab.fail_second() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('qa_lab.fail_second',true)='yes' AND (SELECT count(*) FROM public.momos_stock_moves)=4 THEN
    RAISE SQLSTATE 'PQ002' USING MESSAGE='injected error on second movement';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fail_second AFTER INSERT ON public.momos_stock_moves FOR EACH ROW EXECUTE FUNCTION qa_lab.fail_second();

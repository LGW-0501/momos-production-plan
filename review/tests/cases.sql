-- Execute only after lab/fixture.sql and the candidate migration on the same disposable database.
-- Each case explicitly rolls back its own data, including successful reversals.
DO $$
BEGIN
  IF to_regclass('qa_lab.audit_log') IS NULL OR to_regprocedure('public.admin_undo_carry(uuid,uuid,text,numeric,numeric,boolean)') IS NULL THEN
    RAISE EXCEPTION 'Run the synthetic fixture and migration first';
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS qa_lab.results (test text PRIMARY KEY, passed boolean NOT NULL, detail text);
TRUNCATE qa_lab.results;
CREATE OR REPLACE FUNCTION qa_lab.snapshot() RETURNS jsonb LANGUAGE sql AS $$
SELECT jsonb_build_array(
  (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.momos_mms t),
  (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.momos_stock_moves t),
  (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.momos_adjust t),
  (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.momos_orders t),
  (SELECT jsonb_agg(to_jsonb(t)) FROM qa_lab.audit_log t))
$$;
DO $run$
DECLARE
  out_id constant uuid := '20000000-0000-4000-8000-000000000001';
  in_id constant uuid := '20000000-0000-4000-8000-000000000002';
  src constant uuid := '10000000-0000-4000-8000-000000000001';
  dst constant uuid := '10000000-0000-4000-8000-000000000002';
  admin_id constant text := 'a0000000-0000-4000-8000-000000000001';
  run_name text; uid_text text; a uuid; b uuid; x numeric; y numeric; note_text text; confirmed boolean;
  start_state jsonb; pristine jsonb; result jsonb; replay jsonb; after_first jsonb;
  did_error boolean; ok boolean; explain_text text;
BEGIN
  pristine := qa_lab.snapshot();
  FOREACH run_name IN ARRAY ARRAY[
    '01-admin-success','02-repeat-after-success','03-nonadmin','04-unsigned','05-anon',
    '06-mixed','07-unknown-confirm','08-empty-reason','09-null-measured','10-from-mismatch',
    '11-to-mismatch','12-sum-only-match','13-reversed-pair','14-same-id','15-missing-id',
    '16-insufficient','17-followup-consumed','18-net-zero-followup','19-followup-source',
    '20-missing-move','21-hold','22-different-bean','23-pair-time','24-pair-delta',
    '25-injected-second-failure','26-measured-negative','27-mismatched-pair','28-stock-drift','29-active-order','30-waiting-source','31-in-progress-source','32-different-month',
    '34-multi-dated',
    '35-multi-compact',
    '36-full-long',
    '37-legacy',
    '38-empty',
    '39-unknown',
    '40-other-full',
    '41-other-compact',
    '42-plan-other',
    '43-plan-match',
    '44-done',
    '45-boundary',
    '46-short-plan'
  ] LOOP
    BEGIN
      uid_text := admin_id; a:=out_id; b:=in_id; x:=8.125; y:=12.375;
      confirmed:=true; note_text:='시험용 실물 분리 확인'; did_error:=false; result:=NULL; replay:=NULL;
      PERFORM set_config('qa_lab.fail_second','no',true);
      CASE run_name
        WHEN '03-nonadmin' THEN uid_text:='a0000000-0000-4000-8000-000000000002';
        WHEN '04-unsigned' THEN uid_text:='';
        WHEN '05-anon' THEN uid_text:='';
        WHEN '06-mixed' THEN confirmed:=false;
        WHEN '07-unknown-confirm' THEN confirmed:=NULL;
        WHEN '08-empty-reason' THEN note_text:='     ';
        WHEN '09-null-measured' THEN x:=NULL;
        WHEN '10-from-mismatch' THEN x:=8.124;
        WHEN '11-to-mismatch' THEN y:=12.374;
        WHEN '12-sum-only-match' THEN x:=8.000; y:=12.500;
        WHEN '13-reversed-pair' THEN a:=in_id; b:=out_id;
        WHEN '14-same-id' THEN b:=out_id;
        WHEN '15-missing-id' THEN b:='20000000-0000-4000-8000-000000000404';
        WHEN '16-insufficient' THEN UPDATE public.momos_mms SET stock_kg=7 WHERE id=dst;
        WHEN '17-followup-consumed' THEN
          UPDATE public.momos_mms SET stock_kg=19.500 WHERE id=dst;
          INSERT INTO public.momos_stock_moves(kind,ref_type,ref_id,mms_id,bean,qty,unit,reason,at)
          VALUES ('원두','log',gen_random_uuid(),dst,'QA블렌드',-1,'kg','생산','2026-10-02 10:00:00+09');
        WHEN '18-net-zero-followup' THEN
          INSERT INTO public.momos_stock_moves(kind,ref_type,ref_id,mms_id,bean,qty,unit,reason,at) VALUES
            ('원두','log',gen_random_uuid(),dst,'QA블렌드',-1,'kg','생산','2026-10-02 10:00:00+09'),
            ('원두','count',gen_random_uuid(),dst,'QA블렌드',1,'kg','실측조정','2026-10-02 10:01:00+09');
        WHEN '19-followup-source' THEN
          INSERT INTO public.momos_stock_moves(kind,ref_type,ref_id,mms_id,bean,qty,unit,reason,at) VALUES
            ('원두','count',gen_random_uuid(),src,'QA블렌드',1,'kg','실측조정','2026-10-02 10:00:00+09'),
            ('원두','log',gen_random_uuid(),src,'QA블렌드',-1,'kg','생산','2026-10-02 10:01:00+09');
        WHEN '20-missing-move' THEN DELETE FROM public.momos_stock_moves WHERE mms_id=src;
        WHEN '21-hold' THEN UPDATE public.momos_mms SET hold=true WHERE id=dst;
        WHEN '22-different-bean' THEN UPDATE public.momos_mms SET bean='QA기타' WHERE id=src;
        WHEN '23-pair-time' THEN UPDATE public.momos_adjust SET at=at+interval '1 second' WHERE id=in_id;
        WHEN '24-pair-delta' THEN UPDATE public.momos_adjust SET delta=8.100 WHERE id=in_id;
        WHEN '25-injected-second-failure' THEN PERFORM set_config('qa_lab.fail_second','yes',true);
        WHEN '26-measured-negative' THEN x:=-8.125;
        WHEN '27-mismatched-pair' THEN
          b:='20000000-0000-4000-8000-000000000003';
          INSERT INTO public.momos_adjust(id,kind,ref_id,bean,batch_code,batch_full,roast_date,batch,adj_date,before,after,delta,note,"user",at) SELECT b,kind,ref_id,bean,batch_code,batch_full,roast_date,batch,adj_date,
            before,after,delta,note,"user",at+interval '30 seconds' FROM public.momos_adjust WHERE id=in_id;
          INSERT INTO public.momos_stock_moves(kind,ref_type,ref_id,mms_id,bean,qty,unit,reason,note,at)
            SELECT kind,ref_type,b,mms_id,bean,qty,unit,reason,note,at+interval '30 seconds'
            FROM public.momos_stock_moves WHERE ref_id=in_id;
        WHEN '28-stock-drift' THEN UPDATE public.momos_mms SET stock_kg=20.501 WHERE id=dst;
        WHEN '29-active-order' THEN
          INSERT INTO public.momos_orders(status,serial_full,serial,batch_plan,product_id,order_no)
          VALUES ('생산중','2026-10-02-01','0201','QA-26100201 10kg','50000000-0000-4000-8000-000000000001','QA-TEST-ONLY');
        WHEN '30-waiting-source','31-in-progress-source' THEN
          INSERT INTO public.momos_orders(status,serial_full,serial,batch_plan,product_id,order_no)
          VALUES (CASE WHEN run_name='30-waiting-source' THEN '대기' ELSE '진행중' END,'2026-10-01-01','0101','QA-26100101 8kg','50000000-0000-4000-8000-000000000001','QA-TEST-ONLY');
        WHEN '32-different-month' THEN
          INSERT INTO public.momos_orders(status,serial_full,serial,batch_plan,product_id,order_no)
          VALUES ('대기','2026-09-02-01','0201','QA-26090201 10kg','50000000-0000-4000-8000-000000000001','QA-TEST-ONLY');
        ELSE
          INSERT INTO public.momos_orders(status,serial_full,serial,batch_plan,product_id,order_no)
          SELECT z.st,z.sf,z.sn,z.plan_text,'50000000-0000-4000-8000-000000000001','QA-TEST-ONLY' FROM (VALUES
            ('34-multi-dated','생산중','2026-12-09-02 + 2026-10-02-01',NULL,NULL),
            ('35-multi-compact','대기','26100902+26100101',NULL,NULL),
            ('36-full-long','대기',NULL,'2026100201',NULL),
            ('37-legacy','대기','  ','0902·0101',NULL),
            ('38-empty','  ','2026-10-01-01',NULL,NULL),
            ('39-unknown',NULL,'26100201',NULL,NULL),
            ('40-other-full','대기','2025-10-01-01 + 2025-10-02-01','0101·0201',NULL),
            ('41-other-compact','대기','25100101+25100201','0101·0201',NULL),
            ('42-plan-other','대기',NULL,'0101·0201','QA-25100101 8kg + QA-25100201 12kg'),
            ('43-plan-match','대기','2026-09-02-01','0201','QA-26090201 12kg + QA-26100101 8kg'),
            ('44-done','생산완료','2026-10-01-01',NULL,NULL),
            ('45-boundary','대기','20261001010',NULL,NULL),
            ('46-short-plan','생산중',NULL,'0101','QA-26100101 8kg')
          ) z(case_name,st,sf,sn,plan_text) WHERE z.case_name=run_name;
          IF NOT FOUND AND run_name NOT IN ('01-admin-success','02-repeat-after-success') THEN RAISE EXCEPTION 'invalid fixture'; END IF;
      END CASE;
      start_state:=qa_lab.snapshot();
      PERFORM set_config('qa_lab.uid',uid_text,true);
      IF run_name='05-anon' THEN SET LOCAL ROLE anon; ELSE SET LOCAL ROLE authenticated; END IF;
      BEGIN
        result:=public.admin_undo_carry(a,b,note_text,x,y,confirmed);
      EXCEPTION
        WHEN insufficient_privilege THEN
          IF run_name NOT IN ('03-nonadmin','04-unsigned','05-anon') THEN RAISE; END IF;
          result:='{"ok":false,"code":"acl"}'::jsonb;
        WHEN SQLSTATE 'PQ002' THEN
          IF run_name<>'25-injected-second-failure' THEN RAISE; END IF;
          did_error:=true; result:='{"ok":false,"code":"PQ002"}'::jsonb;
      END;
      RESET ROLE;
      IF run_name IN ('01-admin-success','02-repeat-after-success','32-different-month','40-other-full','41-other-compact','42-plan-other','44-done','45-boundary') THEN
        IF result->'ok' IS DISTINCT FROM 'true'::jsonb OR result->'replay'='true'::jsonb THEN RAISE EXCEPTION 'success expected, received %',result; END IF;
        IF (SELECT stock_kg FROM public.momos_mms WHERE id=src) IS DISTINCT FROM 8.125
          OR (SELECT stock_kg FROM public.momos_mms WHERE id=dst) IS DISTINCT FROM 12.375
          OR (SELECT sum(stock_kg) FROM public.momos_mms) IS DISTINCT FROM 20.500 THEN RAISE EXCEPTION 'quantity mismatch'; END IF;
        IF (SELECT count(*) FROM public.momos_stock_moves) <> 4
           OR (SELECT count(*) FROM public.momos_adjust) <> 4
           OR (SELECT count(DISTINCT undo_of_carry) FROM public.momos_adjust WHERE undo_of_carry IN (out_id,in_id) AND undo_peer IS NOT NULL) <> 2
           OR (SELECT count(*) FROM public.momos_stock_moves s JOIN public.momos_stock_moves prev ON prev.id=s.reverses
               WHERE s.mms_id=prev.mms_id AND s.qty = -prev.qty AND prev.ref_type='carry') <> 2
           OR (SELECT count(*) FROM qa_lab.audit_log) <> 1 THEN RAISE EXCEPTION 'reverse ledger or audit shape invalid'; END IF;
        IF NOT ((qa_lab.snapshot()->1) @> (start_state->1) AND (qa_lab.snapshot()->2) @> (start_state->2)) THEN RAISE EXCEPTION 'original ledger mutated'; END IF;
        IF run_name='02-repeat-after-success' THEN
          after_first:=qa_lab.snapshot();
          SET LOCAL ROLE authenticated;
          replay:=public.admin_undo_carry(a,b,note_text,x,y,confirmed);
          RESET ROLE;
          IF replay->'ok' IS DISTINCT FROM 'true'::jsonb OR replay->'replay' IS DISTINCT FROM 'true'::jsonb OR after_first IS DISTINCT FROM qa_lab.snapshot() THEN RAISE EXCEPTION 'repeat not safe %',replay; END IF;
        END IF;
      ELSE
        IF result->'ok' IS DISTINCT FROM 'false'::jsonb THEN RAISE EXCEPTION 'expected refusal, received %',result; END IF;
        IF left(run_name,2)::int>=34 AND result->>'code' IS DISTINCT FROM 'order' THEN RAISE EXCEPTION 'expected order guard %',result; END IF;
        IF start_state IS DISTINCT FROM qa_lab.snapshot() THEN RAISE EXCEPTION 'rejected request changed data'; END IF;
        IF run_name='25-injected-second-failure' AND NOT did_error AND coalesce(result::text,'') NOT LIKE '%PQ002%' THEN
          RAISE EXCEPTION 'could not verify injected error %',result;
        END IF;
      END IF;
      RAISE SQLSTATE 'PQ777' USING MESSAGE='case completed, rolling back this subtransaction';
    EXCEPTION
      WHEN SQLSTATE 'PQ777' THEN ok:=true; explain_text:=coalesce(replay->>'code',result->>'code','ok');
      WHEN OTHERS THEN ok:=false; explain_text:=SQLSTATE||' '||SQLERRM;
    END;
    IF pristine IS DISTINCT FROM qa_lab.snapshot() THEN RAISE EXCEPTION 'fixture altered by %',run_name; END IF;
    INSERT INTO qa_lab.results VALUES (run_name,ok,explain_text);
  END LOOP;
END
$run$;
DO $case$
DECLARE
  a constant uuid := '20000000-0000-4000-8000-000000000001';
  b constant uuid := '20000000-0000-4000-8000-000000000002';
  pristine jsonb := qa_lab.snapshot();
  checkpoint jsonb;
  r jsonb;
BEGIN
  BEGIN
    PERFORM set_config('qa_lab.uid','a0000000-0000-4000-8000-000000000001',true);
    r:=public.admin_undo_carry(a,b,'가상 원두 분리 시험',8.125,12.375,true);
    IF r->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'setup failed %',r; END IF;
    UPDATE public.momos_stock_moves SET reverses=CASE WHEN reverses='30000000-0000-4000-8000-000000000001'
      THEN '30000000-0000-4000-8000-000000000002'::uuid ELSE '30000000-0000-4000-8000-000000000001'::uuid END
      WHERE ref_type='carry_undo';
    IF NOT FOUND THEN RAISE EXCEPTION 'missing reverse moves'; END IF;
    checkpoint:=qa_lab.snapshot();
    r:=public.admin_undo_carry(a,b,'가상 원두 분리 시험',8.125,12.375,true);
    IF r->>'ok' IS DISTINCT FROM 'false' OR r->>'code' IS DISTINCT FROM 'incomplete' OR qa_lab.snapshot() IS DISTINCT FROM checkpoint
      THEN RAISE EXCEPTION 'crossed movement reference not refused %',r; END IF;
    RAISE SQLSTATE 'QQ123' USING MESSAGE='rollback crossed replay fixture';
  EXCEPTION WHEN SQLSTATE 'QQ123' THEN NULL;
  END;
  IF qa_lab.snapshot() IS DISTINCT FROM pristine THEN RAISE EXCEPTION 'fixture drift'; END IF;
  INSERT INTO qa_lab.results VALUES ('33-crossed-replay',true,'incomplete');
END
$case$;
SELECT test,passed,detail FROM qa_lab.results ORDER BY test;

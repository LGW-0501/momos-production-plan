"""Synthetic two-backend tests in the socket-only temporary cluster, after rework_races."""
import time

GUARD = """
DO $qa$
BEGIN
  IF current_user <> 'qa' OR inet_server_addr() IS NOT NULL
     OR current_setting('listen_addresses') <> ''
     OR current_setting('data_directory') !~ '^/(private/)?tmp/qa12-[^/]+/pg$'
     OR to_regclass('public.qa_rw_balance') IS NULL OR to_regnamespace('qa_roast') IS NOT NULL THEN
    RAISE EXCEPTION 'Only for a new disposable dual_pg cluster following the rework tests';
  END IF;
END $qa$;
"""

# Only the added correction guards below are from the patch (schema renamed).
# The old/new receipts, cancellation and ledger are deliberately simple test doubles.
DDL = """
CREATE SCHEMA qa_roast;
CREATE FUNCTION qa_roast.id(int) RETURNS uuid LANGUAGE sql AS $q$ SELECT md5('fixture-'||$1::text)::uuid $q$;
CREATE FUNCTION qa_roast.may(text) RETURNS boolean LANGUAGE sql AS $q$ SELECT $1='roast' $q$;
CREATE FUNCTION qa_roast.deny_err(text) RETURNS jsonb LANGUAGE sql AS $q$ SELECT '{"ok":false}'::jsonb $q$;
CREATE TABLE qa_roast.momos_mms(
    id uuid primary key,bean text,roast_date date,batch int,stock_kg numeric,in_kg numeric,in_date date,hold boolean);
CREATE TABLE qa_roast.momos_roast_lines(
    id uuid primary key,mms_id uuid,bean text,roast_date date,batch_no int,kg numeric,done boolean);
CREATE TABLE qa_roast.momos_stock_moves(
    mms_id uuid,ref_id uuid,ref_type text,reason text,qty numeric);
CREATE TABLE qa_roast.momos_holds(mms_id uuid);

CREATE FUNCTION qa_roast.reset_example() RETURNS void LANGUAGE plpgsql SET search_path=qa_roast AS $q$
BEGIN
  TRUNCATE momos_mms,momos_roast_lines,momos_stock_moves,momos_holds;
  INSERT INTO momos_mms VALUES(id(1),'sample',current_date,1,54,54,current_date,false);
  INSERT INTO momos_roast_lines VALUES(id(10),id(1),'sample',current_date,1,54,true);
  INSERT INTO momos_stock_moves VALUES(id(1),id(10),'roast_line','입고',54);
END $q$;
CREATE FUNCTION qa_roast.unreceive_batch(target uuid,text) RETURNS jsonb LANGUAGE plpgsql SET search_path=qa_roast AS $q$
BEGIN
  PERFORM 1 FROM momos_mms WHERE id=target FOR UPDATE;
  IF NOT FOUND THEN RETURN '{"ok":false}'::jsonb; END IF;
  DELETE FROM momos_stock_moves WHERE mms_id=target;
  DELETE FROM momos_mms WHERE id=target;
  UPDATE momos_roast_lines SET done=false,mms_id=null WHERE mms_id=target;
  RETURN jsonb_build_object('ok',true,'line_id',id(10));
END $q$;
CREATE FUNCTION qa_roast.action(kind text) RETURNS text LANGUAGE plpgsql SET search_path=qa_roast AS $q$
DECLARE
  p_expected jsonb:=jsonb_build_object('previous_mms_id',id(1));
  p_in_date date:=current_date;
  d date:=current_date;
  n int:=2;
  v_kg numeric:=case when kind='correct' then 52 else 53 end;
  l qa_roast.momos_roast_lines%rowtype;
  result jsonb;
  correction boolean := coalesce(p_expected ? 'previous_mms_id',false);
  prior qa_roast.momos_mms%rowtype;
BEGIN
  IF kind='cancel' THEN
    result:=qa_roast.unreceive_batch(id(1),null);
    RETURN CASE WHEN (result->>'ok')::boolean THEN 'saved' ELSE 'blocked' END;
  ELSIF kind IN ('use','hold') THEN
    UPDATE momos_mms SET stock_kg=CASE WHEN kind='use' THEN 49 ELSE 54 END,hold=(kind='hold') WHERE id=qa_roast.id(1);
    IF NOT FOUND THEN RETURN 'blocked'; END IF;
    IF kind='use' THEN INSERT INTO momos_stock_moves VALUES(id(1),id(20),'use','test',-5); END IF;
    RETURN 'saved';
  END IF;
  -- A receipt correction, unlike a new receipt, also requires edit permission.
  -- Lock the exact previous stock first, in the same order as unreceive_batch.
  if correction then
    if qa_roast.may('roast') is not true then return qa_roast.deny_err('roast'); end if;
    select * into prior from qa_roast.momos_mms where id=(p_expected->>'previous_mms_id')::uuid for update;
    if not found then raise exception '이전 입고가 변경됐습니다. 다시 입고하지 말고 새로고침하세요.'; end if;
  end if;
  SELECT * INTO STRICT l FROM momos_roast_lines WHERE id=qa_roast.id(10) FOR UPDATE;
  PERFORM pg_advisory_xact_lock(hashtext('fixture|'||d::text));
  if correction then
    if l.done is not true or l.mms_id is distinct from prior.id or prior.hold is true
       or prior.bean is distinct from l.bean or prior.roast_date is distinct from l.roast_date
       or prior.batch is distinct from l.batch_no or prior.in_date is distinct from p_in_date
       or prior.in_kg is distinct from l.kg or prior.stock_kg is distinct from l.kg
       or d is distinct from l.roast_date or (n=l.batch_no and v_kg=l.kg)
       or exists(select 1 from qa_roast.momos_holds where mms_id=prior.id)
       or exists(select 1 from qa_roast.momos_roast_lines where id<>l.id and mms_id=prior.id)
       or (select count(*) from qa_roast.momos_stock_moves where mms_id=prior.id)<>1
       or not exists(select 1 from qa_roast.momos_stock_moves where mms_id=prior.id and ref_id=l.id
            and ref_type='roast_line' and reason='입고' and qty=l.kg) then
      raise exception '기존 배치의 입고 내역, 보류 또는 잔량을 확인하세요. 정정하지 않았습니다.';
    end if;
    -- Nested cancellation and receipt are one transaction. Any later error rolls both back.
    result:=qa_roast.unreceive_batch(prior.id,null);
    if result->'ok' is distinct from 'true'::jsonb or (result->>'line_id')::uuid is distinct from l.id
       or exists(select 1 from qa_roast.momos_mms where id=prior.id) then
      raise exception '%',coalesce(result->>'message','기존 배치의 입고를 확인하지 못했습니다.');
    end if;
  end if;
  IF kind='fail' THEN RAISE EXCEPTION 'simulated re-receipt failure'; END IF;
  INSERT INTO momos_mms VALUES(id(2),'sample',d,n,v_kg,v_kg,d,false);
  INSERT INTO momos_stock_moves VALUES(id(2),id(10),'roast_line','입고',v_kg);
  UPDATE momos_roast_lines SET done=true,mms_id=qa_roast.id(2),kg=v_kg,batch_no=n;
  RETURN 'saved';
EXCEPTION WHEN raise_exception THEN
  IF kind='fail' AND sqlerrm='simulated re-receipt failure' THEN RETURN 'rolled-back'; END IF;
  RETURN 'blocked';
END $q$;
"""

STATE = """
SELECT coalesce(sum(stock_kg),0),count(*),count(*) filter(where hold),
       (select coalesce(sum(qty),0) from qa_roast.momos_stock_moves),
       (select count(*) from qa_roast.momos_stock_moves),
       (select count(*) from qa_roast.momos_roast_lines l join qa_roast.momos_mms m on m.id=l.mms_id
         and l.done and m.batch=l.batch_no and m.in_kg=l.kg)
FROM qa_roast.momos_mms;
"""
EXPECTED = {
    'original':'54|1|0|54|1|1', 'correct':'52|1|0|52|1|1', 'other':'53|1|0|53|1|1',
    'hold':'54|1|1|54|1|1', 'use':'49|1|0|49|2|1', 'cancel':'0|0|0|0|0|0'
}


def roast_races(a,b):
    assert __debug__ and a.pid!=b.pid
    a.run(GUARD)
    a.run(DDL)
    def statement(kind):
        assert kind in EXPECTED or kind=='fail'
        return "SELECT qa_roast.action('%s');" % kind
    seed='SELECT qa_roast.reset_example();'
    a.run(seed)
    assert a.one(statement('fail'))=='rolled-back'
    assert a.one(STATE)==EXPECTED['original']
    pairs=[('correct','other'),('other','correct'),('use','correct'),('correct','use'),
           ('hold','correct'),('correct','hold'),('cancel','correct'),('correct','cancel')]
    for first,second in pairs:
        for undo in (False,True):
            label=(first,second,'rollback' if undo else 'commit')
            a.run(seed)
            assert a.one('BEGIN; '+statement(first))=='saved',label
            b.send('BEGIN; '+statement(second))
            end=time.monotonic()+6
            while a.one(f'SELECT {a.pid}=ANY(pg_blocking_pids({b.pid}));')!='t':
                if time.monotonic()>=end:
                    a.run('ROLLBACK;')
                    raise AssertionError((label,'missing lock wait',b.receive()))
                time.sleep(.01)
            a.run('ROLLBACK;' if undo else 'COMMIT;')
            right,=b.receive()
            b.run('COMMIT;')
            assert right==('saved' if undo else 'blocked'),(label,right)
            expected=EXPECTED[second if undo else first]
            assert a.one(STATE)==expected,(label,a.one(STATE),expected)
            assert b.one(statement('correct'))=='blocked',label
            assert a.one(STATE)==expected,(label,'stale retry changed state')
            print('PASS roast', label, expected, flush=True)
    print('Verified 16 blocked roast correction races, stale retries and post-cancel rollback',flush=True)

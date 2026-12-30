"""Socket-only disposable PostgreSQL. Import rework_races after two_sessions starts its two test connections."""
from pathlib import Path
import json
import re
import time

GUARD = """
DO $safe$
BEGIN
  IF current_user <> 'qa' OR inet_server_addr() IS NOT NULL
     OR current_setting('listen_addresses') <> ''
     OR current_setting('data_directory') !~ '^/(private/)?tmp/qa12-[^/]+/pg$'
     OR to_regclass('public.momos_logs') IS NOT NULL
     OR to_regclass('public.momos_rework') IS NOT NULL
     OR to_regclass('public.momos_rework_in') IS NOT NULL
     OR to_regclass('public.qa_rw_balance') IS NOT NULL THEN
    RAISE EXCEPTION 'Only for an unused disposable dual_pg fixture';
  END IF;
END $safe$;
"""

# The three guard fragments are inserted verbatim in separate mock functions.
# Ledger and receipts below are synthetic fixtures, not the application's actual RPCs.
DDL = """
CREATE TABLE public.momos_logs(
  id uuid PRIMARY KEY, product_id uuid, qty_ea numeric, rework boolean DEFAULT false,
  source text DEFAULT 'manual', status text DEFAULT 'pending', void_of uuid, voided_at timestamptz);
CREATE TABLE public.momos_rework(id uuid PRIMARY KEY, log_id uuid, product_id uuid, qty numeric, cancelled_at timestamptz);
CREATE TABLE public.momos_rework_in(rework_id uuid, log_id uuid);
CREATE TABLE public.qa_rw_balance(n integer PRIMARY KEY, qty integer CHECK (qty>=0));
CREATE TABLE public.qa_rw_moves(n integer, delta integer);
CREATE TABLE public.qa_rw_receipts(k text PRIMARY KEY, answer jsonb NOT NULL);
CREATE FUNCTION qa_rw_id(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('00000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid
$$;
CREATE FUNCTION qa_rw_reset(chain boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  TRUNCATE momos_logs,momos_rework,momos_rework_in,qa_rw_balance,qa_rw_moves,qa_rw_receipts;
  INSERT INTO qa_rw_balance VALUES(0,0),(1,20),(2,0);
  INSERT INTO momos_logs(id,product_id,qty_ea,rework,source)
    VALUES(qa_rw_id(10),qa_rw_id(1),20,chain,CASE WHEN chain THEN 'rework' ELSE 'manual' END);
  IF chain THEN
    INSERT INTO momos_rework VALUES(qa_rw_id(20),qa_rw_id(10),qa_rw_id(1),20,NULL);
  END IF;
END $$;
CREATE FUNCTION qa_rw_void() RETURNS jsonb LANGUAGE plpgsql AS $mock$
DECLARE l momos_logs%rowtype;
BEGIN
  SELECT * INTO STRICT l FROM momos_logs WHERE id=qa_rw_id(10) FOR UPDATE;
  IF l.voided_at IS NOT NULL THEN RETURN '{"ok":false,"code":"already_void"}'::jsonb; END IF;
  <<void_log>>
  UPDATE momos_logs SET status='void',voided_at=now() WHERE id=l.id;
  INSERT INTO momos_logs(id,product_id,qty_ea,void_of) VALUES(qa_rw_id(30),l.product_id,-20,l.id);
  INSERT INTO qa_rw_moves VALUES(1,-20);
  RETURN '{"ok":true,"op":"void"}'::jsonb;
END $mock$;
CREATE FUNCTION qa_rw_undo() RETURNS jsonb LANGUAGE plpgsql AS $mock$
DECLARE w momos_rework%rowtype;
BEGIN
  SELECT * INTO STRICT w FROM momos_rework WHERE id=qa_rw_id(20) FOR UPDATE;
  IF w.cancelled_at IS NOT NULL THEN RETURN '{"ok":false,"code":"already_cancelled"}'::jsonb; END IF;
  <<undo_rework>>
  UPDATE momos_rework SET cancelled_at=now() WHERE id=w.id;
  INSERT INTO momos_logs(id,product_id,qty_ea,void_of) VALUES(qa_rw_id(30),w.product_id,-20,w.log_id);
  INSERT INTO qa_rw_moves VALUES(1,-20),(0,20);
  RETURN '{"ok":true,"op":"undo"}'::jsonb;
END $mock$;
CREATE FUNCTION qa_rw_input() RETURNS jsonb LANGUAGE plpgsql AS $mock$
DECLARE p_inputs jsonb := jsonb_build_array(jsonb_build_object(
  'log_id',qa_rw_id(10),'product_id',qa_rw_id(1),'qty',15));
BEGIN
  <<do_rework>>
  INSERT INTO momos_logs(id,product_id,qty_ea,rework,source) VALUES(qa_rw_id(11),qa_rw_id(2),15,true,'rework');
  INSERT INTO momos_rework VALUES(qa_rw_id(21),qa_rw_id(11),qa_rw_id(2),15,NULL);
  INSERT INTO momos_rework_in VALUES(qa_rw_id(21),qa_rw_id(10));
  INSERT INTO qa_rw_moves VALUES(1,-15),(2,15);
  RETURN '{"ok":true,"op":"input"}'::jsonb;
END $mock$;
CREATE FUNCTION qa_rw_request(action text) RETURNS jsonb LANGUAGE plpgsql AS $mock$
DECLARE answer0 jsonb;
BEGIN
  -- Distinct operations use distinct keys. Only exact retries share this fixture lock.
  PERFORM pg_advisory_xact_lock(hashtextextended('qa_rw_'||action,0));
  SELECT answer INTO answer0 FROM qa_rw_receipts WHERE k=action;
  IF FOUND THEN RETURN answer0; END IF;
  CASE action
    WHEN 'input' THEN answer0 := qa_rw_input();
    WHEN 'void' THEN answer0 := qa_rw_void();
    WHEN 'undo' THEN answer0 := qa_rw_undo();
    ELSE RAISE EXCEPTION 'unknown mock operation';
  END CASE;
  IF (answer0->>'ok')::boolean THEN
    UPDATE qa_rw_balance p SET qty=p.qty+d.delta FROM qa_rw_moves d WHERE d.n=p.n;
    INSERT INTO qa_rw_receipts VALUES(action,answer0);
  END IF;
  RETURN answer0;
END $mock$;
"""
STATE = """
SELECT array_agg(qty ORDER BY n),
  (SELECT count(*) FROM qa_rw_moves),
  (SELECT coalesce(sum(delta),0) FROM qa_rw_moves),
  (SELECT count(*) FROM momos_logs WHERE void_of IS NOT NULL),
  (SELECT count(*) FROM momos_rework_in),
  (SELECT count(*) FROM momos_rework WHERE cancelled_at IS NOT NULL),
  (SELECT count(*) FROM qa_rw_receipts),
  (SELECT count(*) FROM momos_logs),
  (SELECT count(*) FROM momos_logs WHERE voided_at IS NOT NULL),
  (SELECT count(*) FROM momos_rework WHERE id=qa_rw_id(21)),
  bool_and(qty = (CASE WHEN n=1 THEN 20 ELSE 0 END) +
    coalesce((SELECT sum(delta) FROM qa_rw_moves d WHERE d.n=p.n),0))
FROM qa_rw_balance p;
"""
EXPECTED = {
    'input': '{0,5,15}|2|0|0|1|0|1|2|0|1|t',
    'void': '{0,0,0}|1|-20|1|0|0|1|2|1|0|t',
    'undo': '{20,0,0}|2|0|1|0|1|1|2|0|0|t',
}


def build_ddl(source):
    fragments = re.findall(r"\('public\.(\w+)\([^']*\)','[a-f0-9]+',\$anchor\$.*?\$anchor\$,\$added\$(.*?)\$added\$", source, re.S)
    assert len(fragments) == 3 and {x[0] for x in fragments} == {'void_log','undo_rework','do_rework'}
    ddl = DDL
    for key, block in fragments:
        token = '<<'+key+'>>'
        assert ddl.count(token) == 1
        ddl = ddl.replace(token, block)
    return ddl


def rework_races(a,b):
    if not __debug__ or a.pid == b.pid:
        raise RuntimeError('two separate disposable QA sessions required')
    source = Path(__file__).with_name('cross_guard.sql').read_text(encoding='utf-8')
    for conn in (a,b):
        conn.run(GUARD)
        assert conn.one('SHOW transaction_isolation;') == 'read committed'
    a.run(build_ddl(source))
    def statement(action):
        assert action in EXPECTED
        return f"SELECT qa_rw_request('{action}');"

    def race(first,second,rollback):
        chain = 'undo' in (first,second)
        title = (first,second,'rollback' if rollback else 'commit')
        a.run('SELECT qa_rw_reset(' + ('true' if chain else 'false') + ');')
        left = json.loads(a.one('BEGIN; ' + statement(first)))
        assert left == {'ok':True,'op':first}, (title,left)
        b.send('BEGIN; ' + statement(second))
        end = time.monotonic()+6
        while a.one(f"SELECT {a.pid}=ANY(pg_blocking_pids({b.pid}));") != 't':
            if time.monotonic() >= end:
                a.run('ROLLBACK;')
                raise AssertionError((title,'competitor not blocked',b.receive()))
            time.sleep(0.01)
        a.run('ROLLBACK;' if rollback else 'COMMIT;')
        row, = b.receive()
        right = json.loads(row)
        b.run('COMMIT;')
        winner = second if rollback else first
        if rollback or first==second:
            assert right == {'ok':True,'op':second}, (title,right)
        else:
            assert right.get('ok') is False and right.get('code')=='reversal_conflict', (title,right)
        state = a.one(STATE)
        assert state == EXPECTED[winner], (title,state,EXPECTED[winner])
        for op in [winner, second if not rollback else first]:
            answer = json.loads(b.one(statement(op)))
            if op==winner:
                assert answer == {'ok':True,'op':winner}, (title,answer)
            else:
                assert answer.get('ok') is False and answer.get('code')=='reversal_conflict', (title,answer)
            assert a.one(STATE)==state, (title,'changed by retry')
        print('PASS rework', title, 'winner', winner, 'ledger',state,flush=True)
    pairs = [('void','input'),('input','void'),('undo','input'),('input','undo'),
             ('input','input'),('void','void'),('undo','undo')]
    for first,second in pairs:
        for rollback in (False,True):
            race(first,second,rollback)
    print('Verified',len(pairs)*2,'blocked rework races with replay and conservation',flush=True)

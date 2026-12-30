"""Synthetic material/LOT transaction pairs. Invoke only after roast_races in dual_pg."""
import time

GUARD = """
DO $qa$
BEGIN
  IF current_user <> 'qa' OR inet_server_addr() IS NOT NULL
     OR current_setting('listen_addresses') <> ''
     OR current_setting('data_directory') !~ '^/(private/)?tmp/qa12-[^/]+/pg$'
     OR to_regclass('qa_roast.momos_mms') IS NULL OR to_regnamespace('qa_pair') IS NOT NULL THEN
    RAISE EXCEPTION 'Only for the disposable dual_pg cluster after the roast fixture';
  END IF;
END $qa$;
"""

# Mock tables, synthetic lots and test-only helpers. No server definitions, credentials or live data.
DDL = """
CREATE SCHEMA qa_pair;
CREATE TABLE qa_pair.item(k text primary key,stock numeric,unit text);
CREATE TABLE qa_pair.settings(k text primary key,ledger jsonb);
CREATE TABLE qa_pair.moves(token text primary key,qty numeric);
CREATE FUNCTION qa_pair.starting_lots() RETURNS jsonb LANGUAGE sql AS $q$
  SELECT '[{"lot":"A","qty":80,"u0":9.9,"loss":1.2}]'::jsonb
$q$;
CREATE FUNCTION qa_pair.seed() RETURNS void LANGUAGE plpgsql SET search_path=qa_pair AS $q$
BEGIN
  TRUNCATE item,settings,moves;
  INSERT INTO item VALUES('roll',70.1,'m'),('bag',25,'EA');
  INSERT INTO settings VALUES('lots',jsonb_build_object('roll',starting_lots(),'bag','[{"lot":"Z","qty":25}]'::jsonb));
END $q$;
CREATE FUNCTION qa_pair.payload(kind text) RETURNS jsonb LANGUAGE plpgsql SET search_path=qa_pair AS $q$
DECLARE
  incoming boolean:=kind='in';
  delta numeric:=CASE WHEN incoming THEN 8.125 ELSE -0.375 END;
  proposed jsonb;
BEGIN
  IF incoming THEN
    proposed:=starting_lots()||jsonb_build_array(jsonb_build_object(
      'lot','B','qty',delta,'date',current_date,'at',current_date,'by','tester'));
  ELSE
    proposed:='[{"lot":"A","qty":80,"u0":10.275,"loss":1.575}]'::jsonb;
  END IF;
  RETURN jsonb_build_object('op','move_v1','kind',CASE WHEN incoming THEN '입고' ELSE '폐기' END,
    'idx',CASE WHEN incoming THEN 1 ELSE 0 END,'qty',delta,'rows',proposed,'note','test','token','qa-'||kind);
END $q$;
CREATE FUNCTION qa_pair.attempt(action text, failure text DEFAULT '') RETURNS text
LANGUAGE plpgsql SET search_path=qa_pair AS $q$
DECLARE
  q jsonb:=payload(action);
  before_lots jsonb:=starting_lots();
  delta numeric:=(q->>'qty')::numeric;
  book numeric;
  old_ledger jsonb;
  next_lots jsonb:=q->'rows';
  pos int:=(q->>'idx')::int;
BEGIN
  -- Each action starts from a screen showing the original stock and rows.
  IF action='peer' THEN
    PERFORM 1 FROM item WHERE k='bag' FOR UPDATE;
    UPDATE settings SET ledger=jsonb_set(ledger,'{bag,0,hold}','true') WHERE k='lots';
    RETURN 'saved';
  END IF;
  SELECT stock INTO STRICT book FROM item WHERE k='roll' FOR UPDATE;
  IF book<>70.1 THEN RETURN 'stale_stock'; END IF;
  IF action='book' THEN
    UPDATE item SET stock=book-1 WHERE k='roll';
    INSERT INTO moves VALUES('stock-only',-1);
    RETURN 'saved';
  END IF;
  SELECT ledger INTO STRICT old_ledger FROM settings WHERE k='lots' FOR UPDATE;
  IF old_ledger->'roll' IS DISTINCT FROM before_lots THEN RETURN 'stale_lot'; END IF;
  IF action='hold' THEN
    UPDATE settings SET ledger=jsonb_set(old_ledger,'{roll,0,hold}','true') WHERE k='lots';
    RETURN 'saved';
  END IF;
  IF q->>'op'<>'move_v1' OR round(delta,3)<>delta THEN RAISE EXCEPTION 'bad mock payload'; END IF;
  IF q->>'kind'='입고' THEN
    IF pos<>jsonb_array_length(before_lots) OR next_lots-pos<>before_lots
       OR (next_lots->pos->>'qty')::numeric<>delta OR delta<=0 THEN RAISE EXCEPTION 'bad appended lot'; END IF;
  ELSE
    IF delta>=0 OR next_lots->pos->>'lot'<>before_lots->pos->>'lot'
       OR next_lots->pos->'qty'<>before_lots->pos->'qty'
       OR (next_lots->pos->>'loss')::numeric<>(before_lots->pos->>'loss')::numeric-delta
       OR (next_lots->pos->>'u0')::numeric<>(before_lots->pos->>'u0')::numeric-delta THEN
      RAISE EXCEPTION 'bad loss'; END IF;
  END IF;
  UPDATE item SET stock=book+delta WHERE k='roll';
  INSERT INTO moves VALUES(q->>'token',delta);
  IF failure='lot' THEN RAISE EXCEPTION 'synthetic failure after stock'; END IF;
  UPDATE settings SET ledger=jsonb_set(old_ledger,'{roll}',next_lots) WHERE k='lots';
  IF failure='verify' THEN RAISE EXCEPTION 'synthetic failure after both writes'; END IF;
  RETURN 'saved';
EXCEPTION WHEN raise_exception THEN
  IF sqlerrm IN ('synthetic failure after stock','synthetic failure after both writes') THEN RETURN 'rolled_back'; END IF;
  RAISE;
END $q$;
"""

# Check the exact retained LOT fields, meter precision, movement count and peer material.
def check_state(a, winner, peer=False):
    assert winner in ('initial','in','loss','book','hold')
    roll = {
        'initial': 'qa_pair.starting_lots()', 'book': 'qa_pair.starting_lots()',
        'in': "qa_pair.payload('in')->'rows'", 'loss': "qa_pair.payload('loss')->'rows'",
        'hold': "jsonb_set(qa_pair.starting_lots(),'{0,hold}','true')"
    }[winner]
    bag = '[{"lot":"Z","qty":25,"hold":true}]' if peer else '[{"lot":"Z","qty":25}]'
    delta = {'initial':0,'hold':0,'in':8.125,'loss':-0.375,'book':-1}[winner]
    result=a.one(f"""
      SELECT (SELECT stock FROM qa_pair.item WHERE k='roll')=70.1+({delta})
        AND (SELECT stock FROM qa_pair.item WHERE k='bag')=25
        AND (SELECT ledger FROM qa_pair.settings WHERE k='lots')=
          jsonb_build_object('roll',({roll}),'bag','{bag}'::jsonb)
        AND (SELECT coalesce(sum(qty),0) FROM qa_pair.moves)={delta}
        AND (SELECT count(*) FROM qa_pair.moves)={int(delta!=0)};
    """)
    assert result=='t',(winner,peer,result)


def material_pair_races(a,b):
    assert __debug__ and a.pid!=b.pid
    a.run(GUARD)
    a.run(DDL)
    seed='SELECT qa_pair.seed();'
    def call(kind,fail=''):
        assert kind in ('in','loss','hold','book','peer') and fail in ('','lot','verify')
        return f"SELECT qa_pair.attempt('{kind}','{fail}');"
    for op in ('in','loss'):
        for fail in ('lot','verify'):
            a.run(seed)
            assert a.one(call(op,fail))=='rolled_back'
            check_state(a,'initial')
            assert b.one(call(op))=='saved'
            check_state(a,op)
    pairs=[(op,other) for op in ('in','loss') for other in ('in','loss','hold','book','peer')]
    pairs.extend((other,op) for op in ('in','loss') for other in ('hold','book','peer'))
    for first,second in pairs:
        for undo in (False,True):
            title=(first,second,'rollback' if undo else 'commit')
            a.run(seed)
            assert a.one('BEGIN; '+call(first))=='saved',title
            b.send('BEGIN; '+call(second))
            end=time.monotonic()+6
            while a.one(f'SELECT {a.pid}=ANY(pg_blocking_pids({b.pid}));')!='t':
                if time.monotonic()>=end:
                    a.run('ROLLBACK;')
                    raise AssertionError((title,'missing lock wait',b.receive()))
                time.sleep(.01)
            a.run('ROLLBACK;' if undo else 'COMMIT;')
            result,=b.receive()
            b.run('COMMIT;')
            shared='peer' in (first,second)
            expected='saved' if undo or shared else 'stale_lot' if first=='hold' else 'stale_stock'
            assert result==expected,(title,result,expected)
            winner=second if undo or first=='peer' else first
            peer=second=='peer' or (not undo and first=='peer')
            if winner=='peer':
                winner='initial'
            check_state(a,winner,peer)
            if winner!='initial':
                retry=first if first in ('in','loss') else second
                assert b.one(call(retry)) in ('stale_stock','stale_lot'),title
                check_state(a,winner,peer)
            print('PASS material pair',title,result,winner,'peer',peer,flush=True)
    print('Verified',len(pairs)*2,'blocked material/LOT races and 4 atomic rollback cases',flush=True)

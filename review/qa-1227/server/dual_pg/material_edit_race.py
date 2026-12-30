"""Disposable dual_pg fixture only. Synthetic receipt corrections; no application SQL or data."""
import json
import time

GUARD = """
DO $qa$
BEGIN
  IF current_user <> 'qa' OR inet_server_addr() IS NOT NULL
     OR current_setting('listen_addresses') <> ''
     OR current_setting('data_directory') !~ '^/(private/)?tmp/qa12-[^/]+/pg$'
     OR to_regclass('qa_pair.moves') IS NULL OR to_regnamespace('qa_edit') IS NOT NULL THEN
    RAISE EXCEPTION 'Only for the disposable dual_pg cluster after the paired material fixture';
  END IF;
END $qa$;
"""

DDL = """
CREATE SCHEMA qa_edit;
CREATE TABLE qa_edit.items(k text primary key,balance numeric);
CREATE TABLE qa_edit.lots(k text primary key,v jsonb);
CREATE TABLE qa_edit.journal(k text primary key,reason text,qty numeric,day date);
CREATE FUNCTION qa_edit.original() RETURNS jsonb LANGUAGE sql AS $q$
 SELECT '{"m":[{"lot":"keep","qty":70,"link_id":"untouched"},{"lot":"R","qty":20.125,"date":"2020-01-01"}],"z":[{"lot":"peer","qty":4}]}'::jsonb
$q$;
CREATE FUNCTION qa_edit.seed() RETURNS void LANGUAGE plpgsql SET search_path=qa_edit AS $q$
BEGIN
  TRUNCATE items,lots,journal;
  INSERT INTO items VALUES('m',90.125),('z',4);
  INSERT INTO lots VALUES('all',original());
  INSERT INTO journal VALUES('src','initial',20.125,'2020-01-01');
END $q$;

-- Each simulated editor opened the same version of the receipt. Other actions model a peer.
CREATE FUNCTION qa_edit.attempt(action text, fault text DEFAULT '') RETURNS text
LANGUAGE plpgsql SET search_path=qa_edit AS $q$
DECLARE
  book numeric; sheet jsonb; prior_day date; initial_qty numeric;
  fixes int; corrected numeric; target numeric;
  new_day date:=CASE WHEN action IN ('date','both') THEN date '2020-01-03' ELSE date '2020-01-01' END;
  updated jsonb;
BEGIN
  IF action='peer' THEN
    PERFORM 1 FROM items WHERE k='z' FOR UPDATE;
    UPDATE lots SET v=jsonb_set(v,'{z,0,hold}','true') WHERE k='all';
    RETURN 'saved';
  ELSIF action='history' THEN
    -- Same net stock and LOT, but a different correction count under the source-row lock.
    PERFORM 1 FROM journal WHERE k='src' FOR UPDATE;
    INSERT INTO journal VALUES('h1','fix',1,'2020-01-01'),('h2','fix',-1,'2020-01-01');
    RETURN 'saved';
  END IF;
  SELECT balance INTO STRICT book FROM items WHERE k='m' FOR UPDATE;
  IF book<>90.125 THEN RETURN 'stale_stock'; END IF;
  SELECT v INTO STRICT sheet FROM lots WHERE k='all' FOR UPDATE;
  IF sheet->'m' IS DISTINCT FROM original()->'m' THEN RETURN 'stale_lot'; END IF;
  IF action='hold' THEN
    UPDATE lots SET v=jsonb_set(sheet,'{m,1,hold}','true') WHERE k='all';
    RETURN 'saved';
  ELSIF action='book' THEN
    UPDATE items SET balance=book-1 WHERE k='m';
    INSERT INTO journal VALUES('b','used',-1,'2020-01-02');
    RETURN 'saved';
  END IF;
  SELECT day,qty INTO STRICT prior_day,initial_qty FROM journal WHERE k='src' FOR UPDATE;
  SELECT count(*),initial_qty+coalesce(sum(qty),0) INTO fixes,corrected FROM journal WHERE reason='fix';
  IF fixes<>0 OR corrected<>20.125 OR prior_day<>date '2020-01-01'
     OR EXISTS(SELECT 1 FROM journal WHERE reason='replace') THEN RETURN 'stale_receipt'; END IF;
  target:=CASE action WHEN 'qty' THEN 16.625 WHEN 'date' THEN 20.125
           WHEN 'both' THEN 24.375 WHEN 'cancel' THEN 0 END;
  IF target IS NULL THEN RAISE EXCEPTION 'unknown test action'; END IF;
  IF target=0 THEN
    updated:=sheet #- '{m,1}';
  ELSE
    updated:=jsonb_set(jsonb_set(sheet,'{m,1,qty}',to_jsonb(target)),'{m,1,date}',to_jsonb(new_day));
  END IF;
  IF new_day<>prior_day THEN
    UPDATE items SET balance=balance+target WHERE k='m';
    INSERT INTO journal VALUES('new','replace',target,new_day);
    IF fault='second' THEN RAISE EXCEPTION USING ERRCODE='P7101'; END IF;
  END IF;
  UPDATE items SET balance=book+target-corrected WHERE k='m';
  INSERT INTO journal VALUES('fix0','fix',
    CASE WHEN new_day<>prior_day THEN -corrected ELSE target-corrected END,prior_day);
  IF fault='lot' THEN RAISE EXCEPTION USING ERRCODE='P7101'; END IF;
  UPDATE lots SET v=updated WHERE k='all';
  IF fault='verify' THEN RAISE EXCEPTION USING ERRCODE='P7101'; END IF;
  RETURN 'saved';
EXCEPTION WHEN SQLSTATE 'P7101' THEN RETURN 'rolled_back';
END $q$;
"""

EDITS=('qty','date','both','cancel')
OTHERS=('hold','book','peer')
PAIRS=([(first,second) for first in EDITS for second in EDITS+OTHERS]
       +[(first,second) for first in OTHERS+('history',) for second in EDITS])
FAILS=[(kind,fault) for kind in EDITS for fault in ('lot','verify')]+[('date','second'),('both','second')]
SEED='SELECT qa_edit.seed();'


def call(action,fault=''):
    assert action in EDITS+OTHERS+('history',) and fault in ('','lot','verify','second')
    return f"SELECT qa_edit.attempt('{action}','{fault}');"


def stale(action):
    if action=='history':
        return 'stale_receipt'
    return 'stale_lot' if action in ('hold','date') else 'stale_stock'


def outcome(first,second,undo):
    saved=undo or 'peer' in (first,second)
    winner=second if undo or first=='peer' else first
    peer=second=='peer' or (not undo and first=='peer')
    return ('saved' if saved else stale(first),
            'initial' if winner=='peer' else winner,peer)


def check_state(a,winner,peer=False):
    # Independent exact expectations for original, reversal, replacement and peer entries.
    day='2020-01-01'
    revised='2020-01-03'
    items=[{'lot':'keep','qty':70,'link_id':'untouched'}]
    if winner!='cancel':
        row={'lot':'R','qty':{'qty':16.625,'both':24.375}.get(winner,20.125),
             'date':revised if winner in ('date','both') else day}
        if winner=='hold':
            row['hold']=True
        items.append(row)
    other={'lot':'peer','qty':4}
    if peer:
        other['hold']=True
    ledger={'m':items,'z':[other]}
    entries={'src':['initial',20.125,day]}
    entries.update({
        'initial':{},'hold':{},
        'book':{'b':['used',-1,'2020-01-02']},
        'history':{'h1':['fix',1,day],'h2':['fix',-1,day]},
        'qty':{'fix0':['fix',-3.5,day]},
        'date':{'new':['replace',20.125,revised],'fix0':['fix',-20.125,day]},
        'both':{'new':['replace',24.375,revised],'fix0':['fix',-20.125,day]},
        'cancel':{'fix0':['fix',-20.125,day]}
    }[winner])
    stock={'qty':86.625,'both':94.375,'cancel':70,'book':89.125}.get(winner,90.125)
    result=a.one(f"""
      SELECT (SELECT balance FROM qa_edit.items WHERE k='m')={stock}
        AND (SELECT balance FROM qa_edit.items WHERE k='z')=4
        AND (SELECT v FROM qa_edit.lots WHERE k='all')='{json.dumps(ledger)}'::jsonb
        AND (SELECT jsonb_object_agg(k,jsonb_build_array(reason,qty,day)) FROM qa_edit.journal)='{json.dumps(entries)}'::jsonb
        AND (SELECT sum(qty) FROM qa_edit.journal)+70={stock};
    """)
    assert result=='t',(winner,peer,result)


def material_edit_races(a,b):
    if not __debug__ or a.pid==b.pid:
        raise RuntimeError('Two distinct QA connections and assertions are required')
    a.run(GUARD)
    b.run(GUARD)
    a.run(DDL)
    for action,fault in FAILS:
        a.run(SEED)
        assert a.one(call(action,fault))=='rolled_back',(action,fault)
        check_state(b,'initial')
        assert b.one(call(action))=='saved'
        check_state(a,action)
    for first,second in PAIRS:
        for undo in (False,True):
            case=(first,second,'rollback' if undo else 'commit')
            a.run(SEED)
            assert a.one('BEGIN; '+call(first))=='saved',case
            b.send('BEGIN; '+call(second))
            end=time.monotonic()+6
            while a.one(f'SELECT {a.pid}=ANY(pg_blocking_pids({b.pid}));')!='t':
                if time.monotonic()>=end:
                    a.run('ROLLBACK;')
                    raise AssertionError((case,'missing lock wait',b.receive()))
                time.sleep(.01)
            a.run('ROLLBACK;' if undo else 'COMMIT;')
            result,=b.receive()
            b.run('COMMIT;')
            expected,winner,peer=outcome(first,second,undo)
            assert result==expected,(case,result,expected)
            check_state(a,winner,peer)
            if winner!='initial':
                repeat=first if first in EDITS else second
                assert b.one(call(repeat))==stale(winner),case
                check_state(a,winner,peer)
            print('PASS receipt edit',case,result,winner,'peer',peer,flush=True)
    print('Verified',len(PAIRS)*2,'blocked receipt-edit races and',len(FAILS),'atomic rollback cases',flush=True)

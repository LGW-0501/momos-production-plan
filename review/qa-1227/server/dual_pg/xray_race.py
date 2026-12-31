"""Synthetic X-ray races using the local, disposable partial QC suite."""
import json
from pathlib import Path
import time


def xray_races(a, b):
    if not __debug__ or a.pid == b.pid:
        raise RuntimeError("Two independent backends with assertions required")
    for conn in (a, b):
        assert conn.one("""
            SELECT current_user='qa' AND inet_server_addr() IS NULL
                AND current_setting('listen_addresses')=''
                AND current_setting('data_directory') ~ '^/(private/)?tmp/qa12-[^/]+/pg$'
                AND to_regnamespace('qa_partial') IS NOT NULL AND to_regnamespace('qa_xray') IS NULL;
        """) == 't'
    a.run(Path(__file__).with_name('xray_fixture.sql').read_text(encoding='utf8'))

    def call(mode, target=2, key=''):
        return f"SELECT qa_xray.act('{mode}',{target},'{mode}{target}{key}');"

    def state(rows, quality, events):
        produced = sum(qty for qty, _ in rows)
        passed = sum(qty for qty, status in rows if status in ('검수완료','출고완료'))
        return [produced, passed, produced, events, quality, rows]

    def p(n):
        return [n,'검수완료']

    def w(n):
        return [n,'생산완료']

    x, undo, restore, recall, qc4, qc5, link = map(call,('xray','undo','restore','recall','qc4','qc5','link'))
    clear = "UPDATE qa_xray.quality SET decision='clear';"
    hold = "UPDATE qa_xray.quality SET decision='hold';"
    loose = "INSERT INTO qa_xray.quality(id,qty) VALUES(qa_partial.key_id(102),1);"
    isolated, back, cancelled = [1,0,False], [1,1,False], [1,0,True]
    pending = state([p(35),w(4)],[isolated],1)
    done = state([p(35),p(4)],[isolated],1)
    restored = state([p(35),p(5)],[back],2)
    reversed_x = state([p(35),p(5)],[cancelled],2)
    recalled = state([p(35),p(4)],[isolated],3)
    reviewed = [x,qc4,clear]
    accepted = reviewed+[restore,hold]
    ok, stale, again = 'ok','split_limit','replay-ok'
    # Seed, setup, first, second, expected second response and state after A commit / rollback.
    cases = [
        ('ready',[],x,x,(again,pending),(ok,pending)),
        ('ready',[],x,qc4,(ok,done),(stale,state([p(35),w(5)],[],0))),
        ('ready',[],x,qc5,(stale,pending),(ok,state([p(35),p(5)],[],0))),
        ('ready',[],qc5,x,('bad_status',state([p(35),p(5)],[],0)),(ok,pending)),
        ('ready',reviewed,undo,undo,(again,reversed_x),(ok,reversed_x)),
        ('ready',reviewed,undo,call('undo',key='b'),('already_cancelled',reversed_x),(ok,reversed_x)),
        ('ready',reviewed,restore,restore,(again,restored),(ok,restored)),
        ('ready',reviewed,restore,call('restore',key='b'),('too_many',restored),(ok,restored)),
        ('ready',reviewed,restore,undo,('returned',restored),(ok,reversed_x)),
        ('ready',reviewed,undo,restore,('already_cancelled',reversed_x),(ok,restored)),
        ('ready',accepted,recall,recall,(again,recalled),(ok,recalled)),
        ('ready',accepted,recall,call('recall',key='b'),('too_many',recalled),(ok,recalled)),
        ('ready',[loose,qc5],link,link,(again,done),(ok,done)),
        ('ready',[loose,qc5],link,call('link',key='b'),('not_unlinked',done),(ok,done)),
        ('shipped',[],x,qc4,(ok,state([[35,'출고완료'],p(4)],[isolated],1)),
         (stale,state([[35,'출고완료'],w(5)],[],0))),
    ]
    for action, record in ((restore,back),(undo,cancelled)):
        before_qc = state([p(35),w(5)],[record],2)
        after_qc = state([p(35),p(5)],[record],2)
        cases += [
            ('ready',[x,clear],qc4,action,(ok,after_qc),(ok,before_qc)),
            ('ready',[x,clear],action,qc4,(stale,before_qc),(ok,done)),
            ('ready',[x,clear],action,qc5,(ok,after_qc),(stale,pending)),
        ]
    # Distinct order locks, one shared log. Partial rejection leaves one unit unprocessed.
    for other, rows in ((call('qc5',3),[p(5)]),(call('reject',3),[p(4),[1,'생산중']])):
        for setup, first, row, record, n, old, prev, m in (
            ([],x,w(4),[isolated],1,w(5),[],0),
            (reviewed,restore,p(5),[back],2,p(4),[isolated],1),
            (reviewed,undo,p(5),[cancelled],2,p(4),[isolated],1),
            (accepted,recall,p(4),[isolated],3,p(5),[back],2),
        ):
            both = state([p(30),row,*rows],record,n)
            only_first = state([p(30),row,w(5)],record,n)
            only_other = state([p(30),old,*rows],prev,m)
            cases.append(('pair',setup,first,other,(ok,both),(ok,only_other)))
            cases.append(('pair',setup,other,first,(ok,both),(ok,only_first)))
    for seed, setup, first, second, committed, reverted in cases:
        for rollback in (False, True):
            case = (seed,setup,first,second,'rollback' if rollback else 'commit')
            a.run(f"SELECT qa_xray.reset('{seed}');")
            for step in setup:
                assert a.run(step) == (['ok'] if step.startswith('SELECT') else []), case
            assert a.one('BEGIN; '+first) == ok, case
            b.send('BEGIN; '+second)
            end = time.monotonic()+6
            while a.one(f'SELECT {a.pid}=ANY(pg_blocking_pids({b.pid}));') != 't':
                if time.monotonic()>=end:
                    a.run('ROLLBACK;')
                    raise AssertionError((case,'missing lock wait',b.receive()))
                time.sleep(.01)
            a.run('ROLLBACK;' if rollback else 'COMMIT;')
            result, = b.receive()
            b.run('COMMIT;')
            want, expected = reverted if rollback else committed
            actual = json.loads(a.one('SELECT qa_xray.state();'))
            assert (result,actual)==(want,expected), (case,result,actual,want,expected)
            held = sum(qty-returned for qty,returned,cancelled in actual[4] if not cancelled)
            assert actual[0]+held==40 and actual[0]==actual[2], case
            print('PASS X-ray',case,result,actual,flush=True)
    print('Verified',len(cases)*2,'blocked X-ray retries, reversals and shared-log races',flush=True)

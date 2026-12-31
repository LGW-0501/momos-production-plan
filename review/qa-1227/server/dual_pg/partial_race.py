"""Partial QC projection, only in the existing isolated two-backend runner."""
import json
from pathlib import Path
import time


def partial_races(a, b):
    if not __debug__ or a.pid == b.pid:
        raise RuntimeError("Two independent backends with assertions required")
    for conn in (a, b):
        assert conn.one("""
            SELECT current_user='qa' AND inet_server_addr() IS NULL
                AND current_setting('listen_addresses')=''
                AND current_setting('data_directory') ~ '^/(private/)?tmp/qa12-[^/]+/pg$'
                AND to_regnamespace('qa_partial') IS NULL;
        """) == 't'
    a.run(Path(__file__).with_name('partial_fixture.sql').read_text(encoding='utf8'))

    def call(action):
        target, mode, qty, token = action
        return f"SELECT qa_partial.act({target},'{mode}',{qty},'{token}');"

    def state(*rows):
        return [sum(r[0] for r in rows), sum(r[0] for r in rows if r[1] in ('출고완료','검수완료')), list(rows)]

    def passed(n):
        return [n,'검수완료',None]

    def waiting(n):
        return [n,'생산완료',None]

    def returned(n):
        return [n,'생산중',None]

    p, w, r = passed, waiting, returned
    initial = state(p(35),w(5))
    full = state(p(35),p(5))
    part = state(p(35),p(4),r(1))
    check = (2,'qc',5,'check')
    split = (2,'reject',1,'part')
    resubmit = (2,'resubmit',5,'back')
    bad = 'bad_status'
    hold = 'split_limit'
    # Seed, first request and result, second request, expected result/state for commit and rollback.
    cases = [
        ('ready',check,'ok',check,('replay-ok',full),('ok',full)),
        ('ready',check,'ok',(2,'qc',5,'again'),(bad,full),('ok',full)),
        ('ready',split,'ok',split,('replay-ok',part),('ok',part)),
        ('ready',split,'ok',(2,'reject',1,'again'),(bad,part),('ok',part)),
        ('ready',split,'ok',check,(bad,part),('ok',full)),
        ('ready',check,'ok',split,(bad,full),('ok',part)),
        ('shipped',split,'ok',check,(bad,state([35,'출고완료',None],p(4),r(1))),
         ('ok',state([35,'출고완료',None],p(5)))),
        ('manual',split,'split_review',split,('split_review',initial),('split_review',initial)),
        ('returned',resubmit,'ok',resubmit,('replay-ok',initial),('ok',initial)),
        ('returned',resubmit,'ok',(2,'resubmit',5,'again'),(bad,initial),('ok',initial)),
        ('returned',resubmit,'ok',check,('ok',full),(bad,state(p(35),r(5)))),
        ('returned',resubmit,'ok',split,('split_review',initial),(bad,state(p(35),r(5)))),
        ('returned',(2,'resubmit',6,'over'),hold,resubmit,('ok',initial),('ok',initial)),
        ('returned',(2,'resubmit',4,'short'),'rest',resubmit,('ok',initial),('ok',initial)),
        ('single',(1,'fix',45,'fix'),'ok',(1,'qc',40,'normal'),(bad,state(p(45))),('ok',state(p(40)))),
        ('parent',(1,'fix',40,'over'),hold,(1,'qc',35,'correct'),('ok',initial),('ok',initial)),
    ]
    flagged = state(p(35),[5,'생산완료',6])
    cases.append(('flag6',split,'split_review',split,('split_review',flagged),('split_review',flagged)))
    for n in (-1,4.5):
        cases.append(('returned',(2,'resubmit',n,'invalid'),hold,resubmit,('ok',initial),('ok',initial)))
    for n in (0,4,6,40):
        for mode in ('qc','fix','flag','ack'):
            seed = f'flag{n}' if mode=='ack' else 'ready'
            req = (2,mode,5 if mode=='ack' else n,'guard')
            unchanged = state(p(35),[5,'생산완료',n]) if mode=='ack' else initial
            cases.append((seed,req,hold,req,('replay-'+hold,unchanged),(hold,unchanged)))
    # Different orders share only the log lock. Exercise both submission orders.
    for left in (2,3):
        right = 5-left
        for left_op in ('qc','reject'):
            for right_op in ('qc','reject'):
                one = (left,left_op,5 if left_op=='qc' else 1,'one')
                two = (right,right_op,5 if right_op=='qc' else 1,'two')

                def pair(undo):
                    work = {left:None if undo else left_op,right:right_op}
                    rows = [w(5) if work[i] is None else p(5 if work[i]=='qc' else 4) for i in (2,3)]
                    return state(p(30),*rows,*[r(1) for op in work.values() if op=='reject'])

                cases.append(('pair',one,'ok',two,('ok',pair(False)),('ok',pair(True))))
    for seed, first, expected_first, second, committed, reverted in cases:
        for undo in (False, True):
            case = (seed,first,second,'rollback' if undo else 'commit')
            a.run(f"SELECT qa_partial.reset('{seed}');")
            before = a.one('BEGIN; ' + call(first))
            assert before == expected_first, (case,before,expected_first)
            b.send('BEGIN; ' + call(second))
            end = time.monotonic() + 6
            while a.one(f'SELECT {a.pid}=ANY(pg_blocking_pids({b.pid}));') != 't':
                if time.monotonic() >= end:
                    a.run('ROLLBACK;')
                    raise AssertionError((case,'missing lock wait',b.receive()))
                time.sleep(.01)
            a.run('ROLLBACK;' if undo else 'COMMIT;')
            result, = b.receive()
            b.run('COMMIT;')
            want, expected = reverted if undo else committed
            actual = json.loads(a.one('SELECT qa_partial.state();'))
            assert (result,actual) == (want,expected), (case,result,actual,want,expected)
            assert seed=='single' or actual[0]==40, case
            print('PASS partial QC',case,result,actual,flush=True)
    print('Verified',len(cases)*2,'blocked partial QC races including shared-log aggregation',flush=True)

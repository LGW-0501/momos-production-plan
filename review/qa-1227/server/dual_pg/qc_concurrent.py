"""Synthetic QC and split checks in two_sessions.py's disposable PostgreSQL only."""
import json
from pathlib import Path
import time


def qc_races(a, b):
    if not __debug__ or a.pid == b.pid:
        raise RuntimeError("Two independent backends with assertions required")
    for conn in (a, b):
        assert conn.one("""
            SELECT current_user='qa' AND inet_server_addr() IS NULL
                AND current_setting('listen_addresses')=''
                AND current_setting('data_directory') ~ '^/(private/)?tmp/qa12-[^/]+/pg$'
                AND to_regnamespace('qa_shipcheck') IS NULL;
        """) == 't'
    a.run(Path(__file__).with_name('qc_concurrent_fixture.sql').read_text(encoding='utf8'))

    def call(action):
        mode, qty = action
        return f"SELECT qa_shipcheck.act('{mode}',{qty});"

    initial = dict(done=40, split=0, flag=None, ledger=40, yard=0, status='생산완료')
    checked = dict(initial, done=35, ledger=35, status='검수완료')
    pending = dict(initial, flag=35)
    divided = dict(initial, split=40)
    sent = dict(checked, ledger=0, yard=35, status='출고완료')
    old, valid = ('split', 40), ('split', 35)
    fix, flag, ack, ship = ('fix', 35), ('flag', 35), ('ack', 35), ('ship', 35)
    over = 'split_over'
    # Setup, first, second, then expected second result and final state for commit / rollback.
    cases = [
        (None, old, fix, (over, divided), (None, checked)),
        (None, fix, old, (over, checked), (None, divided)),
        (flag, old, ack, (over, dict(pending, split=40)), (None, checked)),
        (flag, ack, old, (over, checked), (None, dict(pending, split=40))),
        (None, old, flag, (over, divided), (None, pending)),
        (None, valid, fix, (None, dict(checked, split=35)), (None, checked)),
        (None, fix, valid, (None, dict(checked, split=35)), (None, dict(initial, split=35))),
        (None, fix, ship, (None, sent), ('bad_status', initial)),
        (fix, ship, ship, ('bad_status', sent), (None, sent)),
        (None, old, ('qc', 35), (over, divided), (None, dict(initial, status='검수완료'))),
        (None, old, ('qc', 40), (None, dict(divided, status='검수완료')), (None, dict(initial, status='검수완료'))),
    ]
    for setup, first, second, committed, reverted in cases:
        for undo in (False, True):
            case = (setup, first, second, 'rollback' if undo else 'commit')
            a.run('SELECT qa_shipcheck.reset();')
            if setup:
                assert json.loads(a.one(call(setup)))['ok'] is True, case
            assert json.loads(a.one('BEGIN; ' + call(first)))['ok'] is True, case
            b.send('BEGIN; ' + call(second))
            until = time.monotonic() + 6
            while a.one(f'SELECT {a.pid}=ANY(pg_blocking_pids({b.pid}));') != 't':
                if time.monotonic() >= until:
                    a.run('ROLLBACK;')
                    raise AssertionError((case, 'missing lock wait', b.receive()))
                time.sleep(.01)
            a.run('ROLLBACK;' if undo else 'COMMIT;')
            result, = b.receive()
            b.run('COMMIT;')
            reply = json.loads(result)
            reason, expected = reverted if undo else committed
            assert reply['ok'] is (reason is None), (case, reply)
            if reason:
                assert reply.get('code') == reason, (case, reply)
            state = json.loads(a.one('SELECT qa_shipcheck.state();'))
            assert state == expected, (case, state, expected)
            assert state['ledger'] + state['yard'] == state['done'] >= state['split'], case
            print('PASS QC race', case, reason or 'ok', state, flush=True)
    print('Verified', len(cases)*2, 'blocked QC, allocation and shipment races', flush=True)

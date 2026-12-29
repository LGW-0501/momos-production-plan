"""Backdated stocktake checks, only in the disposable cluster set up by mat_races()."""
import json
from pathlib import Path
import time

from mat_race import MID

FIXTURE = """
DO $guard$
BEGIN
 IF current_user <> 'qa' OR inet_server_addr() IS NOT NULL
    OR current_setting('listen_addresses') <> ''
    OR current_setting('data_directory') NOT LIKE '/tmp/qa12-%/pg'
    OR to_regclass('public.qa_mat_moves') IS NULL
    OR to_regclass('public.momos_material_moves') IS NOT NULL THEN
  RAISE EXCEPTION 'Requires fresh socket-only test database and mat_races()';
 END IF;
END $guard$;
ALTER TABLE public.momos_materials ADD COLUMN unit text DEFAULT 'EA';
CREATE TABLE public.momos_material_moves(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), material_id uuid, label_id uuid,
 date date, at timestamptz, kind text, qty numeric, before numeric, after numeric
);
CREATE FUNCTION public.idem_put(k text, op text, ref uuid, v jsonb)
 RETURNS void LANGUAGE sql AS $f$
  INSERT INTO public.momos_idempotency_keys(key,result) VALUES(k,v)
 $f$;
CREATE OR REPLACE FUNCTION public.move_material_stock(
 mid uuid, action_kind text, delta numeric, memo text, tag text, day_of_move date, token text
) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE stock_was numeric; answer jsonb;
BEGIN
 SELECT stock INTO STRICT stock_was FROM public.momos_materials WHERE id=mid FOR UPDATE;
 UPDATE public.momos_materials SET stock=stock_was+delta WHERE id=mid;
 INSERT INTO public.momos_material_moves(material_id,date,at,kind,qty,before,after)
  VALUES(mid,day_of_move,clock_timestamp(),action_kind,delta,stock_was,stock_was+delta);
 answer:=jsonb_build_object('ok',true,'before',stock_was,'after',stock_was+delta);
 IF token IS NOT NULL THEN PERFORM public.idem_put(token,'qa',mid,answer); END IF;
 RETURN answer;
END $f$;
"""

DAY = "DATE '2020-01-01'"
TODAY = "(now() AT TIME ZONE 'Asia/Seoul')::date"
SEED = f"""
TRUNCATE public.momos_materials, public.momos_material_moves, public.momos_idempotency_keys;
INSERT INTO public.momos_materials (id,stock) VALUES ({MID},43);
INSERT INTO public.momos_material_moves(material_id,date,at,kind,qty,before,after)
 VALUES ({MID},{DAY},'2020-01-01 14:59:59+00','입고',53,0,53),
        ({MID},{DAY}+1,'2020-01-01 15:00:01+00','생산사용',-10,53,43);
"""
HISTORY = f"public.material_count_history({DAY},ARRAY[{MID}])->'rows'->0"
MOVE = f"public.move_material_stock({MID},'생산사용',-2,'','',{TODAY},'prod')"
NOW_COUNT = f"public.count_material_stock_checked({MID},43,41,{TODAY},'','now')"
OLD = f"public.count_material_stock_checked({MID},43,50,{DAY},'','old')"
ROLL = f"public.count_ica_roll_m({MID},43,42.6,{DAY},'','roll')"


def count(key='a', exp=43, close=53, measured=50):
    return f"public.count_material_past_checked({MID},{DAY},{exp},{close},{measured},'qa','{key}')"


OK = dict(ok=True, before=43, after=40, closing=53, counted=50)
STALE = dict(ok=False, code='stale')
REPLAY = dict(OK, replayed=True)
PRODUCED = dict(ok=True, before=43, after=41)
BLOCKED = dict(ok=False, code='history_required')
CASES = [
    ('later production committed', MOVE, PRODUCED, count(), STALE, False, [41, 3, 1]),
    ('later production cancelled', MOVE, PRODUCED, count(), OK, True, [40, 3, 1]),
    ('same request replay', count(), OK, count(), REPLAY, False, [40, 3, 1]),
    ('first adjustment rolled back', count(), OK, count(), OK, True, [40, 3, 1]),
    ('other count pending', count(), OK, count('b'), STALE, False, [40, 3, 1]),
    ('count before production', count(), OK, MOVE, dict(ok=True, before=40, after=38), False, [38, 4, 2]),
]
LEDGER = """SELECT jsonb_build_array((SELECT stock FROM public.momos_materials),
 (SELECT count(*) FROM public.momos_material_moves),(SELECT count(*) FROM public.momos_idempotency_keys));"""


def past_races(a, b):
    assert a.pid != b.pid and __debug__
    a.run(FIXTURE)
    a.run(Path(__file__).with_name("count_past_material.sql").read_text(encoding="utf-8"))

    def check(title, result, want):
        got = json.loads(result)
        assert all(got.get(k) == v for k, v in want.items()), (title, got, want)
        assert bool(got.get('replayed')) == bool(want.get('replayed')), (title, got)

    def ledger(title, want):
        got = json.loads(a.one(LEDGER))
        assert got == want, (title, got, want)

    def request(sql, want):
        check(sql, a.one(f"SELECT {sql};"), want)

    a.run(SEED)
    request(HISTORY, dict(ok=True, current=43, closing=53, meter=False))
    request(OLD, BLOCKED)
    request(count(close=54), STALE)
    request(count(measured=0), dict(ok=False, code='stock_short'))
    request(count(measured=50.5), dict(ok=False, code='invalid'))
    ledger('blocked requests', [43, 2, 0])
    request(NOW_COUNT, PRODUCED)
    ledger('current date normal adjustment', [41, 3, 1])
    request(HISTORY, dict(ok=False))
    a.run(SEED + "UPDATE public.momos_materials SET code='CFP0105',unit='m',kind='풀패키지';")
    request(ROLL, BLOCKED)
    request(HISTORY, dict(ok=True, current=43, closing=53, meter=True))
    request(count(measured=52.6), dict(ok=True, before=43, after=42.6))
    ledger('backdated roll', [42.6, 3, 1])
    a.run(SEED + "UPDATE public.momos_materials SET code='CFP0105',unit='m',kind='풀패키지';")
    request(ROLL.replace(DAY, TODAY), dict(ok=True, before=43, after=42.6))
    ledger('current date roll', [42.6, 3, 1])
    print("PASS backdated guards and current date adjustments for film and pouches", flush=True)

    for title, first, left, second, right, rollback, expected in CASES:
        a.run(SEED)
        check(title, a.one(f"BEGIN; SELECT {first};"), left)
        b.send(f"BEGIN; SELECT {second};")
        end = time.monotonic() + 6
        while a.one(f"SELECT {a.pid}=ANY(pg_blocking_pids({b.pid}));") != 't':
            if time.monotonic() >= end:
                a.run("ROLLBACK;")
                raise AssertionError((title, 'no blocked second backend', b.receive()))
            time.sleep(0.01)
        a.run("ROLLBACK;" if rollback else "COMMIT;")
        result, = b.receive()
        b.run("COMMIT;")
        check(title, result, right)
        ledger(title, expected)
        print("PASS backdated", title, "blocked", b.pid, "by", a.pid, "stock", expected[0], flush=True)
    request(count(), REPLAY)
    request(count(measured=51), dict(ok=False, code='changed'))
    request(HISTORY, dict(ok=True, current=38, closing=50))
    ledger('lost response after another production move', [38, 4, 2])
    print("Verified", len(CASES), "backdated overlaps plus replay and changed request", flush=True)

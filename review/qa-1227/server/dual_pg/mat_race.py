"""Synthetic material-count races. Call mat_races(*connections) in two_sessions.py."""
import json
from pathlib import Path
import time

# Only the candidate guard is under test. Its dependencies and the ledger are synthetic.
FIXTURE = """
DO $guard$
BEGIN
  IF current_user <> 'qa' OR inet_server_addr() IS NOT NULL
     OR current_setting('listen_addresses') <> ''
     OR current_setting('data_directory') NOT LIKE '/tmp/qa12-%/pg'
     OR to_regclass('public.momos_materials') IS NOT NULL
     OR to_regclass('public.momos_idempotency_keys') IS NOT NULL THEN
    RAISE EXCEPTION 'Requires the new socket-only cluster from two_sessions.py';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN
    CREATE ROLE anon NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
END $guard$;

CREATE OR REPLACE FUNCTION public.may(p_what text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT p_what IN ('stock','work') AND current_setting('qa.material', true) = 'yes'
$$;
CREATE TABLE public.momos_materials(
  id uuid PRIMARY KEY, stock numeric NOT NULL, active boolean DEFAULT true,
  merged_into uuid, kind text DEFAULT 'QA', code text DEFAULT 'QA-X'
);
CREATE TABLE public.momos_idempotency_keys(key text PRIMARY KEY, result jsonb NOT NULL);
CREATE TABLE public.qa_mat_moves(seq bigserial PRIMARY KEY, delta numeric NOT NULL);

-- No implicit replay here: a second write using the same key must fail the test.
CREATE FUNCTION public.move_material_stock(
  mid uuid, action_kind text, delta numeric, memo text, tag text, day_of_move date, token text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE old_qty numeric; answer jsonb;
BEGIN
  SELECT stock INTO STRICT old_qty FROM public.momos_materials WHERE id=mid FOR UPDATE;
  UPDATE public.momos_materials SET stock=old_qty+delta WHERE id=mid;
  INSERT INTO public.qa_mat_moves(delta) VALUES (delta);
  answer := jsonb_build_object('ok',true,'before',old_qty,'after',old_qty+delta);
  INSERT INTO public.momos_idempotency_keys(key,result) VALUES (token,answer);
  RETURN answer;
END $$;
"""

MID = "'00000000-0000-4000-8000-000000000053'::uuid"
SEED = f"""
TRUNCATE public.momos_materials, public.momos_idempotency_keys, public.qa_mat_moves;
INSERT INTO public.momos_materials(id,stock) VALUES ({MID},53);
"""
PRODUCE = f"public.move_material_stock({MID},'qa',-10,'','',date '2020-01-01','qa-production')"


def count(token='once', counted=50, expected=53):
    return (f"public.count_material_stock_checked({MID},{expected},{counted},"
            f"date '2020-01-01','qa','{token}')")


def mat_races(a, b):
    assert a.pid != b.pid and __debug__
    candidate = Path(__file__).with_name("count_mat_checked.sql").read_text(encoding="utf-8")
    a.run(FIXTURE)
    a.run(candidate)
    a.run("set qa.material='yes';")
    b.run("set qa.material='yes';")
    successes = 0
    applied = dict(ok=True, before=53, after=50)
    replay = dict(applied, replayed=True)
    stale = dict(ok=False, code='stale')
    changed = dict(ok=False, code='changed')
    produced = dict(ok=True, before=53, after=43)

    def check(title, answer, expected):
        assert all(answer.get(k) == v for k, v in expected.items()), (title, answer, expected)
        assert bool(answer.get('replayed')) == bool(expected.get('replayed')), (title, answer)

    def ledger(title, deltas):
        rows = json.loads(a.one("""
          SELECT jsonb_build_array(
            (SELECT stock FROM public.momos_materials),
            (SELECT coalesce(jsonb_agg(delta ORDER BY seq),'[]'::jsonb) FROM public.qa_mat_moves),
            (SELECT count(*) FROM public.momos_idempotency_keys));
        """))
        assert rows == [53+sum(deltas), deltas, len(deltas)], (title, rows, deltas)

    def overlap(title, first, left, second, right, deltas, rollback=False):
        nonlocal successes
        a.run(SEED)
        check(title, json.loads(a.one(f"BEGIN; SELECT {first};")), left)
        b.send(f"BEGIN; SELECT {second};")
        end = time.monotonic()+6
        while a.one(f"SELECT {a.pid}=ANY(pg_blocking_pids({b.pid}));") != 't':
            if time.monotonic() >= end:
                a.run("ROLLBACK;")
                raise AssertionError((title, 'no blocked second backend', b.receive()))
            time.sleep(0.01)
        a.run("ROLLBACK;" if rollback else "COMMIT;")
        result, = b.receive()
        b.run("COMMIT;")
        check(title, json.loads(result), right)
        ledger(title, deltas)
        successes += 1
        print("PASS material", title, "blocked", b.pid, "by", a.pid,
              "stock", 53+sum(deltas), "moves", deltas, flush=True)

    overlap("production committed", PRODUCE, produced, count(), stale, [-10])
    overlap("production rolled back", PRODUCE, produced, count(), applied, [-3], rollback=True)
    overlap("same count twice", count(), applied, count(), replay, [-3])
    overlap("first count rolled back", count(), applied, count(), applied, [-3], rollback=True)
    overlap("other token after count", count(), applied, count('two'), stale, [-3])
    overlap("same token changed count", count(), applied, count(counted=49), changed, [-3])
    overlap("count then production", count(), applied, PRODUCE,
            dict(ok=True, before=50, after=40), [-3, -10])

    # The first result was lost. The later production movement must stay intact.
    for title, request, expected in [
        ('lost response', count(), replay),
        ('changed expectation', count(expected=40), changed),
        ('old screen new token', count('third'), stale),
    ]:
        check(title, json.loads(b.one(f"SELECT {request};")), expected)
        ledger(title, [-3, -10])
        print("PASS material", title, "stock 40", flush=True)
    print("Verified", successes, "blocked material races and 3 retries", flush=True)

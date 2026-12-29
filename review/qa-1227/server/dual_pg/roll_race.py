"""Tests in the socket-only disposable cluster, immediately after past_races()."""
from pathlib import Path
import time

GUARD = """
DO $guard$
BEGIN
  IF current_user <> 'qa' OR inet_server_addr() IS NOT NULL
     OR current_setting('listen_addresses') <> ''
     OR current_setting('data_directory') NOT LIKE '/tmp/qa12-%/pg'
     OR to_regclass('public.qa_mat_moves') IS NULL
     OR to_regclass('public.momos_material_moves') IS NULL
     OR to_regclass('public.momos_settings') IS NOT NULL THEN
    RAISE EXCEPTION 'Only for the disposable local dual_pg database after past_races()';
  END IF;
END $guard$;
"""
TRIGGER = """CREATE TRIGGER momos_settings_olot_guard BEFORE INSERT OR DELETE OR UPDATE ON public.momos_settings FOR EACH ROW EXECUTE FUNCTION public._olot_guard();"""
BASE = "SELECT public.qa_roll_stock(0.8);"
TWO = "SELECT public.qa_roll_one(1,2);"
ONE = "SELECT public.qa_roll_one(1,1);"
OTHER = "SELECT public.qa_roll_one(2,1);"
CONSUME = "UPDATE public.momos_materials SET stock=0.4 WHERE id=public.qa_id(73001) RETURNING 'saved';"
HOLD = """UPDATE public.momos_settings SET value=jsonb_build_object(public.qa_id(73001)::text,
  '[{"lot":"A","qty":0.8,"hold":true}]'::jsonb)
  WHERE key='mat_lots' RETURNING 'saved';"""
# Each competing statement must actually wait for the other backend.
# name, preparation, first, second, rollback first, second result, packs held, final length
CASES = [
    ("same lot overbooked", "", TWO, OTHER, False, "blocked", 2, "0.8"),
    ("reservation rolled back", "", TWO, OTHER, True, "saved", 1, "0.8"),
    ("remaining share", "", ONE, OTHER, False, "saved", 2, "0.8"),
    ("own upsert repeated", "", TWO, TWO, False, "saved", 2, "0.8"),
    ("reservation decreased", TWO, ONE, OTHER, False, "saved", 2, "0.8"),
    ("decrease rolled back", TWO, ONE, OTHER, True, "blocked", 2, "0.8"),
    ("production committed", "", CONSUME, TWO, False, "blocked", 0, "0.4"),
    ("production rolled back", "", CONSUME, TWO, True, "saved", 2, "0.8"),
    ("held after load", "", HOLD, TWO, False, "blocked", 0, "0.8"),
    ("hold rolled back", "", HOLD, TWO, True, "saved", 2, "0.8"),
]


def roll_races(a, b):
    assert a.pid != b.pid and __debug__
    a.run(GUARD)
    source = lambda name: Path(__file__).with_name(name).read_text(encoding="utf-8")
    a.run(source("roll_fixture.sql"))
    a.run(source("roll_reservation.sql"))
    a.run(TRIGGER)
    a.run("SET plpgsql.check_asserts=on;")
    checks = source("roll_cases.sql")
    a.run(checks)
    print("Verified", checks.count("ASSERT "), "single-session roll checks", flush=True)
    for title, prep, first, second, rollback, expected, held, length in CASES:
        a.run(BASE)
        if prep:
            assert a.one(prep) == 'saved'
        assert a.one("BEGIN; " + first) == 'saved'
        b.send("BEGIN; " + second)
        end = time.monotonic() + 6
        while a.one(f"SELECT {a.pid}=ANY(pg_blocking_pids({b.pid}));") != 't':
            if time.monotonic() >= end:
                a.run("ROLLBACK;")
                raise AssertionError((title, 'did not see second session wait', b.receive()))
            time.sleep(0.01)
        a.run("ROLLBACK;" if rollback else "COMMIT;")
        result, = b.receive()
        b.run("COMMIT;")
        assert result == expected, (title, result, expected)
        assert a.one("SELECT public.qa_roll_use();") == str(held), title
        assert a.one("SELECT stock FROM public.momos_materials WHERE id=public.qa_id(73001);") == length, title
        print("PASS roll", title, "held", held, "stock", length, flush=True)
    print("Verified", len(CASES), "blocked roll races", flush=True)

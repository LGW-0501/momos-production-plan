"""Use two independent PostgreSQL backends in a new, local-only disposable cluster."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

HERE = Path(__file__).resolve().parent
GUARDS = HERE.parent.parent


def read_files():
    mark = (GUARDS / "buffer_guard.sql").read_text()
    mark = mark[mark.index("create function public.cfe_mark_buffer_checked("):]
    return "\n".join([(HERE / "fixture.sql").read_text(), (GUARDS / "lot_guard.sql").read_text(),
                      mark, (GUARDS / "dual_guard.sql").read_text(), (HERE / "wrappers.sql").read_text()])


class Connection:
    def __init__(self, pg, env):
        # Start psql with no user profile or inherited DB settings.
        self.p = subprocess.Popen([pg / "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1"],
                                  env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  text=True, bufsize=1)
        self.pid = int(self.one("set statement_timeout='15s'; select pg_backend_pid();"))

    def send(self, sql):
        self.p.stdin.write(sql + "\n\\echo __end_of_response__\n")
        self.p.stdin.flush()

    def receive(self):
        rows = []
        for line in self.p.stdout:
            if line.strip() == "__end_of_response__":
                return rows
            if line.strip():
                rows.append(line.strip())
        raise RuntimeError("psql exited during test")

    def run(self, sql):
        self.send(sql)
        return self.receive()

    def one(self, sql):
        row, = self.run(sql)
        return row

    def close(self):
        if self.p.poll() is None:
            self.p.stdin.close()
            self.p.wait(timeout=20)


def scenarios(a, b):
    assert a.pid != b.pid
    print("PostgreSQL", a.one("show server_version;"), "distinct backend PIDs", a.pid, b.pid, flush=True)
    a.run(read_files())
    seed = (HERE / "seed.sql").read_text()
    n = 0

    def overlap(title, first, second, result, expected, demand=100, undo=False):
        nonlocal n
        a.run(seed + f"\nupdate momos_tallies set qty={demand};")
        left = json.loads(a.one(f"begin; select {first};"))
        assert left.get("ok") is True, (title, left)
        b.send(f"begin; select {second};")
        end = time.monotonic() + 6
        while a.one(f"select {a.pid}=any(pg_blocking_pids({b.pid}));") != "t":
            if time.monotonic() >= end:
                a.run("rollback;")
                raise AssertionError((title, "B did not block on A", b.receive()))
            time.sleep(0.01)
        a.run("rollback;" if undo else "commit;")
        right, = b.receive()
        right = json.loads(right)
        b.run("commit;")
        assert all(right.get(key) == value for key, value in result.items()), (title, right, result)
        summary = a.one("""
          select coalesce(sum(qty),0),coalesce(sum(left_qty),0),
                 coalesce(sum(left_qty) filter(where is_buf),0),
                 (select count(*) from momos_cfe_outs),
                 (select coalesce(sum(qty),0) from momos_cfe_outs),
                 (select count(*) from audit_qa)
          from momos_cfe_lots;
        """)
        facts = tuple(map(int, summary.split('|')))
        assert facts == expected, (title, facts, expected)
        assert facts[0] == facts[1]+facts[4] == 200
        n += 1
        print("PASS", title, "blocked", b.pid, "by", a.pid, "A", "rollback" if undo else "commit",
              "B", right.get("code", right.get("moved", right.get("qty"))), "ledger", summary, flush=True)

    for d in (0, 60, 100, 130, 180, 200, 210):
        for x, y in [(1, 6), (6, 1)]:
            buf = max(0, 200-d)
            overlap(f"two orders demand={d} order={x}", f"qa_auto({x},{d})", f"qa_auto({y},{d})",
                    {"ok": True, "moved": max(0,buf-100)}, (200,200,buf,0,0,(buf+99)//100), d)
    overlap("rollback first split", "qa_auto(1)", "qa_auto(6)", {"ok":True,"moved":100},
            (200,200,100,0,0,1), undo=True)
    overlap("same receipt twice", "qa_auto(1)", "qa_auto(1)", {"ok":False,"code":"review_buffer"},
            (200,200,100,0,0,1))
    for kind in ("dispatch", "use"):
        req = f"qa_out(1,4,100,false,'{kind}')"
        overlap(kind+" stale quantity","qa_out(1)",req,{"ok":False,"code":"stale_lot"},(200,196,0,1,4,1))
        overlap(kind+" first rolled back","qa_out(1)",req,{"ok":True,"qty":4},(200,196,0,1,4,1),undo=True)
        overlap(kind+" changed class","qa_auto(1)",req,{"ok":False,"code":"stale_lot"},(200,200,100,0,0,1))
        overlap(kind+" changed class undone","qa_auto(1)",req,{"ok":True,"qty":4},(200,196,0,1,4,1),undo=True)
        overlap(kind+" before auto",req,"qa_auto(1)",{"ok":False,"code":"review_buffer"},(200,196,0,1,4,1))
    print("Verified", n, "overlaps via pg_blocking_pids with conserved quantities and ledger checks", flush=True)


def main():
    pg = Path(subprocess.check_output(["pg_config", "--bindir"], text=True).strip())
    if (Path("/usr/lib/postgresql/16/bin") / "initdb").is_file():
        pg = Path("/usr/lib/postgresql/16/bin")
    assert all((pg / t).is_file() for t in ("initdb","pg_ctl","psql"))
    with tempfile.TemporaryDirectory(prefix="qa12-",dir="/tmp") as path:
        folder = Path(path)
        cluster = folder / "pg"
        env = dict(PATH=os.defpath, HOME=path, LANG="C.UTF-8", PGHOST=path, PGUSER="qa",
                   PGDATABASE="postgres", PGPORT="57412", PGCLIENTENCODING="UTF8")
        subprocess.run([pg / "initdb", "-U", "qa", "-D", cluster, "--auth-local=trust", "--auth-host=reject",
                        "--locale=C", "--encoding=UTF8", "--no-sync"], check=True, env=env, stdout=subprocess.DEVNULL)
        ctl = [pg / "pg_ctl", "-D", cluster, "-w"]
        subprocess.run(ctl+["-l", folder / "server.log", "-o",
                            f"-k {path} -p 57412 -c listen_addresses='' -c unix_socket_permissions=0700", "start"],
                       check=True, env=env)
        connections = []
        try:
            for _ in range(2):
                connections.append(Connection(pg, env))
            scenarios(*connections)
            from count_race import count_races
            count_races(*connections)
            from mat_race import mat_races
            mat_races(*connections)
            from past_race import past_races
            past_races(*connections)
            from roll_race import roll_races
            roll_races(*connections)
            from rework_race import rework_races
            rework_races(*connections)
            from roast_race import roast_races
            roast_races(*connections)
            from material_pair_race import material_pair_races
            material_pair_races(*connections)
            from material_edit_race import material_edit_races
            material_edit_races(*connections)
            from qc_concurrent import qc_races
            qc_races(*connections)
            from partial_race import partial_races
            partial_races(*connections)
            from xray_race import xray_races
            xray_races(*connections)
        finally:
            try:
                for conn in connections:
                    conn.close()
            finally:
                subprocess.run(ctl+["-m","fast","stop"], check=True, env=env)


if __name__ == "__main__":
    main()

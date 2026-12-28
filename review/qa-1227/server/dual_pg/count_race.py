"""Disposable PostgreSQL only. A synthetic two-stage count, two lots and a deliberately paused handoff.
The simulation does not use production functions or data. Called after two_sessions.scenarios."""
import time

def count_races(a,b):
    assert a.pid != b.pid
    a.run("""
    create table qa15(id int primary key, left_n int not null check(left_n>=0), spare boolean, made date, sn text);
    create function qa15_snapshot() returns jsonb language sql volatile as $$
       select coalesce(jsonb_agg(to_jsonb(q) order by id),'[]') from qa15 q where left_n>0
    $$;
    create function qa15_count(want jsonb, improved boolean, pause_test boolean) returns text language plpgsql as $$
    declare checked jsonb; prior text;
    begin
      perform pg_advisory_xact_lock(15900);
      if qa15_snapshot() is distinct from want then return 'stale'; end if;
      if pause_test then perform pg_advisory_xact_lock(15901); end if;
      if improved then
        prior:=current_setting('momos.count_expected',true);
        perform set_config('momos.count_expected',want::text,true);
      end if;
      checked := qa15_snapshot();
      begin
        perform 1 from qa15 where left_n>0 order by id for update nowait;
      exception when lock_not_available then return 'busy';
      end;
      if checked is distinct from qa15_snapshot() then return 'stale'; end if;
      if improved then
        if qa15_snapshot() is distinct from current_setting('momos.count_expected',true)::jsonb then return 'stale'; end if;
        perform set_config('momos.count_expected',coalesce(prior,''),true);
      end if;
      if (select sum(left_n) from qa15)<>20 then return 'stale'; end if;
      update qa15 set left_n=0 where left_n>0;
      insert into qa15 values (3,7,false,'2025-02-06','C'),(4,13,false,'2025-02-08','D');
      return 'applied';
    end $$;
    """)
    def seed():
        a.run("""truncate qa15; insert into qa15 values (1,8,false,'2025-02-06','A'),(2,12,true,'2025-02-08','B');""")
        return a.one("select quote_literal(qa15_snapshot()::text);")
    n=0
    for title, change in [
         ('classification',"update qa15 set spare=true where id=1"),
         ('serial',"update qa15 set sn='E' where id=1"),
         ('date',"update qa15 set made=made+1 where id=1"),
         ('equal transfer',"update qa15 set left_n=case id when 1 then 7 else 13 end"),
         ('outbound',"update qa15 set left_n=left_n-3 where id=1"),
         ('inbound',"insert into qa15 values(5,3,false,'2025-02-09','F')")]:
        for enhanced in (False,True):
            for undo in (False,True):
                snapshot=seed()
                a.run('begin;select pg_advisory_xact_lock(15901);')
                b.send(f"select qa15_count({snapshot},{enhanced},true);")
                end=time.monotonic()+6
                while a.one(f"select {a.pid}=any(pg_blocking_pids({b.pid}));")!='t':
                    if time.monotonic()>end:
                        a.run('rollback;')
                        raise AssertionError((title, 'missing deterministic hold', b.receive()))
                    time.sleep(.01)
                a.run(change+";")
                pending=a.one('select qa15_snapshot();')
                a.run('rollback;' if undo else 'commit;')
                result,=b.receive()
                stale=not undo and (enhanced or title in ['outbound','inbound'])
                assert result==('stale' if stale else 'applied'),(title,result)
                if stale:
                    assert a.one('select qa15_snapshot();')==pending
                else:
                    assert a.one('select sum(left_n),count(*) filter(where id in(3,4)) from qa15;')=='20|2'
                print('PASS count',title,'rollback' if undo else 'commit','checked' if enhanced else 'baseline',result,flush=True)
                n+=1
    for undo in (False,True):
        snapshot=seed()
        a.run('begin;update qa15 set left_n=5 where id=1;')
        req=f"select qa15_count({snapshot},true,false);"
        assert b.one(req)=='busy'
        a.run('rollback;' if undo else 'commit;')
        assert b.one(req)==('applied' if undo else 'stale')
        assert a.one('select sum(left_n) from qa15;')==('20' if undo else '17')
        n+=1
    print("Verified",n,"synthetic count overlaps and in-flight updates on distinct backends",flush=True)

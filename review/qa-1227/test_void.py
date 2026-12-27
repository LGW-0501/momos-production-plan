"""Only uses a new local PostgreSQL instance on a private socket.
Run with Python 3.11+ and pg8000. Arguments: PG bin directory, baseline void_log prosrc file.
Alternatively use --pglite instead of the PG bin for in-memory cases with Node and @electric-sql/pglite.
The function body must match the reviewed version. Other MES operations use synthetic fixtures.
"""
import hashlib, os, sys, subprocess, tempfile, time
from pathlib import Path
import json
if sys.argv[1]!="--pglite":
    import pg8000.native as pg

pgbin = Path(sys.argv[1]).resolve()
body = Path(sys.argv[2]).read_text()
assert hashlib.md5(body.encode()).hexdigest() == '0cb65e76d1e8b1a272dbdc047462b6e8'
guard = Path(__file__).with_name('void_guard.sql').read_text()
fixture = """
create schema auth;
create table momos_logs (id uuid primary key,work_date date,serial text,product_id uuid,product_name text,product_code text,
 product_spec text,machine text,worker text,qty_ea numeric,input_kg numeric,leftover_kg numeric,batch_codes text,
 order_id uuid,entered_by text,created_at timestamptz,status text,source text,void_of uuid,void_reason text,voided_by text,voided_at timestamptz);
create table momos_orders (id uuid primary key,product_id uuid, log_id uuid, status text,qty_done numeric,split_from uuid);
create table momos_shipments (order_id uuid,cancelled_at timestamptz);
create table momos_stock_moves(kind text,ref_type text,ref_id uuid,qty numeric,at timestamptz default clock_timestamp());
create table calls(label text);
create table receipts(k text primary key, result jsonb);
create function is_admin() returns boolean language sql as 'select true';
create function app_role() returns text language sql as 'select null::text';
create function actor_name(text) returns text language sql as $$select 'test'::text$$;
create function auth.uid() returns uuid language sql as 'select null::uuid';
create function device_id() returns uuid language sql as 'select null::uuid';
create function idem_hit(text) returns jsonb language sql as 'select result from receipts where k=$1';
create function idem_put(text,text,uuid,jsonb) returns void language sql as 'insert into receipts values($1,$4)';
create function return_beans(uuid,date,text,text) returns numeric language sql as $$insert into calls values('beans');select 4::numeric$$;
create function return_materials(uuid,date,text,text) returns int language sql as $$insert into calls values('materials');select 20$$;
create function add_product_stock(uuid,numeric,text,text,uuid,text,date,text) returns void language sql as
 $$insert into momos_stock_moves(kind,ref_type,ref_id,qty) values('완제품',$4,$5,$2)$$;
create function push_order_event(uuid,text,text,text,text,uuid,uuid,text) returns void language sql as $$insert into calls values('event')$$;
create function write_audit(text,text,text,text) returns void language sql as $$insert into calls values('audit')$$;
create function public.void_log(p_log_id uuid,p_reason text,p_idempotency text) returns jsonb language plpgsql as $original$
""".rstrip() + body + '$original$;'
log,order,product,other = ["'00000000-0000-0000-0000-00000000000%d'" % n for n in range(1,5)]
seed=f"""
truncate momos_logs,momos_orders,momos_stock_moves,momos_shipments,calls,receipts;
insert into momos_logs(id,order_id,qty_ea,input_kg,status,created_at,product_id)
 values({log},{order},20,4,'pending',now()-interval '1 hour',{product});
insert into momos_orders values({order},{product},{log},'생산완료',20,null);
insert into momos_stock_moves(kind,ref_type,ref_id,qty) values ('완제품','log',{log},20);
"""
discard=f"insert into momos_stock_moves(kind,ref_type,ref_id,qty) values ('완제품','order',{order},-15);"
split=f"insert into momos_orders values({other},{product},{log},'폐기',15,{order});update momos_orders set qty_done=5 where id={order};"
example=split+discard.replace(order,other)
def test(c,t):
    c.run(fixture)
    def cancel(key='one'):
        return c.run(f"select public.void_log({log},'test',:k)",k=key)[0][0]
    def state():
        return c.run("select sum(qty) as balance, (select count(*) from calls) as touched, (select count(*) from momos_logs where void_of is not null) as reversals, (select count(*) from receipts) as processed from momos_stock_moves")[0]
    c.run(seed+example)
    r=cancel()
    assert r['ok'] and state()[0]==-15,(r,state())
    print('unmodified function: +20 -15 -20 = -15')
    c.run(guard)
    c.run(guard)
    print('installed twice, single insertion')
    cases=[
      ('split + scrap',example),('return to bean stock',discard),
      ('partial revision','update momos_orders set qty_done=5'),
      ('closed',"update momos_orders set status='폐기'"),
      ('moved',"update momos_orders set status='출고완료'"),
      ('shipment',f'insert into momos_shipments values({order},null)'),
      ('parallel split',split.replace('폐기','생산중')),
      ('mismatched link','update momos_orders set log_id=null'),
      ('missing order','delete from momos_orders'),
      ('wrong product',f'update momos_orders set product_id={other}'),
      ('reverse-only link','update momos_logs set order_id=null'),
      ('already voided',"update momos_logs set status='void'"),
    ]
    for name,chg in cases:
        c.run(seed+chg)
        before=state()
        result=cancel()
        assert not result['ok'] and state()==before and not cancel('retry')['ok'] and state()==before, (name,result,state())
        print('blocked',name,before[0])
    for name,chg in [
     ('regular',''),('manual','delete from momos_orders; update momos_logs set order_id=null'),
     ('cancelled shipment',f'insert into momos_shipments values({order},now())'),
     ('old previous posting',discard+"update momos_stock_moves set at=now()-interval '1 day' where ref_type='order'"),
     ('normal rework',"update momos_orders set status='생산중'")]:
        c.run(seed+chg)
        qty=state()[0]
        r=cancel()
        assert r['ok'] and state()[0]==qty-20 and state()[2:]==[1,1]
        settled=state()
        assert cancel()==r and not cancel('retry')['ok'] and state()==settled
        print('normal + retry',name)
    if t is None:
        print("SKIP separate server sessions (PGlite)")
    else:
        c.run(seed)
        t.run('begin')
        t.run("select id from momos_orders for update")
        t.run(example)
        assert cancel()['code']=='reversal_busy' and state()==[20,0,0,0]
        t.run('commit')
        assert cancel()['code']=='reversal_conflict' and state()==[5,0,0,0]
        print('concurrent discard + retry: 5')
        c.run(seed)
        t.run('begin')
        t.run("select id from momos_orders for update")
        assert cancel()['code']=='reversal_busy'
        t.run('rollback')
        assert cancel()['ok'] and state()[0]==0
        print('concurrent rollback + retry: 0')
        c.run(seed)
        c.run('begin')
        assert cancel()['ok']
        t.run("set lock_timeout='250ms'")
        try:
            t.run(f"select public.void_log({log},'test','concurrent')")
            raise AssertionError('log row was not locked')
        except pg.DatabaseError as exc:
            assert exc.args[0]['C']=='55P03'
        c.run('commit')
        assert not t.run(f"select public.void_log({log},'test','concurrent')")[0][0]['ok'] and state()[0]==0
        print('concurrent cancellation + retry: 0')
    c.run('create or replace function public.void_log(p_log_id uuid,p_reason text,p_idempotency text) returns jsonb language plpgsql as $$begin return null; end;$$')
    try:
        c.run(guard)
        raise AssertionError('baseline comparison failed')
    except Exception as exc:
        assert 'void_log 변경 감지' in str(exc),str(exc)
    print('changed function refused. PASS')

if sys.argv[1]=="--pglite":
    program = r"""
    const {PGlite} = require('@electric-sql/pglite');
    const db = new PGlite();
    const lines = require('node:readline').createInterface({ input:process.stdin });
    (async()=>{
        for await(const line of lines) {
            const [sql, args]=JSON.parse(line);
            try {
                const result=args.length?await db.query(sql,args): (await db.exec(sql)).at(-1);
                console.log(JSON.stringify(result?.rows.map(r=>Object.values(r)) || []));
            } catch(e){console.log(JSON.stringify({error:e.message,detail:e.where||e.detail}));}
        }
        await db.close();
    })();
    """
    runner=subprocess.Popen(['node','-e',program],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
    class InMemory:
        def run(self,sql,**kwargs):
            params=[]
            if "k" in kwargs:
                params=[kwargs['k']]
                sql=sql.replace(':k','$1')
            print(json.dumps([sql,params]),file=runner.stdin,flush=True)
            r=json.loads(runner.stdout.readline())
            if isinstance(r,dict): raise RuntimeError(r)
            for row in r:
                if len(row)==4 and row[0] is not None: row[0]=int(row[0])
            return r
    try:
        test(InMemory(),None)
    finally:
        runner.stdin.close()
        runner.wait(timeout=10)
    sys.exit(0)

with tempfile.TemporaryDirectory(dir='/tmp',prefix='mesqa_') as tmp:
    root=str(Path(tmp).resolve())
    env=dict(HOME=root,LANG='C',LC_ALL='C',PATH='/usr/bin:/bin')
    data=root+'/db'
    subprocess.run([pgbin/'initdb','--auth-host=reject','--auth-local=trust','--locale=C','-E','UTF8','-U','qa','-D',data],env=env,check=True,stdout=subprocess.DEVNULL)
    srv=subprocess.Popen([pgbin/'postgres','-D',data,'-c','listen_addresses=','-k',root,'-p','57423','-c','unix_socket_permissions=0700'],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        def connection():
            return pg.Connection('qa',database='postgres',unix_sock=root+'/.s.PGSQL.57423',timeout=5)
        for i in range(130):
            try:
                if Path(root+'/.s.PGSQL.57423').exists():
                    c=connection()
                    break
            except pg.DatabaseError:
                pass
            time.sleep(.05)
        else:
            raise RuntimeError('isolated PostgreSQL unavailable')
        assert c.run("select inet_server_addr() is null and current_setting('data_directory')=:d",d=data)==[[True]]
        t=connection()
        test(c,t)
        t.close()
        c.close()
    finally:
        if srv.poll() is None: srv.terminate()
        srv.wait(timeout=10)

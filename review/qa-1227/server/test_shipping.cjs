'use strict';
// node test_shipping.cjs funcs.json path/to/ship_guard.sql
// PGlite 메모리 DB에서 가상 주문만 사용한다. 외부 DB 접속, 파일 DB 생성, 앱 초기화는 없다.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const file = process.argv[2], patch = process.argv[3];
if (!file) throw Error('Expected node test_shipping.cjs funcs.json [ship_guard.sql]');
const db = new PGlite('memory://');
const query = async (sql, params=[]) => (await db.query(sql,params)).rows;
const one = async (sql,params=[]) => (await query(sql,params))[0];
const exec = sql=>db.exec(sql);
const id = n=>"'00000000-0000-4000-8000-"+String(n).padStart(12,'0')+"'";
const P=id(1), O=id(2), S=id(3), L=id(4), X=id(5), M=id(6);
const fixture = `
create schema auth;
create table public.momos_products(id uuid primary key,cfe numeric, name text);
create table public.momos_orders(id uuid primary key, order_no text, status text, product_id uuid, product_name text,
  qty_done numeric, qty_plan numeric, buf_qty numeric, serial text, channel text, ship_by text, ship_at timestamptz, log_id uuid);
create table public.momos_shipments(id uuid primary key, order_id uuid, product_id uuid, product_name text, qty numeric,
  channel text, ship_date date, shipped_at timestamptz default now(), shipped_by_name text,
  cancelled_at timestamptz, cancelled_by_name text, cancel_reason text);
create table public.momos_cfe_lots(id uuid primary key default gen_random_uuid(), shipment_id uuid, order_id uuid,
  product_id uuid, product_name text, serial text, mfg_date date, in_date date, qty numeric, left_qty numeric,
  src text, note text, by_name text, at timestamptz, is_buf boolean default false);
create table public.momos_cfe_outs(id uuid primary key default gen_random_uuid(), lot_id uuid, product_id uuid, qty numeric,
  kind text, out_date date default current_date, at timestamptz default now(),cancelled_at timestamptz);
create table public.momos_stock_moves(id uuid primary key default gen_random_uuid(),kind text,ref_type text, ref_id uuid,
  product_id uuid,material_id uuid,mms_id uuid,bean text,qty numeric,unit text,reason text,note text,
  move_date date,at timestamptz default now(),user_name text,user_id uuid,reverses uuid);
create table public.momos_logs(id uuid primary key,order_id uuid,product_id uuid,product_name text,qty_ea numeric,status text,
  serial text, void_of uuid,voided_at timestamptz,received_qty numeric,qty_diff numeric,received_by text,received_at timestamptz,
  revision_note text);
create table calls(kind text);
create table receipts(k text primary key, r jsonb);
create function may(text) returns boolean language sql as 'select true';
create function deny_err(text) returns jsonb language sql as $$select jsonb_build_object('ok',false,'code','denied')$$;
create function actor_name(text) returns text language sql as $$select 'QA'::text$$;
create function auth.uid() returns uuid language sql as 'select null::uuid';
create function device_id() returns uuid language sql as 'select null::uuid';
create function _cfe_mfg_date(uuid) returns date language sql as 'select current_date';
create function idem_hit(text) returns jsonb language sql as 'select r from receipts where k=$1';
create function idem_put(text,text,uuid,jsonb) returns void language sql as 'insert into receipts values($1,$4)';
create function push_order_event(uuid,text,text,text,text,uuid,uuid,text) returns void language sql as $$insert into calls values('event')$$;
create function write_audit(text,text,text,text) returns void language sql as $$insert into calls values('audit')$$;
`;
async function installOriginal(){
  await exec(fixture);
  const types = new Map([['put_stock_move','uuid'],['_cfe_ship_trg','trigger'],['cancel_shipment','jsonb'],['unship_order','jsonb'],['confirm_receive','jsonb']]);
  const supplied = JSON.parse(fs.readFileSync(file,'utf8'));
  for (const [name,type] of types) {
    const f=supplied.find(x=>x.name===name); assert(f,name);
    await exec(`create function public.${name}(${f.args}) returns ${type} language plpgsql as $supplied$${f.body}$supplied$;`);
    const check=await one('select md5(prosrc) sig from pg_proc where pronamespace=\'public\'::regnamespace and proname=$1',[name]);
    assert.equal(check.sig,f.pre,name+' function mismatch');
  }
  await exec('create trigger shipping_lots after insert or update or delete on public.momos_shipments for each row execute function public._cfe_ship_trg()');
}
async function seed(direct=false){
  await exec(`
   truncate momos_products,momos_orders,momos_shipments,momos_cfe_lots,momos_cfe_outs,momos_stock_moves,momos_logs,calls,receipts;
   insert into momos_products values(${P},0,'QA');
   insert into momos_orders(id,order_no,status,product_id,product_name,qty_done,qty_plan,buf_qty,serial,channel,ship_at,log_id)
     values(${O},'A1','출고완료',${P},'QA',100,100,0,'0101','일반',now(),${L});
   insert into momos_logs(id,order_id,product_id,product_name,qty_ea,status,serial) values(${L},${O},${P},'QA',100,'pending','0101');
   insert into momos_shipments(id,order_id,product_id,product_name,channel,qty,ship_date,shipped_by_name)
     values(${S},${direct?'null':O},${P},'QA','일반',100,current_date,'QA');
   insert into momos_stock_moves(id,kind,ref_type,ref_id,product_id,qty,unit,reason) values(${M},'완제품','shipment',${S},${P},-100,'EA','출고');
  `);
}
const state = async () => one(`select
  (select cfe::int from momos_products where id=${P}) cfe,
  (select status from momos_orders where id=${O}) ord,
  (select status from momos_logs where id=${L}) log,
  (select coalesce(sum(left_qty),0)::int from momos_cfe_lots) yard,
  (select count(*)::int from momos_stock_moves where ref_type='shipment_cancel') reversals`);
const call = async (expr,k) => (await one('select '+expr+' r',[k])).r;
const unship = (k='unship')=>call(`public.unship_order(${O},'QA','QA',$1)`,k);
const cancel = (k='cancel')=>call(`public.cancel_shipment(${S},'QA',$1)`,k);
const receive = (qty=100,k='receive')=>call(`public.confirm_receive(${L},${qty},'QA',$1)`,k);
const outgoing = `insert into momos_cfe_outs(lot_id,product_id,qty,kind) select id,${P},30,'dispatch' from momos_cfe_lots;`;
const partial = outgoing + 'update momos_cfe_lots set left_qty=70;';
const voided = "update momos_logs set status='void',voided_at=now();";
async function baseline() {
  await seed();await exec(partial);assert.equal((await state()).yard,70);assert.equal((await unship()).ok,true);
  let s=await state();assert.deepEqual([s.cfe,s.yard,s.reversals],[100,0,1]);console.log('BASE partial dispatch 30/100 -> restored 100, yard 0');
  await seed();assert.equal((await cancel()).ok,true);assert.equal((await unship()).ok,true);
  s=await state();assert.deepEqual([s.cfe,s.reversals],[200,2]);console.log('BASE linked cancel + unship -> restored 200, two postings');
  await seed();await exec(voided);assert.equal((await receive()).ok,true);assert.equal((await state()).log,'approved');
  console.log('BASE void log -> approved');
}
async function main(){
  try{
    await installOriginal();await baseline();
    if (!patch) return console.log('Baseline only. Supply the SQL migration to test the patch.');
    await testPatch(fs.readFileSync(patch,'utf8'));
  } finally {await db.close();}
}
main().catch(e=>{console.error(e.message, e.code || '', e.where || '', e.stack?.split('\n').filter(s=>s.includes('test_shipping.cjs')).join('\n')); process.exitCode=1;});

const tables=['momos_products','momos_orders','momos_shipments','momos_cfe_lots','momos_cfe_outs','momos_stock_moves','momos_logs','calls','receipts'];
const snapshot=()=>one('select '+tables.map(t=>' (select jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text) from '+t+' x) as '+t).join(','));
const sigs=()=>query("select proname,md5(prosrc) as sig from pg_proc where pronamespace='public'::regnamespace order by proname");
let tests=0;
async function denied(label,fn,code){
  const before=await snapshot();
  const got=await fn();
  assert.deepEqual([got.ok,got.code],[false,code],label+' '+JSON.stringify(got));
  assert.deepEqual(await snapshot(),before,label+' side effect');
  ++tests;
}
async function succeeded(label,fn,expected){
  const got=await fn();
  assert.deepEqual(got,expected,label);
  const after=await snapshot();
  assert.deepEqual(await fn(),expected,label+' retry');
  assert.deepEqual(await snapshot(),after,label+' repeated writes');
  ++tests;
}
async function restored(direct){
  const fn=direct?cancel:unship;
  await succeeded(direct?'direct':'order',fn,{ok:true,qty:100});
  assert.deepEqual(await state(),{cfe:100,ord:direct?'출고완료':'검수완료',log:'pending',yard:0,reversals:1});
  const moves=await one(`select sum(qty)::int as net, count(*) filter (where reverses=${M} and ref_id=${S} and product_id=${P}
    and kind='완제품' and ref_type='shipment_cancel' and qty=100)::int as correct from momos_stock_moves`);
  assert.deepEqual(moves,{net:0,correct:1});
  assert.equal((await one(`select cancelled_at is not null as done from momos_shipments where id=${S}`)).done,true);
  await denied('new key',()=>fn('new-key'),direct?'already_cancelled':'bad_status');
}
const split=`update momos_orders set buf_qty=20;
  -- 여유분을 분리해도 원래 묶음의 최초 qty=100은 유지된다.
  update momos_cfe_lots set left_qty=80;
  insert into momos_cfe_lots(shipment_id,order_id,product_id,qty,left_qty,src,is_buf)
    select shipment_id,order_id,product_id,20,20,src,true from momos_cfe_lots;`;
async function testPatch(sql){
  const before=await sigs();
  await exec(sql);
  const after=await sigs();
  assert.deepEqual(after.filter((x,i)=>x.sig!==before[i].sig).map(x=>x.proname),['cancel_shipment','confirm_receive','unship_order']);
  await exec(sql); assert.deepEqual(await sigs(),after,'migration rerun');
  console.log('PATCH 3 functions changed, repeat install identical');
  for (const direct of [false,true]){
    const fn=direct?cancel:unship;
    for(const [label,change,code='yard_mismatch'] of [
      ['partial dispatch',partial,'yard_used'],
      ['outgoing only',outgoing,'yard_used'],
      ['cancelled but quantity still lost',partial+'update momos_cfe_outs set cancelled_at=now();'],
      ['residual only','update momos_cfe_lots set left_qty=70'],
      ['split exceeds lot quantity',split+'update momos_cfe_lots set left_qty=case when is_buf then 30 else 70 end;'],
      ['missing lot','delete from momos_cfe_lots'],
      ['missing product','delete from momos_products'],
      ['wrong product',`update momos_cfe_lots set product_id=${X}`],
      ['wrong order',`update momos_cfe_lots set order_id=${X}`],
      ['wrong src',"update momos_cfe_lots set src='manual'"],
      ['missing ledger','delete from momos_stock_moves'],
      ['duplicate ledger',`insert into momos_stock_moves(kind,ref_type,ref_id,product_id,qty) select kind,ref_type,ref_id,product_id,qty from momos_stock_moves`],
      ['partial ledger','update momos_stock_moves set qty=-90'],
      ['wrong ledger product',`update momos_stock_moves set product_id=${X}`],
      ['reversal with other reference',`insert into momos_stock_moves(kind,ref_type,ref_id,product_id,qty,reverses) values('완제품','shipment_cancel',${X},${P},100,${M});update momos_products set cfe=100;`],
      ['already reversed',`insert into momos_stock_moves(kind,ref_type,ref_id,product_id,qty,reverses) values('완제품','shipment_cancel',${S},${P},100,${M})`],
    ]){
      await seed(direct);await exec(change);await denied((direct?'direct ':'order ')+label,fn,code);
    }
    await seed(direct);await restored(direct);
    await seed(direct);await exec(split);await restored(direct);
    await seed(direct);await exec(partial);await denied('active',fn,'yard_used');
    await exec('update momos_cfe_outs set cancelled_at=now();update momos_cfe_lots set left_qty=qty;');await restored(direct);
  }
  for(const change of [
    'delete from momos_shipments',
    'update momos_shipments set cancelled_at=now();update momos_products set cfe=100;',
    'update momos_orders set qty_done=90',
    `update momos_orders set product_id=${X}`,
    `insert into momos_shipments(id,order_id,product_id,qty) values(${X},${O},${P},100)`
  ]){
    await seed();await exec(change);await denied(change,unship,'shipment_mismatch');
  }
  await seed();await denied('order via direct',cancel,'order_shipment');await restored(false);
  await denied('direct after unship',cancel,'already_cancelled');
  console.log('PATCH orders, direct shipments, lot and ledger checks OK');
  for(const change of [voided,"update momos_logs set status='void'",'update momos_logs set voided_at=now()',
    `update momos_logs set void_of=${X}`,`insert into momos_logs(id,void_of) values(${X},${L})`]){
    await seed();await exec(change);await denied('voided',receive,'void_receipt');
  }
  await seed();
  for(const qty of [null,-1,2.5,"'NaN'::numeric","'Infinity'::numeric","'-Infinity'::numeric"])
    await denied('bad qty '+qty,()=>receive(qty),'bad_qty');
  for(const n of [100,82,101,0]){
    await seed();
    await succeeded('receive '+n,()=>receive(n),{ok:true,diff:n-100});
    assert.deepEqual(await one(`select received_qty::int n,qty_diff::int d,status,revision_note note from momos_logs where id=${L}`),
      {n,d:n-100,status:n===100?'approved':'revision',note:n===100?'':'QA'});
  }
  console.log('PATCH void receipts blocked, valid approvals and revisions OK');
  await atomicity();
  await busy();
  console.log('PASS',tests,'post-patch cases including retries and atomic failures');
}
async function atomicity(){
  await exec(`create function fail_audit() returns trigger language plpgsql as $$begin
    if new.kind='audit' then raise exception 'QA simulated audit failure'; end if; return new; end$$;`);
  for(const fn of [unship,cancel,receive]){
    await seed(fn===cancel);
    await exec('create trigger qa_fail before insert on calls for each row execute function fail_audit()');
    const before=await snapshot();
    await assert.rejects(fn(),/QA simulated audit failure/);
    assert.deepEqual(await snapshot(),before,'late failure rollback '+fn.name);
    await exec('drop trigger qa_fail on calls');
    if(fn===receive)await succeeded('receive after failure',fn,{ok:true,diff:0});else await restored(fn===cancel);
    ++tests;
  }
}
async function busy(){
  // PGlite는 한 세션이므로 잠금 경합의 SQLSTATE만 모사한다. 실제 두 연결 간의 동시성 시험은 별도다.
  for(const fn of [unship,cancel]){
    await seed(fn===cancel);
    const name=fn===cancel?'cancel_shipment':'unship_order';
    const {def}=await one("select pg_get_functiondef(oid) as def from pg_proc where proname=$1 and pronamespace='public'::regnamespace",[name]);
    const lock=/order by y\.id for update nowait;/i;
    assert.match(def,lock);
    await exec('begin');
    try{
      await exec(`create function qa_busy() returns boolean language plpgsql as $$begin raise lock_not_available; end$$;`);
      await exec(def.replace(lock,'and qa_busy() $&'));
      await denied('lock contention '+name,fn,'yard_busy');
    }finally{await exec('rollback');}
    await restored(fn===cancel);
  }
  console.log('PATCH simulated SQLSTATE 55P03 handled, rollback then retry OK (one session)');
}

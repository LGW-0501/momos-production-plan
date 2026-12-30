// node stockScreenSQL.cjs stock_screen_checked.sql [legacy_functions.sql]
// Disposable, in-memory PostgreSQL with synthetic fixtures. No external connections.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),{PGlite}=require('@electric-sql/pglite');
const read=p=>fs.readFileSync(p,'utf8');
const explicit=process.argv[2]?.endsWith('.sql');
const migration=read(explicit ? process.argv[2] : require('node:path').join(__dirname,'stock_screen_checked.sql')),actual=explicit && process.argv[3] && read(process.argv[3]);
const id=n=>'00000000-0000-4000-8000-'+(''+n).padStart(12,'0');
const [A,B,C,L,O,P]=[1,2,3,4,5,6].map(id);
const D="(now() at time zone 'Asia/Seoul')::date";
const schema=`
create role anon;create role authenticated;
create function qa_ignore_change() returns trigger language plpgsql as $$begin return old; end $$;
create table momos_mms(id uuid primary key,stock_kg numeric,bean text,roast_date date,batch int);
create table momos_products(id uuid primary key,cfe numeric,name text);
create table momos_orders(id uuid primary key);
create table momos_materials(id uuid primary key,stock numeric,active boolean default true,merged_into uuid,unit text default '장');
create table momos_settings(key text primary key,value jsonb,updated_at timestamptz,updated_by text);
create table momos_idempotency_keys(key text primary key,result jsonb,op text,ref_id uuid);
create table momos_logs(id uuid primary key,serial text,product_name text,created_at timestamptz,void_of uuid,input_kg numeric,loss_kg numeric,loss_pct_actual numeric,loss_note text,batch_codes text);
create table momos_consumptions(id uuid primary key,log_id uuid,mms_id uuid,used_kg numeric,work_date date,cancelled_at timestamptz);
create table momos_counts(id uuid,count_date date,bean text,mms_id uuid,batch_code text,roast_date date,batch int,batch_full text,kg numeric,"user" text,at timestamptz);
create table momos_adjust(id uuid,kind text,ref_id uuid,bean text,batch_code text,batch_full text,roast_date date,batch int,adj_date date,before numeric,after numeric,delta numeric,note text,"user" text,at timestamptz);
create table moves(kind text,ref uuid,delta numeric,unit text);
create table audit(kind text);
create function may(text) returns boolean language sql as $$select $1=current_setting('qa.scope',true)$$;
create function deny_err(text) returns jsonb language sql as $$select '{"ok":false,"code":"forbidden"}'::jsonb$$;
create function actor_name(text) returns text language sql as $$select 'tester'::text$$;
create function rebuild_batch_codes(uuid) returns text language sql as $$select 'test'::text$$;
create function write_audit(text,text,text,text) returns void language sql as $$insert into public.audit values ($1)$$;
create function put_stock_move(text,text,uuid,uuid,uuid,uuid,text,numeric,text,text,text,date,text) returns void language sql as $$insert into public.moves values($1,$3,$8,$9)$$;
insert into momos_mms values ('${A}',20,'bean',current_date,1), ('${B}',3,'other',current_date,2);
insert into momos_products values ('${A}',20,'pack'), ('${B}',3,'other');
insert into momos_materials(id,stock) values ('${A}',480),('${B}',12),('${C}',5);
insert into momos_logs(id,serial,product_name,created_at,input_kg,loss_kg)values('${L}','serial','pack',now(),10,1);
insert into momos_consumptions(id,log_id,mms_id,used_kg,work_date) values ('${C}','${L}','${A}',10,current_date);
insert into momos_orders values ('${O}'), ('${P}');
insert into momos_settings(key,value) values ('mat_lots','{"${A}":[{"lot":"test-A","qty":480}],"${B}":[{"lot":"test-B","qty":12}]}'),('olot.${P}','{"rows":[{"lot":"other"}]}');
`;
const mocks=`
create function idem_put(text,text,uuid,jsonb) returns void language sql as $$insert into public.momos_idempotency_keys(key,op,ref_id,result) values($1,$2,$3,$4)$$;
create function set_setting(text,jsonb,text) returns jsonb language plpgsql set search_path=public as $$
begin insert into momos_settings(key,value)values($1,$2) on conflict(key) do update set value=excluded.value;
insert into audit values('setting');return '{"ok":true}'::jsonb;end$$;
create function count_product_stock(uuid,numeric,date,text,text) returns jsonb language plpgsql set search_path=public as $$
begin insert into moves select '완제품',id,$2-cfe,'EA' from momos_products where id=$1;
update momos_products set cfe=$2 where id=$1;return '{"ok":true}'::jsonb;end$$;
create function count_stock_to_log(uuid,numeric,date,text,text) returns jsonb language plpgsql set search_path=public as $$
declare d numeric; lid uuid;
begin select $2-stock_kg into d from momos_mms where id=$1;update momos_mms set stock_kg=$2 where id=$1;
insert into moves values ('원두',$1,d,'kg');
select log_id into lid from momos_consumptions where mms_id=$1;
if d<0 and lid is not null then
update momos_consumptions set used_kg=used_kg-d where log_id=lid;update momos_logs set loss_kg=loss_kg-d,input_kg=input_kg-d where id=lid;
return jsonb_build_object('ok',true,'attributed',true,'add_kg',-d,'log_id',lid);
end if;return '{"ok":true}'::jsonb;end$$;
`;
(async()=>{
 const db=new PGlite();
 const one=async (q,args=[])=>Object.values((await db.query(q,args)).rows[0])[0];
 const scalar=q=>one('select '+q),num=async q=>Number(await scalar(q));
 const scope=key=>db.exec("set qa.scope='"+key+"'");
 const states=['momos_products','momos_mms','momos_settings','momos_logs','momos_consumptions','momos_materials','moves','audit','momos_idempotency_keys','momos_counts','momos_adjust'];
 const snapshot=()=>scalar('jsonb_build_array('+states.map(t=>'(select jsonb_agg(x order by x::text) from '+t+' x)').join(',')+')');
 let rejected=0;
 const block=async(f,code)=>{const old=await snapshot(),r=await f();assert.equal(r.ok,false);assert.equal(r.code,code,JSON.stringify(r));assert.deepEqual(await snapshot(),old);rejected++};
 try{
  await db.exec(schema);await db.exec(actual||mocks);
  const init=await snapshot();await db.exec(migration);assert.deepEqual(await snapshot(),init);
  for(const fn of ['count_product_stock_checked','count_stock_to_log_checked','set_lot_setting_checked']){
    for (const who of ['anon','authenticated']){
      const perm=await one("select has_function_privilege($1,oid,'execute') from pg_proc where proname=$2",[who,fn]);assert.equal(perm,who==='authenticated');
    }
  }
  for(const [fn,t,col,q] of [['count_product_stock_checked','momos_products','cfe',16],['count_stock_to_log_checked','momos_mms','stock_kg',19.125]]){
    const count=(exp,n,key='same',item=A,d=D)=>one(`select public.${fn}($1,$2,$3,${d},'test',$4)`,[item,exp,n,key]);
    const qty=(item=A)=>num(`${col} from ${t} where id='${item}'`);
    await scope('work');await block(()=>count(20,q),'forbidden');
    await scope('stock');
    await block(()=>count(20,q,'same',C),'missing');
    await db.exec(`update ${t} set ${col}=null where id='${A}'`);
    await block(()=>count(0,q),'missing');
    await db.exec(`update ${t} set ${col}=20 where id='${A}'`);
    await block(()=>count(20,q,'same',A,D+'-1'),'invalid');
    for (const v of [null,-1,t==='momos_mms'?0.0009:1.4]) await block(()=>count(20,v),'invalid');
    await block(()=>count(20,q,''),'invalid');
    for(const n of [25,17]){await db.exec(`update ${t} set ${col}=${n} where id='${A}'`);await block(()=>count(20,q),'stale_stock')}
    await db.exec(`update ${t} set ${col}=20 where id='${A}'`);
    const moves=await num('count(*) from moves');
    await db.exec(`create trigger ignore_change before update on ${t} for each row execute function qa_ignore_change()`);
    const start=await snapshot();
    await assert.rejects(()=>count(20,q),/실측 결과가 장부와 일치하지 않아 취소했습니다/);
    assert.deepEqual(await snapshot(),start);rejected++;
    await db.exec(`drop trigger ignore_change on ${t}; set role authenticated;`);
    const r=await count(20,q);await db.exec("reset role");assert.equal(r.ok,true);assert.equal(r.before,20);assert.equal(r.after,q);assert.equal(r.diff,q-20);assert.equal(await qty(),q);
    assert.equal(await num('count(*) from moves'),moves+1);
    if(t==='momos_mms'){
      assert.equal(r.attributed,true);assert.equal(r.log_id,L);assert.equal(r.add_kg,0.875);
      assert.equal(await num('used_kg from momos_consumptions'),10.875);assert.equal(await num('loss_kg from momos_logs'),1.875);
      assert.equal(await num('input_kg from momos_logs'),10.875);
      if(actual)assert.equal(await num('loss_pct_actual from momos_logs'),17.24);
    }
    await block(()=>count(20,14),'changed');
    await block(()=>count(22,q),'changed');
    const noop=await count(q,q,'zero');assert.equal(noop.diff,0);assert.equal(await num('count(*) from moves'),moves+1);
    const up=await count(q,22,'up');assert.equal(up.ok,true);assert.equal(await qty(),22);
    const before=await snapshot();assert.equal((await count(20,q)).replayed,true);assert.deepEqual(await snapshot(),before);
    assert.equal(await qty(),22);assert.equal(await qty(B),3);
    assert.equal(await num('count(*) from moves'),moves+2);
    console.log('PASS',fn,'stale after in/out, permission, null book, read-back rollback, precision, replay after new receipt, actual/no-op/other row');
  }
  const lot=(key,prev,next,mid=null,qty=null)=>one('select public.set_lot_setting_checked($1,$2,$3,\'tester\',$4,$5)',[key,prev===null?null:JSON.stringify(prev),JSON.stringify(next),mid,qty]);
  const setting=k=>one('select value from momos_settings where key=$1',[k]);
  const ledger=await setting('mat_lots'),a=ledger[A],b=ledger[B],a1=[{...a[0],hold:true}],b1=[{...b[0],cur:true}];
  const mat=(prev=a,next=a1,mid=A,q=480)=>lot('mat_lots',prev,next,mid,q);
  const ok='olot.'+O,op='olot.'+P,other=await setting(op),v={rows:[{lot:'test-A',qty:1}]},v1={rows:[{lot:'test-A',qty:2}]};
  const before=await snapshot();
  await block(()=>mat(),'forbidden');await block(()=>lot(ok,null,v),'forbidden');
  await scope('qc');await block(()=>mat(),'forbidden');
  await block(()=>lot('other',null,v),'invalid');await block(()=>lot('olot.'+C,null,v),'missing');
  await block(()=>lot(ok,null,{}),'invalid');
  assert.equal((await lot(ok,null,v)).ok,true);await block(()=>lot(ok,null,v1),'stale_lot');
  assert.equal((await lot(ok,v,v1)).ok,true);await block(()=>lot(ok,v,v1),'stale_lot');
  assert.deepEqual(await setting(op),other);assert.deepEqual(await setting(ok),v1);
  await scope('work');await block(()=>mat(a,a1,A,470),'stale_stock');await block(()=>mat({},a1),'invalid');
  assert.equal((await mat(a,a1)).ok,true);await block(()=>mat(a,[]),'stale_lot');
  await scope('plan');const changed=await mat(b,b1,B,12);assert.equal(changed.ok,true);
  const expected={...ledger,[A]:a1,[B]:b1};assert.deepEqual(changed.ledger,expected);assert.deepEqual(await setting('mat_lots'),expected);
  assert.deepEqual(await setting(op),other);assert.deepEqual(await setting(ok),v1);
  const after=await snapshot();for(let i=0;i<states.length;i++) if(!['audit','momos_settings'].includes(states[i])) assert.deepEqual(after[i],before[i]);
  console.log('PASS set_lot_setting_checked, direct/order conflicts, different item merge, retained unrelated LOT and balances');
  console.log('PASS',rejected,'rejected calls, each with full synthetic snapshot unchanged;',actual?'injected legacy functions':'mocked legacy functions');
 }finally{await db.close()}
})().catch(e=>{console.error(e.stack);if(e.where)console.error(e.where);process.exitCode=1});

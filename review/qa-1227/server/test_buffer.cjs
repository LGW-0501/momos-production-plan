'use strict';
// Offline fixtures only. node test_buffer.cjs base.json buffer_guard.sql
// Overlapping requests on one PGlite connection, serial SQL, no cross-session lock test.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const read=p=>fs.readFileSync(p,'utf8'),{funcs,cols}=JSON.parse(read(process.argv[2]||'base.json'));
const patch=process.argv[3]||'buffer_guard.sql';
const db=new PGlite('memory://'),exec=q=>db.exec(q);
const val=async(q,args=[])=>(await db.query('select '+q+' as v',args)).rows[0].v;
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [lot,prod,ship,order,other]=[1,2,3,4,5].map(id);
const tables=['momos_cfe_lots','momos_cfe_outs','audit_qa'];
const snap=()=>val('jsonb_build_array('+tables.map(t=>'(select jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text) from '+t+' x)').join(',')+')');
async function install(){
 await exec(`create role authenticated;create schema extensions;create schema auth;
 create table momos_perms(role text,cap text,"on" boolean);
 create table audit_qa(what text);
 create function app_role() returns text language sql as $$select current_setting('qa.role',true)$$;
 create function is_admin() returns boolean language sql as $$select app_role()='admin'$$;
 create function is_device() returns boolean language sql as $$select false$$;
 create function deny_err(text) returns jsonb language sql as $$select jsonb_build_object('ok',false,'code','denied')$$;
 create function actor_name(uuid) returns text language sql as $$select 'QA'::text$$;
 create function write_audit(text,text,text,text) returns void language sql as $$insert into audit_qa values($1)$$;`);
 for(const name of tables.slice(0,2)){
   await exec('create table '+name+'('+cols.find(x=>x.table_name===name).cols+');alter table '+name+' add primary key(id),alter column id set default gen_random_uuid()');
 }
 for(const name of ['may','cfe_lot_out','cfe_mark_buffer']){
   const f=funcs.find(t=>t.name===name);
   await exec('create function public.'+name+'('+f.args+') returns '+f.ret+' language '+f.lang+(f.prosecdef?' security definer':'')+(f.proconfig||[]).map(s=>' set '+s).join('')+' as $qa$'+f.body+'$qa$');
   assert.equal(await val("(select md5(prosrc) from pg_proc where proname=$1)",[name]),f.md);
 }
 await exec('grant select on all tables in schema public to authenticated');
}
const post=({l=lot,q=10,buf=true,n=80,s=ship}={})=>val('public.cfe_mark_buffer_checked(p_lot_id=>$1::uuid,p_qty=>$2::numeric,p_buf=>$3::boolean,p_user_name=>null,p_expected_left=>$4::numeric,p_shipment_id=>$5::uuid)',[l,q,buf,n,s]);
const legacy=(q=10)=>val('public.cfe_mark_buffer($1,$2,true,null)',[lot,q]);
const out=(n,l=lot,kind='dispatch')=>val('public.cfe_lot_out($1,$2,$3,current_date,null,null)',[l,n,kind]);
async function seed({used=20,role='ship',manual=false,kind='dispatch',buf=false}={}){
 await exec(`reset role;set qa.role='${role}';truncate momos_cfe_outs,momos_cfe_lots,audit_qa;
 insert into momos_cfe_lots(id,product_id,product_name,order_id,shipment_id,serial,mfg_date,in_date,qty,left_qty,src,is_buf)
 values('${lot}','${prod}','가상 원두',${manual?'null':"'"+order+"'"},${manual?'null':"'"+ship+"'"},'QA01',current_date,current_date,100,100,'${manual?'manual':'ship'}',${buf})`);
 if(used){const r=await out(used,lot,kind);assert.equal(r.qty,used);}
}
const summary=()=>val(`jsonb_build_array(
 (select sum(qty) from momos_cfe_lots),(select sum(left_qty) from momos_cfe_lots),
 (select coalesce(sum(left_qty),0) from momos_cfe_lots where is_buf),
 (select coalesce(sum(qty),0) from momos_cfe_outs where cancelled_at is null),
 (select count(*) from momos_cfe_lots where left_qty<0 or qty<left_qty),
 (select count(*) from momos_cfe_outs o left join momos_cfe_lots l on l.id=o.lot_id where l.id is null),
 (select count(*) from momos_cfe_lots l where l.qty-l.left_qty<>(select coalesce(sum(qty),0) from momos_cfe_outs where lot_id=l.id and cancelled_at is null)))`);
const verify=async(used,buf)=>assert.deepEqual(await summary(),[100,100-used,buf,used,0,0,0]);
const sibling=()=>val('(select id from momos_cfe_lots where is_buf limit 1)');
const yes=(r,q)=>{assert.equal(r?.ok,true,JSON.stringify(r));assert.equal(r.moved,q);};
async function reject(a){
 const before=await snap();let r;
 try{r=await post(a)}catch(e){if(e.code!=='P0001')throw e;r={ok:false}}
 assert.equal(r?.ok,false,'unexpected success '+JSON.stringify(r));assert.deepEqual(await snap(),before,'rejected operation mutated rows');
}
const cases=[];const test=(name,f)=>cases.push([name,f]);
for(const manual of [false,true])for(const used of [0,20,99])for(const full of [false,true]){
 test('split/merge '+JSON.stringify({manual,used,full}),async()=>{
  await seed({used,manual});const n=100-used,q=full?n:Math.min(n,10),s=manual?null:ship;
  yes(await post({q,n,s}),q);await verify(used,q);
  const l=await sibling();assert(l);
  if(full&&!used)assert.equal(l,lot);
  if(used)assert.notEqual(l,lot);
  await reject({n,q,s});
  yes(await post({l,buf:false,q,n:q,s}),q);await verify(used,0);
 });
}
for(const role of ['admin','lead','qc','floor','ship']){
 test('authenticated '+role,async()=>{
   await seed({role});await exec('set role authenticated');
   try{yes(await post(),10);await verify(20,10)}finally{await exec('reset role')}
 });
}
for(const kind of ['use','dispatch'])for(const manual of [false,true]){
 test('both siblings partly used '+kind+' manual='+manual,async()=>{
  const s=manual?null:ship;await seed({kind,manual});yes(await post({q:30,s}),30);await verify(20,30);
  const l=await sibling();assert.equal((await out(5,l,kind)).qty,5);await verify(25,25);
  yes(await post({n:50,q:10,s}),10);await verify(25,35);
  yes(await post({l,n:35,q:15,buf:false,s}),15);await verify(25,20);
  yes(await post({l,n:20,q:20,buf:false,s}),20);await verify(25,0);
 });
}
test('legacy entry point still conserves original quantities',async()=>{await seed();yes(await legacy(),10);await verify(20,10)});
test('overlapping same request',async()=>{await seed();const [a,b]=await Promise.all([post(),post()]);yes(a,10);assert.equal(b.ok,false);await verify(20,10)});
test('dispatch changed remainder',async()=>{await seed();assert.equal((await out(15)).qty,15);await reject({q:10,n:80});await verify(35,0);yes(await post({q:10,n:65}),10);await verify(35,10)});
test('drained source',async()=>{await seed({used:100});await reject({n:0,q:1});await verify(100,0)});
test('caller denied',async()=>{await seed();await exec("set qa.role='none'");await reject({})});
test('audit rollback',async()=>{await seed();await exec('alter table audit_qa add constraint fail check(false) not valid');const before=await snap();await assert.rejects(post());assert.deepEqual(await snap(),before);await exec('alter table audit_qa drop constraint fail');yes(await post(),10);await verify(20,10)});
for(const spec of [{q:0},{q:-1},{q:1.2},{q:81},{q:null},{q:'NaN'},{n:81},{n:79},{n:null},{l:other},{buf:false},{buf:null},{s:other}])test('reject '+JSON.stringify(spec),async()=>{await seed();await reject(spec);await verify(20,0)});
test('failed final receipt rolls back all effects',async()=>{
 await seed();
 await exec(`create function qa_shift() returns trigger language plpgsql as $$begin new.left_qty:=new.left_qty-1;return new;end$$;
 create trigger force_shift before update on momos_cfe_lots for each row execute function qa_shift();`);
 await reject({});await verify(20,0);
 await exec('drop trigger force_shift on momos_cfe_lots;drop function qa_shift()');
 yes(await post(),10);await verify(20,10);
});
test('shipment mismatch missing ID',async()=>{await seed();await reject({s:null})});
test('full movement to a new lot keeps dispatch tie',async()=>{
 await seed();yes(await post({q:80}),80);await verify(20,80);
 assert.deepEqual(await val("(select jsonb_build_array(qty,left_qty,is_buf) from momos_cfe_lots where id=$1)",[lot]),[20,0,false]);
});
test('manual source cannot be marked as a shipping source',async()=>{await seed({manual:true});await reject({s:ship});});
async function main(){
 await install();await seed();yes(await legacy(),10);assert.deepEqual((await summary()).slice(0,4),[110,80,10,20]);
 console.log('BASE qty 100 becomes 110 despite 80 remaining and 20 dispatched');
 if(patch==='-'||!fs.existsSync(patch))return;
 const definition=()=>val("pg_get_functiondef('public.cfe_mark_buffer(uuid,numeric,boolean,text)'::regprocedure)");
 const original=await definition();
 const before=await snap();await exec(read(patch));assert.deepEqual(await snap(),before);
 const fixed=await definition();
 assert.equal(fixed,original.replace('qty = qty - case when qty = left_qty then v_q else 0 end','qty = qty - v_q'));
 const failed=[];
 for(const [title,fn] of cases){
  try{await fn()}catch(e){console.error('FAIL',title,e.message.slice(0,250),e.where?.slice(0,180)||'');failed.push(title)}
 }
 console.log('PASS',cases.length-failed.length,'/',cases.length);assert.equal(failed.length,0);
 const last=await snap();await exec('drop function public.cfe_mark_buffer_checked(uuid,numeric,boolean,text,numeric,uuid)');
 await exec(original);assert.equal(await definition(),original);assert.deepEqual(await snap(),last);
 await exec(read(patch));assert.equal(await definition(),fixed);assert.deepEqual(await snap(),last);
 await seed();yes(await post(),10);await verify(20,10);
 console.log('PASS rollback, reinstall, same rows, original one-line change only');
}
main().catch(e=>{console.error(e.message,e.where,e.stack.slice(0,370));process.exitCode=1}).finally(()=>db.close());

'use strict';
// Local memory DB only. Pass the catalog fixture and optional migration as file arguments.
// No business rows are loaded. Audit, event and account plumbing are synthetic.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const read=f=>fs.readFileSync(f,'utf8');
const base=JSON.parse(read(process.argv[2] || path.join(__dirname,'../synthetic-base.json')));
const lot=JSON.parse(read(process.argv[4] || path.join(__dirname,'../lot5.json')));
const candidate=process.argv[3] || path.join(__dirname,'../atomic.sql');
class Watched extends PGlite{
  _runExclusiveTransaction(fn){const r=super._runExclusiveTransaction(fn);if(this.watch)this.watch();return r;}
}
const db=new Watched('memory://');
const exec=q=>db.exec(q), row=async (q,params=[],c=db)=>(await c.query(q,params)).rows[0];
const val=async (expr,params=[],c=db)=> (await row('select '+expr+' as v',params,c)).v;
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [P,M,O,L,S,Other,Actor]=[1,2,3,4,5,6,7].map(id);
const tables=base.cols.map(r=>r.table_name).concat('events_qa','momos_perms');
const snap=async (c=db)=>val('jsonb_build_array('+tables.map(t=>'(select jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text) from '+t+' x)').join(',')+')',[],c);
const version=async()=> (await row("select jsonb_object_agg(proname,md5(prosrc)) as sig from pg_proc where pronamespace='public'::regnamespace and proname=any($1::text[])",[base.funcs.map(f=>f.name)])).sig;
async function install(){
  await exec('create role anon; create role authenticated;create schema auth;create schema extensions;');
  for(const t of base.cols){
    assert(/^momos_\w+$/.test(t.table_name));
    await exec('create table public.'+t.table_name+'('+t.cols.replace(/\buser text\b/g,'"user" text')+');');
    if(/\bid uuid/.test(t.cols))await exec('alter table public.'+t.table_name+' add primary key (id);');
  }
  await exec(`
  create table events_qa(activity text, target text);
  create table momos_perms(role text, cap text, "on" boolean);
  alter table momos_idempotency_keys add primary key(key), alter column created_at set default now();
  alter table momos_qc_rejections alter column resolved set default false;
  create function auth.uid() returns uuid language sql as $$select '${Actor}'::uuid$$;
  create function app_role() returns text language sql as $$select nullif(current_setting('qa.role',true),'')$$;
  create function is_admin() returns boolean language sql as $$select app_role()='admin'$$;
  create function is_device() returns boolean language sql as $$select false$$;
  create function actor_name(text) returns text language sql as $$select 'QA'::text$$;
  create function device_id() returns uuid language sql as $$select null::uuid$$;
  create function deny_err(text) returns jsonb language sql as $$select jsonb_build_object('ok',false,'code','denied')$$;
  create function push_order_event(uuid,text,text,text,text,uuid,uuid,text) returns void language sql as $$insert into momos_order_events(id,order_id,event,note,at) values(gen_random_uuid(),$1,$4,$8,now())$$;
  create function write_audit(text,text,text,text) returns void language sql as $$insert into events_qa values($1,$2)$$;
  `);
  const ret={idem_put:'void',_mat_consume_at:'text',put_stock_move:'uuid',add_product_stock:'uuid',consume_materials:'integer',may:'boolean'};
  for(const f of base.funcs){
    const lang=['idem_put','idem_hit','_mat_consume_at'].includes(f.name)?'sql':'plpgsql';
    await exec('create function public.'+f.name+'('+f.args+') returns '+(ret[f.name]||'jsonb')+' language '+lang+(f.prosecdef?' security definer':'')+
      (f.proconfig||[]).map(c=>' set '+c).join('')+' as $body$'+f.body+'$body$;');
  }
  for (const name of ['_lot_spec_grams','_lot_mat_grams','_lot_allowed_mats']){
    const f=lot.find(r=>r.name===name); assert(f);
    await exec('create function public.'+f.name+'('+f.args+') returns '+f.rettype+' language '+(name==='_lot_spec_grams'?'plpgsql':'sql')+' as $body$'+f.body+'$body$;');
    assert.equal(await val("(select prosrc from pg_proc where proname=$1 and pronamespace='public'::regnamespace)",[f.name]),f.body);
  }
  assert.deepEqual(await version(),Object.fromEntries(base.funcs.map(t=>[t.name,t.md])));
  console.log('BASE '+base.funcs.length+' input function bodies match');
}
async function seed(status='생산완료',role='lead'){
 await exec(`
  set qa.role='${role}';
  truncate ${tables.join(',')};
  insert into momos_products(id,name,code,cfe,spec_g,ica,off,pack_type,channel) values
  ('${P}','가상 200g','P',100,200,false,false,'라벨 부착','일반'),
  ('${S}','가상 투입','S',100,200,false,false,'라벨 부착','일반');
  insert into momos_materials(id,code,name,spec,stock,kind,active,unit) values
  ('${M}','M','공용봉투 200g','200g',20,'봉투',true,'EA'),
  ('${Other}','O','가상 라벨','200g',20,'라벨',true,'장');
  insert into momos_bom(id,material_id,product_id,qty,set_name,material,unit,auto)
   values(gen_random_uuid(),'${M}','${P}',1,'기본','공용봉투 200g','EA',1);
  insert into momos_logs(id,product_id,order_id,qty_ea,status,serial) values ('${L}','${P}','${O}',10,'approved','QA-001');
  insert into momos_orders(id,order_no,status,product_id,product_name,product_code,product_spec,work_date,qty_done,qty_plan,qty_ng,machine,channel,log_id,serial,progress_qty,qc,pack_type)
   values ('${O}','QA01','${status}','${P}','가상 200g','P',200,current_date,10,10,0,'수동','일반','${L}','QA-001',10,'{}','라벨 부착');
  ${status==='생산중'?`insert into momos_qc_rejections(id,order_id,log_id,qty_affected,created_at) values(gen_random_uuid(),'${O}','${L}',10,now())`:''}
 `);
}
const state=async(c=db)=>row(`select
 (select count(*)::int from momos_qc_rejections where resolved) resolved,
 (select count(*)::int from momos_material_moves) moves,
 (select count(*)::int from momos_stock_moves where material_id='${M}') ledger,
 (select stock::int from momos_materials where id='${M}') stock,
 (select count(*)::int from momos_rework) rw,
 (select cfe::int from momos_products where id='${P}') cfe,
 (select cfe::int from momos_products where id='${S}') input,
 (select qty_done::int from momos_orders where id='${O}') left_qty,
 (select status from momos_orders where id='${O}') status`,[],c);
const req=(action='quality',q=4,key='qa-main-0001')=>({action,mat:M,p:P,q,key,order:action==='rework'?null:O,
 details:action==='rework'?{kind:'재포장',serial:'QA-RE-01',inputs:[{product_id:S,qty:4,log_id:null}],lot:'QA-L',note:'QA',date:'2026-12-28'}:action==='resubmit'?{user_name:'QA',expected_qty:10,note:'재포장 (현장)',rest_action:q<10?'scrap':null,merged_batch:null}:{user_name:'QA',why:'QA',expected_qty:10}});
const call=(a,c=db)=>val('public.record_repack_with_bag($1::text,$2::uuid,$3::uuid,$4::numeric,$5::text,$6::jsonb,$7::uuid)',[a.action,a.mat,a.p,a.q,a.key,JSON.stringify(a.details),a.order],c);
const old={
  quality:()=>val(`repack_to_qc('${O}',4,'QA','QA','old-quality')`),
  resubmit:()=>val(`resubmit_qc('${O}','재포장 (현장)','QA','old-resubmit',10,null,null)`),
  rework:()=>val(`do_rework('${P}',4,'재포장','QA-RE-01',$1::jsonb,'','QA',current_date,'old-rework')`,[JSON.stringify(req('rework').details.inputs)])
};
async function baseline(){
 for (const name of Object.keys(old)){
   await seed(name==='resubmit'?'생산중':'생산완료');
   const result=await old[name](); assert.equal(result.ok,true,JSON.stringify(result));
   const again=await old[name](); assert.equal(again.replayed,true);
   const s=await state();assert.equal(s.moves,0);assert.equal(s.ledger,0);assert.equal(s.stock,20);assert.equal(name==='rework'?s.rw:s.resolved,1);
   console.log('BASE',name,'replayed without bag movement, stock 20');
 }
}
let passed=0;
function pass(){++passed}
const expectOk=(r,q)=>{assert.equal(r?.ok,true,JSON.stringify(r));assert.equal(+r.bag,q,JSON.stringify(r));};
async function rejects(a,why,fn=call){
 const before=await snap();let r;
 try {r=await fn(a)} catch(e){ if(e.code==='P0001'||e.code==='42501'||e.message.includes('QA injected'))r={ok:false,code:e.code};else throw e;}
 assert.equal(r?.ok,false,why+': '+JSON.stringify(r)); assert.deepEqual(await snap(),before,why+' produced side effects');pass();return r;
}
async function assertBag(n,ref,kind='폐기',count=1){
 const s=await state();assert.equal(s.stock,20-n);assert.equal(s.moves,count);assert.equal(s.ledger,count);
 const m=await row(`select sum(-qty)::int n,count(*) filter(where ref=$1 and material_id='${M}' and kind=$2)::int good from momos_material_moves`,[ref,kind]);
 assert.deepEqual(m,{n,good:count});
 assert.equal(await val(`(select sum(qty)::int from momos_stock_moves where material_id='${M}')`),-n);
}
async function once(a,ref,kind='폐기'){
 const r=await call(a);expectOk(r,a.q);assert.equal(r.bag_ref,ref);await assertBag(a.q,ref,kind);
 const before=await snap(),again=await call(a);expectOk(again,a.q);
 assert.equal(again.replayed,true);assert.equal(again.bag_ref,ref);assert.deepEqual(await snap(),before);
 pass();return r;
}
const statusFor=a=>a==='resubmit'?'생산중':'생산완료';
const expectedRef=a=>a==='rework'?'bl:rw:QA-RE-01':'QA01';
async function positive(){
 for(const st of ['생산완료','검수완료'])for(const n of [1,4,10]){
   await seed(st);
   const ref=st==='검수완료'&&n!==10?'QA01-R':'QA01';
   const r=await once(req('quality',n),ref);
   const s=await state();assert.equal(s.resolved,1);assert.equal(s.cfe,100);
   const target=await row('select id,qty_done::int n,status from momos_orders where order_no=$1',[ref]);
   assert.equal(target.status,'생산완료');assert.equal(target.id,r.target_id);
   assert.equal(target.n,st==='검수완료'?n:10);
   assert.equal(s.left_qty,ref==='QA01'?10:10-n);
 }
 for(const rem of ['bean','scrap',null]){
   await seed('생산중','floor');const a=req('resubmit',rem?4:10);a.details.rest_action=rem;if(rem==='bean')a.details.merged_batch='QA';
   await once(a,'QA01');const s=await state();assert.equal(s.cfe,rem?94:100);assert.equal(s.left_qty,a.q);assert.equal(s.resolved,1);assert.equal(s.status,'생산완료');
 }
 for(const kind of ['소분','재포장']){
   await seed();const a=req('rework');a.details.kind=kind;
   const r=await once(a,'bl:rw:QA-RE-01',kind==='소분'?'생산사용':'폐기');
   const s=await state();assert.equal(s.rw,1);assert.equal(s.input,96);assert.equal(s.cfe,104);assert(r.rework_id);
 }
 await seed();const a=req();await once(a,'QA01');
 const second={...a,key:'qa-main-0002'};expectOk(await call(second),4);await assertBag(8,'QA01','폐기',2);assert.equal((await state()).resolved,2);pass();
 for (const role of ['floor','qc','lead','admin']){await seed('생산완료',role);await once(req(),'QA01')}
 await seed();await exec("update momos_materials set kind='풀패키지' where kind='봉투'");await once(req(),'QA01');
 await seed();await exec("delete from momos_bom");await once(req(),'QA01');
 console.log('PASS full, partial, split target, repeated intentional requests, two rework kinds, eligible roles and replay',passed);
}
async function negative(){
 for(const [field,bad] of [['q',0],['q',-1],['q',2.5],['q',11],['q',null],['key',null],['key',''],['mat',null],['mat',Other],['p',S],['order',null],['action','other']]){
  await seed();await rejects({...req(),[field]:bad},field+' '+bad);
 }
 for(const [label,change] of [['inactive',"update momos_materials set active=false"],['ICA',"update momos_products set ica=true"],['ICA order',"update momos_orders set machine='ICA'"],['stale quantity',"update momos_orders set qty_done=9"],['wrong status',"update momos_orders set status='출고완료'"],['different bag',"delete from momos_bom;update momos_materials set spec='500g',name='QA 500g' where kind='봉투'"]]){
  await seed();await exec(change);await rejects(req(),label);
 }
 for (const action of Object.keys(old)){
  await seed(statusFor(action),'none');await rejects(req(action),'no role '+action);
  await seed(statusFor(action),'ship');await rejects(req(action),'ship role '+action);
  await seed(statusFor(action));const a=req(action);await once(a,expectedRef(action));
  if(action!=='rework')await rejects({...a,q:3},'conflicting quantity '+action);
 }
 await seed('생산중');const s=req('resubmit');s.details.rest_action=null;await rejects(s,'rest required');
 await seed('생산중');await exec('update momos_qc_rejections set resolved=true');await rejects(req('resubmit'),'already resolved');
 for(const [field,bad] of [['kind','세트구성'],['serial',''],['inputs',[]]]){
  await seed();const a=req('rework');a.details[field]=bad;await rejects(a,'bad '+field);
 }
 console.log('PASS invalid quantities, stale state, conflicting key, missing permissions, inactive and incorrect materials',passed);
}
async function lateFailure(){
 await exec(`create function qa_fail() returns trigger language plpgsql as $$begin
  if tg_table_name='momos_stock_moves' then
    if NEW.material_id is null then return new;end if;
  elsif tg_table_name='events_qa' then
    if NEW.activity not in ('봉투 로스','봉투 사용') then return new;end if;
  end if;
  raise exception 'QA injected %',tg_table_name;
 end$$;`);
 for(const action of Object.keys(old)){
  for(const table of ['momos_material_moves','momos_stock_moves','events_qa']){
   const a=req(action);await seed(action==='quality'?'검수완료':statusFor(action));const ref=action==='quality'?'QA01-R':expectedRef(action);
   await exec('create trigger qa_failure before insert on '+table+' for each row execute function qa_fail()');
   await rejects(a,action+' '+table);
   await exec('drop trigger qa_failure on '+table);
   await once(a,ref);
  }
 }
 // Model a failed business result (not an SQL exception) after a successful parent write.
 const saved=await val("(select pg_get_functiondef(oid) from pg_proc where proname='bag_loss_ex' and pronamespace='public'::regnamespace)");
 const f=base.funcs.find(f=>f.name==='bag_loss_ex');assert(saved.includes(f.body));
 await exec(saved.replace(f.body,()=> "begin return jsonb_build_object('ok',false,'message','QA rejected');end"));
 try{
   for(const action of Object.keys(old)){await seed(statusFor(action));await rejects(req(action),'bag service rejected '+action)}
 }finally{await exec(saved)}
 console.log('PASS late failures after parent write and retry after rollback',passed);
}
async function overlap(){
 // PGlite is single-connection. B is submitted while A has uncommitted changes, then waits in the DB queue.
 for(const action of Object.keys(old))for(const cancel of [false,true]){
   const a=req(action);await seed(statusFor(action));const before=await snap();
   let pending,queued=false,completed=false,first;
   try{
    await db.transaction(async tx=>{
     first=await call(a,tx);expectOk(first,4);
     const queue=new Promise(done=>db.watch=()=>{queued=true;done()});
     pending=db.transaction(async later=>{
       if(cancel)assert.deepEqual(await snap(later),before);
       return call(a,later);
     }).finally(()=>{completed=true});
     await Promise.race([queue,pending]);db.watch=null;assert(queued&&!completed);
     if(cancel)await tx.exec("do $$ begin raise exception 'QA injected transaction rollback';end $$;");
    });
    assert(!cancel);
   } catch(e){if(!cancel||!e.message.includes('QA injected transaction rollback'))throw e}
   const second=await pending;expectOk(second,4);assert.equal(!!second.replayed,!cancel);
   await assertBag(4,expectedRef(action));const state1=await state();assert.equal(action==='rework'?state1.rw:state1.resolved,1);
   const after=await snap();const again=await call(a);assert(again.ok&&again.replayed);assert.deepEqual(await snap(),after);pass();
 }
 console.log('PASS overlapping clients, first commit or rollback, single connection with serialized SQL',passed);
}
async function legacy(){
 for (const name of Object.keys(old)){
   await seed(statusFor(name));const r=await old[name]();assert.equal(r.ok,true);assert.equal((await state()).moves,0);
   const legacy=()=>val(`bag_loss_ex('${M}',4,'QA','QA','old',null,false,'legacy-bag')`);
   assert((await legacy()).ok);assert((await legacy()).replayed);await assertBag(4,'old');pass();
 }
 console.log('PASS legacy calls and unchanged source procedures',passed);
}
async function access(){
 await exec('grant select on all tables in schema public to authenticated; grant usage on schema auth to authenticated;');
 await seed();await exec('set role authenticated');
 try{expectOk(await call(req()),4)}finally{await exec('reset role')}
 await assertBag(4,'QA01');pass();
 console.log('PASS synthetic signed-in account, read-only table access and existing RPCs',passed);
}
async function changed(){
 const issues=[];
 for(const mode of ['rework qty','rework kind','rework inputs','resubmit order','quality bag','quality order']){
   const action=mode.split(' ')[0];const a=req(action);await seed(statusFor(action));
   await exec(`insert into momos_orders(id,product_id,order_no,qty_done,machine,status) values('${id(77)}','${P}','QA02',10,'수동','생산완료');
    insert into momos_materials(id,name,kind,spec,active,stock) values('${id(78)}','예비 봉투','봉투','200g',true,20);
    insert into momos_bom(id,product_id,material_id,set_name,qty) values(gen_random_uuid(),'${P}','${id(78)}','기본',1);`);
   expectOk(await call(a),4);
   const before=await snap();
   if(mode.endsWith('qty'))a.q=3;
   if(mode.endsWith('kind'))a.details.kind='소분';
   if(mode.endsWith('inputs'))a.details.inputs[0].qty=2;
   if(mode.endsWith('order'))a.order=id(77);
   if(mode.endsWith('bag'))a.mat=id(78);
   let result;try{result=await call(a)}catch(e){if(e.code!=='P0001')throw e;result={ok:false}}
   if(result.ok)issues.push(mode);else pass();
   assert.deepEqual(await snap(),before);
 }
 console.log('Same-key payload mismatches accepted:',issues);
 assert.equal(issues.length,0);
}
async function test(patch){
 await seed(); const before=await snap();await exec(patch);assert.deepEqual(await snap(),before);
 assert.deepEqual(await version(),Object.fromEntries(base.funcs.map(t=>[t.name,t.md])));
 await positive();await negative();await lateFailure();await overlap();await legacy();await access();await changed();
 const prev=await snap(),sig=await version();
 await exec('drop function public.record_repack_with_bag(text,uuid,uuid,numeric,text,jsonb,uuid)');
 assert.deepEqual(await snap(),prev);assert.deepEqual(await version(),sig);
 await exec(patch);assert.deepEqual(await snap(),prev);assert.deepEqual(await version(),sig);
 console.log('PASS isolated rollback + reinstall, prior rows and functions unchanged');
 console.log('PASS',passed);
}
async function main(){
 await install();await baseline();
 if(!fs.existsSync(candidate)||process.argv[3]==='-')return;
 await test(read(candidate));
}
main().catch(e=>{console.error('FAIL',e.message,e.where,e.stack.split('\n').filter(l=>l.includes('repack.cjs')));process.exitCode=1}).finally(()=>db.close());

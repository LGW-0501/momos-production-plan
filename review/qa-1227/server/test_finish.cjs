'use strict';
// Offline only. node test_finish.cjs base.json bag-trigger.json finish_guard.sql
// PGlite serializes concurrent submissions on one connection. No real business data.
// Bean usage, start readiness, audit, device, account and event plumbing are synthetic.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const read=f=>fs.readFileSync(f,'utf8');
const {funcs,cols}=JSON.parse(read(process.argv[2]||'base.json'));
const trigger=JSON.parse(read(process.argv[3]||'bag-trigger.json'));
const candidate=process.argv[4]||'finish_guard.sql';
const db=new PGlite('memory://'),exec=q=>db.exec(q);
const row=async(q,args=[])=>(await db.query(q,args)).rows[0];
const val=async(expr,args=[])=>(await row('select '+expr+' as v',args)).v;
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [P,M,O,A,L,Wrong]=[1,2,3,4,5,6].map(id);
const tables=cols.map(t=>t.table_name).concat('momos_perms','audit_qa','momos_material_tasks');
const snap=()=>val('jsonb_build_array('+tables.map(t=>'(select jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text) from '+t+' x)').join(',')+')');
const names=['may','idem_claim','idem_hit','idem_put','_mat_consume_at','_lot_spec_grams','_lot_mat_grams',
 '_lot_allowed_mats','put_stock_move','add_product_stock','bag_loss_ex','log_is_live','order_work_minutes',
 'consume_label_auto','consume_materials','register_ng','start_work','finish_work','finish_work_direct'];
const originals=names.map(n=>funcs.find(f=>f.name===n)).concat(trigger);
const hashes=()=>val("(select jsonb_object_agg(proname,md5(prosrc)) from pg_proc where pronamespace='public'::regnamespace and proname=any($1))",[originals.map(f=>f.name)]);
const expectedHashes=Object.fromEntries(originals.map(f=>[f.name,f.md]));
async function setup(){
 await exec('create role authenticated;create schema extensions;create schema auth;');
 for(const t of cols){
   assert(/^momos_\w+$/.test(t.table_name));
   await exec('create table '+t.table_name+'('+t.cols.replace(/\buser text\b/g,'"user" text')+');');
   if(/\bid uuid/.test(t.cols))await exec('alter table '+t.table_name+' add primary key(id),alter column id set default gen_random_uuid()');
 }
 await exec(`
 create table momos_perms(role text,cap text,"on" boolean);
 create table momos_material_tasks(date date,product_id uuid,task_type text,status text,done_qty numeric);
 create table audit_qa(what text);
 alter table momos_idempotency_keys add primary key(key),alter column created_at set default now();
 create function auth.uid() returns uuid language sql as $$select '${A}'::uuid$$;
 create function app_role() returns text language sql as $$select current_setting('qa.role',true)$$;
 create function is_admin() returns boolean language sql as $$select app_role()='admin'$$;
 create function is_device() returns boolean language sql as $$select false$$;
 create function deny_err(text) returns jsonb language sql as $$select jsonb_build_object('ok',false,'code','denied')$$;
 create function actor_name(uuid) returns text language sql as $$select 'QA'::text$$;
 create function device_id() returns uuid language sql as $$select null::uuid$$;
 create function write_audit(text,text,text,text) returns void language sql as $$insert into audit_qa values($1)$$;
 create function push_order_event(uuid,text,text,text,text,uuid,uuid) returns void language sql as $$
 insert into momos_order_events(id,order_id,event,at,seq)values(gen_random_uuid(),$1,$4,now(),(select count(*)+1 from momos_order_events))$$;
 create function order_start_block(uuid) returns jsonb language sql as $$
 select case when current_setting('qa.block',true)='yes' then jsonb_build_object('ok',false,'code','blocked') end $$;
 create function consume_beans(uuid,uuid,text,numeric,date,text,text) returns text language sql as $$select 'QA'::text$$;
 create function fail_scrap_qa() returns trigger language plpgsql as $$
 begin
 if new.kind='폐기' and (current_setting('qa.fail',true)='all' or (current_setting('qa.fail',true)='extra' and new.note like '%봉투만 폐기%')) then
 raise exception 'QA scrap write failed'; end if;return new;end$$;
 create trigger qa_scrap before insert on momos_material_moves for each row execute function fail_scrap_qa();
 `);
 for(const f of originals){
   await exec('create function public.'+f.name+'('+f.args+') returns '+f.ret+' language '+f.lang+
    (f.prosecdef?' security definer':'')+(f.proconfig||[]).map(s=>' set '+s).join('')+' as $qa$'+f.body+'$qa$;');
   if(f.name==='log_is_live')await exec('create view momos_logs_live as select * from momos_logs l where log_is_live(l.id);');
 }
 await exec('create trigger bag_guard before update on momos_orders for each row execute function _bag_guard();grant usage on schema auth to authenticated;grant select on all tables in schema public to authenticated;');
 assert.deepEqual(await hashes(),expectedHashes);
 console.log('Verified',originals.length,'function and trigger bodies');
}
const seed=async (direct=false,n=20,role='lead')=>exec(`
 reset role;set qa.role='${role}';set qa.block='no';set qa.fail='';truncate ${tables.join(',')};
 insert into momos_products(id,name,code,cfe,spec_g,std_g,bean,ica,off,pack_type,channel,label_id)
 values('${P}','가상 200g','P',100,200,200,'QA',false,false,'라벨 부착','일반','${L}');
 insert into momos_materials(id,code,name,spec,stock,kind,active,unit) values
 ('${M}','M','가상봉투 200g','200g',${n},'봉투',true,'장'),
 ('${L}','L','가상라벨','200g',20,'라벨',true,'장'),
 ('${Wrong}','X','다른 봉투 500g','500g',50,'봉투',true,'장');
 insert into momos_bom(id,material_id,product_id,qty,set_name,material,unit,auto)
 values(gen_random_uuid(),'${M}','${P}',1,'기본','가상봉투 200g','장',1);
 insert into momos_orders(id,order_no,status,product_id,product_name,product_code,product_spec,work_date,qty_done,qty_plan,qty_ng,machine,channel,serial,progress_qty,qc,pack_type)
 values('${O}','QA-01','${direct?'대기':'생산중'}','${P}','가상 200g','P',200,current_date,0,8,0,'수동','일반','QA001',0,'{}','라벨 부착');
 `);
const legacy=(direct=false,k='first')=>val((direct?'finish_work_direct':'finish_work')+'($1,8,2,\'기타\',1.6,$2,$3)',[O,A,k]);
const stock=()=>val('(select stock::int from momos_materials where id=$1)',[M]);
const oldBag=(n,why='부적합 기타',ref='QA-01',material=M)=>val("bag_loss_ex($1,$2,$3,'가상 200g',$4,$5,false,null)",[material,n,why,ref,O]);
const submit=({order=O,good=8,ng=2,ngType='기타',input=1.6,worker=A,key='finish',material=M,extra=1,direct=false,label='기타'}={})=>
 val('finish_work_with_scrap(p_order_id=>$1::uuid,p_good=>$2::numeric,p_ng=>$3::numeric,p_ng_type=>$4::text,p_input_kg=>$5::numeric,p_worker_id=>$6::uuid,p_idempotency=>$7::text,p_material_id=>$8::uuid,p_extra=>$9::numeric,p_direct=>$10::boolean,p_ng_label=>$11::text)',
 [order,good,ng,ngType,input,worker,key,material,extra,direct,label]);
async function baseline(){
 for(const direct of [false,true]){
   await seed(direct);assert((await legacy(direct)).ok);
   const replay=await legacy(direct);assert(replay.ok&&replay.replayed);
   if(!replay.replayed)await oldBag(3);
   assert.equal(await stock(),12);console.log('BASE',direct?'direct':'running','reply lost, 12 bags remain instead of 9');
 }
}
const cases=[];
const check=(label,fn)=>cases.push([label,fn]);
function yes(result,bag=3){
 assert.equal(result?.ok,true,JSON.stringify(result));assert.equal(result.bag,bag,JSON.stringify(result));assert(result.log_id);
 assert.equal(result.qty_done,8);return result;
}
async function refusal(request,tag=''){
 const before=await snap();let out;
 try{out=await submit(request)}catch(e){if(!['P0001','23514'].includes(e.code))throw e;out={ok:false,message:e.message}}
 assert.equal(out?.ok,false,tag+' accepted '+JSON.stringify(out));assert.deepEqual(await snap(),before,tag+' changed rows');
 return out;
}
async function replay(request,bag=3){
 const before=await snap(),out=yes(await submit(request),bag);
 assert.equal(out.replayed,true);assert.deepEqual(await snap(),before);
}
async function verify({bags=9,initial=20,ng=2,labels=12,pqc=ng}={}){
 const x=await row(`select
 (select status from momos_orders where id=$1) status,
 (select qty_done::int from momos_orders where id=$1) done,
 (select qty_ng::int from momos_orders where id=$1) ng,
 (select count(*)::int from momos_logs) logs,
 (select count(*)::int from momos_order_events where event='finish') finishes,
 (select coalesce(sum(qty),0)::int from momos_pqc where cancelled_at is null) pqc,
 (select cfe::int from momos_products where id=$2) cfe,
 (select stock::int from momos_materials where id=$3) bags,
 (select stock::int from momos_materials where id=$4) labels,
 (select coalesce(sum(qty),0)::int from momos_stock_moves where material_id=$3) ledger,
 (select coalesce(sum(qty),0)::int from momos_material_moves where material_id=$3) moves,
 (select count(*)::int from momos_material_moves where after-before<>qty) invalid,
 (select count(*)::int from momos_material_moves where kind='폐기' and ref='QA-01' and note not like '봉투 로스%') ungroupped`,[O,P,M,L]);
 assert.deepEqual(x,{status:'생산완료',done:8,ng,logs:1,finishes:1,pqc,cfe:108,bags,labels,ledger:bags-initial,moves:bags-initial,invalid:0,ungroupped:0});
}
for(const direct of [false,true]){
 const tag=direct?'direct':'running';
 for(const role of ['floor','lead','admin']){
   check(tag+' '+role,async()=>{
     await seed(direct,20,role);await exec('set role authenticated');
     const x=yes(await submit({direct}));await verify();await replay({direct});
     assert.equal(await val('(select count(*)::int from momos_order_events where event=\'start\')'),direct?1:0);
     const timed=await val('(select started_at is not null and started_by is not null from momos_orders)');
     if(direct)assert(timed);assert.equal(x.qty_ng,2);
     await exec('reset role');
   });
 }
 for(const [ng,extra] of [[1,0],[0,2],[3,4],[1,1]]){
   check(tag+' NG '+ng+' extra '+extra,async()=>{
     await seed(direct);const args={ng,extra,direct};yes(await submit(args),ng+extra);
     await verify({ng,bags:20-8-ng-extra});await replay(args,ng+extra);
     for(const [reason,n] of [['부적합',ng],['봉투만 폐기',extra]]){
       const count=await val("(select coalesce(-sum(qty),0)::int from momos_material_moves where kind='폐기' and ref='QA-01' and note like $1)",['봉투 로스 · '+reason+'%']);
       assert.equal(count,n,reason);
     }
   });
 }
 for(const [prior,back,reported] of [[1,0,1],[2,0,2],[3,0,3],[3,2,1],[1,1,0],[0,0,2],[1,0,0]]){
   check(tag+' before '+prior+' returned '+back+' recorded '+reported,async()=>{
    await seed(direct);
    if(reported)assert((await val("register_ng($1,$2,'기타',$3,null)",[O,reported,A])).ok);
    if(prior)assert((await oldBag(prior)).ok);
    if(back)assert((await oldBag(-back)).ok);
    const added=Math.max(0,2-prior+back)+1;
    yes(await submit({direct}),added);await verify({bags:12-prior+back-added,pqc:Math.max(2,reported)});await replay({direct},added);
   });
 }
 check(tag+' ignore previous extra and other reference',async()=>{
   await seed(direct);await oldBag(3,'봉투만 폐기');await oldBag(2,'부적합','QA-012');
   yes(await submit({direct}));await verify({bags:4});await replay({direct});
 });
 for(const mode of ['extra','all']){
   check(tag+' rollback and retry '+mode,async()=>{
     await seed(direct);await exec("set qa.fail='"+mode+"'");
     const refused=await refusal({direct});assert(refused);
     await exec("set qa.fail=''");yes(await submit({direct}));await verify();await replay({direct});
   });
 }
 for(const same of [true,false]){
   check(tag+' two submissions same key '+same,async()=>{
    await seed(direct);
    const results=await Promise.allSettled([submit({direct}),submit({direct,key:same?'finish':'distinct'})]);
    yes(results[0].value);if(same)assert(yes(results[1].value).replayed);
    else if(results[1].status==='fulfilled')assert.equal(results[1].value.ok,false);
    else assert.equal(results[1].reason.code,'P0001');
    await verify();
   });
 }
 check(tag+' already done on another key',async()=>{
   await seed(direct);yes(await submit({direct}));await refusal({direct,key:'other'});
 });
 check(tag+' caller has no role',async()=>{await seed(direct,20,'none');await refusal({direct});});
 check(tag+' material not active',async()=>{await seed(direct);await exec("update momos_materials set active=false where id='"+M+"'");await refusal({direct});});
 check(tag+' quantity after good runs out',async()=>{
   await seed(direct,10);
   if(direct)await refusal({direct});
   else{yes(await submit({direct}));await verify({bags:-1,initial:10});}
 });
 check(tag+' last usable bag',async()=>{
   await seed(direct,11);yes(await submit({direct}));await verify({bags:0,initial:11});await replay({direct});
 });
}
check('waiting order, regular finish cannot drive negative',async()=>{await seed(true,10);await refusal({direct:false})});
check('waiting order, insufficient stock before scrap',async()=>{await seed(true,7);await refusal({direct:true})});
check('start was rejected',async()=>{await seed(true);await exec("set qa.block='yes'");await refusal({direct:true})});
check('running order direct request must not restart',async()=>{await seed(false);await refusal({direct:true})});
for(const [name,bad] of Object.entries({order:id(99),material:Wrong,good:0,ng:-1,extra:-1,key:'',direct:null})){
 check('reject '+name,async()=>{await seed();await refusal({[name]:bad})});
}
for(const [name,value] of Object.entries({order:id(99),material:Wrong,good:9,ng:1,extra:3,worker:id(77),direct:true,input:2,ngType:'기타2'})){
 check('same key changed '+name,async()=>{await seed();yes(await submit());await refusal({[name]:value});});
}
for(const direct of [false,true]){
 for(const [a,b] of [[1,0],[0,1]]){
   check('changing extra '+a+' to '+b+' on '+direct,async()=>{
     await seed(direct);yes(await submit({direct,extra:a}),2+a);
     await refusal({direct,extra:b});
   });
 }
 for(const [name,value] of Object.entries({material:Wrong,worker:id(77),input:2,ngType:'changed',label:'other',ng:1,good:4})){
   check('NG-only changed '+name+' on '+direct,async()=>{
     await seed(direct);await exec("insert into momos_bom(id,material_id,product_id,qty,set_name,material,unit,auto)values(gen_random_uuid(),'"+Wrong+"','"+P+"',0,'기본','추가 봉투','장',1)");
     yes(await submit({direct,extra:0}),2);
     await refusal({direct,extra:0,[name]:value});
   });
 }
 check('already deducted all NG before finish '+direct,async()=>{
   await seed(direct);await oldBag(2);yes(await submit({direct,extra:0}),0);await replay({direct,extra:0},0);await verify({bags:10});
 });
 check('partial NG deducted on a different material '+direct,async()=>{
   await seed(direct);await oldBag(1,'부적합','QA-01',Wrong);yes(await submit({direct}),2);await verify({bags:10});
 });
}
for(const direct of [false,true]){
 check('previous voided result '+direct,async()=>{await seed(direct);yes(await submit({direct}));await exec("update momos_orders set log_id=null,status='생산중'");await refusal({direct})});
 check('legacy main after install '+direct,async()=>{await seed(direct);assert((await legacy(direct)).ok);assert((await legacy(direct)).replayed);await verify({bags:12})});
 check('legacy completion before request '+direct,async()=>{await seed(direct);assert((await legacy(direct)).ok);await refusal({direct})});
 check('malformed qty '+direct,async()=>{for(const qty of ['NaN','Infinity','-Infinity',1.5]){await seed(direct);await refusal({direct,extra:qty})}});
 check('machine ICA '+direct,async()=>{await seed(direct);await exec("update momos_orders set machine='ICA'");await refusal({direct})});
 check('empty order no '+direct,async()=>{await seed(direct);await exec("update momos_orders set order_no=''");await refusal({direct})});
 check('pqc more than final '+direct,async()=>{await seed(direct);assert((await val("register_ng($1,5,'기타',$2,null)",[O,A])).ok);yes(await submit({direct}));await verify({pqc:5});assert.equal(await val("(select diff::int from momos_ng_adjustments)"),-3)});
 check('cancelled previous qc '+direct,async()=>{await seed(direct);assert((await val("register_ng($1,5,'기타',$2,null)",[O,A])).ok);await exec("update momos_pqc set cancelled_at=now()");yes(await submit({direct}));await verify()});
 check('order state after validation '+direct,async()=>{await seed(direct);yes(await submit({direct}));await exec("update momos_orders set status='검수완료'");await replay({direct})});
}
async function tests(){
 const failed=[];let passed=0;
 for(const [title,fn] of cases){
  try{await fn();passed++}catch(e){failed.push(title);console.log('FAIL',title,e.message.slice(0,350),e.where?.slice(0,220)||'')}
 }
 console.log('RESULT',passed,'/',cases.length,'failures',failed);
 assert.equal(failed.length,0);
}
async function main(){
 await setup();await baseline();
 if(candidate==='-'||!fs.existsSync(candidate))return;
 const before=await snap();await exec(read(candidate));assert.deepEqual(await snap(),before);assert.deepEqual(await hashes(),expectedHashes);
 await tests();
 const last=await snap();await exec("drop function public.finish_work_with_scrap(uuid,numeric,numeric,text,numeric,uuid,text,uuid,numeric,boolean,text)");
 assert.deepEqual(await snap(),last);assert.deepEqual(await hashes(),expectedHashes);
 await exec(read(candidate));assert.deepEqual(await snap(),last);assert.deepEqual(await hashes(),expectedHashes);
 console.log('PASS rollback + reinstall, business rows and baseline functions unchanged');
}
main().catch(e=>{console.error('FAIL',e.message,e.where,e.stack.slice(0,550));process.exitCode=1}).finally(()=>db.close());

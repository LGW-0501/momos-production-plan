'use strict';
// Local memory DB only. Pass the catalog fixture and optional migration as file arguments.
// No business rows are loaded. Audit, event and account plumbing are synthetic.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const read=f=>fs.readFileSync(f,'utf8');
// node test_label.cjs ../repack5/synthetic-base.json ../repack5/lot5.json base.json label_guard.sql
const base=JSON.parse(read(process.argv[2] || path.join(__dirname,'../repack5/synthetic-base.json')));
const lot=JSON.parse(read(process.argv[3] || path.join(__dirname,'../repack5/lot5.json')));
const labels=JSON.parse(read(process.argv[4] || path.join(__dirname,'base.json')));
const candidate=process.argv[5] || path.join(__dirname,'label_guard.sql');
const merge=(a,b,key)=>[...new Map([...a,...b].map(x=>[x[key],x])).values()];
base.cols=merge(base.cols,labels.cols,'table_name');
base.funcs=merge(base.funcs,labels.funcs.filter(f=>!f.name.startsWith('_lot_')),'name');
for(const f of labels.funcs.filter(f=>f.name.startsWith('_lot_')))assert.equal(lot.find(x=>x.name===f.name).body,f.body);
const db=new PGlite('memory://');
const exec=q=>db.exec(q), row=async (q,params=[],c=db)=>(await c.query(q,params)).rows[0];
const val=async (expr,params=[],c=db)=> (await row('select '+expr+' as v',params,c)).v;
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [P,M,T,L,S,Other,Actor]=[1,2,3,4,5,6,7].map(id);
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
  create function auth.uid() returns uuid language sql as $$select coalesce(nullif(current_setting('qa.actor_id',true),'')::uuid,'${Actor}'::uuid)$$;
  create function app_role() returns text language sql as $$select nullif(current_setting('qa.role',true),'')$$;
  create function is_admin() returns boolean language sql as $$select app_role()='admin'$$;
  create function is_device() returns boolean language sql as $$select false$$;
  create function actor_name(uuid) returns text language sql as $$select 'QA'::text$$;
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
const Ref='bl:mt:'+T;
async function seed(role='floor'){
 await exec(`set qa.role='${role}';set qa.actor_id='';truncate ${tables.join(',')};
 insert into momos_products(id,name,code,cfe,spec_g,ica,off,pack_type,channel,label_id)
  values ('${P}','가상 200g','P',100,200,false,false,'라벨 부착','일반','${L}');
 insert into momos_materials(id,code,name,spec,stock,kind,active,unit) values
  ('${M}','M','공용봉투 200g','200g',20,'봉투',true,'EA'),
  ('${L}','L','가상 라벨','200g',20,'라벨',true,'장'),
  ('${Other}','O','가상 박스','200g',20,'박스',true,'EA');
 insert into momos_bom(id,material_id,product_id,qty,set_name,material,unit,auto)
  values(gen_random_uuid(),'${M}','${P}',1,'기본','공용봉투 200g','EA',1);
 insert into momos_material_tasks(id,key,date,product_id,product_name,spec_g,material_id,material_name,kind,order_qty,unit,task_type,status,start_at,used_qty,ng_qty)
  values('${T}','label-test',current_date,'${P}','가상 200g',200,'${L}','가상 라벨','라벨',8,'장','label','작업중',now(),0,0)`);
}
const stock=()=>row(`select
 (select stock::int from momos_materials where id='${L}') as labels,
 (select stock::int from momos_materials where id='${M}') as bags,
 (select count(*)::int from momos_material_task_reverts) as histories,
 (select status from momos_material_tasks where id='${T}') as status`);
async function balance(labels,bags,status,histories){
 assert.deepEqual(await stock(),{labels,bags,status,histories});
 for(const [mat,qty] of [[M,bags],[L,labels],[Other,20]]){
   const result=await row(`select
    (select coalesce(sum(qty),0)::int from momos_stock_moves where material_id=$1) ledger,
    (select coalesce(sum(qty),0)::int from momos_material_moves where material_id=$1) movement,
    (select count(*)::int from momos_material_moves where material_id=$1 and (ref is distinct from $2 or after-before<>qty)) invalid`,[mat,mat===M?Ref:T]);
   assert.deepEqual(result,{ledger:qty-20,movement:qty-20,invalid:0});
 }
}
const oldFinish=(key='old-finish')=>val('finish_material_task($1,8,2,null,$2)',[T,key]);
const oldRevert=(key='old-revert')=>val('revert_material_task($1,null,$2)',[T,key]);
const oldBag=(qty=3,key='old-bag')=>val("bag_loss_ex($1,$2,'라벨 작업','가상 200g',$3,null,false,$4)",[M,qty,Ref,key]);
const endAt=()=>val('(select end_at::text from momos_material_tasks where id=$1)',[T]);
async function baseline(){
 // Simulate a lost response on the first of two separate RPCs. The old screen
 // skips its bag call if the retried label RPC returns replayed:true.
 await seed();
 assert((await oldFinish()).ok);
 const again=await oldFinish();assert.equal(again.replayed,true);
 if(again.ok&&!again.replayed)await oldBag();
 await balance(10,20,'작업완료',0);
 console.log('BASE finish replay: labels 10, bags 20 instead of 17');
 await seed();assert((await oldFinish()).ok);assert((await oldBag()).ok);
 assert((await oldRevert()).ok);
 const back=await oldRevert();assert.equal(back.replayed,true);
 if(back.ok&&!back.replayed)await oldBag(-3,'old-undo');
 await balance(20,17,'대기',1);
 console.log('BASE revert replay: labels 20, bags 17 instead of 20');
}

const finish=({task=T,done=8,ng=2,mat=M,bag=3,worker=Actor,key='qa-finish'}={})=>val(
 'public.finish_label_with_bag(p_task_id=>$1::uuid,p_done=>$2::numeric,p_ng=>$3::numeric,p_material_id=>$4::uuid,p_bag_qty=>$5::numeric,p_worker_id=>$6::uuid,p_idempotency=>$7::text)',
 [task,done,ng,mat,bag,worker,key]);
const revert=(end,{task=T,worker=Actor,key='qa-back'}={})=>val(
 'public.revert_label_with_bag(p_task_id=>$1::uuid,p_worker_id=>$2::uuid,p_idempotency=>$3::text,p_expected_end=>$4::timestamptz)',
 [task,worker,key,end]);
const yes=(r,bag=3)=>{
 assert.equal(r?.ok,true,JSON.stringify(r));assert.equal(r.bag,bag,JSON.stringify(r));return r;
};
async function expectRefusal(fn,why){
 const before=await snap();let r;
 try{r=await fn()}catch(e){if(e.code!=='P0001')throw e;r={ok:false,code:e.code}}
 assert.equal(r?.ok,false,why+': '+JSON.stringify(r));assert.deepEqual(await snap(),before,why+' writes on refusal');
}
async function replay(fn,bag=3){
 const before=await snap();
 const again=yes(await fn(),bag);assert.equal(again.replayed,true,JSON.stringify(again));
 assert.deepEqual(await snap(),before);return again;
}
const count=async (mat,n)=>assert.equal(await val('(select count(*)::int from momos_material_moves where material_id=$1)',[mat]),n);
const cases=[];
function test(title,fn){cases.push({title,fn})}
test('finish, revert, retry, preserved history',async()=>{
 const f=yes(await finish());assert.equal(f.done,8);assert.equal(f.ng,2);assert.equal(f.used,10);
 const end=await endAt();assert(end);
 await balance(10,17,'작업완료',0);await count(M,1);await count(L,2);
 await replay(()=>finish());
 const r=yes(await revert(end));assert.equal(r.returned,10);assert(r.revert_id);
 await balance(20,20,'대기',1);await count(M,2);await count(L,3);
 assert.deepEqual(await row('select task_id,done_at::text as at,returned_qty::int as qty from momos_material_task_reverts where id=$1',[r.revert_id]),{task_id:T,at:end,qty:10});
 assert.equal((await replay(()=>revert(end))).revert_id,r.revert_id);
});
test('re-finish and re-revert, no restoration of previous cycle',async()=>{
 yes(await finish());const first=await endAt();yes(await revert(first));
 await exec("update momos_material_tasks set status='작업중',start_at=now()");
 yes(await finish({done:4,ng:1,bag:2,key:'round2'}),2);const second=await endAt();
 assert.notEqual(second,first);await balance(15,18,'작업완료',1);
 await expectRefusal(()=>revert(first,{key:'outdated'}),'stale end time');
 await replay(()=>revert(first));
 yes(await revert(second,{key:'back2'}),2);await balance(20,20,'대기',2);
 await count(M,4);await count(L,6);
 assert.deepEqual((await db.query('select qty::int from momos_material_moves where material_id=$1 order by at',[M])).rows.map(r=>r.qty),[-3,3,-2,2]);
});
test('legacy finish, no recorded bags',async()=>{
 assert((await oldFinish()).ok);const end=await endAt();
 yes(await revert(end),0);await replay(()=>revert(end),0);
 await balance(20,20,'대기',1);await count(M,0);
});
test('legacy split save, restore only bags after finish',async()=>{
 assert((await oldFinish()).ok);const end=await endAt();assert((await oldBag()).ok);
 yes(await revert(end));await balance(20,20,'대기',1);await count(M,2);
});
test('legacy unreturned loss is never retroactively restored',async()=>{
 assert((await oldFinish()).ok);assert((await oldBag()).ok);assert((await oldRevert()).ok);
 await balance(20,17,'대기',1);
 yes(await finish({bag:2}),2);const end=await endAt();await balance(10,15,'작업완료',1);
 yes(await revert(end),2);await balance(20,17,'대기',2);await count(M,3);
});
test('prior loss and a later bag-free finish',async()=>{
 assert((await oldFinish()).ok);assert((await oldBag()).ok);assert((await oldRevert()).ok);
 assert((await oldFinish('next-without-bag')).ok);
 yes(await revert(await endAt()),0);await balance(20,17,'대기',2);await count(M,1);
});
for(const [field,value] of Object.entries({done:7,ng:1,bag:1,worker:S,task:S,mat:Other})){
 test('finish key reused with altered '+field,async()=>{
   yes(await finish());await expectRefusal(()=>finish({[field]:value}),'altered '+field);
 });
}
for(const field of ['end','task']){
 test('revert key reused with altered '+field,async()=>{
  yes(await finish());const end=await endAt();yes(await revert(end));
  await expectRefusal(()=>field==='end'?revert('2000-01-01T00:00:00Z'):revert(end,{[field]:S}),'altered '+field);
 });
}
for(const op of ['finish','revert'])for(const stage of ['material','ledger']){
 test(op+' rollback on '+stage+' failure and same-key recovery',async()=>{
   if(op==='revert')yes(await finish());
   const end=await endAt(),run=()=>op==='finish'?finish():revert(end);
   const table=stage==='material'?'momos_material_moves':'momos_stock_moves';
   await exec('create trigger qa_block_bag before insert on '+table+' for each row execute function qa_block_bag()');
   const before=await snap();
   try{await assert.rejects(run,/QA bag blocked/)}finally{await exec('drop trigger qa_block_bag on '+table)}
   assert.deepEqual(await snap(),before);
   yes(await run());await replay(run);if(op==='finish')await balance(10,17,'작업완료',0);else await balance(20,20,'대기',1);
 });
}
for(const op of ['finish','revert'])for(const same of [true,false]){
 test(op+' queued '+(same?'identical':'distinct')+' requests',async()=>{
   if(op==='revert')yes(await finish());
   const end=await endAt(),run=key=>op==='finish'?finish({key}):revert(end,{key});
   // Overlapping JS submissions use one PGlite backend; these are not independent connections.
   const settled=await Promise.allSettled([run('first'),run(same?'first':'second')]);
   const results=settled.map(r=>{if(r.status==='fulfilled')return r.value;if(r.reason.code!=='P0001')throw r.reason;return {ok:false}});
   assert.equal(results.filter(r=>r.ok).length,same?2:1);
   assert.equal(results.filter(r=>r.replayed).length,same?1:0);
   if(op==='finish'){await balance(10,17,'작업완료',0);await count(M,1)}
   else{await balance(20,20,'대기',1);await count(M,2)}
 });
}
for(const [title,input] of [
 ['missing key',{key:null}],['missing task',{task:S}],['non-bag',{mat:Other}],['negative bag',{bag:-1}],['fractional bag',{bag:1.2}],['negative done',{done:-1}],['fractional done',{done:1.2}],['negative ng',{ng:-1}],['fractional ng',{ng:0.2}]
])test('finish rejects '+title,()=>expectRefusal(()=>finish(input),title));
for(const [title,sql] of [
 ['deactivated bag',"update momos_materials set active=false where kind='봉투'"],
 ['wrong task type',"update momos_material_tasks set task_type='post'"],
 ['denied role',"set qa.role='unknown'"]
])test(title,async()=>{await exec(sql);await expectRefusal(()=>finish(),title)});
test('revert without completed task',()=>expectRefusal(()=>revert('2000-01-01T00:00:00Z'),'uncompleted'));
test('revert with missing end time',async()=>{yes(await finish());await expectRefusal(()=>revert(null),'no end')});
test('stale end cannot cancel a newer finish',async()=>{yes(await finish());await expectRefusal(()=>revert('2000-01-01T00:00:00Z'),'old end')});
test('display worker changes but authenticated actor is unchanged',async()=>{
 yes(await finish());const end=await endAt();const original=yes(await revert(end));
 const again=await replay(()=>revert(end,{worker:S}));
 assert.equal(again.revert_id,original.revert_id);await balance(20,20,'대기',1);
});
test('actor change on revert replay',async()=>{
 yes(await finish());const end=await endAt();yes(await revert(end));
 await exec("set qa.actor_id='"+S+"'");
 await expectRefusal(()=>revert(end),'other actor');
});
test('working task without finish time reverts once, no stock movements',async()=>{
 const r=yes(await revert(null),0);assert.equal(r.returned,0);assert.deepEqual(r.bag_ids,[]);
 await replay(()=>revert(null),0);await balance(20,20,'대기',1);await count(L,0);await count(M,0);
});
test('stale unfinished form cannot revert a finished label task',async()=>{
 assert.equal(await endAt(),null);yes(await finish());
 await expectRefusal(()=>revert(null),'stale null end');await balance(10,17,'작업완료',0);
});
test('unfinished task with inconsistent positive usage',async()=>{
 await exec('update momos_material_tasks set used_qty=1');
 await expectRefusal(()=>revert(null),'unexpected usage');await balance(20,20,'작업중',0);
});
test('previously completed round, then cancelled working round',async()=>{
 yes(await finish());yes(await revert(await endAt()));
 await exec("update momos_material_tasks set status='작업중',start_at=now()");
 yes(await revert(null,{key:'working-back'}),0);await balance(20,20,'대기',2);await count(M,2);await count(L,3);
});
test('another finish after completion returns failure without leaving a pending ticket',async()=>{
 yes(await finish());await expectRefusal(()=>finish({key:'repeat-2'}),'already done');
});
test('another revert after cancellation returns failure without leaving a pending ticket',async()=>{
 yes(await finish());const end=await endAt();yes(await revert(end));await expectRefusal(()=>revert(end,{key:'again2'}),'already waiting');
});
test('missing task on revert',()=>expectRefusal(()=>revert(null,{task:S}),'missing task'));
test('bag balance from mixed legacy entries',async()=>{
 assert((await oldFinish()).ok);const end=await endAt();
 await oldBag(5);await oldBag(-2,'partial-return');await new Promise(resolve=>setTimeout(resolve,5));
 const r=yes(await revert(end));assert.deepEqual(r.bag_ids,[M]);await replay(()=>revert(end));
 await balance(20,20,'대기',1);await count(M,3);
});
test('already restored old bag loss in a separate transaction',async()=>{
 assert((await oldFinish()).ok);const end=await endAt();
 await oldBag(3);await oldBag(-3,'complete-return');
 await new Promise(resolve=>setTimeout(resolve,5)); // PGlite clock resolution is milliseconds.
 const r=yes(await revert(end),0);assert.deepEqual(r.bag_ids,[]);await replay(()=>revert(end),0);
 await balance(20,20,'대기',1);await count(M,2);
});
test('an unrelated return in the same timestamp does not affect the receipt',async()=>{
 assert((await oldFinish()).ok);const end=await endAt();await oldBag(3);
 await exec('begin');
 try{
   await oldBag(-3,'complete-return');
   const r=yes(await revert(end),0);assert.deepEqual(r.bag_ids,[]);
   await balance(20,20,'대기',1);
   await replay(()=>revert(end),0);
 }finally{await exec('rollback')}
});
test('one task with several bag materials',async()=>{
 const extra=id(48);
 await exec("insert into momos_materials(id,code,name,spec,stock,kind,active,unit) values('"+extra+"','E','가상 봉투','200g',20,'봉투',true,'EA')");
 await oldFinish();const end=await endAt();await oldBag(3);
 assert((await val("bag_loss_ex($1,2,'라벨 작업','가상 200g',$2,null,false,'qa-extra')",[extra,Ref])).ok);
 const r=yes(await revert(end),5);assert.deepEqual(r.bag_ids.sort(),[M,extra].sort());
 assert.equal(await val('(select stock::int from momos_materials where id=$1)',[extra]),20);
 await balance(20,20,'대기',1);await replay(()=>revert(end),5);
});
test('other task details and unrelated losses remain unchanged',async()=>{
 yes(await finish());const end=await endAt();
 await val("bag_loss_ex($1,1,'기타','가상 200g',$2,null,false,'unrelated')",[M,Ref]);
 await val("bag_loss_ex($1,2,'라벨 작업','가상 200g',$2,null,false,'other-task')",[M,Ref+'2']);
 yes(await revert(end));const s=await stock();assert.equal(s.labels,20);assert.equal(s.bags,17);
 await replay(()=>revert(end));await count(M,4);
});
test('normal order with no defective labels and several bags',async()=>{
 yes(await finish({ng:0,bag:3}));await balance(12,17,'작업완료',0);
 yes(await revert(await endAt()));await balance(20,20,'대기',1);
});
test('acknowledged shortage continues to use original negative-stock behavior',async()=>{
 const r=yes(await finish({done:20,ng:2,bag:21}),21);assert.equal(r.short,2);await balance(-2,-1,'작업완료',0);
 yes(await revert(await endAt()),21);await balance(20,20,'대기',1);
});
test('revert denied role',async()=>{
 yes(await finish());const end=await endAt();await exec("set qa.role='unknown'");
 await expectRefusal(()=>revert(end),'revert not authorized');
});
test('revert previous reply in another time zone',async()=>{
 yes(await finish());const end=await endAt();
 const tz=await val("to_char($1::timestamptz at time zone 'Asia/Seoul','YYYY-MM-DD\"T\"HH24:MI:SS.US')||'+09:00'",[end]);
 yes(await revert(tz));await replay(()=>revert(end));await balance(20,20,'대기',1);
});
async function tests(){
 await exec("create function qa_block_bag() returns trigger language plpgsql as $$begin if new.material_id='"+M+"' then raise exception 'QA bag blocked';end if;return new;end$$");
 const failed=[];
 for(const c of cases){
   await seed();
   try{await c.fn()}catch(e){console.error('FAIL',c.title,e.message.slice(0,320),e.where||'',e.stack.split('\n').filter(x=>x.includes('test_label.cjs')).slice(0,2).join(' '));failed.push(c.title)}
 }
 console.log('Label SQL result',cases.length-failed.length,'/',cases.length,'; failures',failed);
 assert.equal(failed.length,0);
}
async function main(){
 await install();await baseline();
 if(candidate==='-')return;
 const before=await snap();await exec(read(candidate));assert.deepEqual(await snap(),before);
 assert.deepEqual(await version(),Object.fromEntries(base.funcs.map(t=>[t.name,t.md])));
 await tests();
 const state=await snap(),bodies=await version();
 await exec('drop function public.finish_label_with_bag(uuid,numeric,numeric,uuid,numeric,uuid,text);drop function public.revert_label_with_bag(uuid,uuid,text,timestamptz);');
 assert.deepEqual(await snap(),state);assert.deepEqual(await version(),bodies);
 await exec(read(candidate));assert.deepEqual(await snap(),state);assert.deepEqual(await version(),bodies);
 console.log('Isolated rollback and reinstall passed');
}
main().catch(e=>{console.error('FAIL',e.message,e.where,e.stack);process.exitCode=1}).finally(()=>db.close());

'use strict';
// Offline bridge: app functions extracted verbatim, Supabase RPC transport replaced
// by PostgreSQL named-argument calls to the candidate in a disposable memory DB.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),vm=require('node:vm');
// Usage: NODE_PATH=<node_modules with @electric-sql/pglite> node test_bridge.cjs
//          [synthetic-base.json] [atomic.sql] [lot5.json] [index.html]
// Files default to the parent directory of this script. Use trusted local
// schema/function catalogs only. No connection URL, credentials or real rows.
const {PGlite}=require('@electric-sql/pglite');
const read=f=>fs.readFileSync(f,'utf8');
const base=JSON.parse(read(process.argv[2] || path.join(__dirname,'../synthetic-base.json')));
const lot=JSON.parse(read(process.argv[4] || path.join(__dirname,'../lot5.json')));
const candidate=process.argv[3] || path.join(__dirname,'../atomic.sql');
const db=new PGlite('memory://');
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
async function assertBag(n,ref,kind='폐기',count=1){
 const s=await state();assert.equal(s.stock,20-n);assert.equal(s.moves,count);assert.equal(s.ledger,count);
 const m=await row(`select sum(-qty)::int n,count(*) filter(where ref=$1 and material_id='${M}' and kind=$2)::int good from momos_material_moves`,[ref,kind]);
 assert.deepEqual(m,{n,good:count});
 assert.equal(await val(`(select sum(qty)::int from momos_stock_moves where material_id='${M}')`),-n);
}
const html=read(process.argv[5] || path.join(__dirname,'../index.html'));
function extract(re){
  const found=html.match(re);
  assert(found,'No definition '+re);return found[0];
}
const browserSource=[
 ...['isNetErr','RETRY_SAFE','PQC_RPC','bagOfProd','bagOfOrder','matActive'].map(n=>extract(new RegExp('^const '+n+' =.*$','m'))),
 extract(/^const MES_ERR = [^\n]*\n[^\n]*/m),
 extract(/^const packWaiting = [\s\S]*?(?=^async function resubmitPack\()/m),
 ...['rpc','resubmitPack','pqcRepackDo','doRework','rwInputTotals','makeSerial'].map(n=>extract(new RegExp('^(?:async )?function '+n+'\\([^\\n]*?\\{[\\s\\S]*?^}','m'))),
 'this.waiting = packWaiting;'
].join('\n');
const ui=new vm.Script(browserSource,{filename:'index.html (selected functions)'});
const types={p_action:'text',p_material_id:'uuid',p_product_id:'uuid',p_qty:'numeric',p_idempotency:'text',p_details:'jsonb',p_order_id:'uuid'};
let key=900;
async function harness(spec,mode){
 const {action,qty,status,kind,ref}=spec;
 await seed(status,action==='resubmit'?'floor':'lead');
 const order=await row('select *,qty_done::int as qty_done from momos_orders where id=$1',[O]);
 const mat=await row('select * from momos_materials where id=$1',[M]);
 const products=(await db.query('select * from momos_products')).rows;
 const now='2026-12-28';
 const calls=[],prompts=[],toasts=[],pulls=[],unexpected=[],errors=[];
 const fields=Object.fromEntries(Object.entries({rwDate:now,rwOut:P,rwQty:String(qty),rwLot:'QA-L',rwNote:'QA'}).map(([n,value])=>[n,{value}]));
 const sb={async rpc(fn,p) {
   const event={fn,p:JSON.parse(JSON.stringify(p))};calls.push(event);
   const attempt=calls.length;
   try{
     assert.equal(fn,'record_repack_with_bag');
     assert.deepEqual(Object.keys(p).sort(),Object.keys(types).sort());
     assert.equal(p.p_action,action);
     assert.equal(p.p_qty,qty);
     assert.equal(p.p_product_id,P);
     assert.equal(p.p_material_id,M);
     assert.equal(p.p_order_id,action==='rework'?null:O);
     assert(p.p_idempotency);
   } catch(e) {unexpected.push(e);throw e;}
   if(mode==='lostBefore'&&attempt===1) return {error:{message:'Failed to fetch'}};
   const entries=Object.entries(types);
   const sql='public.record_repack_with_bag('+entries.map(([k,t],i)=>k+' => $'+(i+1)+'::'+t).join(',')+')';
   const params=entries.map(([k,t])=>t==='jsonb'?JSON.stringify(p[k]):p[k]);
   try{event.data=await val(sql,params);}
   catch(e){event.error=e.message;return {error:{message:e.message}}}
   if(mode==='lostAfter'&&attempt===1)throw Error('Failed to fetch');
   if(mode==='lostAll'&&attempt<=3)return {error:{message:'NetworkError'}};
   if(mode==='badReceipt'&&attempt===1)return {data:{...event.data,bag_ref:null}};
   return {data:event.data};
 }};
 const ctx=vm.createContext({
   sb,DB:{logs:[],orders:[]},CURRENT_USER:'QA',BULK_FAST:false,UNLOADING:false,
   $:n=>fields[n],rwIn:[{product_id:S,qty:4,log_id:null}],rwKind:()=>kind,numOf:Number,
   prodById:item=>products.find(p=>p.id===item),uid:()=>id(++key),requireUser:async()=>true,ask:async text=>{prompts.push(text);return true},
   ordById:i=>i===order.id?order:null,ordIca:()=>false,ordLotMat:()=>mat,bagMatOf:()=>mat,
   fmt:String,teamOrderWarning:()=>null,renderAll:()=>{},logAudit:()=>{},errQuiet:e=>errors.push(e),
   setTimeout:f=>f(),toast:t=>toasts.push(t),pullOrder:i=>pulls.push(['orders','id',i]),
   pullWhere:async(...args)=>{pulls.push(args);if(mode==='pullFailure')throw Error('QA pull rejected')},
   pullPqcDay:()=>{},noteSaveFail:()=>{}
 });
 ui.runInContext(ctx);
 async function submit(){
   switch(action){
     case 'quality':return ctx.pqcRepackDo(order,qty,'QA');
     case 'resubmit':return ctx.resubmitPack(order,{order_id:O,qty,note:'재포장 (현장)',rest_action:qty===10?null:'scrap',merged_batch:null,idem:'rsq-'+id(++key)},true,order.qty_done);
     case 'rework':await ctx.doRework();return {ok:fields.rwQty.value==='0',message:toasts.at(-1)};
   }
 }
 async function verified(r){
   assert.equal(unexpected.length,0,unexpected[0]?.stack);
   const answer=calls.at(-1).data;
   assert.equal(r.ok,true,JSON.stringify({r,calls,toasts,errors}));
   assert.equal(answer?.ok,true);assert.equal(+answer.bag,qty);assert.equal(answer.bag_ref,ref);
   await assertBag(qty,ref,kind==='소분'?'생산사용':'폐기');
   assert.equal(ctx.waiting.size,0);
   const s=await state();
   if(action==='rework'){
     assert.equal(s.rw,1);assert.equal(s.input,96);assert.equal(s.cfe,100+qty);
     assert.match(r.message,new RegExp(qty+'장 '+(kind==='소분'?'사용':'봉투 로스')));
     assert.equal(ctx.rwIn.length,0);
   }else{
     assert.equal(+r.bag,qty);assert.equal(s.resolved,1);
     if(action==='resubmit'){assert.equal(s.status,'생산완료');assert.equal(s.left_qty,qty)}
     else {
       const target=await row('select id,qty_done::int as qty_done from momos_orders where order_no=$1',[ref]);
       assert.equal(target.id,r.target);assert.equal(s.left_qty,ref==='QA01-R'?10-qty:10);
       assert.equal(target.qty_done,ref==='QA01-R'?qty:10);
     }
   }
   for(const want of [['materials','id',M],['material_moves','ref',ref]])
     assert(pulls.some(args=>JSON.stringify(want)===JSON.stringify(args)),JSON.stringify(pulls));
   if(mode==='pullFailure')assert(errors.length>0);else assert.equal(errors.length,0,errors[0]?.stack);
 }
 return {submit,verified,prompts,calls,toasts,ctx,fields,unexpected,mat};
}
const specs=[
 {action:'quality',status:'검수완료',qty:4,ref:'QA01-R'},
 {action:'quality',status:'생산완료',qty:4,ref:'QA01'},
 {action:'resubmit',status:'생산중',qty:10,ref:'QA01'},
 {action:'resubmit',status:'생산중',qty:4,ref:'QA01'},
 {action:'rework',status:'생산완료',kind:'재포장',qty:4,ref:'bl:rw:20261228-001'},
 {action:'rework',status:'생산완료',kind:'소분',qty:4,ref:'bl:rw:20261228-001'}
];
const modes=['normal','lostBefore','lostAfter','lostAll','badReceipt','rollback','pullFailure','doubleClick','inactive'];
async function check(spec,mode){
 const {submit,verified,calls,ctx,mat,fields}=await harness(spec,mode);
 const before=await snap();
 if(mode==='rollback')await exec('create trigger fail_bag before insert on momos_material_moves for each row execute function qa_fail_bridge()');
 if(mode==='inactive')mat.active=false;
 let r;
 if(mode==='doubleClick'){
   const results=await Promise.all([submit(),submit()]);
   // doRework returns void; the success toast and final form state disambiguate it.
   if(spec.action!=='rework')assert.equal(results[1].code,'pack_busy');
   r=results[0];
 }else r=await submit();
 if(mode==='inactive'||mode==='rollback'){
   assert.equal(r.ok,false,JSON.stringify(r));
   assert.match(r.message,mode==='rollback'?/QA injected bag failure/:/봉투/);
   assert.equal(calls.length,mode==='inactive'?0:1);
   assert.deepEqual(await snap(),before);
   assert.equal(ctx.waiting.size,0);
   if(mode==='rollback')await exec('drop trigger fail_bag on momos_material_moves');else mat.active=true;
   r=await submit();
 }
 if(mode==='lostAll'||mode==='badReceipt'){
   assert.equal(r.ok,false);
   assert.match(r.message,/확인/);
   if(spec.action==='rework')assert.equal(fields.rwQty.value,String(spec.qty));
   else assert.equal(r.code,'pack_unknown');
   assert.equal(ctx.waiting.size,1);
   assert.equal(calls.length,mode==='lostAll'?3:1);
   const committed=await snap();
   assert.equal(calls[0].data.ok,true);
   r=await submit();
   assert.deepEqual(await snap(),committed);
 }
 await verified(r);
 const attempts={lostBefore:2,lostAfter:2,lostAll:4,badReceipt:2,rollback:2};
 assert.equal(calls.length,attempts[mode]||1);
 if(mode!=='rollback')for(const event of calls)assert.deepEqual(event.p,calls[0].p);
 if(['lostAfter','lostAll','badReceipt'].includes(mode)){
    assert.equal(calls.at(-1).data.replayed,true);assert(!calls[0].data.replayed);
 }else assert(!calls.at(-1).data.replayed);
}
// After a missed response, realtime may deliver the new log before a user
// retries. makeSerial() would then advance to a different, uncommitted serial.
async function realtimeRetry(spec){
 const {submit,calls,ctx,verified,prompts}=await harness(spec,'lostAll');
 const first=await submit();
 assert.equal(first.ok,false);assert.equal(calls.length,3);
 assert.equal(calls[0].data.ok,true);
 ctx.DB.logs=(await db.query('select serial,work_date::text from momos_logs')).rows;
 const serial=calls[0].p.p_details.serial;
 assert.notEqual(ctx.makeSerial('2026-12-28'),serial);
 const committed=await snap();
 const confirmation=await submit();
 assert.equal(calls.length,4);
 assert.deepEqual(calls[3].p,calls[0].p,'Realtime log must not create another request');
 assert.equal(calls[3].data.replayed,true);
 assert.deepEqual(await snap(),committed);
 assert(confirmation.message.includes(serial),confirmation.message);
 assert(prompts.at(-1).includes(serial),prompts.at(-1));
 assert(!prompts.at(-1).includes(ctx.makeSerial('2026-12-28')),prompts.at(-1));
 await verified(confirmation);
 console.log('PASS',spec.kind,'realtime log received after ambiguous commit');
}
// A split can update the source quantity while its response is still missing.
// Repeating the same amount must verify the original ticket and exact details.
async function orderRefreshRetry(spec){
 const {submit,calls,ctx,verified}=await harness(spec,'lostAll');
 const first=await submit();
 assert.equal(first.code,'pack_unknown');
 assert.equal(calls[0].data.ok,true);
 const committed=await snap();
 const refreshed=await row('select *,qty_done::int as qty_done from momos_orders where id=$1',[O]);
 assert.notEqual(refreshed.qty_done,calls[0].p.p_details.expected_qty);
 Object.assign(ctx.ordById(O),refreshed);
 const confirmation=await submit();
 assert.equal(calls.length,4);
 assert.deepEqual(calls[3].p,calls[0].p,'Order refresh must not create another request');
 assert.equal(calls[3].data.replayed,true);
 assert.deepEqual(await snap(),committed);
 await verified(confirmation);
 console.log('PASS',spec.action,'source order updated after ambiguous commit');
}
// Once a result is known, an intentional identical NEW operation must work.
async function intentionalRepeat(spec){
 const {submit,calls,ctx,verified,fields}=await harness(spec,'normal');
 await verified(await submit());
 if(spec.action==='rework'){
    ctx.DB.logs=(await db.query('select serial,work_date::text from momos_logs')).rows;
    ctx.rwIn=[{product_id:S,qty:4,log_id:null}];
    fields.rwQty.value='4';fields.rwLot.value='QA-L';fields.rwNote.value='QA';
 }
 const again=await submit();
 assert.equal(again.ok,true,JSON.stringify(again));assert.equal(calls.length,2);
 assert.notEqual(calls[0].p.p_idempotency,calls[1].p.p_idempotency);
 const s=await state();
 assert.equal(s.stock,12);assert.equal(s.moves,2);assert.equal(s.ledger,2);
 if(spec.action==='rework'){
   assert.equal(s.rw,2);assert.equal(s.cfe,108);assert.equal(s.input,92);
   assert.notEqual(calls[0].data.bag_ref,calls[1].data.bag_ref);
 }else assert.equal(s.resolved,2);
 console.log('PASS',spec.kind||spec.action,'intentional new operation after confirmed result');
}
async function main(){
 await install();await exec(read(candidate));
 await exec("create function qa_fail_bridge() returns trigger language plpgsql as $$begin raise exception 'QA injected bag failure';end$$");
 let passed=0;
 for(const spec of specs){
   for(const mode of modes){
     try{await check(spec,mode);passed++}catch(e){console.error('FAIL',spec,mode);throw e}
   }
   console.log('PASS',spec.action,spec.status,spec.kind||'',spec.qty,modes.join(' '));
 }
 for(const spec of specs.filter(s=>s.action==='rework')){await realtimeRetry(spec);passed++}
 for(const spec of specs.filter(s=>s.kind||s.action==='quality'&&s.status==='생산완료')){await intentionalRepeat(spec);passed++}
 for(const spec of specs.filter(s=>s.ref==='QA01-R'||s.action==='resubmit'&&s.qty<10)){await orderRefreshRetry(spec);passed++}
 console.log('PASS',passed,'offline UI + SQL integration cases');
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>db.close());

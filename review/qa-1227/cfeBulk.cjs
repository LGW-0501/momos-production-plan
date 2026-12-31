'use strict';
// In-memory real CFE count UI and Supabase query builder double. No network.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
async function test(path,mode='ok',expectFix=true){
 const h=fs.readFileSync(path,'utf8');
 const part=(a,b)=>{const i=h.indexOf(a),j=h.indexOf(b,i+1);assert(i>=0&&j>i,a);return h.slice(i,j)};
 const src=[part("async function loadYard()", "const yardInQty ="),part('function yardLotsAt(','async function yardMark('),
   part('const cntKeyOf =','function cntTemplateSheets('),part('function cntRows()', 'function setCntOne('),part('/* 출고장 재고의 묶음을 제조일자별','const cntDayOf ='),
   part('async function cntApplyRow(', 'async function cntApplyAll('),part('async function cntApplyAll(', '\n}')+'}',
   part('const cntNoteOf =',';')+';'].join('\n');
 const day='2026-12-31',products=Array.from({length:31},(_,i)=>({id:'p'+i,name:'Product'+i})),copy=x=>JSON.parse(JSON.stringify(x));
 const lots=products.map(p=>({id:'L'+p.id,product_id:p.id,left_qty:7,qty:7,serial:'serial',in_date:day,mfg_date:day,is_buf:false}));
 if(mode==='ok')for(let i=0;i<5000;i++)lots.push({id:'x'+i,product_id:'other',qty:10,left_qty:8});
 const outs=mode==='ok'?Array.from({length:4500},(_,i)=>({id:'y'+i,product_id:'other'})):[];
 const draft={cfe:{},mfg:{},done:{cfe:{}},cfeExpected:{}},calls=[],done=[],notes=[],messages=[],status=[];
 let fetched=0,fullReads=0,reasonCount=0;
 const bar={set textContent(v){if(v)status.push(v);}};
 const c={YARD_LOTS:copy(lots),YARD_OUTS:copy(outs),YARD_OK:true,today:()=>day,ymdLocal:()=>day,cntPast:()=>false,cntPastOk:async()=>true,
   cntDayOf:()=>day,CURRENT_USER:'QA',LOGIN_USER:{},cntType:'cfe',DB:{products},cntDraft:()=>draft,tb:x=>x,fmt:String,
   cntDone:(t,k)=>{done.push(k);delete draft.cfe[k]},toast:s=>notes.push(s),ask:async s=>{messages.push(s);return mode!=='cancel'},
   requireUser:async o=>{assert.equal(o.station,'ship');return mode!=='blocked'},
   cntReasonDialog:async(k,rows)=>{reasonCount++;assert.equal(rows.length,31);return mode==='cancelreason'?null:Object.fromEntries(products.map(p=>[p.id,{reason:'QA'}]))},
   $:k=>k==='cntBatchProgress'?bar:null,logAudit:()=>{},renderAll:()=>{},errQuiet:e=>{throw e},sb:{from(t){let ids;
     return {select(){return this},or(){return this},gte(){return this},order(){return this},
       in(k,values){assert.equal(k,'product_id');ids=values;return this},
       async range(i,j){if(!ids&&i===0&&t==='cfe_lots')fullReads++;
         if(mode==='readFail'&&t==='cfe_outs')return {error:'read failed'};
         const data=(t==='cfe_lots'?lots:outs).filter(x=>!ids||ids.includes(x.product_id)).slice(i,j+1);
         fetched+=data.length;return {data:copy(data)}}};}},
   rpc:async(n,a,local,opt)=>{
     assert.equal(n,'cfe_yard_count_group');assert(opt.noRetry);assert.equal(a.p_expected.length,1);
     assert(!calls.includes(a.p_product_id));calls.push(a.p_product_id);
     const row=lots.find(x=>x.product_id===a.p_product_id);
     assert.equal(row.serial,a.p_expected[0].serial);assert.equal(row.left_qty,7);assert.equal(a.p_steps[0].counted,6);
     row.left_qty=6;
     if(calls.length===1){
       if(mode==='changed')lots[1].serial='changed';
       if(mode==='editing')draft.cfe.p0=2;
       if(mode==='worker')c.CURRENT_USER='other';
       if(mode==='uncertain')return {ok:false,code:'network'};
       if(mode==='overlap')await c.cntApplyAll();
     }
     return {ok:true,before:7,after:6,steps:1};
   }};
 vm.runInNewContext(src,c);
 for(const p of products){draft.cfe[p.id]=6;draft.cfeExpected[p.id]=c.cntLotReview(p.id,day)}
 if(mode==='additional')return {c,lots,outs,draft,done,notes,messages,calls};
 if(mode==='stale')c.YARD_LOTS[4].serial='edited';
 await c.cntApplyAll();
 if(['cancel','cancelreason','blocked','stale'].includes(mode)){
  assert.equal(calls.length,0);if(mode==='stale')assert(messages.join('').includes('Product4'));return;
 }
 if(mode==='worker'||mode==='readFail'||mode==='uncertain'){
  assert.equal(calls.length,1);assert.equal(done.length,mode==='readFail'?1:0);assert.equal(draft.cfe.p1,6);return;
 }
 assert.equal(reasonCount,1);assert.equal(calls.length,mode==='changed'?30:31);
 if(mode==='changed'){assert(!calls.includes('p1'));assert.equal(draft.cfe.p1,6)}
 if(mode==='editing'){assert(!done.includes('p0'));assert.equal(draft.cfe.p0,2)}
 if(mode==='ok'){
   assert.equal(done.length,31);assert.equal(c.YARD_LOTS.length,lots.length);assert.equal(c.YARD_OUTS.length,outs.length);
   if(expectFix){assert.equal(fullReads,1);assert.equal(status.length,31);assert(messages[0].includes('Product30'));assert(fetched<12000);}
   console.log({calls:calls.length,fullReads,fetched,progress:status.length});
 }
}
async function extra(path){
 const fixture=()=>test(path,'additional');
 const limit=(x,n)=>{x.draft.cfe=Object.fromEntries(Array.from({length:n},(_,i)=>['p'+i,6]));};
 const x=await fixture();
 const h=fs.readFileSync(path,'utf8');
 assert(h.includes('$("cntApplyBtn").textContent = !isMat ? cfeLabel'));
 x.c.$=k=>k==='cntFind'?{value:'Product1'}:null;
 x.c.cntReasonDialog=async(k,r)=>{assert.equal(r.length,11);return {}};
 await x.c.cntApplyAll();assert.equal(x.done.length,11);assert(!x.calls.includes('p2'));assert.equal(x.draft.cfe.p2,6);
 assert(x.messages[0].includes('Product19'));assert(!x.messages[0].includes('Product2 '));
 const y=await fixture();
 let query='Product1';
 y.c.$=k=>k==='cntFind'?{value:query}:null;
 y.c.cntReasonDialog=async()=>{query='Product2';return {}};
 await y.c.cntApplyAll();assert.equal(y.calls.length,0);
 const z=await fixture();limit(z,2);
 for(const k of ['p0','p1']){z.draft.cfe[k]=7;z.draft.mfg[k]={'2026-12-30#shift':7}}
 let receipts=0;
 z.c.cntReasonDialog=async()=>assert.fail('equal totals should have no reason dialog');
 z.c.rpc=async(n,a,b,opt)=>{
  assert.equal(n,'cfe_yard_count_group');assert.equal(opt.noRetry,true);assert.equal(a.p_expected[0].left_qty,7);
  assert.deepEqual(Array.from(a.p_steps,t=>t.counted),[0,7]);assert.equal(a.p_steps[1].serial,'shift');
  const l=z.lots.find(l=>l.product_id===a.p_product_id);l.serial='shift';l.mfg_date='2026-12-30';receipts++;
  return {ok:true,before:7,after:7,steps:2};
 };
 await z.c.cntApplyAll();assert.equal(receipts,2);assert.equal(z.done.length,2);
 assert(z.messages[0].includes('12-30(shift)'));assert(z.c.YARD_LOTS.slice(0,2).every(l=>l.serial==='shift'));
 const u=await fixture();limit(u,1);u.c.cntReasonDialog=async()=>({});
 let attempts=0;
 u.c.rpc=async(n,a,b,opt)=>{assert(opt.noRetry);if(++attempts===1)return {ok:false,code:'busy',message:'retry after review'};
   u.lots[0].left_qty=6;return {ok:true,before:7,after:6,steps:1}};
 await u.c.cntApplyAll();assert.equal(attempts,1);assert.equal(u.done.length,0);assert.equal(u.draft.cfe.p0,6);
 await u.c.cntApplyAll();assert.equal(attempts,2);assert.equal(u.done.length,1);await u.c.cntApplyAll();assert.equal(attempts,2);
 const v=await fixture();limit(v,2);v.c.cntReasonDialog=async()=>({});let lost=0;
 v.c.errQuiet=e=>assert.equal(e.message,'response lost');v.c.rpc=async(n,a,b,opt)=>{assert(opt.noRetry);lost++;v.lots[0].left_qty=6;throw Error('response lost')};
 await v.c.cntApplyAll();assert.equal(lost,1);assert.equal(v.done.length,0);
 await v.c.cntApplyAll();assert.equal(lost,1);assert.equal(v.draft.cfe.p1,6);
 // Two independent UI contexts submit the same expectation. Simulate guarded server compare and commit.
 const [a,b]=await Promise.all([fixture(),fixture()]);let write=0,waiting=[];
 for(const view of [a,b]){
   limit(view,1);view.c.cntReasonDialog=async()=>({});
   view.c.rpc=async(n,args,t,opt)=>{
    assert.equal(opt.noRetry,true);
    await new Promise(resolve=>{waiting.push(resolve);if(waiting.length===2)waiting.forEach(f=>f())});
    if(a.lots[0].left_qty!==args.p_expected[0].left_qty)return {ok:false,code:'count_stale',message:'stale'};
    a.lots[0].left_qty=b.lots[0].left_qty=6;write++;return {ok:true,before:7,after:6,steps:1};
   };
 }
 await Promise.all([a.c.cntApplyAll(),b.c.cntApplyAll()]);assert.equal(write,1);assert.equal(a.done.length+b.done.length,1);
 await Promise.all([a.c.cntApplyAll(),b.c.cntApplyAll()]);assert.equal(waiting.length,2);
 // Full and scoped reads race on a single client. A later result must win, even on failure.
 for(const fullFirst of [true,false])for(const newestFails of [true,false])for(const oldEarly of [true,false]){
   const {c}=await fixture(),pending=[],scoped=[];
   c.sb.from=()=>({select(){return this},in(){scoped.push(1);return this},or(){return this},gte(){return this},order(){return this},
      range(){return new Promise(r=>pending.push(r))}});
   const issue=s=>s?c.readYardForCount(['p0']):c.loadYard();
   let finished=false;const old=issue(!fullFirst).then(()=>finished=true),fresh=issue(fullFirst);
   assert.equal(scoped.length,fullFirst?0:2);
   const reply=(i,qty,error=false)=>{pending[i](error?{error:true}:{data:[{id:'L',product_id:'p0',left_qty:qty}]});pending[i+1]({data:[]})};
   if(oldEarly){reply(0,8);await new Promise(r=>setImmediate(r));assert.equal(finished,false);reply(2,3,newestFails)}
   else{reply(2,3,newestFails);await fresh;reply(0,8)}
   await Promise.all([old,fresh]);assert.equal(c.YARD_OK,newestFails?'missing':true);
   assert.equal(c.YARD_LOTS[0].left_qty,newestFails?7:3);
 }
 console.log('PASS search, filter switch, same total MFG/serial, manual retry, lost receipt, two simulated clients and 8 overlapping reads');
}

(async()=>{
 const f=process.argv[2]||'index.html';
 if(process.argv[3])await test(process.argv[3],'ok',false);
 for(const mode of ['ok','cancel','cancelreason','blocked','stale','changed','worker','editing','readFail','uncertain','overlap'])await test(f,mode);
 await extra(f);
 console.log('PASS 31-product CFE count, checks, retries avoided and stale lot blocked');
})().catch(e=>{console.error(e);process.exitCode=1});

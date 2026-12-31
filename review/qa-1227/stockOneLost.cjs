'use strict';
// Single material and meter counts. Simulate a response lost after commit,
// a receipt restoring the earlier total, and a manual retry on the same device.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const dir=__dirname;
const source=fs.readFileSync(path.join(dir,'stockLedgerM.cjs'),'utf8').split('const adjustments=')[0];
async function run(id,mode){
 const {c,day,calls}=new Function('require','process','__dirname',source+'\nreturn {c,day,calls}')(require,process,dir);
 const meter=id==='new', stock=c.DB.materials.find(x=>x.id===id);
 stock.stock=100;
 let n=0,book=100,attempts=0;
 const logged=new Map(),counted=meter?99.6:95;
 Object.assign(c,{sb:{},uid:()=>String(++n),LOGIN_USER:{id:'qa'},cntReasonDialog:async()=>({}),
   pullMatAfter:async()=>{stock.stock=book;return true;},ask:async()=>true,
   rpc:async(name,p)=>{
    attempts++;
    assert.equal(name,meter?'count_ica_roll_m':'count_material_stock_checked');
    if(logged.has(p.p_idempotency))return {...logged.get(p.p_idempotency),replayed:true};
    if(p.p_expected!==book)return {ok:false,code:'stale'};
    const prior=book;book=p.p_counted;
    const result={ok:true,before:prior,after:book};
    logged.set(p.p_idempotency,result);
    if(attempts===1){
      if(mode==='network')return {ok:false,code:'network'};
      if(mode==='empty')return null;
      if(mode==='wrong')return {...result,after:null};
      if(mode==='lost')throw Error('offline after commit');
    }
    return result;
   }});
 const writeInput=()=>meter?c.setCntMeter({dataset:{day,meter:id},value:String(counted)}):c.cntPut('mat',id,counted);
 writeInput();
 let uncaught=false;
 try{await c.cntApplyOne(id)}catch(e){if(e.message!=='offline after commit')throw e;uncaught=true;}
 assert.equal(book,counted);
 book=stock.stock=100; // A subsequent receipt restores the initial total.
 const status=c.cntBatchItems()[id]?.state;
 await c.cntApplyOne(id);await c.cntApplyAll();await c.cntApplyAll(true);
 if(attempts!==1||book!==100)console.log(id,mode,{attempts,adjustments:logged.size,book,status,uncaught});
 assert.deepEqual([attempts,logged.size,book,status,uncaught,calls.length],[1,1,100,'hold',false,0]);
 // Explicit review clears hold but cannot reactivate the earlier count without a fresh input.
 await c.cntBatchReview(id);await c.cntApplyOne(id);assert.equal(attempts,1);
 writeInput();await c.cntApplyOne(id);assert.equal(book,counted);assert.equal(attempts,2);
 assert.equal(c.cntBatchItems()[id],undefined);
}
async function overlap(id,phase,reason){
 const {c,day,calls}=new Function('require','process','__dirname',source+'\nreturn {c,day,calls}')(require,process,dir);
 const meter=id==='new', stock=c.DB.materials.find(x=>x.id===id);
 stock.stock=100;
 let n=0,date=day,sent=0;
 const input=(v=95)=>meter?c.setCntMeter({dataset:{day,meter:id},value:String(v)}):c.cntPut('mat',id,v);
 const change=()=>{
   switch(reason){
     case 'worker':c.CURRENT_USER='next';break;
     case 'login':c.LOGIN_USER={id:'new'};break;
     case 'client':c.sb={};break;
     case 'logout':c.sb=null;break;
     case 'day':date='2025-07-08';break;
     case 'edit':input(90);break;
     case 'otherTab':{const all=c.cntAll();all[day].matBatch||={};all[day].matBatch[id]={state:'hold',act:96,at:'other'};assert(c.cntSaveAll(all));break;}
     case 'storage':c.cntSaveAll=()=>false;break;
   }
 };
 Object.assign(c,{sb:{},uid:()=>String(++n),LOGIN_USER:{id:'initial'},cntDayOf:()=>date,
   cntReasonDialog:async()=>{if(phase==='before')change();return phase==='before' && reason==='cancel'?null:{};},
   pullMatAfter:async()=>{if(phase==='reviewRead')change();return reason!=='readError';},
   ask:async()=>{if(phase==='reviewDialog')change();return reason!=='cancel';},
   rpc:async(name,p)=>{
    sent++;
    if(phase==='sending')change();
    if(phase==='cross'){
      await Promise.all([c.cntApplyOne(id),c.cntApplyAll(),c.cntApplyAll(true),c.cntBatchReview(id)]);
      assert.equal(c.cntBatchItems()[id].state,'hold');
    }
    if(phase==='reviewDialog'||phase==='reviewRead')return {ok:false,code:'network'};
    return {ok:true,before:p.p_expected,after:p.p_counted};
   }});
 input();
 await c.cntApplyOne(id);
 if(phase==='before'){
   assert.equal(sent,0,reason);assert.equal(c.cntDraft(day)[meter?'meters':'mat'][id],reason==='edit'?90:95);
 }else if(phase==='cross'){
   assert.equal(sent,1);assert.equal(c.cntBatchItems(day)[id],undefined);assert.equal(c.cntDraft(day).done.mat[id].act,95);
 }else{
   if(phase==='reviewDialog'||phase==='reviewRead')await c.cntBatchReview(id);
   assert.equal(sent,1,reason);
   assert.equal(c.cntBatchItems(day)[id]?.state,'hold',phase+' '+reason);
   assert.equal(c.cntDraft(day)[meter?'meters':'mat'][id],reason==='edit'?90:95);
   assert.equal(c.cntDraft(day).done.mat[id],undefined);
   if(reason==='otherTab')assert.equal(c.cntBatchItems(day)[id]?.at,'other');
 }
 assert.equal(calls.length,0);
}
(async()=>{
 let failures=0;
 for(const id of ['m0','new'])for(const mode of ['network','empty','wrong','lost']){
   try{await run(id,mode)}catch(e){if(e.code!=='ERR_ASSERTION')throw e;failures++;console.error(e.message.slice(0,230));}
 }
 const changes=['worker','login','day','client','logout','edit'];
 let checks=0;
 for(const id of ['m0','new'])for(const [phase,issues] of Object.entries({
   before:[...changes,'otherTab','storage','cancel'],sending:changes,cross:['repeat'],
   reviewRead:[...changes,'otherTab','readError'],reviewDialog:[...changes,'otherTab','storage','cancel']
 }))for(const issue of issues){
   try{await overlap(id,phase,issue);checks++;}catch(e){if(e.code!=='ERR_ASSERTION')throw e;failures++;console.error(id,phase,issue,e.message.slice(0,230));}
 }
 assert.equal(failures,0);console.log('PASS',checks,'worker, login, day, edit, cross-save, interrupted review and storage checks');
 console.log('PASS 8 first single material count uncertain results, receipt, retry and explicit review');
})().catch(e=>{console.error(e.stack);process.exitCode=1});

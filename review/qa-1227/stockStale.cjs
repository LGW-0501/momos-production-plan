'use strict';
// Synthetic ledger and browser. Never call live services or alter real stock.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const dir=__dirname;
const setup=fs.readFileSync(path.join(dir,'stockLedgerM.cjs'),'utf8').split('const adjustments=')[0];
const {c,day,calls,viewOf}=new Function('require','process','__dirname',setup+'\nreturn {c,day,calls,viewOf}')(require,process,dir);
const bag=c.DB.materials.find(x=>x.id==='m0');
(async()=>{
 const orig=bag.stock;
 const grid=[['코드','이름','수량','단위'],['CPF0055',bag.name,50,'장']];
 const {rows}=c.cntReadStockGrid(grid);
 assert.equal(rows.length,1);
 c.ask=async()=>true;
 assert.equal(await c.cntImportApply(rows),true);
 bag.stock=orig-10;
 await c.cntApplyOne('m0');
 assert.equal(calls.length,0,'must not restore 10 units used after counting');
 assert.equal(c.cntDraft().mat.m0,50);
 c.renderCount();
 assert.match(viewOf().rows[0],/재실사/);
 assert.doesNotMatch(viewOf().rows[0],/cntApplyOne/);
 c.cntPut('mat','m0',50);
 c.cntReasonDialog=async()=>{c.cntPut('mat','m0',37);return {}};
 await c.cntApplyOne('m0');assert.equal(calls.length,0);assert.equal(c.cntDraft().mat.m0,37);
 c.cntReasonDialog=async()=>({});
 await c.cntApplyOne('m0');assert.equal(calls.length,1);assert.equal(calls[0].qty,37-bag.stock);
 c.cntPut('mat','m0',50); c.cntPut('mat','m1',100);bag.stock--;
 await c.cntApplyAll();assert.equal(calls.length,1);
 c.cntPut('mat','m0',50);
 c.cntReasonDialog=async()=>{bag.stock--;return {}};
 await c.cntApplyAll();assert.equal(calls.length,1);
 c.ask=async()=>{bag.stock--;return true};
 assert.notEqual(await c.cntImportApply(rows),true);
 assert.equal(c.cntDraft().mat.m0,50);
 // When connected, every material adjustment uses the server's conditional count.
 c.cntReasonDialog=async()=>({});
 c.ask=async()=>true;
 const pulled=[],sent=[];let mode='stale';
 Object.assign(c,{sb:{},pullMatAfter:async id=>{pulled.push(id);if(mode==='stale')bag.stock--;return true;},
   rpc:async(n,p,local)=>{
     assert.equal(n,'count_material_stock_checked');assert.equal(local,null);
     assert.equal(p.p_material_id,'m0');assert.equal(p.p_expected,bag.stock);assert.equal(p.p_counted,0);
     assert.equal(p.p_date,day);assert(p.p_idempotency);sent.push(p);
     if(mode==='stale'||mode==='server')return {ok:false,code:mode};
     if(mode==='missing')return {ok:true,before:p.p_expected,after:null};
     if(mode==='wrong')return {ok:true,before:p.p_expected+1,after:p.p_counted};
     return {ok:true,before:p.p_expected,after:p.p_counted};
   }});
 c.cntPut('mat','m0',0);
 await c.cntApplyOne('m0');assert.deepEqual(pulled,['m0']);assert.equal(c.cntDraft().mat.m0,0);
 await c.cntApplyOne('m0');assert.equal(sent.length,1);
 c.cntPut('mat','m0',0);
 for(mode of ['server','missing','wrong']){
   const prior=sent.length;
   await c.cntApplyOne('m0');assert.equal(c.cntDraft().mat.m0,0);
   assert.equal(c.cntBatchItems().m0.state,'hold');assert.equal(sent.length,prior+1);
   await c.cntApplyOne('m0');assert.equal(sent.length,prior+1);
   await c.cntBatchReview('m0');assert.equal(c.cntBatchItems().m0,undefined);
   assert.equal(c.cntDraft().matExpected.m0,undefined);
   await c.cntApplyOne('m0');assert.equal(sent.length,prior+1);
   c.cntPut('mat','m0',0); // Fresh count after an explicit ledger review.
 }
 mode='ok';await c.cntApplyOne('m0');
 assert.equal(sent.length,5);assert.equal(pulled.length,7); // Four writes refreshed, three reviews.
 assert.equal(calls.length,1);assert.equal(c.cntDraft().mat.m0,undefined);assert.equal(c.cntDraft().done.mat.m0.act,0);
 console.log('PASS stale ledger, edited drafts, import race, checked online counts, no fallback, zero and missing response');
})().catch(err=>{console.error(err.stack);process.exitCode=1});
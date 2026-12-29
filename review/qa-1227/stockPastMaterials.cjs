'use strict';
// Run the real stock dialog handlers with an isolated fake ledger, never an app connection.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const setup=fs.readFileSync(path.join(__dirname,'stockLedgerM.cjs'),'utf8').split('const adjustments=')[0];
const {c,day,film,stored,calls,notes,viewOf}=new Function('require','process','__dirname',setup+'\nreturn {c,day,film,stored,calls,notes,viewOf}')(require,process,__dirname);
const bag=c.DB.materials.find(x=>x.id==='m0'), second=c.DB.materials.find(x=>x.id==='m1');
let date='2025-07-07',writes=[],prompts=[],reasons=[],requests=0,accept=true,readMode='',writeMode='',during=null;
const closing={m0:53,new:480,m1:63};
Object.assign(c,{
 sb:{},cntDayOf:()=>date,uid:()=>String(writes.length+1),pullMatAfter:async()=>true,
 ask:async(t,o)=>{prompts.push(t);return accept;},
 cntReasonDialog:async(k,rows)=>{reasons.push(rows);if(during)during();return {};},
 rpc:async(n,p,local)=>{
   assert.equal(local,null);
   if(n==='material_count_history'){
     requests++;
     assert.equal(p.p_date,date);
     const rows=p.p_material_ids.map(id=>({id,meter:id==='new',current:c.DB.materials.find(x=>x.id===id).stock,closing:closing[id],ok:true}));
     if(readMode==='fail')return {ok:false};
     if(readMode==='short') rows.pop();
     if(readMode==='missing') rows[0].ok=false;
     if(readMode==='changed') rows[0].current++;
     if(readMode==='bad') rows[0].closing=null;
     if(readMode==='unit') rows[0].meter=!rows[0].meter;
     if(readMode==='dupe') rows.push(rows[0]);
     if(readMode==='mismatch') rows[0].id='other';
     if(readMode==='day')date=day;
     if(readMode==='error')throw Error('unavailable');
     return {ok:true,rows};
   }
   writes.push(n);
   if(n!=='count_material_past_checked') return {ok:false,code:'legacy'};
   const id=p.p_material_id,mat=c.DB.materials.find(x=>x.id===id);
   assert.equal(p.p_date,date);assert.equal(p.p_closing,closing[id]);assert.equal(p.p_expected,mat.stock);
   const before=mat.stock,after=Math.round((before+p.p_counted-p.p_closing)*1000)/1000;
   if(writeMode==='stale') return {ok:false,code:'stale'};
   if(writeMode==='lost') throw Error('network');
   if(writeMode==='wrong') return {ok:true,before,after:after+1};
   if(writeMode==='null') return {ok:true,before,after:null};
   if(writeMode==='day') date=day;
   mat.stock=after;closing[id]=p.p_counted;
   return {ok:true,before,after};
 }
});
const count=q=>c.cntPut('mat','m0',q),meter=q=>c.cntMeterStore(date,[{id:'new',type:'mat',meter:true,q}]);
(async()=>{
 bag.stock=43;film.stock=479.6;
 count(50); meter(479.25);
 for(readMode of ['fail','short','missing','changed','bad','unit','dupe','mismatch','error','day']){
  await c.cntApplyAll();date='2025-07-07';
  assert.equal(writes.length,0,readMode);assert.equal(c.cntDraft().mat.m0,50);
 }
 readMode='';accept=false;
 await c.cntApplyAll();assert.equal(writes.length,0);assert(prompts.at(-1).includes('40 장'));
 accept=true;during=()=>count(49);await c.cntApplyAll();assert.equal(writes.length,0);during=null;count(50);
 assert.equal((await c.cntApplyRow(c.cntRows()[0],{})).ok,false);
 assert.equal(writes.length,0);
 const reads=requests;
 await Promise.all([c.cntApplyAll(),c.cntApplyAll()]);
 assert.equal(requests,reads+1);assert.equal(writes.length,2);
 assert(writes.every(x=>x==='count_material_past_checked'));
 assert.equal(bag.stock,40);assert.equal(film.stock,478.85);
 assert.equal(c.cntDraft().done.mat.m0.app,53);assert.equal(c.cntDraft().done.mat.new.app,480);
 assert.equal(c.cntDraft().mat.m0,undefined);
 count(40);c.renderCount();assert.match(viewOf().rows[0],/마감 대조/);assert.match(viewOf().rows[0],/cntApplyOne/);
 assert.match(c.$('cntApplyBtn').textContent,/마감 대조/);
 await c.cntApplyOne('m0');assert.equal(bag.stock,30); // Today equals count, but yesterday's closing stock differed.
 count(40);const before=writes.length;await c.cntApplyOne('m0');assert.equal(writes.length,before);
 count(0);await c.cntApplyOne('m0');assert.equal(writes.length,before); // would give negative stock
 count(50);bag.stock=29;await c.cntApplyAll();assert.equal(writes.length,before);
 count(50);c.sb=null;await c.cntApplyAll();assert.equal(writes.length,before);c.sb={};
 for(writeMode of ['stale','wrong','null','lost']){
   const sent=writes.length;
   await c.cntApplyOne('m0');assert.equal(c.cntDraft().mat.m0,50);assert.equal(bag.stock,29);
   assert.equal(writes.length,sent+1,writeMode);
   if(writeMode!=='stale'){
     assert.equal(c.cntBatchItems().m0.state,'hold');
     await c.cntApplyOne('m0');assert.equal(writes.length,sent+1);
     await c.cntBatchReview('m0');count(50);
   }
 }
 writeMode='day'; await c.cntApplyOne('m0');
 assert.equal(stored()['2025-07-07'].mat.m0,50);assert(!stored()[day].done.mat.m0);
 assert.equal(calls.length,0);
 console.log('PASS past pouch/film, date and input races, exact current match, no fallback, missing history, negative target, failed writes, duplicate submits, drafts');
})().catch(e=>{console.error(e.stack);process.exitCode=1});

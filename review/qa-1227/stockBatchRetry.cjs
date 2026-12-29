'use strict';
// Isolated fake stock only. No network, no app credentials and no operational entries.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const setup=fs.readFileSync(path.join(__dirname,'stockLedgerM.cjs'),'utf8').split('const adjustments=')[0];
const {c,day,film,stored,calls,notes,viewOf}=new Function('require','process','__dirname',setup+'\nreturn {c,day,film,stored,calls,notes,viewOf}')(require,process,__dirname);
const before=() => c.cntDraft(), bag=id=>c.DB.materials.find(x=>x.id===id);
const count=(id,n)=>c.cntPut('mat',id,n), roll=n=>c.setCntMeter({dataset:{day:date,meter:'new'},value:n+""});
let requests=[],mode={},serial=0,show=[],confirm=true,canRead=true,date=day,after=null;
const status=id=>stored()[date]?.matBatch?.[id]?.state;
Object.assign(c,{sb:{},cntDayOf:()=>date,uid:()=>String(++serial),pullMatAfter:async()=>canRead,
  ask:async(t,o)=>{show.push(t);return confirm;},cntReasonDialog:async()=>({}),renderAll:()=>c.renderCount(),
  rpc:async(n,p)=>{
    const id=p.p_material_id;
    if(n==='material_count_history') return {ok:true,rows:p.p_material_ids.map(id=>({id,ok:true,meter:id==='new',current:bag(id).stock,closing:bag(id).stock+10}))};
    const M=bag(id);
    const before=M.stock, next=p.p_closing==null?p.p_counted:before+p.p_counted-p.p_closing;
    requests.push(id);
    if(after)after(id);
    switch(mode[id]){
      case 'denied':return {ok:false,code:'denied',message:'denied'};
      case 'lost':M.stock=next;throw Error('network');
      case 'network':return {ok:false,code:'network'};
      case 'empty':return null;
      case 'mismatch':return {ok:true,before,after:null};
    }
    M.stock=next;return {ok:true,before,after:next};
  }});
(async()=>{
 count('m0',50);count('m1',51);count('m2',52);count('m3',49);roll(480);
 mode.m1='denied';mode.m2='lost';
 await Promise.all([c.cntApplyAll(),c.cntApplyAll()]);
 assert.deepEqual(requests,['new','m0','m1','m2']);
 assert.equal(before().mat.m0,undefined);assert.equal(before().meters.new,undefined);
 assert.equal(before().mat.m1,51);assert.equal(before().mat.m2,52);assert.equal(before().mat.m3,49);
 assert.equal(status('m1'),'failed');assert.equal(status('m2'),'hold');
 assert.match(c.$('cntCards').innerHTML,/실패만 재시도 1건/);assert.match(c.$('cntCards').innerHTML,/수불 확인 필요 1건/);
 assert.match(viewOf().rows[2],/cntBatchReview/);assert.match(show.at(-1),/미전송 1건/);
 await c.cntApplyOne('m2');assert.equal(requests.length,4);
 bag('m1').stock--;await c.cntApplyAll(true);assert.equal(requests.length,4);
 bag('m1').stock++;mode={};confirm=false;await c.cntApplyAll(true);assert.equal(requests.length,4);
 confirm=true;await c.cntApplyAll(true);assert.deepEqual(requests.slice(4),['m1']);
 assert.equal(status('m1'),undefined);assert.equal(status('m2'),'hold');
 await c.cntApplyAll();assert.equal(requests.length,6);assert.equal(requests.at(-1),'m3');
 await c.cntApplyAll(true);await c.cntApplyAll();assert.equal(requests.length,6);
 canRead=false;await c.cntBatchReview('m2');assert.equal(status('m2'),'hold');
 canRead=true;confirm=false;await c.cntBatchReview('m2');assert.equal(status('m2'),'hold');
 confirm=true;await c.cntBatchReview('m2');assert.equal(status('m2'),undefined);
 assert.equal(before().mat.m2,52);assert.equal(before().matExpected.m2,undefined);
 await c.cntApplyAll();assert.equal(requests.length,6);count('m2',null);
 for(const scenario of ['empty','network','mismatch']){
   roll(481);mode.new=scenario;const n=requests.length;
   await c.cntApplyAll();await c.cntApplyAll(true);await c.cntApplyAll();await c.cntApplyOne('new');
   assert.equal(requests.length,n+1,scenario);assert.equal(status('new'),'hold');
   await c.cntBatchReview('new');assert.equal(status('new'),undefined);assert.equal(before().meters.new,481);
   assert.equal(before().rollExpected.new,undefined);await c.cntApplyOne('new');assert.equal(requests.length,n+1);
 }
 roll('');mode={};
 count('m0',45);count('m1',39);
 const start=requests.length, writer=c.CURRENT_USER;
 after=id=>{if(id==='m0')c.CURRENT_USER='replacement';};
 await c.cntApplyAll();assert.deepEqual(requests.slice(start),['m0']);assert.equal(before().mat.m1,39);
 c.CURRENT_USER=writer;after=null;
 date='2025-07-07';count('m0',54);count('m1',55);mode.m1='denied';
 const n=requests.length;
 await c.cntApplyAll();assert.deepEqual(requests.slice(n),['m0','m1']);assert.equal(status('m1'),'failed');
 mode.m1='lost';await c.cntApplyAll(true);assert.equal(status('m1'),'hold');
 await c.cntApplyOne('m1');await c.cntApplyAll(true);await c.cntApplyAll();
 assert.deepEqual(requests.slice(n),['m0','m1','m1']);
 assert.equal(stored()[day].mat.m1,39);assert.equal(calls.length,0);
 console.log('PASS material batch rejection-only retry, lost reply, recheck, unsent, double clicks, date and user, past counts');
})().catch(e=>{console.error(e.stack);process.exitCode=1});

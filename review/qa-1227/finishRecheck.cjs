// Actual completion flow with isolated, synthetic orders and fake RPCs.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(process.argv[2]||'index.html','utf8');
const i=src.indexOf('async function finishWork('),j=src.indexOf('\n/* 실측 투입량을 물을지',i);
assert(i>=0&&j>i);
const script=new vm.Script(src.slice(i,j));
async function trial(change,inLot=()=>{}){
 const order={id:'O',product_id:'P',status:'생산중',work_date:'2026-12-30',serial:'3001',serial_full:'2026-12-30-01',
   batch_plan:'MMS1001-26123001 10kg',qty_plan:10,qty_ng:0,qty_done:0,progress_qty:1,lot:'A',started_by:'가상'};
 let live=order;
 const product={id:'P',name:'가상 원두 1kg',bean:'원두',spec_g:1000},b={id:'B',stock_kg:12};
 const calls=[],warnings=[],noop=()=>{};
 const c={
  DB:{logs:[]},sb:{},CURRENT_USER:'가상',requireUser:()=>true,ordById:()=>live,prodById:()=>product,
  orderLotCheck:noop,batchParts:noop,teamCheckProducts:noop,labelBlocked:()=>false,ordLotCheck:()=>({ok:true}),
  ordPlan:o=>o.qty_plan,ordNeedSplit:()=>({need:10}),orderMms:()=>[b],autoLoss:()=>({batchKg:10,flag:'ok'}),
  batchShort:()=>order.serial,ordLotRows:()=>[],ordIca:()=>true,labelOf:noop,ordLabel:noop,bagLossPctOf:()=>0,
  finishDialog:async()=>{live=change(order,product,b);return {good:10,ng:0,who:'가상'}},
  bagShortDirect:()=>[],bagShortRun:()=>[],productionKg:()=>10,xrayHeldQty:()=>0,
  ordLotPreReg:()=>{calls.push('LOT');inLot(live);return {ok:true}},uid:()=>1,setBusy:()=>noop,productionInput:()=>10,
  workerByName:()=>({id:'W'}),finishAndScrap:async o=>{calls.push('완료 '+o.serial);return {ok:true,replayed:true,serial:o.serial}},
  quickRender:noop,ask:async m=>{warnings.push(m);return true;},toast:noop,fmt:String,
  mesEditOrder:async()=>{calls.push('일련번호 변경');return {ok:true}},resumeWork:async()=>{calls.push('정지 해제');return {ok:true}}
 };
 script.runInNewContext(c);
 await c.finishWork('O');
 return {calls,warnings};
}
(async()=>{
 const during=await trial(o=>o,x=>{x.serial="3002"});assert.deepEqual(during.calls,['LOT']);
 for(const change of [o=>o,o=>({...o}),o=>Object.assign(o,{note:'메모 변경'}),o=>Object.assign(o,{lot:'B'})]){
   assert.deepEqual((await trial(change)).calls,['LOT','완료 3001']);
 }
 for(const [name,change] of Object.entries({
   serial:o=>Object.assign(o,{serial:'3002'}),serialFull:o=>({...o,serial_full:'2026-12-30-02'}),
   batch:o=>({...o,batch_plan:'MMS1001-26123002 10kg'}),workDate:o=>({...o,work_date:'2026-12-31'}),
   plan:o=>Object.assign(o,{qty_plan:7}),ng:o=>({...o,qty_ng:4}),done:o=>({...o,log_id:'already-done'}),
   status:o=>({...o,status:'폐기'}),pause:o=>({...o,paused_at:'2026-12-30T06:00:00Z'}),removed:o=>null,
   product:o=>({...o,product_id:'different'}),qtyDone:o=>({...o,qty_done:8}),progress:o=>({...o,progress_qty:7}),
   stock:(o,p,b)=>{b.stock_kg=8;return o},bean:(o,p)=>{p.bean='다른 원두';return o}
 })){
  const {calls,warnings}=await trial(change);assert.deepEqual(calls,[],name+' should prevent writes: '+calls.join(','));
  assert.match(warnings.at(-1),/다시 확인/);
 }
 console.log('PASS completion dialog · 15 stale changes blocked before LOT and production · 4 unchanged or permitted actions');
})().catch(e=>{console.error(e);process.exitCode=1});

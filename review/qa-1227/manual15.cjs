'use strict';
// Real manual single/group UI, BOM shortage check and completion. No network or real records.
const assert = require('node:assert/strict'), vm = require('node:vm');
const html = require('node:fs').readFileSync(process.argv[2] || 'index.html','utf8');
function part(a,b) {
  const i=html.indexOf(a), j=html.indexOf(b,i+1);
  assert(i>=0 && j>i,a); return html.slice(i,j);
}
const src = new vm.Script([
  part('function bagShortDirect(', 'const bagShortText ='),
  part('async function finishWork(', '\n/* 실측 투입량을 물을지'),
  part(html.includes('function wkgResult(')?'function wkgResult(':'async function wkgCheck(', 'function machKind(')
].join('\n'));
async function run(flags, all=flags.length>1) {
  const rows = flags.map((flag,id)=>({id,flag,product_id:id,serial:'SN'+id,lot:'LOT',status:'생산중'}));
  const calls=[],dialogs=[],toasts=[],audits=[],no=()=>{},yes=()=>true;
  const ctx={
    ordById:id=>rows[id],prodById:id=>({id,name:'샘플'+id}),requireUser:yes,fmt:String,DB:{logs:[]},sb:{},
    wkgQty:()=>10,wkgKeyOf:no,wkgMembers:()=>rows,specOf:o=>100-o.id,wkgLastLeft:o=>o.flag==='cancel'?false:null,
    wkgLap:no,WKG_Q:{},stIdx:o=>o.log_id?2:1,renderWork:no,quickRender:no,toast:m=>toasts.push(m),
    ask:async(message,opts)=>{dialogs.push({message,...opts}); return true;},
    orderLotCheck:no,batchParts:no,teamCheckProducts:no,labelBlocked:no,ordLotCheck:()=>({ok:true}),
    ordPlan:()=>10,orderMms:()=>[{stock_kg:5}],autoLoss:()=>({batchKg:1,flag:'ok'}),batchShort:no,
    ordLotRows:()=>[],CURRENT_USER:'QA',productionKg:()=>1,xrayHeldQty:()=>0,ordLotPreReg:()=>({ok:true}),
    uid:()=>1,setBusy:()=>no,productionInput:()=>1,workerByName:()=>({id:'qa'}),unsRaw:no,
    ordLotOnFinish:async()=>{},recordLoss:async()=>({ok:true}),pullWhere:no,liveRender:no,
    logAudit:(...a)=>audits.push(a),bomOf:id=>[{material_id:id,qty:1}],
    matById:id=>({id,name:'부자재'+id,stock:['normal','server','zero'].includes(flags[id])?10:4,
      kind:flags[id]==='full'?'풀패키지':flags[id]==='label'?'라벨':'봉투'}),
    consumeAtOf:()=>'production',isFullBag:m=>m.kind==='풀패키지',
    finishAndScrap:async(o,a)=>{
      calls.push(o.id); assert.equal(a.good,10); assert.equal(a.order_id,o.id);
      if (o.flag==='fail') return {ok:false,message:'실패'};
      if (o.flag==='lost') return {ok:false,code:'network'};
      if (o.flag!=='stale') { o.log_id='L'+o.id; o.status='검수대기'; }
      return {ok:true,log_id:'L'+o.id,serial:o.serial,replayed:o.flag==='replay',
        bag_after:['both','server','replay'].includes(o.flag)?-7:o.flag==='zero'?0:null};
    }
  };
  src.runInNewContext(ctx);
  if(all) await ctx.wkgCheckAll('K'); else await ctx.wkgCheck(0);
  const warning=dialogs.filter(d=>d.title.includes('봉투 부족 확인'));
  assert(warning.length<=1);
  if(warning.length) assert.equal(warning[0].only,true);
  return {calls,toasts,dialogs,audits,warning:warning[0]?.message||''};
}
(async()=>{
  let passed=0;
  for(const all of [false,true]) {
    for(const flag of ['full','short','server','both','normal','replay','zero','label','cancel','fail','lost','stale']){
      const r=await run([flag],all), expect=['full','short','server','both','stale'].includes(flag);
      assert.equal(!!r.warning,expect,flag);
      assert.deepEqual(r.calls,flag==='cancel'?[]:[0]);
      if(expect) {
        assert.match(r.warning,/샘플0/); assert.match(r.warning,/SN0/);
        assert.match(r.warning,['both','server'].includes(flag)?/-7장/:/4 → -6/);
        assert.equal(r.toasts.length,0);
      }
      if(['normal','zero','label','replay'].includes(flag)) assert.equal(r.toasts.length,1);
      if(flag==='replay') assert.equal(r.audits.length,0);
      if(flag==='lost') assert(r.dialogs.some(x=>x.title==='완료 확인 필요'));
      passed++;
    }
  }
  for (const stop of ['fail','lost','cancel','normal','replay']) {
    const r=await run(['full','server',stop,'short']), complete=['normal','replay'].includes(stop);
    assert.deepEqual(r.calls,complete?[0,1,2,3]:stop==='cancel'?[0,1]:[0,1,2]);
    assert.match(r.warning,/SN0.*\n.*SN1/); assert.doesNotMatch(r.warning,/SN2/);
    assert.equal(r.warning.includes('SN3'),complete);
    assert.equal(r.warning.includes('새로고침'),!complete);
    passed++;
  }
  console.log('manual bag warnings',passed,'passed');
})().catch(e=>{console.error(e);process.exitCode=1;});

'use strict';
// node review/qa-1227/qc6.cjs index.html — 가상 지시만 사용. 저장·수불·네트워크 없음.
const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
const funcs=['localTx','pushEvent','idemHit','idemPut','reversalCheck','mesVoidLog','mesCorrectLog',
  'mesDeleteRejected','mesRejectQcCurrent','mesResubmitQc','finishWorkLocal','rejClosed','qcState','qcFlow'];
const src=funcs.map(name=>{
  const m=html.match(new RegExp('^(?:async )?function '+name+'\\([^\\n]*?\\{[\\s\\S]*?^\\}', 'm'));
  assert(m,name); return m[0];
});
const start=html.indexOf('const rej = DB.orders.map(o=>({ o, f:qcFlow(o) }))'), end=html.indexOf('const fq = SCR_FIND.work',start);
assert(start>0 && end>start);
for(const name of ['lastEv','stIdx','WOST'])src.push(html.split('\n').find(line=>line.startsWith('const '+name+' =')));
src.push('function cards(d){'+html.slice(start,end)+'\nreturn [rejCards.length,allRaw.length];}');
const script=new vm.Script(src.join('\n'));
const day='2026-12-28', noop=()=>{}, args=idem=>({order_id:'o',log_id:'l',reason:idem,idem});
function fixture(){
  const o={id:'o',product_id:'p',qty_done:20,qty_plan:20,log_id:'l',work_date:day,status:'생산완료'};
  const l={id:'l',product_id:'p',order_id:'o',qty_ea:20,status:'pending',work_date:day};
  const DB={orders:[o],logs:[l],order_events:[],qc_rejections:[],idempotency_keys:[],audit:[],pqc:[]};
  let i=0;
  const c={DB,o,save:noop,logAudit:noop,CURRENT_USER:'qa',nowISO:()=>new Date(1800000000000+i++).toISOString(),
    today:()=>day,fmt:String,uid:()=>String(++i),rpc:async(name,a,local)=>local(),MES_ERR:code=>({ok:false,code}),
    ordById:()=>o,prodById:()=>({id:'p'}),pSnap:()=>({}),ordLabel:noop,orderWorkMinutes:noop,flushSaves:noop,
    logLive:x=>x.status!=='void'&&!x.voided_at&&!x.void_of,returnBeans:()=>0,returnMaterials:noop,addProductStock:noop,
    consumeBeans:()=>'',consumeMaterials:noop,bagShortDirect:()=>[],ordLotCheck:()=>({ok:true}),makeSerial:()=>'qa',
    stdKg:()=>0,inputKgFor:()=>0,ordsOf:()=>DB.orders,costcoCarry:()=>[],wkCh:''};
  script.runInNewContext(c,{timeout:1000,contextCodeGeneration:{strings:false,wasm:false}});
  return c;
}
function check(c,flow,rejected,cards){
  const snapshot=JSON.stringify(c.DB),state=c.qcState(c.o);
  const seen=[c.qcFlow(c.o),state.rejected,...c.cards(day)];
  assert.equal(JSON.stringify(c.DB),snapshot);
  assert.deepEqual(seen,[flow,rejected,...cards]);
}
async function run(mode){
  const c=fixture(), {o,DB}=c;
  assert.equal((await c.mesRejectQcCurrent(args('reject'))).ok,true);
  check(c,'조치 필요',true,[1,0]);
  const history=JSON.stringify(DB.qc_rejections);
  if(mode==='correct'){
    assert.equal((await c.mesCorrectLog({...args(mode),new_qty:19})).ok,true);
    assert.equal(o.status,'생산완료');
    check(c,null,false,[0,0]);
  } else {
    if(mode==='redo'){
      assert.equal((await c.mesDeleteRejected(args(mode))).ok,true);
      assert.equal(o.status,'대기');
      check(c,null,false,[0,1]);
      o.status='생산중';
    } else {
      if(mode==='resubmitted'){
        assert.equal((await c.mesResubmitQc(args('retry'))).ok,true);
        check(c,'재검수 대기',true,[0,0]);
      }
      assert.equal(c.reversalCheck('l'),null);
      assert.equal((await c.mesVoidLog(args(mode))).ok,true);
      assert.equal(o.log_id,null);
      assert.equal(o.status,'생산중');
      assert.equal(DB.order_events.at(-1).event,'log_void');
      assert.equal((await c.mesResubmitQc(args('retry2'))).code,'bad_status');
      if(mode==='void')assert.equal(JSON.stringify(DB.qc_rejections),history);
      if(mode==='unordered')DB.order_events.reverse();
      if(mode==='noSeq')DB.order_events.reverse().forEach(e=>delete e.seq);
    }
    check(c,null,false,[0,1]);
    assert.equal(c.finishWorkLocal({...args('finish'),good:20,ng:0}).ok,true);
    check(c,null,false,[0,0]);
  }
  assert.ok(o.log_id && o.log_id!=='l');
  assert.equal((await c.mesRejectQcCurrent(args('reject2'))).ok,true);
  assert.equal(c.qcState(o).reason,'reject2');
  check(c,'조치 필요',true,[1,0]);
  assert.equal((await c.mesResubmitQc(args('retry3'))).ok,true);
  check(c,'재검수 대기',true,[0,0]);
}
(async()=>{
  for(const mode of ['void','unordered','noSeq','redo','correct','resubmitted']){
    try{await run(mode);console.log('PASS',mode);}
    catch(e){console.error('FAIL',mode,e.stack);process.exitCode=1;}
  }
})();

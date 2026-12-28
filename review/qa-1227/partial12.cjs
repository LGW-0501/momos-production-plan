'use strict';
// node partial12.cjs path/to/index.html
// 실제 계획, 다음 가동일 준비, 자동 추천을 동일한 가상 지시와 출고장 LOT로 대조한다.
const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b) {
  const i=html.indexOf(a),j=html.indexOf(b,i+a.length);
  assert(i>0&&j>i,'missing '+a);
  return html.slice(i,j);
}
const functions=['localTx','idemHit','idemPut','putMove','pushEvent','mesUnshipOrder'];
const script=new vm.Script([
 ...['pqcLive','ordShipCh','QCNG_RE','qcNgRows','qcRetOf','qcHoldOf','qcHoldRows','qcHoldQty'].map(k=>html.split('\n').find(l=>l.startsWith('const '+k+' '))),
  ...functions.map(n=>{
    const a=html.indexOf('function '+n+'('), b=html.indexOf('\n}',a);
    assert(a>0 && b>a);return html.slice(a,b+2);
  }),
  part('const planMadeValid =','const madeQty ='),
  part('function tallyByCh(', '/* 지시를 낼 때 채널별로'),
  part('function planCovered(', 'function planNeedRaw('),
  part('const FIN_KEY =','/* 품목 한 줄 — 기존 수량'),
  part('function planCalc(p, day)', '/* ★ 2026-12-10 생산계획에 로스팅 요청 초안'),
  part('function ndNeedByDate(', 'function ndBuild('),
  part('const AP_DEFAULTS =','if (typeof module !== "undefined") module.exports = { AP, AP_DEFAULTS };'),
  part('function apInputFromApp(', 'function apCalc()'),
  part('function reserveRun(', '// 관리자 화면의 조회 전용 비교.'),
  part('function finSnapTake(', 'const finCanEdit ='),
  part('const yardOutQty =','const yardInQty ='),
  part('const yardLeftOf =','function setYardShelf('),
  `  if(snap)finSnapTake(d);
  const calc=()=>{
    const data=JSON.stringify([DB,SETTINGS,YARD_LOTS,YARD_OUTS]);
    const base=planCalc(p,d),kg=ndNeedByDate(d).kg[p.bean];
    const actual=AP.plan(apInputFromApp(d,d2),{}), input=reserveInput(d,d2), review=reserveRun(input,true);
    const packs=r=>r.days.map(x=>x.lines.find(a=>a.ch==="일반")?.pack??0);
    if(data!==JSON.stringify([DB,SETTINGS,YARD_LOTS,YARD_OUTS]))throw Error('계산 중 수불·주문·재고 변경');
    return [base.total,kg,...packs(actual),...packs(review)];
  };
  const before=calc();
  if(undo) {
    const cached=YARD_LOTS.slice(),old=JSON.stringify(SETTINGS);
    const f=()=>mesUnshipOrder({order_id:'A',reason:'QA',idem:'undo'});
    if(!f().ok || !f().replayed || DB.stock_moves.length!==1 || DB.orders[0].status!=='검수완료' ||
      Number(p.cfe)!==Number(DB.orders[0].qty_done) || YARD_LOTS.some(l=>l.order_id==='A') || JSON.stringify(SETTINGS)!==old)
      throw Error('가상 출고 취소 처리 실패');
    if(stale)YARD_LOTS=cached;
  }
  update(DB,YARD_LOTS,SETTINGS);
  JSON.stringify([before,calc()]);`
].join('\n'));
const today='2026-12-28',d='2026-12-29',d2='2026-12-30';
const p={id:'P',name:'가상 200g',channel:'일반',bean:'가상',spec_g:200,std_g:200};
const row={product_id:p.id,channel:'일반'};
function fixture(){
  const p={...row,id:'P',name:'가상 200g',channel:'일반',bean:'가상',spec_g:200,std_g:200,cfe:0};
  let nonce=0;
  const DB={beans:[],machines:[],products:[p],mms:[],shipments:[{...row,id:'S',order_id:'A',ship_date:today,qty:10}],logs:[],stock_moves:[],idempotency_keys:[],order_events:[],
    orders:[{...row,id:'A',work_date:d,status:'출고완료',qty_done:10}],
    tallies:[{...row,date:d,qty:30}]};
  const YARD_LOTS=[{id:'L',...row,src:'ship',order_id:'A',shipment_id:'S',in_date:today,mfg_date:today,qty:10,left_qty:10}];
  return {p,DB,d,d2,YARD_LOTS,YARD_OUTS:[],YARD_OK:true,SETTINGS:{fin_deduct:{on:true}},
    PRODS:()=>[p],prodChan:p=>p.channel,lossPctOf:()=>0,machRule:()=>null,ordShipCh:o=>o.channel,
    rpEndOf:()=>null,roastDateValid:()=>false,tallyChOf:t=>t.channel,today:()=>today,tcState:()=>({closed:true}),
    talliesOf:d=>DB.tallies.filter(t=>t.date===d),hasTally:(pid,d)=>DB.tallies.some(t=>t.product_id===pid&&t.date===d),
    tallyProds:()=>[p],beanCfg:()=>({ch_order:[]}),chBucket:c=>c==='일반'?'기타':c,chRank:()=>0,
    isCostcoProd:()=>false,swState:()=>({}),swOn:()=>false,swChOff:()=>false,
    addDaysStr:(d,n)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10),ndIsOff:()=>false,
    qcHoldQty:()=>0,bufEA:()=>0,bufOverride:()=>null,teamWeightEligible:()=>false,teamPlanNeedKg:(p,q)=>p.std_g*q/1000,
    withReserve:f=>f(),automaticGoal:()=>null,autoEA:()=>0,mmsLotCheck:()=>()=>true,incomingNow:()=>({warnings:[],pending:[]}),
    safetyAuto:()=>false,planRows:()=>[],shelfLife:()=>5,errQuiet:e=>{throw e},logLive:l=>l.status!=='void',
    undo:true,stale:false,rpc:(_,a,local)=>local(),uid:()=>String(++nonce),save:()=>{},logAudit:()=>{},fmt:String,ordById:id=>DB.orders.find(o=>o.id===id),snap:false,update:()=>{},prodById:()=>p,isCostcoOrd:()=>false,batchHolds:()=>({}),bwLockOf:()=>({}),
    reserveLotLedger:()=>[],saveSetting:async()=>({ok:true}),CURRENT_USER:'QA',nowISO:()=>today};
}
let ok=0,bad=0;
function check(test,setup,expected,changed=expected,modes=[false,true]){
  for(const snap of modes){
    const c=fixture();c.snap=snap;setup(c);
    try {
      const actual=JSON.parse(script.runInNewContext(c,{timeout:3000,contextCodeGeneration:{strings:false,wasm:false}}));
      assert.deepEqual(actual,[expected,changed]);ok++;
    }
    catch(e){bad++;console.error('FAIL',test,snap?'고정':'실시간',JSON.stringify(e.actual||e.message),JSON.stringify([expected,changed]));}
  }
}
// 생산계획 EA, 다음 가동일 준비 kg, 일반 채널 자동추천 당일/익일, 안전재고 검토 당일/익일

const plan=(n,g=n)=>[n,n/5,g,0,g,0];
function mixed(c,{made=10,stock=10,hold=0}={}){
 const {DB,YARD_LOTS}=c;
 const o=DB.orders[0],s=DB.shipments[0],l=YARD_LOTS[0];
 o.channel=s.channel='코스트코';
 o.qty_done=s.qty=l.qty=l.left_qty=made;
 DB.tallies=[{...row,date:d,qty:10},{...row,date:d,qty:10,channel:'코스트코'}];
 if(stock)YARD_LOTS.push({...l,id:'stock',order_id:null,shipment_id:null,src:'count',qty:stock,left_qty:stock});
 o.order_no='QA-12-01';
 DB.pqc=[{note:'[품질관리] QA-12-01 검수 분리',qty:10,return_qty:10,ship_hold_qty:hold}];
}
check('이동 취소 후 합격분을 같은 채널에서 한 번만 차감',mixed,plan(0));
check('합격 후 이동 전',c=>{mixed(c);c.undo=false;c.DB.orders[0].status='검수완료';c.DB.shipments=[];c.YARD_LOTS.shift();},plan(0));
check('출고장 조회 지연',c=>{mixed(c);c.stale=true;},plan(0));
check('부분 이동 취소',c=>mixed(c,{made:7}),plan(3));
check('취소된 이동분 전량 보류',c=>mixed(c,{hold:10}),plan(0),plan(10));
check('취소된 이동분 일부 보류',c=>mixed(c,{hold:3}),plan(0),plan(3));
check('검수 보류 변경 시 재계산',c=>{
 mixed(c);c.undo=false;c.DB.orders[0].status='검수완료';c.DB.shipments=[];c.YARD_LOTS.shift();
 c.update=()=>{c.DB.pqc[0].ship_hold_qty=4;};
},plan(0),plan(4));
check('보류 해제',c=>{
 mixed(c,{hold:7});c.undo=false;c.DB.orders[0].status='검수완료';c.DB.shipments=[];c.YARD_LOTS.shift();
 c.update=()=>{c.DB.pqc[0].ship_hold_qty=0;};
},plan(7),plan(0));
check('보류 기록 취소',c=>{
 mixed(c,{hold:7});c.undo=false;c.DB.orders[0].status='검수완료';c.DB.shipments=[];c.YARD_LOTS.shift();
 c.update=()=>{c.DB.pqc[0].cancelled_at=today;};
},plan(7),plan(0));
check('검수 대기분은 합격분으로 세지 않음',c=>{mixed(c);c.update=db=>db.orders[0].status='생산완료';},plan(0),plan(10));
check('폐기 실적 제외',c=>{mixed(c);c.update=db=>db.orders[0].status='폐기';},plan(0),plan(10));
check('같은 채널 다른 합격분과 합산',c=>{
 mixed(c,{made:6});c.DB.orders.push({...c.DB.orders[0],id:'Qa2',qty_done:4,status:'검수완료'});
},plan(0));
check('나눠진 LOT의 이동 취소',c=>{
 mixed(c);const l=c.YARD_LOTS[0];l.qty=l.left_qty=7;c.YARD_LOTS.push({...l,id:'buf',is_buf:true,qty:3,left_qty:3});
},plan(0));
for(const made of [1,4,9,10,14])for(const stock of [0,5,10,12,18,20]){
 const n=Math.max(0,Math.max(0,10-made)+10-stock);
 check('합격 수량 '+made+' 공용 재고 '+stock,c=>mixed(c,{made,stock}),plan(n,Math.min(n,10)));
}
console.log('QA partial12',JSON.stringify({ok,bad}));if(bad)process.exitCode=1;

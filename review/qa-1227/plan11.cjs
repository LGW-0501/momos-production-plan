'use strict';
// node plan11.cjs path/to/index.html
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
      Number(p.cfe)!==10 || YARD_LOTS.some(l=>l.order_id==='A') || JSON.stringify(SETTINGS)!==old)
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
const plan=n=>[n,n/5,n,0,n,0];
check('완료 수량이 유지되는 이동 취소',()=>{},plan(20));
check('외부 실출고 전 취소 후 화면 LOT 갱신 지연',c=>c.stale=true,plan(20));
check('이동번호 없는 구형 LOT 취소',c=>delete c.YARD_LOTS[0].shipment_id,plan(20));
check('이동번호·출처 없는 구형 LOT 취소',c=>{delete c.YARD_LOTS[0].shipment_id;delete c.YARD_LOTS[0].src;},plan(20));
check('여유분 분할 후 전체 이동 취소',c=>{
 const l=c.YARD_LOTS[0];l.left_qty=7;c.YARD_LOTS.push({...l,id:'B',qty:3,left_qty:3});
},plan(20));
check('이동 취소와 후속 실적 취소',c=>c.update=db=>db.orders[0].status='폐기',plan(20),plan(30));
check('다른 공용 재고 6개 유지',c=>c.YARD_LOTS.push({...c.YARD_LOTS[0],id:'B',order_id:'B',shipment_id:'U',qty:6,left_qty:6}),plan(14));
check('실사 등록 6개 유지',c=>c.YARD_LOTS.push({...c.YARD_LOTS[0],id:'B',order_id:null,shipment_id:null,src:'count',qty:6,left_qty:6}),plan(14));
check('이동 번호만 연결된 취소 LOT',c=>{
 c.undo=false; c.YARD_LOTS[0].order_id=null;
 c.update=(db,ls)=>{db.orders[0].status='검수완료';db.shipments[0].cancelled_at=today;ls.length=0};
},plan(20));
check('다른 품목의 이동 취소는 제외',c=>{
 c.undo=false; c.DB.orders=[]; c.DB.shipments[0].product_id='other';
 c.update=db=>db.shipments[0].cancelled_at=today;
},plan(20));
check('취소 뒤 같은 지시 재이동',c=>{
 c.undo=false; c.DB.orders=[]; c.YARD_LOTS[0].shipment_id='second';
 c.DB.shipments.push({...c.DB.shipments[0],id:'second'});
 c.update=db=>db.shipments[0].cancelled_at=today;
},plan(20));
check('이동 번호 없는 LOT 재이동',c=>{
 c.undo=false; c.DB.orders=[];delete c.YARD_LOTS[0].shipment_id;
 c.DB.shipments.push({...c.DB.shipments[0],id:'second'});
 c.update=db=>db.shipments[0].cancelled_at=today;
},plan(20));
check('같은 지시 재이동해도 명시적으로 취소한 구 LOT 배제',c=>{
 c.undo=false; c.DB.orders=[];c.DB.shipments.push({...c.DB.shipments[0],id:'second'});
 c.update=db=>db.shipments[0].cancelled_at=today;
},plan(20),plan(30));
check('직출고 취소 후 즉시 재계산',c=>{
 c.undo=false;c.DB.orders=[];c.DB.shipments[0].order_id=null;c.YARD_LOTS[0].order_id=null;
 c.update=db=>db.shipments[0].cancelled_at=today;
},plan(20),plan(30));
console.log('QA plan11',JSON.stringify({ok,bad}));if(bad)process.exitCode=1;

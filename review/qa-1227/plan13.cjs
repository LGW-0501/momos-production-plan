'use strict';
// node plan13.cjs path/to/index.html
// 실제 계획, 다음 가동일 준비, 자동 추천을 동일한 가상 지시와 출고장 LOT로 대조한다.
const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b) {
  const i=html.indexOf(a),j=html.indexOf(b,i+a.length);
  assert(i>0&&j>i,'missing '+a);
  return html.slice(i,j);
}
const script=new vm.Script([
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
  `if(snap)finSnapTake(d);
  if(freezeTomorrow)finSnapTake(d2);
  const calc=()=>{
    const inventory=JSON.stringify({DB,YARD_LOTS,SETTINGS,YARD_OUTS});
    const base=planCalc(p,d2),kg=ndNeedByDate(d2).kg[p.bean];
    const actual=AP.plan(apInputFromApp(d,d2),{}), input=reserveInput(d,d2), review=reserveRun(input,true);
    const packs=r=>r.days.map(x=>x.lines.find(a=>a.ch==="일반")?.pack??0);
    if(inventory!==JSON.stringify({DB,YARD_LOTS,SETTINGS,YARD_OUTS}))throw Error('재고 또는 주문 변경');
    return [base.total,kg,...packs(actual),...packs(review)];
  };
  const before=calc(); update(DB,YARD_LOTS,SETTINGS); JSON.stringify([before,calc()]);`
].join('\n'));
const today='2026-12-28',d='2026-12-29',d2='2026-12-30';
const p={id:'P',name:'가상 200g',channel:'일반',bean:'가상',spec_g:200,std_g:200};
const row={product_id:p.id,channel:'일반'};
function fixture(){
  const DB={beans:[],machines:[],products:[p],mms:[],shipments:[],logs:[],
    orders:[{...row,id:'A',work_date:d,status:'출고완료',qty_done:10}],
    tallies:[{...row,date:d,qty:30}]};
  const YARD_LOTS=[{id:'L',...row,src:'ship',order_id:'A',in_date:today,mfg_date:today,qty:10,left_qty:10}];
  return {p,DB,d,d2,YARD_LOTS,YARD_OUTS:[],YARD_OK:true,SETTINGS:{fin_deduct:{on:true}},
    PRODS:()=>[p],prodChan:p=>p.channel,lossPctOf:()=>0,machRule:()=>null,ordShipCh:o=>o.channel,
    rpEndOf:()=>null,roastDateValid:()=>false,tallyChOf:t=>t.channel,today:()=>d,tcState:()=>({closed:true}),
    talliesOf:d=>DB.tallies.filter(t=>t.date===d),hasTally:(pid,d)=>DB.tallies.some(t=>t.product_id===pid&&t.date===d),
    tallyProds:()=>[p],beanCfg:()=>({ch_order:[]}),chBucket:c=>c==='일반'?'기타':c,chRank:()=>0,
    isCostcoProd:()=>false,swState:()=>({}),swOn:()=>false,swChOff:()=>false,
    addDaysStr:(d,n)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10),ndIsOff:()=>false,
    qcHoldQty:()=>0,bufEA:()=>0,bufOverride:()=>null,teamWeightEligible:()=>false,teamPlanNeedKg:(p,q)=>p.std_g*q/1000,
    withReserve:f=>f(),automaticGoal:()=>null,autoEA:()=>0,mmsLotCheck:()=>()=>true,incomingNow:()=>({warnings:[],pending:[]}),
    safetyAuto:()=>false,planRows:()=>[],shelfLife:()=>5,errQuiet:e=>{throw e},logLive:l=>l.status!=='void',
    freezeTomorrow:false,snap:false,update:()=>{},prodById:()=>p,isCostcoOrd:()=>false,batchHolds:()=>({}),bwLockOf:()=>({}),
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

function prior(c,{sent=4,order=10,stock=20,next=10}={}){
 c.DB.orders=[];c.DB.tallies=[{...row,date:d,qty:order},{...row,date:d2,qty:next}];
 Object.assign(c.YARD_LOTS[0],{order_id:'old',qty:stock,left_qty:stock-sent});
 if(sent)c.YARD_OUTS.push({...row,id:'d1',lot_id:'L',kind:'dispatch',qty:sent,out_date:d});
}
const need=(x=0,t=0,n=x)=>[x,x/5,t,n,t,n];
for(const sent of [1,3,4,5,8,10]){
 check('실출고 '+sent+'개를 주문에 한 번만 반영',c=>prior(c,{sent}),need());
 check('취소 후 미출고 주문 재유보 '+sent,c=>{
  prior(c,{sent});c.update=()=>{c.YARD_OUTS[0].cancelled_at=d;c.YARD_LOTS[0].left_qty=20;};
 },need());
 check('익일 실제 부족분 '+sent,c=>prior(c,{sent,stock:15}),need(5));
 check('당일 실출고 후 이월량 없음 '+sent,c=>prior(c,{sent,stock:11}),need(9));
}
check('여러 회차 중 1회 취소',c=>{
 prior(c);c.YARD_OUTS.push({...c.YARD_OUTS[0],id:'d2',qty:3});c.YARD_LOTS[0].left_qty-=3;
 c.update=()=>{c.YARD_OUTS[0].cancelled_at=d;c.YARD_LOTS[0].left_qty+=4;};
},need());
check('고정한 뒤 실출고',c=>{
 prior(c,{sent:0});c.update=()=>{c.YARD_LOTS[0].left_qty-=4;c.YARD_OUTS.push({...row,id:'d1',lot_id:'L',kind:'dispatch',qty:4,out_date:d});};
},need());
check('이전 실출고에 추가 출고',c=>{
 prior(c);c.update=()=>{c.YARD_LOTS[0].left_qty-=3;c.YARD_OUTS.push({...c.YARD_OUTS[0],id:'d2',qty:3});};
},need());
check('사용분은 주문으로 보지 않음',c=>{prior(c);c.YARD_OUTS[0].kind='use';},need(4));
check('다른 날짜 실출고 제외',c=>{prior(c);c.YARD_OUTS[0].out_date=today;},need(4));
check('다른 품목의 출고를 섞지 않음',c=>{prior(c);c.YARD_OUTS[0].product_id='other';},need(4));
check('출고 합계 오류는 추가 차감 금지',c=>{prior(c);c.YARD_LOTS[0].qty=30;},need(0,0,4));
check('이미 취소되어 출고 이력만 남은 경우',c=>{prior(c);c.YARD_OUTS[0].cancelled_at=d;c.YARD_LOTS[0].left_qty=20;},need());
console.log('QA plan13',JSON.stringify({ok,bad}));if(bad)process.exitCode=1;

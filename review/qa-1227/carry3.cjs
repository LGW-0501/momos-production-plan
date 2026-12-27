'use strict';
// node carry3.cjs path/to/index.html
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
  part('function apInputFromAppInner(', 'function apCalc()'),
  part('const yardOutQty =','const yardInQty ='),
  part('const yardLeftOf =','function setYardShelf('),
  'const calc=()=>{const c=DB.tallies.length?planCalc(p,d):{},kg=ndNeedByDate(d).kg[p.bean];',
  'const I=apInputFromAppInner(d,d2), result=AP.plan(I,{});',
  'return [c.ded,c.made0,c.total,kg,result.days[0].sum.pack,result.beans.find(b=>b.bean===p.bean)?.needT]};',
  'const before=calc(); update(DB,YARD_LOTS); JSON.stringify([before,calc()]);'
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
    rpEndOf:()=>null,roastDateValid:()=>false,tallyChOf:t=>t.channel,today:()=>today,tcState:()=>({closed:true}),
    talliesOf:d=>DB.tallies.filter(t=>t.date===d),hasTally:(pid,d)=>DB.tallies.some(t=>t.product_id===pid&&t.date===d),
    tallyProds:()=>[p],beanCfg:()=>({ch_order:[]}),chBucket:c=>c==='일반'?'기타':c,chRank:()=>0,
    isCostcoProd:()=>false,swState:()=>({}),swOn:()=>false,swChOff:()=>false,
    addDaysStr:(d,n)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10),ndIsOff:()=>false,
    qcHoldQty:()=>0,bufEA:()=>0,bufOverride:()=>null,teamWeightEligible:()=>false,teamPlanNeedKg:(p,q)=>p.std_g*q/1000,
    withReserve:f=>f(),automaticGoal:()=>null,autoEA:()=>0,mmsLotCheck:()=>()=>true,incomingNow:()=>({warnings:[],pending:[]}),
    safetyAuto:()=>false,planRows:()=>[],shelfLife:()=>5,errQuiet:e=>{throw e},logLive:l=>l.status!=='void',
    update:()=>{}};
}
function snapshot(c) {
  c.SETTINGS.fin_snap={[d]:{lots:{P:c.YARD_LOTS.map(l=>({id:l.id,mfg:l.mfg_date,in:l.in_date,left:l.left_qty}))},res:{P:c.DB.tallies.filter(t=>t.date===today).reduce((n,t)=>n+t.qty,0)}}};
}
function stock(c,n) {
  c.YARD_LOTS.push({...c.YARD_LOTS[0],id:'old',order_id:'prior',qty:n,left_qty:n});
}
let ok=0,bad=0;
function check(test,setup,expected,changed=expected){
  for (const snap of [false,true]){
    const c=fixture();setup(c);if(snap)snapshot(c);
    const actual=JSON.parse(script.runInNewContext(c,{timeout:2000,contextCodeGeneration:{strings:false,wasm:false}}));
    try{assert.deepEqual(actual,[expected,changed]);ok++;}
    catch(e){bad++;console.error('FAIL',test,snap?'고정':'실시간',JSON.stringify(actual),JSON.stringify([expected,changed]));}
  }
}
const normal=[0,10,20,4,20,4],prior=[10,0,20,4,20,4];
check('내일 지시 10개를 오늘 미리 포장하고 출고장 이동',()=>{},normal);
check('원래 계획일로 이전한 기존 실적',c=>c.DB.orders[0].work_date=today,prior);
check('별도 재고는 지시 실적과 함께 한 번씩 차감',c=>stock(c,5),[5,10,15,3,15,3]);
check('선출고로 잔량만 감소해도 기생산과 중복 금지',c=>c.YARD_LOTS[0].left_qty=4,normal);
check('부분 집계',c=>c.tcState=()=>({closed:false}),normal);
check('네이버 선생산, 일반 20개와 혼합',c=>{
  c.DB.orders[0].channel='네이버';c.DB.tallies[0].qty=20;
  c.DB.tallies.push({...row,date:d,channel:'네이버',qty:10});
},normal);
check('컬리 선생산, 일반 20개와 혼합',c=>{
  c.DB.orders[0].channel='컬리';c.DB.tallies[0].qty=20;
  c.DB.tallies.push({...row,date:d,channel:'컬리',qty:10});
},normal);
check('폐기한 작업지시는 기생산으로 합산 금지',c=>c.DB.orders[0].status='폐기',prior);
check('별도 품목의 기생산 차감 금지',c=>c.DB.orders[0].product_id='other',prior);
check('다른 지시의 재고는 유지',c=>c.YARD_LOTS[0].order_id='other',[10,10,10,2,10,2]);
check('주문 2건의 입고 수량과 실적 중복 금지',c=>{
  c.DB.orders.push({...c.DB.orders[0],id:'B',qty_done:5});c.YARD_LOTS.push({...c.YARD_LOTS[0],id:'L2',order_id:'B',qty:5,left_qty:5});
},[0,15,15,3,15,3]);
check('하나의 지시가 LOT 두 건으로 이동',c=>{
  c.YARD_LOTS[0].qty=c.YARD_LOTS[0].left_qty=6;
  c.YARD_LOTS.push({...c.YARD_LOTS[0],id:'L2',qty:4,left_qty:4});
},normal);
check('같은 수량 유지, 지시 연결만 갱신',c=>{c.YARD_LOTS[0].order_id='other';c.update=(_,lots)=>lots[0].order_id='A';},[10,10,10,2,10,2],normal);
check('같은 수량 유지, 지시일만 변경',c=>{c.update=db=>db.orders[0].work_date=today;},normal,prior);
check('출고장 실사 LOT는 기생산과 독립',c=>{c.YARD_LOTS[0].src='count';c.YARD_LOTS[0].order_id=null;},[10,10,10,2,10,2]);
check('다음 가동일 지시 재고를 앞 날짜에 쓰지 않음',c=>{
  c.DB.orders[0].work_date=d2;c.DB.tallies.push({...row,date:d2,qty:10});
},[0,0,30,6,30,6]);
check('작업일이 바뀌면 지난 작업의 잔량은 공용 재고로 복귀',c=>{
  c.DB.orders[0].work_date=today;c.YARD_LOTS[0].left_qty=4;
},[4,0,26,5.2,26,5.2]);
check('유효 작업지시가 취소된 뒤 같은 수량 재계산',c=>{c.update=db=>db.orders[0].status='폐기';},normal,prior);
check('같은 표시 수량이어도 기생산 없는 작업은 별도 재고',c=>c.DB.orders[0].qty_done=0,prior);
check('품목별 2차 주문을 합쳐도 선생산은 한 번만 적용',c=>c.DB.tallies.push({...row,date:d,qty:20,round:'2차'}),[0,10,40,8,40,8]);
check('미집계 안전재고 검토에서도 기생산 한 번만 적용',c=>{
  c.DB.tallies=[];c.tallyProds=()=>[];c.PRODS=()=>[{...p,safety:30}];c.safetyAuto=()=>true;
},[null,null,null,null,20,4]);
check('전일 예약 4개와 당일 조기 생산 10개를 분리',c=>{
  stock(c,9);c.DB.tallies.push({...row,date:today,qty:4});
  c.update=()=>{};
},[5,10,15,3,15,3]);
console.log('QA carry3',JSON.stringify({ok,bad}));if(bad)process.exitCode=1;

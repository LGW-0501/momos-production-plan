'use strict';
// node plan14.cjs path/to/index.html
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
    reserveLotLedger:()=>[],saveSetting:async()=>({ok:true}),CURRENT_USER:'QA',nowISO:()=>d+'T10:00:00Z'};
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
 if(sent)c.YARD_OUTS.push({...row,id:'d1',at:d+'T09:00:00Z',lot_id:'L',kind:'dispatch',qty:sent,out_date:d});
}
const need=(x=0,t=0,n=x)=>[x,x/5,t,n,t,n];

function two(c,{first=4,sent=4,balance=20}={}){
  prior(c,{sent,stock:first});
  c.YARD_LOTS.push({...c.YARD_LOTS[0],id:'L2',order_id:'old2',qty:balance-first,left_qty:balance-first});
}
for(const n of [1,4,10]){
 check('전일 두 LOT, 첫 묶음 '+n+'개 전량 출고',c=>two(c,{first:n,sent:n}),need());
 check('전일 두 LOT, 첫 묶음 1개 잔여',c=>two(c,{first:n+1,sent:n}),need());
 check('전일 두 LOT, 첫 묶음 소진 후 취소',c=>{
   two(c,{first:n,sent:n});c.update=()=>{c.YARD_OUTS[0].cancelled_at=d+'T11:00:00Z';c.YARD_LOTS[0].left_qty=n;};
 },need());
 check('전일 두 LOT, 소진 전 고정',c=>{
   two(c,{first:n,sent:0});c.update=()=>{c.YARD_OUTS.push({...row,id:'d1',at:d+'T09:00:00Z',lot_id:'L',kind:'dispatch',qty:n,out_date:d});c.YARD_LOTS[0].left_qty=0;};
 },need());
 check('전일 출고 후 전일 잔량을 다시 일부 출고 '+n,c=>{
   prior(c,{sent:n});c.YARD_LOTS[0].qty=25;
   c.YARD_OUTS.push({...row,id:'prev',lot_id:'L',kind:'dispatch',qty:5,out_date:today});
 },need());
}
check('두 LOT에서 4+6개 각 출고',c=>{
 two(c,{first:4,sent:4});c.YARD_LOTS[1].left_qty=10;
 c.YARD_OUTS.push({...row,id:'d2',lot_id:'L2',kind:'dispatch',qty:6,out_date:d});
},need());
check('당일 주문 10, 전일 이월 총 16, 첫 LOT 4개 소진',c=>two(c,{first:4,sent:4,balance:16}),need(4));

// 기준 주문과 재고가 맞지 않거나 이력이 불완전하면 이전의 보수적 예상량을 유지한다.
for (const [name,change] of [
 ['입고 LOT 미조회',c=>c.YARD_LOTS.shift()],
 ['입고 날짜 없음',c=>delete c.YARD_LOTS[0].in_date],
 ['입고 제조일 없음',c=>delete c.YARD_LOTS[0].mfg_date],
 ['입고 제조일 만료',c=>c.YARD_LOTS[0].mfg_date='2025-01-01'],
 ['기존 수량 불일치',c=>c.YARD_LOTS[0].qty=5],
 ['실출고 LOT 대조 실패',c=>c.YARD_OUTS[0].lot_id='unmatched'],
 ['중복 묶음 번호',c=>c.YARD_LOTS.push({...c.YARD_LOTS[0]})],
 ['중복 실출고 번호',c=>{c.YARD_OUTS[0].qty=2;c.YARD_OUTS.push({...c.YARD_OUTS[0]});}],
 ['품목 불일치',c=>c.YARD_LOTS[0].product_id='wrong'],
 ['미지원 입고 구분',c=>c.YARD_LOTS[0].src='unknown'],
 ['선생산 재고 이동 취소',c=>{c.YARD_LOTS[0].shipment_id='cancelled';c.DB.shipments.push({...row,id:'cancelled',order_id:'old',cancelled_at:d});}],
 ['출고일 앞선 입고 없음',c=>c.YARD_LOTS[0].in_date=d2]
])check(name,c=>{two(c);change(c);},need(0,0,4));
for(const kind of ['count','dispatch','use'])check('이전 '+kind+' 차감 5개와 현재 출고 4개',c=>{
 prior(c);c.YARD_LOTS[0].qty=25;
 c.YARD_OUTS.push({...row,id:'old',lot_id:'L',kind,qty:5,out_date:today});
},need());
check('과거 출고 취소분 제외',c=>{
 prior(c);c.YARD_OUTS.push({...row,id:'old',lot_id:'L',kind:'dispatch',qty:5,out_date:today,cancelled_at:d});
},need());
check('전날 미대조 금지',c=>{
 prior(c);c.YARD_LOTS[0].qty=25;
 c.YARD_OUTS.push({...row,id:'old',lot_id:'L',kind:'dispatch',qty:5,out_date:today,cancelled_at:d});
},need(0,0,4));
check('과거 품목 불일치',c=>{
 prior(c);c.YARD_LOTS[0].qty=25;
 c.YARD_OUTS.push({...row,id:'old',lot_id:'L',kind:'dispatch',qty:5,out_date:today,product_id:'Q'});
},need(0,0,4));
check('먼저 소진한 묶음의 고정 이후 부분 취소',c=>{
 two(c);c.YARD_OUTS[0].qty=2;c.YARD_OUTS.push({...c.YARD_OUTS[0],id:'d2'});
 c.update=()=>{c.YARD_OUTS[0].cancelled_at=d+'T11:00:00Z';c.YARD_LOTS[0].left_qty=2;};
},need());
check('시각 없는 취소로 고정 재고를 추가하지 않음',c=>{
 two(c);delete c.YARD_OUTS[0].at;
 c.update=()=>{c.YARD_OUTS[0].cancelled_at=d+'T11:00:00Z';c.YARD_LOTS[0].left_qty=4;};
},need(),need(0,0,4),[true]);
check('고정 이후 입고 취소분은 추가하지 않음',c=>{
 two(c);c.YARD_OUTS[0].at=d+'T10:30:00Z';
 c.update=()=>{c.YARD_OUTS[0].cancelled_at=d+'T11:00:00Z';c.YARD_LOTS[0].left_qty=4;};
},need(),need(0,0,4),[true]);
check('묶음별 전날과 오늘의 수량 대조',c=>{
 two(c);c.YARD_LOTS[0].qty=9;
 c.YARD_OUTS.push({...row,id:'old',lot_id:'L',kind:'dispatch',qty:5,out_date:today});
},need());
console.log('QA plan14',JSON.stringify({ok,bad}));if(bad)process.exitCode=1;

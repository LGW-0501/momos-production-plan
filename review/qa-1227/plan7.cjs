'use strict';
// node plan7.cjs path/to/index.html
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
    return [base.total,kg,packs(actual)[1],packs(review)[1]];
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
// 익일 전체 계획 EA, 준비 kg, 일반 채널 자동 추천, 일반 채널 안전재고 검토

function mixed(c,{initial=10,old=10,newer=10,general=10,costco=10,before='2026-12-25'}={}){
  c.DB.orders=[]; const l=c.YARD_LOTS[0];
  Object.assign(l,{order_id:'old',mfg_date:before,qty:old,left_qty:old});
  c.YARD_LOTS.push({...l,id:'new',mfg_date:today,qty:newer,left_qty:newer});
  c.DB.tallies=[{...row,date:d,qty:initial},{...row,date:d2,qty:general},{...row,date:d2,channel:'코스트코',qty:costco}];
  c.tcState=date=>({closed:date===d});
}
const next=(n,total=n)=>[total,total/5,n,n];

function early(c,{stock=10,costco=10,made=10,assigned='코스트코',general=10}={}){
  mixed(c,{initial:0,old:0,newer:stock,costco,general});
  c.DB.orders.push({...row,id:'Z',channel:assigned,work_date:d2,status:'출고완료',qty_done:made});
  c.YARD_LOTS.push({...c.YARD_LOTS[1],id:'early',order_id:'Z',in_date:d,qty:made,left_qty:made});
}
check('코스트코 우선 채널 기생산10, 일반10, 공용재고10',c=>early(c),next(0));
check('코스트코 우선 채널 기생산7, 일반10, 공용재고10',c=>early(c,{made:7}),next(3));
check('일반 기생산10, 코스트코10, 공용재고10',c=>early(c,{assigned:'일반'}),next(0));
check('일반 기생산10, 코스트코10, 공용재고10, 설정 우선 일반',c=>{early(c,{assigned:'일반'});c.SETTINGS.fin_deduct.order=['기타','코스트코','컬리','네이버'];},next(0));
for(const channel of ['네이버','컬리']){
  check(channel+' 선생산은 공용 재고를 차지하지 않음',c=>{early(c,{assigned:channel});c.DB.tallies[2].channel=channel;},next(0));
}
check('선생산 여분은 타 채널로 임의 전용하지 않음',c=>early(c,{made:14,stock:4}),next(6));
check('출고장 이동일과 계획일이 같은 경우',c=>{early(c);c.YARD_LOTS[2].in_date=d2;},next(0));
check('이동 취소 뒤 기생산 없음',c=>{early(c);c.update=(db,lots)=>{db.orders.length=0;lots.pop();};},next(0),next(10));
check('다른 날짜의 기생산은 중복 예약 해제 금지',c=>{early(c);c.DB.orders[0].work_date='2026-12-31';},next(10));
check('공용 재고 만기 후 차감 불가',c=>{early(c);c.YARD_LOTS[1].mfg_date='2026-12-25';},next(10));
check('일반 최소 잔여일 미달',c=>{early(c);c.SETTINGS.fin_deduct.min={'기타':3};},next(10));
check('코스트코 최소 잔여일 미달',c=>{early(c,{made:7});c.SETTINGS.fin_deduct.min={'코스트코':3};},next(0,3));
check('우선 주문 전체 충족, 당일 만기분과 익일까지 유효한 재고',c=>{
 early(c);c.DB.tallies[0].qty=10;c.YARD_LOTS[0].qty=c.YARD_LOTS[0].left_qty=10;
},next(0));
check('당일 만기분 초과만 차감',c=>{
 early(c);c.DB.tallies[0].qty=10;c.YARD_LOTS[0].qty=c.YARD_LOTS[0].left_qty=7;
},next(3));
check('출고완료 후 일련번호 분할',c=>{
 early(c,{made:4});c.DB.orders.push({...c.DB.orders[0],id:'split',qty_done:6});
 c.YARD_LOTS.push({...c.YARD_LOTS[2],id:'early2',order_id:'split',qty:6,left_qty:6});
},next(0));
check('출고장 이동 LOT 미조회',c=>{early(c);c.YARD_LOTS.pop();},next(0));
check('검수 보류분을 다른 채널로 전용하지 않음',c=>{
 early(c);c.YARD_LOTS.pop();c.DB.orders[0].status='검수완료';c.qcHoldQty=()=>10;
},next(10));
check('이동 수량만 정정한 경우 다시 계산',c=>{
 early(c,{made:7});c.update=db=>db.orders[0].qty_done=4;
},next(3),next(6));
check('이동 채널만 정정한 경우 다시 계산',c=>{
 early(c,{made:7,costco:3,stock:5});c.update=db=>db.orders[0].channel='일반';
},next(5),next(1));
check('익일 집계 잠근 경우',c=>{early(c,{made:5});c.tcState=()=>({closed:true});c.freezeTomorrow=true;},next(5));
check('익일 2차분 추가',c=>{
 early(c,{made:9});c.update=db=>db.tallies.push({...row,date:d2,qty:3,round:'2차',channel:'코스트코'});
},next(1),next(4));
for(const made of [1,6,10,15])for(const stock of [1,6,10,20]){
 const k=Math.max(0,10-made),total=Math.max(0,10+k-stock),general=Math.min(10,total);
 check('우선 채널 선생산 '+made+' 공용재고 '+stock,c=>early(c,{made,stock}),next(general,total));
}
function todayMoved(c,assigned='일반'){
 early(c,{made:10,stock:15,assigned});
 c.DB.orders[0].work_date=d;
 c.DB.tallies=[{...row,date:d,qty:10,channel:assigned},{...row,date:d,qty:5,channel:assigned==='일반'?'코스트코':'일반'},{...row,date:d2,qty:10}];
}
check('당일 일반 완료',c=>todayMoved(c),next(0));
check('당일 코스트코 완료',c=>todayMoved(c,'코스트코'),next(0));
console.log('QA plan7',JSON.stringify({ok,bad}));if(bad)process.exitCode=1;

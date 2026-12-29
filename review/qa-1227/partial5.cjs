'use strict';
// node partial5.cjs path/to/index.html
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
check('당일 만기 10 일반 10, 익일 유효 10 코스트코 10 일반 10',mixed,next(10));
check('당일 만기 10 일반 10, 익일 유효 12 코스트코 7 일반 10',c=>mixed(c,{newer:12,costco:7}),next(5));
check('당일 만기 10 일반 5, 익일 유효 12 코스트코 7 일반 10',c=>mixed(c,{newer:12,costco:7,initial:5}),next(5));
check('당일 만기 10 일반 14, 익일 유효 12 코스트코 7 일반 10',c=>mixed(c,{newer:12,costco:7,initial:14}),next(9));

check('앞선 날짜 주문을 당일 유효분으로 차감 후 익일 재고 고정',c=>{mixed(c);c.freezeTomorrow=true;},next(10));
check('당일 만기 재고 잔량 보호',c=>{mixed(c,{initial:4,newer:15});},next(5));
check('일반 전용 주문 익일 준비',c=>mixed(c,{costco:0}),next(0));
check('당일 만기 재고는 익일 사용 금지',c=>mixed(c,{newer:0}),next(10,20));
check('당일 만기 5개, 후속 코스트코 부족분 별도 생산',c=>mixed(c,{old:5}),next(10,15));
check('만기 지난 LOT 앞선 날짜 주문에도 사용 금지',c=>mixed(c,{before:'2026-12-24'}),next(10,20));
check('만기 기준 미달 주문은 신선 재고 유지',c=>{mixed(c);c.SETTINGS.fin_deduct.min={'기타':1};},next(10,20));
check('제조일 누락은 사용할 수 없음',c=>mixed(c,{before:''}),next(10,20));
check('분할 입력한 채널 수량',c=>{mixed(c,{costco:3});c.DB.tallies.push({...row,date:d2,channel:'코스트코',round:'2차',qty:7});},next(10));
check('익일 마감해도 분배 유지',c=>{mixed(c);c.tcState=()=>({closed:true});},next(10));
check('당일 코스트코 우선 배정',c=>{mixed(c);c.DB.tallies[0].channel='코스트코';},next(10));
check('당일 코스트코 상미 최소일수 미달',c=>{mixed(c);c.DB.tallies[0].channel='코스트코';c.SETTINGS.fin_deduct.min={'코스트코':1};},next(10,20));
for(const ch of ['네이버','컬리']){
  check('별도 채널은 공용 재고 유보 없음 '+ch,c=>{mixed(c);c.DB.tallies[0].channel=ch;},next(10));
  check('익일 별도 채널 재고 비배정 '+ch,c=>{mixed(c);c.DB.tallies[2].channel=ch;},next(0,10));
}
check('당일 미출고와 익일 재고 변경 동시',c=>{mixed(c,{old:5,newer:20});c.update=db=>db.tallies[0].qty=8;},next(5),next(3));

const reserved=new vm.Script([
  part('function tallyByCh(', '/* 지시를 낼 때 채널별로'),
  part('const FIN_KEY =','let FIN_MEMO'),
  part('const yardOutQty =','const yardInQty ='),
  part('const yardLeftOf =','function setYardShelf('),
  'finReservedLive(p.id,d2,finLotsLive(d2)[p.id],p)'
].join('\n'));
function hold(name,update,amount){
 const c=fixture();mixed(c,{old:5,newer:15});update(c);
 try{assert.equal(reserved.runInNewContext(c,{timeout:1000}),amount);ok++;}
 catch(e){bad++;console.error('FAIL',name,e.actual,amount);}
}
// 입고 7개에서 2개가 나가고 5개가 남은 정상 장부와 잔량 갱신이 늦은 장부를 분리한다.
hold('실출고 2개 이후 남은 만기 5개 우선 배정',c=>{
  c.YARD_LOTS[0].qty=7;
  c.YARD_OUTS.push({...row,kind:'dispatch',out_date:d,qty:2,lot_id:'L'});
},3);
hold('입고 5개에 잔량 5개와 실출고 2개가 동시에 보이면 해당 LOT 보류',c=>{
  c.YARD_OUTS.push({...row,kind:'dispatch',out_date:d,qty:2,lot_id:'L'});
},8);
hold('실출고 취소 시 예약 복원',c=>c.YARD_OUTS.push({...row,kind:'dispatch',out_date:d,qty:2,lot_id:'L',cancelled_at:d}),5);
hold('출고와 별도 주문 동시',c=>{c.DB.tallies.push({...row,date:d,qty:2,channel:'컬리'});c.YARD_OUTS.push({...row,kind:'dispatch',out_date:d,qty:2});},5);
hold('어제 미입고였던 당일 입고 재고는 차감 금지',c=>c.YARD_LOTS[0].in_date=d,10);
hold('여러 미출고일에 같은 LOT를 중복 사용하지 않음',c=>{
  c.today=()=>today;c.YARD_LOTS[0].in_date='2026-12-27';c.DB.tallies.push({...row,date:today,qty:4});
},9);
hold('고정 당시 없던 만기 재고 사용 금지',c=>c.SETTINGS.fin_snap={[d]:{lots:{}}},10);
hold('고정 당시보다 늘어난 만기 재고 한도',c=>c.SETTINGS.fin_snap={[d]:{lots:{P:[{id:'L',mfg:'2026-12-25',left:3}]}}},7);
hold('코스트코 전용 SKU는 유효일 제한 없음',c=>c.isCostcoProd=()=>true,10);
console.log('QA partial5',JSON.stringify({ok,bad}));if(bad)process.exitCode=1;

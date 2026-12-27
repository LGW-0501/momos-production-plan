'use strict';
// node carry4.cjs path/to/index.html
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
  part('async function yardMark(', '/* ★ 2026-11-27 품목을 누르면'),
  part('const yardLeftOf =','function setYardShelf('),
  `if (split) {
    yardMark(YARD_LOTS[0].id,4,true);
    YARD_LOTS[1].order_id=null;
  }
  if(snap)finSnapTake(d);
  const calc=()=>{
    const base=planCalc(p,d),kg=ndNeedByDate(d).kg[p.bean];
    const actual=AP.plan(apInputFromApp(d,d2),{}), input=reserveInput(d,d2), review=reserveRun(input,true);
    const packs=r=>r.days.map(x=>x.lines.find(a=>a.ch==="일반")?.pack??0);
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
    rpEndOf:()=>null,roastDateValid:()=>false,tallyChOf:t=>t.channel,today:()=>today,tcState:()=>({closed:true}),
    talliesOf:d=>DB.tallies.filter(t=>t.date===d),hasTally:(pid,d)=>DB.tallies.some(t=>t.product_id===pid&&t.date===d),
    tallyProds:()=>[p],beanCfg:()=>({ch_order:[]}),chBucket:c=>c==='일반'?'기타':c,chRank:()=>0,
    isCostcoProd:()=>false,swState:()=>({}),swOn:()=>false,swChOff:()=>false,
    addDaysStr:(d,n)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10),ndIsOff:()=>false,
    qcHoldQty:()=>0,bufEA:()=>0,bufOverride:()=>null,teamWeightEligible:()=>false,teamPlanNeedKg:(p,q)=>p.std_g*q/1000,
    withReserve:f=>f(),automaticGoal:()=>null,autoEA:()=>0,mmsLotCheck:()=>()=>true,incomingNow:()=>({warnings:[],pending:[]}),
    safetyAuto:()=>false,planRows:()=>[],shelfLife:()=>5,errQuiet:e=>{throw e},logLive:l=>l.status!=='void',
    split:false,rpc:(_,a,local)=>local(),uid:()=>"split",snap:false,update:()=>{},prodById:()=>p,isCostcoOrd:()=>false,batchHolds:()=>({}),bwLockOf:()=>({}),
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
check('선생산 연결 정상',()=>{},plan(20));
check('지시 번호 유실',c=>{c.YARD_LOTS[0].order_id=null;},plan(20));
check('입고 구분 유실',c=>{delete c.YARD_LOTS[0].src;},plan(20));
check('지시 연결이 누락된 채 잔량만 감소',c=>{c.YARD_LOTS[0].order_id=null;c.YARD_LOTS[0].left_qty=4;},plan(20));
check('지시 연결 불명에서 타 지시로 정정',c=>{c.YARD_LOTS[0].order_id=null;c.update=(_,ls)=>ls[0].order_id='other';},plan(20),plan(10));
check('실사 재고는 별도',c=>{c.YARD_LOTS[0].src='count';c.YARD_LOTS[0].order_id=null;},plan(10));
check('다른 입고는 정상 공용',c=>{c.YARD_LOTS[0].order_id='old';},plan(10));
check('출고장 재조회 누락',c=>{c.update=(_,ls)=>ls.length=0;},plan(20));
check('선생산 연결과 별도 재고 모두 고정 후 재조회 누락',c=>{
  c.YARD_LOTS.push({...c.YARD_LOTS[0],id:'old',order_id:'old',qty:5,left_qty:5});c.update=(_,ls)=>ls.length=0;
},plan(15),plan(15),[true]);
check('기존 형식 고정 재고의 연결과 실시간 묶음 미조회',c=>{
  c.update=(_,ls,settings)=>{ls.length=0;const l=settings.fin_snap[d].lots.P[0];delete l.order_id;delete l.src;};
},plan(20),plan(20),[true]);
check('분할 선생산의 일부만 연결 누락',c=>{
  const l=c.YARD_LOTS[0];l.qty=l.left_qty=6;c.YARD_LOTS.push({...l,id:'L2',order_id:null,qty:4,left_qty:4});
},plan(20));
check('선생산을 다 대조한 뒤 별도 미연결분 유지',c=>{
  const l=c.YARD_LOTS[0];c.YARD_LOTS.push({...l,id:'L2',order_id:null,qty:4,left_qty:4});
},plan(16));
check('실제 여유분 분할 뒤 자식 LOT 연결 누락',c=>c.split=true,plan(20));
check('부분 실출고까지 확인된 뒤 미연결 타 재고 유지',c=>{
  const l=c.YARD_LOTS[0];l.left_qty=6;
  c.YARD_OUTS.push({...row,lot_id:l.id,kind:'dispatch',qty:4,out_date:today});
  c.YARD_LOTS.push({...l,id:'other',order_id:null,qty:4,left_qty:4});
},plan(16));
check('취소된 실출고로 분할 잔량을 상쇄하지 않음',c=>{
  c.split=true;c.YARD_OUTS.push({...row,lot_id:'L',kind:'dispatch',qty:4,out_date:today,cancelled_at:today});
},plan(20));
function viaShipment(c,order_id,extra={}){
  Object.assign(c.YARD_LOTS[0],{order_id:null,shipment_id:'S'});
  c.DB.shipments.push({...row,id:'S',order_id,ship_date:today,qty:10,...extra});
}
check('이동 번호만 일치한 선생산',c=>viaShipment(c,'A'),plan(20));
check('선생산 지시와 별도 직출고',c=>viaShipment(c,null),plan(10));
check('다른 작업지시 재고',c=>viaShipment(c,'B'),plan(10));
check('취소된 직출고에 연결된 미대조 재고',c=>viaShipment(c,null,{cancelled_at:today}),plan(20));
check('다른 품목 직출고로 오인하지 않음',c=>viaShipment(c,null,{product_id:'other'}),plan(20));
check('동일 수량 선생산으로 연결 정정',c=>{viaShipment(c,null);c.update=db=>db.shipments[0].order_id='A';},plan(10),plan(20));
check('직출고가 확인된 고정 재고의 실시간 LOT 미조회',c=>{
  viaShipment(c,null);c.update=(_,ls)=>ls.length=0;
},plan(10),plan(10),[true]);
check('직출고, 실사, 지시 누락 선생산이 함께 있는 경우',c=>{
  viaShipment(c,'A');const l=c.YARD_LOTS[0];
  c.YARD_LOTS.push({...l,id:'direct',shipment_id:'S2',qty:4,left_qty:4},{...l,id:'count',src:'count',shipment_id:null,qty:3,left_qty:3});
  c.DB.shipments.push({...row,id:'S2',order_id:null,ship_date:today,qty:4});
},plan(13));
function mixed(c,ch='코스트코',q=7){
  c.DB.orders=[];Object.assign(c.YARD_LOTS[0],{order_id:'old',qty:12,left_qty:12});
  c.DB.tallies=[{...row,date:d,qty:2},{...row,date:d2,qty:10},{...row,date:d2,channel:ch,qty:q}];
  c.tcState=date=>({closed:date===d});
}
const next=n=>[0,0,0,n,0,n];
check('다음날 부분 집계 일반 10 코스트코 7',mixed,next(7));
check('다음날 마감 뒤에도 다른 채널 예약 유지',c=>{mixed(c);c.tcState=()=>({closed:true});},next(7));
check('다음날 여러 차수의 동일 채널',c=>{mixed(c);c.DB.tallies.push({...row,date:d2,channel:'코스트코',qty:2,round:'2차'});},next(9));
check('다음날 예약 초과',c=>mixed(c,'코스트코',15),next(10));
for(const ch of ['네이버','컬리'])check('공용 재고 비배정 '+ch,c=>mixed(c,ch),next(0));
check('같은 품목 예약 채널만 갱신',c=>{mixed(c);c.update=db=>db.tallies[2].channel='네이버';},next(7),next(0));
check('재고 기한 미달로 타 채널 배정 제외',c=>{mixed(c);c.SETTINGS.fin_deduct.min={'코스트코':4};},next(0));
check('오늘과 다음날의 타 채널 배정분 별도 보전',c=>{mixed(c);c.DB.tallies.push({...row,date:d,channel:'코스트코',qty:2});},next(9));
console.log('QA carry4',JSON.stringify({ok,bad}));if(bad)process.exitCode=1;

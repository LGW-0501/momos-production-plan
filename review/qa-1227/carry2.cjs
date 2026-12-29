'use strict';
// node carry2.cjs path/to/index.html
// 가상 자료만 사용해 앱의 입력 변환과 AP 두 경로를 함께 검증한다.
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const html = fs.readFileSync(process.argv[2] || 'index.html','utf8');
function pick(a,b) {
  const i = html.indexOf(a), j = html.indexOf(b,i+a.length);
  assert(i>0 && j>i, a);
  return html.slice(i,j);
}
const app = new vm.Script([
  pick('function planEnded(', 'function planTallyView('),
  pick('const AP_DEFAULTS =','if (typeof module !== "undefined") module.exports = { AP, AP_DEFAULTS };'),
  pick('const finLotIn =','function finLotsLive(')+
  pick('function apInputFromAppInner(', 'function apCalc()'),
  pick('const yardLeftOf =','function setYardShelf('),
  'const I = apInputFromAppInner(dT,dN); I.reserveReview=review;',
  'const before=JSON.stringify(I), R=AP.plan(I,{}), [t,n]=R.days.map(d=>d.lines.find(x=>x.pid==="sku"));',
  'JSON.stringify({qty:[t.finOrd,t.pack,t.carryOut??0,n.finOrd,n.carryUse,n.pack],hold:!!I.yardCarry.sku?.reason,',
  '  warning:R.warn.some(w=>w.d===dN&&w.k==="fin"),stable:JSON.stringify(I)===before&&AP.plan(I,{}).sig===R.sig})'
].join('\n'));
const dT='2026-12-28', dN='2026-12-29', prev='2026-12-27';
const p={id:'sku',name:'검증용 200g',bean:'가상',spec_g:200,channel:'일반',active:true};
const item={product_id:p.id,channel:p.channel};
function fixture(review){
  const DB={beans:[],machines:[],mms:[],shipments:[],orders:[],tallies:[{...item,date:dT,qty:60},{...item,date:dN,qty:12}]};
  return {DB,dT,dN,review,SETTINGS:{},PRODS:()=>[p],prodChan:p=>p.channel,lossPctOf:()=>0,machRule:()=>null,
    rpEndOf:()=>null,roastDateValid:()=>false,tallyChOf:t=>t.channel,today:()=>dT,tcState:()=>({closed:true}),
    addDaysStr:(d,n)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10),ndIsOff:()=>false,
    finSnap:()=>null,finDay:()=>({items:{}}),finLotsLive:()=>({}),finReservedLive:()=>0,finMinOf:()=>0,
    planMadeValid:()=>true,qcHoldQty:()=>0,swOn:()=>true,bufEA:(p,d)=>d===dT?10:0,bufOverride:()=>null,
    mmsLotCheck:()=>()=>true,incomingNow:()=>({warnings:[],pending:[]}),safetyAuto:()=>false,planRows:()=>[],
    YARD_OK:true,YARD_LOTS:[],YARD_OUTS:[],shelfLife:()=>5,errQuiet:e=>{throw e}};
}
function moved(c,id,qty,sent){
  c.DB.orders.push({...item,id,status:'출고완료',work_date:dT,qty_done:qty});
  c.DB.shipments.push({...item,order_id:id,ship_date:dT,qty});
  c.YARD_LOTS.push({...item,id:'lot-'+id,order_id:id,in_date:dT,src:'ship',mfg_date:dT,qty,left_qty:qty-sent});
  if(sent)c.YARD_OUTS.push({...item,lot_id:'lot-'+id,out_date:dT,kind:'dispatch',qty:sent});
}
function pair(c){moved(c,'A',40,38);moved(c,'B',30,22);}
function frozen(c,sent=75,res=0){
  c.bufEA=()=>0;
  const l={id:'old',mfg:prev,in:prev,left:80,res,dl:3};
  c.finSnap=()=>({lots:{sku:[l]},res:{sku:res}});
  c.finDay=()=>({items:{sku:{p,lots:[l]}}});
  c.YARD_LOTS.push({...item,id:l.id,in_date:prev,mfg_date:prev,qty:80,left_qty:80-sent});
  if(sent)c.YARD_OUTS.push({...item,lot_id:l.id,out_date:dT,kind:'dispatch',qty:sent});
}
let ok=0,bad=0;
function check(name,setup,expected,opts={}){
  for(const review of [false,true]){
    const c=fixture(review);
    setup(c);
    const result=JSON.parse(app.runInNewContext(c,{timeout:2000,contextCodeGeneration:{strings:false,wasm:false}}));
    try{
      assert.deepEqual(result.qty,expected);
      for(const [k,v] of Object.entries(opts))assert.equal(result[k],v);
      assert(result.stable);
      ok++;
    }catch(e){bad++;console.error('FAIL',name,review?'안전재고':'자동추천',JSON.stringify(result),'expected',JSON.stringify(expected),JSON.stringify(opts));}
  }
}
const carried=[0,0,10,0,10,2], held=[0,0,0,0,0,12];
check('작업지시 2건, LOT별 부분 출고',pair,carried,{hold:false});
check('정상 추가 출고 5개',c=>{moved(c,'A',40,40);moved(c,'B',30,25);},[0,0,5,0,5,7],{hold:false});
check('이동 취소 기록 제외',c=>{pair(c);c.DB.shipments.push({...c.DB.shipments[0],cancelled_at:dT});},carried,{hold:false});
check('같은 총량, 지시별 이동 수량 교차',c=>{pair(c);c.DB.shipments[0].qty=30;c.DB.shipments[1].qty=40;},held,{hold:true});
check('같은 총량, 다른 작업지시',c=>{pair(c);c.DB.shipments[1].order_id='C';},held,{hold:true});
check('이동 이력 전부 미조회',c=>{pair(c);c.DB.shipments=[];},held,{hold:true});
check('지시 없는 별도 이동 섞임',c=>{pair(c);c.DB.shipments[1].order_id=null;},held,{hold:true});
check('두 작업지시 중 한 건 이중 연결',c=>{pair(c);c.DB.shipments[1].order_id='A';},held,{hold:true});
check('작업지시 중복',c=>{pair(c);c.DB.orders.push({...c.DB.orders[0]});},held,{hold:true});
check('검수 대기분 중복 차감 방지',c=>{
  moved(c,'A',68,60);c.DB.orders.push({...item,id:'B',work_date:dT,status:'생산완료',qty_done:2});
},[0,0,8,0,8,4],{hold:false});
check('고정 80, 당일 60, 실제 75 출고 후 5개만 남음',c=>frozen(c),[60,0,0,5,0,7],{warning:true});
check('실제 전량 출고',c=>frozen(c,80),[60,0,0,0,0,12],{warning:true});
check('당일 미출고 10개는 계속 예약',c=>{frozen(c,50);c.DB.tallies[1].qty=30;},[60,0,0,20,0,10]);
check('당일 주문과 실출고 일치',c=>frozen(c,60),[60,0,0,12,0,0],{warning:false});
check('같은 SKU라도 다른 LOT로 대체 금지',c=>{frozen(c,80);c.YARD_LOTS.push({...c.YARD_LOTS[0],id:'other',left_qty:80});},[60,0,0,0,0,12],{warning:true});
check('당일 고정량 외 추가 배정 금지',c=>{frozen(c,0);c.YARD_LOTS[0].left_qty=120;c.DB.tallies[1].qty=30;},[60,0,0,20,0,10]);
check('동일 LOT 중복 표시 보류',c=>{frozen(c);c.YARD_LOTS.push({...c.YARD_LOTS[0]});},[60,0,0,0,0,12],{warning:true});
check('출고장 조회 실패',c=>{frozen(c);c.YARD_OK=false;},[60,0,0,0,0,12],{warning:true});
check('이미 만료된 LOT 제외',c=>{frozen(c);c.YARD_LOTS[0].mfg_date='2026-12-21';},[60,0,0,0,0,12],{warning:true});
check('당일 목표 고정 유지',c=>{frozen(c);c.bufEA=(p,d)=>d===dT?10:0;},[60,0,0,5,0,7],{warning:true});
check('예약량 10은 기초 재고에서 한 번만 유보',c=>frozen(c,60,10),[60,0,0,10,0,2],{warning:false});
check('복수 LOT와 한 작업지시의 분할 이동',c=>{
  moved(c,'A',70,60);
  c.DB.shipments[0].qty=61;c.DB.shipments.push({...c.DB.shipments[0],qty:9});
  c.YARD_LOTS[0].qty=61;c.YARD_LOTS[0].left_qty=1;
  c.YARD_LOTS.push({...c.YARD_LOTS[0],id:'other',qty:9,left_qty:9});
},carried,{hold:false});
check('혼합 작업지시 중 한 건 이동 취소',c=>{pair(c);c.DB.shipments[0].cancelled_at=dT;},held,{hold:true});
check('예상 이월 중 검수 보류 수량',c=>{
  c.DB.orders.push({...item,id:'A',status:'검수완료',work_date:dT,qty_done:70});
  c.qcHoldQty=()=>4;
},[0,0,6,0,6,6],{hold:false});
check('다음날 주문을 넘는 잔량 중복 차감 금지',c=>{
  frozen(c,75);c.DB.tallies[1].qty=3;
},[60,0,0,3,0,0],{warning:true});
check('전일 완제품과 당일 생산 혼재 시 실물만 차감',c=>{
  frozen(c,75);moved(c,'A',10,5);
},[60,0,0,5,0,7],{warning:true,hold:true});
console.log('QA carry2',JSON.stringify({ok,bad})); if(bad)process.exitCode=1;

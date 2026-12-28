'use strict';
// node recount15.cjs path/to/index.html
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

const at=d+'T11:00:00.120001+00:00';
function replace(c,stock=20,qty=20,sent=0){
 prior(c,{sent,stock});
 c.update=()=>{
  const l=c.YARD_LOTS[0];
  c.YARD_OUTS.push({id:'out',kind:'count',batch_id:'group',at,lot_id:l.id,qty:l.left_qty,
    out_date:d,product_id:p.id,by_name:'test',mfg_date:l.mfg_date,note:'재고 실사 반영 (제조일자별로 다시 넣기 전 정리)'});
  l.left_qty=0;
  c.YARD_LOTS.push({id:'new',src:'count',in_date:d,at,mfg_date:today,product_id:p.id,qty,left_qty:qty,
    by_name:'test',note:'재고 실사 반영 · 제조 '+today});
 };
}
function adjust(c,f){const before=c.update;c.update=()=>{before();f(c.YARD_LOTS[0],c.YARD_LOTS[1],c.YARD_OUTS.find(h=>h.kind==='count'));};}
for(const sent of [0,3,7,10])for(const qty of [10,12,14,18,20,25]){
 const next=Math.min(10,Math.max(0,20-sent-qty));
 for(const snap of [false,true])check('실사 전량교체 '+sent+' / '+qty,c=>replace(c,20,qty,sent),need(),need(next,snap?0:10),[snap]);
}
check('고정하지 않고 실사 후 첫 조회',c=>{replace(c);c.update();c.update=()=>{};},need(0,10));
for(const kind of ['dispatch','use'])check('교체 뒤 '+kind,c=>{
 replace(c);adjust(c,(old,l)=>{l.left_qty-=4;c.YARD_OUTS.push({id:'d2',kind,out_date:d,product_id:p.id,lot_id:l.id,qty:4,at:d+'T12:00:00Z'});});
},need(),need(kind==='dispatch'?0:4,0),[true]);
check('교체 후 당일 만기 수량 제외',c=>{
 replace(c);adjust(c,(old,l)=>{l.qty=l.left_qty=15;c.YARD_LOTS.push({...l,id:'expire',mfg_date:'2026-12-25',qty:5,left_qty:5});});
},need(),need(5,0),[true]);
check('여러 제조일 실사',c=>{
 replace(c);adjust(c,(old,l)=>{l.qty=l.left_qty=13;c.YARD_LOTS.push({...l,id:'split',mfg_date:'2026-12-27',qty:7,left_qty:7});});
},need(),need(),[true]);
for (const [label,change] of [
 ['실사 차감 빠짐',c=>c.YARD_OUTS.length=0],
 ['실사 차감 합계 불일치',(c,l,n,h)=>h.qty--],
 ['다른 처리 시각',(c,l,n,h)=>h.at=d+'T11:00:00.120002+00:00'],
 ['다른 품목',(c,l,n,h)=>h.product_id='other'],
 ['다른 구분',(c,l,n,h)=>h.kind='use'],
 ['차감 취소',(c,l,n,h)=>h.cancelled_at=d],
 ['잘못된 묶음',(c,l,n,h)=>h.lot_id='orphan'],
 ['기록 중복',(c,l,n,h)=>c.YARD_OUTS.push({...h})],
 ['당일 입고 불일치',(c,l,n)=>n.qty++],
 ['다른 작업자',(c,l,n)=>n.by_name='someone'],
 ['다른 입고',(c,l,n)=>n.order_id='other'],
 ['출고장 재조회 실패',c=>c.YARD_OK=false],
 ['오늘 미마감',c=>c.tcState=()=>({closed:false})],
 ['취소된 이동',(c,l)=>{l.shipment_id='t';c.DB.shipments.push({id:'t',product_id:p.id,cancelled_at:d});}],
 ['불완전 제조일',(c,l,n)=>n.mfg_date=''],
 ['상미 만료',(c,l,n)=>n.mfg_date='2026-12-22']
]){
 const c=fixture();c.snap=true;replace(c);adjust(c,(l,n,h)=>change(c,l,n,h));
 const a=JSON.parse(script.runInNewContext(c,{timeout:3000}))[1];
 try{assert.equal(a[3],10);assert.equal(a[5],10);ok++;}catch{console.error('대조 필요',label,a);bad++;}
}
console.log('QA recount15',{ok,bad}); if(bad)process.exitCode=1;

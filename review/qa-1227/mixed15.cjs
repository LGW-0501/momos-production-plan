'use strict';
// node mixed15.cjs path/to/index.html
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
    for(const day of actual.days){
      for(const ch of ['네이버','컬리']){
        const requested=DB.tallies.filter(x=>x.date===day.d&&x.channel===ch).reduce((n,x)=>n+x.qty,0);
        const rec=day.lines.find(x=>x.ch===ch);
        if((rec?.pack||0)!==requested || rec?.finUse || rec?.carryUse)throw Error(ch+' 별도 주문 재고 중복');
      }
    }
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
const combo=(qty,normal=0,ap=normal)=>[qty+normal,(qty+normal)/5,0,ap,0,ap];
const tomorrow=(c,ch='네이버',qty=7,sent=4,stock=20)=>{
 prior(c,{sent,stock});
 c.DB.tallies.push({...row,date:d2,channel:ch,qty});
};
for(const ch of ['네이버','컬리']){
 check('내일 '+ch+' 별도 7건',c=>tomorrow(c,ch),combo(7));
 check('오늘 일반 주문 출고 후 내일 '+ch+' 추가',c=>{prior(c);c.update=db=>db.tallies.push({...row,date:d2,channel:ch,qty:7})},combo(0),combo(7));
}
for(const ch of ['네이버','컬리']){
 for(const sent of [0,1,4,9,10])for(const stock of [16,20,23]){
   const remaining=Math.max(0,20-stock);
   check('당일 출고 '+sent+' 전일 재고 '+stock+' 익일 미마감 '+ch,c=>{
     tomorrow(c,ch,7,sent,stock);c.tcState=date=>({closed:date===d});
   },combo(7,remaining));
 }
 check('익일 '+ch+'와 다른 별도 채널 동시',c=>{
   tomorrow(c,ch);c.DB.tallies.push({...row,date:d2,channel:ch==='네이버'?'컬리':'네이버',qty:3});
 },combo(10));
 check('전일 첫 LOT 전량 출고 후 익일 별도 주문',c=>{
   two(c);c.DB.tallies.push({...row,date:d2,channel:ch,qty:7});
 },combo(7));
 check('당일 일반 출고 취소와 익일 별도 주문',c=>{
   tomorrow(c,ch);c.update=()=>{c.YARD_OUTS[0].cancelled_at=d+'T11:20:00Z';c.YARD_LOTS[0].left_qty=20;};
 },combo(7));
 check('당일 미마감은 기존 보류',c=>{
   tomorrow(c,ch);c.tcState=()=>({closed:false});
 },combo(7,0,4));
 check('당일도 별도 채널 혼합이면 보류',c=>{
   tomorrow(c,ch);c.DB.tallies.push({...row,date:d,channel:ch,qty:7});
 },combo(7,4));
 check('전일 LOT 잔량 불일치 보류',c=>{tomorrow(c,ch);c.YARD_LOTS[0].qty=27;},combo(7,0,4));
 check('오늘 실제 출고 불일치 보류',c=>{tomorrow(c,ch);c.YARD_OUTS[0].lot_id='other';},combo(7,0,4));
}
console.log('QA mixed15' ,JSON.stringify({ok,bad}));if(bad)process.exitCode=1;

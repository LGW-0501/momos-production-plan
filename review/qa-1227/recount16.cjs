'use strict';
// node recount16.cjs path/to/index.html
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
function again(c,qty=16,time=d+'T12:00:00.790001+00:00',mfg=today) {
 const k=c.YARD_OUTS.filter(x=>x.kind==='count').length+1;
 for(const l of c.YARD_LOTS.filter(x=>x.left_qty>0)){
  c.YARD_OUTS.push({id:'out-'+k+'-'+l.id,kind:'count',batch_id:'group-'+k,at:time,lot_id:l.id,qty:l.left_qty,
    out_date:d,product_id:p.id,by_name:'supervisor',mfg_date:l.mfg_date,note:'[검증] · 재고 실사 반영 (제조일자별로 다시 넣기 전 정리)'});
  l.left_qty=0;
 }
 c.YARD_LOTS.push({id:'fresh-'+k,src:'count',in_date:d,at:time,mfg_date:mfg,product_id:p.id,qty,left_qty:qty,
   by_name:'supervisor',note:'[검증] · 재고 실사 반영 · 제조 '+mfg});
}
function repeat(c,last=16){replace(c,20,18);adjust(c,()=>again(c,last));}
for(const snap of [false,true]) check('20→18→16 당일 두 번 실사',c=>repeat(c),need(),need(4,snap?0:10),[snap]);
function take(c,l,qty,kind,stamp,cancelled=false){
 if(!cancelled) l.left_qty-=qty;
 c.YARD_OUTS.push({id:'take'+c.YARD_OUTS.length,kind,out_date:d,product_id:p.id,lot_id:l.id,
   mfg_date:l.mfg_date,qty,at:d+'T'+stamp+':00Z',cancelled_at:cancelled?d+'T14:20:00Z':null});
}
function after(c,f){const before=c.update;c.update=()=>{before();f(c);};}
const clock=d+'T13:05:00Z';
for(const snap of [false,true]){
 const shot=(label,f,expected,first=need())=>check(label,f,first,need(expected,snap?0:10),[snap]);
 for(const sent of [0,1,3,7]) for(const final of [6,10,12,16,18]){
  shot('당일 출고 '+sent+'개, 이후 실사 2회 '+final,c=>{
   replace(c,20,19,sent);adjust(c,()=>again(c,final,undefined,'2026-12-27'));
  },Math.min(10,Math.max(0,20-final-sent)));
 }
 for(const kind of ['dispatch','use']){
  shot('중간 '+kind,c=>{replace(c,20,18);adjust(c,(old,l)=>{take(c,l,3,kind,'11:35');again(c,14);});},kind==='dispatch'?3:6);
  shot('마지막 '+kind,c=>{repeat(c);after(c,()=>take(c,c.YARD_LOTS[2],4,kind,'12:45'));},kind==='dispatch'?4:8);
  shot('중간 취소 '+kind,c=>{replace(c,20,18);adjust(c,(old,l)=>{take(c,l,3,kind,'11:35',true);again(c,14);});},6);
 }
 shot('반복 3회',c=>{repeat(c);after(c,()=>again(c,13,clock));},7);
 shot('처리 시각과 다른 조회 순서',c=>{repeat(c);after(c,()=>{c.YARD_LOTS.reverse();c.YARD_OUTS.reverse();});},4);
 shot('중간 제조일 2개',c=>{replace(c,20,18);adjust(c,(old,l)=>{
  l.qty=l.left_qty=13;c.YARD_LOTS.push({...l,id:'split',mfg_date:'2026-12-27',qty:5,left_qty:5});again(c,15);
 });},5);
 shot('중간 제조일 일부 소진',c=>{replace(c,20,18);adjust(c,(old,l)=>{
  l.qty=l.left_qty=13;const exhausted={...l,id:'split',mfg_date:'2026-12-27',qty:5,left_qty:5};c.YARD_LOTS.push(exhausted);
  take(c,exhausted,5,'dispatch','11:45');again(c,12);
 });},3);
 shot('마지막 제조일 2개',c=>{repeat(c);after(c,()=>{
  const l=c.YARD_LOTS[2];l.qty=l.left_qty=11;c.YARD_LOTS.push({...l,id:'split',mfg_date:'2026-12-27',qty:5,left_qty:5});
 });},4);
 shot('당일 만기분은 익일 사용 불가',c=>{repeat(c);after(c,()=>{
  const l=c.YARD_LOTS[2];l.qty=l.left_qty=13;c.YARD_LOTS.push({...l,id:'expire',mfg_date:'2026-12-25',qty:3,left_qty:3});
 });},7);
 shot('익일 만기분은 잔여일 미달 시 제외',c=>{repeat(c);c.SETTINGS.fin_deduct.min={'기타':1};
  after(c,()=>{c.YARD_LOTS[2].mfg_date='2026-12-26';});},10);
 shot('첫 교체와 두 번째 사이 실출고, 최종 사용',c=>{replace(c,20,18);adjust(c,(old,l)=>{
  take(c,l,3,'dispatch','11:15');again(c,14);take(c,c.YARD_LOTS[2],1,'use','13:30');
 });},4);
}
for(const ch of ['네이버','컬리'])check('익일 별도 주문 추가 '+ch,c=>{
 repeat(c);c.DB.tallies.push({...row,date:d2,channel:ch,qty:7});
},[7,1.4,0,0,0,0],[11,2.2,0,4,0,4],[true]);
for(const [name,change] of [
 ['두 번째 정리 차감 없음', c=>c.YARD_OUTS.pop()],
 ['첫 정리 차감 없음', c=>c.YARD_OUTS.shift()],
 ['두 번째 차감 취소', (c,h)=>h.cancelled_at=clock],
 ['중간 초기량 불일치', (c,h,l)=>l.qty--],
 ['마지막 잔량 불일치',(c,h,l,n)=>n.left_qty--],
 ['중간 잔량 재사용',(c,h,l)=>{l.left_qty=1;h.qty--;}],
 ['두 번째 정리 건 중복',(c,h)=>c.YARD_OUTS.push({...h})],
 ['중간 제조일 불일치',(c,h)=>h.mfg_date='2026-12-25'],
 ['제조일 누락',(c,h,l)=>l.mfg_date=null],
 ['두 번째 처리 작업자 다름',(c,h)=>h.by_name='other'],
 ['전량 실사 기록 아닌 경우',(c,h)=>h.note='수량 조정'],
 ['동일 묶음 번호 재사용',(c,h)=>h.batch_id='group'],
 ['정리 시각 누락',(c,h)=>delete h.at],
 ['입고와 정리 시각 불일치',(c,h,l,n)=>n.at=clock],
 ['정리 시각 역전',(c,h,l,n)=>h.at=n.at=d+'T10:05:00Z'],
 ['시각 분해능 부족',(c,h,l,n)=>h.at=n.at=d+'T11:00:00.120002+00:00'],
 ['별개 입고 혼합',(c,h,l,n)=>c.YARD_LOTS.push({...n,id:'unlinked',at:clock})],
 ['별개 출고장 이동분 혼합',(c,h,l,n)=>n.shipment_id='unknown'],
 ['중간 LOT 소진 뒤 출고 시각',(c,h,l)=>{h.qty-=2;l.left_qty+=2;take(c,l,2,'dispatch','12:10');}],
 ['중간 LOT 입고 전 출고 시각',(c,h,l)=>{h.qty-=2;l.left_qty+=2;take(c,l,2,'dispatch','10:10');}],
 ['중간 출고 시각 누락',(c,h,l)=>{h.qty-=2;l.left_qty+=2;take(c,l,2,'dispatch','11:10');delete c.YARD_OUTS[2].at;}],
 ['중간 입고 삭제',c=>c.YARD_LOTS.splice(1,1)],
 ['중간 입고 중복',(c,h,l)=>c.YARD_LOTS.push({...l})],
 ['실사 수량과 주문 집계 미대조', c=>c.tcState=()=>({closed:false})],
 ['당일 혼합 마감 보류',c=>c.DB.tallies.push({...row,date:d,channel:'컬리',qty:1})],
 ['제조일 상미 초과',(c,h,l,n)=>n.mfg_date='2026-12-23'],
 ['당일 확정 자료 재조회 실패',c=>c.YARD_OK=false],
 ['기존 전일 묶음 제외',c=>{c.YARD_LOTS[0].shipment_id='old';c.DB.shipments.push({id:'old',product_id:p.id,cancelled_at:clock});}],
 ['독립적인 실사 증가',c=>{c.YARD_LOTS[1].at=clock;}]
]){
 const c=fixture();c.snap=true;repeat(c);
 after(c,()=>change(c,c.YARD_OUTS[1],c.YARD_LOTS[1],c.YARD_LOTS[2]));
 const result=JSON.parse(script.runInNewContext(c,{timeout:3000}))[1];
 try{assert.equal(result[3],10);assert.equal(result[5],10);ok++;}catch(e){console.error('대조 보류 오류',name,result);bad++;}
}
check('익일 고정분 유지',c=>{repeat(c);c.freezeTomorrow=true;},need(),need(0,0,10),[true]);
console.log('QA recount16',{ok,bad}); if(bad)process.exitCode=1;

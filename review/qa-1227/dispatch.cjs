'use strict';
// QA-1227-06 | 가상 작업지시, 출고장 이동, LOT, 출고 확정으로 실제 입력 변환과 자동계획을 함께 실행한다.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
const pick=(a,b)=>{let i=html.indexOf(a),j=html.indexOf(b,i);assert(i>0&&j>i);return html.slice(i,j)};
const source=pick('function planEnded(', 'function planTallyView(')+pick('const AP_DEFAULTS =','\n})();')+'\n})();\n'+pick('const finLotIn =','function finLotsLive(')+
  pick('function apInputFromAppInner(', 'function apCalc()')
  +pick('const yardOutQty =','const yardInQty =')+pick('const yardLeftOf =','function setYardShelf(')
  +'\nconst input=apInputFromAppInner(dT,dN), result=AP.plan(input,{}), x=result.days[0].lines.find(x=>x.ch==="일반");'
  +'[x.shipped,yardOutQty("sku",dT),x.carryOut,result.days[1].sum.pack,x.carryQc,result.warn.some(w=>w.t.includes("차감 보류")),result.days[1].lines[0].carryQc]';
const dT='2026-12-28',dN='2026-12-29',p={id:'sku',name:'가상품목',bean:'가상',spec_g:200,active:true,channel:'일반'};
function run({sent=60,moved=70,change=()=>{},goal=10,order=60}={}) {
  const row={product_id:p.id,channel:p.channel};
  const DB={beans:[],machines:[],mms:[],orders:[{...row,id:'qa',status:'출고완료',work_date:dT,qty_done:70}],
    tallies:[{...row,date:dT,qty:order},{...row,date:dN,qty:12}],shipments:[{...row,ship_date:dT,order_id:'qa',qty:moved}]};
  const ctx={dT,dN,DB,SETTINGS:{},PRODS:()=>[p],prodChan:x=>x.channel,lossPctOf:()=>0,machRule:()=>null,rpEndOf:()=>null,
    roastDateValid:()=>false,tallyChOf:t=>t.channel,addDaysStr:(d,n)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10),
    tcState:()=>({closed:true}),ndIsOff:()=>false,finSnap:()=>null,finDay:()=>({items:{}}),finLotsLive:()=>({}),finReservedLive:()=>0,
    planMadeValid:()=>true,qcHoldQty:()=>0,swOn:()=>true,bufEA:(p,d)=>d===dT?goal:0,mmsLotCheck:()=>()=>true,today:()=>dT,
    incomingNow:()=>({warnings:[],pending:[]}),bufOverride:()=>null,finMinOf:()=>0,safetyAuto:()=>false,planRows:()=>[],errQuiet:e=>{throw e},
    YARD_OK:true,shelfLife:()=>5,YARD_LOTS:[{product_id:p.id,order_id:'qa',id:'lot',in_date:dT,src:'ship',mfg_date:dT,qty:70,left_qty:70-sent}],
    YARD_OUTS:[{product_id:p.id,out_date:dT,lot_id:'lot',qty:sent,kind:'dispatch'},
      {product_id:p.id,out_date:dT,lot_id:'lot',qty:3,kind:'dispatch',cancelled_at:'test'},
      {product_id:p.id,out_date:dT,qty:3,kind:'count'},{product_id:'unrelated',out_date:dT,qty:5,kind:'dispatch'}]};
  change(ctx);
  return Array.from(vm.runInNewContext(source,ctx,{timeout:2000,contextCodeGeneration:{strings:false,wasm:false}}));
}
let ok=0,bad=0;
function verify(label,opts,expected,hold=false){
  const r=run(opts);
  try {
    assert.deepEqual(r.slice(0,4),expected);
    assert.equal(r[5],hold);
    if(hold){assert.match(r[4],/차감 보류/);assert.match(r[6],/차감 보류/);}
    else assert.match(r[4],/실출고 [0-9]+개/);
    ok++;
  } catch(e){bad++; console.log('FAIL',label,JSON.stringify(r.slice(0,4)),JSON.stringify(expected),String(r[4]));}
}
verify('이동 70, 출고 60, 내일 12',{},[60,60,10,2]);
verify('추가 출고 5, 한 번만 차감',{sent:65},[65,65,5,7]);
verify('오늘 주문 중 미출고 5개 유보',{sent:55},[55,55,10,2]);
verify('전량 출고',{sent:70},[70,70,0,12]);
verify('이미 차감한 잔량에 초과 출고 이중 차감 금지',{sent:65,goal:5},[65,65,5,7]);
verify('실출고 이력 없음',{sent:0,change:c=>c.YARD_OUTS.shift()},[0,0,10,2]);
verify('오늘 상미 종료',{change:c=>c.YARD_LOTS[0].mfg_date='2026-12-24'},[60,60,0,12]);
verify('다음날 상미 마지막 날',{change:c=>c.YARD_LOTS[0].mfg_date='2026-12-25'},[60,60,10,2]);
verify('채널 최소 잔여일',{change:c=>{c.YARD_LOTS[0].mfg_date='2026-12-25';c.finMinOf=()=>1;}},[60,60,0,12]);
verify('여러 LOT 중 적격 4개',{change:c=>{const a=c.YARD_LOTS[0];a.qty=64;a.left_qty=4;c.YARD_LOTS.push({...a,id:'lot2',qty:6,left_qty:6,mfg_date:'2026-12-24'});}},[60,60,4,8]);
for(const [label,change] of [
  ['출고장 미조회',c=>c.YARD_OK=false],
  ['집계 미마감',c=>c.tcState=()=>({closed:false})],
  ['누락된 LOT',c=>c.YARD_LOTS=[]],
  ['다른 주문의 LOT',c=>c.YARD_LOTS[0].order_id='other'],
  ['잔량 불일치',c=>c.YARD_LOTS[0].left_qty=11],
  ['다른 LOT 출고',c=>c.YARD_OUTS[0].lot_id='other'],
  ['다중 채널',c=>c.DB.tallies.push({...c.DB.tallies[0],channel:'컬리',qty:10})],
  ['이동 수량 불일치',c=>c.DB.shipments[0].qty=90],
  ['전일 재고 혼합',c=>c.finLotsLive=()=>({sku:[{id:'prev',left:2,mfg:dT}]})]
]) verify(label,{change},[null,60,0,12],true);
function mixed(n,status='생산완료'){
  return c=>{
    c.DB.orders[0].qty_done-=n;
    c.DB.orders.push({...c.DB.orders[0],id:'other-work',qty_done:n,status});
    c.DB.shipments[0].qty-=n;
    c.YARD_LOTS[0].qty-=n;
    c.YARD_LOTS[0].left_qty-=n;
  };
}
verify('이동 68, 검수대기 2, 실출고 60',{change:mixed(2)},[60,60,8,4]);
verify('이동 68, 검수대기 2, 실출고 65',{sent:65,change:mixed(2)},[65,65,3,9]);
verify('이동 60, 검수대기 10, 실출고 60',{change:mixed(10)},[60,60,0,12]);
verify('이동 68, 생산중 2, 실출고 60',{change:mixed(2,'생산중')},[60,60,8,4]);
verify('동일 작업지시 상태 중복은 자동 차감 보류',{change:c=>{mixed(2)(c);c.DB.orders[1].id='qa';}},[null,60,0,12],true);
verify('검수 대기 작업지시가 섞여도 상미 종료 잔량은 제외',{change:c=>{mixed(2)(c);c.YARD_LOTS[0].mfg_date='2026-12-24';}},[60,60,0,12]);
for (const kind of ['use','count']) {
  const cut=(qty,left,cancelled_at=null)=>c=>{
    c.YARD_LOTS[0].left_qty=left;
    c.YARD_OUTS.push({...c.YARD_OUTS[0],id:'debit',kind,qty,cancelled_at});
  };
  verify(kind+' 전량 차감 후 잔량 갱신 지연',{change:cut(10,10)},[null,60,0,12],true);
  verify(kind+' 부분 차감은 실출고에서 제외',{change:cut(4,6)},[60,60,6,6]);
  verify(kind+' 차감 취소',{change:cut(10,10,'취소')},[60,60,10,2]);
}
console.log('QA-1227-06',JSON.stringify({ok,bad}));
if(bad)process.exitCode=1;

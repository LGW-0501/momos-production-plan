'use strict';
// Isolated app, AP, safety-stock ledger and output rendering. All orders, quantities and lots are synthetic.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(process.argv[2]||'index.html','utf8');
function cut(a,b){
  const from=src.indexOf(a),to=src.indexOf(b,from+a.length);
  assert(from>0&&to>from,a);return src.slice(from,to);
}
const test=new vm.Script([
  cut('const planMadeValid =','function planTallyView('),
  cut('const AP_DEFAULTS =','if (typeof module !== "undefined") module.exports = { AP, AP_DEFAULTS };'),
  cut('const finLotIn =','function finLotsLive('),
  cut('function apInputFromAppInner(', 'function apCalc()'),
  cut('const yardLeftOf =','function setYardShelf('),
  cut('const BW_SEARCH_MAX =','function bwMachSplit('),
  cut('function reserveLotLedger(', 'function reserveInput('),
  cut('function reserveReviewHTML(', 'const reserveStyle='),
  cut('function apPanelHTML(){','function renderApPanel('),
  `const I=apInputFromAppInner(dT,dN),before=JSON.stringify(I),R=review?reserveRun(I,true):AP.plan(I,{});
   const [t,n]=R.days.map(d=>d.lines.find(x=>x.pid==='sku'&&x.ch==='일반'));
   const apCalc=()=>R,AP_OPEN=false;let AP_DAY=0;
   const first=review?reserveReviewHTML(R,false):apPanelHTML();AP_DAY=1;
   const next=review?reserveReviewHTML(R,true):apPanelHTML();
   if (R.days[0].sum.carry !== (t.carryOut || 0) || R.days[1].sum.carry !== n.carryUse)
     throw Error('carry total differs from displayed row');
   const again=review?reserveRun(I,true):AP.plan(I,{});
   JSON.stringify({used:n.carryUse,conditional:n.carryIf,pack:n.pack,kg:R.beans[0].needN,
     bags:R.mats[0].need[1],ledger:review?R.ledger[0].days[1].required:null,
     conservative:R.days[1].sum.packCons,partial:!n.closed&&n.exp==null,
     stable:before===JSON.stringify(I)&&R.sig===again.sig,show:/실제 이월/.test(first)&&/실제 이월/.test(next),
     mixed:/예상 이월|조건부/.test(next)})`
].join('\n'));
const dT='2026-12-28',dN='2026-12-29';
const p={id:'sku',name:'가상 200g',bean:'가상',spec_g:200,channel:'일반',active:true,line:'싱글'};
const item={product_id:p.id,channel:'일반'};
function fixture(review,target,sent,demand){
  const DB={beans:[],products:[p],machines:[],mms:[],materials:[{id:'bag',name:'가상 봉투',stock:500}],
    bom:[{product_id:p.id,material_id:'bag',qty:1}],shipments:[{...item,id:'tx',order_id:'A',ship_date:dT,qty:70}],
    orders:[{...item,id:'A',work_date:dT,status:'출고완료',qty_plan:100,qty_done:70}],
    tallies:[{...item,date:dT,qty:60},{...item,date:dN,qty:demand}]};
  const YARD_LOTS=[{...item,id:'L',order_id:'A',shipment_id:'tx',in_date:dT,src:'ship',mfg_date:dT,qty:70,left_qty:70-sent,serial:'sample'}];
  const YARD_OUTS=sent?[{...item,id:'X',lot_id:'L',out_date:dT,kind:'dispatch',mfg_date:dT,qty:sent,serial:'sample'}]:[];
  return {DB,YARD_LOTS,YARD_OUTS,dT,dN,review,SETTINGS:{},PRODS:()=>[p],prodChan:p=>p.channel,lossPctOf:()=>0,
    machRule:()=>null,rpEndOf:()=>null,roastDateValid:()=>false,tallyChOf:t=>t.channel,today:()=>dT,
    tcState:()=>({closed:true}),addDaysStr:(d,n)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10),
    ndIsOff:()=>false,finSnap:()=>null,finDay:()=>({items:{}}),finLotsLive:()=>({}),finReservedLive:()=>0,finMinOf:()=>0,
    qcHoldQty:()=>0,swOn:()=>true,bufEA:()=>0,bufOverride:(p,d)=>d===dT?target:0,
    mmsLotCheck:()=>()=>true,incomingNow:()=>({warnings:[],pending:[]}),safetyAuto:()=>false,planRows:()=>[],
    YARD_OK:true,shelfLife:()=>5,errQuiet:e=>{throw e},BW_EPS:0.0005,r3:n=>Math.round(n*1000)/1000,
    can:()=>true,fsCanReview:()=>false,fmt:String,xh:String,tpCompare:()=>''};
}
let ok=0,failed=0;
function check(label,setup,expected,{target=0,sent=60,demand=12,conditional=0,partial=false,extra=0,prior=0}={}){
  for(const review of [false,true]){
    const c=fixture(review,target,sent,demand);if(setup)setup(c);
    const rows=()=>JSON.stringify([c.DB,c.YARD_LOTS,c.YARD_OUTS]);const start=rows();
    try {
      const r=JSON.parse(test.runInNewContext(c,{timeout:3000,contextCodeGeneration:{strings:false,wasm:false}}));
      const total=expected+conditional,cons=demand-expected-prior+(review?0:extra);
      assert.deepEqual([r.used,r.pack,r.conditional,r.conservative,r.kg,r.bags,r.ledger],
        [total,demand-total-prior,conditional,cons,cons/5,cons,review?cons/5:null]);
      assert.equal(r.partial,partial);assert(r.stable);assert.equal(rows(),start);
      if(expected>0)assert(r.show,'actual carry not shown on both dates');
      if(conditional>0)assert(r.mixed,'conditional carry not identified');
      ok++;
    } catch(e){failed++;if(failed<=10)console.error('FAIL',label,review,e.message);}
  }
}
for(const target of [0,null,5,10,20,40])for(const sent of [0,43,59,60,64,70])for(const demand of [3,12,28]){
  check('planned 100, finished 70, shipped '+sent+', goal '+target+', next '+demand,null,
    Math.min(demand,70-Math.max(60,sent)),{target,sent,demand});
}
check('today open',c=>c.tcState=d=>({closed:d!==dT}),0);
check('tomorrow partially aggregated',c=>c.tcState=d=>({closed:d===dT}),10,{partial:true});
check('expired tomorrow',c=>c.shelfLife=()=>1,0,{target:10});
check('channel needs one more day',c=>c.finMinOf=()=>4,0);
check('missing manufacture date',c=>delete c.YARD_LOTS[0].mfg_date,0);
check('declined transfer',c=>c.DB.shipments[0].cancelled_at=dT,0,{target:10});
check('wrong originating order',c=>c.DB.shipments[0].order_id='other',0);
check('already shipped cancelled shipment mismatch',c=>c.YARD_OUTS[0].cancelled_at=dT,0);
check('cancelled dispatch correctly restored',c=>{c.YARD_OUTS[0].cancelled_at=dT;c.YARD_LOTS[0].left_qty=70;},10);
check('count deduction',c=>{c.YARD_LOTS[0].left_qty=8;c.YARD_OUTS.push({...c.YARD_OUTS[0],id:'Y',kind:'count',qty:2});},8);
check('usage deduction',c=>{c.YARD_LOTS[0].left_qty=6;c.YARD_OUTS.push({...c.YARD_OUTS[0],id:'Y',kind:'use',qty:4});},6);
check('QC waiting for another order',c=>c.DB.orders.push({...c.DB.orders[0],status:'생산완료',id:'B',qty_done:5}),10);
check('held for QC',c=>{c.DB.orders[0].status='검수완료';c.qcHoldQty=()=>10;},0,{target:10});
check('out-of-sync lot',c=>c.YARD_LOTS[0].left_qty=12,0);
check('wrong manufacture date',c=>c.YARD_OUTS[0].mfg_date='2026-12-27',0);
check('wrong serial',c=>c.YARD_OUTS[0].serial='other',0);
check('duplicate dispatch id',c=>{c.YARD_OUTS[0].qty=30;c.YARD_OUTS.push({...c.YARD_OUTS[0]});},0);
check('duplicated order',c=>c.DB.orders.push({...c.DB.orders[0]}),0);
check('missing yard refresh',c=>c.YARD_OK=false,0);
for(const channel of ['네이버','컬리','코스트코'])for(const date of [dT,dN])
  check('channel requires confirmation '+channel+date,c=>c.DB.tallies.push({...item,date,channel,qty:3}),0,{extra:date===dN?3:0});
check('tomorrow includes reserved quantity already made',c=>c.DB.orders.push({...item,id:'N',work_date:dN,status:'검수완료',qty_done:5}),7,{prior:5});
check('intervening reservation',c=>{
  c.dN='2026-12-30';c.DB.tallies[1].date=c.dN;
  c.DB.tallies.push({...item,date:dN,qty:6});
},0);
check('planned plus physical stock' ,c=>{
  c.DB.mms=[{id:'m',bean:p.bean,roast_date:dT,stock_kg:2}];c.isHeld=()=>false;
  c.daysLeftOn=(r,d)=>Math.round((Date.parse(dN)-Date.parse(d))/86400000);
  c.DB.machines=[{id:'M',name:'수동',start:'08:00'}];c.machKind=()=> '수동';c.effSpeed=()=>600;c.machHours=()=>8;
},10,{target:20,demand:28,conditional:10});
console.log('AP actual carry',JSON.stringify({ok,failed}));if(failed)process.exitCode=1;

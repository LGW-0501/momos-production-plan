'use strict';
// Real tally renderers and exports. Only synthetic fixtures are loaded in an offline VM.
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const code=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b='\n'){const i=code.indexOf(a),j=code.indexOf(b,i+a.length);assert(i>0&&j>i,a);return code.slice(i,j);}
const script=new vm.Script([
  part('const beanNrm ='),part('const PRODS ='),part('const prodById ='),part('const tallyRank ='),
  part('const talliesOf =','const hasTally  ='),part('const planMadeValid =','const minEa ='),
  part('function roastRows(){','function reserveShell('),
  part('const tallyQText =','/* ══ 분쇄 집계'),part('function csvTally(','/* ── 간단히 보기'),
  part('function planOrderDiff(', '\n}')+'\n}',
  part('function fsBuild(d, rows, pool){','  /* ★ 후속(66) — 채널별 미발행')+'return A;}',
  part('function tp4Sync(', 'function tp4Row('),
  'Object.assign(globalThis,{planRows,planEA})'
].join('\n'));
const D='2026-01-05',past='2026-01-04',future='2026-01-06';
const product=(id,extra={})=>({id,name:'QA-'+id,bean:id,code:'SKU-'+id,...extra});
function run(compact,products,beans=[],day=D,sale={}){
  const input=products.map((p,i)=>({id:'t'+p.id,product_id:p.id,date:day,qty:i+2,round:i?'2차':'1차',product_name:p.name}));
  const DB={products,beans,orders:[],tallies:input,mms:[{stock_kg:1}]};
  const summary={},body={},box={dataset:{},hidden:true,querySelector:k=>k==='div'?body:summary};
  const nodes={tp4Home:{dataset:{},querySelectorAll:()=>[],replaceChildren:()=>{}},planExcluded:box,tallyTbl:{},tallyLog:{},tallySum:{},tallyRoundBtn:{}};
  const out={},csv=[],zero=()=>0,none=()=>'',yes=()=>true;
  const c={DB,SHOWN:{},SEL:{tallies:new Set(input.map(x=>x.id))},SORT_COLS:{},CHANNELS:['일반'],reserveFrame:{},
    isManager:yes,teamCheckProducts:none,allocationNotice:none,reserveStyle:'',reserveShell:none,
    beanPlanKg:zero,teamWeightEligible:()=>false,ordOpenMap:()=>({}),
    ordsOf:()=>DB.orders,swChOff:()=>false,isCostcoOrd:()=>false,orderChannelReview:()=>new Map(),swOn:yes,
    today:()=>D,tallyDay:()=>day,rpEndOf:b=>sale[b]||'',isCompact:()=>compact,$:k=>nodes[k],
    tbl:(id,head,rows,foot)=>{out[id]={rows,foot,head}},fmt:String,fmtTime:none,tallyChOf:()=>'일반',chName:String,
    xh:x=>String(x).replaceAll('<','&lt;'),bufToday:()=>({}),bufOverride:()=>null,bufEA:zero,bufBase:zero,
    beanStateText:none,beanLive:yes,selBar:none,selBox:none,selAllBox:none,grindRounds:()=>[],
    codeOrd:String,natCmp:(a,b)=>a.localeCompare(b),can:yes,safetyAuto:()=>false,tallyByCh:()=>({}),
    tallyRoundOpts:none,sorted:(k,v)=>v,withReserve:f=>f(),csv:(name,head,rows)=>csv.push({head,rows}),
    planCalc:p=>({total:input.find(t=>t.product_id===p.id)?.qty||0,buf:0,loss:0})};
  script.runInNewContext(c);
  const initial=JSON.stringify(DB);
  c.renderTally();c.csvTally();c.csvTally(true);
  assert.equal(JSON.stringify(DB),initial);
  return {c,DB,out,nodes,box,summary,body,csv};
}
let pass=0,fail=0;
function test(name,f){try{f();pass++}catch(e){fail++;if(fail<3)console.log(name,e.stack.slice(0,360))}}
for(const compact of [true,false]){
 const A=product('live'),B=product('closed',{off:true});
 for(const [name,p,beans,day,hidden,sale] of [
   ['disabled',B,[],D,true],['not active',product('b',{active:false}),[],D,true],
   ['master date',product('b'),[{name:'b',end_date:past}],D,true],
   ['today end',product('b'),[{name:'b',end_date:D}],D,true],
   ['future',product('b'),[{name:'b',end_date:future}],D,false],
   ['scheduled',product('b'),[{name:'b',end_date:future}],future,true],
   ['archive',B,[],past,false],['old master',product('b'),[{name:'b',end_date:D}],past,false],
   ['unlinked',product('b'),[{name:'b2',end_date:D}],D,false],
   ['linked',product('b',{bean_id:'old'}),[{id:'old',name:'prior',end_date:past}],D,true],
   ['normalized',product('b',{bean:'가 나'}),[{name:'가나',end_date:D}],D,true],
   ['blank',product('b'),[{name:'b',end_date:'-'}],D,false],
   ['sales cutoff',product('b'),[],D,true,{b:past}],['last sale day',product('b'),[],D,false,{b:D}],
   ['product cutoff',product('b',{until:past}),[],D,true],['unrelated active 20g',product('20g',{spec_g:20}),[],D,false]
 ])test(name,()=>{
   const x=run(compact,[A,p],beans,day,sale), n=hidden?1:2;
   assert.equal(x.out.tallyTbl.rows.length,n);assert.equal(x.out.tallyLog.rows.length,n);
   assert.equal(x.csv[0].rows.length,n);assert.equal(x.csv[1].rows.length,2);
   assert.equal(x.c.SHOWN.tallies.length,n);assert.equal(x.c.SEL.tallies.size,n);
   assert.equal(x.nodes.tallySum.innerHTML.includes('합계 '+(hidden?2:5)+'EA'),true);
   assert.equal(x.box.hidden,!hidden);
   if(hidden){
     assert(!x.out.tallyTbl.rows.join('').includes(p.name));
     assert(!x.out.tallyLog.rows.join('').includes(p.name));
     assert(x.summary.textContent.includes('1종 · 3개'));assert(x.body.innerHTML.includes(p.name));
     assert(!/<input|<select|delTally/.test(x.body.innerHTML));
     assert(!x.csv[0].head.includes('2차'));assert(x.csv[1].head.includes('2차'));
     x.c.planEA[p.id]=40;
     assert.equal(x.c.planRows().length,1);assert.equal(x.c.roastRows().length,1);
     x.DB.orders.push({id:'open',work_date:D,product_id:p.id,qty_plan:7,status:'대기'});
     const diff=x.c.planOrderDiff(day);assert.equal(diff.gone.length,0);assert.equal(diff.changed.length,0);
   }
   if(name==='archive')assert(x.out.tallyLog.rows.join('').includes(p.name));
 });
 test('front page totals and rows',()=>{
    const p=product('hidden',{off:true}), m=product('ended'), x=run(compact,[A,p,m],[{name:'ended',end_date:past}]);
    const rows=x.c.planRows(), totals=x.c.fsBuild(D,rows,{});
    assert.equal(totals.orderEA,2);assert.equal(totals.prodN,1);assert.equal(totals.targetEA,2);
    assert.equal(totals.excludedN,2);assert.equal(totals.excludedEA,7);assert.equal(totals.lostN,0);
    x.c.tp4Sync({d:D,A:totals,B:{draftKg:0,nextUnk:[]},C:{noBom:[],noMat:[],bomErr:[]},
      D:{machN:1,over:[],noSpeed:[]},S:{local:true},warn:[]},rows,[],0,0);
    const view=x.nodes.tp4Home.innerHTML;
    assert(view.includes('QA-live'));assert(!view.includes('QA-hidden'));assert(!view.includes('QA-ended'));
    assert(view.includes('2종 7개 제외'));
 });
 test('all excluded',()=>{
   const x=run(compact,[B]);assert.equal(x.out.tallyTbl.rows.length,0);
   assert.equal(x.out.tallyLog.rows.length,0);assert.equal(x.c.planRows().length,0);
   assert.equal(x.csv[0].rows.length,0);assert.equal(x.csv[1].rows.length,1);
   assert(!x.nodes.tallyRoundBtn.innerHTML.includes('분쇄만 남음'));
 });
 test('reactivation',()=>{
   const p=product('back',{off:true}),x=run(compact,[A,p]);assert.equal(x.box.hidden,false);
   x.box.open=true;p.off=false;x.c.renderTally();
   assert.equal(x.box.hidden,true);assert.equal(x.box.open,false);assert.equal(x.body.innerHTML,'');
   assert.equal(x.out.tallyTbl.rows.length,2);assert.equal(x.c.planRows().length,2);
 });
 test('multiple rounds',()=>{
   const x=run(compact,[A,B]);x.DB.tallies.push({...x.DB.tallies[1],id:'more',qty:9,round:'3차'});
   x.c.renderTally();assert(x.summary.textContent.includes('1종 · 12개'));
   assert.equal(x.c.SHOWN.tallies.length,1);
 });
 test('missing master retained',()=>{
   const x=run(compact,[A]);x.DB.tallies.push({id:'unknown',product_id:'missing',product_name:'누락',qty:2,date:D,round:'1차'});
   x.c.renderTally();assert.equal(x.out.tallyLog.rows.length,2);assert(x.out.tallyLog.rows.join('').includes('누락'));
 });
}
console.log('planEnded',{pass,fail});if(fail)process.exitCode=1;

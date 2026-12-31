'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(process.argv[2]||'index.html','utf8');
function fn(name){
  const i=src.indexOf('function '+name+'(');
  assert.ok(i>0,name);
  return src.slice(i,src.indexOf('\n}',i)+2);
}
function element(...initial){
  const set=new Set(initial);
  return {classList:{toggle:(k,on)=>on?set.add(k):set.delete(k),contains:k=>set.has(k)},style:{},dataset:{},setAttribute:()=>{},querySelectorAll:()=>[]};
}
const day='2026-12-31', other='2027-01-01', noop=()=>{}, calls=[],rows=[{ea:12}];
const el={'s-plan':element('on'),'s-order':element(),'pp-grid':element(),'pp-order':element(),'op-list':element(),
  tp4Home:{dataset:{day},firstElementChild:{}},tp4Toggle:element()};
let sync=0,manager=true,allow=true;
const c=vm.createContext({
  $:k=>el[k], document:{body:element(),querySelector:()=>({id:'pp-'+c.planTab}),querySelectorAll:()=>[]},
  DB:{tallies:[{date:day,qty:12},{date:other,qty:5}]}, localStorage:{setItem:noop},tp4Prefer:true,
  planTab:'tally',ordTab:'list',isManager:()=>manager,can:k=>k!=='order_make'||allow,
  planRows:()=>{assert.equal(c.read(day),c.read());assert.equal(c.read(other)[0].qty,5);return rows;},
  withReserve:f=>f(),isCompact:()=>false,tallyDay:()=>day,today:()=>day,allocate:()=>({}),planAllocKeep:noop,
  planBatches:noop,teamPlanInfo:noop,renderFsPanel:noop,renderNdPanel:()=>{assert.ok(c.read.view);calls.push('next');},renderReqDraftPanel:noop,
  planCfgTidy:noop,tpPlanControls:noop,tpPlanContext:noop,ordSplitInit:()=>true,applyRoleLock:noop,mtBadge:noop,
  syncMatTasksSoon:r=>{assert.equal(r,rows);sync++;},errQuiet:e=>{throw e},renderBeanUse:id=>calls.push(id),
  ordPlanBarDraw:()=>calls.push('bar'),lastPlanRows:[],console
});
for(const name of ['Tally','MatNeed','LabelNeed','MtLink','BufPanel','AllocGrid','PlanByMach']){
  c['render'+name]=(r)=>{if(r)assert.equal(r,rows);calls.push(name);};
}
const fns=['withPlanView','renderPlan','renderPlanInner','renderPlanTables','setPlanTab','setOrdTab','tp4ToggleView','tp4Apply','tp4ViewPart'];
vm.runInContext(src.match(/^const talliesOf = .*$/m)[0]+'\nglobalThis.read=talliesOf;\n'+fns.map(fn).join('\n'),c);
function check(f,...want){f();assert.deepEqual(calls.splice(0),want);assert.equal(c.read.view,undefined);}
check(c.renderPlan);
assert.equal(sync,1);
check(c.tp4ToggleView,'next','Tally','beanUseTally');
check(()=>c.setPlanTab('buf'),'BufPanel');
check(()=>c.setPlanTab('mat'),'MatNeed','LabelNeed','MtLink');
check(()=>c.setPlanTab('tally'),'next','Tally','beanUseTally');
check(()=>c.setPlanTab('buf'),'BufPanel');
check(c.tp4ToggleView);
check(()=>c.tp4ViewPart('why'),'next','Tally','beanUseTally');
assert.equal(sync,1);
el['s-plan'].classList.toggle('on',false);
el['s-order'].classList.toggle('on',true);
check(()=>c.setOrdTab('grid',true));
check(c.renderPlan,'bar','AllocGrid');
check(()=>c.setOrdTab('order'),'PlanByMach');
check(()=>c.setOrdTab('list'));
assert.equal(sync,3);
el['s-order'].classList.toggle('on',false);
check(c.renderPlan);
c.planRows=()=>{throw Error('abort')};
assert.throws(c.renderPlan,/abort/);assert.equal(c.read.view,undefined);
assert.equal((src.match(/id="tpShipSource"/g)||[]).length,1);
assert.ok(!src.includes('id="tpUpload"'));
const top={},menu={prepend:x=>x.parentNode=menu};
Object.assign(el,{tpShipSource:element(),tpWhen:{parentNode:top,before:x=>x.parentNode=top},
  planToolMenu:{querySelector:()=>menu},planCfg:{querySelector:()=>true},tpOldLead:element(),tpOldSpacer:element()});
vm.runInContext(fn('tpPlanControls'),c);
for([manager,allow] of [[true,true],[true,false],[false,true],[false,false],[true,true]]){
  c.tpPlanControls();
  assert.equal(el.tpShipSource.parentNode,manager&&allow?top:menu);
}
const queue=vm.createContext({SCREENS:['plan','order','work'],REPORT_ON_OPEN:new Set(),SPEED:{bg:false}});
vm.runInContext(src.slice(src.indexOf('const pendingDraws='),src.indexOf('function renderAll('))+
  src.slice(src.indexOf('const bgScreens ='),src.indexOf('const curScreen =',src.indexOf('const bgScreens ='))) +
  'globalThis.bg=bgScreens;',queue);
for(const tab of ['list','grid','order']){
  queue.ordTab=tab;
  const pending=['plan','work'];
  queue.mergeDraws('all',pending,'home');
  queue.mergeDraws('live',queue.bg('order'),'order');
  assert.equal(queue.bg('order').includes('plan'),tab==='list');
  assert.equal(pending.length,0);
  assert.ok(queue.bg('work').includes('plan'));
}
console.log('PASS plan tabs, simple/detail, order tables, frame cleanup and one upload control');
// Legacy favorites must use the same target and permission checks as current order favorites.
for(const page of ['plan','order'])for(const tab of ['grid','order'])for(const hidden of [false,true])for(const allowed of [false,true]){
  const saved=Object.freeze({s:page,k:page+':'+tab,tab}),seen=[];
  const dest={style:{display:allowed?'':'none'},classList:{contains:key=>hidden&&key==='uhide'}};
  const b=vm.createContext({favList:()=>[saved],closeNav:noop,toast:()=>seen.push('blocked'),
    go:(s,t)=>seen.push(s+':'+t),document:{querySelector:k=>k==='#menu button[data-s="order"]'?dest:null}});
  vm.runInContext(fn('goFav'),b);
  b.goFav(saved.k);
  assert.deepEqual(seen,[allowed?'order:'+tab:'blocked']);
}
console.log('PASS 16 favorite redirects, personal settings and destination roles');

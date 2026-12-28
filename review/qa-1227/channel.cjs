'use strict';
// node channel.cjs path/to/index.html — local, synthetic quantities only.
const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const source = fs.readFileSync(process.argv[2] || 'index.html', 'utf8');
function slice(from,to='\n') {
  const i=source.indexOf(from), j=source.indexOf(to,i+from.length);
  assert(i>=0 && j>i,from);
  return source.slice(i,j);
}
const code = new vm.Script([
  ...['talliesOf','tallyChOf','prodChan','ordShipCh','isCostcoOrd','ordPlan','isMovedOrd','ordsOf','hasTally'].map(k=>slice('const '+k+' ')),
  slice('const planMadeValid =', 'const tallyLeft ='),
  slice('function planCovered(', 'function planNeedRaw('),
  slice('function planCalcInner(', '\n}\n')+'\n}',
  slice('function tallyByCh(', '\n}\n')+'\n}',
  slice('function ordOpenMap(', 'function ordAddAsk('),
  slice('function roastPendKg(', 'async function mesMoveOrders('),
  slice('function planSyncBar(', 'async function planSyncAfterDelete('),
  slice('function ordStaleFp(', 'async function addOrder(')
].join('\n'));
const day='2026-12-27';
const prod={id:'A',name:'가상 200g'}, other={id:'B',name:'가상 500g'};
function t(qty,channel='일반',product_id='A'){return {product_id,channel,qty,date:day,round:'1차'};}
function order(qty_plan,channel='일반',status='대기',qty_done=0,product_id='A'){
  return {product_id,channel,qty_plan,qty_done,status,work_date:day};
}
function setup({orders=[order(100)],tally=[t(60),t(40,'네이버')],stock={},off=[],carry=[],manual={}}={}){
  const DB={orders:orders.map((o,i)=>({...o,id:'o'+i})),tallies:tally};
  const logs=[],writes=[];
  const c={
    DB, logs, writes, rpEndOf:()=>"", planSettingPending:()=>false, planEA:manual, planAlloc:{}, fmt:String, xh:String, can:()=>true, requireUser:async()=>true, teamCheckProducts:()=>null,
    ask:async (message,o)=>{logs.push(o.title+' '+message);return !!o.only;}, toast:msg=>logs.push(msg),
    ordAddAsk:async()=>true, allocate:rows=>{assert.equal(rows.length,0,'Unexpected production allocation');}, planBatches:()=>{},
    prodById:id=>id==='A'?prod:other, tallyDay:()=>day, swOn:()=>true, swChOff:c=>off.includes(c), finUseCh:()=>stock,
    costcoCarry:()=>[], isCostcoProd:()=>false, carryList:()=>carry, carryModeOf:o=>o.mode, bufCut:()=>0,
    automaticGoal:()=>null,bufEA:()=>0,autoEA:()=>0,teamWeightEligible:()=>false,
    planCalc:(p,d)=>c.planCalcInner(p,d), planRows:()=>[prod,other].filter(p=>tally.some(x=>x.product_id===p.id))
      .map(p=>({p,ea:manual[p.id] ?? c.planCalc(p,day).total})).filter(r=>r.ea>0),
    errQuiet:e=>{throw e;}
  };
  for (const key of ['rpc','mesEditOrder','mesDeleteOrder','mesCreateOrders','save','logAudit','autoSnap']){
    c[key]=()=>{writes.push(key);throw Error('Unexpected write: '+key);};
  }
  code.runInNewContext(c,{timeout:1000,contextCodeGeneration:{strings:false,wasm:false}});
  return c;
}
async function mismatch(opts, q=40, dest='네이버'){
  const c=setup(opts), before=JSON.stringify(c.DB), a=c.planOrderDiff(day), html=c.planSyncBar(day);
  assert.equal(a.changed.length+a.gone.length,0);
  assert.equal(a.n,1);
  assert.match(html,new RegExp(dest+' '+q+'개'));
  assert.match(html,/출고처 확인/);
  assert.match(html,new RegExp('출고처 조정 검토 '+q+'개'));
  await c.syncOrdersToPlan(day);
  await c.makeOrders();
  assert.equal(c.logs.length,2);
  for(const msg of c.logs){
    assert.match(msg,/출고처/);
    assert.match(msg,new RegExp(dest+' '+q+'개'));
    assert.doesNotMatch(msg,/기존 지시 수량으로 충분|계획과 일치합니다/);
  }
  assert.equal(JSON.stringify(c.DB),before);
  assert.deepEqual(c.writes,[]);
}
function noWarning(opts){
  const c=setup(opts);
  assert.doesNotMatch(c.planSyncBar(day),/출고처 조정 검토/);
}
const cases=[
  ['일반 100 → 일반 60, 네이버 40',()=>mismatch({})],
  ['일반 지시 수동 55+45 유지',()=>mismatch({orders:[order(55),order(45)],manual:{A:100}})],
  ['생산중 100에 30 완료, 중복 차감 없음',()=>mismatch({orders:[order(100,'일반','생산중',30)]})],
  ['완료 지시 100, 출고 가능 여부 별도 확인',()=>mismatch({orders:[order(100,'일반','생산완료',100)]})],
  ['일부 완료와 대기가 섞여도 지시 변경 없음',()=>mismatch({orders:[order(30,'일반','검수완료',30),order(70)]})],
  ['네이버 10개 완제품 반영 후 30개 검토',()=>mismatch({orders:[order(90)],stock:{네이버:10}},30)],
  ['일반에서 컬리로 25개',()=>mismatch({tally:[t(75),t(25,'컬리')]},25,'컬리')],
  ['네이버에서 일반으로 60개',()=>mismatch({orders:[order(100,'네이버')]},60,'일반')],
  ['전일분을 당일에 포함',()=>mismatch({orders:[order(60)],carry:[{...order(40),id:'previous',mode:'in',work_date:'2026-12-26'}]})],
  ['전일분을 별도 이월하면 출고처 검토 제외',()=>noWarning({orders:[order(60)],carry:[{...order(40),mode:'sep'}]})],
  ['정상 분할 60+40',()=>noWarning({orders:[order(60),order(40,'네이버')]})],
  ['완제품 전량 차감',()=>noWarning({orders:[order(60)],stock:{네이버:40}})],
  ['꺼진 채널은 경고에서 제외',()=>noWarning({tally:[t(60),t(40,'컬리')],off:['컬리']})],
  ['폐기된 지시는 미포함',()=>noWarning({orders:[order(60),order(40,'일반','폐기')]})],
  ['합계 자체가 40개 부족할 때 기존 추가 수량 유지',()=>{
    const c=setup({orders:[order(60)]});assert.equal(c.ordAddRows(day)[0].add,40);
    assert.doesNotMatch(c.planSyncBar(day),/출고처 조정 검토/);
  }],
  ['동일 품목 총량 차이는 기존 수량 동기화 유지',()=>{
    const c=setup({orders:[order(120)]}), d=c.planOrderDiff(day);
    assert.equal(d.changed.length,1); assert.equal(d.changed[0].to,60);
    assert.match(c.planSyncBar(day),/수량 변경 대상 1/);
  }],
  ['다른 품목의 정상 수량 변경은 별개',()=>{
    const c=setup({orders:[order(100),order(30,'일반','대기',0,'B')],tally:[t(60),t(40,'네이버'),t(45,'일반','B')]});
    const d=c.planOrderDiff(day);
    assert.equal(d.changed.length,1);assert.equal(d.changed[0].p.id,'B');assert.equal(d.changed[0].to,45);
    assert.match(c.planSyncBar(day),/출고처 조정 검토 40개/);
  }]
];
(async()=>{
  let n=0;
  for(const [name,test] of cases){
    try{await test();n++;console.log('PASS',name);}
    catch(e){process.exitCode=1;console.error('FAIL',name,e.stack);}
  }
  console.log(n+'/'+cases.length+' passed');
})();

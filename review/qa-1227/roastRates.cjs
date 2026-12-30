// node roastRates.cjs index.html — isolate planning functions, never run application startup.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const src = fs.readFileSync(process.argv[2] || 'index.html','utf8');
function block(start, stop) {
  const a = src.indexOf(start), b = src.indexOf(stop, a);
  assert.ok(a !== -1 && b > a, start);
  return src.slice(a,b);
}
const code = [
  '"use strict"; const fmt=String, mmsCodeOf=()=>"", beanHelp=()=>"";',
  block('const beanInfo = n =>', '\n'),
  block('const BKG_KEY =', 'async function editBatchKgRules('),
  block('function virtBatchKg(bean){', '\n}') + '\n}',
  block('let reqRows = [];','const reqMode ='),
  block('function itemCard(r){','/* 그 원두의 로스터기별 행'),
  block('function roastRequestPatch(row,day){','function roastRequestStamp(')
].join('\n');
function freeze(o) {
  if (o && typeof o === 'object') { Object.values(o).forEach(freeze); Object.freeze(o); }
  return o;
}
const bean = '가상원두';
const machine = (name,opts={}) => ({id:name,name,active:true,cap_kg:70,yield_pct:80,...opts});
const A = machine('S70',{day_batch:3,yield_pct:40}), B = machine('P60',{day_kg:120});
const rule = (r,allowed,kg) => ({bean,roaster_id:r.id,allowed,batch_kg:kg});
const DB = freeze({
  beans:[{name:bean,machine:'S70_블렌드 / P60_블렌드'},{name:'기본원두',machine:'P60_블렌드'}],
  roasters:[A,B,machine('S35'),machine('OFF',{active:false}),machine('EMPTY',{cap_kg:0})],
  bean_roasters:[rule(A,true,45),rule(B,true,30),rule({id:'S35'},false,35),
                 rule({id:'OFF'},true,20),rule({id:'EMPTY'},true,0)],
  mms:[{stock_kg:12}],lots:[{qty:8}],roasting:[{received_kg:20}],roast_lines:[{kg:10}]
});
const snapshot = JSON.stringify(DB);
function context(pair) {
  const ctx = vm.createContext({DB, SETTINGS:freeze({})}, {codeGeneration:{strings:false,wasm:false}});
  if (pair !== undefined) ctx.rwProfile = name => name===bean ? freeze(pair) : null;
  vm.runInContext(code,ctx,{timeout:1000});
  return ctx;
}
const row = (extra={}) => freeze({id:'R',bean,need_kg:104,roaster_id:A.id,...extra});
const plain = o => JSON.parse(JSON.stringify(o));
for (const fallback of [context(),context(null)]) {
  assert.equal(fallback.virtBatchKg(bean),24);
  assert.equal(fallback.capFor(bean,A.id),45);
  const result = fallback.reqCalc(row());
  assert.deepEqual([result.n,result.green,result.per,result.out],[6,270,18,108]);
  assert.doesNotMatch(fallback.itemCard(row()),/원두별 기준/);
}
const c = context({green:60,out:52});
assert.equal(c.virtBatchKg(bean),52);
assert.equal(c.virtBatchKg('기본원두'),56);
for (const id of [A.id,B.id]) {
  assert.equal(c.capFor(bean,id),60);
  assert.deepEqual(plain(c.reqCalc(row({roaster_id:id}))),{
    need:104,n:2,out:104,green:120,over:0,per:52,cap:60,base:60,capOver:false,auto:true
  });
}
const card = c.itemCard(row());
assert.match(card,/원두별 기준.*생두 60kg → 원두 52kg/);
assert.deepEqual(plain(c.roastRequestPatch(row(),'2026-12-30')),{
  plan_date:'2026-12-30',bean,roaster:A.name,batch_kg:60,plan_kg:104,batches:2
});
for (const id of ['S35','OFF','EMPTY','missing']) {
  assert.equal(c.capFor(bean,id),0);
  assert.equal(c.reqCalc(row({roaster_id:id,cap_kg:60,green_kg:120})).out,0);
  assert.doesNotMatch(c.itemCard(row({roaster_id:id})),/원두별 기준/);
}
for (const [overrides,expected] of [
  [{cap_kg:30},[4,120,26,104,true]],
  [{cap_kg:30,batches:3},[3,90,26,78,false]],
  [{green_kg:90},[1.5,90,52,78,false]],
  [{cap_kg:15,green_kg:30,batches:9},[2,30,13,26,false]],
  [{need_kg:104.01},[3,180,52,156,true]]
]) {
  const result = c.reqCalc(row(overrides));
  assert.deepEqual([result.n,result.green,result.per,result.out,result.auto],expected);
}
assert.match(c.itemCard(row({cap_kg:30})),/같은 수율 적용/);
const load = freeze(Object.fromEntries(DB.roasters.map(r=>[r.id,{n:0,g:0}])));
assert.equal(c.pickRoaster(bean,104,load),A.id,'2 batches fit on A');
assert.equal(c.pickRoaster(bean,104,load,row({cap_kg:30})),B.id,'4 half batches exceed A');
assert.equal(c.pickRoaster(bean,104,load,row({cap_kg:15,green_kg:30})),B.id,'manual green load is scored');
const cent = context({green:55.15,out:45.01});
assert.equal(cent.virtBatchKg(bean),45.01);
const atLimit = cent.reqCalc(row({need_kg:225.05}));
assert.deepEqual([atLimit.n,atLimit.green,atLimit.out],[5,275.75,225.05]);
assert.equal(cent.reqCalc(row({need_kg:225.06})).n,6);
assert.equal(cent.reqCalc(row({cap_kg:27.575,need_kg:45.01})).n,2);
assert.equal(JSON.stringify(DB),snapshot);
console.log('PASS bean green/output, eligibility, assignment, overrides, legacy fallback, decimal boundaries, request and read-only fixtures');

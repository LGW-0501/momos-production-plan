'use strict';
// 실행 예시  node carryCapacity.cjs path/to/index.html
// MES 초기화와 운영 입출력 없이 실제 AP 계산 함수를 가상 자료로 검증한다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const src = fs.readFileSync(process.argv[2] || 'index.html', 'utf8');
const start = src.indexOf('const AP_DEFAULTS = Object.freeze({');
const end = src.indexOf('if (typeof module !== "undefined") module.exports = { AP, AP_DEFAULTS };', start);
assert(start > 0 && end > start && src.lastIndexOf('const AP_DEFAULTS = Object.freeze({') === start);
const box = vm.createContext(Object.create(null),{codeGeneration:{strings:false,wasm:false}});
vm.runInContext(src.slice(start,end),box,{timeout:2000});
const run = new vm.Script('AP.plan(input, edits)');
const dT = '2026-12-28', dN = '2026-12-29', bean = '가상 싱글';
const product = {id:'p',name:'가상 200g',bean,spec_g:200,line:'싱글',channel:'일반',grind:'홀빈',safety:20};
const lot = (kg=16, useUntil=dN, id='new') => ({id,bean,kg,useUntil,roast_date:useUntil === dT ? '2026-12-22' : '2026-12-23'});
const fin = (qty,useUntil) => ({product_id:'p',qty,useUntil});
function input() {
  return {dT,dN,products:[{...product}],safetyAuto:true,closed:{[dT]:true,[dN]:true},
    tallies:[dT,dN].map(date=>({date,product_id:'p',qty:60,channel:'일반'})),
    machines:[{id:'M',name:'수동',kind:'수동',hours:8,speed:{200:10,500:8}}],
    lots:[lot()],fin:[],materials:[{id:'bag',stock:500}],bom:[{product_id:'p',material_id:'bag',qty:1}]};
}
// 수기 기준: 실제 가능한 포장량 중 오늘 주문 60개를 먼저 충족한다.
// 익일로 넘길 수 있는 여유는 최대 20개이며 장비·원두·봉투 중 하나라도 부족하면 그 한계까지만 가능하다.
let checked=0;
for(const reserveReview of [false,true]){
 for(const beans of [0,50,60,65,70,75,80,85])for(const bags of [0,50,60,65,70,75,80,90])for(const machines of [0,50,60,65,70,75,80,90]){
  const I=input();
  I.reserveReview=reserveReview;
  I.lots=[lot(beans/5)];
  I.materials[0].stock=bags;
  I.machines[0].speed[200]=1;
  I.machines[0].hours=machines/60;
  box.input=I;box.edits={};
  const R=run.runInContext(box,{timeout:2000});
  const [t,n]=R.days.map(day=>day.lines.find(x=>x.pid==='p'&&x.ch==='일반'));
  const carry=Math.max(0,Math.min(beans,bags,machines,80)-60);
  assert.deepEqual([t.pack,t.carryOut,n.carryUse,n.pack],[80,carry,carry,80-carry],JSON.stringify({beans,bags,machines,reserveReview}));
  checked++;
 }
 const I=input();I.reserveReview=reserveReview;
 I.lots=[lot(14)]; I.materials[0].stock=70;I.machines[0].speed[200]=1;I.machines[0].hours=70/60;box.input=I;
 for(const cap of [50,60,65,70,75,80]){
  box.edits={[dT+'|p|일반']:{ea:cap,why:'가상 조정'}};
  const [t,n]=run.runInContext(box,{timeout:2000}).days.map(day=>day.lines.find(x=>x.pid==='p'&&x.ch==='일반'));
  const carry=Math.max(0,Math.min(cap,70)-60);
  assert.deepEqual([t.pack,t.carryOut,n.carryUse,n.pack],[cap,carry,carry,80-carry]);
  checked++;
 }
 I.lots=[lot(14,dT)];box.edits={};
 const [t,n]=run.runInContext(box,{timeout:2000}).days.map(day=>day.lines.find(x=>x.pid==='p'&&x.ch==='일반'));
 assert.deepEqual([t.carryOut,n.carryUse,n.pack],[0,0,80]);
 checked++;
}
console.log('PASS carry capacity · '+checked+' material/bean/equipment, manual reductions and expiry cases');

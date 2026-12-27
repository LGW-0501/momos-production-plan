'use strict';
// 실행 예시  node carry.cjs path/to/index.html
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
let ok = 0, bad = 0;
function check(label,change,want,extra,edits={}) {
  for (const reserveReview of [false,true]) {
    const I = input();
    I.reserveReview = reserveReview;
    change(I);
    box.input=I; box.edits=edits;
    try {
      const before=JSON.stringify(I);
      const R=run.runInContext(box,{timeout:2000});
      const [t,n]=R.days.map(day=>day.lines.find(x=>x.pid==='p'&&x.ch==='일반'));
      assert.deepEqual([t.pack,t.carryOut,n.carryUse,n.pack],want);
      assert.equal(JSON.stringify(I),before);
      assert.equal(run.runInContext(box,{timeout:2000}).sig,R.sig);
      if(extra)extra(t,n,R);
      ok++;
    } catch(e) {
      bad++;
      console.error('FAIL',label,reserveReview?'안전재고 검토':'자동 추천',e.message);
    }
  }
}
check('당일 만료 단일 배치',I=>I.lots=[lot(16,dT)],[80,0,0,80],(t,n,R)=>{
  assert.match(t.carryWhy,/상미/);
  assert.match(n.carryQc,/20개 이월 제외/);
  assert.deepEqual([R.beans[0].add,R.beans[0].addCond],[16,16]);
});
check('내일까지 유효한 단일 배치',()=>{},[80,20,20,60],(t,n,R)=>{
  assert.deepEqual([R.beans[0].add,R.beans[0].addCond],[16,12]);
});
check('오늘 만료 완제품은 주문만 충족',I=>I.fin=[fin(80,dT)],[20,20,20,60],(t,n)=>{
  assert.deepEqual([t.finOrd,t.finTgt,n.finUse],[60,0,0]);
});
check('내일 만료 완제품은 재고로 한 번만 차감',I=>I.fin=[fin(80,dN)],[0,0,0,60],(t,n)=>{
  assert.deepEqual([t.finOrd,t.finTgt,n.finUse],[60,20,20]);
});
check('기준일이 아닌 실제 다음 가동일 사용',I=>{
  I.dN='2026-12-31'; I.closed[I.dN]=true; I.tallies[1].date=I.dN;
},[80,0,0,80]);
check('채널 최소 잔여일 미달',I=>I.finMin={'일반':1},[80,0,0,80]);
check('완제품과 원두 모두 채널 기준 사용',I=>{I.fin=[fin(80,dN)];I.finMin={'일반':1};},[20,0,0,80]);
check('먼저 볶은 배치로 당일 주문 충족',I=>I.lots=[lot(4),lot(12,dT,'old')],[80,20,20,60]);
check('여유 20개 중 10개만 유효',I=>I.lots=[lot(2),lot(14,dT,'old')],[80,10,10,70]);
check('배치 자투리 합산 금지',I=>I.lots=[lot(12.1,dT,'old'),lot(3.9)],[80,19,19,61]);
check('보류 원두 제외',I=>I.lots=[lot(12,dT,'old'),{...lot(4),hold:true}],[80,0,0,80]);
check('기한 미확인',I=>I.lots[0].useUntil=null,[80,0,0,80]);
check('미래 로스팅일',I=>I.lots[0].roast_date=dN,[80,0,0,80]);
check('별도 잠금 미확인',I=>I.lots[0].lock={mixed:true},[80,0,0,80]);
check('여러 규격의 배치 귀속 미확인',I=>{
  I.products.push({...product,id:'p2',name:'가상 500g',spec_g:500,safety:0});
  I.tallies.push({date:dT,product_id:'p2',qty:10,channel:'일반'});
  I.lots=[lot(16),lot(5,dT,'old')];
  I.bom.push({product_id:'p2',material_id:'bag',qty:1});
},[80,0,0,80]);
check('기존 검수 합격분은 신규 포장과 분리',I=>{
  I.lots=[lot(2,dT)];
  I.made=[{product_id:'p',date:dT,qty:70,qc:'pass'}];
  I.yardCarry={p:{sent:60,eligible:10}};
},[10,10,10,70]);
check('부자재 부족과 상미 제약 중복 차감 방지',I=>{I.materials[0].stock=70;I.lots=[lot(4),lot(12,dT,'old')];},[80,10,10,70]);
check('수동 감소 후 불가한 여유분은 제외',I=>I.lots=[lot(2),lot(14,dT,'old')],[70,0,0,80],null,{[dT+'|p|일반']:{ea:70,why:'가상 조정'}});
check('장비 미배정 이월 차단',I=>I.machines=[],[80,0,0,80]);
check('예정 입고 시각 미확인',I=>{I.lots=[lot(12,dT)];I.roastReq=[{bean,plan_date:dT,useUntil:dN,kg:4}];},[80,0,0,80]);
check('기존 입고 시각·기한 기준 충족',I=>{I.lots=[lot(12,dT)];I.roastReq=[{bean,plan_date:dT,arrive_time:'09:30',useUntil:dN,kg:4}];},[80,20,20,60]);
console.log('QA carry',JSON.stringify({ok,bad}));
if(bad)process.exitCode=1;

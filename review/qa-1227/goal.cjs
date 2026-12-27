'use strict';
const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const html = fs.readFileSync(process.argv[2] || 'index.html', 'utf8');
const from = html.indexOf('const AP_DEFAULTS ='), end=html.indexOf('\n})();',html.indexOf('const AP = (() => {',from));
assert(from>0 && end>from);
const engine=vm.runInNewContext(html.slice(from,end+6)+'\nAP',Object.create(null),{timeout:2000,contextCodeGeneration:{strings:false,wasm:false}});
const day='2026-12-28',next='2026-12-29',sku='TEST';
function scenario(overrides,opts={}) {
  const p={id:sku,name:'가상 원두 200g',bean:'가상 원두',spec_g:200,channel:'일반',active:true,safety:8};
  const t=(date,qty,channel='일반')=>({date,qty,product_id:sku,channel});
  const input={dT:day,dN:next,products:[p],closed:{[day]:true,[next]:true},tallies:[t(day,60),t(next,20)],safetyAuto:true,overrides,
   buffers:{[day]:{[sku]:6}},...opts};
  return engine.plan(input,{}).days;
}
const check=(n,want,actual)=>{try{assert.equal(actual,want);console.log('PASS',n,actual)}catch{console.log('FAIL',n,'실제',actual,'기대',want);process.exitCode=1}};
const ov=q=>({[day]:{[sku]:q}});
check('직접 0개, 안전 8, 확정 60',60,scenario(ov(0))[0].sum.pack);
check('직접 3개, 안전 8, 확정 60',63,scenario(ov(3))[0].sum.pack);
check('직접 12개, 안전 8, 확정 60',72,scenario(ov(12))[0].sum.pack);
check('지정 해제, 기존 규칙',68,scenario(ov(null))[0].sum.pack);
check('0 지정의 다음날 전파 방지',8,scenario(ov(0))[1].sum.target);
check('다음날에만 0 지정',0,scenario({[next]:{[sku]:0}})[1].sum.target);
check('일반 여유 검토 0 유지',60,scenario(ov(0),{reserveReview:true})[0].sum.pack);
check('목표 정책 비활성 우선',null,scenario(ov(10),{cfg:{targetOn:false}})[0].sum.target);
check('표본·지정·안전재고 없음',null,scenario({},{safetyAuto:false,buffers:{}})[0].sum.target);
check('중복 채널 합계 목표는 한 번',3,scenario(ov(3),{tallies:['일반','컬리'].map(channel=>({date:day,product_id:sku,channel,qty:30}))})[0].sum.target);
check('0 지정은 추가 예상 판매를 지우지 않음',75,scenario(ov(0),{closed:{},tallies:['2026-12-21','2026-12-22','2026-12-23','2026-12-24','2026-12-25',day].map(date=>({date,product_id:sku,qty:date===day?60:75,channel:'일반'}))})[0].sum.pack);
check('빈칸은 0이 아님',68,scenario(ov(''))[0].sum.pack);
check('미출시 상품 목표 추가 금지',0,scenario(ov(10),{products:[{id:sku,bean:'가상',spec_g:200,since:'2027-01-01'}]})[0].sum.target);
const sales={safetyAuto:false,buffers:{},tallies:['2026-12-21','2026-12-22','2026-12-23','2026-12-24','2026-12-25',day].map(date=>({date,product_id:sku,qty:date===day?60:40,channel:'일반'}))};
check('예측 40, 기본 목표 8',68,scenario({},sales)[0].sum.pack);
check('예측 40, 직접 0',60,scenario(ov(0),sales)[0].sum.pack);
check('예측 40, 직접 3',63,scenario(ov(3),sales)[0].sum.pack);
check('예측 40, 직접 0, 가용 5',55,scenario(ov(0),{...sales,fin:[{product_id:sku,qty:5,useUntil:next}]})[0].sum.pack);

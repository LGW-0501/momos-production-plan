'use strict';
// node material2.cjs path/to/index.html · No browser, real database or outbound calls.
const assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const s=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b='\n'){
  const i=s.indexOf(a), j=s.indexOf(b,i+a.length);
  assert(i>0 && j>i,a); return s.slice(i,j);
}
const app=new vm.Script([
  part('const AP_DEFAULTS = Object.freeze({','if (typeof module !== "undefined") module.exports = { AP, AP_DEFAULTS };'),
  'globalThis.api=AP;',
  part('let matNeedKind =','function csvMatNeed('),
  part('const matById ='),part('const matActive ='),part('const isLabelMat ='),
  part('const BOM_BASE ='),part('const bomOf =','function setPlanSet('),
  part('function bomNeed(', 'function altSuggest('),part('function needOf(', 'const mixText ='),
  part('const CONSUME_BY_KIND =','/* ── 바깥에서 부르는 입구'),
  part('const labelWorkDone =','const chRank =')
].join('\n'));
const dT='2026-12-28', dN='2026-12-29', bean='가상원두';
const p={id:'p',name:'가상 200g',bean,spec_g:200,line:'싱글',channel:'일반',grind:'홀빈',safety:20};
const row=(qty=1)=>({product_id:p.id,material_id:'bag',qty,unit:'장'});
const mat=(stock=100,active=true)=>({id:'bag',name:'가상봉투',kind:'봉투',unit:'장',stock,active});
const fixture=(m=mat(),bom=[row()])=>{
  const DB={materials:m?[m]:[],bom,material_moves:[],material_tasks:[]}, fields={matNeedTbl:{},matNeedSum:{},altBox:{}};
  const c={
    DB,fields,$:id=>fields[id],tbl(){},fmt:String,xh:String,unitOf:m=>m.unit,altSuggest:()=>null,isFullBag:()=>false,MAT_HINT:{},
    stIdx:()=>0,prodById:()=>p,labelKg1:()=>.2,isMultiBatch:()=>false,ordBatchMms:()=>null,batchParts:()=>[],
    beanFreeKg:()=>16,today:()=>dT,orderLotCheck:()=>null,orderMms:()=>[],needKg:()=>2,labelNeed:()=>({L:null,stock:0}),
    ordLabel:()=>'',ordIca:()=>false,ordLotMat:()=>m,packState:()=>'풀패키지',bagNeedEa:(_,ea)=>ea
  };
  app.runInNewContext(c,{timeout:2000,contextCodeGeneration:{strings:false,wasm:false}});
  c.AP=()=>{
    const I={dT,dN,products:[p],safetyAuto:true,closed:{[dT]:true,[dN]:true},
      tallies:[dT,dN].map(date=>({date,product_id:p.id,qty:60,channel:'일반'})),
      machines:[{id:'M',name:'수동',kind:'수동',hours:8,speed:{200:10}}],
      lots:[{id:'1',bean,kg:16,useUntil:dN,roast_date:'2026-12-23'}],fin:[],...DB};
    const old=JSON.stringify(I),R=c.api.plan(I,{});
    assert.equal(JSON.stringify(I),old);return R;
  };
  c.summary=(ea=10)=>{c.renderMatNeed([{p,ea}]); return fields.matNeedSum.innerHTML;};
  c.ready=()=>c.ordReady({id:'test',product_id:p.id,qty_plan:10,qty_done:0,work_date:dT});
  return c;
};
let ok=0,bad=0;
function test(name, fn){
  try{fn();console.log('PASS',name);ok++;}
  catch(e){bad++;console.error('FAIL',name,e.message);process.exitCode=1;}
}
for (const [name,m,bom] of [
  ['BOM 없음',mat(),[]],['끊어진 자재',null,[row()]],['중지된 자재',mat(100,false),[row()]],
  ['소요량 0',mat(),[row(0)]],['소요량 음수',mat(),[row(-1)]],['재고 미입력',mat(null),[row()]],
  ['재고 비숫자',mat('미확인'),[row()]],['단위 충돌',mat(),[{...row(),unit:'kg'}]]
]){
  test(name+'의 충분 표시 방지',()=>{const txt=fixture(m,bom).summary();assert.doesNotMatch(txt,/자재 충분/);assert.match(txt,/부자재 확인/);});
  test(name+'의 다음날 예상 이월 제외',()=>{const R=fixture(m,bom).AP();assert.equal(R.days[0].lines[0].carryOut,0);});
}
test('정상 충분 / 이월',()=>{const c=fixture();assert.match(c.summary(),/자재 충분/);assert.equal(c.AP().days[0].lines[0].carryOut,20);});
test('계획 없음',()=>assert.doesNotMatch(fixture().summary(0),/자재 충분/));
test('장부 -15 유지, 가용 0, 10개 필요',()=>{
  const c=fixture(mat(-15)), x=c.matNeedRows([{p,ea:10}])[0];
  assert.equal(x.stock,-15);assert.equal(x.short,10);assert.equal(x.after,-25);assert.equal(x.havePacks,0);
  assert.match(c.summary(),/음수 재고/);assert.equal(c.DB.materials[0].stock,-15);
});
test('음수 자재로 AP 이월 0',()=>{const R=fixture(mat(-15)).AP();assert.equal(R.days[0].lines[0].carryOut,0);assert.equal(R.mats[0].short[0],80);});
test('자재 미지정으로 무한 생산 가능 표시 방지',()=>assert.equal(fixture(null).bomMax(p),0));
test('같은 자재를 쓰는 작업지시 합산',()=>{
  const c=fixture(mat(8));assert.match(c.orderMaterialWarnings([{p,qty:5},{p,qty:5}]).join(' '),/부족 2장/);
  assert.equal(c.DB.materials[0].stock,8);
});
test('정상 작업지시 안내 없음',()=>assert.equal(fixture().orderMaterialWarnings([{p,qty:10}]).length,0));
test('기존 현장 봉투 미입고 차단은 유지, 실제 음수 표시',()=>{
  const r=fixture(mat(-15)).ready();assert.equal(r.noStart,true);assert.match(r.msgs.join(' '),/-15장/);
});
test('봉투 누락 시 경고만 추가',()=>{const r=fixture(null).ready();assert.equal(r.noStart,false);assert.equal(r.tier,1);assert.match(r.msgs.join(' '),/봉투 미지정/);});
test('부자재 정상 작업 준비',()=>{const r=fixture().ready();assert.equal(r.noStart,false);assert.equal(r.tier,0);});
for (const [description,m,pattern] of [
  ['음수',mat(-15),/-15장 · 부족 10장/], ['일부 부족',mat(3),/부족 7장/],
  ['BOM 없음',null,/ICA 자재 기준 없음/], ['충분',mat(10),null]
]){
  test('ICA '+description+' · 기존 생산 시작 조건 유지',()=>{
    const c=fixture(m && {...m,name:'롤패키지',kind:'기타',consume_at:'production'},m?[row()]:[]);
    c.ordIca=()=>true;
    const r=c.ready();assert.equal(r.noStart,false);assert.equal(r.tier,pattern?1:0);
    if(pattern)assert.match(r.msgs.join(' '),pattern);
  });
}
console.log({ok,bad});

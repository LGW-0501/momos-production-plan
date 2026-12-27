'use strict';
// node material3.cjs path/to/index.html — isolated AP engine, material summaries and draft warnings.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const s=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b='\n'){
  const i=s.indexOf(a),j=s.indexOf(b,i+a.length);
  assert(i>0 && j>i,a);return s.slice(i,j);
}
const app=new vm.Script([
  part('const AP_DEFAULTS = Object.freeze({','if (typeof module !== "undefined") module.exports = { AP, AP_DEFAULTS };'),
  part('let matNeedKind =','function renderMatNeed('),part('const matById ='),part('const matActive ='),part('const isLabelMat ='),
  part('const BOM_BASE ='),part('const bomSets =','function setPlanSet('),part('function bomNeed(', 'async function applyAlt('),
  part('function needOf(', 'const mixText ='),'globalThis.api={AP,planSet,planMix};'
].join('\n'));
const dT='2026-12-28',dN='2026-12-29',bean='가상 싱글 원두';
const p={id:'p',name:'가상 200g',bean,spec_g:200,line:'싱글',channel:'일반',grind:'홀빈',safety:20};
const mat=(id,stock)=>({id,stock,name:id,kind:'봉투',unit:'장'});
const bom=(id,set_name)=>({product_id:'p',material_id:id,set_name,qty:1,unit:'장'});
const mix={baseQty:60,altQty:20,altSet:'대체'};
function run({base=80,alt=0,choice='기본',split=null,missing=false,shared=false,multi=false}={}){
  const DB={materials:[mat('a',base),mat('b',alt)],bom:[bom('a','기본'),...(missing?[]:[bom('b','대체')])]};
  if(shared!==false){DB.materials.push(mat('c',shared===true?80:shared));DB.bom.push(bom('c','기본'),bom('c','대체'));}
  const c={DB,setInfo:(_,name)=>({priority:name==='기본'?1:2,auto:true}),fmt:String,unitOf:m=>m.unit};app.runInNewContext(c,{timeout:2000,contextCodeGeneration:{strings:false,wasm:false}});
  c.api.planSet.p=choice;if(split)c.api.planMix.p=split;
  const t=(date,qty,channel='일반')=>({date,product_id:p.id,qty,channel});
  const I={dT,dN,products:[p],safetyAuto:true,closed:{[dT]:true,[dN]:true},
    tallies:multi?[t(dT,40),t(dT,20,'네이버'),t(dN,60)]:[t(dT,60),t(dN,60)],
    machines:[{id:'M',name:'수동',kind:'수동',hours:8,speed:{200:10}}],
    lots:[{id:'1',bean,kg:16,useUntil:dN,roast_date:'2026-12-23'}],fin:[],...DB,planSet:c.api.planSet,planMix:c.api.planMix};
  const before=JSON.stringify(I),r=c.api.AP.plan(I,{}),notes=c.orderMaterialWarnings([{p,qty:50},{p,qty:30}]);
  assert.equal(JSON.stringify(I),before);assert.equal(c.api.AP.plan(I,{}).sig,r.sig);
  const need=(id,i=0)=>r.mats.find(x=>x.id===id)?.need[i]||0;
  return {suggest:c.altSuggest(p,80),carry:r.days[0].lines.reduce((n,x)=>n+(x.carryOut||0),0),today:[need('a'),need('b'),need('c')],next:[need('a',1),need('b',1)],notes:notes.join(' ')};
}
let ok=0,bad=0;
function test(name,opts,ea,nums,more){
  try{const r=run(opts);assert.deepEqual(r.today,nums);assert.equal(r.carry,ea);if(more)more(r);ok++;console.log('PASS',name);}
  catch(e){bad++;console.error('FAIL',name,e.message);process.exitCode=1;}
}
test('기본만 사용',{},20,[80,0,0]);
test('대체만 사용',{base:0,alt:80,choice:'대체'},20,[0,80,0]);
test('선택한 대체 부족',{base:100,alt:70,choice:'대체'},10,[0,80,0]);
test('기본 60 + 대체 20',{base:60,alt:20,split:mix},20,[60,20,0],r=>{assert.equal(r.notes,'');assert.deepEqual(r.next,[80,0]);});
test('분할 대체 10 부족',{base:60,alt:10,split:mix},10,[60,20,0],r=>assert.match(r.notes,/부족 10장/));
test('분할 양쪽 5개씩 부족',{base:55,alt:15,split:mix},10,[60,20,0]);
test('선택하지 않은 대체 세트는 음수여도 제외',{alt:-5},20,[80,0,0]);
test('두 구성에 공통 자재 한 번씩',{base:60,alt:20,split:mix,shared:true},20,[60,20,80]);
test('복수 채널에 분할량 중복 금지',{base:60,alt:20,split:mix,multi:true},20,[60,20,0]);
test('대체 세트 삭제',{split:mix,missing:true},0,[60,0,0],r=>assert.match(r.notes,/대체 BOM 없음/));
test('분할 적용량 초과분 확인',{alt:100,split:{...mix,altQty:10}},10,[60,10,0],r=>assert.match(r.notes,/분할 수량 초과 10개/));
test('혼합 중 대체 사용량 0',{split:{...mix,baseQty:80},missing:true},20,[80,0,0],r=>assert.equal(r.notes,''));
test('공통 자재 잔여 수량 내에서만 대체 추천',{base:60,alt:20,split:mix,shared:70},10,[60,20,80],r=>{assert.equal(r.suggest.altQty,10);assert.equal(r.suggest.stillShort,10);});
test('공통 자재 잔여 0은 대체 추천 불가',{base:60,alt:20,split:mix,shared:60},0,[60,20,80],r=>assert.equal(r.suggest,null));
test('공통 자재 1장 부족은 목표 1개만 차감',{base:60,alt:20,split:mix,shared:79},19,[60,20,80],r=>assert.equal(r.suggest.altQty,19));
test('혼합 부족분에 포함된 공통 자재 중복 차감 방지',{base:60,alt:15,split:mix,shared:76},15,[60,20,80]);
console.log({ok,bad});

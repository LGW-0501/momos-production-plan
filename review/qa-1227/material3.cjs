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
const bom=(id,set_name,qty=1)=>({product_id:'p',material_id:id,set_name,qty,unit:'장'});
const mix={baseQty:60,altQty:20,altSet:'대체'};
function run({base=80,alt=0,choice='기본',split=null,missing=false,shared=false,multi=false,rates=[1,1],other=null,common2=null}={}){
  const DB={materials:[mat('a',base),mat('b',alt)],bom:[bom('a','기본'),...(missing?[]:[bom('b','대체')])]};
  if(shared!==false){DB.materials.push(mat('c',shared===true?80:shared));DB.bom.push(bom('c','기본',rates[0]),bom('c','대체',rates[1]));}
  if(other){DB.materials.push(mat('x',other.stock));DB.bom.push(bom('x','대체2'),bom('c','대체2',other.rate));}
  if(common2){DB.materials.push(mat('y',common2.stock));DB.bom.push(bom('y','기본',common2.base),bom('y','대체',common2.alt));}
  const c={DB,setInfo:(_,name)=>({priority:name==='기본'?1:2,auto:true}),fmt:String,unitOf:m=>m.unit};app.runInNewContext(c,{timeout:2000,contextCodeGeneration:{strings:false,wasm:false}});
  c.api.planSet.p=choice;if(split)c.api.planMix.p=split;
  const t=(date,qty,channel='일반')=>({date,product_id:p.id,qty,channel});
  const I={dT,dN,products:[p],safetyAuto:true,closed:{[dT]:true,[dN]:true},
    tallies:multi?[t(dT,40),t(dT,20,'네이버'),t(dN,60)]:[t(dT,60),t(dN,60)],
    machines:[{id:'M',name:'수동',kind:'수동',hours:8,speed:{200:10}}],
    lots:[{id:'1',bean,kg:16,useUntil:dN,roast_date:'2026-12-23'}],fin:[],...DB,planSet:c.api.planSet,planMix:c.api.planMix};
  const before=JSON.stringify(I),r=c.api.AP.plan(I,{}),notes=c.orderMaterialWarnings([{p,qty:50},{p,qty:30}]);
  const suggest=c.altSuggest(p,80);
  assert.equal(JSON.stringify(I),before);assert.equal(c.api.AP.plan(I,{}).sig,r.sig);
  const orders=Object.fromEntries(r.days[0].lines.map(x=>[x.ch,[x.conf,x.pack]]));
  assert.deepEqual(orders,multi?{'일반':[40,60],'네이버':[20,20]}:{'일반':[60,80]});
  const need=(id,i=0)=>r.mats.find(x=>x.id===id)?.need[i]||0;
  return {suggest,extra:need('x'),second:need('y'),carry:r.days[0].lines.reduce((n,x)=>n+(x.carryOut||0),0),today:[need('a'),need('b'),need('c')],next:[need('a',1),need('b',1)],notes:notes.join(' ')};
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
const mixed={base:60,alt:20,split:mix,rates:[1,2]};
test('공통 자재 1장·2장, 부족 1장만 반영',{...mixed,shared:99},19,[60,20,100],r=>{assert.equal(r.suggest.altQty,19);assert.match(r.notes,/부족 1장/);});
test('공통 자재 1장·2장, 기본 우선 배정 후 15개 가능',{...mixed,shared:90},15,[60,20,100],r=>assert.equal(r.suggest.altQty,15));
test('공통 자재 2장·1장, 기본 우선 배정 후 10개 가능',{...mixed,rates:[2,1],shared:130},10,[60,20,140],r=>assert.equal(r.suggest.altQty,10));
test('공통 자재 2장·1장, 대체 몫이 없으면 이월 0',{...mixed,rates:[2,1],shared:120},0,[60,20,140],r=>assert.equal(r.suggest,null));
test('공통 자재 1장·2장, 대체 봉투와 중복 차감 방지',{...mixed,alt:15,shared:90},15,[60,20,100]);
test('공통 자재 2장·1장, 기본 봉투와 중복 차감 방지',{...mixed,base:55,rates:[2,1],shared:130},15,[60,20,140]);
test('공통 자재 1장·2장, 복수 채널',{...mixed,multi:true,shared:90},15,[60,20,100]);
test('공통 자재 1장·2장, 충분하면 전량 이월',{...mixed,shared:100},20,[60,20,100]);
test('대체 수량보다 더 부족하면 기본 소요율로 전환',{...mixed,split:{...mix,baseQty:70,altQty:10},base:70,alt:10,shared:68},8,[70,10,90]);
test('공통 자재 소수 소요량, 일부만 남으면 내림',{...mixed,rates:[0.5,1.5],shared:58},18,[60,20,60]);
test('기본 부족량을 반영해도 주문에 모자라면 이월 0',{...mixed,base:55,rates:[2,1],shared:110},0,[60,20,140]);
test('기본 69개 생산 뒤 남은 1장으로 대체 1개 생산',{...mixed,split:{...mix,baseQty:70,altQty:10},base:70,alt:10,rates:[2,1],shared:139},10,[70,10,150],r=>{assert.equal(r.suggest.baseQty,69);assert.equal(r.suggest.altQty,1);});
test('두 번째 추천이 가능해도 기존 분할과 채널 주문 유지',{...mixed,shared:90,other:{stock:20,rate:1},multi:true},15,[60,20,100],r=>{assert.equal(r.suggest.to,'대체2');assert.equal(r.extra,0);});
test('대체 2번을 선택하면 대체 1번은 사용하지 않음',{...mixed,split:{...mix,altSet:'대체2'},shared:117,other:{stock:20,rate:3}},19,[60,0,120],r=>{assert.equal(r.extra,20);assert.match(r.notes,/부족 3장/);});
test('두 공통 자재 중 대체 가능량이 더 적은 재고 반영',{...mixed,shared:90,common2:{stock:130,base:2,alt:1}},10,[60,20,100],r=>assert.equal(r.second,140));
test('두 공통 자재와 전용 봉투 부족을 함께 반영',{...mixed,base:55,shared:90,common2:{stock:127,base:2,alt:1}},12,[60,20,100],r=>assert.equal(r.second,140));
console.log({ok,bad});

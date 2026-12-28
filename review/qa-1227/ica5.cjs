'use strict';
// node ica5.cjs index.html · No outgoing requests or writes. Uses isolated order and BOM fixtures.
const fs=require('node:fs'), assert=require('node:assert/strict'), vm=require('node:vm');
const src=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b='\n'){
  const i=src.indexOf(a), j=src.indexOf(b,i+a.length);
  assert(i>0 && j>i,a);return src.slice(i,j);
}
const app=new vm.Script([
  part('const matById ='),part('const matActive ='),part('const MAT_FULL  ='),part('const isFullBag ='),
  part('const BOM_BASE ='),part('const bomOf =','function setPlanSet('),
  part('function bomNeed(', 'function altSuggest('),part('function needOf(', 'const mixText ='),
  part('const CONSUME_BY_KIND =','/* ── 바깥에서 부르는 입구'),
  part('function matPlanIssue(', 'function matNeedRows('),part('const ordIca ='),
  part('const labelWorkDone =','const chRank ='),
  part('const OLOT_PFX =','const ordLotRows ='),part('function icaFullOf('),
  part('function bagMatOf(', 'const autoLotOf ='),part('function bagMatsAllowed(', 'function ordLotCheck('),
  part('function bagShortDirect(', '/* 부자재 차감 — ★'),
  'globalThis.choose=(s,m)=>{planSet.p=s;if(m)planMix.p=m;};'
].join('\n'));
const prod={id:'p',name:'시험',bean:'시험',ica:true,spec_g:1000};
const order={id:'o',product_id:'p',machine:'ICA',qty_plan:10,qty_done:0,work_date:'2026-12-28',status:'생산중'};
const mat=(id,kind,stock=50,name=id,attributes={})=>({id,kind,stock,name,unit:'EA',...attributes});
const full=mat('full','풀패키지'), valve=mat('v','기타',50,'이카 아로마밸브'), roll=mat('r','기타',50,'이카 롤패키지'), alt=mat('alt','풀패키지');
const row=(m,qty=1,set_name='기본')=>({product_id:'p',material_id:m.id,qty,set_name,unit:m.unit});
function setup(materials,bom=materials.map(m=>row(m)),lot=materials[0]){
 const DB=JSON.parse(JSON.stringify({materials,bom,material_moves:[],material_tasks:[]}));
 const c={DB,fmt:String,xh:s=>s.replace(/</g,'&lt;'),unitOf:m=>m.unit,stIdx:()=>0,prodById:()=>prod,labelKg1:()=>1,
   isMultiBatch:()=>false,ordBatchMms:()=>null,batchParts:()=>[],beanFreeKg:()=>16,today:()=>order.work_date,
   orderLotCheck:()=>null,orderMms:()=>[],needKg:()=>10,labelNeed:()=>({L:null,stock:0}),ordLabel:()=>'',
   SETTINGS:lot?{'olot.o':{mid:lot.id,rows:[{lot:'QA'}]}}:{},packState:()=>'풀패키지',bagNeedEa:(_,ea)=>ea};
 app.runInNewContext(c,{timeout:2000,contextCodeGeneration:{strings:false,wasm:false}});
 return c;
}
let ok=0,bad=0;
function check(name,c,fn){
 const b=JSON.stringify([c.DB,c.SETTINGS,order,prod]);
 try{ fn(c); assert.equal(JSON.stringify([c.DB,c.SETTINGS,order,prod]),b);ok++; }
 catch(e){bad++;console.error('FAIL',name,e.message);process.exitCode=1;}
}
function ready(c){
 const r=c.ordReady(order);
 assert.equal(r.noStart,false);assert.equal(r.bagNone,false);assert.deepEqual([...r.blocks],[]);
 return r.msgs.join(' ');
}
check('기본 풀패키지 충분',setup([full,valve]),c=>assert.equal(ready(c),''));
check('기타 기본 수동 차감 · 롤패키지',setup([roll,valve]),c=>assert.match(ready(c),/자동 차감 안 됨/));
check('수동 풀패키지 사용 안내',setup([{...full,consume_at:'manual'},valve]),c=>assert.match(ready(c),/자동 차감 안 됨/));
check('자동 차감으로 설정한 롤패키지',setup([{...roll,consume_at:'production'},valve]),c=>assert.equal(ready(c),''));
check('밸브만 존재',setup([valve]),c=>assert.match(ready(c),/포장재 미연결/));
check('기본 자재 없음',setup([]),c=>assert.match(ready(c),/ICA 자재 기준 없음/));
check('연결 끊김',setup([valve],[row(full),row(valve)]),c=>assert.match(ready(c),/자재 미지정/));
check('중지 품목',setup([{...full,active:false},valve]),c=>assert.match(ready(c),/사용 중지/));
check('풀패키지 수량 0',setup([full,valve],[row(full,0),row(valve)]),c=>assert.match(ready(c),/소요량 확인/));
check('밸브 부족 보존',setup([full,{...valve,stock:2}]),c=>assert.match(ready(c),/부족 8EA/));
check('음수 수량 유지',setup([{...full,stock:-7}]),c=>assert.match(ready(c),/-7EA · 부족 10EA/));
check('대체 선택으로 기본 부족이 가려짐',setup([{...full,stock:3},alt],[row(full),row(alt,1,'대체')]),c=>{
 c.choose('대체');const msg=ready(c);assert.match(msg,/기본/);assert.match(msg,/full 장부 3EA · 부족 7EA/);assert.equal(c.needOf(prod,10)[0].M.id,'alt');
});
check('대체의 부족은 실적 차감 부족이 아님',setup([full,{...alt,stock:3}],[row(full),row(alt,1,'대체')]),c=>{
 c.choose('대체');const msg=ready(c);assert.doesNotMatch(msg,/alt 장부/);assert.match(msg,/기본/);
});
check('분할 선택해도 기본 차감 경고',setup([{...full,stock:7},alt],[row(full),row(alt,1,'대체')]),c=>{
 c.choose('기본',{baseQty:5,altQty:5,altSet:'대체'});assert.match(ready(c),/full 장부 7EA · 부족 3EA/);
});
check('같은 자재 두 줄 합산',setup([{...full,stock:14}],[row(full),row(full)]),c=>assert.match(ready(c),/부족 6EA/));
check('실제 LOT 자재 불일치',setup([full,roll],[row(full)],roll),c=>assert.match(ready(c),/LOT.*다릅니다/));
check('문자 이스케이프',setup([{...full,name:'<시험>',stock:2}]),c=>assert.doesNotMatch(ready(c),/<시험>/));
check('생산중 풀패키지 부족 경고',setup([{...full,stock:4}]),c=>assert.equal(c.bagShortRun(order,10)[0]?.short,6));
check('생산중 자동 차감 롤패키지 부족 경고',setup([{...roll,stock:4,consume_at:'production'}]),c=>assert.equal(c.bagShortRun(order,10)[0]?.short,6));
check('대기 즉시완료 차단 조건 유지',setup([{...full,stock:4}]),c=>assert.equal(c.bagShortDirect({...order,status:'대기'},10).length,0));
check('생산중 일반 봉투 부족 경고 유지',setup([mat('b','봉투',1)]),c=>assert.equal(c.bagShortRun(order,10)[0]?.short,9));
check('생산중 수동 자재는 음수 예고 제외',setup([{...roll,stock:2}]),c=>assert.equal(c.bagShortRun(order,10).length,0));
check('공용 봉투 대기 즉시완료 차단 유지',setup([mat('b','봉투',1)]),c=>assert.equal(c.bagShortDirect({...order,status:'대기'},10)[0]?.short,9));
console.log({ok,bad});

// 통합 조회 수불 표시. 실제 화면 함수만 격리해서 실행하고, 운영 호출이나 저장은 하지 않는다.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b='\n'){
  const i=src.indexOf(a),j=src.indexOf(b,i+a.length);
  assert.ok(i>=0&&j>i,a);
  return src.slice(i,j);
}
const code=[part('const fmt = n =>'),part('const xh = s =>'),part('const natCmp ='),
  part('const MAT_FULL  =','/* 구분이 뭔지'),part('const matById ='),part('const unitOf  ='),
  part('function stockRoll(M){','function stockPackSize('),part('const FD_TABS =','let capaMode ='),
  'globalThis.filters=FD;'].join('\n');
const D='2026-12-29',P='2026-12-28',db={
  materials:[
    {id:'p',kind:'봉투',unit:'EA',name:'공용 봉투'},
    {id:'r',kind:'풀패키지',code:'CFP0105',unit:'m',name:'사업자 자동롤'},
    {id:'o',kind:'풀패키지',code:'CFE0004F',unit:'EA',name:'이전 자동필름'},
    {id:'s',kind:'라벨',name:'공용 라벨'}, {id:'a',kind:'풀패키지',unit:'EA',name:'에스쇼콜라 파우치'},
    {id:'u',kind:'미등록',name:'미정'}],
  material_moves:[],stock_moves:[],adjust:[],mms:[],logs:[],consumptions:[],products:[],machines:[],
  workers:[],orders:[],qc_rejections:[]
};
const el={},get=id=>id==='fdBeanHint'?null:el[id]??={innerHTML:'',value:''};
let table,saved;
const text=s=>s.replace(/<[^>]*>/g,'').replace(/&lt;/g,'<').replace(/&gt;/g,'>');
const c=vm.createContext({DB:db,$:get,oldLimited:()=>false,wantFrom:()=>{},lotRefLog:()=>null,
  lotLedger:()=>[],dtFull:String,codeKey:s=>s,prodById:()=>null,specLabel:String,batchParts:()=>[],lotOf:()=>'',
  PQCL:()=>[{date:D,type:'포장',qty:2}],tbl:(id,headers,rows)=>{table={id,headers,rows}},
  csv:(name,h,b)=>{saved={name,h,b}},document:{
    querySelectorAll:sel=>sel==='#fdTbl thead th'?table.headers.map(innerText=>({innerText})):
      table.rows.map(r=>({children:Array.from(r.matchAll(/<td[^>]*>(.*?)<\/td>/g),m=>({innerText:text(m[1])}))}))
  }});
vm.runInContext(code,c,{timeout:1000});
function load(tab='mat'){
  const before=JSON.stringify(db);
  c.setFdTab(tab);
  assert.equal(JSON.stringify(db),before);
  assert.equal(table.id,'fdTbl');
  c.csvFind();
  assert.equal(saved.b.length,table.rows.length);
  return get('fdCards').innerHTML;
}
const cols=h=>Array.from(h.matchAll(/<tr>(.*?)<\/tr>/g),m=>
  Array.from(m[1].matchAll(/<td[^>]*>(.*?)<\/td>/g),v=>text(v[1]))).filter(x=>x.length);
const row=(h,u)=>cols(h).find(v=>v[0]===u);
const add=(id,qty,date=D,note='')=>db.material_moves.push({material_id:id,date,qty,kind:qty>0?'입고':'생산',note});
add('p',30);add('p',-5);add('r',2.0);add('r',-1.6);
let h=load();
if(process.argv.includes('--baseline')){
  console.log(text(h));assert.match(text(h),/25\.4/);
  db.material_moves.reverse();assert.match(text(load()),/25\.4 m/);
  console.log('Reproduced mixed quantities and first-row unit drift');process.exit(0);
}
assert.doesNotMatch(h,/25\.4/);
assert.deepEqual(row(h,'장'),['장','2','30','5','+25']);
assert.deepEqual(row(h,'m'),['m','2','2','1.6','+0.4']);
db.material_moves.reverse();assert.deepEqual(cols(load()),cols(h));
add('r',-0.001,D,'LOT M1');add('r',-0.2,P);add('s',-2);add('a',5);add('o',3);add('u',99);add('unknown',17);
h=load();
assert.deepEqual(row(h,'m'),['m','4','2','1.801','+0.199']);
assert.deepEqual(row(h,'EA'),['EA','1','3','0','+3']);
assert.deepEqual(row(h,'장'),['장','4','35','7','+28']);
assert.match(text(h),/단위 미확인 2건/);assert.equal(cols(h).length,3);
assert.ok(saved.b.some(a=>a[5]==='-0.001 m'));assert.ok(saved.b.some(a=>a[5]==='+99 단위 미확인'));
get('fdFrom').value=D;get('fdTo').value=D;get('fdQ').value='사업자 자동롤';
assert.deepEqual(cols(load()),[['m','3','2','1.601','+0.399']]);
c.filters.lot='M1';assert.deepEqual(cols(load()),[['m','1','0','0.001','-0.001']]);
c.filters.lot='빗나감';assert.match(text(load()),/0건/);assert.equal(saved.b.length,0);
c.fdReset();get('fdQ').value='미정';assert.match(text(load()),/단위 미확인 1건/);assert.equal(cols(load()).length,0);
c.fdReset();
for(const [unit,qty,material_id] of [['ea',1],['EA',25,'p'],[' M ',-0.401,'r'],['KG',0.105],['',4],['',5]]){
  db.stock_moves.push({move_date:D,reason:'조정',qty,unit,material_id});
}
db.adjust.push({adj_date:D,kind:'기타',delta:-0.1});
h=load('adj');
assert.deepEqual(row(h,'kg'),['kg','2','0.105','0.1','+0.005']);
assert.deepEqual(row(h,'EA'),['EA','1','1','0','+1']);
assert.deepEqual(row(h,'장'),['장','1','25','0','+25']);
assert.deepEqual(row(h,'m'),['m','1','0','0.401','-0.401']);
assert.match(text(h),/단위 미확인 2건/);assert.ok(saved.b.some(a=>a[5]==='-0.401 m'));
db.stock_moves.push({kind:'원두',move_date:D,reason:'입고',bean:'샘플',qty:1.001});
h=load('bean');assert.deepEqual(cols(h),[['kg','1','1.001','0','+1.001']]);
assert.equal(saved.h[4],'kg');assert.equal(saved.b[0][4],'+1.001');
db.orders.push({status:'검수완료',qty_done:5,qc_at:D},{status:'출고완료',qty_done:4,ship_at:D});
h=load('ship');assert.match(text(h),/대기 포함.*9 EA/);assert.doesNotMatch(h,/입고\(\+\)/);
h=load('ng');assert.match(text(h),/부적합 수량2 EA/);
h=load('qc');assert.match(text(h),/정상1 건/);
assert.equal(c.fdMoveNum(-0.00001),'0');
console.log('PASS mixed movements by unit, precision, legacy rolls, unknowns, dates, multi-key search, LOT, adjustments, bean CSV, ship, QC and NG. No writes.');

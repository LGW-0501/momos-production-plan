// QA-1227-05. Run against the unchanged baseline or a candidate; no application bootstrap or live I/O.
const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const src = fs.readFileSync(process.argv[2], 'utf8');
function span(a,b) {
  const i=src.indexOf(a), j=src.indexOf(b,i+a.length);
  if(i<0 || j<0) throw Error('missing '+a);
  return src.slice(i,j);
}
function line(a) { return span(a,'\n'); }
const engine = span('const AP_DEFAULTS = Object.freeze(', 'if (typeof module !== "undefined") module.exports = { AP, AP_DEFAULTS }');
const legacy = [
  'const SETTINGS={mach_rule:{on:true}}, DB={machines:[]}, AGG_BLEND=["에스쇼콜라"], costcoOnlyBean=()=>false;',
  line('const bucketOf = '), line('const isGround = '),
  span('const machHours = ', '\n\n/*'),
  span('const minEa = m =>','/* 배분 칸을 직접'),
  line('const MACH_RULE_SMALL = '),line('const machRuleCfg = '),
  span('function machRule(p, qtySum){','const MACH_CTX = '),
  span('function machKind(name){','\n/*')
].join('\n');
const ctx=vm.createContext(Object.create(null),{codeGeneration:{strings:false,wasm:false}});
vm.runInContext(engine+'\n'+legacy,ctx,{timeout:1500});
const run=expr=>JSON.parse(vm.runInContext('JSON.stringify('+expr+')',ctx,{timeout:1500}));
let ok=0, bad=0;
function check(test,actual,expected) {
  try { assert.deepEqual(actual,expected); ok++; }
  catch(e) {bad++; console.log('FAIL',test,JSON.stringify(actual),'expected',JSON.stringify(expected));}
}
const d='2026-12-28', next='2026-12-29', name='에스쇼콜라';
const product={id:'p',name:name+' 사업자',bean:name,spec_g:100,grind:'홀빈',ica:true,biz_only:true};
const machine=(id,name,kind)=>({id,name,kind,hours:8,start:'09:00',can_grind:true,speed:{100:10,200:10,250:40,1000:35},s100:600,s200:600,s1000:2100});
const ic=machine('i','ICA','이카'),man=machine('m','수동 2구','수동'), rep=machine('r','리팩','리팩'), rot=machine('t','수동 로터리','로터리'), all=[ic,rep,rot,man];
function ap(ms,patch={},machine=null){
  const I={dT:d,dN:next,products:[{...product,...patch}],machines:ms,tallies:[d,next].map(date=>({date,product_id:'p',qty:20,channel:'일반'})),
    closed:{[d]:true,[next]:true},lots:[{id:'1',bean:name,roast_date:d,kg:100}],materials:[{id:'b',stock:100,unit:'EA'}],
    bom:[{product_id:'p',material_id:'b',qty:1,unit:'EA'}],cfg:{targetOn:false}};
  const edits=machine?{[d+'|p|일반']:{machine}}:{};
  const r=run('AP.plan('+JSON.stringify(I)+','+JSON.stringify(edits)+')');
  return {job:r.days[0].jobs[0],prep:r.prep};
}
function expectJob(title,ms,patch,override,id,un=0){
  const j=ap(ms,patch,override).job;
  check(title,[j.segs.map(s=>s.m),j.un,j.segs.reduce((n,s)=>n+s.ea,0)+j.un],[id?[id]:[],un,20]);
}
expectJob('AP 100g ICA 체크',all,{},null,'m');
expectJob('AP 100g 수동 없음',[ic,rep,rot],{},null,null,20);
expectJob('AP 100g ICA 강제지정',all,{},'i',null,20);
expectJob('AP 100g 수동 명칭의 ICA 전용',[{...man,ica_only:true}],{ica:false},null,null,20);
expectJob('AP 100g 수동 비가동',[ic,{...man,active:false}],{},null,null,20);
expectJob('AP 100g 수동 속도 미등록',[ic,{...man,speed:{}}],{},null,null,20);
expectJob('AP 100g 분쇄 불가',[ic,{...man,can_grind:false}],{grind:'분쇄'},null,null,20);
expectJob('AP 100g 분쇄 수동 미등록 시 부족분 보존',[ic],{grind:'분쇄',ica:false},null,null,20);
expectJob('AP ICA 1kg',all,{spec_g:1000},null,'i');
expectJob('AP ICA 250g',all,{spec_g:250},null,'i');
expectJob('AP ICA 사업자 미확인',all,{spec_g:1000,biz_only:false},null,null,20);
expectJob('AP 블렌드 200g',all,{spec_g:200,ica:false},null,'r');
check('AP 다음 날 선포장 100g',ap(all).prep.items.map(x=>x.m),['m']);
check('AP 다음 날 선포장 수동 없음',ap([ic]).prep.items.length,0);
function old(ms,on,patch={},manual=null){
  const p={...product,...patch};
  const q=JSON.stringify({p,ms,on,manual});
  const R=run('(()=>{ const {p,ms,on,manual}='+q+'; DB.machines=ms; SETTINGS.mach_rule.on=on; planAlloc=manual?{p:manual}:{}; const r={p,ea:20}; allocate([r]); return [r.alloc,r.unalloc,defMachFor(p)?.id||null,r.flag]; })()');
  return R;
}
for(const on of [true,false]){
  check('생산계획 ICA 체크 '+on,old(all,on),[{m:20},0,'m',{}]);
  check('생산계획 수동 미등록 '+on,old([ic,rep,rot],on),[{},20,null,{}]);
  check('생산계획 수동 비가동 '+on,old([ic,{...man,active:false}],on),[{},20,null,{}]);
  check('생산계획 수동 부족 '+on,old([ic,{...man,hours:1/60}],on),[{m:10},10,'m',{}]);
  check('생산계획 수동 분쇄 불가 '+on,old([ic,{...man,can_grind:false}],on,{grind:'분쇄'}),[{},20,null,{}]);
  check('생산계획 1kg 회귀 '+on,old(all,on,{spec_g:1000}),[{i:20},0,'i',{}]);
  check('생산계획 이전 강제 값 불가 표시 '+on,old(all,on,{},{i:20})[3],{i:'no'});
}
console.log('QA-1227-05',JSON.stringify({ok,bad}));
if(bad) process.exitCode=1;

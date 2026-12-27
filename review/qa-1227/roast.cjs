// Isolated function tests. Only selected MES logic is evaluated, never app startup.
'use strict';
const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const src=fs.readFileSync(process.argv[2],'utf8');
function take(from,to){
  const a=src.indexOf(from), b=src.indexOf(to,a);
  if(a<0||b<a) throw new Error('Missing MES block '+from);
  return src.slice(a,b);
}
const context=vm.createContext({}, {codeGeneration:{strings:false,wasm:false}});
const code=[
  'const DB={beans:[],roasters:[],bean_roasters:[]}, SETTINGS={}, window={}; let events=[], fake=[], mode="auto";',
  'const fmt=String, toast=x=>events.push(x), planSettingPending=()=>false, roastWeightIssues=()=>[], reqNeedRows=()=>fake, planNoSpec=()=>[], rpPendLate=()=>0, uid=()=>String(events.length), reqMode=()=>mode;',
  "const controls={}, $=id=>controls[id]??={dataset:{}}, workersABC=()=>[], today=()=>'2026-12-27', renderBeanUse=()=>{}, incomingNow=()=>({}), roastIssue=()=>false, tbl=()=>{}, WD=[], dowOf=()=>0, rstKey=()=>'', inp=()=>'', chk=()=>'';",
  take('function renderReq(){','/* 카드 안의 원두 한 건 */'),
  take('const beanInfo = n =>','\n'),
  take('const BKR_KEY =','async function editBatchKgRules('),
  take('let reqRows = [];','const reqMode ='),
  take(src.includes('function reqUnassigned(r)')?'function reqUnassigned(r)':'function loadNeed(){','function clearAssign()'),
  take('function itemCard(r){','/* 그 원두의 로스터기별 행'),
  "const mmsCodeOf=()=>'',beanHelp=()=>'';",
  'function testInput(input){ DB.roasting=[]; DB.beans=input.beans; DB.roasters=input.roasters; DB.bean_roasters=input.rules; reqRows=input.rows; fake=input.fake; mode=input.mode; events=[]; if(mode==="preview")renderReq();else if(fake.length)loadNeed(); else fillAssign(false);return JSON.stringify({pending:controls.reqPending.innerHTML,board:controls.reqBoard.innerHTML,msg:events.at(-1),rows:reqRows.map(r=>({id:r.roaster_id,...reqCalc(r),card:itemCard(r)}))}); }'
].join('\n');
new vm.Script(code).runInContext(context,{timeout:1000});
const roaster=(id,extra={})=>({name:id,id,active:true,cap_kg:20,yield_pct:80,...extra});
const row=(bean,id=null,need=17.5)=>({id:bean,bean,roaster_id:id,need_kg:need});
const rule=(bean,id,allowed=false,batch_kg=0)=>({bean,roaster_id:id,allowed,batch_kg});
const name='가상원두', denied=rule(name,'S35');
function run({roasters=[roaster('S35')],machine='S35_블렌드',rules=[denied],rows=[row(name)],fake=[],mode='auto'}={}){
  const input={beans:[{name,machine}],roasters,rules,rows,fake,mode};
  return JSON.parse(new vm.Script('testInput('+JSON.stringify(input)+')').runInContext(context,{timeout:1000}));
}
function pending(x){
  const r=x.rows[0];
  assert.equal(r.need,17.5);
  assert.equal(r.id,null);
  assert.equal(r.out,0);
  assert.match(x.msg,/미지정 1건/);
  assert.match(x.msg,/17\.5kg/);
  assert.doesNotMatch(x.msg,/배정했습니다/);
  assert.match(x.pending,/로스터기 미지정 1건/);
  assert.match(x.pending,/필요 17\.5kg/);
  assert.doesNotMatch(x.board,/value="가상원두"/);
  assert.match(r.card,/로스터기 지정 필요/);
  assert.match(r.card,/value="17\.5"/);
}
let passed=0,failed=0;
function check(label,cb){
  try {cb();passed++;console.log('PASS '+label)}
  catch(err){failed++;console.log('FAIL '+label+' '+err.message.slice(0,130));process.exitCode=1;}
}
const blocked=run();
console.log(JSON.stringify({notice:blocked.msg,assigned:blocked.rows[0].id,need:blocked.rows[0].need,output:blocked.rows[0].out}));
check('머신 종류 지정 + 전부 불가',()=>pending(blocked));
check('이름 규칙 지정 + 전부 불가',()=>pending(run({machine:'싱글'})));
check('기존 배정 후 사용 금지',()=>pending(run({rows:[row(name,'S35')]})));
check('0kg 투입 로스터기',()=>pending(run({rules:[],roasters:[roaster('S35',{cap_kg:0})]})));
check('설정한 머신 비가동 시 무관한 활성 설비에 자동 배정 금지',()=>pending(run({rules:[],roasters:[roaster('S35',{active:false}),roaster('P60')]})));
check('이름 규칙의 지정 설비가 없을 때 임의 배정 금지',()=>pending(run({machine:'싱글',rules:[],roasters:[roaster('P60')]})));
check('허용되는 로스터기에만 배정하고 설정 투입량과 수율 반영',()=>{
  const x=run({machine:'S35_블렌드 / P60_블렌드',rules:[denied,rule(name,'P60',true,10)],roasters:[roaster('S35'),roaster('P60')]});
  assert.equal(x.rows[0].id,'P60');assert.equal(x.rows[0].n,3);assert.equal(x.rows[0].out,24);assert.equal(x.rows[0].green,30);assert.match(x.msg,/1건 배정했습니다/);
});
check('일부 미배정과 기존 정상 행 유지',()=>{
  const x=run({rows:[row(name),row('가상B','S35',10)]}); pending(x);assert.equal(x.rows[1].id,'S35');assert.equal(x.rows[1].out,16);
});
check('부족분 불러오기 경로',()=>pending(run({fake:[{b:name,lack:17.5,pend:0}]})));
check('정상 이름 규칙 유지',()=>assert.equal(run({machine:'싱글',rules:[]}).rows[0].id,'S35'));
check('일부 설비 능력 초과 시 다른 적격 설비 선택',()=>assert.equal(run({machine:'',rules:[],roasters:[roaster('S35',{day_batch:1}),roaster('P60',{day_batch:2})]}).rows[0].id,'P60'));
check('수동 지정 모드 자동배정 금지',()=>{const x=run({mode:'none',rules:[],fake:[{b:name,lack:17.5,pend:0}]}); assert.equal(x.rows[0].id,null);assert.match(x.pending,/value="17\.5"/);});
check('기존 설비 비가동 시 누락 없이 미지정 카드에 표시',()=>{
  const x=run({mode:'preview',roasters:[roaster('S35',{active:false})],rules:[],rows:[row(name,'S35')]});
  assert.match(x.pending,/value="17\.5"/);assert.doesNotMatch(x.board,/value="가상원두"/);
});
check('기존 배정 변경 없는 경우 허위 0건 성공 안내 금지',()=>{
  const x=run({rules:[],rows:[row(name,'S35')]});
  assert.doesNotMatch(x.msg,/0건 배정했습니다/);assert.equal(x.pending,'');assert.match(x.board,/value="가상원두"/);
});
console.log('QA-1227-04 '+passed+' passed, '+failed+' failed');

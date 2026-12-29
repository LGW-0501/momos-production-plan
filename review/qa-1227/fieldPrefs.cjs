// Isolated row editor tests. No page startup, browser, network or persistent data.
'use strict';
const vm = require('node:vm'), assert = require('node:assert/strict');
const html = require('node:fs').readFileSync(process.argv[2] || 'index.html', 'utf8');
function take(start, end, through=false) {
  const a = html.indexOf(start), b = html.indexOf(end, a);
  assert.ok(a !== -1 && b > a, 'Missing block ' + start);
  return html.slice(a,b+(through?end.length:0));
}
const code = [
  take('const PART_DEF =','\n'), take('const PART_OLD =','\n'), take('const partList =','\n'),
  take('const BKG_KEY =','function setBatchKgDefault('), take('const BKR_KEY =','async function editBatchKgRules('),
  take('const CLOSE_AUTO =','const CLOSE_DEFAULT ='), take('const CLOSE_ITEMS2_KEY =','\n'),
  take('function closeItemText(it)','\n'),
  ...['saveRowPref','editPartList','editBatchKgRules','editCloseItems'].map(n=>take('async function '+n+'(', '\n}', true))
].join('\n');
const clone = value=>JSON.parse(JSON.stringify(value));
const settings = {
  worker_parts:{w:['검수']}, other:{keep:true},
  close_items2:{floor:[{id:'orders',auto:'orders'},{id:'m1',t:'설비 점검'}], qc:[{id:'qc',auto:'qc'}]}
};
const saved=[], rendered=[], audit=[], messages=[];
let admin=true, role='admin', answer=()=>null, clear=false, fail=false;
const env = vm.createContext({
  SETTINGS:settings, DB:{beans:[{name:'테스트',machine:'블렌드'}],roasters:[{name:'S35'}, {name:'OFF',active:false}]},
  isSystemAdmin:()=>admin, loginRole:()=>role, toast:v=>messages.push(v), errQuiet:e=>{throw e;},
  settingSig:JSON.stringify, fmt:String, logAudit:(...v)=>audit.push(v),
  closeTeam:()=>'floor', closeTeams:()=>[{id:'floor',name:'현장'}], closeItems:team=>settings.close_items2[team],
  renderBase:()=>rendered.push('base'), renderPlan:()=>rendered.push('plan'), renderWork:()=>rendered.push('work'), renderClose:()=>rendered.push('close'),
  mesRowsDialog:async d=>{
    assert.ok(d.columns.length && d.columns.every(c=>c.label));
    const result = answer(d);
    if (result !== null) assert.equal(d.validate(result),'');
    return result;
  },
  ask:async(_,options)=>{ assert.equal(options.yes,'모두 삭제'); return clear; },
  saveSetting:async (key,v,o)=>{
    assert.equal(o.confirmFirst,true);
    if (fail) return {ok:false,message:'테스트 오류'};
    saved.push(key); settings[key]=clone(v); return {ok:true};
  }
}, {codeGeneration:{strings:false,wasm:false}});
new vm.Script(code).runInContext(env,{timeout:1000});
(async()=>{
  const initial=clone(settings);
  for (const fn of [env.editBatchKgRules,env.editPartList,env.editCloseItems]) await fn();
  assert.deepEqual(settings,initial);
  admin=false; role='worker';
  answer=()=>assert.fail('admin only');
  await env.editPartList(); await env.editCloseItems();
  assert.equal(saved.length,0);
  admin=true;
  answer=d=>{
    assert.equal(d.maxRows,12);
    assert.deepEqual(clone(d.rows[0]),['자동']);
    assert.ok(d.validate([]) && d.validate([['중복'],['중복']]) && d.validate([['12345678901']]));
    assert.ok(d.validate(Array.from({length:13}, (_,i)=>['파트'+i])));
    return d.mapPaste([['검수, 출고','수동'],['시험']]);
  };
  fail=true; await env.editPartList(); fail=false;
  assert.deepEqual(settings,initial); assert.equal(audit.length,0); assert.equal(rendered.length,0);
  await env.editPartList();
  assert.deepEqual(settings.worker_part_list,['검수','출고','수동','시험']); assert.equal(audit.length,1);
  answer=d=>{
    assert.equal(d.columns.length,3); assert.equal(d.allowEmpty,true);
    assert.ok(d.columns[0].list.includes('블렌드')); assert.ok(d.columns[2].list.includes('S35'));
    assert.ok(!d.columns[2].list.includes('OFF'));
    assert.ok(d.rows.some(r=>r[1]==='0'));
    for (const bad of [['','1'],['원두',''],['원두','-5'],['원두','abc'],['원두','1e999']]) assert.ok(d.validate([bad]));
    return d.mapPaste([['하바나 싱글 10.5 kg S35'],['싱글','15kg',''],['블렌드','0','S35']]);
  };
  await env.editBatchKgRules();
  assert.deepEqual(settings.batch_kg_rules,[
    {match:'하바나 싱글',kg:10.5,roaster:'S35'},{match:'싱글',kg:15,roaster:''},{match:'블렌드',kg:0,roaster:'S35'}
  ]);
  answer=()=>[];
  await env.editBatchKgRules(); assert.equal(settings.batch_kg_rules.length,3);
  clear=true; await env.editBatchKgRules(); assert.deepEqual(settings.batch_kg_rules,[]);
  admin=false; role='admin';
  answer=d=>{
    assert.equal(d.columns.length,2);
    assert.ok(d.validate([]) && d.validate([['오입력','']]) && d.validate([[d.rows[0][0],'이중입력']]));
    assert.ok(d.validate([d.rows[0],d.rows[0]]));
    assert.deepEqual(clone(d.mapPaste([['[orders]'],['설비 점검']])),clone(d.rows));
    return [d.rows[1],...d.mapPaste([['[orders]'],['[labels]'],['청소']])];
  };
  await env.editCloseItems();
  const floor=settings.close_items2.floor;
  assert.deepEqual(floor.slice(0,3),[{id:'m1',t:'설비 점검'},{id:'orders',auto:'orders'},{id:'labels',auto:'labels'}]);
  assert.ok(floor[3].id.startsWith('m') && floor[3].id!=='m1' && floor[3].t==='청소');
  assert.deepEqual(settings.close_items2.qc,initial.close_items2.qc);
  answer=d=>{settings.close_items2.floor=[{id:'m2',t:'다른 사용자 변경'}]; return d.rows;};
  await env.editCloseItems();
  assert.match(messages.at(-1),/입력 중 설정이 변경/);
  assert.equal(settings.close_items2.floor[0].id,'m2');
  assert.deepEqual(settings.worker_parts,initial.worker_parts);
  assert.deepEqual(settings.other,initial.other);
  assert.deepEqual(saved,['worker_part_list','batch_kg_rules','batch_kg_rules','close_items2']);
  assert.deepEqual(rendered,['base','plan','work','plan','work','close']);
  console.log('PASS fieldPrefs — three row editors, paste, ordering, validation, roles, cancellation, stale and failed saves');
})().catch(err=>{console.error(err); process.exitCode=1;});

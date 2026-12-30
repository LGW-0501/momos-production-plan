'use strict';
// Synthetic plans only. Nothing in this file connects to MES or the network.
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const html = fs.readFileSync(process.argv[2], 'utf8');
function part(start,end) {
  const from=html.indexOf(start), to=html.indexOf(end,from+1);
  assert(from>=0 && to>from,start);
  return html.slice(from,to);
}
const script = new vm.Script([
  part('const USE_REASONS = [','];')+'];',
  part('async function assignUse(bean, suggestKg){','async function delUse(id){'),
  part('function roastDateValid(','function orderBatchKey('),
  part('function rcvInputIssue(','function rcvLineIssue('),
  part('function rcvWholeIssue(','function csvNeed(){')
].join('\n'));
const D='2026-12-30', bean='시험 원두';
const copy=x=>JSON.parse(JSON.stringify(x));
function setup(opts={}) {
  const plan={bean,id:'p',plan_date:D,batches:2,plan_kg:4,received_kg:3.5,done:false};
  const sent=[], forms=[], confirms=[], toasts=[], users=[], asOf={value:D};
  const c = {
    DB:{roasting:[plan],mms:[{bean,roast_date:D,batch:1}]}, CURRENT_USER:'작업자',
    today:()=>D, $:id=>{assert.equal(id,'asOf');return asOf;},
    fmt:String, uid:()=>'test', toast:x=>toasts.push(x), sb:!!opts.online,
    batchNo:x=>'B'+x.batch, renderAll(){},renderRoast(){},
    requireUser:async o=>{users.push(o?.ask);return opts.deny!==users.length;},
    mesRowsDialog:async o=>{
      forms.push(o);
      assert.equal(o.maxRows,1);assert.equal(o.allowEmpty,false);assert.equal(o.rows.length,1);
      assert(o.hint.includes(D) && o.hint.includes(bean));
      opts.edit?.({plan,c,asOf});
      if(!opts.row) return null;
      assert.equal(o.validate([opts.row]),'');
      return [opts.row];
    },
    mesUseBean:async a=>{sent.push(['use',copy(a)]);return {ok:true};},
    mesTell:async r=>assert(r.ok),
    mesUpsertRoast:async a=>{
      sent.push(['save',copy(a)]);
      if(opts.fail) return {ok:false,message:'실패'};
      if(!opts.online) Object.assign(plan,a.patch);
      return {ok:true};
    },
    pullWhere:async(t,k,id)=>{
      assert.deepEqual([t,k,id],['roasting','id','p']);
      if(!opts.stale) c.DB.roasting=[{...plan,...sent[0][1].patch}];
    },
    ask:async (msg,opt)=>{
      confirms.push([msg,opt]);opts.confirm?.(c.DB.roasting[0]);
      return !!opts.yes;
    },
    mesReceivePlan:async a=>{sent.push(['receive',copy(a)]);return {ok:true,made:[]};},
    pullAfterReceive:async()=>{},
  };
  vm.createContext(c); script.runInContext(c);
  return {c,forms,sent,toasts,confirms,users};
}
async function use(opts={}) {
  const t=setup(opts);await t.c.assignUse(bean,-1.25);return t;
}
async function quick(opts={}) {
  const t=setup(opts);await t.c.quickReceive('p');return t;
}
(async()=>{
  const u=await use();
  assert.deepEqual(u.sent,[]);assert.equal(u.forms.length,1);
  const f=u.forms[0], reasons=f.columns[1].options.slice(1);
  assert.deepEqual(copy(f.rows),[['1.25','용도 선택','']]);assert.equal(reasons.length,8);
  for(const reason of reasons) assert.equal(f.validate([['0.001',reason,'']]),'');
  for(const qty of ['', '-1','0','1.2345','1e3','5g','Infinity']) assert(f.validate([[qty,'음료용','']]));
  for(const reason of ['용도 선택','','누락']) assert(f.validate([['3',reason,'']]));
  const row=['0.125','음료용',' 기록 '];
  assert.deepEqual((await use({row})).sent,[['use',{bean,kg:.125,reason:'음료용',note:'기록',date:D,idem:'ub-test'}]]);
  for(const edit of [({asOf})=>asOf.value='2026-12-31',({c})=>c.CURRENT_USER='다른 작업자'])
    assert.deepEqual((await use({row,edit})).sent,[]);
  assert.equal((await use({row,deny:1})).forms.length,0);

  const q=await quick(), r=q.forms[0];
  assert.equal(q.forms.length,1);assert.deepEqual(q.sent,[]);
  assert.deepEqual(copy(r.rows),[['3.5','2']]);
  for(const pair of [['','1'],['2',''],['2','1.1'],['0.01','2'],['1.001','1'],['1','-2'],['1','99'],['2','0'],['1','1e1']])
    assert(r.validate([pair]),JSON.stringify(pair));
  const opt={row:['6.25','2'],yes:true}, save=['save',{id:'p',patch:{plan_kg:6.25,batches:2},idem:'rq-p-test'}];
  for(const online of [false,true]) {
    const t=await quick({...opt,online});
    assert.deepEqual(t.sent,[save,['receive',{plan_id:'p',kg:6.25,batches:2,idem:'rp-p-test'}]]);
    assert.deepEqual(t.users,[undefined,'원두 입고']);
    assert.equal(t.forms.length,1);assert.equal(t.confirms.length,1);
    assert.match(t.confirms[0][0],/6\.25kg.*2개 배치/);assert.match(t.confirms[0][0],/B2  3\.12kg[\s\S]*B3  3\.13kg/);
    assert(t.confirms[0][1].title.includes(D));
  }
  for(const edit of [({plan})=>plan.done=true,({plan})=>plan.plan_kg=5,({plan})=>plan.plan_date='2027-01-01',
                     ({c})=>c.DB.roasting=[],({c})=>c.CURRENT_USER='다른 작업자'])
    assert.deepEqual((await quick({...opt,edit})).sent,[]);
  for(const extra of [{deny:2},{fail:true},{yes:false},{online:true,stale:true},{confirm:p=>p.batches=4}])
    assert.deepEqual((await quick({...opt,...extra})).sent,[save]);
  console.log('PASS quickFields: usage reasons, quantity, date, operator, plan edits, cancel, stale refresh, preview, save and receive');
})().catch(e=>{console.error(e);process.exitCode=1;});

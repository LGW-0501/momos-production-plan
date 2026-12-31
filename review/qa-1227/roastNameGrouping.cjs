'use strict';
// node review/qa-1227/roastNameGrouping.cjs index.html
// Render the application's incoming batches. Stop at takeSel, before any receipt is saved.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const html = fs.readFileSync(process.argv[2] || 'index.html', 'utf8');
const start = html.indexOf('function receiptBeanResolver(');
const next = html.indexOf('function pendingNos(', start);
const render = html.indexOf('function renderIn()', next);
const end = html.indexOf('\n}', render);
assert(start > 0 && next > start && render > next && end > render, 'receipt screen source');
const script = new vm.Script(html.slice(start, next) + html.slice(next, end + 2));

const winter = '스무 번째 겨울 블렌드';
const alias = '시즈널 블렌드 겨울 스무 번째 겨울';
const other = alias + ' 디카페인';
const day = '2026-12-31';
const ids = ['a1', 'a2', 'a3', 'a4', 'b1'];
const text = s => s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

function fixture() {
  const DB = {
    beans: [{name:winter, mms_code:'MMS0571'}, {name:other, mms_code:'MMS0999'}],
    mms: [], roasting: [], roast_lines: []
  };
  function plan(id, bean, count, kg, done=false) {
    DB.roasting.push({id, bean, plan_date:day, done, roaster:'R'});
    for (let seq=1; seq<=count; seq++) {
      DB.roast_lines.push({id:id+seq, plan_id:id, bean, seq, roast_date:day, kg, done});
    }
  }
  plan('a', winter, 4, 26);
  plan('b', alias, 1, 26);
  plan('c', other, 1, 11);
  plan('d', winter, 1, 20, true);
  const elements = {}, submissions = [];
  const c = {
    DB, IN_SEL:new Set(), today:()=>day, fmt:String, xh:String, rstTag:String,
    $:id=>elements[id] ||= {}, beanCmp:(a,b)=>a.localeCompare(b), roastRank:()=>0,
    mmsCodeOf:bean=>DB.beans.find(b=>b.name===bean)?.mms_code || '',
    ensureLines:r=>DB.roast_lines.filter(l=>l.plan_id===r.id),
    batchShort:m=>m.roast_date.slice(-2)+String(m.batch).padStart(2,'0'),
    batchFull:m=>m.roast_date+'-'+m.batch,
    can:()=>true, isSmallBatch:()=>false, isBigBatch:()=>false, planPerOfLine:()=>26,
    syncInboundAccess:()=>{}, lockActionControls:()=>{},
    tbl:(id,head,body,foot)=>{ c.table={head,body,foot}; },
    takeSel:async()=>{ submissions.push([...c.IN_SEL].sort()); }
  };
  script.runInNewContext(c);
  return {c, elements, submissions};
}

async function partialReceipt() {
  const {c,elements,submissions} = fixture();
  c.DB.roasting.find(p=>p.id==='a').done = true;
  [26, 26.15, 26.17, 26.15].forEach((kg,i)=>{
    const batch = i+1, id = 'mms-'+(3100+batch);
    const line = c.DB.roast_lines.find(l=>l.id==='a'+batch);
    Object.assign(line, {kg, done:true, mms_id:id, batch_no:batch});
    c.DB.mms.push({id, bean:winter, roast_date:day, in_date:day, batch,
      in_kg:kg, stock_kg:kg-1, lot:String(3100+batch)});
  });
  const waiting = c.DB.roast_lines.find(l=>l.id==='b1');
  Object.assign(waiting, {kg:2, batch_no:null});
  const before = JSON.stringify(c.DB);
  c.isSmallBatch=(name,kg)=>name===winter && kg<13;
  c.batchExpKg=()=>26;
  c.setInBean(alias);
  assert.match(c.table.body[1], /통상 1배치 약 26kg/);
  const check=html.indexOf('async function takeLineCheck(');
  const calls=[];
  c.ask=async message=>{calls.push(message);return false;};
  vm.runInNewContext(html.slice(check,html.indexOf('\n}',check)+2),c);
  assert.equal(await c.takeLineCheck(waiting),false);
  assert.match(calls[0],/2kg.*[\s\S]*26kg/);
  const summary = text(elements.inBeanChips.innerHTML);
  assert.ok(summary.includes(day+' · '+winter+' · 총 5배치 · 입고 완료 4배치 104.47kg · 대기 1배치 2kg'), summary);
  assert.match(text(c.table.foot), /1배치.*2/);
  assert.equal(c.table.body.length, 2, 'only the one remaining batch is actionable');
  assert.equal(c.pendingNos([waiting]).b1, 5);
  assert.match(c.table.body[1], /3105/);
  await c.takeBean(winter);
  assert.deepEqual(submissions, [['b1']]);
  c.setInBean(other);
  assert.doesNotMatch(text(elements.inBeanChips.innerHTML), /입고 완료 4배치/);
  assert.equal(JSON.stringify(c.DB), before, 'received stock, LOT and pending number remain intact');
}

async function distinctMasters() {
  for (const extra of [
    {name:alias, mms_code:'MMS0765'},
    {name:'별도 원두', mms_code:'MMS0571'},
    {name:'스무번째 겨울 블렌드', mms_code:'MMS0876'}
  ]) {
    const {c,submissions} = fixture();
    c.DB.beans.push(extra);
    assert.equal(c.receiptBeanResolver()(alias), alias);
    await c.takeBean(winter);
    await c.takeBean(alias);
    assert.deepEqual(submissions, [ids.slice(0,4), ['b1']], JSON.stringify(extra));
  }
}

async function main() {
  const {c,elements,submissions} = fixture();
  const before = JSON.stringify(c.DB);
  const resolve = c.receiptBeanResolver();
  assert.equal(resolve(alias), winter);
  assert.equal(resolve(winter), winter);
  assert.equal(resolve(other), other);
  c.renderIn();
  const chips = text(elements.inBeanChips.innerHTML);
  assert.ok(chips.includes(winter+' 5 · 130kg'), chips);
  assert.ok(chips.includes(other+' 1 · 11kg'), chips);
  assert.match(text(c.table.foot), /2개 원두.*6배치.*141/);
  assert.equal(c.table.body.length, 2, 'two folded groups');

  c.setInBean(winter);
  const group = text(c.table.body[0]);
  assert.match(group, /MMS0571.*5배치.*130\s*kg/);
  assert.match(text(c.table.foot), /5배치.*130/);
  const detail = c.table.body.slice(1);
  assert.equal(detail.length, 5);
  assert.ok(detail.some(row=>row.includes(alias)), 'preserve original alias on its batch');
  for (const id of ids) {
    const row = detail.find(row=>row.includes("takeLine('"+id+"')"));
    assert.ok(row && row.includes("setLine('"+id+"','kg'"), 'original controls for '+id);
  }
  assert.ok(c.table.head[0].includes('inSelBean('), 'filtered select-all must target one bean');
  c.IN_SEL.add('c1');
  c.inSelBean(winter, true);
  assert.deepEqual([...c.IN_SEL].sort(), [...ids,'c1']);
  assert.match(text(elements.inSelInfo.innerHTML), /6개 배치 선택.*141kg/);
  c.inSelBean(winter, false);
  assert.deepEqual([...c.IN_SEL], ['c1']);
  await c.takeBean(winter);
  assert.deepEqual(submissions, [ids], 'receive only the five original lines');
  assert.match(text(elements.inSelInfo.innerHTML), /5개 배치 선택.*130kg/);
  assert.equal(JSON.stringify(c.DB), before, 'display and selection leave the source untouched');

  // The parent plan can remain open after one of its batches is received.
  Object.assign(c.DB.roast_lines.find(l=>l.id==='a1'), {done:true, mms_id:'existing'});
  c.renderIn();
  assert.match(text(c.table.foot), /4배치.*104/);
  assert.deepEqual([...c.IN_SEL].sort(), ids.slice(1));
  await c.takeBean(winter);
  assert.deepEqual(submissions[1], ids.slice(1));
  await partialReceipt();
  await distinctMasters();
  console.log('PASS roastNameGrouping: 5 batches / 130kg, filters, original IDs, selection, completed lines, 104.47kg + 2kg, 3105, conflicting masters');
}
main().catch(error=>{ console.error(error); process.exitCode=1; });

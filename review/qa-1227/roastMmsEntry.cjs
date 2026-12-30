// Exercise the actual MMS bulk dialog storage path in a synthetic DOM with fake write functions only.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(process.argv[2]||'index.html','utf8');
const slice=(a,b)=>{const i=src.indexOf(a),j=src.indexOf(b,i);assert(i>=0&&j>i,a);return src.slice(i,j)};
const script=new vm.Script([
  'const BULK_DEFS={'+slice('mms: { title:"MMS 배치 일괄 입력','\n};\nconst bulkTitle')+'};',
  slice('const bulkTitle =','\n'),
  slice('function stockCountNumber(','function stockCountMatches('),
  slice('function roastDateValid(','function orderBatchKey('),
  slice('function rcvInputIssue(','function rcvLineIssue('),
  slice('async function rcvConfirmNew(','async function addBatchQuick('),
  slice('async function addBatchQuick(','async function cntFix('),
  slice('function bulkRows(){','$("bulk").addEventListener("keydown"')
].join('\n'));
const D='2026-12-30',bean='샘플';
async function test(mode){
  const seen=[],messages=[],body={rows:[]},win={style:{display:'block'}};
  const m={id:'b',bean,roast_date:D,batch:2,stock_kg:11};
  const DB={beans:[{name:bean}],mms:[m],roast_lines:[],lots:[{id:'lot',qty:10}]};
  function row(batch,kg){
    const fields={bean,roast_date:D,batch,kg},why={};
    const r={fields,cells:[{}],querySelector:s=>s==='.why'?why:{value:fields[s.split('"')[1]]},
      remove:()=>body.rows.splice(body.rows.indexOf(r),1)};
    body.rows.push(r);return r;
  }
  const first=row(mode==='short'?'1번':mode==='full'?'2026-12-30-01':'3001','14.6'),second=row('02','9.5');
  if(mode==='date conflict'){first.fields.batch='26122901';body.rows.pop();}
  if(mode.startsWith('due')||mode.startsWith('direct'))DB.roast_lines.push({id:'l',bean,roast_date:D,batch_no:mode==='due_duplicate'?1:null});
  if(mode==='direct_other')DB.roast_lines[0].roast_date='2026-12-29';
  const c={DB,bulkT:'mms',sb:null,CURRENT_USER:'QA',BULK_FAST:null,
    $:id=>id==='bqDate'?{value:D}:id==='bulk'?win:{querySelector:()=>body,querySelectorAll:()=>body.rows},
    fmt:String,xh:String,uid:()=>1,today:()=>D,requireUser:async()=>true,batchFull:()=>D+'-02',
    pickDlg:async()=>[{item:{name:bean},v:{n:1,kg:14.6}}],pickBeanItems:()=>[],setRoastTab(){},
    ask:async(s,opt)=>{
      if(opt.title==='별도 실물 배치 확인'){
        messages.push('warn');
        if(mode.endsWith('stale'))DB.roast_lines[0].kg=23;
        return mode.endsWith('yes')||mode.endsWith('stale');
      }
      if(opt?.title==='저장'){
        if(mode==='edit')first.fields.kg='15';
        if(mode==='stock')m.stock_kg=10;
        if(mode==='duplicate')DB.mms.push({...m,id:'x',batch:1});
        if(mode==='cancel')return false;
      }
      return true;
    },toast:s=>messages.push(s),logAudit(){},renderAll(){},bulkPullFlush:async()=>{},closeBulk(){win.style.display='none'},setBusy:()=>()=>{},
    poolRun:async(rows,n,f)=>Promise.all(rows.map(f)),
    mesAddMms:async v=>{seen.push(['new',v.batch,v.kg]);return {ok:true}},
    mesCountStock:async v=>{seen.push(['update',v.mms_id,v.expected,v.counted]);return {ok:true}}};
  script.runInNewContext(c);
  if(mode.startsWith('direct')){
    await c.addBatchQuick();
    assert.equal(messages.includes('warn'),mode!=='direct_other');
    assert.equal(seen.length,['direct_yes','direct_other'].includes(mode)?1:0);
    return;
  }
  await c.bulkSave();
  if(mode.startsWith('due'))assert.equal(messages.includes('warn'),mode!=='due_duplicate');
  if(mode==='due_yes')mode='unchanged';
  if(mode==='date conflict'){assert.deepEqual(seen,[]);assert.equal(body.rows.length,1);return;}
  if(mode==='short'||mode==='full')mode='unchanged';
  assert.deepEqual(seen,mode==='unchanged'?[['new',1,14.6],['update','b',11,9.5]]:[],mode+' '+messages.join(' '));
  assert.equal(body.rows.length,mode==='unchanged'?0:2);
  assert.equal(DB.lots[0].qty,10);
}
(async()=>{for(const m of ['due_yes','due_cancel','due_duplicate','due_stale','direct_yes','direct_cancel','direct_stale','direct_other','unchanged','short','full','date conflict','edit','stock','duplicate','cancel'])await test(m);
console.log('PASS stable MMS dialog input saves, altered form or stock, newly occupied batch and cancel all write nothing');})().catch(e=>{console.error(e);process.exitCode=1});

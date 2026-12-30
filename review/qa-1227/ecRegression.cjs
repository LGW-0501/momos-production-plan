// Standalone tests on synthetic Ecount rows. Neither MES nor a network client starts here.
'use strict';
const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2] || 'index.html','utf8');
function fn(name){
  const i=html.indexOf(name+"("), a=html.indexOf("function "+name+"("), b=html.indexOf("\n}",a);
  assert(i>=0 && a>=0 && b>a,name);
  return html.slice(a,b+2);
}
const day='2026-12-30',bean='가상',sku='가상 200g';
const DB={beans:[{name:bean,mms_code:'MMS1111'}],roast_lines:[],mms:[],products:[{id:'p',name:sku,code:'CFE1111'}]};
const logs=[];
const c={DB, today:()=>day,fmt:String, matchBean:t=>t.includes(bean)?bean:"", matchProduct:t=>t.includes(sku)?DB.products[0]:null,
  bulkPlanDate:v=>"2026-"+v.replace('/','-'),batchUntouched:()=>false,uid:()=>'fake',
  ask:async()=>true,sb:true,receiptSync:async()=>[],autoSnap:async()=>{},setBusy:()=>()=>{},toast:()=>{},renderAll:()=>{},reloadDB:()=>{},
  mesReceiveLine:async a=>{logs.push(['receive',a.line_id]);return {ok:true};},
  mesUpsertRoast:async()=>({ok:true,plan_id:'expected'}),mesEditRoastLine:async a=>{logs.push(['edit',a.line_id]);return {ok:true};},
  pullWhere:async(t,col,id)=>{
    assert.deepEqual([t,col,id],['roast_lines','plan_id','expected']);
    DB.roast_lines.push({...line,id:'unrelated',plan_id:'other'}, {...line,id:'correct',plan_id:id});
  }};
vm.runInNewContext('const receiptEdits=new WeakMap(),receiptChecks=new Map();'+fn('receiptExpected')+'\n'+fn('receiptTicket')+'\n'+['rcvInputIssue','ecBeanOf','ecParse','ecPlan','ecDoneParse','roastDateValid'].map(fn).join('\n')+'\nasync '+fn('ecApply'),c);
const line={id:'l',plan_id:'p',roast_date:day,bean,batch_no:5,kg:9,done:false};
function incoming(text){const rows=c.ecParse(text,day);assert.equal(rows.length,1,text);return rows[0];}
for(const txt of [
  '원두 가상\t12.45\t12/30-5',
  'MMS1111\t12.45\t12/30-5',
  '가상\t2026-12-30\t5\t12.45\t2026-12-30',
  '2026-12-30\t가상\t5\t12.45',
  'MMS1111\t2026. 12. 30.\t가상\t5\t12.45',
  '품목코드\t원두명\t로스팅일\t무게 (kg)\t순번\nMMS1111\t가상\t2026-12-30\t12.45\t5',
]){
  const row=incoming(txt);
  assert.deepEqual([row.bean,row.rd,row.no,row.kg,row.inD],[bean,day,5,12.45,day],txt);
}
assert.equal(incoming("MMS1111\t2026-12-30\t기타\t5\t12.45").bean,"");
assert.equal(incoming("가상\t2026-12-30\t5.1\t12.45").no,0);
assert.equal(incoming("가상\t2026-12-30\t5\t-1").kg,0);
const multi=c.ecParse('원두\t로스팅일\t번호\tkg\t입고일\n가상\t2026/12/29\t2\t15.2\t2026/12/30\n가상\t2026/12/29\t3\t17.3\t2026/12/30',day);
assert.deepEqual(Array.from(multi,r=>[r.rd,r.no,r.kg,r.inD]),[['2026-12-29',2,15.2,day],['2026-12-29',3,17.3,day]]);
for (const [txt,sn,qty] of [
 ['CFE1111\t3001\t26','3001',26],
 ['CFE1111\t26\t3001','3001',26],
 ['CFE1111\t26\t12/30-1','3001',26],
 ['품목\t일련번호\t생산 수량\nCFE1111\t3001\t1300','3001',1300],
 ['수량\t일련번호\t품목코드\n1,300\t3001\tCFE1111','3001',1300],
 ['CFE1111\t3001\t1300','',0]
]){
 const rows=c.ecDoneParse(txt,day);
 assert.equal(rows.length,1,txt); assert.deepEqual([rows[0].pid,rows[0].sn,rows[0].qty],['p',sn,qty],txt);
}
(async()=>{
  const one=incoming('가상\t2026-12-30\t5\t12.45');
  const state=JSON.stringify(DB);
  assert.equal(await c.ecApply(c.ecPlan([one])),1);
  assert.deepEqual(logs,[['receive','correct']]);
  for(const mode of ['stale','duplicate','failed','unknown','cancel']){
    logs.length=0; DB.mms=[];DB.roast_lines=[{...line}];const pick=c.ecPlan([one]);
    if(mode==='stale')DB.roast_lines[0].kg=55;
    if(mode==='duplicate')DB.mms.push({bean,roast_date:day,batch:5});
    const unchanged=JSON.stringify(DB);
    c.mesReceiveLine=async arg=>{logs.push([arg.line_id,arg.expected.kg,arg.kg]);return mode==='failed'?{ok:false,code:'review'}:undefined;};
    c.ask=async()=>mode!=='cancel';
    assert.equal(await c.ecApply(pick),mode==='cancel'?null:0);
    assert.deepEqual(logs, ['failed','unknown'].includes(mode)?[['l',9,12.45]]:[]);
    assert.equal(JSON.stringify(DB),unchanged);
  }
  DB.roast_lines=[];assert.equal(JSON.stringify(DB),state);
  console.log("PASS Ecount columns, legacy memo, serial vs quantity, plan ID, rejection, stale and duplicate guards");
})().catch(e=>{console.error(e);process.exitCode=1;});

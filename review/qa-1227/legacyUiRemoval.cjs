'use strict';
// Exercise both live paths with a synthetic local sink. Never load the application or contact a server.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const s=fs.readFileSync(process.argv[2]||'index.html','utf8');
assert.doesNotMatch(s,/\b(?:addPqc|setFullPack|userWarn)\b|id="q(?:Date|Type|Prod|Mach|Qty|Note|Act|Worker)"|<option value="ship" disabled hidden/);
for(const pattern of ['onclick="pqcAddDlg()"','onclick="pqcRepackDlg()"','onclick="qcUnlinkedDlg()"','onchange="setPackMode(', 'if (mode === "ship") mode = "tally"', 'function requireUser('])assert(s.includes(pattern),pattern);
const order={id:'W',product_id:'A',work_date:'2026-12-31',order_no:'WO-DEMO',machine:'ICA',serial:'3101',qty_done:10};
const DB={orders:[order],lots:[{id:'demo',qty:30}]},before=JSON.stringify(DB),sent=[];
const c={DB,today:()=>order.work_date,dayAfter:()=>'2026-12-24',requireUser:async()=>true,prodById:()=>({name:'A'}),
  pickProdItems:()=>[{id:'B',name:'B'}],pickDlg:async({items})=>items.map(item=>({item,id:item.id,v:{qty:1}})),
  fmt:String,xh:String,ngLabel:String,NG_TYPES:['이물'],PQN_TYPE:'이물',PQN_NOTE:'',setBusy:()=>()=>{},sb:null,
  mesAddPqcManual:async a=>{sent.push(a);return {ok:true}},CURRENT_USER:'sample',uid:()=>sent.length,
  renderPqc(){},renderCal(){},renderDash(){},toast(){}};
vm.runInNewContext(s.match(/^async function pqcAddDlg\(\)\{[\s\S]*?^\}/m)[0],c);
(async()=>{
  await c.pqcAddDlg();
  assert.deepEqual(sent.map(x=>x.product_id),['A','B']);
  assert.match(sent[0].note,/WO-DEMO.*3101/);assert.match(sent[1].note,/지시 없이/);
  c.requireUser=async()=>false;await c.pqcAddDlg();assert.equal(sent.length,2);
  assert.equal(JSON.stringify(DB),before);console.log('PASS current PQC registration with and without orders, worker gate, active controls, unchanged fixture');
})().catch(e=>{console.error(e);process.exitCode=1});

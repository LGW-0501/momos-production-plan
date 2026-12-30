// Synthetic MES form regression. Does not load the app or use its network client.
'use strict';
const fs=require("node:fs"),vm=require("node:vm"),a=require("node:assert/strict");
const html=fs.readFileSync(process.argv[2]||"index.html","utf8");
function block(start,stop){
  const i=html.indexOf(start),j=html.indexOf(stop,i);
  a.ok(i>=0 && j>i,start);return html.slice(i,j);
}
a.doesNotMatch(html,/<textarea[^>]*id="(?:pText|chInText|ecTxt|edTxt)"/);
a.match(html,/onclick="mesApplyReviewed\(\)"/);
const day="2026-12-30",name="가상 원두",sku="가상 100g";
const DB={products:[{id:1,name:sku,code:"CFE1111"}],beans:[{name,mms_code:"MMS1111"}],roasters:[{name:"R1"},{name:"R2"}],workers:[],machines:[],mms:[],roast_lines:[]};
const snapshot=JSON.stringify(DB),elements={pMode:{value:"mms_batch"},pApply:{style:{}},overlay:{}};
const errors=[];let saves=0,release;
const c={DB,today:()=>day,CHIN:null,tallyDay:()=>day,planEnded:p=>p.off,$:id=>elements[id],toast:text=>errors.push(text),
  applyPaste:()=>new Promise(r=>{saves++;release=r;}),pRows:[],beanByCode:code=>DB.beans.find(b=>b.mms_code===code)};
vm.runInNewContext([block("function mesTSV(","function mesChFields("),block("async function mesApplyReviewed(","function mesInvalidatePreview("),
  block("function parseTSV(text)","function lines()"),block("function roastDateValid(","function orderBatchKey("),
  block("function readDateCell(v)","function mmsBatchParse("),block("function mmsBatchParse(","\n}")+"\n}"].join("\n"),c);
const modes=["ship","tally","plan","log","cfe","roast","stock_cfe","stock_mms","mms_batch","cfe_lot","cfecode","mmscode","beanroaster","beanmaster","ch"];
for(const mode of modes){
  const m=c.mesImportOpt(mode);
  a.equal(m.heads.length,m.columns.length);
  a.ok(m.columns.every(col=>col.label));a.ok(m.check([]));a.ok(m.check([m.columns.map(()=>"")]));
}
const M=c.mesImportOpt("mms_batch");
const cells=M.columns.map(col=>({value:col.defaultValue||"",dataset:{}}));
cells[2].value=name;M.link(cells,2);a.equal(cells[0].value,"MMS1111");
const row=cells.map(col=>col.value);row[3]="9";row[4]="20.45";
a.equal(M.check([row]),"");a.ok(M.check([[...row.slice(0,-1),""]]));
a.ok(M.check([["MMS1111",day,"다른 원두","2","10"]]));
a.ok(M.check([["MMS1111",day,name,"101","8"]]));
const raw=c.mesTSV([M.heads,row]),parsed=c.mmsBatchParse(c.parseTSV(raw));
a.equal(parsed.length,1);a.equal(parsed[0].date,day);a.equal(parsed[0].batch,9);a.equal(parsed[0].kg,20.45);
a.equal(c.parseTSV(c.mesTSV([['"가상"\n100g','01']]))[0][0],'"가상"\n100g');
const channel=c.mesImportOpt("ch");
const ch=channel.columns.map(col=>({value:"",dataset:{}}));ch[0].value="CFE1111";channel.link(ch,0);a.equal(ch[1].value,sku);
(async()=>{
  c.pRows=[...parsed,...parsed];await c.mesApplyReviewed();a.equal(saves,0);a.equal(errors.length,1);
  elements.pMode.value="cfe_lot";c.pRows=[{p:DB.products[0],mfg:day,qty:20},{p:DB.products[0],mfg:day,qty:30}];
  await c.mesApplyReviewed();a.equal(saves,0);a.equal(errors.length,2);
  c.pRows.pop();const run=c.mesApplyReviewed();a.equal(saves,1);await c.mesApplyReviewed();a.equal(saves,1);release();await run;
  a.equal(elements.overlay.inert,false);a.equal(JSON.stringify(DB),snapshot);
  console.log("PASS structured fields, suggestions, TSV, empty/mismatched entries, duplicate dates, repeated click, no writes");
})().catch(err=>{console.error(err);process.exitCode=1;});

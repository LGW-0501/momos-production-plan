'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(process.argv[2]||'index.html','utf8');
function cut(a,b){
 const i=src.indexOf(a),j=src.indexOf(b,i);assert(i>=0&&j>i,a);return src.slice(i,j);
}
const code=new vm.Script(cut('function ecDonePlan(', 'async function openEcDone(')+'\n'+cut('async function ecDoneApply(','async function finishWork('));
async function test(field,val){
 const notes=[],o={id:"O",product_id:"P",status:"대기",serial:"1201",work_date:"2026-12-30",qty_plan:20,qty_ng:0},p={id:"P",name:"sample"};
 const c={DB:{orders:[o],logs:[]},sb:null,prodById:()=>p,ordById:()=>o,fmt:String,batchParts:()=>[],orderBatchKey:()=>"2026-12-12-01",orderLotCheck:()=>"",roastDateValid:()=>true,
 ask:async m=>{notes.push(m);return true},autoSnap:async()=>{},setBusy:()=>()=>{},logAudit:()=>{},renderAll:()=>{}};
 code.runInNewContext(c);
 const pick=c.ecDonePlan([{pid:'P',d:o.work_date,sn:o.serial,qty:20}],o.work_date);
 assert.equal(pick[0].act,'done');
 o[field]=val;
 assert.equal(await c.ecDoneApply(pick),0);assert.match(notes.at(-1),/일련번호 또는 지시 변경/);
}
(async()=>{for(const [field,val] of Object.entries({serial:'1202',work_date:'2026-12-31',status:'검수',qty_ng:1,qty_plan:40,log_id:'done'}))await test(field,val);
console.log('PASS Ecount stale completion preview · serial, date, status, qty, NG and prior completion');})().catch(e=>{console.error(e);process.exitCode=1;});

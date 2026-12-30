// Production-plan spreadsheet parser, synthetic rows and fake save functions only.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),a=require('node:assert/strict');
const src=fs.readFileSync(process.argv[2]||'index.html','utf8');
const section=src.slice(src.indexOf('  roastin: { title:'),src.indexOf('  cntpaste: { title:',src.indexOf('  roastin: { title:')));
const DB={mms:[],roast_lines:[]},plans=[],orders=[];
const c={DB,bulkPlanRow:v=>({bean:v.bean,channel:v.channel}),BULK_ORD_DAY:()=> '2026-12-30',
 bulkBatchError:()=>'',sb:null,fmt:String,uid:()=>1,logAudit(){},
 mesUpsertRoast:async a=>{plans.push(a.patch);DB.roast_lines.push({id:'l',plan_id:'p',batch_no:1,kg:a.patch.plan_kg});return {ok:true,plan_id:'p'}},
 BULK_DEFS:{orders:{validate:()=>'',saveAll:async rows=>{orders.push(...rows);return rows.map(()=>({ok:true}));}}}};
vm.runInNewContext('this.f={'+section+'}.roastin',c);
const row={bean:'샘플',roast_date:'2026-12-31',batch:'1',kg:'42kg',channel:'일반'};
(async()=>{
 for(const kg of ['-42kg','-1','99,999','3e1','4.3.2','1,5','2.345','300g','1+2']){
   const bad={...row,kg};a(c.f.validate(bad),kg);
   const result=await c.f.saveAll([row,bad]);a(result.every(x=>!x.ok));
 }
 for(const kg of ['42.00kg','42.0','42.000','42 kg','42'])a.equal(c.f.plannedKg({kg}),42);
 for(const kg of ['','—','-',0])a.equal(c.f.plannedKg({kg}),0);
 const other={...row,kg:41,channel:'컬리'};
 const results=await c.f.saveAll([row,other]);a(results.every(x=>!x.ok&&x.message.includes('서로')));
 a.equal(plans.length+orders.length,0);
 await c.f.saveAll([row,{...other,kg:42}]);a.equal(plans.length,1);a.equal(plans[0].plan_kg,42);a.equal(orders.length,2);
 console.log('PASS roasting sheet — keep future plans, reject signed/garbled/conflicting weights, preserve separate channel orders and a single batch');
})().catch(e=>{console.error(e);process.exitCode=1});

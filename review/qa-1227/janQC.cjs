// node janQC.cjs index.html — self-contained closing data, no network or DB access
"use strict";
const fs=require("node:fs"),vm=require("node:vm"),a=require("node:assert/strict");
const src=fs.readFileSync(process.argv[2]||"index.html","utf8");
const cut=(start,end)=>{const i=src.indexOf(start),j=src.indexOf(end,i);a.ok(i>=0&&j>i,start);return src.slice(i,j+end.length);};
const fn=k=>cut("function "+k+"(","\n}");
const day="2026-12-30",tomorrow="2026-12-31";
const p={id:"p",code:"CFE001",name:"원두"},o={id:"o",log_id:"l",product_id:"p",qty_done:20,work_date:day,status:"생산완료"};
const l={id:"l",order_id:"o",product_id:"p",qty_ea:20,work_date:day,status:"pending"};
const ev={order_id:o.id,seq:7,at:day+"T16:00:00+09:00",event:"qc_qty_diff",note:'{"produced":20,"received":16}'};
const fixture={products:[p],orders:[o],logs:[l],order_events:[ev]};
const ctx=vm.createContext({DB:{products:[],orders:[],logs:[],order_events:[]},today:()=>tomorrow,DATA_FROM:tomorrow});
vm.runInContext([fn("roastDateValid"),fn("qtyFlag"),cut("const planMadeValid =","\n};"),
  cut("// JAN-PROD-BEGIN","// JAN-PROD-END")].join("\n"),ctx);
const run=(patch={})=>{
  const snap={...fixture,...patch},before=JSON.stringify([snap,ctx.DB]);
  const result=ctx.janProduction(day,snap);
  a.equal(JSON.stringify([snap,ctx.DB]),before);
  return result.rows;
};
const one=(patch={})=>{
  const r=run(patch);a.equal(r.length,1);a.equal(r[0].qty,20);a.equal(r[0].work,20);return r[0];
};
a.equal(ctx.janProduction(day).rows.length,0);
let row=one();a.match(row.issue,/검수 수량 차이/);a.match(row.detail,/생산 20개 · 검수 16개/);
for(const event of ["qc_qty_cancel","qc_qty_ack","qc_pass","qc_reject","qc_resubmit"]){
  const stop={...ev,event,seq:8};
  a.equal(one({order_events:[stop,ev]}).issue,"");
  a.match(one({order_events:[{...ev,seq:9},stop]}).issue,/현장 확인 대기/);
}
const later={...ev,event:"qc_qty_cancel",at:day+"T16:02:00+09:00"};
a.equal(one({order_events:[later,ev]}).issue,"");
a.equal(one({order_events:[{...ev,order_id:"other"}]}).issue,"");
a.equal(one({orders:[{...o,status:"검수완료"}]}).issue,"");
for(const note of ["oops","{}",'{"received":null}','{"received":""}','{"received":-2}','{"received":0.2}','{"received":[16]}','{"received":16,"produced":17}']){
  a.match(one({order_events:[{...ev,note}]}).issue,/요청 이력 확인/);
}
a.match(one({order_events:[{...ev,note:'{"received":0}'}]}).detail,/검수 0개/);
const remake={...o,note:"[반려 삭제 → 다시 생산] 가상"};
const closed={orders:[remake],order_events:[]};
a.equal(one(closed).issue,"");
a.equal(run({...closed,logs:[l,{id:"v",void_of:l.id,work_date:tomorrow}]}).length,0);
a.equal(run({...closed,logs:[{...l,status:"void"}]}).length,0);
a.equal(run({order_events:null}).length,0);
ctx.DB=fixture;ctx.DATA_FROM=null;
a.match(ctx.janProduction(day).rows[0].issue,/검수 수량 차이/);
a.equal(one(closed).issue,"");
a.equal(run({...closed,logs:[]}).length,0);
console.log("PASS production snapshot isolation, reissued orders, cross-day reversals and unresolved QC differences");

// node janSnapshotStock.cjs index.html — raw first-close rows, no app cache, network or writes
"use strict";
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const src=fs.readFileSync(process.argv[2]||"index.html","utf8");
const part=(a,b)=>{const i=src.indexOf(a),j=src.indexOf(b,i);assert.ok(i>=0&&j>i,a);return src.slice(i,j)};
const line=a=>part(a,"\n"),day="2026-12-30";
const ctx=vm.createContext({today:()=>day});
const code=[line("const MAT_UNIT  ="),line("const unitOf  ="),line("const codeKey ="),line("const beanOff  ="),
 part("const matNorm =","/* ★ 2026-10-29"),line("const matActive ="),part("const SPEC_SIGN1 =","const specGOf"),
 part("const STOCK_PACK_KIND =","function miFmt("),line("function stockVisible("),
 part("const batchFull  =","const batchLabel ="),part("function roastDateValid(","function orderBatchKey("),
 part("const mmsDateOK =","const mmsUsableByBean ="),part("// JAN-STOCK-BEGIN","// JAN-STOCK-END")].join("\n");
vm.runInContext(code,ctx);
// DB, YARD_LOTS and YARD_OK deliberately undefined to detect any implicit dependencies.
const p={id:"p",name:"P",code:"CFE01",cfe:777},b={name:"B",mms_code:"MMS01"};
const m={id:"m",bean:b.name,roast_date:day,batch:1,hold:true,stock_kg:1.123};
const l={id:"l",in_date:day,product_id:p.id,left_qty:3};
const r={id:"r",kind:"풀패키지",name:"자동롤",code:"CFP0105",unit:"m",stock:"479.6"};
const old={...r,id:"o",code:"CFE0004F",unit:"EA",stock:"800"};
const bag={id:"b",kind:"풀패키지",name:"T 1kg",code:"CFE0004",unit:"EA",stock:"17"};
const sample={products:[p],beans:[b],mms:[m],cfe_lots:[l],materials:[old,r,bag]};
function read(overrides={}){
  const state={...sample,...overrides},saved=JSON.stringify(state),result=ctx.janStock(day,state);
  assert.equal(JSON.stringify(state),saved);
  return result;
}
function find(code,overrides){return read(overrides).rows.find(x=>x.code===code)}
assert.equal(find(p.code).qty,3);
assert.equal(find(b.mms_code).qty,1.123);
assert.equal(find(r.code).qty,479.6);
assert.equal(find("CPF0055").qty,17);
assert.equal(find("CPF0055").aliases[0],"CFP0055");
assert.equal(read().rows.length,4);
assert.match(find(r.code,{materials:[old]}).issue,/단위/);
assert.equal(find(r.code,{materials:[old]}).qty,null);
assert.equal(find(b.mms_code,{mms:[m,{...m,id:"dup"}]}).qty,null);
assert.equal(find(p.code,{cfe_lots:[l,{...l}]}).qty,null);
assert.throws(()=>read({mms:undefined}),/누락/);
for(const v of [null,"",-1,undefined]){
  assert.equal(find(p.code,{cfe_lots:[l,{...l,id:"q",left_qty:v}]}).qty,null);
  assert.equal(find(b.mms_code,{mms:[m,{...m,id:"z",batch:2,stock_kg:v}]}).qty,null);
  assert.equal(find(r.code,{materials:[{...r,stock:v}]}).qty,null);
}
ctx.DB=sample;ctx.YARD_OK=true;ctx.YARD_LOTS=[l];
assert.equal(read({products:[],materials:[],beans:[],mms:[],cfe_lots:[]}).rows.length,0);
assert.equal(find(r.code,{materials:[old]}).qty,null);
assert.equal(find(p.code,{cfe_lots:[]}).qty,0);
assert.equal(find(b.mms_code,{mms:[]}).qty,0);
assert.equal(ctx.janStock("2026-12-29",sample).rows.length,0);
console.log("PASS first-close stock isolation, raw nulls, duplicates, missing tables, old meter alias, zero and history");

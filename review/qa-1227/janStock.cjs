// node janStock.cjs index.html · virtual inventory with the deployed unit/code helpers
"use strict";
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const src=fs.readFileSync(process.argv[2]||"index.html","utf8");
const range=(a,b)=>{const i=src.indexOf(a),j=src.indexOf(b,i);assert(i>=0&&j>i,a);return src.slice(i,j)};
const line=a=>range(a,"\n");
const day="2026-12-30",bean="A",roll={id:"r",kind:"풀패키지",unit:"m",code:"CFP0105",name:"자동롤",stock:"480.125"};
const mms={id:"a",bean,batch:1,roast_date:day,stock_kg:"0.101",hold:true};
const lot={id:"l",product_id:"p",left_qty:"4",in_date:day,serial:"3001"};
const ctx=vm.createContext({DB:{products:[{id:"p",code:"CFE0004",name:"P",cfe:999},{id:"q",code:"CFE0001",name:"Q",cfe:111}],
 materials:[roll,{...roll,id:"r0",code:"CFE0004F",unit:"EA",stock:888},
 {id:"b",kind:"풀패키지",code:"CFE0004",name:"A 1kg",unit:"EA",stock:19},
 {id:"label",kind:"라벨",code:"CFE0004",name:"A 라벨",unit:"장",stock:20}],
 beans:[{name:bean,mms_code:"MMS0001"}],mms:[mms,{...mms,id:"b",batch:2,stock_kg:0.2}]},
 YARD_OK:true,YARD_LOTS:[lot,{...lot,id:"x",left_qty:3}],today:()=>day});
const code=[line("const MAT_UNIT  ="),line("const unitOf  ="),line("const codeKey ="),line("const beanOff  ="),
 range("const matNorm =","/* ★ 2026-10-29"),line("const matActive ="),range("const SPEC_SIGN1 =","const specGOf"),
 range("const STOCK_PACK_KIND =","function miFmt("),line("function stockVisible("),
 range("const batchFull  =","const batchLabel ="),range("function roastDateValid(","function orderBatchKey("),
 range("const mmsDateOK =","const mmsUsableByBean ="),range("// JAN-STOCK-BEGIN","// JAN-STOCK-END")].join("\n");
vm.runInContext(code,ctx);
const get=k=>ctx.janStock(day).rows.find(x=>x.code===k);
const snap=()=>JSON.stringify([ctx.DB,ctx.YARD_LOTS]);const before=snap();
assert.equal(ctx.janStock("2026-12-29").rows.length,0);assert.equal(ctx.janStock("2026-12-31").rows.length,0);
assert.equal(get("CFE0004").qty,7);assert.equal(get("CFE0001").qty,0);
assert.equal(get("MMS0001").qty,0.301);assert.equal(get("CFP0105").qty,480.125);
assert.equal(get("CFP0105").unit,"m");assert.equal(get("CPF0055").unit,"장");assert.equal(get("CPF0055").qty,19);
assert.equal(get("CPF0055").aliases[0],"CFP0055");assert.equal(get("CFE0004").issue,"");
assert.equal(ctx.janStock(day).rows.length,6);assert.equal(snap(),before);
ctx.YARD_OK=false;assert.equal(get("CFE0004").qty,null);
ctx.YARD_OK=true;ctx.YARD_LOTS.push({...lot});assert.equal(get("CFE0004").qty,null);
ctx.DB.mms[1].batch=1;assert.equal(get("MMS0001").qty,null);
ctx.DB.materials.push({id:"c",code:"CFP-0055",name:"기타",kind:"기타",unit:"EA",stock:1});
assert.match(get("CPF0055").issue,/중복/);assert.match(get("CFP-0055").issue,/중복/);
roll.stock=0;assert.equal(get("CFP0105").qty,0);
for(const x of ["",null,-1,"1e2","1.2345",false]){roll.stock=x;assert.equal(get("CFP0105").qty,null);}
roll.stock=99;roll.unit="EA";assert.equal(get("CFP0105").qty,null);
console.log("PASS Jan stock · dispatch LOT identity, code aliases, partial readings, held batches, units, historical isolation, zero, duplicate, no mutation");

// node janProduction.cjs index.html — synthetic, read-only period close
"use strict";
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const src=fs.readFileSync(process.argv[2]||"index.html","utf8");
const piece=(s,start,end)=>{
  const a=s.indexOf(start),b=s.indexOf(end,a);
  assert.ok(a>=0&&b>a,start);
  return s.slice(a,b)+end;
};
const marker="// JAN-PROD-BEGIN";
const target=src;
const d="2026-12-30",y="2026-12-29",p={id:"p",name:"가상",code:"CFE01"};
const l={id:"L",order_id:"O",product_id:p.id,work_date:d,qty_ea:20,status:"pending",serial:"0101"};
const o={id:"O",log_id:"L",product_id:p.id,work_date:d,qty_done:20,status:"생산완료",order_no:"A"};
const DB={products:[p],logs:[],orders:[],mms:[{id:"m",stock_kg:45}],materials:[{stock:42}],lots:[{lot:"A",qty:37}]};
const ctx=vm.createContext({DB,DATA_FROM:null,today:()=>d});
vm.runInContext([
  piece(src,"function roastDateValid(","\n}"),
  piece(src,"const statusOf = l =>","\n"),
  piece(src,"const LOG_VOID =","const logLive = l => !l.void_of && statusOf(l) !== \"void\" && !logVoidSet().has(l.id);"),
  piece(src,"const planMadeValid =","\n};"),
  piece(target,marker,"// JAN-PROD-END")
].join("\n"),ctx);
const read=(logs,orders,day=d)=>{
  DB.logs=logs;DB.orders=orders;
  const before=JSON.stringify(DB), r=ctx.janProduction(day);
  assert.equal(JSON.stringify(DB),before);
  return r;
};
const once=(logs,orders)=>{const {rows}=read(logs,orders);assert.equal(rows.length,1);return rows[0]};
const clean=r=>{assert.equal(r.qty,20);assert.equal(r.work,20);assert.equal(r.issue,"");assert.equal(r.unit,"개")};
clean(once([l],[o]));
clean(once([{...l,qty_ea:40,id:"X"},{...l,id:"V",void_of:"X",qty_ea:-40,work_date:y},{...l,corrects:"X"},{...l,id:"Y",voided_at:d},{...l,id:"R",rework:true}],[{...o,note:"[반려 삭제 → 다시 생산] 사유"}]));
const reject={...o,id:"child",split_from:"O",qty_done:4};
clean(once([l],[{...o,qty_done:16},reject]));
let r=once([l],[{...o,qty_done:16},{...reject,status:"생산중"}]);
assert.equal(r.work,16);assert.match(r.issue,/부분 반려/);
const L2={...l,id:"L2",order_id:"O2",qty_ea:12},O2={...o,id:"O2",log_id:"L2",qty_done:12};
r=once([l,L2],[{...o,qty_done:18},{...O2,qty_done:14}]);
assert.equal(r.qty,32);assert.equal(r.work,32);assert.match(r.issue,/건별 수량 차이/);
r=once([l,{...L2,order_id:"O"}],[o]);assert.match(r.issue,/한 지시 복수 실적/);
r=once([l,l],[o,o]);assert.equal(r.qty,20);assert.equal(r.work,20);assert.match(r.issue,/중복/);
r=once([l,{...l,qty_ea:99}],[o]);assert.equal(r.qty,null);
r=once([l],[{...o,qty_done:8},{...O2,log_id:"L"}]);assert.match(r.issue,/중복 연결/);
r=once([{...l,source:"manual",order_id:null}],[]);assert.equal(r.work,null);assert.equal(r.qty,20);assert.match(r.issue,/수기/);
r=once([{...l,work_date:y}],[o]);assert.equal(r.qty,null);assert.match(r.issue,/실적 미연결/);
for(const v of [-1,1.3,"-3","2kg",null,0,"",Number.MAX_SAFE_INTEGER+1]){
  r=once([{...l,qty_ea:v}],[{...o,qty_done:v}]);assert.equal(r.qty,null);assert.equal(r.work,null);
}
const none=read([{...l,status:"void"},{...L2,source:"rework"}],[{...o,status:"폐기"}]);assert.equal(none.rows.length,0);assert.match(none.warnings.join(),/취소.*재작업/);
DB.products.push({...p,id:"p2"});r=once([l],[o]);assert.match(r.issue,/코드 중복/);
ctx.DATA_FROM=d;assert.equal(read([{...l,work_date:y}],[],y).rows.length,0);
assert.equal(read([l],[o],"2026-12-32").rows.length,0);
console.log("PASS production close: live output, correction, cancellation, split, offsetting discrepancies, unlinked and duplicate counts, invalid units, history and no mutation");

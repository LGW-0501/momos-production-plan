"use strict";
// Read-only fixture. Compare the stock inspector with the existing batch-history dialog.
const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const source=fs.readFileSync(process.argv[2]||"index.html","utf8");
function part(a,b){
  const i=source.indexOf(a),j=source.indexOf(b,i+a.length);
  assert(i>=0&&j>i,a);
  return source.slice(i,j);
}
const line=k=>part("const "+k+" =","\n");
const scripts=[
  ...["xh","statusOf","cuKg","ordById"].map(line),
  part("const LOG_VOID =","function statusBadge("),
  part("const batchNo =","const batchLabel ="),
  part("const dtFull =","const fmtDT ="),
  part("function cuCorrection(","function cuLinks("),
  part("function batchHistRows(","function batchHistHTML("),
  "this.voidCache=LOG_VOID;this.live=logLive;"
].join("\n");
const at=h=>"2026-12-31T"+String(h).padStart(2,"0")+":00:00+09:00";
const DB={
  mms:[
    {id:"b1",roast_date:"2026-12-31",batch:1,stock_kg:10,in_kg:13,created_at:at(5)},
    {id:"b2",roast_date:"2026-12-31",batch:2,stock_kg:15.9,in_kg:22,created_at:at(6)}
  ],
  consumptions:[
    {mms_id:"b1",log_id:"a",used_kg:3},
    {mms_id:"b2",log_id:"b",used_kg:4},
    {mms_id:"b2",log_id:"c",used_kg:6}
  ],
  logs:[
    {id:"a",product_name:"<품목>",qty_ea:3,order_id:"ord",created_at:at(7),status:"approved"},
    {id:"b",product_name:"취소품",qty_ea:4,created_at:at(8)},
    {id:"v",void_of:"b"},
    {id:"c",product_name:"다른 품목",qty_ea:6,created_at:at(9)}
  ],
  orders:[{id:"ord",machine:"ICA"}],
  adjust:[
    {ref_id:"b2",kind:"잔량 이월(입)",id:"origin",delta:1,note:"<이월>",at:at(10)},
    {ref_id:"b2",kind:"합치기 취소",undo_of_carry:"origin",id:"correction",before:17,after:16,delta:-1,at:at(11)}
  ],
  usages:[
    {mms_id:"b1",id:"u1",reason:"로스",kg:1,at:at(12),cancelled_at:at(14),cancel_reason:"<취소>"},
    {mms_id:"b2",id:"u2",reason:"생산 외 사용",kg:0.1,at:at(13),user:"<작업자>"},
    {mms_id:"unrelated",id:"u3",reason:"다른 배치",kg:5,at:at(15)}
  ],
  lots:[{id:"material",qty:480}]
};
function freeze(x){
  if(x&&typeof x==="object"){Object.values(x).forEach(freeze);Object.freeze(x);}
  return x;
}
const b=freeze({lots:DB.mms.map(m=>({m}))}),before=JSON.stringify(freeze(DB));
const c=vm.createContext({DB},{codeGeneration:{strings:false,wasm:false}});
vm.runInContext(scripts,c,{timeout:1000});
const original=c.batchHistRows,indexed=new Map();
c.batchHistRows=(m,index)=>{
  const rows=original(m,index);
  if(index)indexed.set(m.id,rows);
  return rows;
};
const all=c.uxStockMovements(b,null);
assert.equal(c.voidCache.at,0);
assert.equal((all.match(/class="ux-st-move"/g)||[]).length,9);
assert.equal((all.match(/class="ux-st-off"/g)||[]).length,3);
assert.match(all,/최근 9건 \/ 전체 9건/);
for(const label of ["생산 사용","생산 외 사용","로스","합치기 취소 완료","생산실적이 취소되어","ICA","&lt;취소&gt;","&lt;품목&gt;","&lt;작업자&gt;","&lt;이월&gt;"])assert(all.includes(label),label);
assert.doesNotMatch(all,/<품목>|<취소>|<작업자>|<이월>|다른 배치|취소 · 복구|취소 검토|실물 확인 · 복구|onclick=/);
for(const kg of ["-4","+1","-1"])assert(all.includes("<s>"+kg+" kg</s>"),kg);
assert(all.indexOf("생산 외 사용")<all.indexOf("로스 · 3101")&&all.indexOf("입고 · 3101")>all.indexOf("입고 · 3102"));
assert.equal(indexed.size,2);
for(const m of DB.mms)assert.deepEqual(indexed.get(m.id),original(m),"same events as standalone history");
const one=c.uxStockMovements(b,"b1");
assert.match(one,/3101/);assert.doesNotMatch(one,/3102|다른 품목/);
const page=c.uxStockMovements(b,null,2);
assert.match(page,/최근 2건 \/ 전체 9건/);
assert.match(page,/uxStockMore\(\)/);assert.doesNotMatch(page,/입고 ·/);
assert.doesNotMatch(c.uxStockMovements(b,null,200),/uxStockMore/);
assert.match(c.uxStockMovements(b,"unknown"),/현재 잔량이 없습니다/);
assert.match(c.uxStockMovements({lots:[]},null),/잔량이 있는 배치가 없습니다/);
assert.match(c.uxStockMovements({lots:[{m:{id:"empty"}}]},null),/수불 기록이 없습니다/);
// The stock path must also agree when a log is explicitly void or is itself a reversal.
for(const patch of [{status:"void"},{void_of:"older"},{status:"approved"}]){
  c.DB=freeze({...DB,logs:[{...DB.logs[0],...patch},...DB.logs.slice(1)]});
  const rendered=c.uxStockMovements(b,"b1");
  assert.equal(rendered.includes("<s>-3 kg</s>"),!c.live(c.DB.logs[0]));
  assert.deepEqual(indexed.get("b1"),original(DB.mms[0]));
}
assert.equal(JSON.stringify(DB),before);
console.log("PASS stock movements: 9 mixed records, batch history parity, cancellation, voids, carry correction, sorting, filtering, escaping, limits, empty states, unchanged stock and LOT");

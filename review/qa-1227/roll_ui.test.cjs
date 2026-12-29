// Run with node roll_ui.test.cjs patched.html. Uses fictional orders only.
const assert=require("node:assert/strict");
const html=require("node:fs").readFileSync(process.argv[2],"utf8");
for(const m of html.matchAll(/<script(?: [^>]*)?>([\s\S]*?)<\/script>/gi)) new Function(m[1]);
function fn(name) {
  const start=html.search(new RegExp("^(?:async )?function "+name+"\\(","m"));
  assert(start>=0,name);
  const e=html.indexOf("\n",start);
  return html.slice(start,html[e-1]==="}"?e:html.indexOf("\n}",start)+2);
}
const funcs=["isMeterLot","ordLotLabel","meterLotHelp","meterLotWarning","miFmt","miIsMeter","lotMaterialQty","lotProductQty","lotAvailability","lotFifoSplit","meterFinishRows","lotEntryError","ordLotMat","ordLotCheck","startWork","finishWork","openOrderLots"].map(fn);
const test=new Function("assert",String.raw`
return (async()=>{
${funcs.join("\n")}
const roll={id:'roll', kind:'풀패키지',code:'CFP0105',unit:'m',name:'테스트 자동롤',stock:0};
const bag={id:'bag',kind:'봉투',code:'CFP0036',unit:'장',name:'테스트 봉투',stock:120};
let mat=roll,ledger=[],orders=[],rec=null;
const product={id:'P',name:'테스트'},o={id:'O',product_id:'P',qty_plan:108,status:'대기',serial:'TEST'};
const fmt=String,ordById=()=>o,prodById=()=>product,bagMatOf=()=>mat,stockPack=M=>M,unitOf=M=>M.unit,
 ordPlan=o=>o.qty_plan,ordLotUsed=()=>false,ordLotRec=()=>rec,ordLotRows=()=>rec?.rows||[],lotLedger=()=>ledger,curLotOf=()=>ledger.find(x=>x.cur)?.lot||"",
 matById=m=>m==="bag"?bag:roll,bagMatAllowed=(p,m)=>m===mat.id,bagMatsAllowed=()=>[mat],INFLIGHT=new Set(),
 requireUser=async()=>true,labelBlocked=async()=>false,orderLotCheck=()=>"",batchParts=()=>[],teamCheckProducts=()=>null;
let prompt=null; const ask=async(msg,opts)=>{prompt={msg,...opts};return null;};
const el={}, $=id=>el[id] ||= {querySelectorAll(){return []}};
let wrap;const document={createElement:()=>({style:{},remove(){}}),body:{appendChild(w){wrap=w;}}};
const snapshot=JSON.stringify([mat,o]);
assert.equal(ordLotLabel(o),"자동롤 LOT");
assert.equal(ordLotLabel(null),"봉투 LOT");
assert.equal(ordLotCheck(o).code,"lot_required");
await startWork(o.id);
assert.match(prompt.title,/자동롤 LOT/);
assert.match(prompt.msg,/43\.2 m/);
assert.equal(prompt.choices.length,2);
await finishWork(o.id);
assert.match(prompt.title,/자동롤 LOT/);
assert.match(prompt.msg,/CFP0105/);
assert.match(prompt.msg,/108개 기준 43\.2 m/);
assert.match(prompt.msg,/장부 재고 0 m/);
assert.match(prompt.msg,/입고 등록/);
assert(!prompt.msg.includes("[LOT 등록]"));
assert(!prompt.msg.includes("봉투"));
assert(prompt.only);
async function open(){
  const p=openOrderLots(o.id);
  await Promise.resolve();
  await Promise.resolve();
  if(!$("olCancel").onclick) await p;
  $("olCancel").onclick();
  await p;
}
await open();
assert.match(wrap.innerHTML,/자동롤 LOT/);
assert.match(wrap.innerHTML,/양품 개수/);
assert.match($("olLots").innerHTML,/CFP0105/);
assert(!/직접 입력/.test($("olLots").innerHTML));
assert.match($("olSum").innerHTML,/108개 \(43\.2 m\)/);
assert.equal(JSON.stringify([mat,o]),snapshot);
mat.stock=480;
await finishWork(o.id);
assert.match(prompt.msg,/기존|이미 있는/);
assert.match(prompt.msg,/\[기존 재고 LOT 연결\]/);
assert.equal(ordLotCheck(o).code,"lot_required");
o.lot="UNREGISTERED";assert.equal(ordLotCheck(o).code,"lot_unknown");
ledger=[{lot:"T1",left:43.2,qty:43.2,cur:true}];o.lot="T1";
assert(ordLotCheck(o).ok);
await open();assert.match($("olRows").innerHTML,/잔량 43\.2 m/);
assert.equal(lotEntryError(o,roll,[{lot:'T1',qty:108}],108),"");
assert.match(lotEntryError(o,roll,[{lot:'T1',qty:109}],109),/잔량/);
ledger[0].hold=true;
assert.equal(ordLotCheck(o).code,"lot_hold");
await finishWork(o.id);assert.match(prompt.msg,/보류/);assert(!prompt.msg.includes("[입고 등록]"));
ledger[0].hold=false;o.lot="";
assert.equal(ordLotCheck(o).src,"auto");
assert.equal(ordLotCheck(o,{server:true}).code,"lot_required");
rec={mid:'bag',rows:[{lot:'T1',qty:108}]};assert.equal(ordLotCheck(o).code,'lot_wrong_mat');
mat=bag;rec=null;ledger=[];
await finishWork(o.id);assert.match(prompt.title,/봉투 LOT/);assert(!prompt.msg.includes("CFP0105"));
await open();assert.match(wrap.innerHTML,/봉투 LOT/);assert(!wrap.innerHTML.includes("양품 개수"));
console.log("PASS JS syntax + work start/finish + LOT dialog + stock=0, existing unallocated stock, unknown/held/wrong LOT, 108 × 0.4m capacity, FIFO, server guards and ordinary bag.");
})();`);
test(assert).catch(e=>{console.error(e);process.exitCode=1;});

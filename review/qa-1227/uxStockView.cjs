"use strict";
// Read-only UI regression. No application boot, storage, user records or networking.
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const html=fs.readFileSync(process.argv[2]||"index.html","utf8");
const part=(from,to)=>{let i=html.indexOf(from),j=html.indexOf(to,i+1);assert(i>=0&&j>i,from);return html.slice(i,j)};
const line=s=>part("const "+s,"\n");
const day="2026-12-30",mms=[];
function add(bean,stock_kg,batch,roast_date=day,more={}){mms.push({id:"lot"+mms.length,bean,stock_kg,batch,roast_date,...more});}
add("에스쇼콜라",29,1);
add("에스쇼콜라",8,2,day,{hold:true,hold_why:"대기<기타>"});
add("에스쇼콜라",2,3,"2026-10-01");
add("에스쇼콜라",3,4,"2026-12-31");
add("에스쇼콜라",1,5);add("에스쇼콜라",2,5);
add("부산",12,1); add("품목<확인>",2,1);
const DB={mms,beans:[{name:"에스쇼콜라",mms_code:"MMS0001"}],lots:[{id:10,qty:8}]};
const before=JSON.stringify(DB);
const dom={};
const $=id=>["stList","stDetails"].includes(id)?null:dom[id]??={value:"",options:[],dataset:{},clientWidth:1600,querySelector:()=>({}),querySelectorAll:()=>[],close(){this.open=false;},showModal(){this.open=true;},add(o){this.options.push(o);}};
let history,route,pivot,requestIssues=[],exported,role=false;
const ctx=vm.createContext({$,DB,console,document:{},Option:class{constructor(name,value){this.value=value}},today:()=>day,tallyDay:()=>"2026-12-31",shelfLife:()=>7,
  ymd:d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-"),
  can:()=>role,errQuiet:e=>{throw e},withReserve:f=>f(),roastWeightIssues:()=>requestIssues,roastWeightMessage:()=>"규격 확인",
  beanNeeds:()=>({"에스쇼콜라":60,"라이트":7}),reqNeedRows:()=>[{b:"에스쇼콜라",need:60,lack0:32,pend:18,lack:14},{b:"라이트",need:7,lack0:7,pend:7,lack:0}],
  incomingNow:()=>({warnings:[],pending:[{bean:"에스쇼콜라",kg:10,plan_date:day},{bean:"에스쇼콜라",kg:8,plan_date:"2026-12-31"},{bean:"라이트",kg:7,plan_date:day},{bean:"모카",kg:2,plan_date:"2026-12-31"},{bean:"지남",kg:9,plan_date:"2026-12-29"}]}),
  uxIcon:()=>"",uxStockMovements:(b,id)=>{history=id;return "가상 수불"},openBatchHist:()=>{throw Error("unexpected popup")},go:s=>route=s,setRoastTab:()=>{},renderHoldHist:()=>pivot=$("hsBean").value,csv:(...a)=>exported=a});
vm.runInContext([line("xh ="),line("isHeld   ="),line("r3 = n =>"),line("addDaysStr ="),line("mmsCodeOf ="),part("const batchNo = m =>","const batchLabel ="),part("const ageDays =","const batchNo = m =>"),part("function roastDateValid(v)","function orderBatchKey("),part("const mmsDateOK =","const heldAll "),part("function stockBeanState(","function holdPivot("),part("/* ux stock start */","/* ux stock end */"),"let HS_PIVOT=false; function renderStock(){return uxStockRender()} this.s=uxStock;"].join("\n"),ctx);
assert(ctx.uxStockRender());assert.equal(ctx.s.mode,"manager");
const first=ctx.uxStockList()[0];assert.equal(first.name,"에스쇼콜라");assert.equal(first.avail,29);assert.equal(first.hold,8);
assert.equal(first.total,45);assert.equal(first.pending,10);assert.equal(first.tomorrow,8);assert.equal(first.short,32);assert.equal(first.extra,14);assert.equal(first.credit,18);
assert.doesNotMatch($("uxStockResults").innerHTML,/addBatchQuick/);
assert.doesNotMatch($("uxStockResults").innerHTML,/품목<확인>|대기<기타>/);
assert.match($("uxStockResults").innerHTML,/대기&lt;기타&gt;/);
assert(!ctx.s.rows.some(r=>r.name==="지남"));
assert.match($("uxStockKpis").innerHTML,/17<small>/);
ctx.uxStockFilter("tomorrow");assert.equal(ctx.uxStockList().length,2);
ctx.s.q="mms0001";assert.equal(ctx.uxStockList().length,1);
ctx.s.q="3001";assert.equal(ctx.uxStockList().length,1);
ctx.uxStockCSV();assert.equal(exported[2].length,1);assert.equal(exported[2][0][7],14);
ctx.uxStockFilter("all");assert.equal(ctx.s.q,"3001");assert.equal(ctx.uxStockList().length,3);
ctx.uxStockReset();ctx.uxStockMode("board");assert.match($("uxStockResults").innerHTML,/추가 요청 필요/);
ctx.uxStockPick(first.idx);assert.equal(ctx.s.layout,"split");
assert(!html.includes('id="uxStockDlg"') && !html.includes('id="uxStockPopup"'));
ctx.uxStockHistory(first.idx,1);assert.equal(history,"lot0");assert.equal(ctx.s.tab,"flow");
assert.equal(route,undefined);assert.match($("uxStockResults").innerHTML,/가상 수불/);
ctx.uxStockDetailTab("batch");ctx.uxStockDay(day);assert.equal(ctx.s.date,day);
$("uxStockView").clientWidth=959;ctx.uxStockSize();assert.equal(ctx.s.layout,"inline");
assert.equal(ctx.s.selected,first.name);assert.match($("uxStockResults").innerHTML,/aria-expanded="true"/);
ctx.s.q="부산";ctx.uxStockFilter("all");assert.equal(ctx.s.q,"부산");assert.equal(ctx.s.selected,first.name);
assert.match($("uxStockResults").innerHTML,/현재 조회 조건에 없는/);
ctx.uxStockReset();ctx.uxStockPick(first.idx);assert(ctx.s.collapsed);ctx.uxStockPick(first.idx);assert(!ctx.s.collapsed);
ctx.uxStockDetailTab("pending");assert.match($("uxStockResults").innerHTML,/2026-12-31/);
ctx.uxStockMode("manager");assert.equal(ctx.s.tab,"pending");assert.equal(ctx.s.date,day);
$("uxStockView").clientWidth=960;ctx.uxStockSize();assert.equal(ctx.s.layout,"split");
ctx.uxStockDetailTab("shelf");assert.match($("uxStockResults").innerHTML,/날짜·중복 확인/);
ctx.uxStockDay("");ctx.uxStockDetailTab("batch");
ctx.uxStockMode("batch",first.idx);assert.equal(pivot,"에스쇼콜라");assert.equal(ctx.uxStockRender(),true);
ctx.uxStockMode("legacy");assert.equal(ctx.uxStockRender(),false);assert.equal($("s-stock").dataset.uxStock,"legacy");
requestIssues=["미상"];role=true;ctx.uxStockMode("manager");assert.match($("uxStockView").innerHTML,/규격 확인/);assert.match($("uxStockResults").innerHTML,/addBatchQuick/);
ctx.uxStockDetailTab("flow");assert.equal(route,undefined);
assert.equal(JSON.stringify(DB),before);
console.log("PASS stock UX + legacy routing, hold, expired, duplicate, future, plan shortage, two days pending, filters, CSV, access, escaping, unchanged stock and LOT");

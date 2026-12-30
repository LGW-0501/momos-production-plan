const fs=require("fs"),vm=require("vm"),a=require("node:assert/strict");
const html=fs.readFileSync(process.argv[2]||"index.html","utf8");
function piece(name){
 const i=html.indexOf("function "+name+"(");
 a.ok(i>=0,name);
 return html.slice(i,html.indexOf("\n}",i)+2);
}
const code=piece("decBridgeHTML");
const day="2026-12-30",next="2026-12-31",yesterday="2026-12-29";
const D={cfe:{p:0},cfeExpected:{p:"p"},done:{cfe:{q:{act:4,app:3}}}};
const DB={products:[{id:"p",name:"<A>",code:"CFE1"},{id:"q",name:"B"}],
 roasting:[{id:"r",bean:"예시",batches:2,received_kg:9,plan_kg:20,plan_date:day,done:false}],
 roast_lines:[{id:1,plan_id:"r",bean:"예시",roast_date:day,batch_no:1,kg:9,done:true,mms_id:"m"},
 {id:2,plan_id:"r",bean:"예시",roast_date:day,batch_no:2,kg:10,done:false}],
 mms:[{id:"m",bean:"예시",roast_date:day,batch:1,stock_kg:9}]};
const ctx={DB,can:()=>true,xh:v=>String(v).replaceAll("<","&lt;"),today:()=>day,tallyDay:()=>day,ndNextDay:()=>next,reserveNext:()=>next,ndIsOff:()=>false,
cntDraft:()=>D,cntLotReview:id=>id,addDaysStr:()=>"2026-09-01",errQuiet:e=>{throw e},
YARD_OK:true,YARD_LOTS:[{id:"l",product_id:"p",left_qty:7},{id:"m",product_id:"p",left_qty:2}],
YARD_OUTS:[{product_id:"p",out_date:day,qty:11,kind:"dispatch"},{product_id:"p",out_date:day,qty:2,kind:"use"},{product_id:"p",out_date:day,qty:6,kind:"dispatch",cancelled_at:day}],
finDay:()=>({ok:true}),finOn:()=>true};
vm.createContext(ctx);
vm.runInContext([piece("incomingLedger"),piece("incomingNow"),piece("ndLedger"),code].join("\n"),ctx);
let calls=0,unknown=false;
ctx.ndBuild=(d,n)=>{
 calls++;a.equal(d,day);a.equal(n,next);
 const R=ctx.ndLedger({today:day,next,todayNeed:7,nextNeed:unknown?null:17,pend:ctx.incomingNow().pending.map(l=>({kg:l.kg,d:l.plan_date})),lots:[{kg:9,d:day}]});
 return {rows:[{R,kind:unknown?"unknown":"partial",b:"예시",sku:[{p:DB.products[0],c:{mode:"tally",ded:3}}]}]};
};
const screen=()=>ctx.decBridgeHTML(day).replace(/<[^>]*>/g," ").replace(/\s+/g," ");
const before=JSON.stringify([DB,D,ctx.YARD_LOTS,ctx.YARD_OUTS]);
let view=screen();
a.match(view,/CFE1 · &lt;A> 11 9 0 초안 9 -9 3 실사 차이/);
a.match(view,/B 0 0 4 반영 기록 3 \+1/);
a.match(view,/예시 20 9 10 부분 입고/);
a.match(view,/예시 17 0 2 10 5 집계 중/);
a.equal(before,JSON.stringify([DB,D,ctx.YARD_LOTS,ctx.YARD_OUTS]));
D.cfeExpected.p="stale";a.match(screen(),/장부 재확인/);
unknown=true;a.match(screen(),/예시 — — — — — 자료 부족/);
unknown=false;DB.roast_lines[1].batch_no=1;a.match(screen(),/중복 번호 확인/);a.match(screen(),/예시 17 0 2 0 — 집계 중/);
const count=calls;
a.doesNotMatch(ctx.decBridgeHTML(yesterday),/원두 이월과 추가/);
ctx.YARD_OK=false;a.match(screen(),/출고장 미조회/);a.doesNotMatch(screen(),/원두 이월과 추가/);a.equal(calls,count);
ctx.can=()=>false;a.equal(screen(),"");
console.log("PASS bridge · partial receipts, CFE counts, stale, day, permission, unknown, read-only");

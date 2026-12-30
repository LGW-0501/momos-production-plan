// node finishEta.cjs index.html · deterministic KST clock and isolated read-only fixtures
"use strict";
const fs=require("node:fs"),vm=require("node:vm"),a=require("node:assert/strict");
const html=fs.readFileSync(process.argv[2]||"index.html","utf8");
const slice=(start,end)=>{
  const i=html.indexOf(start),j=html.indexOf(end,i);
  a.ok(i>=0&&j>i,start);
  return html.slice(i,j);
};
const fn=name=>slice("function "+name+"(","\n}")+"\n}";
const day="2026-12-30",at=t=>day+"T"+t+":00+09:00",now=Date.parse(at("10:00"));
class Clock extends Date{
  constructor(...args){super(...(args.length?args:[now]));}
  static now(){return now;}
}
const machine={id:"R",name:"리팩",start:"06:00",s500:60,s200:120,down:[],active:true};
const DB={orders:[],logs:[],machines:[],order_events:[],order_workers:[],products:[200,500].map(spec_g=>({id:"P"+spec_g,spec_g,name:"테스트 "+spec_g})),
  materials:[{id:"M",stock:15}],mms:[{id:"B",stock_kg:100}],lots:[{id:"L",qty:15}]};
const ctx=vm.createContext({DB,Date:Clock,today:()=>day,decKst:()=>day+"T10:00",isFloor:()=>false,can:()=>true,
  prodById:id=>DB.products.find(p=>p.id===id),specLabel:n=>n+"g",swHide:o=>!!o.hidden,bufCut:()=>0,
  tallyDay:()=>day,planRows:()=>[],allocate(){},ordViewSort:rows=>rows.slice(),
  logLive:l=>!l.voided_at&&!l.void_of&&l.status!=="void",xh:t=>String(t)});
vm.runInContext([slice("const bucketOf =","\n"),slice("const specKey =","\n"),fn("effSpeed"),fn("roastDateValid"),
  slice("const planMadeValid =","\n};")+"\n};",slice("const byPriority =",";\n")+";",slice("const ordPlan =","\n"),
  slice("const decCloseCfg=","function decCloseHTML(day)"),fn("decCloseHTML")
].join("\n"),ctx);
const order=(id,qty,props={})=>{
  const spec=props.product_spec??500;
  return {id:"o"+id,order_no:"T"+id,priority:id,machine:machine.name,machine_id:machine.id,
    product_spec:spec,product_id:"P"+spec,work_date:day,qty_plan:qty,qty_done:0,progress_qty:0,status:"대기",...props};
};
const run=(id,qty,done,extra={})=>order(id,qty,{status:"생산중",qty_done:done,progress_qty:done,started_at:at("09:40"),...extra});
const done=order(1,60,{status:"검수완료",qty_done:60,progress_qty:60,started_at:at("07:00"),done_at:at("08:00"),log_id:"log1"});
const log={id:"log1",work_date:day,order_id:done.id,product_id:done.product_id,qty_ea:60,machine:machine.name};
function check(orders,{m={},cfg={},logs=[],date=day}={}){
  DB.machines=[{...machine,...m}];DB.orders=orders;DB.logs=logs;
  const options={change:30,rest:0,view:0,learn:0,...cfg};
  const prev=JSON.stringify({DB,options});
  const base=ctx.decCloseModel(date,options);
  const model=ctx.decFinishForecast(date,base,options,now);
  a.equal(JSON.stringify({DB,options}),prev,"ETA must not mutate source orders, settings, stock or lots");
  a.equal(model.list.length,1,"one machine expected");
  const g=model.list[0];
  if(g.eta!=null)a.ok(g.eta>=600,"ETA cannot precede current KST time");
  return g;
}
// 40 units at 60/h, 30 minutes to switch, 40 units at 120/h. Completed production adds no time.
const active=run(2,60,20,{progress_qty:45}),next=order(3,40,{product_spec:200});
let g=check([next,active,done],{logs:[log]});
a.equal(g.predicted,530,"original full-day prediction is still available");
a.equal(g.actual,null);a.equal(g.liveChanges,1);a.equal(g.remaining,80);a.equal(g.eta,690);
g=check([run(1,60,null,{progress_qty:20})]);a.equal(g.remaining,40);a.equal(g.eta,640);
g=check([run(1,60,0,{progress_qty:20})]);a.equal(g.remaining,60);a.equal(g.eta,660);
g=check([run(1,60,20,{paused_at:at("09:55"),pause_sec:120})]);
a.equal(g.eta,640,"conditional ETA if resumed now");
a.ok(Array.isArray(g.caution)&&g.caution.some(x=>/정지|재개|중단/.test(x)),"pause needs a visible warning");
g=check([order(1,15)]);a.equal(g.eta,615,"late waiting work starts at now, not at 06:00");
g=check([done],{logs:[log]});a.equal(g.actual,480);a.equal(g.eta,null,"finished work has no remaining ETA");
a.equal(check([order(1,15)],{m:{s500:0}}).eta,null,"missing capacity suppresses ETA");
const past="2026-12-29";
a.equal(check([order(1,15,{work_date:past})],{date:past}).eta,null,"no historical live ETA");
g=check([order(1,60)],{m:{down:[{from:"10:25",to:"10:40"},{from:"10:10",to:"10:30"},{from:"08:00",to:"09:00"}]}});
a.equal(g.eta,690,"past breaks excluded, overlapping breaks counted once");
g=check([run(1,60,20),run(2,50,20),order(3,20)],{m:{per_person:true,workers:2}});
a.equal(g.remaining,90);a.equal(g.eta,650,"second worker starts the 20-minute job at 10:30");
const parent={...done,qty_done:55,progress_qty:55},child={...done,id:"split",order_no:"T1-R",split_from:done.id,qty_plan:5,qty_done:5,progress_qty:5};
g=check([child,parent,order(2,15)],{logs:[log]});
a.equal(g.tasks.length,2,"split child shares production with its parent");
a.equal(g.remaining,15);a.equal(g.eta,615);a.equal(g.predicted,435,"one production log for the split pair");
g=check([order(1,30,{note:"[반려 삭제 → 다시 생산] 재생산",log_id:null}),order(2,80,{note:"[반려 삭제] 폐기"})]);
a.equal(g.remaining,30,"reissued waiting work restored, deleted order excluded");a.equal(g.eta,630);
g=check([parent,{...child,status:"생산중"}],{logs:[log]});
a.equal(g.actual,null);a.equal(g.eta,null);a.equal(g.remaining,0);a.equal(g.pendingSplit,true);
a.doesNotMatch(ctx.decCloseHTML(day),/모든 설비 생산 완료/);
g=check([run(1,40,41)]);a.equal(g.eta,null);a.equal(g.remaining,null);
g=check([run(1,40,40)]);a.equal(g.eta,null);a.equal(g.remaining,0);
console.log("PASS KST remaining ETA, active quantity precedence, pause, overlap, parallel lanes, split, reissue and inventory isolation");

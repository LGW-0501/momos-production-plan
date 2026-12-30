// node finishRates.cjs index.html · synthetic production only, no network, no writes
"use strict";
const fs=require("node:fs"),vm=require("node:vm"),a=require("node:assert/strict");
const src=fs.readFileSync(process.argv[2]||"index.html","utf8");
const day="2026-12-30",now=Date.parse(day+"T10:00:00+09:00");
const db={machines:[{name:"QA",id:"one",speed:60}],orders:[],logs:[]};
const ctx=vm.createContext({DB:db,effSpeed:m=>m.speed});
const i=src.indexOf("function decRates("),j=src.indexOf("function decReadyChange(",i);
a.ok(i>0&&j>i);vm.runInContext(src.slice(i,j),ctx);
const entry=(daysAgo,n,unit=90,props={},log={})=>{
  const id="o"+db.orders.length,ts=now-daysAgo*86400000+n*3600000;
  const d=new Date(ts+32400000).toISOString().slice(0,10);
  db.orders.push({id,machine:"QA",machine_id:"one",product_id:"p",product_spec:500,qty_done:10,work_date:d,
    status:"검수완료",log_id:id,started_at:new Date(ts).toISOString(),pause_sec:60,done_at:new Date(ts+1000*(10*unit+60)).toISOString(),...props});
  db.logs.push({order_id:id,id,product_id:"p",product_spec:500,qty_ea:10,...log});
};
const read=(d=day,time=now)=>{
  const before=JSON.stringify(db);
  const r=ctx.decRates(d,time).get(JSON.stringify(["QA",500]));
  a.equal(JSON.stringify(db),before,"cannot mutate linked data");return r;
};
const history=(early=90,recent=90)=>{
  db.orders=[];db.logs=[];
  for(let d=1;d<=4;d++)for(let n=0;n<3;n++)entry(d,n,d>=3?early:recent);
};
history();
a.equal(read().unit,90);a.equal(read().days,4);a.equal(read().test,6);a.equal(read().fitErr,0);
entry(0,0);entry(29,0);entry(-1,0);entry(1,3,4);entry(1,4,600);entry(1,5,90,{status:"취소"});
entry(1,6,90,{split_from:"parent"});entry(1,7,90,{paused_at:"now"});entry(1,8,90,{qty_ng:1});
entry(1,9,90,{machine_id:"other"});entry(1,10,90,{}, {status:"revision"});
entry(2,4,90,{product_spec:250},{product_spec:250});entry(2,5,90,{}, {rework:true});
entry(2,6,90,{}, {received_qty:9});entry(2,7,90,{}, {status:"void"});entry(2,8,90,{note:"[반려 삭제 → 다시 생산] 사유"});
entry(2,9);entry(2,9);entry(1,13.9);
a.equal(read().n,12,"exclude short, extreme, duplicate times, overnight into today, void, rejection and unrelated data");
a.equal(read("2027-01-01").n,12,"future plans cannot use unclosed current day");
entry(28,3);a.equal(read().n,13,"inclusive oldest work day");
db.logs.push({id:"rev",void_of:"o0"});a.equal(read().n,12,"voided via another log");
db.orders.push({...db.orders[1],id:"duplicate"});a.equal(read().n,11,"shared reference invalidates both entries");
history(90,60);a.equal(read().unit,null,"hold-out does not beat standard");a.equal(read().why,"표준 유지");
history(150,150);a.equal(read().unit,90,"maximum 50 percent longer per unit");
history(20,20);a.equal(read().unit,30,"maximum 50 percent shorter per unit");
history(60,60);a.equal(read().unit,null);
history();a.equal(read("2026-12-29").n,9);a.equal(read("2026-12-29").unit,null,"only three days available");
db.orders.splice(0,5);a.equal(read().unit,null,"fewer than eight observations");
db.machines.push({...db.machines[0]});a.equal(read(),undefined,"machine name must be unique");
console.log("PASS decRates · time cutoff, work-day holdout, KST, exclusions, bounds and source immutability");

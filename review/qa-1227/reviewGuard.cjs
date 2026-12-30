// node reviewGuard.cjs index.html  |  fixtures only, no network
"use strict";
const fs=require("node:fs"),vm=require("node:vm"),a=require("node:assert/strict");
const html=fs.readFileSync(process.argv[2]||"index.html","utf8");
const fn=n=>{
  const i=html.indexOf("\nfunction "+n+"(");
  a.ok(i>=0,n);
  return html.slice(i+1,html.indexOf("\n}",i)+2);
};
const decl=n=>{
  const i=html.indexOf("\nconst "+n+" ");
  a.ok(i>=0,n);
  return html.slice(i+1,html.indexOf("\n",i+1));
};
const d="2025-12-24",end="2025-12-24T15:11:00Z";
const o={id:"o",work_date:d,product_id:"p",order_no:"재생산03",note:"[반려 삭제 → 다시 생산] 재포장",qty_done:5,qty_plan:5,status:"생산완료",done_at:end,started_at:d+"T23:50:00+09:00",machine:"ICA",log_id:"l",serial:"2401",serial_full:d+"-01",batch_plan:"MMS-25122401"};
const log={id:"l",order_id:"o",product_id:"p",work_date:d,qty_ea:5,serial:"2401",batch_codes:"MMS-25122401"};
const DB={orders:[o],logs:[log],products:[{id:"p",bean:"B",name:"B 1kg",spec_g:1000}],beans:[{name:"B",compose:"test",report_no:"123"}],roast_lines:[],roasting:[],
 machines:[{name:"ICA",start:"06:00"}],mms:[{id:"m",bean:"B",roast_date:d,batch:1,stock_kg:5}],consumptions:[{mms_id:"m",log_id:"l",used_kg:5}]};
const c=vm.createContext({DB,can:()=>true,logLive:l=>!l.void_of&&!l.cancelled_at,consLive:v=>!v.cancelled_at,decQualityStats:()=>"",qcFlow:()=>"",isFloor:()=>false,
 swHide:()=>false,byPriority:()=>0,ordPlan:o=>o.qty_plan,effSpeed:()=>60,specLabel:k=>""+k,addDaysStr:d=>d,isHeld:()=>false,daysLeftOn:()=>6,
 today:()=>"2025-12-30",mmsLotCheck:()=>()=>true,decTimeline:()=>({times:[]})});
const i=html.indexOf("\nconst planMadeValid ="),j=html.indexOf("\n};",i);
a.ok(i>=0&&j>i);
vm.runInContext([html.slice(i+1,j+3),..."xh prodById beanInfo ordsOf shortOfCode".split(" ").map(decl),
  html.slice(html.indexOf("const fullOfCode "),html.indexOf("/* 배치 객체 목록")),
  ..."serialOfText roastDateValid mfgDateOf decQualityHTML decBatches decCloseHM decCloseModel".split(" ").map(fn)].join("\n"),c);
const display=()=>c.decQualityHTML(d),close=()=>c.decCloseModel(d,{change:30,rest:0,view:0}).list,pack=()=>c.decBatches(d,[])[0];
const initial=JSON.stringify(DB);
a.ok(vm.runInContext("planMadeValid(DB.orders[0])",c));
a.equal(pack().pack.join(),"2025-12-25","actual KST date rather than the previous work day");
a.match(display(),/재생산03/);
a.match(display(),/배치·실적 대조 필요 0건/);
a.equal(close()[0].actual,24*60+11);
a.equal(JSON.stringify(DB),initial);
log.voided_at=end;
a.doesNotMatch(display(),/재생산03/);a.equal(close().length,0);a.equal(pack().pack.length,0);
delete log.voided_at;
log.batch_codes="MMS-25122304";
log.serial="<2304>";
a.match(display(),/배치 불일치/);a.match(display(),/일련번호 불일치/);a.match(display(),/&lt;2304&gt;/);
log.batch_codes="MMS-25122401 + MMS-25122304";a.match(display(),/제조일 복수/);
log.serial=o.serial;log.batch_codes="MMS-25122402 + MMS-25122401";o.serial_full=d+"-01 + "+d+"-02";o.batch_plan="MMS-25122401 + MMS-25122402";
a.doesNotMatch(display(),/배치 불일치/);
log.order_id="parent";o.split_from="parent";a.equal(close()[0].actual,1451);
log.order_id="o";o.done_at=null;
a.equal(pack().pack[0],d);a.ok(pack().workOnly.has(d));a.equal(close()[0].actual,null);
o.done_at=end;log.product_id="other";a.equal(close().length,0);a.equal(pack().pack.length,0);
o.note="";a.equal(close()[0].actual,null);a.match(display(),/생산실적 연결 확인/);
console.log("PASS reissued orders, voids, split logs, KST completion, fallback tagging, serial and batch mismatch, display only");

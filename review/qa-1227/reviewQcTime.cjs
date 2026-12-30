// node qcTimeline.cjs index.html — deterministic fixtures, no network or external storage
"use strict";
const fs=require("node:fs"),vm=require("node:vm"),a=require("node:assert/strict");
const src=fs.readFileSync(process.argv[2]||"index.html","utf8");
const slice=(x,y)=>{const i=src.indexOf(x),j=src.indexOf(y,i);a.ok(i>=0&&j>i,x);return src.slice(i,j);};
const day="2026-12-25",d="2026-12-30";
const m={id:"a",roast_date:day,in_date:day,bean:"A",batch:1,stock_kg:9};
const line={plan_id:"p",id:"l",roast_date:day,bean:"A",batch_no:1,done:false};
const DB={mms:[],roast_lines:[line],roasting:[{id:"p",done:false}],logs:[{id:1,work_date:day},{id:2,work_date:d,cancel:true}],consumptions:[{mms_id:"a",used_kg:1,log_id:1},{mms_id:"a",used_kg:1,log_id:2}]};
let writes=0,server=[],mode="",render=0;
const client={from(t){a.equal(t,"settings");return{select(){return this},like(k,v){a.equal(v,"ops.review.v1.qc."+day+".%");return this},limit(){return{data:server,count:server.length+(mode==="truncated"?1:0)}}}}};
const ctx=vm.createContext({DB,today:()=>d,addDaysStr:(s,n)=>new Date(Date.parse(s)+n*86400000).toISOString().slice(0,10),
 ndIsOff:s=>[0,6].includes(new Date(s).getUTCDay()),isHeld:r=>r.hold,mmsLotCheck:()=>()=>true,
 logLive:l=>!l.cancel,consLive:c=>!c.cancel,daysLeftOn:(s,t)=>6-(Date.parse(t)-Date.parse(s))/86400000,
 tb:x=>x,LOGIN_USER:{name:"QA"},sb:client,sharedSettingsLoaded:true,sharedLoginReady:()=>true,VIEW_AS:null,isFloor:()=>false,
 can:()=>true,uid:()=>"id"+writes,decQualityHTML(){},decCloseHTML(){},decBridgeHTML(){},decQCHTML(){},decNoteForm(){},
 $:()=>({dataset:{},addEventListener(){}}),rpc:async(n,p,_,opt)=>{
   a.equal(n,"set_setting");a.ok(p.p_key.startsWith("ops.review.v1.qc."));a.equal(opt.noRetry,true);
   writes++;
   if(mode!=="drop")server.push({key:p.p_key,value:p.p_value});
   return {ok:false}; // lost response, only read-back can confirm
 },redraw:()=>render++});
vm.runInContext([
 slice("function roastDateValid(","function orderBatchKey("),
 slice("const settingSig =","async function savePlanSetting("),
 slice("const decSteps=","function decQCHTML("),
 slice("const decKinds=","function decInputs("),
 slice("const decState=","function decMsg("),
 slice("function decOnline(","function decOpen("),
 slice("const decPrefix=","async function decSwitch("),
 slice("async function decSave(item)",'$("decOps").addEventListener("cancel"'),
 'Object.assign(globalThis,{s:decState,decDraw:redraw,decMsg:(v)=>globalThis.msg=v})'
].join("\n"),ctx);
const clock=t=>day+"T"+t,at="2026-12-30T12:00";
const row=()=>ctx.decBatches(day,[],0)[0];
a.equal(row().received,false);const ref=row().ref,label=row().label;
Object.assign(line,{done:true,mms_id:"a"});DB.mms.push(m);a.equal(row().ref,ref);
a.equal(row().pack.join(),day);
const times=["22:00","22:07","22:31","23:30"].map(clock);
a.equal(ctx.decTimes(times,day,at).join(),"7,24,59");
a.equal(ctx.decTimes([clock("23:00"),"2026-12-26T00:07"],day,at).join(),"67");
for(const x of [[clock("25:00")],["2026-12-31T00:01"],[times[1],times[0]],["2026-12-24T21:03"]])a.equal(ctx.decTimes(x,day,at),null);
const event={id:"ev",kind:"qc",day,by:"QA",stage:3,at,rows:[{label,ref,times,parents:[]}]};
const calc=()=>ctx.decBatches(day,[event],1)[0];
a.equal(calc().target,"2026-12-28");m.hold=true;a.equal(calc().target,"");m.hold=false;
m.stock_kg=0;a.equal(calc().why,"잔량 없음");m.stock_kg=9;
const events=[event,{...event,id:"other"}];a.ok(ctx.decBatches(day,events)[0].conflict);
events.push({...event,id:"fix",stage:0,rows:[{ref,label,parents:["ev","other"],times:[times[0]]}]});
a.equal(ctx.decBatches(day,events)[0].times.length,1);
DB.mms.push({...m,id:"b"});a.ok(row().invalid);DB.mms.pop();
const init=JSON.stringify(DB);
const reset=()=>Object.assign(ctx.s,{day,tab:"qc",viewer:ctx.LOGIN_USER,client,ready:true,events:[]});
const save=()=>ctx.decSave({kind:"qc",stage:0,rows:[{ref,label,times:[times[0]],parents:[]}]});
(async()=>{
 reset();await Promise.all([save(),save()]);a.equal(writes,1);a.equal(render,1);
 reset();await save();a.equal(writes,1);a.equal(ctx.s.ready,false);
 reset();mode="truncated";await save();a.equal(writes,1);a.equal(ctx.s.ready,false);
 reset();server=[];mode="drop";await save();a.equal(writes,2);a.equal(render,1);a.equal(ctx.s.ready,false);
 reset();ctx.VIEW_AS={};await save();a.equal(writes,2);
 a.equal(JSON.stringify(DB),init);
 const picker=vm.createContext({pickSync(){},numOf:parseFloat,toast(){},pickClose(out){picker.n=out[0].v.qty}});
 vm.runInContext(slice("function pickOk(){","\ndocument.addEventListener"),picker);
 a.equal((src.match(/req:true, whole:true/g)||[]).length,2);
 for(const qty of ["0","-1","1e4","1.1","2kg","0.1","9007199254740993","3","5.0"]){
  picker.PICK={opt:{fields:[{k:"qty",req:true,whole:true}]},order:["p"],by:{p:{name:"A"}},sel:{p:{v:{qty}}}};
  a.equal(picker.pickOk(),["3","5.0"].includes(qty),qty);
 }
 console.log("PASS timeline, receipt identity, elapsed time, hold, prior day, concurrent edits, failed acknowledgement, whole units, unchanged data");
})().catch(e=>{console.error(e);process.exitCode=1});

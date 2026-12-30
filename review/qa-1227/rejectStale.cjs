"use strict";
const vm=require("node:vm"),fs=require("node:fs"),assert=require("node:assert/strict");
const html=fs.readFileSync(process.argv[2]||"index.html","utf8");
const script=["resubmitQc","resubmitQcFloor"].map(n=>{
 const start=html.indexOf("async function "+n+"(");assert(start>0);
 return html.slice(start,html.indexOf("\n}",start)+2);
}).join("\n");
async function test(mode,change){
 const o={id:"o",product_id:"p",product_name:"QA",log_id:"l",qty_done:20,status:"생산중"};
 const calls=[],tips=[];let role=mode==="floor";
 const act=()=>{if(change==="qty")o.qty_done=35;else if(change==="log")o.log_id="different";
   else if(change==="worker")ctx.CURRENT_USER="other";else if(change==="role")role=!role;
   else if(change==="client")ctx.sb={};else if(change==="reason")o.reason="updated";};
 const c={requireUser:async()=>true,isFloor:()=>role,ordById:()=>o,qcState:()=>({reason:o.reason||"QA"}),sb:null,CURRENT_USER:"QA",fmt:String,uid:()=>"t",
   FIX_ACTIONS:["폐기","재실링"],quickRender(){},toast:s=>tips.push(s),pullWhere(){},askText:async()=>"",
   askNum:async()=>{if(mode==="full"){act();return 20;}return 5;},
   ask:async(msg,opt)=>{
     if(opt.title==="반려품 처리")return "ok";
     if(opt.title==="조치 내용")return mode==="scrap"?"폐기":"재실링";
     act();return opt.title==="나머지 처리"?"scrap":true;
   },
   mesCloseRejected:async a=>{calls.push([a.action,o.qty_done]);return {ok:true};},
   resubmitPack:async(o,a)=>{calls.push([a.rest_action,a.qty]);return {ok:true};}
 };
 const ctx=vm.createContext(c);vm.runInContext(script,ctx);await ctx.resubmitQc("o");
 assert.equal(calls.length,change?0:1,JSON.stringify({mode,change,calls}));
 if(change)assert.match(tips.join(" "),/변경/);
}
(async()=>{
 for(const m of ["scrap","partial","full","floor"])
   for(const x of [null,"qty","log","worker","role","client","reason"])await test(m,x);
 console.log("PASS 28 disposal, partial, full and floor resubmission checks");
})().catch(e=>{console.error(e);process.exitCode=1;});

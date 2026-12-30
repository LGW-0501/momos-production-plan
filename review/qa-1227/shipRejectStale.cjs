'use strict';
// Simulate the real rejection popup with a memory-only order and RPC spy.
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const html=fs.readFileSync(process.argv[2]||"index.html","utf8");
const code=html.slice(html.indexOf("const SHIP_REJ ="),html.indexOf("async function mesShipOrder("));
const checks=[];
const test=(title,fn)=>checks.push([title,fn]);
function fixture(opts={}){
 const o={id:"O",product_id:"P",log_id:"L",product_name:"test",qty_done:20,status:"검수완료",serial:"111",lot:"M1",channel:"일반"};
 const server={...o},busy=new Set(),calls=[],notes=[];
 const action=(when)=>{if(opts.when===when)opts.change(c,o,server);};
 const remote={from(){return this;},select(){return this;},async eq(){
   action("read");if(opts.error==="network")throw Error("offline");
   return {data:opts.error==="empty"?[]:[server],error:opts.error==="denied"};
 }};
 const c={sb:opts.offline?null:remote,CURRENT_USER:"before",ROLE:"ship",LOGIN_USER:{id:"x"},shipConfirmBusy:busy,tb:t=>t,
   can:()=>true,fmt:String,lotOf:x=>x.lot,ordById:()=>o,uid:()=>"U",errQuiet(){},pullOrder(){},pullWhere(){},quickRender(){},
   requireUser:async()=>{c.CURRENT_USER="QA";action("identity");return true;},toast:t=>notes.push(t),
   ask:async(m,opt)=>{if(opt.title.includes("사유"))return "수량 차이";action("confirm");return true;},
   askText:async()=>{action("reason");return "";},askNum:async()=>{action("quantity");return opts.q===undefined?7:opts.q;},
   mesRejectShip:async a=>{calls.push(a.qty);if(opts.fail)throw Error("mock");return {ok:true,target_id:"X"};},mesTell(){}};
 vm.runInNewContext(code,c);return {c,o,busy,calls,notes,send:()=>c.shipReject(o.id)};
}
for(const [title,opts] of [
 ["double",{}],["zero",{q:0}],["overflow",{q:25}],["fraction",{q:1.5}],["cancel",{q:null}],
 ["quantity changed",{when:"confirm",change:(c,o)=>o.qty_done=3}],
 ["serial changed",{when:"reason",change:(c,o)=>o.serial="S"}],
 ["product changed",{when:"identity",change:(c,o)=>o.product_id="changed"}],
 ["log changed",{when:"quantity",change:(c,o)=>o.log_id="other"}],
 ["status changed",{when:"confirm",change:(c,o)=>o.status="출고완료"}],
 ["LOT changed",{when:"confirm",change:(c,o)=>o.lot="M2"}],
 ["split changed",{when:"confirm",change:(c,o)=>o.ship_split=[{ch:"new",qty:6}]}],
 ["session lost",{when:"confirm",change:c=>c.sb=null}],
 ["worker changed",{when:"confirm",change:c=>c.CURRENT_USER="other"}],
 ["role changed",{when:"confirm",change:c=>c.ROLE="admin"}],
 ["actor changed",{when:"confirm",change:c=>c.LOGIN_USER={id:"other"}}],
 ["permission revoked",{when:"confirm",change:c=>c.can=()=>false}],
 ["remote quantity",{when:"read",change:(c,o,s)=>s.qty_done=1}],
 ["remote session",{when:"read",change:c=>c.CURRENT_USER="switch"}],
 ["remote denied",{error:"denied"}],["remote empty",{error:"empty"}],["remote network",{error:"network"}],
 ["normal",{q:7}],["all",{q:20}],["local",{q:7,offline:true}]
]){
 test(title,async()=>{const t=fixture(opts);
   if(title==="double")await Promise.all([t.send(),t.send()]);else await t.send();
   assert.deepEqual(t.calls,title==="double"?[7]:["normal","all","local"].includes(title)?[opts.q]:[]);
   assert.equal(t.busy.size,0);
 });
}
test("shipping in progress",async()=>{const t=fixture();t.busy.add("O");await t.send();assert.deepEqual(t.calls,[]);assert(t.busy.has("O"));});
test("unlock after exception",async()=>{const t=fixture({fail:true});await assert.rejects(t.send(),/mock/);assert.equal(t.busy.size,0);});
(async()=>{let bad=0;for(const [n,f] of checks){try{await f();}catch(e){bad++;console.error(n,e.message.slice(0,130));}}
 console.log("rejection",checks.length-bad,"/",checks.length);if(bad)process.exitCode=1;})();

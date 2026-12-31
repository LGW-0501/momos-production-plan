'use strict';
// Exercise the actual receipt, quantity review and channel handlers without an external client.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function range(first,end){const i=html.indexOf(first),j=html.indexOf(end,i+first.length);assert(i>=0&&j>i,first);return html.slice(i,j);}
const fn=name=>range('async function '+name+'(','\n}')+'\n}';
const src=[range('const shipQtyOf =','async function setOrdShip('),range('function qcQtyHint(','\n}')+'\n}',
 ...['qcDone','qcDone0','qcFlagQty','qcForceFix','ackQty'].map(fn),
 'this.parts=shipParts;this.valid=typeof qcShipCheck==="function"?qcShipCheck:null;'].join('\n');
const noop=()=>{},yes=async()=>true,ok=async()=>({ok:true});
function init(split=null,ch='네이버'){
 const o={id:'a',qty_done:40,qty_plan:40,product_id:'p',status:'생산완료',channel:ch,ship_split:split};
 const events=[],alerts=[],el={},node=(id,v='')=>el[id]={v,get value(){return String(this.v)},set value(n){this.v=n},style:{},dataset:{},textContent:''};
 const shown=node('qct-a'),diff=node('qcd-a'),raw=node('qcq-a','40'),nav=node('qcs-a-네이버','40'),gen=node('qcgr-a');node('qcg-a');node('qcp-a');
 let flag=null;
 const cx={fmt:String,uid:()=>1,document:{},ordById:id=>o,prodById:()=>({}),isCostcoProd:()=>false,qtyFlag:()=>flag,unsQty:()=>0,qcSep:()=>0,qcSepEv:()=>0,qcSentOf:x=>x.qty_done-cx.unsQty(x)+cx.qcSep(x),
    CURRENT_USER:'tester',LOGIN_USER:{},CHANNELS:['일반','컬리','네이버','온라인 외'],chName:String,$:id=>el[id],setTimeout:noop,
    qcOK:()=>true,can:()=>true,isManager:()=>true,requireUser:yes,pickWho:async()=>'sample',qcUser:()=>'sample',QC_WHO:null,
    ask:async()=>null,askText:async()=>'test',rpc:async (k,d)=>{events.push([k,d]);return {ok:true}},
    sb:null,toast:x=>alerts.push(x),renderQc:noop,renderShip:noop,renderAll:noop,mesTell:noop,mesCompleteQc:async x=>events.push(['pass',x]),pullOrder:noop,pullWhere:noop,tb:x=>x,errQuiet:e=>{throw e}};
 vm.runInNewContext(src,cx);
 const input=v=>{raw.value=String(v);cx.qcQtyHint('a',raw.value)};
 return {o,cx,events,alerts,shown,diff,raw,nav,gen,input,el,flag:()=>{flag={produced:40,received:35}}};
}
(async()=>{
 const manual=qty=>({ch:'네이버',qty,note:'sample'});
 let t=init();t.input(35);
 assert.equal(+t.nav.value,35);assert.equal(t.diff.textContent,'-5 EA');assert.match(t.shown.textContent,/35 \/ 35/);
 t.input(46);assert.equal(+t.nav.value,46);assert.equal(t.o.qty_done,40);assert.equal(t.events.length,0);
 for(const val of ['','-2','4.2','1e250']){t.input(val);assert.match(t.shown.textContent,/—/);await t.cx.qcDone('a');assert.equal(t.events.length,0);}
 t.input(0);assert.equal(+t.nav.value,0);t.input(35);t.cx.ask=async()=>'flag';await t.cx.qcDone('a');
 assert.equal(t.events.length,1);assert.equal(t.events[0][0],'qc_flag_qty');assert.equal(t.events[0][1].p_received_qty,35);
 assert.equal(t.o.qty_done,40);assert.equal(t.cx.parts({...t.o,qty_done:35})[0].qty,35);
 t=init();t.cx.qcSep=()=>3;t.cx.unsQty=()=>2;t.input(30);assert.equal(+t.nav.value,29);assert.equal(t.el['qcp-a'].textContent,'27');
 t.input(2);await t.cx.qcDone('a');assert.equal(t.events.length,0);
 t=init([manual(30)]);t.nav.value='30';t.input(35);assert.equal(+t.gen.textContent,5);assert.equal(+t.nav.value,30);
 t=init([manual(25),{ch:'컬리',qty:15}]);t.nav.value='25';t.input(35);
 assert.match(t.shown.textContent,/5개 초과/);await t.cx.qcDone('a');await t.cx.qcDone0('a');await t.cx.qcFlagQty('a',35);t.flag();await t.cx.qcForceFix('a');await t.cx.ackQty('a');
 assert.equal(t.events.length,0);assert.equal(t.o.ship_split[1].qty,15);
 t=init([manual(40)]);t.input(35);assert.match(t.shown.textContent,/5개 초과/);await t.cx.qcUseWhole('a');assert.equal(t.events[0][1].p_split.length,0);
 assert.equal(t.events[0][1].p_ship_note,'sample');assert.equal(t.o.channel,'네이버');assert.equal(t.o.ship_split,null);assert.equal(+t.nav.value,35);
 t=init(null,'일반');t.input(35);await t.cx.shipChToggle('a','네이버');assert.equal(t.o.ship_split,null);assert.equal(t.o.channel,'네이버');
 await t.cx.shipChSet('a','네이버','qty','12');assert.equal(t.o.ship_split[0].qty,12);t.input(25);assert.equal(+t.gen.textContent,13);
 await t.cx.shipChToggle('a','컬리');assert.equal(t.o.ship_split[1].qty,13);
 t.input(20);assert(!t.cx.valid(t.o,20));assert.equal(t.o.ship_split[1].qty,13);await t.cx.shipChReset('a');assert.equal(t.o.channel,'일반');
 t=init();t.cx.can=()=>false;t.cx.deny=noop;await t.cx.shipChToggle('a','컬리');assert.equal(t.events.length,0);
 t=init();t.cx.CURRENT_USER='';t.cx.requireUser=async()=>{t.cx.CURRENT_USER='test';return true};await t.cx.shipChToggle('a','네이버');assert.equal(t.events.length,1);
 t=init();t.input(35);t.cx.ask=async()=>null;await t.cx.qcDone('a');assert.equal(t.events.length,0);
 t.cx.ask=async()=>'fix';await t.cx.qcDone('a');assert.equal(t.events[0][0],'complete_qc_fix');assert.equal(t.events[0][1].p_received_qty,35);
 for(const name of ['qcForceFix','ackQty']){
  t=init();t.flag();t.cx.ask=async()=>{t.o.ship_split=[manual(40)];return true};await t.cx[name]('a');assert.equal(t.events.length,0);
  t=init();t.flag();t.cx.ask=yes;await t.cx[name]('a');assert.equal(t.events.length,1);
 }
 t=init();t.cx.pickWho=async()=>{t.cx.CURRENT_USER='other';return 'changed'};await t.cx.qcDone('a');assert.equal(t.events.length,0);
 t=init();t.input(35);t.cx.ask=async()=>{t.o.ship_split=[manual(40)];return 'fix'};await t.cx.qcDone('a');assert.equal(t.events.length,0);
 t=init();t.cx.rpc=async()=>({ok:false,code:'denied'});await t.cx.shipChToggle('a','컬리');assert.equal(t.o.ship_split,null);
 t=init([manual(40)]);let resume;let calls=0;t.cx.rpc=()=>{calls++;return new Promise(resolve=>resume=resolve)};
 const p=t.cx.qcUseWhole('a');await Promise.resolve();await t.cx.qcUseWhole('a');await t.cx.qcDone('a');assert.equal(calls,1);assert.equal(t.events.length,0);
 resume({ok:true});await p;assert.equal(t.o.ship_split,null);
 for(const matched of [false,true]){
  t=init([manual(40)]);t.input(35);let writes=0;
  t.cx.rpc=async()=>{writes++;return {ok:false,code:'network'}};
  t.cx.sb={from:()=>({select:()=>({eq:async()=>({data:matched?[{...t.o,ship_split:null,ship_note:'sample'}]:[]})})})};
  await t.cx.qcUseWhole('a');assert.equal(t.cx.valid(t.o,35),matched);
  if(!matched){assert(!t.cx.valid(t.o,40));await t.cx.qcUseWhole('a');await t.cx.qcDone('a');}
  assert.equal(writes,1);
 }
 console.log('PASS automatic, manual, mixed, redraw, receive, X-ray, unsealed, cancel, manager, floor, changed worker, failure and uncertain receipt');
})().catch(e=>{console.error(e);process.exitCode=1});

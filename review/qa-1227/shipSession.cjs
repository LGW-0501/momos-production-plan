'use strict';
// Actual popup and bulk handlers, throwaway order data, controlled writes and identities.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(start,end){
 const a=html.indexOf(start),b=html.indexOf(end,a+start.length);assert(a>=0&&b>a,start);return html.slice(a,b);
}
const program=new vm.Script([
 part('const SHIP_QC_CH =','/* ── 진행 막대'),
 part('const YARD_IDEM_KEY =','/* ★ 필요분 / 여유분'),
 part('async function yardLotAct(','async function yardAutoBuf(')
].join('\n'));
const day='2026-12-31',noop=()=>{},good=async()=>({ok:true});
function setup(op,phase,change){
 const orders=['o','o2'].map(id=>({id,product_id:'p',qty_done:5,status:op==='cancel'?'출고완료':'검수완료',serial:'S',work_date:day}));
 const lot={id:'lot',qty:7,left_qty:5,product_id:'p',mfg_date:day,serial:'S',product_name:'A'};
 const out={id:'out',batch_id:'batch',lot_id:'lot',qty:2,product_id:'p',product_name:'A',kind:'dispatch',out_date:day};
 const calls=[],tips=[],items=orders.map(o=>({id:o.id,serial:o.serial,qty:5,ch:'일반',name:'A'}));
 let reads=0,switched=false;
 const trigger=point=>{
   if(phase!==point||switched)return;
   switched=true;
   if(change==='worker')ctx.CURRENT_USER='other';
   if(change==='account')ctx.LOGIN_USER={id:'different'};
   if(change==='client')ctx.sb=null;
 };
 const client={from:t=>({select:()=>({eq:async(k,v)=>{
   reads++;if(op!=='undo'||reads>1)trigger('read');
   return t==='orders'?{data:orders.filter(o=>o.id===v)}:{data:[out],count:1};
 }})})};
 const ctx={DB:{orders,shipments:[{id:'sh',order_id:'o',product_id:'p',qty:5}]},
   YARD_LOTS:[lot],YARD_OK:true,YARD_EDIT:{},YARD_OUTS:[out],sb:client,ROLE:'admin',LOGIN_USER:{id:'one'},CURRENT_USER:'before',
   tb:t=>t,prodById:id=>({id,name:'A'}),ordById:id=>orders.find(o=>o.id===id),shipQtyOf:o=>o.qty_done,
   shipParts:o=>[{ch:'일반',qty:o.qty_done}],mfgDateOf:()=>day,chName:s=>s,chBucket:s=>s,qcHoldQty:()=>0,can:()=>true,
   requireUser:async()=>{ctx.CURRENT_USER='selected';return true;},fmt:String,today:()=>day,ymdLocal:()=>day,$:()=>({value:day}),
   ask:async(msg,opt)=>{if(!opt.only)trigger('confirm');return true;},askText:async()=>'reason',askNum:async()=>{trigger('confirm');return 2;},
   mesWorkDate:async()=>day,toast:x=>tips.push(x),setBusy:()=>noop,uid:()=>'U',errQuiet:noop,renderYard:noop,quickRender:noop,renderShip:noop,
   loadYard:noop,renderCount:noop,yardLocalIn:noop,mesTell:noop,pullOrder:noop,pullWhere:noop,
   yardRows:()=>[{p:{id:'p',name:'A'},plan:3,order:5,out:2,ship:5,exp:0,lots:[lot]}],
   localStorage:{getItem:()=>null,setItem:noop},
   mesShipOrder:async a=>{calls.push(a.order_id);trigger('posted');return {ok:true,qty:5,shipment_id:'sh'};},
   mesUnshipOrder:async()=>{calls.push('cancel');return good();},
   yardMark:async()=>{calls.push('mark');return {ok:true,moved:2};},
   rpc:async name=>{calls.push(name);return {ok:true,short:[],rows:1};}
 };
 program.runInNewContext(ctx);
 ctx.yardAutoBuf=async()=>{calls.push('buffer');return true;};
 return {calls,send:()=>({
   single:()=>ctx.shipPart('o','일반',false),bulk:()=>ctx.shipRun(items,'confirm'),cancel:()=>ctx.shipBack('o'),
   dispatch:()=>ctx.yardDispatch(),undo:()=>ctx.yardUndo('batch'),mark:()=>ctx.yardLotAct('lot'),backfill:()=>ctx.yardBackfill()
 })[op]()};
}
(async()=>{
 let ok=0,bad=0;
 const normal={single:['o','buffer'],bulk:['o','buffer','o2','buffer'],cancel:['cancel'],dispatch:['cfe_dispatch_idem'],undo:['cfe_dispatch_undo_safe'],mark:['mark'],backfill:['cfe_backfill']};
 for(const op of Object.keys(normal)){
   for(const phase of ['confirm','read','posted','none']){
     if(phase==='read'&&!['single','bulk','cancel','undo'].includes(op))continue;
     if(phase==='posted'&&!['single','bulk'].includes(op))continue;
     for(const change of phase==='none'?['none']:['worker','account','client']){
       const c=setup(op,phase,change);
       try{await c.send();assert.deepEqual(c.calls,phase==='none'?normal[op]:phase==='posted'?['o']:[]);ok++;}
       catch(e){console.error('FAIL',op,phase,change,c.calls,e.message.slice(0,80));bad++;}
     }
   }
 }
 console.log('SHIP SESSION',ok,'PASS',bad,'FAIL');if(bad)process.exitCode=1;
})();

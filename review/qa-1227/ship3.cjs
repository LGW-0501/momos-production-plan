'use strict';
// node ship3.cjs index.html. Only simulated orders, confirmation dialogs, reads and writes.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b){const i=html.indexOf(a),j=html.indexOf(b,i);assert(i>=0&&j>i,a);return html.slice(i,j);}
const script=new vm.Script(part('const ordShipCh =','const shipGenSel =')+part('const SHIP_QC_CH =','async function shipBack('));
function mock(){
 const o={id:'o',product_id:'p',status:'검수완료',channel:'일반',qty_done:100,serial:'A'};
 const orders=[o],calls=[],notes=[],noop=()=>{};
 const c={DB:{orders},ROLE:'admin',CURRENT_USER:'QA',o,calls,notes,ordById:id=>orders.find(v=>v.id===id),prodById:id=>({id,name:'가상'}),isCostcoProd:()=>false,
   qcHoldQty:x=>x.hold||0,can:()=>true,uid:()=>String(calls.length),nowISO:()=> '2026-12-27T10:00:00Z',fmt:String,chBucket:x=>x,
   requireUser:async()=>true,ask:async(m,opt)=>{notes.push(m);if(!opt?.only)c.onAsk?.();return true;},toast:m=>notes.push(m),
   mfgDateOf:()=>'',setBusy:()=>noop,logAudit:noop,quickRender:noop,renderShip:noop,renderQc:noop,errQuiet:noop,save:noop,mesTell:noop,
   yardLocalIn:noop,yardAutoBuf:noop,loadYard:noop,
   mesShipOrder:async a=>{calls.push('full:'+a.order_id+':'+c.ordById(a.order_id).qty_done);await Promise.resolve();return {ok:true};},
   rpc:async(name,p,fn)=>{assert.equal(name,'set_order_ship');calls.push('split:'+p.p_order_id);return fn();},
   sb:null,tb:t=>t,
   remote:()=>{c.sb={from:()=>({select:()=>({eq:async()=>c.response()})})};},
   split:()=>{o.ship_split=[{ch:'컬리',qty:40}];},
   run:()=>c.shipRun(c.shipItems(),'일괄')};
 script.runInNewContext(c,{timeout:2000,contextCodeGeneration:{strings:false,wasm:false}});return c;
}
let ok=0,bad=0;
async function check(label,action,expected=[]){
 const c=mock();
 try{await action(c);assert.deepEqual(c.calls,expected);ok++;console.log('PASS',label);}
 catch(e){bad++;console.log('FAIL',label,JSON.stringify(c.calls),e.message.split('\n')[0]);}
}
(async()=>{
 const full=['full:o:100'];
 await check('single',c=>c.shipPart('o','일반'),full);
 await check('normal batch',c=>c.run(),full);
 await check('split requires each channel',c=>{c.split();return c.shipDone('o');});
 await check('first partial then last',async c=>{c.split();await c.shipPart('o','일반');await c.shipPart('o','컬리');},['split:o',...full]);
 await check('all split channels selected',c=>{c.split();return c.run();},full);
 await check('only non-QC subset',c=>{c.split();c.ROLE='ship';return c.run();},['split:o']);
 await check('QC blocked',c=>{c.split();c.ROLE='ship';return c.shipPart('o','컬리');});
 await check('already confirmed partial',c=>{c.split();c.o.ship_split[0].shipped_at='old';return c.shipPart('o','컬리');});
 await check('duplicate channels',c=>{c.split();c.o.ship_split.push({ch:'컬리',qty:20});return c.run();});
 await check('invalid split quantity',c=>{c.split();c.o.ship_split[0].qty=110;return c.run();});
 await check('hold on partial',c=>{c.split();c.o.hold=5;return c.shipPart('o','일반');});
 await check('removed split before quiet confirmation',c=>{c.o.channel='컬리';c.ROLE='ship';return c.shipPart('o','일반',true);});
 await check('changed before batch starts',c=>{const x=c.shipItems();c.o.qty_done=120;return c.shipRun(x,'일괄');});
 for (const [k,change] of [
   ['qty',c=>c.o.qty_done=150],['status',c=>c.o.status='생산중'],['channel',c=>c.o.channel='컬리'],['serial',c=>c.o.serial='B'],
   ['split',c=>c.split()],['hold',c=>c.o.hold=1],['replacement',c=>c.DB.orders[0]={...c.o,qty_done:140}]]){
  for (const batch of [false,true])await check(k+(batch?' bulk':' single'),c=>{c.onAsk=()=>change(c);return batch?c.run():c.shipPart('o','일반');});
 }
 await check('partial changed during confirmation',c=>{c.split();c.onAsk=()=>c.o.ship_split[0].qty=30;return c.shipPart('o','일반');});
 await check('concurrent manual',c=>Promise.all([c.shipPart('o','일반'),c.shipDone('o')]),full);
 await check('concurrent bulk',c=>Promise.all([c.run(),c.run()]),full);
 await check('concurrent mixed',c=>Promise.all([c.run(),c.shipPart('o','일반')]),full);
 await check('same remote',c=>{c.remote();c.response=()=>({data:[{...c.o}]});return c.run();},full);
 await check('remote quantity changed',c=>{c.remote();c.response=()=>({data:[{...c.o,qty_done:90}]});return c.run();});
 await check('remote unavailable',c=>{c.remote();c.response=()=>({error:true});return c.shipPart('o','일반');});
 await check('remote exception',c=>{c.remote();c.response=()=>{throw Error('offline')};return c.run();});
 await check('change during remote read',c=>{c.remote();c.response=()=>{const orig={...c.o};c.o.qty_done=90;return{data:[orig]}};return c.run();});
 await check('cancel unlocks',async c=>{c.ask=async()=>false;await c.run();c.ask=async()=>true;await c.shipPart('o','일반');},full);
 await check('throw unlocks',async c=>{c.ask=async()=>{throw Error('off')};await c.run().catch(()=>{});c.ask=async()=>true;await c.run();},full);
 await check('later item changed while earlier shipped',async c=>{const t={...c.o,id:'b'};c.DB.orders.push(t);const ship=c.mesShipOrder;c.mesShipOrder=a=>{t.qty_done=200;return ship(a);};await c.run();},full);
 console.log(JSON.stringify({ok,bad}));if(bad)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});

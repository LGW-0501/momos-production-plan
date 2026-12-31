'use strict';
// Real handlers, isolated order, stock and event arrays. No live service.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function range(a,b){const start=html.indexOf(a),end=html.indexOf(b,start+a.length);assert(start>=0&&end>start,a);return html.slice(start,end);}
const fn=name=>range('async function '+name+'(','\n}')+'\n}';
const script=new vm.Script([
 range('const shipQtyOf =','async function setOrdShip('),
 range('const QCNG_RE =','async function setQcReturnApprover('),
 range('const qcNgRows =','async function qcRejDiff('),
 range('const qcHoldOf =','async function qcReturnUndo('),
 ...['qcRejXray','qcSepUndo','qcSepReturn','qcReturnUndo','qcHoldClose'].map(fn),
 'this.draw=withQcSepRows;this.lookup=qcOrderOfSep;this.rows=qcNgRows;this.qty=qcNgQty;this.hold=qcHoldQty;this.state=qcHoldState;this.sent=qcSentOf;'
].join('\n'));
let count=0;
const noop=()=>{},yes=async()=>true;
function fixture(){
 const base={status:'생산완료',serial:'111',order_no:'TEST-R',log_id:'L',product_id:'P',split_from:'original',qty_done:5};
 const sibling={...base,id:'one',qty_done:10,status:'검수완료'},order={...base,id:'two'};
 const original={...base,id:'original',order_no:'TEST',split_from:null,qty_done:25,status:'출고완료'};
 const log={id:'L',qty_ea:40,received_qty:35},product={id:'P',cfe:40,name:'QA'};
 const DB={orders:[original,sibling,order],pqc:[],order_events:[],logs:[log],stock_moves:[]};
 const calls=[],warnings=[],dialogs=[],reads=[];
 let seq=0;
 function event(t,o,prev,next,name,note){DB.order_events.push({order_id:o.id,event:name,note,seq:++seq})}
 const cx={DB,uid:()=>`item-${++seq}`,fmt:String,xh:String,CURRENT_USER:'qa',LOGIN_USER:{qc_return_ok:true},VIEW_AS:false,ROLE:'lead',sb:null,
  requireUser:yes,isManager:()=>true,ordById:id=>DB.orders.find(x=>x.id===id),prodById:()=>product,pqcLive:q=>!q.cancelled_at,
  qtyFlag:()=>null,isQcDed:()=>true,unsQty:()=>0,qcMis:()=>true,qcConfirmed:()=>true,qcJudgeShort:()=>'',ngLabel:String,
  ask:async msg=>{dialogs.push(msg);return true},askNum:async(t,m,v,opt)=>{assert.equal(opt.max,undefined);return 1},askText:async()=>'qa',pickWho:async()=>'qa',
  toast:m=>warnings.push(m),setBusy:()=>noop,errQuiet:noop,save:noop,nowISO:()=>'2026-12-31',today:()=>'',logAudit:noop,pushEvent:event,renderAll:noop,
  rpc:async(name,args,local)=>{calls.push([name,args]);return cx.sb?{ok:true}:local()},pullOrder:id=>reads.push(id),pullWhere:noop,pullPqcDay:noop};
 script.runInNewContext(cx);
 const apply=async()=>{await cx.qcRejXray(order.id);assert.equal(DB.pqc.length,1);const q=DB.pqc[0];q.action_note='판정: 이물 아님 (오검출)';delete q.order_id;return q};
 const check=(total,qty,approved=35)=>{
  assert.equal(log.qty_ea,total);assert.equal(log.received_qty,approved);assert.equal(product.cfe,total);
  assert.equal(order.qty_done,qty);assert.equal(sibling.qty_done,10);assert.equal(original.qty_done,25);
  assert.equal(DB.stock_moves.reduce((n,m)=>n+m.qty,40),total);
  assert.equal(cx.rows(sibling).length,0);assert.equal(cx.qty(sibling),0);assert.equal(cx.sent(sibling),10);
  count++;
 };
 return {cx,DB,order,log,sibling,calls,warnings,dialogs,reads,apply,check};
}
(async()=>{
 for(const action of ['qcSepUndo','qcSepReturn']){
  for(const approved of [false,true]){
   const t=fixture(),q=await t.apply();
   assert.equal(t.cx.lookup(q).id,'two');assert.equal(t.cx.sent(t.order),5);t.check(39,4);
   assert.match(t.dialogs[0],/이 지시 수량 5개 → 4개/);assert.match(t.dialogs[0],/생산실적 전체 40개 → 39개/);
   if(approved){t.order.status='검수완료';t.log.received_qty=39}
   await t.cx[action](q.id);t.check(40,5,approved?40:35);
   assert.match(t.dialogs.at(-1),/생산실적 전체 39개 → 40개/);
   assert.equal(t.cx.qty(t.order),0);
   if(action==='qcSepReturn'){
    q.ship_hold_qty=1;q.action_note='판정: 이물 확인';
    assert.equal(t.cx.hold(t.order),1);assert.equal(t.cx.hold(t.sibling),0);
    await t.cx.qcReturnUndo(q.id);t.check(39,4,approved?39:35);
    assert.equal(t.cx.hold(t.order),0);assert.equal(t.cx.qty(t.order),1);
    assert.deepEqual(t.DB.order_events.map(e=>e.event),['qc_separate','qc_return','qc_return_undo']);
   }else{
    assert.deepEqual(t.DB.order_events.map(e=>e.event),['qc_separate','qc_separate_undo']);
    assert.equal(t.cx.rows(t.order).length,0);
   }
  }
 }
 for(const change of [
  (t,q)=>t.DB.order_events.splice(0),
  (t,q)=>t.DB.order_events.push({...t.DB.order_events[0]}),
  (t,q)=>t.DB.order_events.push({...t.DB.order_events[0],order_id:'one'}),
  (t,q)=>t.DB.order_events[0].order_id='absent',
  (t,q)=>t.DB.order_events[0].note='bad '+q.id,
  (t,q)=>t.DB.order_events[0].note=JSON.stringify({pqc_id:q.id+'1',qty:1}),
  (t,q)=>t.DB.order_events[0].note=JSON.stringify({pqc_id:q.id,qty:2}),
  (t,q)=>q.order_id='one',
  (t,q)=>q.product_id='other'
 ]){
  for(const action of ['qcSepUndo','qcSepReturn','qcReturnUndo','qcHoldClose']){
   const t=fixture(),q=await t.apply();change(t,q);
   if(action==='qcReturnUndo'||action==='qcHoldClose'){
    q.return_qty=1;q.ship_hold_qty=1;
    assert.equal(t.cx.state(q),'?');assert(t.cx.hold(t.order)>0);
   }
   const before=JSON.stringify(t.DB);
   assert.equal(t.cx.lookup(q),null);assert.equal(t.cx.rows(t.sibling).length,0);
   await t.cx[action](q.id);assert.equal(t.calls.length,1);assert.equal(JSON.stringify(t.DB),before);count++;
  }
 }
 for(const hasId of [false,true]){
  const t=fixture(),q=await t.apply();t.DB.order_events=[];
  if(hasId)q.order_id='two';else t.sibling.order_no='different';
  assert.equal(t.cx.lookup(q),t.order);assert.equal(t.cx.rows(t.order).length,1);
  await t.cx.qcSepUndo(q.id);await t.cx.qcSepReturn(q.id);assert.equal(t.calls.length,1);count++;
 }
 for(const action of ['qcSepUndo','qcSepReturn']){
  const t=fixture(),q=await t.apply();t.cx.sb={};
  await t.cx[action](q.id);
  assert.deepEqual(t.reads,['two']);assert.equal(t.calls[1][1].p_pqc_id,q.id);t.check(39,4);
 }
 for(const action of ['qcSepUndo','qcSepReturn']){
  const t=fixture(),q=await t.apply();
  t.cx.ask=async()=>{t.DB.order_events[0].order_id='one';return true};
  await t.cx[action](q.id);assert.equal(t.calls.length,1);count++;
 }
 for(const n of [0,5,6,28]){
  const t=fixture();t.cx.askNum=async()=>n;await t.cx.qcRejXray('two');assert.equal(t.calls.length,0);t.check(40,5);
 }
 for(const action of ['qcSepReturn','qcReturnUndo']){
  const t=fixture(),q=await t.apply();t.cx.askNum=async()=>2;
  if(action==='qcReturnUndo'){q.return_qty=1;q.ship_hold_qty=1}
  await t.cx[action](q.id);assert.equal(t.calls.length,1);count++;
 }
 const t=fixture(),q=await t.apply();
 let walks=0;
 const events=t.DB.order_events;
 for(let i=0;i<5000;i++)events.push({event:'work',order_id:String(i),note:'none'});
 for(let i=0;i<125;i++){
  t.DB.orders.push({...t.order,id:'ord'+i});
  t.DB.pqc.push({...q,id:'pqc'+i});
  events.push({event:'qc_separate',order_id:'ord'+i,note:JSON.stringify({qty:1,pqc_id:'pqc'+i})});
 }
 events[Symbol.iterator]=function(){walks++;return Array.prototype[Symbol.iterator].call(this)};
 t.cx.draw(()=>{
  for(const o of t.DB.orders){
   const n=o.id==='two'||o.id.startsWith('ord')?1:0;
   assert.equal(t.cx.rows(o).length,n);
  }
 });
 assert.equal(walks,1);
 events[0].order_id='one';assert.equal(t.cx.lookup(q,true).id,'one');count++;
 console.log('PASS',count,'X-ray UI and local checks including duplicate display numbers, stale links, shared production totals and approved returns');
})().catch(e=>{console.error(e);process.exitCode=1});

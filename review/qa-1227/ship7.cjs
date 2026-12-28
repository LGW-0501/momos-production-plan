'use strict';
// Three synthetic orders. Exercise real batch sequence and failed or lost middle requests.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b){const i=html.indexOf(a),j=html.indexOf(b,i);assert(i>=0&&j>i,a);return html.slice(i,j);}
const script=new vm.Script(part('const ordShipCh =','const shipGenSel =')+part('const SHIP_QC_CH =','async function shipBack('));
function mock(mode,split){
 const orders=['a','b','c'].map(id=>({id,product_id:'p',status:'검수완료',channel:'일반',qty_done:100,serial:id.toUpperCase()}));
 if(split)orders[1].ship_split=[{ch:'컬리',qty:40}];
 const calls=[],notes=[],dialogs=[],pulled=[],noop=()=>{};
 const send=async id=>{
  calls.push(id);
  if(id==='a'&&mode==='stale')orders[1].status='생산중';
  if(id==='b'){
   if(mode==='throw')throw Error('lost');
   if(mode==='deny')return {ok:false,code:'stock_short',message:'재고 부족'};
   if(mode==='empty')return null;
   if(mode==='network')return {ok:false,code:'network',message:'NetworkError'};
   if(mode==='missing')return {};
   if(mode==='retry')return {ok:true,replayed:true};
  }
  return {ok:true};
 };
 const c={DB:{orders,stock_moves:[]},ROLE:split==='one'?'ship':'admin',CURRENT_USER:'QA',calls,dialogs,notes,pulled,
   ordById:id=>orders.find(v=>v.id===id),prodById:id=>({id,name:'시험'}),isCostcoProd:()=>false,
   qcHoldQty:()=>0,can:()=>true,uid:()=>String(calls.length),nowISO:()=> '2026-12-28T10:00:00Z',fmt:String,chBucket:x=>x,
   requireUser:async()=>true,ask:async(m,opt)=>{if(opt.only)dialogs.push([m,opt.title]);return true;},toast:m=>notes.push(m),
   setBusy:()=>noop,logAudit:noop,quickRender:noop,renderShip:noop,renderQc:noop,errQuiet:noop,save:noop,mesTell:noop,
   yardLocalIn:noop,yardAutoBuf:noop,loadYard:noop,pullOrder:id=>pulled.push(id),
   mesShipOrder:a=>send(a.order_id),rpc:async(name,p)=>send(p.p_order_id),
   sb:{from:()=>({select:()=>({eq:async(k,id)=>({data:[{...c.ordById(id)}]})})})},tb:t=>t,
   run:()=>c.shipRun(c.shipItems(),'일괄')};
 script.runInNewContext(c);return c;
}
let ok=0,bad=0;
(async()=>{
 for(const split of [false,true,'one'])for(const mode of ['ok','retry','stale','deny','network','missing','empty','throw']){
  const c=mock(mode,split);
  try{
   await c.run();assert.deepEqual(c.calls,mode==='stale'?['a','c']:['a','b','c']);
   const n=split===true?2:1;
   if(mode==='retry'||mode==='ok'){assert.equal(c.dialogs.length,0);assert.match(c.notes.join(' '),/전량 확인 완료/);}
   else {
    assert.equal(c.dialogs.length,1);
    const [s,title]=c.dialogs[0];
    assert.doesNotMatch(title,/전량 확인 완료/);assert.match(s,/2건 확인 완료/);assert.match(s,/B/);
    if(['deny','stale'].includes(mode))assert(s.includes(n+'건 실패'));
    else {assert(s.includes(n+'건 결과 확인 필요'));assert.deepEqual(c.pulled,['b']);}
    assert(!c.notes.some(x=>x.includes('전량 확인 완료')));
   }
   assert(vm.runInNewContext('shipConfirmBusy.size===0',c));ok++;
  }catch(e){console.error('FAIL',mode,split,e.message.split('\n')[0]);bad++;}
 }
 console.log('ship7',{ok,bad});if(bad)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});

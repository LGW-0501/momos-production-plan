'use strict';
// node retry11.cjs index.html. Exercise the actual network retries, shipment and buffer paths without live data.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b){const i=html.indexOf(a),j=html.indexOf(b,i+1);assert(i>=0&&j>i,a);return html.slice(i,j);}
const code=new vm.Script([
  part('const RETRY_SAFE =',';')+';',
  part('const ordShipCh =','const shipGenSel ='),part('const SHIP_QC_CH =','async function shipBack('),
  ...['rpc','mesShipOrder','yardAutoBuf','yardMark','mesTell','pullWhere'].map(n=>part('async function '+n+'(','\n}')+'}')
].join('\n'));
const day='2026-12-28';
async function simulate(bulk,mode) {
 const o={id:'o',product_id:'p',product_name:'시험',status:'검수완료',channel:'일반',qty_done:100,serial:'S',work_date:day,log_id:'L'};
 const order={...o},sh={id:'s',product_id:'p',order_id:'o',qty:100,ship_date:day,cancelled_at:null};
 const lot={id:'l',order_id:'o',shipment_id:'s',product_id:'p',qty:100,left_qty:100,is_buf:false};
 const shipment={ok:true,shipment_id:'s',qty:100};
 const rec={op:'ship_order',ref_id:'o',result:{...shipment}};
 const banners=[],reads=[],keys=[],sends=[],notes=[],moves=[],bad=[],noop=()=>{};
 const tables={orders:[order],shipments:[],idempotency_keys:[],order_events:[]};
 function select(t,cols){
   const q={t,cols,filters:{}};
   const b={eq:(k,v)=>{q.filters[k]=v;return b},is:(k,v)=>b.eq(k,v),
    then:(yes,no)=>Promise.resolve().then(()=>{
      reads.push(t);if(t==='idempotency_keys'){
        keys.push(q);
        if(mode==='denied')return {data:null,error:{message:'denied'}};
        if(mode==='keyOffline')throw Error('offline');
      }
      if(t==='shipments'&&mode==='inflight')o.log_id='new';
      if(t==='shipments'&&mode==='undoInFlight')c.DB.shipments.push({...sh,cancelled_at:day});
      if(sends.length&&mode==='orderOffline'&&t==='orders')throw Error('offline');
      if(mode==='shippingOffline'&&t==='shipments')return {error:{message:'offline'}};
      return {data:tables[t].map(x=>({...x}))};
    }).then(yes,no)};
   return b;
 }
 const rpc=async(name,a)=>{
  if(name==='cfe_auto_buffer_checked'){
   moves.push(JSON.parse(JSON.stringify(a)));
   if(mode==='markOffline')return {error:{message:'network'}};
   if(mode==='markThrow')throw Error('network');
   if(mode==='markOther')return {data:{ok:true,shipment_id:'other',moved:40}};
   return {data:{ok:true,shipment_id:'s',moved:mode==='existing'?0:40}};
  }
  if(name!=='ship_order'){bad.push(name);return {error:{message:'unexpected'}};}
  sends.push(a.p_idempotency);
  if(mode==='refused')return {data:{ok:false,code:'stock_short',message:'재고 부족'}};
  if(sends.length===1&&mode!=='notSaved'){
   order.status='출고완료';order.ship_at=day+'T01:02:03Z';
   tables.shipments.push(sh);tables.idempotency_keys.push(rec);
   if(mode==='wrongOp')rec.op='other';
   if(mode==='wrongRef')rec.ref_id='another';
   if(mode==='wrongKeyQty')rec.result.qty=80;
   if(mode==='wrongReceipt')rec.result.shipment_id='different';
   if(mode==='failedReceipt')rec.result.ok=false;
   if(mode==='emptyKey')tables.idempotency_keys=[];
   if(mode==='multipleKeys')tables.idempotency_keys.push({...rec});
   if(mode==='cancelled')sh.cancelled_at=day;
   if(mode==='duplicate')tables.shipments.push({...sh,id:'other'});
   if(mode==='qty')sh.qty=99;
   if(mode==='product')sh.product_id='other';
   if(mode==='ref')sh.order_id='other';
   if(mode==='changed')order.log_id='new';
   if(mode==='serial')order.serial='new';
   if(mode==='date')order.work_date='2026-12-26';
   if(mode==='status')order.status='검수완료';
   if(mode==='otherLot')lot.shipment_id='other';
   if(mode==='existing')lot.is_buf=true;
  }
  if(mode==='normal')return {data:shipment};
  if(mode==='retry'&&sends.length===2)return {data:{...shipment,replayed:true}};
  if(mode==='empty')return {data:null};
  if(mode==='verify')return {data:{ok:false,code:'verify'}};
  if(mode==='throw')throw Error('network');
  if(mode==='uncertain')return {data:{ok:false,code:'uncertain'}};
  return {error:{message:'network'}};
 };
 const c={DB:{orders:[o],shipments:[],stock_moves:[],order_events:[]},ordById:()=>o,prodById:()=>({id:'p',name:'시험'}),
  qcHoldQty:()=>0,ROLE:'admin',CURRENT_USER:'QA',can:()=>true,fmt:String,uid:()=>'token',chBucket:x=>x,
  isCostcoProd:()=>false,nowISO:()=>day,today:()=>day,mfgDateOf:()=>day,requireUser:async()=>true,
  setBusy:()=>noop,logAudit:noop,quickRender:noop,renderShip:noop,renderQc:noop,errQuiet:noop,save:noop,
  ask:async(msg,opt)=>{if(opt?.only)notes.push(msg);return true;},toast:m=>notes.push(m),
  hasTally:()=>true,tallyQty:()=>60,YARD_LOTS:[],YARD_OUTS:[],YARD_OK:true,
  yardLocalIn:noop,loadYard:async()=>{c.YARD_OK=mode!=='yardOffline';c.YARD_LOTS=[lot];},
  teamOrderWarning:noop,BULK_FAST:false,PQC_RPC:[],UNLOADING:false,isNetErr:e=>e==='network',
  noteSaveFail:(...a)=>banners.push(a),setTimeout:f=>f(),MES_ERR:(code,message)=>({ok:false,code,message}),
  sb:{rpc,from:t=>({select:cols=>select(t,cols)})},tb:t=>t,
  pullOrder:id=>c.pullWhere('orders','id',id),
  rtApply:(t,op,row)=>{const arr=c.DB[t];const old=arr.find(x=>x.id===row.id);if(old)Object.assign(old,row);else arr.push(row);}
 };
 code.runInNewContext(c);
 if(bulk)await c.shipRun(c.shipItems(),'일괄');else await c.shipPart('o','일반');
 const ok=['normal','retry','refused'].includes(mode);
 assert.deepEqual(bad,[]);assert.deepEqual(banners,[]);
 assert.equal(sends.length,['empty','verify','uncertain','normal','refused'].includes(mode)?1:mode==='retry'?2:3);
 assert.equal(new Set(sends).size,1);
 assert.equal(keys.length,ok?0:1);
 if(!ok){
   assert.deepEqual(keys[0].filters,{key:sends[0],op:'ship_order',ref_id:'o'});
   assert.equal(keys[0].cols,'op,ref_id,result');assert(reads.includes('shipments'));
   assert(reads.filter(x=>x==='orders').length>=2);
 }
 const msg=notes.join(' ');
 const recovered=['normal','retry','lost','empty','verify','uncertain','throw'].includes(mode);
 if(recovered||['existing','markOffline','markThrow','markOther'].includes(mode))assert.deepEqual(moves,[{
   p_shipment_id:'s',p_order_id:'o',p_product_id:'p',p_work_date:day,p_log_id:'L',p_qty:100,p_tally:60,
   p_lots:[{id:'l',qty:100,left_qty:100,is_buf:mode==='existing'}],p_user_name:'QA'
 }]);
 else assert.deepEqual(moves,[]);
 if(recovered||mode==='existing'){
   assert.match(msg,/완료|처리된 건/);assert.doesNotMatch(msg,/여유분 확인 필요|결과 확인 필요|실패/);
 }else if(['markOffline','markThrow','markOther','otherLot','yardOffline','denied','keyOffline','emptyKey','multipleKeys','wrongOp','wrongRef','wrongKeyQty','wrongReceipt','failedReceipt'].includes(mode)){
   assert.match(msg,/여유분/);assert.match(msg,/이동.*완료/);assert.doesNotMatch(msg,/1건 실패/);
 }else if(mode!=='refused'){
   assert.match(msg,/이력/);assert.doesNotMatch(msg,/전량 확인 완료|이동 완료/);
 }
}
(async()=>{
 let pass=0,fail=0;
 for(const bulk of [false,true])for(const mode of ['normal','retry','refused','lost','empty','verify','uncertain','throw','markOffline','markThrow','markOther','otherLot','yardOffline','existing',
  'denied','keyOffline','emptyKey','multipleKeys','wrongOp','wrongRef','wrongKeyQty','wrongReceipt','failedReceipt',
  'inflight','undoInFlight','orderOffline','shippingOffline','notSaved','cancelled','duplicate','qty','product','ref','changed','serial','date','status']){
   try{await simulate(bulk,mode);pass++;}catch(e){fail++;console.error('FAIL',bulk?'bulk':'single',mode,e.message.slice(0,100));}
 }
 console.log('retry11',{pass,fail});if(fail)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});

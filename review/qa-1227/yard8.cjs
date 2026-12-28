'use strict';
// node yard8.cjs index.html — real single and bulk shipping calls, synthetic orders and LOTs.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b){const i=html.indexOf(a),j=html.indexOf(b,i+1);assert(i>=0&&j>i,a);return html.slice(i,j);}
const code=new vm.Script([
 part('const ordShipCh =','const shipGenSel ='),
 part('const SHIP_QC_CH =','async function shipBack('),
 part('async function yardAutoBuf(', 'var SH_DAY ='),
 part('async function yardMark(', '\n}')+'}',
 part('async function mesTell(', '\n}')+'}'
].join('\n'));
const day='2026-12-28';
async function run({bulk=false,replay=false,mode='',need=60,moved=40,existing=0,prior=0,multi=false,used=0}={}){
 const o={id:'o',order_no:'QA',product_id:'p',product_name:'원두',status:'검수완료',channel:'일반',qty_done:100,serial:'S',work_date:day,log_id:'L'};
 const orders=[o],calls=[],marks=[],notes=[],noop=()=>{},shipment={id:'s',order_id:'o',product_id:'p',ship_date:day,qty:100,cancelled_at:null};
 const lot=(id,n,buf=false)=>({id,order_id:'o',product_id:'p',shipment_id:'s',src:'ship',in_date:day,mfg_date:day,serial:'S',qty:n,left_qty:n,is_buf:buf});
 const lots=existing===100?[]:[lot('a',100-existing)];
 if(used)lots[0].left_qty-=used;
 if(existing)lots.push(lot('b',existing,true));
 if(multi){lots[0]=lot('a',10);lots.push(lot('c',90));}
 if(prior){
   orders.push({...o,id:'old',status:'출고완료',qty_done:prior});
   lots.push({...lot('u',prior),order_id:'old',shipment_id:'prev'});
 }
 if(mode==='different')lots[0].shipment_id='other';
 if(mode==='alreadySplit')lots[0].qty=100;
 if(mode==='missing')lots.length=0;
 if(mode==='product')lots[0].product_id='other';
 if(mode==='short')lots[0].qty=lots[0].left_qty=99;
 if(mode==='invalid')lots[0].left_qty=101;
 if(mode==='decimal')lots[0].left_qty=99.5;
 if(mode==='missingId')lots[0].id=null;
 if(mode==='sibling')lots.push({...lot('old',120),shipment_id:'other'});
 const payload={p_shipment_id:'s',p_order_id:'o',p_product_id:'p',p_work_date:day,p_log_id:'L',p_qty:100,p_tally:need,
   p_lots:lots.filter(l=>l.shipment_id==='s').map(({id,qty,left_qty,is_buf})=>({id,qty,left_qty,is_buf})),p_user_name:'QA'};
 const c={DB:{orders,shipments:[],stock_moves:[]},ROLE:'admin',CURRENT_USER:'QA',ordById:id=>orders.find(x=>x.id===id),
   prodById:id=>({id,name:'원두'}),isCostcoProd:()=>false,qcHoldQty:()=>0,can:()=>true,uid:()=>String(calls.length),
   nowISO:()=>day+'T10:00:00Z',fmt:String,chBucket:x=>x,mfgDateOf:()=>day,today:()=>day,
   requireUser:async()=>true,ask:async(s,opt)=>{if(opt?.only)notes.push(s+' '+opt.title);return true;},toast:s=>notes.push(s),
   setBusy:()=>noop,logAudit:noop,quickRender:noop,renderShip:noop,renderQc:noop,errQuiet:noop,save:noop,
   hasTally:()=>need>0,tallyQty:()=>need, YARD_LOTS:[lot("stale",1)],YARD_OUTS:[],YARD_OK:true,
   yardLocalIn:noop,pullOrder:async()=>{},pullWhere:async()=>{},reads:0,
   loadYard:async()=>{
    c.reads++;
    if(mode==='throwRead')throw Error('read');
    if(mode==='read'){c.YARD_OK='missing';return;}
    if(mode==='undo')o.status='검수완료';
    if(mode==='log')o.log_id='other';
    c.YARD_OK=true;c.YARD_LOTS=lots.map(x=>({...x}));
   },
   mesShipOrder:async a=>{
     calls.push(a.order_id);
     if(mode==='refused')return {ok:false,code:'stale',message:'변경됨'};
     o.status='출고완료';o.ship_at=day+'T10:00:00Z';c.DB.shipments.push(shipment);
     return {ok:true,shipment_id:'s',qty:100,replayed:replay};
   },
   rpc:async(name,args,local,opt)=>{
     marks.push(JSON.parse(JSON.stringify({name,args,opt})));
     if(mode==='throwMark')throw Error('mark');
     if(mode==='reject')return {ok:false,message:'거절'};
     if(mode==='lost')return {ok:false,code:'network'};
     if(mode==='empty')return null;
     if(mode==='unknown')return {};
     if(mode==='noMoved')return {ok:true,shipment_id:'s'};
     if(mode==='wrongReceipt')return {ok:true,shipment_id:'other',moved};
     if(mode==='noReceipt')return {ok:true,moved};
     return {ok:true,shipment_id:'s',moved};
   },
   tb:t=>t,console:{warn:noop},sb:{from:t=>({select:()=>({eq:async(k,v)=>({data:(t==='orders'?orders:t==='shipments'?c.DB.shipments:lots).filter(x=>x[k]===v).map(x=>({...x}))})})})}
 };
 code.runInNewContext(c);
 if(bulk)await c.shipRun(c.shipItems(),'일괄');
 else await c.shipPart(o.id,'일반');
 assert.deepEqual(calls,['o']);
 return {notes:notes.join(' '),marks,reads:c.reads,lots,payload};
}
const manualProgram=new vm.Script(part('async function yardMark(', '\n}')+'}\n'+part('async function yardLotAct(', '\n}')+'}');
async function manual({buf=false,amount=20,mode='local',left=70,qty=100,ship='s'}){
 const l={id:'m',shipment_id:ship,order_id:'O',product_id:'P',serial:'S',product_name:'가상',qty,left_qty:left,is_buf:buf};
 const lots=[l],notes=[],calls=[],noop=()=>{};
 let reads=0;
 const c={CURRENT_USER:'QA',sb:mode==='local'?null:{},YARD_OK:true,YARD_LOTS:lots,uid:()=>'n',requireUser:async()=>true,
   askNum:async()=>{if(mode==='changed'){l.left_qty=left-1;l.shipment_id='new';}return amount;},
   fmt:String,numOf:Number,toast:s=>notes.push(s),loadYard:async()=>{reads++;},renderCount:noop,renderYard:noop,errQuiet:noop,
   rpc:async(name,args,local)=>{
    calls.push([name,args]);
    if(mode==='local')return local();
    if(mode==='changed')return {ok:false,code:'stale_lot',message:'잔량이 변경됐습니다.'};
    if(mode==='network')return {ok:false,code:'network',message:'network'};
    if(mode==='empty')return null;
    if(mode==='wrong')return {ok:true,moved:amount-1};
    if(mode==='missing')return {ok:true};
    return {ok:true,moved:amount};
   }
 };
 manualProgram.runInNewContext(c);await c.yardLotAct('m');
 if(!Number.isSafeInteger(amount)||amount<=0||amount>left){assert.equal(calls.length,0);return;}
 assert.equal(calls.length,1);assert.equal(reads,1);
 const [name,args]=calls[0];assert.equal(name,'cfe_mark_buffer_checked');assert.equal(args.p_lot_id,'m');
 assert.equal(args.p_qty,amount);assert.equal(args.p_buf,!buf);assert.equal(args.p_expected_left,left);assert.equal(args.p_shipment_id,ship);
 if(mode==='local'){
  assert.equal(lots.reduce((s,x)=>s+x.left_qty,0),left);assert.equal(lots.reduce((s,x)=>s+x.qty,0),qty);
  assert.equal(lots.filter(x=>x.is_buf!==buf).reduce((s,x)=>s+x.left_qty,0),amount);
  for(const x of lots)assert(x.qty>=x.left_qty&&x.left_qty>=0);
 }
 const text=notes.join(' ');
 if(mode==='local'||mode==='remote')assert(text.includes(amount+'개 → '+(buf?'필요분':'여유분')));
 else {assert(!text.includes('개 →'));assert.match(text,/확인|잔량/);}
}
async function manualCases(){
 for(const buf of [false,true]){
  const list=[{},{amount:70},{qty:70,amount:70},{qty:70,ship:null},{mode:'remote'},{mode:'remote',ship:null},
   ...['network','changed','empty','wrong','missing'].map(mode=>({mode})),...[null,0,2.5,71,-1].map(amount=>({amount}))];
  for(const v of list){
   try{await manual({...v,buf});passed++;}
   catch(e){failed++;console.error('FAIL manual',v,buf,e.message.slice(0,100));}
  }
 }
}
let passed=0,failed=0;
// The server owns the final allocation. The browser sends one fresh snapshot and validates its receipt.
async function check(options,moved,warn=false){
 try{
   const r=await run({...options,moved});
   const expected=moved===null?[]:[{name:'cfe_auto_buffer_checked',args:r.payload,opt:{quiet:true}}];
   assert.deepEqual(r.marks,expected);
   if(warn){
     assert.match(r.notes,/여유/);assert.match(r.notes,/확인|점검/);
     assert.match(r.notes,/완료|반영|처리/);assert.doesNotMatch(r.notes,/1건 실패|0건 확인 완료/);
   }else if(options.mode!=='refused'){
     assert.equal(r.lots.filter(x=>x.shipment_id==='s').reduce((n,l)=>n+l.qty,0),100);
     assert.equal(r.lots.filter(x=>x.shipment_id==='s').reduce((n,l)=>n+l.left_qty,0),100-(options.used||0));
     assert.doesNotMatch(r.notes,/여유분.*확인 필요/);
     assert(r.reads>0);
   }
   passed++;
 }catch(e){console.error('FAIL',JSON.stringify({...options,moved}),e.message.slice(0,180));failed++}
}
(async()=>{
 for(const bulk of [false,true])for(const replay of [false,true]){
  const t={bulk,replay};
  await check(t,40);await check({...t,need:0},100);await check({...t,need:100},0);
  await check({...t,mode:'alreadySplit',existing:40,used:20},null,true);
  await check({...t,existing:40},0);await check({...t,existing:10},30);await check({...t,existing:100},0);
  await check({...t,prior:20},60);await check({...t,prior:20},0);
  await check({...t,used:20},40);await check({...t,used:85},15);
  await check({...t,used:20,existing:10},30);await check({...t,mode:'sibling'},40);
  await check({...t,multi:true},40);
  for(const mode of ['lost','wrongReceipt','unknown','noMoved','noReceipt'])await check({...t,multi:true,mode},40,true);
  await check({...t,mode:'refused'},null);
  for(const mode of ['read','throwRead','undo','log','missing','different','product','short','invalid','decimal','missingId'])await check({...t,mode},null,true);
  for(const mode of ['lost','reject','empty','throwMark'])await check({...t,mode},40,true);
  for(const moved of [-1,1.5,'15',16])await check({...t,used:85},moved,true);
  await check({...t,existing:100},1,true);
  await check({...t,need:60.1},null,true);
 }
 await manualCases();
 console.log('yard8',{passed,failed});if(failed)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});

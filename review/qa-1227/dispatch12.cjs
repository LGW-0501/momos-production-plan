'use strict';
// node dispatch12.cjs index.html — actual dispatch UI and RPC client with synthetic per-key receipts.
const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const s=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b){const i=s.indexOf(a),j=s.indexOf(b,i+1);assert(i>0&&j>i,a);return s.slice(i,j);}
const code=new vm.Script([part('async function rpc(', '\n}')+'}',
  part('async function loadYard()', 'const yardShelfDays ='),part('function yardTakeLocal(', 'var YARD_EDIT ='),
  part('const YARD_IDEM_KEY =','const yardUndoMsg =')].join('\n'));
const day='2026-07-15', pid='A',other='B', key=day+'|A', keyB=day+'|B', unchanged='2026-07-16|A';
function fixture({mode='network',storage=true,amount=4,demand=4,single=false,second=3,offline=false}={}){
 let seq=0;
 const noop=()=>{},store={},ledger=[],lots=[pid,other].map(id=>({id,product_id:id,qty:20,left_qty:20})),
   receipts=new Map(),posts=[],banners=[],dialogs=[],notes=[],clone=x=>JSON.parse(JSON.stringify(x));
 const done=id=>ledger.filter(x=>x.product_id===id&&!x.cancelled_at).reduce((n,x)=>n+x.qty,0);
 const sb={
   from(t){const b={select:()=>b,or:()=>b,gte:()=>b,order:()=>b,range:async()=>{
    if(c.offline)return {error:{message:'network'}};
    return {data:clone(t==='cfe_lots'?lots:ledger)};
   }};return b;},
   rpc:async(name,a)=>{
     assert.equal(name,'cfe_dispatch_idem');posts.push(clone(a));
     const k=a.p_idempotency,old=receipts.get(k);
     if(c.mode==='stale'||(!old&&a.p_expect.some(x=>x.done!==done(x.product_id))))return {data:{ok:false,code:'stale',current:[]}};
     if(c.mode==='denied')return {data:{ok:false,code:'denied'}};
     if(!old && c.mode!=='uncommitted'){
       for(const x of a.p_items){
         const l=lots.find(v=>v.product_id===x.product_id);l.left_qty-=x.qty;
         ledger.push({id:ledger.length,product_id:l.id,kind:'dispatch',out_date:day,qty:x.qty,batch_id:k});
       }
       receipts.set(k,{ok:true,short:[]});
     }
     if(c.mode==='network'||c.mode==='uncommitted')return {error:{message:'network'}};
     if(c.mode==='throw')throw Error('network');
     if(c.mode==='empty')return {data:null};
     if(c.mode==='malformed')return {data:{ok:'true'}};
     if(c.mode==='verify'||c.mode==='uncertain')return {data:{ok:false,code:c.mode}};
     return {data:{...receipts.get(k),replayed:!!old}};
   }
 };
 const c={sb,mode,offline,DB:{tallies:[{product_id:pid,date:day,qty:demand},{product_id:other,date:day,qty:single?0:second}]},
   YARD_OK:true,YARD_OUTS:[],YARD_LOTS:clone(lots),YARD_EDIT:{[key]:amount,[unchanged]:9},
   prodById:id=>({id,name:id}),prodCmp:(a,b)=>a.id.localeCompare(b.id),teamOrderWarning:noop,RETRY_SAFE:[],UNLOADING:false,
   setTimeout:f=>f(),noteSaveFail:(...x)=>banners.push(x),isNetErr:x=>x==='network',MES_ERR:(code,message)=>({ok:false,code,message}),
   errQuiet:noop,hasTally:()=>true,tallyQty:id=>c.DB.tallies.find(x=>x.product_id===id).qty,yardExpQty:()=>0,yardLotExpired:()=>false,
   tb:t=>t,ymdLocal:()=>day,today:()=>day,nowISO:()=>day,uid:()=>String(++seq),fmt:String,CURRENT_USER:'QA',
   localStorage:{getItem:k=>{if(!storage)throw Error('disabled');return store[k]},setItem:(k,v)=>{if(!storage)throw Error('disabled');store[k]=v;}},
   requireUser:async()=>true,$:()=>({value:c.date||day}),renderYard:noop,renderCount:noop,toast:x=>notes.push(x),
   ask:async (m,o)=>{dialogs.push(m);if(!o.only&&c.onAsk)c.onAsk();return !c.refuse;}};
 code.runInNewContext(c);
 return {c,done,posts,banners,dialogs,notes,lots,ledger,send:()=>c.yardDispatch(),reconnect:async()=>{c.offline=false;c.mode='ok';await c.loadYard();}};
}
let passed=0,failed=0;
async function check(name,f){try{await f();passed++}catch(e){if(failed<4)console.error('FAIL',name,e.message.split('\n')[0]);failed++;}}
async function main(){
 for(const mode of ['network','empty','malformed','throw','verify','uncertain']){
  for(const storage of [true,false])for(const offline of [true,false]){
   await check([mode,storage,offline].join('/'),async()=>{
     const a=fixture({mode,storage,offline});await a.send();await a.reconnect();await a.send();
     assert.equal(a.done(pid),4,'A expected 4, observed '+a.done(pid));assert.equal(a.done(other),3);assert.equal(a.lots[0].left_qty,16);
     assert.equal(a.posts.length,1);assert.equal(a.banners.length,0);
     assert.equal(a.c.YARD_EDIT[unchanged],9);assert.match(a.dialogs.join(' '),/미처리 수량/);
     assert.equal(a.c.YARD_EDIT[key],0);assert.equal(a.c.YARD_EDIT[keyB],0);
   });
  }
 }
 for(const demand of [0,4,9,20])for(const storage of [true,false]){
  await check('partial '+demand,async()=>{
   const a=fixture({demand,storage});await a.send();await a.reconnect();await a.send();
   assert.equal(a.done(pid),4);assert.equal(a.done(other),3);assert.equal(a.posts.length,1);
   a.c.YARD_EDIT[key]=2;await a.send();assert.equal(a.done(pid),6);assert.equal(a.done(other),3);
  });
 }
 await check('no commit',async()=>{
   const a=fixture({mode:'uncommitted'});await a.send();await a.reconnect();await a.send();assert.equal(a.posts.length,1);assert.equal(a.done(pid),0);
   a.c.YARD_EDIT[key]=4;a.c.YARD_EDIT[keyB]=3;await a.send();assert.equal(a.done(pid),4);assert.equal(a.posts[0].p_idempotency,a.posts[1].p_idempotency);
 });
 await check('busy',async()=>{const a=fixture({mode:'ok'});await Promise.all([a.send(),a.send()]);assert.equal(a.posts.length,1);assert.equal(a.done(pid),4);});
 await check('decline then confirm',async()=>{const a=fixture({mode:'ok'});a.c.refuse=true;await a.send();assert.equal(a.posts.length,0);a.c.refuse=false;await a.send();assert.equal(a.done(pid),4);});
 await check('denied',async()=>{const a=fixture({mode:'denied'});await a.send();assert.equal(a.c.YARD_EDIT[key],4);assert.equal(a.done(pid),0);});
 await check('stale',async()=>{const a=fixture({mode:'stale'});await a.send();assert.equal(a.c.YARD_EDIT[key],undefined);assert.equal(a.done(pid),0);});
 for(const phase of ['missing','date','changed']){
   await check('review '+phase,async()=>{
    const a=fixture({mode:'ok'});
    if(phase==='missing')a.c.YARD_OK='missing';
    if(phase==='date')a.c.onAsk=()=>a.c.date='2026-07-16';
    if(phase==='changed')a.c.onAsk=()=>a.c.YARD_OUTS.push({out_date:day,kind:'dispatch',product_id:pid,qty:1});
    await a.send();assert.equal(a.posts.length,0);
   });
 }
 await check('local',async()=>{const a=fixture();a.c.sb=null;await a.send();assert.equal(a.c.YARD_OUTS.length,2);assert.equal(a.c.YARD_LOTS[0].left_qty,16);});
 const a=fixture();await a.send();await a.reconnect();await a.send();
 console.log('A completed',a.done(pid),'A left',a.lots[0].left_qty,'B completed',a.done(other),'RPCs',a.posts.length);
 console.log('dispatch12',{passed,failed});if(failed)process.exitCode=1;
}
main().catch(e=>{console.error(e);process.exitCode=1});

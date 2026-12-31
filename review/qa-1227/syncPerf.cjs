// Synthetic VM only. No application tokens, accounts, persisted storage or network.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const app=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(from,until){
 const a=app.indexOf(from),b=app.indexOf(until,a+from.length);
 assert(a>0&&b>a,from);return app.slice(a,b);
}
const script=new vm.Script([
 part('async function reloadDB(opt = {})','let RT_CH ='),
 part('function rtApply(', 'async function pullWhere('),
 part('function startRealtime()', 'let grindCalendarDay='),
 'this.meta=()=>({at:AUTO_OK_AT,stamp:AUTO_STAMP,miss:AUTO_MISS.size});',
 'this.age=()=>{AUTO_FULL=Date.now()-601000;AUTO_LAST=0;};'
].join('\n'));
const copy=x=>JSON.parse(JSON.stringify(x)),tick=()=>new Promise(r=>setImmediate(r));
function defer(){let done;return {promise:new Promise(r=>done=r),resolve(){done()}};}
function fixture(rows=0){
 const tables=['orders','logs','order_events','qc_rejections','mms'];
 const DB={materials:[]},incoming={},events=[],timers=[],renders=[],toasts=[],notified=[];
 let reads=0,full=0,busy=0,max=0,channel,tab='work';
 for(const t of tables){
   const all=DB[t]=Array.from({length:rows},(_,i)=>({id:i,status:'approved',value:1}));
   incoming[t]=copy(all.slice(-1000));
   if(rows)for(const row of all){let key=row.id;Object.defineProperty(row,'id',{get(){reads++;return key;},set(v){key=v;},enumerable:true});}
 }
 const f={DB,incoming,events,renders,toasts,notified,metrics:()=>({reads,full,max}),current:v=>tab=v};
 const client={
   auth:{onAuthStateChange(fn){f.authChanged=fn;}},channel(){return {on(){return this;},subscribe(cb){channel=cb;return this;}};},
   rpc:async()=>({data:f.stamp||'ok'}),
   from:t=>({select(){return this},gte(){return this},or(){return this},eq(){return this},
     async limit(){
       events.push(t);const data=copy(incoming[t]||[]);
       if(f.lag)await f.lag.promise;
       return f.failed==='all'||t===f.failed?{error:true}:{data};
     }})
 };
 let clock=2000000000000;
 class SimDate extends Date{static now(){return clock;}}
 const ctx={Date:SimDate,DB,TABLES:tables,sb:client,dbMode:'supabase',LOGIN_USER:{id:'QA'},RT_SKIP:[],RT_CH:null,RT_STATE:'off',RT_HIDDEN_AT:0,RT_WAS_DOWN:false,
   lockMesLogin(){ctx.LOGIN_USER=null;ctx.dbMode='need_login';},
   rtBadge(){},tb:x=>x,console:{warn(){}},$(){},errQuiet(){},SETTINGS:{},WKV_KEY:'fixture',chgSrvKey:()=>'',ymd:()=> '2020-01-01',
   AUTO_MISS:new Set(),curScreen:()=>tab,render:t=>renders.push(t),liveRender:()=>renders.push('live'),renderAll:()=>renders.push('all'),toast:m=>toasts.push(m),
   matActive:x=>!!x,notifyChange:(t,a,b)=>notified.push([t,a,b]),navigator:{onLine:true},window:{addEventListener(){}},
   document:{hidden:false,querySelectorAll:()=>[],addEventListener:(ev,fn)=>timers.push(fn)},
   async loadTables(){
     const i=full++, result=copy(DB);busy++;max=Math.max(max,busy);
     if(f.pause?.[i]) await f.pause[i].promise;
     busy--;if(f.failFull)throw Error('synthetic network interruption');
     return result;
   }
 };
 script.runInNewContext(ctx,{timeout:2000});f.ctx=ctx;
 f.resume=()=>{ctx.startRealtime();ctx.document.hidden=true;timers[0]();clock+=601000;ctx.document.hidden=false;timers[0]();return ctx.autoTick(false);};
 f.reconnect=()=>{channel('CHANNEL_ERROR');channel('SUBSCRIBED');};
 f.advance=ms=>clock+=ms;return f;
}
let checked=0,failed=0;
async function test(name,fn){checked++;try{await fn()}catch(e){failed++;console.error('FAIL',name,e.message.slice(0,155));}}
(async()=>{
 for(const [event,session] of [['SIGNED_OUT',null],['SIGNED_IN',{user:{id:'other'}}]]){
   await test('session change blocks stale reload '+event,async()=>{
     const f=fixture(1),gate=defer();f.ctx.startRealtime();
     f.authChanged('TOKEN_REFRESHED',{user:{id:'QA'}});
     assert.equal(f.ctx.dbMode,'supabase');
     f.pause=[gate];const p=f.ctx.reloadDB({silent:true});await tick();
     f.DB.orders[0].value=99;f.authChanged(event,session);gate.resolve();
     assert.equal(await p,false);assert.equal(f.ctx.dbMode,'need_login');
     assert.equal(f.DB.orders[0].value,99);assert.equal(await f.ctx.reloadDB(),false);
   });
 }
 await test('inaccessible account does not turn inventory into zero',async()=>{
   const f=fixture(1);f.ctx.loadTables=async()=>({app_users:[],orders:[],mms:[],materials:[]});
   assert.equal(await f.ctx.reloadDB({silent:true}),false);assert.equal(f.ctx.dbMode,'need_login');
   assert.equal(f.DB.orders.length,1);assert.equal(f.DB.mms.length,1);
 });
 await test('linear poll work on unchanged tail',async()=>{
   const f=fixture(3500);const n=await f.ctx.pullLive();
   assert.equal(n,0);console.log('poll id reads (5 × 3500 local, 5 × 1000 incoming)',f.metrics().reads);
   assert.ok(f.metrics().reads<60000,'unbounded repeated row scans');
 });
 await test('linear changes and notification semantics',async()=>{
   const f=fixture(1300);
   for(const t of Object.keys(f.incoming))for(const row of f.incoming[t])row.value++;
   assert.equal(await f.ctx.pullLive(),5000);assert.equal(f.notified.length,5000);
   assert.equal(f.DB.orders.at(-1).value,2);assert.ok(f.metrics().reads<60000,'unbounded inserts or changes');
 });
 await test('resume after ten minutes and reconnect',async()=>{
   const f=fixture(1),gate=defer();f.pause=[gate,gate,gate];const p=f.resume();f.reconnect();await tick();
   gate.resolve();await p;await tick();console.log('concurrent resume requests',f.metrics().max);
   assert.equal(f.metrics().full,1);assert.equal(f.events.length,0);assert.ok(f.ctx.meta().at);
 });
 await test('realtime mutation during full load',async()=>{
   const f=fixture(2),gate=defer();f.pause=[gate];const p=f.ctx.reloadDB({silent:true});await tick();
   f.ctx.rtApply('orders','UPDATE',{id:0,value:7},null);
   f.ctx.rtApply('mms','DELETE',null,{id:1});
   f.ctx.rtApply('logs','INSERT',{id:10,value:8},null);gate.resolve();await p;
   assert.equal(f.DB.orders[0].value,7);assert.equal(f.DB.mms.length,1);assert.equal(f.DB.logs.at(-1).id,10);
   assert.equal(f.notified.length,2);
 });
 await test('realtime mutation during polling',async()=>{
   const f=fixture(2);f.lag=defer();const p=f.ctx.pullLive();await tick();
   f.ctx.rtApply('orders','UPDATE',{id:0,value:7},null);
   f.ctx.rtApply('mms','DELETE',null,{id:1});
   f.lag.resolve();await p;assert.equal(f.DB.orders[0].value,7);assert.equal(f.DB.mms.length,1);
 });
 await test('reloaded after session switch',async()=>{
   const f=fixture(1),gate=defer();f.pause=[gate];const p=f.ctx.reloadDB({silent:true});await tick();
   f.ctx.LOGIN_USER={id:'other'};f.DB.orders=[];gate.resolve();await p;assert.equal(f.DB.orders.length,0);
 });
 await test('poll after session switch',async()=>{
   const f=fixture(1);f.lag=defer();const p=f.ctx.pullLive();await tick();f.ctx.LOGIN_USER={id:'other'};f.DB.orders=[];
   f.lag.resolve();await p;assert.equal(f.DB.orders.length,0);
 });
 await test('failed full pull cannot report success',async()=>{
   const f=fixture(1);f.failFull=true;f.ctx.age();await f.ctx.autoTick(false);assert.equal(f.ctx.meta().at,null);
 });
 for(const failedTable of ['all','logs'])await test('failed pull '+failedTable,async()=>{
   const f=fixture(1);f.failed=failedTable;await f.ctx.manualRefresh();assert.equal(f.ctx.meta().at,null);
   assert.ok(!f.toasts.some(m=>m.includes('최신 데이터로 갱신')));
 });
 await test('do not render an outdated page when switching',async()=>{
   const f=fixture(1);f.lag=defer();const p=f.ctx.manualRefresh();await tick();f.current('ship');
   f.lag.resolve();await p;assert.ok(!f.renders.includes('work'));
 });
 await test('batched post-write reloads still fetch fresh state',async()=>{
   const f=fixture(1),gate=defer();f.pause=[gate];
   const p=f.ctx.reloadDB({silent:true});await tick();f.DB.orders[0].value=5;
   const followup=Array.from({length:5},()=>f.ctx.reloadDB({silent:true}));await tick();
   gate.resolve();await Promise.all([p,...followup]);
   assert.equal(f.metrics().max,1);assert.equal(f.metrics().full,2);assert.equal(f.DB.orders[0].value,5);
 });
 await test('two consecutive misses before deletion',async()=>{
   const f=fixture(1);f.DB.orders[0].status='생산중';f.incoming.orders=[];await f.ctx.pullLive();
   assert.equal(f.DB.orders.length,1);assert.equal(await f.ctx.pullLive(),1);assert.equal(f.DB.orders.length,0);
 });
 await test('manual refresh after a prior recent success',async()=>{
   const f=fixture(1);await f.ctx.manualRefresh();assert.match(f.toasts.pop(),/최신/);
   f.failed='logs';await f.ctx.manualRefresh();assert.doesNotMatch(f.toasts.pop(),/최신/);
 });
 await test('partial failure retries are limited',async()=>{
   const f=fixture(1);f.failed='logs';await f.ctx.autoTick(false);const count=f.events.length;
   f.advance(3300);await f.ctx.autoTick(false);assert.equal(f.events.length,count);
   f.advance(7400);f.failed=null;await f.ctx.autoTick(false);assert.ok(f.events.length>count);assert.ok(f.ctx.meta().at);
 });
 await test('post-write while opening does not publish old data',async()=>{
   const f=fixture(1),gate=defer();f.pause=[gate];const a=f.ctx.reloadDB({silent:true});await tick();
   f.DB.orders[0].value=99;const b=f.ctx.reloadDB({silent:true});gate.resolve();await Promise.all([a,b]);
   assert.equal(f.DB.orders[0].value,99);assert.equal(f.renders.length,1);
 });
 for(const key of ['fixture','ack'])for(const mode of ['error','throw','race','ok','session','retry','malformed']){
  await test('settings '+key+' '+mode,async()=>{
   const f=fixture(1),c=f.ctx,gate=defer(),waiting=defer(),from=c.sb.from;
   c.chgSrvKey=()=> 'ack';
   c.applySetting=(k,v)=>{c.SETTINGS[k]=v};
   c.SETTINGS[key]={revision:1};
   let fail=mode;
   c.sb.from=t=>t!=='settings'?from(t):{
     select(){return this},eq(_,k){this.key=k;return this},
     async limit(){
       if(this.key!==key)return {data:[]};
       waiting.resolve();await gate.promise;
       if(fail==='throw')throw Error('test');
       if(fail==='error'||fail==='retry')return {error:true};
       if(fail==='malformed')return {data:null};
       return {data:[{key,value:{revision:2}}]};
     }
   };
   const done=c.manualRefresh();await waiting.promise;
   if(mode==='race')c.applySetting(key,{revision:3});
   if(mode==='session')c.LOGIN_USER={id:'other'};
   gate.resolve();await done;
   const pass=['ok','race'].includes(mode);
   assert.equal(!!c.meta().at,pass,'freshness');
   assert.equal(f.toasts.some(s=>s.includes('최신 데이터로 갱신')),pass,'success');
   assert.equal(c.SETTINGS[key].revision,mode==='race'?3:mode==='ok'?2:1,'newest');
   if(mode==='retry'){fail='ok';await c.manualRefresh();assert.equal(c.SETTINGS[key].revision,2);assert.match(f.toasts.at(-1),/최신/);}
  });
 }
 console.log({checked,failed});if(failed)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});

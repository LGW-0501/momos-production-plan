// Offline only. Mock PostgREST filters, stale prompts, conflicts, partial failure and retry.
'use strict';
const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const run=async(file,fixed)=>{
 const html=fs.readFileSync(file,'utf8'),i=html.indexOf(fixed?'let grindDeleteBusy=':'async function grindDelItem('),j=html.indexOf('async function grindSnAuto(',i);
 assert(i>0&&j>i);
 const d='2026-12-30',other='2026-12-29',yes=()=>true,nop=()=>{},target={id:'t',date:d,grind:'A',round:'1차',product_id:'p',qty:12,done_at:null,done_by:null,note:'sn=123:12',at:'stamp',sku_code:'A1'};
 const seed=[target,{...target,id:'a',product_id:'p2'},{...target,id:'b',grind:'B'},{...target,id:'c',round:'2차'},{...target,id:'x',date:other}];
 const ctx=()=>{
   const DB={grind_tallies:structuredClone(seed),materials:[{stock:480}],tallies:[{id:'orig',qty:19}],lots:[{id:'L',qty:480}]};
   const remote=structuredClone(seed),msgs=[],audit=[],calls=[],errors=[], snap=()=>JSON.stringify([DB.materials,DB.tallies,DB.lots]);
   const before=snap(),ids=()=>DB.grind_tallies.map(t=>t.id).join('');
   const sb={from(t){
      assert.equal(t,'grind_tallies');const where={};
      return {delete(){return this},eq(k,v){where[k]=v;return this},is(k,v){assert.equal(v,null);where[k]=null;return this},
      async select(k){
         assert.equal(k,'id');calls.push(where);
         if(c.failAt===calls.length) return c.fail();
         const ix=remote.findIndex(t=>Object.entries(where).every(([key,v])=>(t[key]??null)===v));
         if(ix<0)return {data:[]};
         return {data:[{id:remote.splice(ix,1)[0].id}]};
      }};
   }};
   const c=vm.createContext({DB,sb,LOGIN_USER:{id:'admin'},GRIND_ROUND:'1차',tb:String,sharedLoginReady:yes,dbMode:'supabase',SB_URL:'configured',can:yes,deny:nop,
    renderGrind:nop,errQuiet:e=>errors.push(e),ask:yes,requireUser:yes,grindDay:()=>d,prodById:()=>({name:'가상'}),fmt:String,
    logAudit:(...x)=>audit.push(x),toast:m=>msgs.push(m),grindRounds:()=>['1차','2차'],del:()=>calls.push('unconfirmed')});
   vm.runInContext(html.slice(i,j),c);
   const item=()=>c.grindDelItem('A','p','1차'), clear=()=>c.grindClearDay();
   const check=()=>assert.equal(snap(),before);
   return {c,DB,remote,msgs,audit,calls,errors,ids,item,clear,check};
 };
 const first=ctx();
 first.c.failAt=1;first.c.fail=()=>({error:{message:'blocked'}});
 await first.item();
 assert.equal(first.ids(),fixed?'tabcx':'abcx');
 assert.equal(/삭제했습니다/.test(first.msgs.at(-1)),!fixed);first.check();
 if(!fixed){console.log('BEFORE failed deletion was shown as success');return}
 for(const method of ['item','clear']){
   for(const fail of [()=>({error:{message:'denied'}}),()=>({data:[]}),()=>({data:[{id:'wrong'}]}),()=>{throw Error('offline')},()=>null]){
     const f=ctx();f.c.failAt=1;f.c.fail=fail;await f[method]();assert.equal(f.ids(),'tabcx');assert.equal(f.audit.length,0);
     assert(!f.msgs.some(s=>/삭제했습니다/.test(s)));assert.equal(f.calls.length,1);f.check();
   }
   for(const mutate of [f=>false,f=>{f.DB.grind_tallies[0].done_at='now'},f=>{f.c.GRIND_ROUND='2차'},f=>{f.c.grindDay=()=>other},f=>{f.c.LOGIN_USER={}},f=>{f.c.can=()=>false},f=>{f.DB.grind_tallies[0].note='new'}]){
     const f=ctx();f.c.ask=()=>mutate(f)!==false;await f[method]();assert.equal(f.calls.length,0);assert.equal(f.ids(),'tabcx');f.check();
   }
   for(const k of ['date','round','grind','qty','done_at','done_by','note','at','sku_code','product_id']){
     const f=ctx();f.remote[0][k]='changed';await f[method]();assert.equal(f.ids(),'tabcx');assert.equal(f.remote.length,5);f.check();
   }
 }
 {const f=ctx();f.c.failAt=2;f.c.fail=()=>({error:{}});await f.clear();assert.equal(f.ids(),'abcx');assert.match(f.msgs.at(-1),/1\/3/);
   await f.clear();assert.equal(f.ids(),'cx');assert.deepEqual(f.calls.map(x=>x.id),['t','a','a','b']);f.check()}
 {const f=ctx();await f.c.grindDelItem('A','','*');assert.equal(f.ids(),'bcx');f.check()}
 {const f=ctx();f.c.GRIND_ROUND='';await f.clear();assert.equal(f.ids(),'x');f.check()}
 {const f=ctx();await Promise.all([f.item(),f.item()]);assert.equal(f.ids(),'abcx');assert.equal(f.calls.length,1);f.check()}
 {const f=ctx();f.c.sb=null;await f.item();assert.equal(f.ids(),'tabcx');f.c.dbMode='local';f.c.SB_URL='';await f.item();assert.equal(f.ids(),'abcx');f.check()}
 console.log('PASS selected row, grind, round/day clear, failure, stale data, server-side conditions, partial retry, double click, stock/LOT untouched');
};
(async()=>{if(process.argv[3])await run(process.argv[3],false);await run(process.argv[2]||'index.html',true)})().catch(e=>{console.error(e);process.exitCode=1});

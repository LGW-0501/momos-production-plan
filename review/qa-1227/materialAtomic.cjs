// Exercise only the real receipt / disposal UI handlers. In-memory data and fake RPC only.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(process.argv[2]||'index.html','utf8');
const start=src.indexOf('const MI_NEW ='),end=src.indexOf('function renderMatIn(',start);
assert(start>0&&end>start);
const script=new vm.Script(src.slice(start,end)+'\nthis.state=MI_NEW;');
const copy=x=>JSON.parse(JSON.stringify(x)),round=n=>Math.round(n*1000)/1000;
function make({loss=false,meter=false,mode='ok'}){
 const d='2026-12-31',mid='11111111-1111-4111-8111-111111111111',worker='QA',offline=mode==='offline';
 const M={id:mid,name:'QA',stock:100,unit:meter?'m':'장',kind:meter?'풀패키지':'봉투',code:meter?'CFP0105':'CPF0055'};
 const amount=meter?1.125:3,delta=loss?-amount:amount;
 const old=[{lot:'OLD',qty:60,date:d},{lot:'L1',qty:40,date:d,cur:true}];
 const cache={[mid]:copy(old),other:[{lot:'KEEP',qty:8}]};
 const server={stock:100,lots:copy(old)},moves=[],writes=[],rpc=[],applied=[],notes=[],errors=[];
 let seq=0,ready=true,dlg=null;
 const client={},account={id:'user-one',login_id:'qa'};
 const change=()=>{
  if(mode==='closed')dlg={};
  if(mode==='worker')c.CURRENT_USER='new actor';
  if(mode==='login')c.LOGIN_USER={id:'new account'};
  if(mode==='client')c.sb={};
  if(mode==='disconnect')c.sb=null;
  if(mode==='notReady')ready=false;
  if(mode==='stock')M.stock--;
  if(mode==='lot')cache[mid][0].hold=true;
 };
 const c={
  sb:offline?null:client,dbMode:offline?'local':'supabase',LOGIN_USER:offline?null:account,
  sharedSettingsLoaded:true,sharedLoginReady:()=>ready,CURRENT_USER:mode==='picked'?'initial':worker,
  matById:id=>id===mid?M:null,canMatIn:()=>true,today:()=>d,nowISO:()=>d+'T00:00:00Z',
  stockTitle:m=>m.name,stockUnit:m=>m.unit,stockPackSize:()=>1,matHasLot:()=>true,miIsMeter:()=>meter,
  miFmt:(m,n)=>String(n),miReadQty:(m,n)=>Number(n),stockQty:(b,n)=>Number(n),fmt:String,xh:String,
  uid:()=>'22222222-2222-4222-8222-'+String(++seq).padStart(12,'0'),$:id=>id==='miLotDlg'?dlg:null,miLotView(){},
  settingSig:JSON.stringify,MAT_LOT_KEY:'mat_lots',matLots:()=>cache,SETTINGS:{mat_lots:cache},
  lotLedger:()=>cache[mid].map((r,i)=>({...r,i,used:r.u0||0,mine:0,left:r.qty-(r.u0||0),st:r.cur?'사용 중':'대기'})),
  requireUser:async()=>{
   c.CURRENT_USER=worker;
   if(mode==='switchBeforeUser')c.LOGIN_USER={id:'switched'};
   return true;
  },ask:async(t,o)=>{notes.push(t);if(!o?.only)change();return true},
  mesRowsDialog:async opt=>{const rows=[[String(amount),'파손']];assert.equal(opt.validate(rows),'');change();return rows;},
  renderMatIn(){},renderWork(){},renderLots(){},logAudit(){},toast:t=>notes.push(t),errQuiet:e=>errors.push(e),
  pullMatAfter:async()=>{M.stock=server.stock;return true;},
  mesMoveMaterial:async a=>{
   moves.push(copy(a));const before=server.stock;server.stock=round(before+a.qty);M.stock=server.stock;
   return {ok:true,before,after:server.stock};
  },
  saveSetting:async(k,v)=>{
   writes.push(k);
   if(mode==='reject')return {ok:false,code:'stale'};
   server.lots=copy(v[mid]);cache[mid]=copy(v[mid]);return {ok:true};
  },
  applySetting:(k,v)=>{applied.push([k,copy(v)]);Object.assign(cache,copy(v));},
  rpc:async(name,p,fallback,opt)=>{
   rpc.push([name,copy(p),fallback,copy(opt||{})]);
   if(mode==='reject'||(mode==='denySecond'&&rpc.length===2))return {ok:false,code:'stale',message:'changed'};
   if(mode==='missing')return {ok:false,code:'server',message:'PGRST202'};
   const q=p.p_value,before=server.stock;
   if(!q||q.op!=='move_v1'||before!==p.p_expected_stock||JSON.stringify(server.lots)!==JSON.stringify(p.p_expected))
    return {ok:false,code:'stale'};
   server.stock=round(before+q.qty);server.lots=copy(q.rows);
   cache.other=[{lot:'NEW_IN_OTHER_TAB',qty:9}];
   if(mode==='lost')throw Error('reply lost after commit');
   if(mode==='empty')return null;
   if(mode==='switched')c.LOGIN_USER={id:'other'};
   if(mode==='outdated')cache[mid][0].hold=true;
   if(mode==='afterWorker')c.CURRENT_USER='other';
   if(mode==='afterSettings')c.sharedSettingsLoaded=false;
   return {ok:true,before,after:mode==='wrongStock'?before:server.stock,lot_rows:mode==='wrongRows'?copy(old):copy(server.lots)};
  }
 };
 script.runInNewContext(c);
 c.state.mid=mid;
 c.state.rows=(['multi','switched','denySecond','afterWorker'].includes(mode)?['N1','N2']:mode==='noLot'?['']:['N1']).map(lot=>({lot,date:d,qty:String(amount),bund:''}));
 return {state:c.state,doIt:()=>loss?c.miLotAct(mid,1,'loss'):c.miNewSave(),mid,amount,delta,offline,old,cache,server,moves,writes,rpc,applied,notes,errors};
}
async function check(loss,meter,mode){
 const f=make({loss,meter,mode});
 const {mid,amount,delta,old,cache,server,moves,writes,rpc,applied,errors}=f;
 await Promise.all([f.doIt(),f.doIt()]);
 if(mode!=='lost'&&errors.length)throw errors[0];
 if(['worker','login','client','disconnect','notReady','stock','lot','switchBeforeUser','closed'].includes(mode)){
   assert.equal(rpc.length+moves.length+writes.length,0,'context changed before save');
   assert.equal(server.stock,100);assert.deepEqual(server.lots,old);return;
 }
 if(mode==='offline'||mode==='noLot'){
   assert.equal(rpc.length,0);assert.equal(moves.length,1);assert.equal(moves[0].qty,delta);
   assert.equal(writes.length,mode==='offline'?1:0);assert.equal(server.stock,100+delta);return;
 }
 if(['lost','wrongRows','wrongStock','empty','missing'].includes(mode)){
   if(!loss)f.state.rows=[{date:'2026-12-31',lot:'N1',qty:String(amount),bund:''}];
   await f.doIt();
   assert.equal(rpc.length,1,'ambiguous response must block a blind retry');
 }
 if(!loss && ['switched','afterWorker','denySecond'].includes(mode)){
   assert.equal(f.state.rows.length,1);assert.equal(f.state.rows[0].lot,'N2');
 }
 if(mode==='denySecond'){
   assert.equal(rpc.length,2);assert.equal(applied.length,1);assert.equal(server.stock,100+delta);
   assert.deepEqual(cache[mid],server.lots);assert.equal(server.lots.at(-1).lot,'N1');
   return;
 }
 const rejected=mode==='reject'||mode==='missing';
 if(rejected){
   assert.equal(server.stock,100,'LOT write failed but quantity changed');
   assert.deepEqual(server.lots,old);
 }
 assert.equal(moves.length+writes.length,0,'connected LOT writes must not split stock and LOT');
 const n=mode==='multi'?2:1;
 assert.equal(rpc.length,n,'one transaction per received or discarded row');
 let previous=old;
 for(const [i,[name,p,fallback,opt]] of rpc.entries()){
   assert.equal(fallback,null);assert.equal(opt.noRetry,true);assert.equal(opt.quiet,true);
   assert.equal(name,'set_lot_setting_checked');assert.equal(p.p_material_id,mid);assert.equal(p.p_key,'mat_lots');
   assert.equal(p.p_user_name,'QA');assert.equal(p.p_expected_stock,100+i*delta);assert.deepEqual(p.p_expected,previous);
   const q=p.p_value;assert.equal(q.op,'move_v1');assert.equal(q.qty,delta);assert.equal(q.kind,loss?'폐기':'입고');
   assert.ok(Number.isInteger(q.idx));assert.ok(typeof q.note==='string'&&q.note.length);
   assert.ok(typeof q.token==='string'&&q.token.length>0);assert.ok(Array.isArray(q.rows));
   if(loss){
     assert.equal(q.idx,1);assert.equal(q.rows.length,old.length);assert.equal(q.rows[1].lot,'L1');
     assert.equal(q.rows[1].loss,amount);assert.equal(q.rows[1].u0,amount);assert.equal(q.rows[0].qty,60);
   }else{
     assert.equal(q.rows.length,previous.length+1);assert.deepEqual(q.rows.slice(0,-1),previous);
     assert.equal(q.rows.at(-1).qty,amount);assert.equal(q.rows.at(-1).lot,'N'+(i+1));
   }
   previous=q.rows;
 }
 assert.equal(new Set(rpc.map(([,p])=>p.p_value.token)).size,n);
 if(!rejected){assert.equal(server.stock,100+n*delta);assert.deepEqual(server.lots,previous);}
 if(mode==='ok'||mode==='multi'||mode==='picked'){
   assert.equal(applied.length,n);assert.equal(applied.at(-1)[0],'mat_lots');assert.deepEqual(cache[mid],server.lots);
   assert.deepEqual(cache.other,[{lot:'NEW_IN_OTHER_TAB',qty:9}]);
 }else{
   assert.equal(applied.length,0,'unverified reply must not replace local LOTs');
   if(mode==='outdated')assert.equal(cache[mid][0].hold,true);
   else assert.deepEqual(cache[mid],old);
 }
}
(async()=>{
 let checked=0;const failures=[];
 for(const loss of [false,true])for(const meter of [false,true]){
   for(const mode of ['reject','ok','worker','login','client','disconnect','notReady','stock','lot','lost','empty','missing',
     'wrongStock','wrongRows','switched','offline','closed','switchBeforeUser','picked','outdated','afterWorker','afterSettings',
     ...(!loss?['noLot','multi','denySecond']:[])]){
     checked++;
     try{await check(loss,meter,mode);}catch(e){failures.push([loss?'loss':'add',meter?'m':'EA',mode,e.message.slice(0,115)]);}
   }
 }
 console.log({checked,failed:failures.length});for(const x of failures.slice(0,18))console.error(...x);
 if(failures.length)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1;});

'use strict';
// Only synthetic receipts are used. No database or browser access.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(begin,end){
  const a=html.indexOf(begin),b=html.indexOf(end,a+begin.length);
  assert(a>=0&&b>a,begin);return html.slice(a,b);
}
const script=new vm.Script([
  part('function miInRows(', 'function miLotView('),
  part('function miMoveMatches(', 'async function miNewSave(')
].join('\n'));
const day='2026-12-28', later='2026-12-29', clean=v=>JSON.parse(JSON.stringify(v)),nop=()=>{};
function fixture(options={}){
 const m={id:'M',name:'시험 자재',stock:20,kind:'봉투',code:'QA'},x={id:'in',material_id:'M',kind:'입고',qty:10,date:day,note:'발주 입고 10장 · LOT B 1'};
 const history=[x],lots={M:[{lot:'B 1',qty:8,date:day,link_id:'linked',note:'기존 재고 연결'},{lot:'B 1',qty:10,date:day,by:'A'}]},moves=[],saves=[],notes=[],warnings=[],audit=[],ids={},guard={ok:true};
 const state={m,x,history,lots,moves,saves,notes,warnings,audit,ids,guard};
 const rpcCalls=[],applied=[],server={stock:m.stock},account={id:"synthetic"};
 Object.assign(state,{rpcCalls,applied,server});
 const c={LOGIN_USER:account,sharedLoginReady:()=>!guard.unready,sharedSettingsLoaded:true,
   dbMode:options.online?'supabase':'local',MAT_LOT_KEY:'mat_lots',uid:()=> 'synthetic-token',
   applySetting:(k,v)=>{applied.push(clean(v));Object.assign(lots,clean(v));},
   rpc:async(name,p,local,optionsRpc)=>{
     rpcCalls.push({name,p:clean(p),local,optionsRpc:clean(optionsRpc)});
     if(options.reject)return {ok:false,code:options.reject};
     const q=p.p_value,before=m.stock;
     server.stock=Math.round((before+q.qty-q.prior_qty)*1000)/1000;
     server.next=clean(q.rows);
     const redate=q.day!==q.prior_day;
     server.lines=[{...x,id:'closed',ref:'infix:'+x.id,qty:(redate?0:q.qty)-q.prior_qty}];
     if(redate)server.lines.push({...x,id:'replacement',ref:'inredate:'+x.id,date:q.day,qty:q.qty});
     if(options.during)options.during(state);
     if(options.lost)throw Error('synthetic reply lost');
     if(options.empty)return null;
     return {ok:true,before,after:server.stock,lot_rows:clean(server.next),...options.response};
   },
   DB:{material_moves:history},CURRENT_USER:'worker',sb:options.online?{}:null,
   $:id=>ids[id],matById:id=>id===m.id?m:null,today:()=>later,matLots:()=>lots,matHasLot:o=>o.kind!=='라벨',
   settingSig:JSON.stringify,stockUnit:()=>options.meter?'m':'장',miIsMeter:()=>!!options.meter,miFmt:(m,n)=>String(n),miReadQty:(m,n)=>options.meter?Number(n):Math.round(Number(n)),
   miQtyError:()=> '수량 확인',canMatIn:()=>guard.ok,requireUser:async()=>options.auth!==false,stockTitle:()=>m.name,
   lotLedger:()=>lots.M.map((l,i)=>({used:i?guard.used||0:0,plan:i?guard.plan||0:0})),
   ask:async(msg,args)=>{if(args.only){warnings.push(msg);return true;}if(options.confirm)await options.confirm(state);return options.approve!==false;},
   pullMatAfter:async()=>{
     if(rpcCalls.length){
       if(options.delayHistory)return true;
       m.stock=server.stock;history.push(...server.lines);
       if(options.refresh)options.refresh(state);
       return !options.failRefresh;
     }
     if(options.pull)options.pull(state);return options.pulled!==false;
   },
   mesMoveMaterial:async a=>{
     moves.push(a);
     if(options.failAt===moves.length)return {ok:false,message:'가상 실패'};
     if(options.throwAt===moves.length)throw new Error('가상 응답 유실');
     const before=m.stock,after=before+a.qty;
     m.stock=after;history.push({...a,id:'h'+moves.length});
     if(options.after)options.after(state);
     return {ok:true,before,after,...options.response};
   },
   miWriteLotRows:async(mid,expected,next,stock)=>{
     assert.equal(mid,m.id);assert.equal(stock,m.stock);assert.deepEqual(clean(expected),lots.M);
     saves.push(clean(next));if(options.rejectLot)return false;
     lots.M=clean(next);return true;
   },
   toast:t=>notes.push(t),errQuiet:nop,logAudit:t=>audit.push(t),renderMatIn:nop,renderWork:nop,xh:String,setTimeout:nop,
   document:{body:{appendChild:o=>{ids[o.id]=o;}},createElement:()=>({style:{},querySelector:k=>ids[k.slice(1)]={},remove(){delete ids[this.id];}})}
 };
 state.c=c;
 script.runInNewContext(c,{timeout:2000});
 state.open=()=>{
   c.miInEdit('in');ids.miInWhy={value:'가상 정정'};ids.miInQ={value:'9'};ids.miInD={value:options.redate?later:day};
 };
 state.save=()=>c.miInSave('in',!!options.cancel);
 if(options.init)options.init(state);
 state.open();
 return state;
}
async function run(){
 let count=0;
 for(const [name,opts] of Object.entries({
   '취소 확인 거부':{approve:false},'사용자 미확인':{auth:false},'순간 권한 변경':{confirm:s=>s.guard.ok=false},
   '사용자 변경':{confirm:s=>s.c.CURRENT_USER='other'},'수량 변동':{confirm:s=>s.m.stock++},
   'LOT 변동':{confirm:s=>s.lots.M[1].hold=true},'입고 날짜 변동':{confirm:s=>s.x.date=later},
   '확인 중 입력 변동':{confirm:s=>s.ids.miInQ.value='10'},'확인 중 닫기':{confirm:s=>s.ids.miInDlg.remove()},
   '서버 새 이력':{online:true,pull:s=>s.history.push({...s.x,id:'fix',qty:-1,ref:'infix:in'})},
   '최신 이력 실패':{online:true,pulled:false},'사용 예정량 초과':{init:s=>s.guard.plan=10},
   '사용량 초과':{cancel:true,init:s=>s.guard.used=1},'연결 LOT 제외':{init:s=>s.lots.M[1].link_id='manual'},
   '동일 LOT 중복':{init:s=>s.lots.M.push({...s.lots.M[1]})},'수량 불일치':{init:s=>s.lots.M[1].qty=11},
   '다른 입고일':{init:s=>s.lots.M[1].date=later},'정리되지 않은 날짜 정정':{init:s=>s.history.push({...s.x,id:'new',ref:'inredate:in'})}
 })){
   const a=fixture(opts);await a.save();assert.equal(a.moves.length,0,name);assert.equal(a.saves.length,0,name);assert.equal(a.rpcCalls.length,0,name);count++;
 }
 for(const act of [a=>a.m.stock++,a=>a.lots.M.pop(),a=>a.x.qty++,a=>a.ids.miInD.value='2026-02-30',a=>a.ids.miInD.value='',a=>a.ids.miInQ.value='7.7',a=>a.ids.miInQ.value='1e2',a=>a.ids.miInQ.value='9007199254740992']){
   const a=fixture();act(a);await a.save();assert.equal(a.moves.length,0);assert.equal(a.saves.length,0);count++;
 }
 for(const opts of [{failAt:1},{throwAt:1},{response:{replayed:true}},{response:{before:0}},{response:{after:99}},
   {redate:true,failAt:2},{redate:true,throwAt:2},{redate:true,after:s=>s.x.qty++},
   {redate:true,after:s=>s.lots.M[1].hold=true},{rejectLot:true}]){
   const a=fixture(opts);await a.save();
   assert.equal(a.warnings.length,1);assert.match(a.warnings[0],/중복/);
   assert.equal(a.audit.length,0);assert.equal(a.saves.length,opts.rejectLot?1:0);
   assert.equal(a.lots.M[1].qty,10);assert(!a.ids.miInDlg);
   const n=a.moves.length;
   if(opts.redate){a.open();await a.save();assert.equal(a.moves.length,n);}
   count++;
 }
 for(const opts of [{},{cancel:true},{redate:true}]){
   const a=fixture(opts),linked=clean(a.lots.M[0]);await Promise.all([a.save(),a.save()]);
   assert.equal(a.moves.length,opts.redate?2:1);
   assert.equal(a.moves[0].idem,'infix-in-v0');assert.equal(a.m.stock,opts.cancel?10:19);
   assert.equal(a.saves.length,1);assert.equal(a.warnings.length,0);assert.equal(a.audit.length,1);
   assert.deepEqual(a.lots.M[0],linked);assert.equal(a.lots.M.length,opts.cancel?1:2);
   if(!opts.cancel)assert.deepEqual(a.lots.M[1],{lot:'B 1',qty:9,date:opts.redate?later:day,by:'A'});
   count++;
 }
 const label=fixture({init:s=>{s.m.kind='라벨';s.x.note='발주 입고 10장';}});
 await label.save();assert.equal(label.moves.length,1);assert.equal(label.saves.length,0);assert.equal(label.m.stock,19);count++;
 // The worker picker itself can select a different operator. After that explicit pick the operator is locked.
 for(const flip of ['pick','account','late']){
   const a=fixture({online:true,confirm:s=>{if(flip==='late')s.c.CURRENT_USER='later';}});
   a.c.requireUser=async()=>{a.c.CURRENT_USER='picked'; if(flip==='account')a.c.LOGIN_USER={id:'other'};return true;};
   await a.save();assert.equal(a.rpcCalls.length,flip==='pick'?1:0,'worker picker '+flip);
   if(flip==='pick')assert.equal(a.rpcCalls[0].p.p_user_name,'picked');
   count++;
 }
 // Online edits, date corrections and cancellations share one server call. No split fallback.
 for(const attrs of [{},{redate:true},{redate:true,sameQty:true},{cancel:true},{cancel:true,redate:true}]) {
   for(const mode of ['lot','meter','label','no-lot','prior']) {
     const noLot=mode==='label'||mode==='no-lot',prior=mode==='prior',meter=mode==='meter';
     const a=fixture({...attrs,online:true,meter,init:s=>{
       if(noLot)s.x.note='발주 입고 10장';
       if(mode==='label')s.m.kind='라벨';
       if(prior){s.x.qty=11;s.history.push({...s.x,id:'decrement',qty:-1,ref:'infix:in'});}
       s.lots.M[0].qty=10; // Same identifier, date and quantity. This linked LOT must remain unchanged.
     },during:s=>{s.lots.other=[{lot:'other',qty:2}];}});
     const before=clean(a.lots.M),after=clean(before),n=attrs.cancel?0:attrs.sameQty?10:meter?9.875:9;
     const d=attrs.redate&&!attrs.cancel?later:day;
     a.ids.miInQ.value=String(n);
     if(!noLot){if(attrs.cancel)after.pop();else Object.assign(after[1],{date:d,qty:n});}
     await Promise.all([a.save(),a.save()]);
     assert.equal(a.rpcCalls.length,1);assert.equal(a.moves.length+a.saves.length,0);
     const {name,p,local,optionsRpc}=a.rpcCalls[0];
     assert.equal(name,'set_lot_setting_checked');assert.equal(local,null);assert.equal(optionsRpc.noRetry,true);
     assert.deepEqual(p,{p_key:'mat_lots',p_material_id:'M',p_expected:before,p_expected_stock:20,p_user_name:'worker',
       p_value:{op:'edit_v1',id:'in',qty:n,day:d,why:'가상 정정',idx:noLot?-1:1,token:'synthetic-token',rows:after,
         fix_count:prior?1:0,prior_qty:10,prior_day:day,lot:noLot?'':'B 1'}});
     assert.equal(a.m.stock,10+n);assert.deepEqual(a.lots.M,after);assert.deepEqual(a.lots.other,[{lot:'other',qty:2}]);
     assert.equal(a.applied.length,1);assert.equal(a.audit.length,1);assert.equal(a.warnings.length,0);count++;
   }
 }
 for(const action of [
   a=>a.c.CURRENT_USER='different',a=>a.c.LOGIN_USER={id:'other'},a=>a.c.sb={},a=>a.c.sb=null,
   a=>a.guard.unready=true,a=>a.c.sharedSettingsLoaded=false,a=>a.guard.ok=false,a=>a.lots.M[1].qty++,
   a=>a.history.push({...a.x,id:'concurrent',qty:-1,ref:'infix:in'}),a=>a.m.stock++,a=>a.ids.miInDlg.remove()
 ]){
   for(const timing of ['before','confirm','pull']){
    const a=fixture({online:true,[timing]:action});
    if(timing==='before')action(a);
    await a.save();assert.equal(a.rpcCalls.length+a.moves.length+a.saves.length,0);assert.equal(a.audit.length,0);count++;
   }
 }
 for(const options of [
   {lost:true},{empty:true},{reject:'server'},{reject:'network'},{response:{replayed:true}},
   {response:{before:3}},{response:{after:0}},{response:{lot_rows:[]}},
   {during:a=>a.c.CURRENT_USER='changed'},{during:a=>a.c.LOGIN_USER={id:'changed'}},
   {during:a=>a.c.sb=null},{during:a=>a.lots.M[1].hold=true},
   {failRefresh:true},{delayHistory:true},{refresh:a=>a.c.LOGIN_USER=null},{refresh:a=>a.m.stock++}
 ]){
  const a=fixture({online:true,redate:true,...options});
  await a.save();assert.equal(a.rpcCalls.length,1);assert.equal(a.moves.length+a.saves.length,0);
  assert.equal(a.audit.length,0);assert.equal(a.warnings.length,1);assert.match(a.warnings[0],/중복/);
  if(!options.refresh&&!options.delayHistory&&!options.failRefresh)assert.equal(a.applied.length,0);
  a.c.sb={};a.c.LOGIN_USER={id:'synthetic'};a.c.CURRENT_USER='worker';
  a.open();await a.save();assert.equal(a.rpcCalls.length,1,'unsafe retry after uncertain write');count++;
 }
 for(const reject of ['invalid','stale_lot','stale_receipt','stale_stock','denied','stock_short']){
   const a=fixture({online:true,reject});
   await a.save();assert.equal(a.rpcCalls.length,1);assert(a.ids.miInDlg);assert.equal(a.audit.length+a.moves.length+a.saves.length+a.applied.length,0);count++;
 }
 for(const init of [s=>s.lots.M[1].link_id='existing',s=>s.lots.M[1].note='기존 재고 연결',s=>s.lots.M[1].end=true,s=>s.guard.plan=1]){
   const a=fixture({online:true,cancel:true,init});await a.save();assert.equal(a.rpcCalls.length+a.moves.length+a.saves.length,0);count++;
 }
 console.log('PASS '+count+' simulated material edits, stale dialogs, partial failures, idempotency and linked LOT protection');
}
run().catch(e=>{console.error(e);process.exitCode=1;});

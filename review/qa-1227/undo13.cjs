'use strict';
// node undo13.cjs index.html. In-memory rows and simulated phone/desktop controls.
const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const src=fs.readFileSync(process.argv[2]||'index.html','utf8');
function take(a,b){const i=src.indexOf(a),j=src.indexOf(b,i+1);assert(i>=0&&j>i);return src.slice(i,j);}
const ui=new vm.Script(take('const yardUndoMsg =','/* ★ 필요분 / 여유분')+take('const YARD_KIND =','async function yardLotAct('));
const day='2025-01-04',noop=()=>{};
const copy=x=>JSON.parse(JSON.stringify(x));
async function attempt(phone,kind,mode,how='popup'){
 const local=mode.startsWith('local');
 const lots=['A','B'].map((pid,i)=>({id:'L'+pid,product_id:pid,product_name:'품목'+pid,left_qty:i?13:10,qty:20,mfg_date:day}));
 const outs=[['A',4],['B',7],['A',6]].map(([pid,q],i)=>({id:'x'+i,batch_id:'b',kind,lot_id:'L'+pid,product_id:pid,product_name:'품목'+pid,out_date:day,qty:q,serial:pid+i,at:day}));
 if(mode==='mixed')outs[1].kind='count';
 if(mode==='alreadyPartial')outs[1].cancelled_at=day;
 if(mode==='badQty')outs[1].qty=-2;
 if(mode==='missingId')outs[1].id=null;
 if(mode==='duplicate')outs[1].id=outs[0].id;
 if(mode==='lotMissing'||mode==='localMissing')lots.pop();
 if(mode==='localOverflow')lots[0].left_qty=11;
 const messages=[],notes=[],calls=[],queries=[],btn={dataset:{b:'b'}};
 const ov={style:{},innerHTML:'',remove:noop,querySelector:()=>({value:''}),
  querySelectorAll:q=>q==='.ylUndo'&&ov.innerHTML.includes('btn ylUndo')?[btn]:[]};
 const ctx={window:{innerWidth:phone?370:1100},document:{getElementById:()=>null,createElement:()=>ov,body:{appendChild:noop}},
  YARD_OK:true,YARD_OUTS:copy(outs),YARD_LOTS:copy(lots),CURRENT_USER:'QA',prodById:id=>({id,name:'품목'+id}),
  yardLotsOf:pid=>ctx.YARD_LOTS.filter(l=>l.product_id===pid),fmt:String,xh:String,dtFull:String,yardMadeDay:()=>day,
  yardShelfTag:()=>'',today:()=>day,nowISO:()=>day,requireUser:async()=>mode!=='notSigned',errQuiet:noop,
  renderYard:noop,renderCount:noop,tb:t=>t,toast:s=>notes.push(s),
  ask:async(s,o)=>{messages.push([s,o]);if(!o.only){
    if(mode==='localNew'||mode==='changed')ctx.YARD_OUTS[1].qty=2;
    if(mode==='otherDevice')outs[0].cancelled_at=day;
    if(mode==='newLine')outs.push({...outs[1],id:'more'});
    if(mode==='newTarget')outs[0].lot_id='other';
    if(mode==='newKind')outs[1].kind='count';
    if(mode==='newName')outs[1].product_name='품목D';
    if(mode==='down')ctx.YARD_OK=false;
    return mode!=='decline';}return true;},
  sb:local?null:{from:t=>({select:(cols,opt)=>({eq:async(k,v)=>{
    queries.push([t,opt?.count,k,v]);
    if(mode==='readError'||(mode==='readError2'&&queries.length===2))throw Error('lost');
    return {data:copy(outs).reverse(),count:mode==='partial'?outs.length+1:mode==='noCount'?null:outs.length,
      error:mode==='readDeclined'?{}:null};
  }})})},
  rpc:async(n,p,fn,opt)=>{
   calls.push([n,p,opt]);
   if(local)return fn();
   if(mode==='refused')return {ok:false,message:'거절'};
   if(mode==='noCommit')return {ok:true,rows:outs.length};
   for(const x of outs){x.cancelled_at=day;const l=lots.find(t=>t.id===x.lot_id);if(l)l.left_qty+=x.qty;}
   if(mode==='throw')throw Error('disconnected');
   if(mode==='lost')return {ok:false,code:'network'};
   if(mode==='empty')return null;
   if(mode==='wrongCount')return {ok:true,rows:1};
   if(mode==='noRows')return {ok:true};
   if(mode==='already')return {ok:true,already:true};
   return {ok:true,rows:outs.length};
  },
  loadYard:async()=>{
   if(local)return;
   if(mode==='refreshError')throw Error('refresh');
   if(mode==='refreshFailed')ctx.YARD_OK='missing';
   ctx.YARD_LOTS=copy(lots);ctx.YARD_OUTS=copy(outs);
   if(mode==='partialRefresh')ctx.YARD_OUTS.pop();
  }
 };
 ui.runInNewContext(ctx);
 await ctx.yardProdDlg('A');
 const html=ov.innerHTML,hadAction=!!btn.onclick;
 const action=how==='popup'?async()=>{if(btn.onclick)await btn.onclick();}:()=>ctx.yardUndo('b');
 if(mode==='racing')await Promise.all([action(),ctx.yardUndo('b'),action()]);
 else await action();
 return {ctx,calls,notes,messages,hadAction,html,queries,lots,outs};
}
let n=0,bad=0;
async function test(phone,kind,mode,how,check){
 try{const x=await attempt(phone,kind,mode,how);check(x);n++;}
 catch(e){if(bad++<4)console.error('FAIL',phone,kind,mode,how,e.message.slice(0,145));}
}
(async()=>{
for(const phone of [false,true])for(const how of ['popup','direct']){
 await test(phone,'count','blocked',how,x=>{assert.equal(x.calls.length,0);assert(!x.hadAction);assert(x.html.includes('실사에서 확인'));});
 for(const kind of ['dispatch','use']){
  for(const mode of ['success','racing','localSuccess','already']){
   await test(phone,kind,mode,how,x=>{
    assert.equal(x.calls.length,1);assert(x.hadAction);assert.equal(x.calls[0][0],'cfe_dispatch_undo_safe');
    assert.equal(x.calls[0][1].p_batch,'b');assert.equal(x.calls[0][2]?.noRetry,true);assert.equal(x.calls[0][2]?.quiet,true);
    if(x.ctx.sb){assert.equal(x.queries.length,2);for(const q of x.queries)assert.deepEqual(q,['cfe_outs','exact','batch_id','b']);}
    assert.equal(x.messages.length,1);const question=x.messages[0][0];
    for(const t of ['품목A 10개','품목B 7개','2품목','3줄','17개','전체',kind==='dispatch'?'출고 확정':'사용 완료'])assert(question.includes(t),t);
    assert.deepEqual(x.ctx.YARD_LOTS.map(l=>l.left_qty),[20,20]);
    assert(x.ctx.YARD_OUTS.every(o=>o.cancelled_at));
    assert(x.notes.some(t=>t.includes(mode==='already'?'이미':'17개')));
   });
  }
  for(const mode of ['mixed','alreadyPartial','badQty','missingId','duplicate','localNew','changed','otherDevice','newLine','newTarget','newKind','newName','down','decline','notSigned','readError','readError2','readDeclined','partial','noCount']){
   await test(phone,kind,mode,how,x=>{assert.equal(x.calls.length,0);assert(!x.notes.some(t=>t.includes('복원했습니다')));});
  }
  for(const mode of ['refused','noCommit','throw','lost','empty','wrongCount','noRows','refreshFailed','refreshError','partialRefresh','localMissing','localOverflow']){
   await test(phone,kind,mode,how,x=>{
    assert.equal(x.calls.length,1);assert(!x.notes.some(t=>t.includes('복원했습니다')));
    assert(x.messages.some(([s,o])=>o.only&&/확인|거절/.test(s)));
    if(mode.startsWith('local'))assert(x.ctx.YARD_OUTS.every(x=>!x.cancelled_at));
   });
  }
 }
}
console.log('undo13',{passed:n,failed:bad});if(bad)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1;});

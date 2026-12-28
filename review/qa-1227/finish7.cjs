'use strict';
// node finish7.cjs index.html — execute real confirmation and bulk branches on synthetic orders.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function cut(a,b,s=html){const i=s.indexOf(a),j=s.indexOf(b,i+1);assert(i>=0&&j>i,a);return s.slice(i,j);}
const bulk=cut('async function ecDoneApply(','async function finishWork(');
const branch=cut('  const key = ','  btnBusy();',html.slice(html.indexOf('async function finishWork(')));
const f=html.slice(html.indexOf('async function finishWork('));
const follow=f.includes('  /* ★ 2026-11-16 봉투 로스')?cut('  /* ★ 2026-11-16 봉투 로스','  /* ★ 봉투 LOT별 사용수량 — 행',f):'';
const has=html.includes('async function finishAndScrap(');
const helper=has?cut('async function finishAndScrap(','async function mesFinishWork('):'';
const report=cut('  if (quietFin) return true;', '\n}',f);
const code=new vm.Script(helper+'\n'+bulk+'\nasync function submit(o,p,F,ng,good,ngType,actualKg){\n'+branch+'\n if(r?.ok){'+follow+' const quietFin=false,LZ={flag:"ok",loss_pct:0};'+report+'} return r;}');
async function run({bulkMode=false,direct=false,kind='ok',ica=false,offline=false,extra=0,ng=2}={}){
 const o={id:'O',product_id:'P',serial:'SN',status:direct?'대기':'생산중',qty_ng:ng,order_no:'WO'},p={id:'P',name:'테스트',ica};
 const reads=[],calls=[],fallback=[],notes=[],no=()=>{},res={ok:true,qty_done:10,qty_ng:ng,bag:ng+extra,bag_after:18,log_id:'L',serial:'SN'};
 const c={sb:offline?null:{rpc:async(name,args)=>{
  calls.push([name,args]);
  if(kind==='denied')return {data:{ok:false,code:'denied'}};
  if(kind==='unsupported')return {error:{code:'PGRST202',message:'schema cache'}};
  if(kind==='lost')throw Error('lost');
  if(kind==='network')return {error:{message:'network'}};
  if(kind==='empty')return {data:null};
  if(kind==='string')return {data:{ok:'true'}};
  if(kind==='duplicate')return {data:{...res,replayed:true}};
  if(kind==='negative')return {data:{...res,bag_after:-2}};
  if(kind==='missingLog')return {data:{...res,log_id:null}};
  if(kind==='wrongQty')return {data:{...res,qty_done:11}};
  if(kind==='wrongNg')return {data:{...res,qty_ng:3}};
  if(kind==='wrongBag')return {data:{...res,bag:9}};
  if(kind==='incomplete')return {data:{ok:true}};
  if(kind==='refresh')return {data:res};
  if(kind==='recorded')return {data:{...res,bag:extra}};
  return {data:res};
 }},DB:{material_moves:[],orders:[o]},CURRENT_USER:'QA',uid:()=> 'key',workerByName:()=>({id:'W'}),currentWorkerId:()=> 'W',
 MES_ERR:(code,message)=>({ok:false,code,message}),prodById:()=>p,ordById:()=>o,ordIca:()=>ica,
 bagOfOrder:()=>ica||kind==='missing'?null:{id:'B',name:'봉투',active:kind!=='inactive'},matActive:m=>m?.active!==false,
 ngLabel:t=>t?'실링':'',bagLossNgDone:()=>kind==='recorded'?ng:0,errQuiet:no,pullWhere:(...a)=>reads.push(a.join('/')),pullOrder:no,pullMatAfter:no,
 pullAfterFinish:async(...a)=>{reads.push(a.join('/'));if(kind==='refresh')throw Error('reload')},
 mesFinishWork:async()=>{fallback.push('finish');return res},mesFinishDirect:async()=>{fallback.push('direct');return res},
 bagLossOnFinish:async()=>{fallback.push('bag');return ng+extra},ask:async s=>{notes.push(s);return true},toast:s=>notes.push(s),fmt:String,
 autoSnap:no,setBusy:()=>no,orderBatchKey:()=>null,orderLotCheck:no,batchParts:()=>[],teamCheckProducts:no,bagShortDirect:()=>[],
 bagShortRun:()=>[],ordLotPreReg:()=>({ok:true}),autoLoss:()=>({batchKg:2.5}),productionKg:()=>2.5,productionInput:()=>2.5,
 ordLotOnFinish:async()=>{},recordLoss:async()=>{},reloadDB:no,renderAll:no,logAudit:no};
 code.runInNewContext(c);
 const result=bulkMode?await c.ecDoneApply([{o,pid:'P',qty:10,why:'검증',previewBatch:null}])
  :await c.submit(o,p,{who:'QA',bagLoss:extra},ng,10,ng?'seal':null,2.5);
 return {reads,calls,fallback,notes,result};
}
let ok=0,bad=0;
async function check(title,opt,f){try{await f(await run(opt));ok++;}catch(e){bad++;console.error('FAIL',title,e.message.slice(0,120));}}
(async()=>{
 for(const mode of ['popup','bulk','direct']){
  const bulkMode=mode!=='popup',direct=mode==='direct',opt={bulkMode,direct};
  for(const kind of ['ok','denied','lost','network','unsupported','empty','string','incomplete','refresh','missing','inactive']){
   await check(mode+' '+kind,{...opt,kind},a=>{
    const missing=['missing','inactive'].includes(kind),success=['ok','refresh'].includes(kind);
    assert.deepEqual(a.fallback,[]);assert.equal(a.calls.length,missing?0:1);
    if(!missing){
      const [name,b]=a.calls[0];assert.equal(name,'finish_work_with_scrap');
      assert.equal(b.p_order_id,'O');assert.equal(b.p_worker_id,'W');assert.equal(b.p_material_id,'B');assert.equal(b.p_direct,direct);
      assert.equal(b.p_good,10);assert.equal(b.p_ng,2);assert.equal(b.p_extra,0);assert.equal(b.p_input_kg,2.5);assert(b.p_idempotency);
    }
    if(bulkMode){assert.equal(a.result,success?1:0);if(!success)assert(a.notes.some(x=>x.includes('미처리')));}
    else {assert.equal(a.result.ok,success);if(['lost','network','empty','string','incomplete'].includes(kind))assert.equal(a.result.code,'uncertain');}
   });
  }
  for(const change of [{ica:true},{ng:0}])await check(mode+' old '+JSON.stringify(change),{...opt,...change},a=>{
    assert.equal(a.calls.length,0);assert.equal(a.fallback[0],direct?'direct':'finish');
  });
 }
 for(const ng of [0,2])await check('extra '+ng,{ng,extra:3},a=>{
  assert.equal(a.calls.length,1);assert.equal(a.calls[0][1].p_extra,3);assert.equal(a.result.bag,3+ng);assert.deepEqual(a.fallback,[]);
 });
 for(const extra of [0,1])await check('prior NG bag already recorded '+extra,{kind:'recorded',extra},a=>{
  assert.equal(a.calls.length,1);assert.equal(a.result.ok,true);assert.equal(a.result.bag,extra);assert.deepEqual(a.fallback,[]);
 });
 for(const kind of ['wrongQty','wrongBag','wrongNg','missingLog','network','lost'])await check('unverified receipt '+kind,{kind},a=>{
  assert.equal(a.result.code,'uncertain');assert.equal(a.calls.length,1);assert.equal(a.reads.length,0);assert.equal(a.notes.length,0);assert.deepEqual(a.fallback,[]);
 });
 for(const kind of ['ok','duplicate','negative','refresh'])await check('feedback '+kind,{kind,extra:2},a=>{
  assert.deepEqual(a.reads,['O/L','materials/id/B','material_moves/ref/WO']);assert.equal(a.calls.length,1);assert.deepEqual(a.fallback,[]);
  if(kind==='duplicate')assert.match(a.notes.join(' '),/중복 처리하지 않았습니다/);else assert.match(a.notes.join(' '),/폐기 봉투 4장 기록/);
  if(kind==='negative')assert.match(a.notes.join(' '),/-2장/);
 });
 await check('bulk warning',{bulkMode:true,kind:'negative'},a=>{assert.equal(a.result,1);assert.match(a.notes.join(' '),/-2장/);});
 await check('offline',{offline:true},a=>{assert.equal(a.calls.length,0);assert.equal(a.fallback[0],'finish');});
 console.log('finish7',{ok,bad});if(bad)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1;});

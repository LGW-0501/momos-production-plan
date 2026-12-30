'use strict';
// Run UI functions in isolation. The only transport is a spy.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(start,end){
 const i=html.indexOf(start),j=html.indexOf(end,i+start.length);assert(i>=0&&j>i,start);return html.slice(i,j);
}
const script=new vm.Script([
 part('async function mesChooseRow(', '\n/* ══ 출고 반려'),
 part('function matMergeLinks(', '/* 이력 지우기 (시스템 관리자)'),
 part('async function mergeDupMaterials()', 'function addMaterial('),
 part('async function miMerge(id)','async function miLot(id)'),
 part('async function emptyBagToLog(', '\n}')+'\n}'
].join('\n'));
const batchAction='원두로 되돌려 다른 배치와 합침',noop=()=>{}, clone=x=>JSON.parse(JSON.stringify(x));
function fixture(opt={}){
 const calls=[],messages=[],dialogs=[],denied=[],pickers=[];
 const materials=['A','B','C','D'].map((id,i)=>({id,code:'code'+id,kind:'봉투',name:'가상',stock:50-i,hist:4-i}));
 const M={id:'M',stock_kg:2.1},order={id:'ord',qty_done:4,product_name:'가상',product_id:'p'},lots={};
 const batches=['A','B'].map(id=>({id,stock_kg:7})),logs=['X','Y'].map((id,i)=>({id,input_kg:10,qty_ea:4,serial:id,work_date:'2026-12-01',created_at:'2026-12-0'+(i+1)}));
 const state={calls,messages,dialogs,pickers,materials,lots,batches,order,logs,M,denied};
 const c={DB:{orders:[order],materials,mms:[M],logs},SEL:{materials:new Set(['A','B','C'])},CURRENT_USER:'qa',LOGIN_USER:{},sb:null,
  settingSig:JSON.stringify,can:k=>!denied.includes(k),deny:k=>messages.push(k),matLots:()=>lots,matById:id=>materials.find(m=>m.id===id),
  matActive:m=>!!m&&m.active!==false,matHistN:m=>m.hist,stockUnit:m=>m.unit||'장',unitOf:()=> '장',miIsMeter:m=>m.unit==='m',
  ordLotRec:o=>o.link||null,matDupGroups:()=>[materials.slice(0,2),materials.slice(2,4)],miGroups:()=>[materials.slice(0,3)],
  fmt:String,toast:s=>messages.push(s),renderAll:noop,renderMatIn:noop,quickRender:noop,logAudit:noop,delMany:noop,setBusy:()=>noop,
  isFloor:()=>false,isManager:()=>!denied.includes('manager'),requireUser:async()=>true,uid:()=> 'u',ordById:()=>order,
  qcState:()=>({reason:'확인'}),FIX_ACTIONS:[batchAction,'재포장'],prodById:()=>({name:'가상',bean:'가상'}),
  freeBatches:()=>batches,batchLabel:b=>'가상-'+b.id,CONSL:()=>logs.map(l=>({log_id:l.id,mms_id:'M',used_kg:3})),
  logLive:()=>true,stdKg:()=>10,lossRuleOf:()=>({}),lossFlagOf:()=> 'ok',LOSS_FLAG_T:{ok:'정상'},
  mesSetLogLoss:async a=>({ok:true}),mesCloseRejected:async a=>{calls.push(a);return {ok:true};},
  resubmitPack:async(o,a)=>{calls.push(a);return {ok:true};},rpc:async(name,a)=>{
    calls.push({name,...a});return {ok:true,added_kg:2.1,input_kg:12.1};
  },askText:async()=>'',askNum:async()=>2,
  ask:async(msg,o)=>{
    dialogs.push({msg,...o});assert(!o.prompt);
    if(o.only)return true;
    if(o.title==='조치 내용')return opt.partial?'재포장':batchAction;
    if(o.title==='나머지 처리')return 'bean';
    if(o.choices)return opt.auto?'auto':'pick';
    if(o.danger&&opt.confirm)opt.confirm(state);
    return opt.approve!==false;
  },
  mesRowsDialog:async optDialog=>{
    pickers.push(optDialog);
    const choices=optDialog.columns[0].options;
    assert.equal(optDialog.maxRows,1);
    assert(choices.length>1);
    assert(optDialog.validate([[choices[0]]]));
    if(opt.cancel)return null;
    if(opt.pick)opt.pick(state);
    let v=choices[opt.ix||1];
    if(opt.skip&&pickers.length===1)v='이 건은 건너뛰기';
    const values=[v];
    if(optDialog.columns.length===2){
      const cells=[{value:v},{}];optDialog.rowHelp(null,cells);assert.equal(cells[1].disabled,v!==choices.at(-1));
      cells[0].value=choices.at(-1);optDialog.link(cells,0);assert.equal(cells[1].disabled,false);
      assert(optDialog.validate([[choices.at(-1),'  ']]));
      if(opt.direct){values[0]=choices.at(-1);values[1]=' 직접-A ';}
    }
    assert.equal(optDialog.validate([values]),'');
    return [values];
  }
 };
 state.c=c;script.runInNewContext(c,{timeout:2000});
 return state;
}
async function run(){
 let n=0;
 for(const opt of [{ix:2},{direct:true},{partial:true},{partial:true,direct:true},{approve:false},{cancel:true},
   {partial:true,approve:false},{confirm:s=>s.order.qty_done++},{confirm:s=>s.batches[0].stock_kg++},{pick:s=>s.c.CURRENT_USER='changed'}]){
   const a=fixture(opt);if(opt.direct)a.batches.length=0;
   await a.c.resubmitQc('ord');const passed=opt.approve!==false&&!opt.cancel&&!opt.confirm&&!opt.pick;
   assert.equal(a.calls.length,+passed);
   if(passed){assert.equal(a.calls[0].merged_batch,opt.direct?'직접-A':opt.ix?'가상-B':'가상-A');assert(a.dialogs.some(d=>d.danger));}
   n++;
 }
 for(const opt of [{ix:2},{cancel:true},{approve:false},{confirm:s=>s.M.stock_kg++},{confirm:s=>s.logs[1].work_date='changed'},{confirm:s=>s.denied.push('manager')}]){
   const a=fixture(opt);await a.c.emptyBagToLog('M');assert.equal(a.calls.length,opt.ix?1:0);
   if(opt.ix){assert.equal(a.calls[0].p_log_id,'X');assert(a.dialogs.some(d=>d.danger));}n++;
 }
 const selected=a=>a.c.mergeSelectedMaterials(),manual=a=>a.c.mergeDupMaterials(),summary=a=>a.c.miMerge('A');
 for(const [fn,opt] of [[selected,{}],[manual,{}],[manual,{auto:true}],[summary,{}]]){
   for(const mode of ['stock','LOT','orderLOT','meter','denied','operator','cancel','valid']){
     const a=fixture({...opt,approve:mode!=='cancel',confirm:s=>{
       if(mode==='stock')s.materials[1].stock++;
       if(mode==='denied')s.denied.push('base_del');
       if(mode==='operator')s.c.CURRENT_USER='new';
     }});
     a.lots.A=[{lot:'KEEP',qty:4}];
     const blocked=opt.auto?'D':fn===manual?'B':'C';
     if(mode==='LOT')a.lots[blocked]=[{lot:'LINK',qty:3}];
     if(mode==='orderLOT')a.order.link={mid:blocked,rows:[{lot:'ORD'}]};
     if(mode==='meter')a.materials.find(m=>m.id===blocked).unit='m';
     const before=clone(a.lots);
     await fn(a);
     assert.deepEqual(a.lots,before);
     assert.equal(a.calls.length,mode==='valid'?2:0,fn.name+mode);
     if(mode==='valid'){assert(a.dialogs.some(d=>d.danger));assert.equal(a.calls[0].p_keep,'A');}
     if(mode==='LOT'||mode==='orderLOT')assert(a.dialogs.some(d=>d.only&&d.msg.includes('LOT')));
     n++;
   }
 }
 const skipped=fixture({skip:true});await manual(skipped);assert.equal(skipped.calls.length,1);assert.equal(skipped.calls[0].p_keep,'C');n++;
 const reverse=fixture({ix:2});reverse.lots.B=[{lot:'L'}];await selected(reverse);assert.equal(reverse.calls.length,2);assert(reverse.calls.every(call=>call.p_keep==='B'));n++;
 const stale=fixture({pick:s=>s.c.SEL.materials.delete('C')});await selected(stale);assert.equal(stale.calls.length,0);n++;
 for(const fn of [selected,manual]){
   const a=fixture({cancel:true});await fn(a);assert.equal(a.calls.length,0);n++;
 }
 console.log('PASS '+n+' simulated batch selection, typed fallback, cancellation, stale state, merge approval and linked LOT protection');
}
run().catch(e=>{console.error(e);process.exitCode=1;});

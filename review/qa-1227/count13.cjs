'use strict';
// node count13.cjs index.html — synthetic lots, offline in-memory RPC and virtual count controls.
const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const h=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b){const i=h.indexOf(a),j=h.indexOf(b,i+1);assert(i>0&&j>i,a);return h.slice(i,j);}
const fn=name=>part('function '+name+'(', '\n}')+'}';
const code=new vm.Script([part('const yardQty =','const yardOutQty ='),part('function yardTakeLocal(', 'function yardRows('),
 part('function yardLotsAt(','async function yardMark('),part('const cntKeyOf =','function cntTemplateSheets('),
 part('function cntRows()', 'function setCntOne('),part('/* 출고장 재고의 묶음을 제조일자별','const cntDayOf ='),
 part('async function cntApplyRow(', 'async function cntApplyAll('),'async '+fn('cntApplyAll'),
 fn('cntMeterStore'),'async '+fn('cntImportApply'),'async '+fn('applyPaste'),part('const cntNoteOf =',';')+';'].join('\n'));
const D='2025-02-03',B='2025-02-02',A='2025-02-01',copy=x=>JSON.parse(JSON.stringify(x)),noop=()=>{};
function fixture(mode='ok',many=false){
 const ids=many?['p','q']:['p'],products=ids.map(id=>({id,name:'QA '+id,cfe:500}));
 const original=ids.map(id=>({id:'L'+id,product_id:id,qty:10,left_qty:'10',mfg_date:A,serial:null,in_date:A,is_buf:false}));
 original.push({...original[0],id:'empty',left_qty:0},{...original[0],id:'foreign',product_id:'x'});
 const calls=[],done=[],notes=[],saved=[],legacy=[],audits=[],reads=[];
 const draft={cfe:{},mfg:{},done:{cfe:{}}};
 let server=copy(original),seq=0;
 const c={sb:mode==='local'?null:{},YARD_OK:true,YARD_LOTS:copy(server),YARD_OUTS:[],DB:{products},cntType:'cfe',
  today:()=>D,cntDayOf:()=>c.day||D,cntPast:()=>c.day<D,cntPastOk:async()=>true,fmt:String,nowISO:()=>D,uid:()=>String(++seq),
  yardMadeDay:l=>l.in_date,errQuiet:noop,requireUser:async()=>true,cntReasonDialog:async()=>Object.fromEntries(ids.map(id=>[id,{reason:'QA'}])),
  cntDraft:()=>draft,cntAll:()=>({[c.cntDayOf()]:copy(draft)}),cntSaveAll:a=>{Object.assign(draft,copy(a[c.cntDayOf()]));return true;},
  cntMatchRow:id=>({type:'cfe',id,pack:1,label:id}),CNT_IMPORT_HINT:'',
  cntDone:(t,id)=>{done.push(id);delete draft.cfe[id];delete draft.mfg[id];},
  renderAll:noop,renderCount:noop,toast:s=>notes.push(s),ask:async s=>{notes.push(s);return true;},CURRENT_USER:'QA',
  $:id=>({value:id==='pMode'?'cfe_lot':''}),PASTE_MODES:['cfe_lot'],PASTE_CAP:{},CFE_LOT_KEY:'qa',
  cfeLotCounts:()=>({}),cfeLotLedger:()=>[{mfg:A,qty:10}],closePaste:noop,go:noop,renderStock:noop,
  pRows:products.flatMap(p=>[{p,mfg:A,qty:4},{p,mfg:B,qty:6}]),SETTINGS:{},
  reloadDB:noop,saveSetting:(k,v)=>saved.push(copy(v)),logAudit:(...a)=>audits.push(a),
  mesCountProductStock:async a=>{legacy.push(a);return {ok:true};},
  loadYard:async()=>{reads.push(true);if(mode==='offline'||mode==='refresh')c.YARD_OK='missing';else c.YARD_LOTS=copy(server);},
  rpc:async(name,a,local,opt)=>{
    if(!c.sb)return local();
    calls.push([name,copy(a),opt]);
    const id=a.p_product_id;
    if(name!=='cfe_yard_count_group'){
      if(calls.length>1)return {ok:false,code:'network'};
      server.find(x=>x.product_id===id).left_qty=a.p_counted;return {ok:true};
    }
    if(mode==='reject'||mode==='rollback'||mode==='missing')return {ok:false,code:'stale',message:mode==='missing'?'PGRST202 cfe_yard_count_group':'changed'};
    if(mode==='throw')throw Error('network');
    if(mode==='empty')return null;
    if(mode==='offline')return {ok:false,code:'network'};
    const before=a.p_expected.reduce((n,x)=>n+x.left_qty,0),steps=a.p_steps,after=steps.at(-1).counted;
    if(steps[0].counted===0){
      server=server.filter(x=>x.product_id!==id);
      for(let i=1;i<steps.length;i++){const s=steps[i],qty=s.counted-steps[i-1].counted;
        server.push({id:'new'+i,product_id:id,qty,left_qty:qty,mfg_date:s.mfg,serial:s.serial,in_date:D,is_buf:false});}
    }
    if(mode==='lost')return {ok:false,code:'network'};
    const r={ok:true,before,after,steps:steps.length};if(['before','after','steps'].includes(mode))r[mode]++;return r;
  }};
 code.runInNewContext(c);c.yardQty=vm.runInContext('yardQty',c);
 const submit=async kind=>{
   if(kind==='paste')return c.applyPaste();
   if(kind==='excel')await c.cntImportApply(ids.flatMap(code=>[{code,mfg:A,qty:4,full:true},{code,mfg:B,qty:6,full:true}]));
   else for(const id of ids){draft.cfe[id]=10;draft.mfg[id]={[A]:4,[B]:6};}
   return kind==='one'?c.cntApplyOne('p'):c.cntApplyAll();
 };
 return {c,calls,done,notes,draft,saved,legacy,audits,reads,submit,left:()=>server.filter(x=>x.product_id==='p').reduce((a,x)=>a+Number(x.left_qty),0),
  apply:(map,day=D)=>c.yardSetByMfg('p','QA',map,day,d=>'count '+d)};
}
let pass=0,fail=0;
async function check(label,cb){try{await cb();pass++;}catch(e){if(fail++<5)console.error(label,e.message.slice(0,115),e.stack.split('\n')[1]);}}
async function main(){
 const sample=fixture('rollback');await sample.apply({[A]:4,[B]:6});
 console.log('interruption left',sample.left(),'calls',sample.calls.map(x=>x[0]));
 for(const kind of ['one','bulk','excel','paste'])for(const mode of ['ok','rollback','reject','lost','empty','missing','throw','offline','before','after','steps','local']){
  await check(kind+' '+mode,async()=>{
   const x=fixture(mode);await x.submit(kind);
   assert.equal(x.legacy.length,0);assert.equal(x.left(),10);
   if(mode==='local'){assert.equal(x.calls.length,0);assert.equal(x.c.yardQty('p'),10);assert.equal(x.c.yardMapOf('p')[A],4);return;}
   assert.equal(x.calls.length,1);const [n,a,opt]=x.calls[0];assert.equal(n,'cfe_yard_count_group');
   assert.equal(opt.quiet,true);assert.equal(opt.noRetry,true);assert.deepEqual(a.p_steps.map(s=>s.counted),[0,4,10]);
   assert.deepEqual(a.p_steps.map(s=>s.mfg),[null,A,B]);assert.equal(a.p_product_id,'p');assert.equal(a.p_date,D);
   assert.deepEqual(a.p_expected,[{id:'Lp',left_qty:10,mfg_date:A,serial:null,is_buf:false}]);
   assert.equal(x.reads.length,1);
   if(kind==='paste')assert.equal(x.saved.length,mode==='ok'?1:0);
   else {assert.equal(x.done.length,mode==='ok'?1:0);if(mode!=='ok')assert.equal(x.draft.cfe.p,10);}
   if(['lost','empty','throw','offline','before','after','steps'].includes(mode))assert.match(x.notes.join(' '),/확인/);
  });
 }
 for(const kind of ['bulk','excel','paste'])for(const mode of ['offline','refresh','ok'])await check('mix '+kind+mode,async()=>{
  const x=fixture(mode,true);await x.submit(kind);assert.equal(x.legacy.length,0);
  assert.equal(x.calls.length,mode==='ok'?2:1);
  if(kind!=='paste')assert.equal(x.done.length,mode==='ok'?2:mode==='refresh'?1:0);
 });
 for(const mode of ['ok','local']){
  await check('same '+mode,async()=>{const x=fixture(mode);assert((await x.apply({[A]:10})).same);assert.equal(x.calls.length,0);});
  await check('add '+mode,async()=>{const x=fixture(mode);assert((await x.apply({[A]:10,[B+'#XYZ']:4})).ok);
   if(mode==='ok'){const s=x.calls[0][1].p_steps;assert.equal(s.length,1);assert.equal(s[0].counted,14);assert.equal(s[0].serial,'XYZ');}
   else assert.equal(x.c.yardMapOf('p')[B+'#XYZ'],4);});
  await check('empty '+mode,async()=>{const x=fixture(mode);assert((await x.apply({[A]:0})).ok);
   if(mode==='ok')assert.deepEqual(x.calls[0][1].p_steps.map(s=>s.counted),[0]);else assert.equal(x.c.yardQty('p'),0);});
  await check('past '+mode,async()=>{const x=fixture(mode);x.c.YARD_LOTS.push({id:'future',product_id:'p',in_date:D,mfg_date:D,left_qty:6,is_buf:true,serial:'SN'});
   assert((await x.apply({[A]:8,[B]:3},B)).ok);
   if(mode==='ok'){assert.deepEqual(x.calls[0][1].p_steps.map(s=>s.counted),[14,17]);assert.equal(x.calls[0][1].p_expected[1].is_buf,true);}
   else assert.equal(x.c.yardQty('p'),17);});
 }
 console.log('count13',{pass,fail});if(fail)process.exitCode=1;
}
main().catch(e=>{console.error(e);process.exitCode=1});

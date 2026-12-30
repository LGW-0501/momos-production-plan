'use strict';
// node count14.cjs index.html — synthetic lots, offline in-memory RPC and virtual count controls.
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
async function check(label,cb){try{await cb();pass++;}catch(e){if(fail++<7)console.error(label,e.message.slice(0,110),e.stack.split('\n')[1]);}}
function consume(x,qty=10){x.c.day=B;x.c.YARD_LOTS[0].left_qty=10-qty;
 x.c.YARD_OUTS.push({lot_id:'Lp',product_id:'p',kind:'dispatch',out_date:D,qty});}
function plus(x,mfg_date=B,in_date=D,serial=null){
 x.c.YARD_LOTS.push({id:'extra',product_id:'p',qty:10,left_qty:10,mfg_date,in_date,serial,is_buf:false});}
async function main(){
 for(const mode of ['ok','local']){
  for(const kind of ['one','bulk','excel']){
   for(const qty of [5,9,10])for(const extra of [false,true])await check('past '+[mode,kind,qty,extra],async()=>{
    const x=fixture(mode);consume(x,qty);if(extra)plus(x);
    const before=copy(x.c.YARD_LOTS);await x.submit(kind);
    assert.equal(x.calls.length,0);assert.equal(x.done.length,0);assert.deepEqual(copy(x.c.YARD_LOTS),before);
    assert.match(x.notes.join(' '),/묶음|출고/);assert.equal(x.draft.cfe.p,10);
   });
   await check('enough '+mode+kind,async()=>{
    const x=fixture(mode);consume(x,3);plus(x);
    await x.submit(kind);assert.deepEqual(x.done,['p']);
    if(mode==='ok')assert.deepEqual(x.calls[0][1].p_steps.map(y=>y.counted),[11,17]);
    else assert.equal(x.c.yardQty('p'),17);
   });
   await check('past erased '+mode+kind,async()=>{
    const x=fixture(mode);consume(x);x.draft.cfe.p=0;x.draft.mfg.p={[A]:0};
    await (kind==='one'?x.c.cntApplyOne('p'):x.c.cntApplyAll());
    assert.equal(x.calls.length,0);assert.equal(x.done.length,0);assert.equal(x.draft.cfe.p,0);
   });
   await check('past ungrouped '+mode+kind,async()=>{
    const x=fixture(mode);consume(x);plus(x);x.draft.cfe.p=0;
    await (kind==='one'?x.c.cntApplyOne('p'):x.c.cntApplyAll());
    assert.equal(x.calls.length,0);assert.equal(x.done.length,0);assert.equal(x.draft.cfe.p,0);
   });
  }
  await check('wrong manufacture '+mode,async()=>{
   const x=fixture(mode);plus(x,B,B);const r=await x.apply({[A]:10,[B]:5},B);
   assert.equal(r.ok,false);assert.equal(x.calls.length,0);assert.equal(x.c.yardQty('p'),20);
  });
  await check('wrong serial '+mode,async()=>{
   const x=fixture(mode);x.c.YARD_LOTS[0].serial='one';plus(x,A,B,'two');
   const r=await x.apply({[A+'#one']:10,[A+'#two']:6},B);
   assert.equal(r.ok,false);assert.equal(x.calls.length,0);assert.equal(x.c.yardQty('p'),20);
  });
  await check('same manufacturing later receipt '+mode,async()=>{
   const x=fixture(mode);consume(x);plus(x,A,D);const r=await x.apply({[A]:4,[B]:6},B);
   assert.equal(r.ok,false);assert.equal(x.calls.length,0);assert.equal(x.c.yardQty('p'),10);
  });
 }
 for(const kind of ['bulk','excel','paste'])for(const change of ['quantity','serial','date','classification','id','extra','unrelated']){
   await check(kind+' changed '+change,async()=>{
    const x=fixture('ok',true),c=x.c,load=c.loadYard;
    c.loadYard=async()=>{await load();if(x.calls.length!==1)return;
      const l=c.YARD_LOTS.find(x=>x.product_id==='q');
      if(change==='unrelated')c.YARD_LOTS.find(x=>x.product_id==='x').left_qty=7;
      if(change==='quantity')l.left_qty=16;
      if(change==='serial')l.serial='SN';
      if(change==='date')l.mfg_date=B;
      if(change==='id')l.id='new';
      if(change==='classification')l.is_buf=true;
      if(change==='extra')c.YARD_LOTS.push({...l,id:'same',left_qty:1});};
    await x.submit(kind);assert.equal(x.calls.length,change==='unrelated'?2:1);
    assert.equal(x.legacy.length,0);
    if(change!=='unrelated'){
     assert.match(x.notes.join(' '),/다시 확인/);
     if(kind==='paste')assert.equal(x.saved[0].q,undefined);
     else {assert.deepEqual(x.done,['p']);assert.equal(x.draft.cfe.q,10);}
    }
   });
 }
 for(const kind of ['one','bulk','excel','paste'])for(const change of ['day','input','lot']){
   if(kind==='paste'&&change==='day')continue;
   await check('waiting '+kind+change,async()=>{
    const x=fixture('ok'),c=x.c;
    const update=()=>{
     if(change==='day')c.day=B;
     if(change==='input'){
      if(kind==='paste')c.pRows[0].qty=14;
      else x.draft.cfe.p=14;
     }
     if(change==='lot')c.YARD_LOTS[0].left_qty=16;
    };
    if(kind==='one'){c.cntPastOk=async()=>{update();return true;};}
    else c.ask=async m=>{x.notes.push(m); if(kind==='excel'&&m.includes('인식했습니다')&&change==='input')return true;update();return true;};
    await x.submit(kind);assert.equal(x.calls.length,0);assert.equal(x.done.length,0);assert.equal(x.legacy.length,0);
   });
 }
 for(const kind of ['one','bulk'])await check('new input during save '+kind,async()=>{
   const x=fixture(),load=x.c.loadYard;
   x.c.loadYard=async()=>{await load();x.draft.cfe.p=16;};
   await x.submit(kind);assert.equal(x.calls.length,1);assert.equal(x.done.length,0);assert.equal(x.draft.cfe.p,16);
 });
 for(const kind of ['one','bulk','excel'])for(const mode of ['ok','local','lost','rollback'])for(const target of [0,4,13]){
  await check('total '+kind+mode+target,async()=>{
   const x=fixture(mode);
   if(kind==='excel')await x.c.cntImportApply([{code:'p',qty:target}]);else x.draft.cfe.p=target;
   await(kind==='one'?x.c.cntApplyOne('p'):x.c.cntApplyAll());
   assert.equal(x.done.length,['ok','local'].includes(mode)?1:0);
   assert.equal(x.legacy.length,0);
   if(mode==='local'){assert.equal(x.calls.length,0);assert.equal(x.c.yardQty('p'),target);return;}
   assert.equal(x.calls.length,1);
   const [name,a,opt]=x.calls[0];
   assert.equal(name,'cfe_yard_count_group');assert.equal(opt.noRetry,true);
   assert.deepEqual(a.p_expected,[{id:'Lp',left_qty:10,mfg_date:A,serial:null,is_buf:false}]);
   assert.equal(a.p_steps.length,1);const step=a.p_steps[0];
   assert.equal(step.counted,target);assert.equal(step.mfg,target>10?D:null);assert.equal(step.serial,null);
   if(mode!=='ok')assert.equal(x.draft.cfe.p,target);
  });
 }
 await check('partial past excel',async()=>{
   const x=fixture();consume(x,2);plus(x,D,D);await x.c.cntImportApply([{code:'p',mfg:A,qty:9}]);
   assert.equal(x.draft.cfe.p,9);await x.c.cntApplyAll();assert.equal(x.calls[0][1].p_steps[0].counted,17);
 });
 for (const mode of ['one','bulk','direct']) for(const reason of ['old','missing','wrong-product']) {
   await check('history '+mode+' '+reason,async()=>{
     const x=fixture(),c=x.c;
     c.day=reason==='old'?'2024-08-10':B;
     c.YARD_LOTS=reason==='wrong-product'?[{id:'gone',product_id:'other',left_qty:0}]:[];
     if(reason!=='old')c.YARD_OUTS=[{kind:'dispatch',product_id:'p',lot_id:'gone',qty:5,out_date:D}];
     x.draft.cfe.p=5;x.draft.mfg.p={[A]:5};
     if(mode==='direct')assert.equal((await x.apply({[A]:5},c.day)).ok,false);
     else if(mode==='one')await c.cntApplyOne('p');
     else await c.cntApplyAll();
     assert.equal(x.calls.length,0);assert.equal(x.done.length,0);assert.equal(x.draft.cfe.p,5);
   });
 }
 for(const reason of ['cancelled','other','before','loaded','boundary'])await check('confirmed '+reason,async()=>{
   const x=fixture(),c=x.c;
   c.day=reason==='boundary'?'2024-10-06':B;
   c.YARD_OUTS=[{kind:'dispatch',product_id:reason==='other'?'q':'p',lot_id:reason==='loaded'?'Lp':'gone',
     qty:5,out_date:reason==='before'?A:D,cancelled_at:['cancelled','boundary'].includes(reason)?D:null}];
   assert.equal((await x.apply({[A]:21},c.day)).ok,true);assert.equal(x.calls.length,1);
 });
 for(const kind of ['three','five','whole','same'])await check('tie '+kind,async()=>{
   const x=fixture(),c=x.c;c.day=B;
   const n=kind==='five'?5:3;
   c.YARD_LOTS=Array.from({length:n},(_,i)=>({...c.YARD_LOTS[0],id:'L'+i,left_qty:1,
     serial:kind!=='same'&&i===n-1?'B':'A',at:A+'T11:00:00.000Z'}));
   const map={[A+'#A']:kind==='whole'?0:kind==='same'?n-1:n-2,[A+'#B']:['same','whole'].includes(kind)?0:1};
   const allowed=['same','whole'].includes(kind);
   assert.equal((await x.apply(map,B)).ok,allowed);assert.equal(x.calls.length,Number(allowed));
 });
 await check('excel pending input while confirming',async()=>{
   const x=fixture();x.c.ask=async()=>{x.draft.cfe.p=12;return true;};
   await x.c.cntImportApply([{code:'p',qty:9}]);assert.equal(x.draft.cfe.p,12);
 });
 const x=fixture();consume(x);await x.submit('bulk');
 const y=fixture('ok',true),load=y.c.loadYard;
 y.c.loadYard=async()=>{await load();if(y.calls.length===1)y.c.YARD_LOTS.find(x=>x.product_id==='q').left_qty=16;};
 await y.submit('excel');
 console.log('overdraw',x.calls[0]?.[1]?.p_steps.map(s=>s.counted)||'blocked','overwrite',y.calls[1]?.[1]?.p_steps.map(s=>s.counted)||'blocked');
 console.log('count14',{pass,fail});if(fail)process.exitCode=1;
}
main().catch(e=>{console.error(e);process.exitCode=1});

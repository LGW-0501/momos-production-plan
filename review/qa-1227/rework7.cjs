'use strict';
// node rework7.cjs index.html — actual screen functions, synthetic request/response transport only.
const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function cut(from,to){const a=html.indexOf(from),b=html.indexOf(to,a+from.length);assert(a>=0 && b>a,from);return html.slice(a,b)}
const functions=['makeSerial','mesDoRework','mesUndoRework','rpc','mesTell'].map(n=>{
 const f=html.match(new RegExp('^(?:async )?function '+n+'\\([^\\n]*?\\{[\\s\\S]*?^}','m')); assert(f,n);return f[0];
});
const script=new vm.Script([
 cut('const packWaiting =','async function resubmitPack('),
 cut('let rwIn = [];','function csvRw('),
 cut('const LOG_VOID =','function statusBadge('),
 ...functions, 'this.setRows=x=>rwIn=x;this.waiting=packWaiting;this.origins=logsOf;'
].join('\n'));
function create({rows=[4],stock=10,output='Q',qty=3,kind=2,online=true,mode='ok',ica=false,haveInput=true}={}){
 const fields=Object.fromEntries(Object.entries({rwOut:output,rwQty:String(qty),rwNote:'',rwDate:'2026-12-28',rwLot:'',rwPrev:'',rwInTbl:''}).map(([n,value])=>[n,{value}]));
 fields.rwKind={selectedIndex:kind};
 const products=[{id:'P',name:'원두 A',cfe:stock},{id:'Q',name:'원두 B',cfe:5,ica}];
 const log=(id,serial)=>({id,product_id:'P',work_date:'2026-12-27',serial,qty_ea:50,batch_codes:'LOT'+serial});
 const cancelled='2026-12-28T01:00:00.123456+00:00';
 const serial='20261228-001';
 const w={id:'R',kind:'재포장',date:'2026-12-28',serial,log_id:'Z',product_id:'Q',qty:3};
 const DB={products,logs:[log('L1','1'),log('L2','2')],orders:[],rework:[w],
  rework_in:haveInput?[{id:'A',rework_id:'R',product_id:'P',product_name:'원두 A',qty:4}]:[],
  material_moves:[{ref:'bl:rw:'+serial,material_id:'M',qty:-1,kind:'폐기',note:'봉투 로스 · 재작업'}]};
 let seq=0,asked=0;
 const calls=[],separate=[],tips=[],pulls=[],groups=[],prompts=[],tables={};
 const noop=()=>{},bag={id:'M',name:'가상봉투',active:true};
 const rpc=async(name,p)=>{
   calls.push({name,p});
   if(mode==='short')return {data:{ok:false,code:'stock_short',message:'부족'}};
   if(mode==='lost'&&calls.length<=3)return {error:{message:'network'}};
   if(mode==='concurrent'){await new Promise(r=>setTimeout(r,2));}
   if(mode==='stale'&&calls.length<=3)return {error:{message:'network'}};
   if(mode==='stale'&&calls.length===4)return {data:{ok:false,code:'stale_rework',message:'이미 취소'}};
   if(mode==='already')return {data:{ok:false,code:'already_cancelled',message:'이미 취소'}};
   const result={ok:true,rework_id:'R',log_id:'Z',serial:p.p_details?.serial||p.p_serial,qty};
   if(name==='record_repack_with_bag')Object.assign(result,{bag:qty,bag_ref:'bl:rw:'+result.serial});
   return {data:result};
 };
 const pullWhere=async(t,c,v)=>{
   pulls.push([t,c,v].join(':'));
   if(t==='rework'&&mode!=='missing') w.cancelled_at=cancelled;
   if(t==='material_moves'&&mode!=='missing')DB.material_moves.push({ref:'bl:rw:'+serial,material_id:'M',qty:3,kind:'폐기',note:'봉투 로스 취소 · 재작업',at:cancelled});
   if(mode==='restocked'&&t==='products')products[0].cfe=100;
   if(mode==='readError')throw Error('read failed');
 };
 const ctx=vm.createContext({DB,sb:online?{rpc}:null,$:k=>fields[k],uid:()=>String(++seq),fmt:String,numOf:Number,
  prodById:id=>products.find(p=>p.id===id),pName:r=>r.product_name||'가상',PRODS:()=>products,
  statusOf:l=>l.status||'pending',matActive:m=>m.active,bagOfProd:p=>p.ica?null:bag,
  tbl:(id,heads,lines,footer)=>{tables[id]={heads,lines,footer}},teamOrderWarning:noop,
  requireUser:async()=>true,ask:async(msg,o)=>{asked++;prompts.push(msg);return true;},askText:async()=>'QA',
  CURRENT_USER:'QA',UNLOADING:false,BULK_FAST:false,PQC_RPC:[],RETRY_SAFE:[],setTimeout:fn=>fn(),
  quickRender:noop,renderAll:noop,toast:m=>tips.push(m),noteSaveFail:noop,isNetErr:m=>m==='network',
  pullWhere,errQuiet:noop,MES_ERR:(code,message)=>({ok:false,code,message}),
  pullRelatedRows:async(t,col,values)=>{
    const ids=[...new Set(values.filter(v=>v!=null&&v!==''))];
    groups.push([t,col,ids]);
    await Promise.all(ids.map(id=>pullWhere(t,col,id)));
  },
  bagLossUndo:async ref=>{separate.push(ref);return 1}
 });
 script.runInContext(ctx);
 if(!online)ctx.mesUndoRework=async()=>({ok:true,qty:3});
 ctx.setRows(rows.map((n,i)=>typeof n==='number'?{product_id:'P',qty:n,id:String(i),log_id:''}:n));
 return {ctx,DB,w,calls,pulls,groups,separate,prompts,tips,fields,tables,render(){ctx.renderRw();return fields.rwPrev.innerHTML},submit:()=>ctx.doRework(),undo:()=>ctx.undoRework('R')};
}
const cases=[];
const test=(name,run)=>cases.push([name,run]);
test('two rows of same product exceed stock',async()=>{const c=create({rows:[6,6]});await c.submit();assert.equal(c.calls.length,0);assert.match(c.prompts.join(' '),/투입 합계 12개/)});
test('one row exceeds stock',async()=>{const c=create({rows:[11]});await c.submit();assert.equal(c.calls.length,0);assert(!c.prompts.join(' ').includes('그대로 진행'))});
test('stock restored on server',async()=>{const c=create({rows:[11],mode:'restocked'});await c.submit();assert.equal(c.calls.length,1);assert(c.pulls.includes('products:id:P'))});
test('multi-lot preview below zero',()=>{const c=create({rows:[6,6]});assert.match(c.render(),/재고를 초과/);assert(c.tables.rwInTbl.lines.every(l=>l.includes('-2')));assert.match(c.tables.rwInTbl.footer,/1품목/)});
test('same product net output',()=>{const c=create({output:'P',rows:[4,3],qty:5});const p=c.render();assert.match(p,/10 → <b>8<\/b>/);assert.doesNotMatch(p,/10 → <b>15<\/b>/)});
test('two valid source lots stay distinct',async()=>{const c=create({rows:[{product_id:'P',qty:4,log_id:'L1'},{product_id:'P',qty:6,log_id:'L2'}]});await c.submit();assert.equal(c.calls.length,1);assert.equal(c.calls[0].p.p_details.inputs.map(i=>i.log_id).join(','),'L1,L2')});
test('cancelled origin hidden',()=>{const c=create();c.DB.logs.push({...c.DB.logs[0],id:'V1',void_of:'L1',status:'void'});assert.equal(c.ctx.origins('P').map(l=>l.id).join(','),'L2')});
test('cancelled origin cannot be submitted',async()=>{const c=create({rows:[{product_id:'P',qty:2,log_id:'L1'}]});c.DB.logs[0].voided_at='now';await c.submit();assert.equal(c.calls.length,0)});
for(const kind of [1,2]){
 test('origin reversed while confirming kind '+kind,async()=>{
   const c=create({kind,rows:[{product_id:'P',qty:2,log_id:'L1'}]});
   c.ctx.ask=async()=>{c.DB.logs.push({id:'v',void_of:'L1',status:'void'});return true;};
   await c.submit();assert.equal(c.calls.length,0);assert.match(c.tips.join(' '),/원 생산분/);
 });
 test('origin changed after lost response kind '+kind,async()=>{
   const c=create({kind,mode:'lost',rows:[{product_id:'P',qty:2,log_id:'L1'}]});
   await c.submit();c.DB.logs.push({id:'v',void_of:'L1',status:'void'});
   await c.submit();assert.equal(c.calls.length,4);
   assert.equal(new Set(c.calls.map(x=>x.p.p_idempotency)).size,1);
 });
}
test('stale origin from another product',async()=>{const c=create({rows:[{product_id:'Q',qty:2,log_id:'L2'}]});await c.submit();assert.equal(c.calls.length,0)});
test('stock conflict refreshes both products',async()=>{const c=create({mode:'short'});await c.submit();for(const p of ['P','Q'])assert(c.pulls.includes('products:id:'+p));assert.equal(c.fields.rwQty.value,'3')});
test('task receipt refresh',async()=>{const c=create();await c.submit();for(const key of ['products:id:P','products:id:Q','logs:id:Z','rework:id:R','rework_in:rework_id:R'])assert(c.pulls.includes(key),key)});
test('refresh grouped input, output and returned material IDs',async()=>{
 const c=create({rows:[2,2]});await c.submit();
 assert.deepEqual(c.groups,[['products','id',['P','Q']]]);
 const u=create();await u.undo();
 assert.deepEqual(u.groups,[['products','id',['Q','P']],['materials','id',['M']]]);
 assert.equal(u.pulls.filter(x=>x==='materials:id:M').length,1);
});
test('cancelled replay clears registration key',async()=>{const c=create({mode:'stale'});await c.submit();await c.submit();assert.equal(c.ctx.waiting.size,0);await c.submit();assert.notEqual(c.calls[0].p.p_idempotency,c.calls.at(-1).p.p_idempotency)});
for(const options of [{kind:1},{ica:true},{kind:0},{kind:2}]){
 test('request retry '+JSON.stringify(options),async()=>{const c=create({...options,mode:'lost'});await c.submit();c.DB.logs.push({serial:'20261228-001',work_date:'2026-12-28'});c.DB.products[0].cfe=0;await c.submit();assert.equal(c.calls.length,4);assert.equal(new Set(c.calls.map(x=>x.p.p_idempotency)).size,1);assert.equal(c.fields.rwQty.value,'0')});
}
test('confirmed revision without restoration RPC',async()=>{const c=create();await c.undo();assert.equal(c.separate.length,0);assert.match(c.tips.join(' '),/봉투 3장/);for(const k of ['products:id:P','products:id:Q','rework:id:R','logs:void_of:Z','material_moves:ref:bl:rw:20261228-001','materials:id:M'])assert(c.pulls.includes(k),k)});
test('missing live messages do not invent restored quantity',async()=>{const c=create({mode:'missing'});await c.undo();assert.equal(c.separate.length,0);assert.doesNotMatch(c.tips.join(' '),/봉투 1장/)});
test('offline fallback',async()=>{const c=create({online:false});await c.undo();assert.equal(c.separate.length,1)});
test('already undone locally',async()=>{const c=create();c.w.cancelled_at='past';await c.undo();assert.equal(c.calls.length,0)});
test('not enough output to undo',async()=>{const c=create({mode:'short'});await c.undo();assert.equal(c.separate.length,0);assert.doesNotMatch(c.tips.join(' '),/복원했습니다/)});
test('inputs not yet available',async()=>{const c=create({haveInput:false});await c.undo();assert.equal(c.calls.length,0)});
test('lost reply then undo',async()=>{const c=create({mode:'lost'});await c.submit();assert.equal(c.ctx.waiting.size,1);await c.undo();assert.equal(c.ctx.waiting.size,0)});
for(const options of [{kind:1},{ica:true},{kind:2}]){
 test('simultaneous taps '+JSON.stringify(options),async()=>{const c=create({...options,mode:'concurrent'});await Promise.all([c.submit(),c.submit()]);assert.equal(c.calls.length,1);assert.equal(c.fields.rwQty.value,'0')});
}
(async()=>{let pass=0;for(const [name,fn] of cases){try{await fn();pass++}catch(e){console.error('FAIL',name,e.message.slice(0,130));process.exitCode=1}}console.log('REWORK',pass,'/',cases.length)})().catch(e=>{console.error(e);process.exitCode=1});

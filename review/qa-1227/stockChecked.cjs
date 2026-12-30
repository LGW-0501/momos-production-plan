'use strict';
// node stockChecked.cjs index.html | In-memory rows, fake RPC and localStorage only.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(process.argv[2]||'index.html','utf8');
function segment(start,end){
 const i=src.indexOf(start), j=src.indexOf(end,i+1);
 assert(i>0 && j>i,start); return src.slice(i,j);
}
const fn=signature=>segment(signature,'\n}')+'\n}';
const script=new vm.Script([
 segment('function stockCountNumber(','async function mesUseBean('),
 fn('function rcvInputIssue('), fn('function roastDateValid('),
 fn('async function mesCountProductStock('), fn('async function reReceive('), fn('function ecPlan('),
 segment('const beanCountInputs=','async function commitCnt('),
 segment('const cntNoteOf =','async function addBatchQuick('),
 fn('async function cntFix('), fn('async function cntFixAll('), fn('async function negFix('),
 fn('function stockDraftProduct('), fn('function stockRows('),
 segment('function stockProductCurrent(','function csvStock('),
 segment('const CNT_DRAFT_KEY =','async function loadXLSX('),fn('function cntMeterStore('),
 fn('function cntRows()'),fn('function setCntOne('),fn('function cntLotReview('),fn('function cntReviewRow('),
 fn('async function cntApplyOne('),fn('async function cntApplyAll('),
 'var bulk={'+segment('mms: { title:"MMS 배치 일괄 입력','\n};\nconst bulkTitle')+'\n};'
].join('\n'));
const noop=()=>{}, D='2026-03-02', P='2026-03-01';
function fixture(){
 const m={id:'b',bean:'bean',stock_kg:10,in_kg:10,roast_date:P,batch:2},p={id:'p',cfe:8,name:'test'},
   lot={id:'lot',left_qty:8,product_id:'p',serial:'A',in_date:P,mfg_date:P};
 const messages=[],requests=[],storage=new Map(),runs=[],reads=[]; let n=0;
 const c={DB:{mms:[m],products:[p],roast_lines:[],counts:[]},sb:{},today:()=>D,cntDate:()=>c.day||D,
   cntBean:'bean',cntDayOf:()=>D,prodById:id=>c.DB.products.find(x=>x.id===id),
   cntRowOf:(d,id)=>c.DB.counts.find(x=>x.count_date===d&&x.mms_id===id),
   cntBags:()=>c.DB.mms.map(x=>({m:x,kg:x.stock_kg})),stockAsOf:()=>c.cntBags(),batchUntouched:()=>!c.used,
   CURRENT_USER:'QA',uid:()=>String(++n),CNT_REASONS:{mms:{plus:['qa'],minus:['qa']}},nowISO:()=>D,
   isGround:()=>false,can:()=>true,requireUser:async()=>true,askText:async()=>'9.253',ask:async()=>'qa',
   cntReasonDialog:async()=>({b:{reason:'qa'},p:{reason:'qa'}}),batchShort:String,batchLabel:String,batchFull:String,batchNo:String,
   fmt:String,toast:s=>messages.push(s),logAudit:noop,renderAll:noop,renderCount:noop,typedRender:noop,
   reloadDB:noop,errQuiet:noop,setTimeout:noop,bulkPull:(t,id)=>reads.push(id),pullWhere:noop,
   rpc:async(name,a,local,opts)=>{requests.push([name,a,opts]);return {ok:true,before:a.p_expected,after:a.p_counted,diff:Math.round((a.p_counted-a.p_expected)*1000)/1000};},
   localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},cntType:'cfe', YARD_LOTS:[lot],YARD_OK:true,
   actual:{cfe:{}},$:k=>({value:k==='stType'?'cfe':''}),yardQtyAt:()=>lot.left_qty,
   cntPastOk:async()=>true,cntApplyRow:async r=>{runs.push(r);return {ok:true}},cntMissingHistory:()=>null
 };
 script.runInNewContext(c); return {c,m,p,lot,requests,runs,storage,messages,reads};
}
async function main(){
 const {c}=fixture();
 for (const v of ['',null,' ','.','-5','3.5','4개','--','1,2','2 1','1.0','3e5','NaN']) assert.equal(c.stockCountNumber(v),null,v);
 for (const v of ['-0.5','0.1245','1,2','x','2kg']) assert.equal(c.stockCountNumber(v,true),null,v);
 assert.equal(c.stockCountNumber('1,000'),1000); assert.equal(c.stockCountNumber('0'),0); assert.equal(c.stockCountNumber('0.001',true),0.001);
 for(const reason of ['stale','worker','bad','ok']){
  const {c,m,requests}=fixture();
  c.ask=async()=>{if(reason==='stale')m.stock_kg=9;if(reason==='worker')c.CURRENT_USER='other';return 'qa'};
  if(reason==='bad')c.askText=async()=>'abc';
  await c.fixBatchQty('b');assert.equal(requests.length,reason==='ok'?1:0,reason);
  if(requests.length){
   assert.equal(requests[0][0],'count_stock_to_log_checked');
   assert.equal(requests[0][1].p_expected,10);assert.equal(requests[0][1].p_counted,9.253);assert(requests[0][2].noRetry);
  }
 }
 for(const reason of ['consumed','difference','ok']){
  const {c,m,requests}=fixture();c.used=reason==='consumed'; if(reason==='difference')m.stock_kg=3;
  const res=await c.reReceive(m,12);assert.equal(res.ok,reason==='ok');assert.equal(requests.length,+res.ok);
  assert.equal(c.ecPlan([{bean:'bean',rd:P,no:2,kg:12}])[0].act,res.ok?'fix':'skip');
 }
 for(const many of [true,false])for(const reason of ['old','absent','stale','change','worker','edited','ok']){
  const {c,m,requests}=fixture();
  if(reason==='old')c.day=P;
  const row=c.putCnt(c.cntDate(),m,6);
  if(reason==='absent')vm.runInNewContext('beanCountInputs.clear()',c);
  if(reason==='stale')m.stock_kg=9;
  c.cntReasonDialog=async()=>{if(reason==='worker')c.CURRENT_USER='other';if(reason==='change')m.stock_kg=8;if(reason==='edited')row.kg=3;return {b:{reason:'qa'}};};
  if(many)await c.cntFixAll();else await c.cntFix('b');
  assert.equal(requests.length,+(reason==='ok'),reason);
 }
 for(const reason of ['text','stale','ok']){
  const {c,p,requests}=fixture();p.cfe=-3;
  c.askText=async()=>{if(reason==='stale')p.cfe=5;return reason==='text'?'abc':'0'};
  c.mesRowsDialog=async opt=>{assert.equal(opt.columns.length,2);return [[await c.askText(),"qa"]];};
  await c.negFix('p');assert.equal(requests.length,+(reason==='ok'));
  if(requests.length){assert.equal(requests[0][0],'count_product_stock_checked');assert.equal(requests[0][1].p_expected,-3);assert.equal(requests[0][1].p_counted,0);}
 }
 for(const reason of ['stale','new','changed','ok']){
  const {c,p,requests}=fixture();c.stockDraftProduct(p,12);
  if(reason==='stale')p.cfe=7;
  c.cntReasonDialog=async()=>{if(reason==='new')c.stockDraftProduct(p,11);if(reason==='changed')p.cfe=11;return {p:{reason:'qa'}}};
  await c.applyAllStock();assert.equal(requests.length,+(reason==='ok'),reason);
  assert.equal(c.actual.cfe.p,reason==='ok'?undefined:reason==='new'?11:12);
 }
 for(const reason of ['changed','new','edited','ok']){
  const {c,m,requests}=fixture(),v={bean:m.bean,roast_date:m.roast_date,batch:m.batch,kg:'6'};
  if(reason==='new')c.DB.mms=[];
  c.bulk.mms.plan(v);
  if(reason==='new')c.DB.mms=[m];if(reason==='changed')m.stock_kg=9;if(reason==='edited')v.kg='4';
  await c.bulk.mms.save(v);assert.equal(requests.length,+(reason==='ok'),reason);
 }
 for(const reply of [null,{ok:true},{ok:true,before:8,after:3,diff:0},{ok:false,code:'network'},{ok:false,code:'stale_stock'},{ok:false,message:'schema cache'}]){
  const {c}=fixture();let calls=0;c.rpc=async()=>{calls++;return reply};
  const result=await c.mesCountProductStock({product_id:'p',expected:8,counted:3,date:D,idem:'x'});
  assert.equal(result.ok,false);assert.equal(calls,1);
 }
 {const {c,requests}=fixture(),a={mms_id:'b',expected:10,counted:9,date:D,idem:'i'};
   const res=await Promise.all([c.mesCountStock(a),c.mesCountStock(a)]);assert.equal(requests.length,1);assert.equal(res[1].code,'busy');
   assert.equal((await c.mesCountStock({...a,expected:undefined})).ok,false);}
 for(const many of [true,false])for(const method of ['manual','mixed','excel'])for(const reason of ['quantity','serial','old','during','ok']){
  const {c,lot,storage,runs}=fixture();
  if(method==='manual')c.setCntOne('p','7');else if(method==='mixed')c.cntMeterStore(D,[{id:'p',type:'cfe',q:7}]);else c.cntPut('cfe','p',7);
  assert.equal(c.cntDraft().cfe.p,7);
  if(reason==='quantity')lot.left_qty=4;
  if(reason==='serial')lot.serial='B';
  if(reason==='old'){const d=c.cntAll();delete d[D].cfeExpected;c.cntSaveAll(d);}
  if(reason==='during')c.cntReasonDialog=async()=>{lot.serial='B';return {p:{reason:'qa'}}};
  if(many)await c.cntApplyAll();else await c.cntApplyOne('p');
  assert.equal(runs.length,+(reason==='ok'),method+' '+reason+' '+many);
  assert.equal(c.cntDraft().cfe.p,reason==='ok'?undefined:7);
  if(reason==='ok')assert.equal(c.cntDraft().cfeExpected.p,undefined);
 }
 console.log('PASS checked stock: kg/EA, delayed edits, used receipt, date, duplicate, old & edited drafts, lot changes, failed RPC, manual & bulk');
}
main().catch(e=>{console.error(e);process.exitCode=1});

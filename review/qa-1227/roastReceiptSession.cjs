const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function block(a,b){const i=html.indexOf(a),j=html.indexOf(b,i+a.length);assert(i>=0&&j>i);return html.slice(i,j)}
const get=n=>html.match(new RegExp('^(?:async )?function '+n+'\\([^\\n]*?\\{[\\s\\S]*?^\\}', 'm'))[0];
const script=new vm.Script(
 block('function stockCountNumber(', 'async function mesCountStockPlain(')+
 block('var RK_DIRTY = {};','/* ★ 2026-11-02 배치번호 바꾸기')+
 block('function roastDayGo(){','function roastDaySet(')+
 ['receiptBeanResolver','roastDateValid','rcvInputIssue','reReceive','mesReceiveLine','fixReceivedKgBean','fixReceivedKg','fixBatchNo','ecPlan','ecApply'].map(get).join('\n'));
const before='2026-12-30',now='2026-12-31',bean='대조원두';
function setup(){
 const m=[before,now,now].map((day,i)=>({id:'m'+i,bean,in_date:day,roast_date:day,batch:i+1,in_kg:54,stock_kg:54,hold:false}));
 const lines=m.map(x=>({id:'l'+x.batch,plan_id:'p',bean,mms_id:x.id,batch_no:x.batch,roast_date:x.roast_date,kg:54,green_kg:60,done:true}));
 const DB={orders:[],stock_moves:[],mms:m,roast_lines:lines,roasting:[{id:'p',bean}]};
 const elements={roastDay:{value:before},rkSaveAll:{style:{}}},messages=[],sent=[],prompts=[];
 const c=vm.createContext({DB,ROLE:'admin',VIEW_AS:null,roastTab:'in',RCV_BEAN:'',screen:{id:'s-roast'},
  document:{querySelector:()=>c.screen},sharedLoginReady:()=>!!c.LOGIN_USER && c.LOGIN_USER.active!==false,
  autoSnap:async()=>{},receiptSync:async()=>[], $:id=>elements[id],elements,ROAST_DAY:before,renderRoast(){},renderAll(){},CURRENT_USER:'A',sb:{},LOGIN_USER:{id:11},
  requireUser:async()=>true,today:()=>now,numOf:Number,fmt:String,uid:()=>1,beanCmp:()=>0,messages,sent,prompts,batchUntouched:()=>true,
  setBusy:()=>()=>{},toast:t=>messages.push(t),reloadDB:async()=>{},ask:async t=>{prompts.push(t);return true;},askText:async()=>53,
  batchShort:x=>String(x.roast_date).slice(-2)+String(x.batch).padStart(2,'0'),can:()=>true,bulkPull:async()=>{},
  rpc:async(name,args)=>{if(name==='count_stock_to_log_checked'){
   sent.push([name,args.p_mms_id,c.CURRENT_USER]);return {ok:true,before:args.p_expected,after:args.p_counted,diff:args.p_counted-args.p_expected}
  }sent.push([name,args.p_expected.previous_mms_id,c.CURRENT_USER]);return {ok:true,mms_id:'after',kg:args.p_expected.actual_kg}}});
 script.runInContext(c);
 c.day=v=>{elements.roastDay.value=v;c.roastDayGo();};
 return c;
}
const sent=c=>c.sent.map(a=>a[1]);
const withDraft=()=>{const c=setup();c.day(now);c.rkDirty('m1',53.7);return c;};
(async()=>{
 let c=setup();c.rkDirty('m0',53.6);c.day(now);c.rkDirty('m1',53.7);await c.rkSaveAll();
 assert.deepEqual(sent(c),['m1'],'hidden day submitted');c.day(before);await c.rkSaveAll();assert.deepEqual(sent(c),['m1','m0'],'restored draft');
 c=withDraft();c.DB.mms[2].bean=c.DB.roast_lines[2].bean='다른 원두';c.RCV_BEAN='다른 원두';c.rkDirty('m2',52);await c.rkSaveAll();
 assert.deepEqual(sent(c),['m2']);c.RCV_BEAN='';await c.rkSaveAll();assert.deepEqual(sent(c),['m2','m1']);
 const actor=[c=>c.CURRENT_USER='B',c=>c.LOGIN_USER={id:22},c=>c.LOGIN_USER.active=false,c=>c.LOGIN_USER.id=3,
   c=>c.LOGIN_USER.role='viewer',c=>c.ROLE='viewer',c=>c.VIEW_AS={},c=>c.sb={},c=>c.sb=null];
 const scope=[...actor,c=>c.screen.id='s-stock',c=>c.roastTab='plan',c=>c.day(before),c=>c.RCV_BEAN='other'];
 const changed=[c=>c.DB.roast_lines=[],c=>c.DB.roast_lines[1].id='other',c=>c.DB.roast_lines[1].green_kg=56,
  c=>c.DB.roast_lines[1].plan_id='other',c=>c.DB.mms[1].in_kg=50,c=>c.DB.mms[1].hold=true,c=>c.DB.mms[1].in_date=before,
  c=>c.DB.mms[1].bean='다른 원두',c=>c.DB.mms[1].stock_kg=45,c=>c.can=()=>false];
 for(const change of [...actor,...changed]){
   c=withDraft();change(c);await c.rkSaveAll();assert.deepEqual(sent(c),[],String(change));
 }
 for(const change of [...scope,...changed,c=>c.rkDirty('m1',50)]){
   c=withDraft();c.ask=async()=>{change(c);return true;};await c.rkSaveAll();assert.deepEqual(sent(c),[],String(change));
 }
 for(const change of scope){
   for(const mode of ['save','bean']){
    c=withDraft();c.rkDirty('m2',53.8);
    const orig=c.rpc;c.rpc=async(...args)=>{const res=await orig(...args);change(c);return res};
    if(mode==='save')await c.rkSaveAll();else await c.fixReceivedKgBean(now,bean);
    assert.deepEqual(sent(c),['m1'],mode+' '+String(change));
   }
 }
 c=withDraft();c.rkDirty('m2',52);await c.rkSaveAll();assert.deepEqual(sent(c),['m1','m2']);
 c=withDraft();c.elements['rk-m1']={value:'53.7'};await c.fixReceivedKg('m1');assert.deepEqual(sent(c),['m1']);
 c=withDraft();c.elements['rk-m1']={value:'53.7'};c.DB.roast_lines=[];await c.fixReceivedKg('m1');assert.deepEqual(sent(c),[]);
 c=withDraft();c.DB.roast_lines=[];c.DB.mms[1].hold=true;await c.fixReceivedKgBean(now,bean);
 assert.deepEqual(sent(c),['m2']);assert.equal(c.sent[0][0],'count_stock_to_log_checked');
 c=setup();c.day(now);c.DB.roast_lines=[];c.DB.stock_moves.push({mms_id:'m1',ref_type:'roast_line'});
 await c.fixReceivedKgBean(now,bean);assert.deepEqual(sent(c),['m2']);
 c=setup();c.day(now);c.DB.roast_lines=[];c.rkDirty('m1',52);await c.rkSaveAll();assert.deepEqual(sent(c),['m1']);
 c=setup();c.day(now);await c.fixBatchNo('m0');assert.deepEqual(sent(c),['m0'],'retired bean older receipt');
 for(const change of [...scope,...changed]){
   c=setup();c.day(now);c.askText=async()=>{change(c);return 7;};await c.fixBatchNo('m1');assert.deepEqual(sent(c),[],String(change));
 }
 const ec=c=>c.ecPlan([{bean,rd:now,no:2,kg:51,inD:now}]);
 for(const change of [...scope,...changed]){
   c=setup();c.day(now);const pick=ec(c);assert.equal(pick[0].act,'fix');
   c.ask=async()=>{change(c);return true;};await c.ecApply(pick,c.rkSession());assert.deepEqual(sent(c),[],String(change));
 }
 c=setup();c.day(now);c.DB.mms[1].hold=true;assert.equal(ec(c)[0].act,'skip');
 c=setup();c.day(now);c.DB.roast_lines=[];c.DB.stock_moves.push({mms_id:'m1',ref_type:'roast_line'});assert.equal(ec(c)[0].act,'skip');
 c=setup();c.day(now);await c.ecApply(ec(c),c.rkSession());assert.deepEqual(sent(c),['m1']);
 console.log('PASS roasting corrections: scoped drafts, account/role/client/worker switch, held or missing originals, manual stock, Ecount, retired batches and multi-row interruptions');
})().catch(e=>{console.error(e);process.exitCode=1});

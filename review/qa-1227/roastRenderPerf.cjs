'use strict';
// node roastRenderPerf.cjs index.html [previous.html] — synthetic inventory, table text and lookup counts only.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const date='2026-12-31',old='2026-12-30';
function setup(path,N,H){
 const s=fs.readFileSync(path,'utf8');
 function take(a,b){let i=s.indexOf(a),j=s.indexOf(b,i+1);assert(i>=0&&j>i,a);return s.slice(i,j)}
 const part=take('  // 오늘 받은 배치 — 바로 사용할 수 있는 것','  // ── 날짜 기준 수불·잔량');
 const code=[
 s.includes('function receiptBeanResolver(')?take('function receiptBeanResolver(','function pendingNos('):'',
 take('const mmsInBy =','async function unreceiveBatch('),
 take('var BEAN_TYP =','function mmsSmall('),take('function mmsSmall(','\n'),
 take('var RK_DIRTY = {};','async function rkSaveAll('),take('const xh = s =>','\n'),
 'function draw(){'+part+'\n}'].join('\n');
 const DB={mms:[],consumptions:[],usages:[],stock_moves:[],roast_lines:[],roasting:[]};
 const beans=['one','two','off'];
 for(let i=0;i<N;i++){
  const id='m'+i,bean=beans[i%3],kg=i%8===0?8:29;
  DB.mms.push({id,bean,batch:i+1,in_date:i%7?old:date,roast_date:old,stock_kg:kg,in_kg:kg,hold:i%19===0});
  DB.roasting.push({id:'p'+i,batches:1,plan_kg:29});
  DB.roast_lines.push({id:'l'+i,mms_id:id,plan_id:'p'+i,done:true,green_kg:35,received_by:i%4?'A':''});
  DB.stock_moves.push({mms_id:id,reason:'입고',user_name:'B',ref_type:i%23?'roast_line':'adjust'});
  if(i%9===0) DB.consumptions.push({mms_id:id,used_kg:1.5,cancelled_at:i%18?null:date});
  if(i%11===0) DB.usages.push({mms_id:id,cancelled_at:i%22?null:date});
 }
 for(let i=0;i<H;i++){
  DB.consumptions.push({mms_id:'past'+i,used_kg:7});
  DB.usages.push({mms_id:'used'+i});
  DB.stock_moves.push({mms_id:'other'+i,ref_type:'used'});
 }
 const nodes=Object.fromEntries(['todayInT','unrcvAllBtn','todayIn','offBatchWrap'].map(k=>[k,{style:{}}]));
 let counts=0;const tables={};
 const c=vm.createContext({DB,ROAST_DAY:date,RD:date,RCV_BEAN:'',RCV_OPEN:new Set(beans),today:()=>date,
  $:id=>nodes[id],numOf:Number,tbl:(id,...a)=>tables[id]=a,
  consLive:x=>{counts++;return !x.cancelled_at},useLive:x=>{counts++;return !x.cancelled_at},CONSL:()=>DB.consumptions.filter(c.consLive),
  isHeld:m=>m.hold,beanCmp:(a,b)=>a.localeCompare(b),sortBatches:x=>x,
  beanIsOff:b=>b==='off',beanInfo:()=>null,shelfState:()=>'ok',shelfLabel:()=>'ok',
  batchLabel:m=>m.id,batchShort:m=>String(m.batch),batchFull:m=>m.id,batchTip:m=>m.id,
  fmt:String,can:()=>true,canMoveBean:()=>true,planRows:()=>[],planBatches:()=>{}});
 vm.runInContext(code,c);
 if(c.rkDraft){
  for(const m of DB.mms)if(m.in_date===date && m.batch%2)c.RK_DIRTY[m.id]={m,value:'28',valid:()=>true};
 }
 function draw(){
   counts=0;
   const before=JSON.stringify(DB),start=performance.now();c.draw();
   const ms=+(performance.now()-start).toFixed(1);assert.equal(JSON.stringify(DB),before);
   return {ms,counts,json:JSON.stringify({nodes,tables})};
 }
 return {draw,c,DB,nodes,tables};
}
function run(path,N,H,after){
 const {draw,c,DB,nodes,tables}=setup(path,N,H),one=draw();
 if(after){
  assert(one.counts<=DB.consumptions.length+DB.usages.length,'repeat scans '+one.counts);
  assert.match(nodes.todayIn.innerHTML,/입고 B/);assert.match(nodes.todayIn.innerHTML,/입고 A/);
  assert.match(nodes.todayIn.innerHTML,/수정/);assert.match(nodes.todayIn.innerHTML,/입고 취소/);
  assert.match(nodes.unrcvAllBtn.innerHTML,new RegExp('변경 kg '+c.rkPending().length+'개'));
 }
 const result={ms:one.ms,counts:one.counts,json:[one.json]};
 if(N<200){
  DB.consumptions.push({mms_id:'m0',used_kg:1.4},{mms_id:'m0',used_kg:1.9});
  DB.usages.push({mms_id:'m7'});DB.stock_moves.push({mms_id:'m14',ref_type:'discard'});
  DB.roast_lines.push({...DB.roast_lines[0],green_kg:30,received_by:'later'});
  c.RCV_BEAN='one';result.json.push(draw().json);
  DB.consumptions.at(-1).cancelled_at=date;DB.usages.at(-1).cancelled_at=date;
  DB.stock_moves.pop();c.RCV_BEAN='';c.can=()=>false;
  result.json.push(draw().json);assert.notEqual(result.json[1],result.json[2]);
 }
 return result;
}
const candidate=process.argv[2]||'index.html',prev=process.argv[3];
for(const [n,h] of [[91,33],[450,5500]]){
 const a=run(candidate,n,h,true);
 if(prev){
  const b=run(prev,n,h,false);assert.equal(a.json.length,b.json.length);
  for(let k=0;k<a.json.length;k++)assert(a.json[k]===b.json[k],'markup changed in scenario '+k);
  console.log('N='+n,'history each='+h,'checks',b.counts,'->',a.counts,'ms',b.ms,'->',a.ms,'identical HTML');
 }
}
console.log('PASS roast render: active, retired, returned, held, cancelled use, duplicate links, worker fallback, drafts, updates');

// Two labels share the summary and filter but retain distinct weight and cancellation controls.
if(fs.readFileSync(candidate,'utf8').includes('function receiptBeanResolver(')){
 const {draw,c,DB,nodes}=setup(candidate,0,0);
 const name='스무 번째 겨울 블렌드',alias='시즈널 블렌드 겨울 스무 번째 겨울';
 DB.beans=[{name,mms_code:'MMS0571'}];
 DB.mms=[name,name,name,name,alias,'다른원두'].map((bean,i)=>({id:'x'+i,bean,batch:i+1,roast_date:date,in_date:date,stock_kg:i===4?2:26,in_kg:i===4?2:26}));
 c.RCV_BEAN=alias;draw();
 let t=nodes.todayIn.innerHTML;
 assert.equal(c.RCV_BEAN,name);
 assert.equal(t.split('rcvFold(').length-1,1);
 assert.match(t,/5배치<\/span><span>잔량 <b>106<\/b>kg/);
 assert.match(t,/통상보다 작음/);
 for(const raw of [name,alias]){
   for(const fn of ['fixReceivedKgBean','unreceiveAll'])assert.ok(t.includes(fn+"('"+date+"','"+raw+"')"));
 }
 assert.ok(c.rkVisible(DB.mms[4]));
 assert.ok(!c.rkVisible(DB.mms[5]));
 assert.ok(!t.includes('id="rk-x5"'));
 assert.ok(t.includes('id="rk-x4"'));
 console.log('PASS combined receipt history, raw edit and cancellation scopes, low weight alert, draft visibility');
}

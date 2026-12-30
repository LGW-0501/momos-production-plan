'use strict';
// Only fake workers, in-memory LOTs, and stubs from the existing isolated count suites.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
const get=(a,b)=>{const i=html.indexOf(a),j=html.indexOf(b,i+1);assert(i>0&&j>i,a);return html.slice(i,j)};
const fixture=(file,cut)=>new Function('require','process',fs.readFileSync(path.join(__dirname,file),'utf8').split(cut)[0]+'\nreturn fixture;')(require,process);
const stock=fixture('stockChecked.cjs','async function main()');
const yard=fixture('count14.cjs','let pass=0');
const undo=new vm.Script(get('const yardUndoMsg =','/* ★ 필요분 / 여유분'));
const drafts=new vm.Script(get('async function cntFillBook()', 'const CNT_REASONS ='));
const changes={
 worker:c=>c.CURRENT_USER='other', login:c=>c.LOGIN_USER={id:'other'},
 client:c=>c.sb={...c.sb}, day:c=>c.day='2025-02-01', bean:c=>c.cntBean='other',
 input:c=>c.DB.counts[0].kg=2, lot:c=>c.YARD_LOTS[0].left_qty--,book:c=>c.DB.mms[0].stock_kg--,
 ok:()=>{}
};
const failures=[];let count=0;
function eq(name,a,b){count++;if(a!==b)failures.push([name,a,b])}
async function main(){
 for(const action of ['one','all'])for(const reason of ['worker','login','client','day','lot','ok','double','overlap']){
  const {c,calls,done,submit}=yard();
  const normal=c.ask;
  c.ask=async(...args)=>{changes[reason]?.(c);return normal(...args)};
  const original=c.cntPastOk;
  c.cntPastOk=async()=>{changes[reason]?.(c);return original()};
  if(reason==='double'||reason==='overlap')await Promise.all([submit(action),submit(reason==='double'?action:action==='one'?'all':'one')]);else await submit(action);
  const expected= +['ok','double','overlap'].includes(reason);
  eq('CFE '+action+' '+reason,calls.length,expected);
  eq('CFE done '+action+' '+reason,done.length,expected);
 }
 for(const action of ['one','all','stock','fill','clear'])for(const reason of ['worker','login','client','book','day','input','bean','ok']){
  if(action==='stock' && ['day','bean','input'].includes(reason))continue;
  const {c,m,p,requests}=stock();const D=c.today();
  c.putCnt(D,m,6);
  c.renderRoast=()=>{};
  c.mesClearCounts=async a=>{requests.push(a);return {ok:true,removed:1}};
  drafts.runInContext(c);
  c.ask=async()=>{changes[reason](c);if(action==='stock'&&reason==='book')p.cfe--;return true};
  if(action==='one')await c.cntFix('b');
  if(action==='all')await c.cntFixAll();
  if(action==='stock'){c.stockDraftProduct(p,4);await c.applyAllStock();}
  if(action==='clear')await c.cntClear();
  if(action==='fill'){await c.cntFillBook();eq('fill '+reason,c.DB.counts[0].kg,reason==='ok'?10:reason==='input'?2:6);}
  else eq(action+' '+reason,requests.length,+(reason==='ok'));
 }
 {
  const {c,m}=stock(),D=c.today();
  c.putCnt(D,m,6);
  const base=c.rpc;
  c.rpc=async(...args)=>{c.putCnt(D,m,3);return base(...args)};
  await c.cntFix('b');
  eq('newer draft survives',c.beanCountReview(D,m,c.DB.counts[0]).valid(),true);
 }
 for(const stockType of ['batch','negative'])for(const change of ['worker','login','client','ok']){
  const {c,p,requests}=stock();p.cfe=-3;
  c.ask=async()=>{changes[change](c);return 'qa';};
  c.mesRowsDialog=async()=>[['0','qa']];
  if(stockType==='batch')await c.fixBatchQty('b');else await c.negFix('p');
  eq(stockType+' '+change,requests.length,+(change==='ok'));
 }
 for(const reason of ['worker','login','client','ok','duringRead','disconnect']){
  const out={id:'x',batch_id:'b',out_date:'2026-01-02',kind:'dispatch',product_id:'p',lot_id:'l',product_name:'test',qty:4};
  let requests=0,reads=0;
  const c={YARD_OUTS:[out],YARD_OK:true,fmt:String,CURRENT_USER:'test',requireUser:async()=>true,
   ask:async()=>{if(reason==='disconnect')c.sb=null;else changes[reason]?.(c);return true},
   toast:()=>{},errQuiet:()=>{},renderYard(){},renderCount(){},loadYard:async()=>{},tb:x=>x,
   sb:{from:()=>({select:()=>({eq:async()=>{if(++reads===2&&reason==='duringRead')c.CURRENT_USER='other';return {data:[out],count:1}}})})},
   rpc:async()=>{requests++;out.cancelled_at='now';return {ok:true,rows:1}}};
  undo.runInNewContext(c);
  await c.yardUndo('b');
  eq('restore '+reason,requests,+(reason==='ok'));
 }
 console.log({count,failed:failures.length,failures});assert.equal(failures.length,0);
}
main().catch(e=>{console.error(e.stack);process.exitCode=1;});

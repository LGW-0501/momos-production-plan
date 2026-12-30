// Offline test of the UI entry, preview, confirmation and outgoing tally_import payload.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const s=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(start,end='\n'){const i=s.indexOf(start),j=s.indexOf(end,i+start.length);assert(i>=0&&j>i,start);return s.slice(i,j)}
const btn=part('<section class="screen" id="s-grind">','엑셀 업로드 (집계 포함)').match(/onclick="(openPaste\([^)]+\))"/)[1];
const script=new vm.Script([
  part('const numOf ='),part('const beanNrm ='),part('const prodChan ='),
  part('const SHEET_MANUAL =','async function loadSheet('),
  part('function sheetFileKey(','async function mesSheetUpload('),
  part('let pRows = [];','async function renameBeansFromPaste('),
  part('const isAutoCode ='), part('const codeFillList ='),part('const SPEC_RE ='),
  part('const nameKey =','function matchProduct('),part('const PASTE_GROUP =','let pWB ='),
  part('function parseTSV(text)','const bmCell ='),part('function preview(){','const U1_PEND_KEY ='),
  part('const U1_PEND_KEY =','function u1SheetApply('),part('async function u1Send(','async function u1PullRound('),
  part('async function u1TallyApply(','async function u3SheetAttach('),part('async function applyPaste(','\n}')+'\n}',
  part('function mesImportOpt(','function mesChFields('),part('function planEnded(','function planProducts(')
].join('\n'));
const A='2026-12-29',B='2026-12-30',C='2026-12-31';
async function run(what='grind',change=''){
 const els={},$=k=>k==='pQtyCol'?null:els[k]??={value:'',style:{},dataset:{},options:[{value:'tally'}],replaceChildren(){}};
 const requests=[],messages=[],navigated=[],noop=()=>{};
 const p={id:'A',code:'CFE9991',bean:'가상 원두',name:'가상 원두 200g',spec_g:200};
 const ctx={$,P_FILE:{name:'',grid:null},HELP:{},pSheetName:'',fmt:String,xh:String,mesPasteVersion:0,
  DB:{tallies:[],roasters:[],beans:[{name:p.bean,end_date:B}],products:[p]},rpEndOf:()=>'',planEA:{A:11},
  PASTE_CAP:{tally:'order_make'},can:()=>true,tallyCh:'일반',tallyRound:'3차',u1Pend:()=> 'OP',sb:null,
  day:B,gd:A,GRIND_ROUND:change.startsWith('filter')?'2차':'',tallyDay:()=>ctx.day,grindDay:()=>ctx.gd,today:()=>ctx.day,curScreen:()=>what==='grind'?'grind':'plan',
  mesNewSource:noop,mesImportFields:noop,toast:m=>messages.push(m),ask:async(m,o)=>{messages.push(m);
    if(o.title==='저장'&&change==='after')ctx.gd=C;
    if(o.title==='집계 중복 확인'){if(change==='duplicate')ctx.tallyRound='5차';return 'add'}
    return true;},
  rpc:async(name,data)=>{assert.equal(name,'tally_import');requests.push(data);return {ok:true,qty:12}},
  u1PullRound:noop,u1AfterOk:noop,logAudit:noop,renderAll:noop,go:t=>navigated.push(t),render:t=>navigated.push(t),
  tallyProds:()=>[],pDropSet:noop,RT_PENDING:false,pWB:null};
 const c=vm.createContext(ctx);script.runInContext(c);
 if(change==='duplicate')ctx.DB.tallies=[{product_id:'A',date:A,round:'3차',qty:10}];ctx.tallyChOf=()=> '일반';
 vm.runInContext(what==='grind'?btn:'openPaste("'+what+'")',c);
 const start=$('pHelp').textContent;
 $('pText').value='SKU코드\t주문수량\nCFE9991A\t12';ctx.preview();
 const help=$('pHelp').textContent;
 if(change==='midnight')ctx.day=C;if(change==='round')ctx.tallyRound='4차';
 if(change==='filter-edit')ctx.GRIND_ROUND='1차';
 await ctx.applyPaste();
 return {start,help,requests,messages,navigated,plan:ctx.planEA.A};
}
(async()=>{
 const selected=await run('grind','filter');
 assert.equal(selected.requests[0].p_round,'2차');assert(selected.help.includes('2차'));
 assert.equal((await run('grind','filter-edit')).requests.length,0);
 const x=await run();const day=x.requests[0]?.p_date;console.log('분쇄 선택일',A,'생산계획일',B,'전송일',day,'안내',x.start.slice(0,28),'미리보기',x.help.slice(0,28));
 assert.equal(day,A);assert.equal(x.requests[0].p_round,'3차');assert.equal(x.requests[0].p_grind[0].qty,12);assert.equal(x.requests[0].p_lines[0].qty,12);
 assert.equal(x.plan,11);assert(x.navigated.includes('grind'));
 for(const msg of [x.start,x.help,...x.messages]){assert(msg.includes(A)&&msg.includes('3차'),msg)}
 for(const type of ['ship','tally']){
   const r=await run(type);assert.equal(r.requests[0].p_date,B);assert.equal(r.plan,undefined);assert(r.navigated.includes('plan'));
   assert.equal((await run(type,'midnight')).requests.length,0);
 }
 for(const change of ['after','round','duplicate'])assert.equal((await run('grind',change)).requests.length,0,change);
 console.log('PASS grind and plan date isolation, preview, midnight, confirmation, round, duplicate, progress');
})().catch(e=>{console.error(e);process.exitCode=1;});

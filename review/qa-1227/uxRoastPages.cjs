// Local only. Parse the built app, then exercise the display layer against immutable fixtures.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync(process.argv[2]||__dirname+'/../../index.html','utf8');
for(const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)){
  if(m[2].trim()&&!m[1].includes('application/json'))new vm.Script(m[2]);
}
function block(a,b){
  const i=html.indexOf(a),j=html.indexOf(b,i+a.length);
  assert(i>=0&&j>i,'missing '+a);
  return html.slice(i,j);
}
function freeze(x){if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x}
const d='2026-12-30',n='2026-12-31',old='2026-12-29',bean='테스트" <a>',dates=[old,d,n,'2027-01-01','2027-01-02','2027-01-03'];
const plans=freeze([d,n,old].map((date,i)=>({id:i+1,bean,plan_date:date,batches:1,plan_kg:999})));
const lines=freeze([d,n,old].map((date,i)=>({id:i+8,plan_id:i+1,bean,roast_date:date,batch_no:1,kg:[29.5,54,120][i]})));
const mms=freeze([{id:'A',bean:'기존 원두',roast_date:d,batch:1,in_date:d,stock_kg:3.75,in_kg:20,hold:true}]);
const nodes={}; const $=id=>nodes[id]??={dataset:{},innerHTML:''};
const context=vm.createContext({$,today:()=>d,RP_DN:[...'일월화수목금'],console});
const code=[block('const fmt = n =>','\n'),block('const xh = s =>','\n'),block('function incomingLedger(','function incomingNow('),block('function uxRoStrip(','function renderRoast(){')];
assert(html.includes(code[3]));
vm.runInContext('"use strict";\n'+code.join('\n'),context);
const ledger=freeze(context.incomingLedger(plans,lines,mms,d));
context.uxRoInbound(ledger,new Set([2]),new Set([3]),mms,d,d);
const inUi=$('uxRoIn').innerHTML;
for(const v of ['오늘 입고 예정','29.5','54','3.75','부분 입고 1건','입고 확인 필요'])assert(inUi.includes(v),v);
assert(inUi.includes('입고 예정일 경과') && inUi.includes('&lt;a&gt;') && !inUi.includes('<a>'));
assert(!inUi.includes('999')&&!inUi.includes('120')&&!inUi.includes('20<small>'));
context.uxRoInbound({pending:[],warnings:[]},new Set(),new Set(),[],old,d);
assert($('uxRoIn').innerHTML.includes('12/29 입고분 잔량'));
context.uxRoRequest(117,3,155,137,2,1,4);
const reqUi=$('uxRoReq').innerHTML;
for(const v of ['117','155','137','미배정 2행','1종 보류','기기별 배정'])assert(reqUi.includes(v));
const req=freeze({[bean]:{use:[null,17,12],add:[null,2,28.5],held:[null,0,6]}});
const week=context.uxRoWeek(freeze([0,95,24,0,0,0]),req,[{bean}],dates,i=>i===0,[false,false,false,true,false,false],true,{chg:[1]});
for(const v of ['119','30.5','29','6','변경 이력','휴무','지남','원두 찾기','&quot; &lt;a&gt;','width:100%'])assert(week.includes(v),v);
assert(!week.includes('<a>'));
const blank=context.uxRoWeek([0,0,0,0,0,0],{},[],dates,()=>true,[],false,{});
assert(!blank.includes('변경 이력')&&!blank.includes('원두 찾기'));
const fields=week+blank+inUi+reqUi;
assert(!/(NaN|Infinity|undefined|\[object Object\])/.test(fields));
for(const m of fields.matchAll(/ (?:onclick|onchange)="([^"]+)"/g))new vm.Script(m[1]);
for(const m of fields.matchAll(/uxRoJump\('([^']+)'\)/g))assert(html.includes('id="'+m[1]+'"'),'missing '+m[1]);
let target=null;
const row={dataset:{bean},classList:{toggle(k,v){this[k]=v}},scrollIntoView(){target=this;}};
$('rpTbl').querySelectorAll=()=>[row];
context.uxRoFind(bean);assert.equal(target,row);assert(row.classList.uxRoMatch);
context.uxRoFind('');assert(!row.classList.uxRoMatch);
for(const id of ['uxRoIn','uxRoReq','uxRoWeek'])assert.equal(html.split('id="'+id+'"').length,2);
console.log('PASS script parse, immutable actual ledger, partial/expired & stock, request status, weekly totals, escaping, controls, jump destinations, empty states.');

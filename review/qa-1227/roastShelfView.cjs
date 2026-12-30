const fs = require('fs'),vm=require('vm'), assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'test.html','utf8');
const before=process.argv[3]==='--before';
const part=(a,b)=>{const i=html.indexOf(a),j=html.indexOf(b,i+1);assert(i>=0 && j>i,a+' → '+b);return html.slice(i,j)};
const ln=a=>part(a,'\n');
function fixture(){
 const day='2026-12-30',DB={mms:[],products:[],roasting:[],roast_lines:[]},entry=(bean,kg,roast_date=day,batch=1,extra={})=>{const m={id:'M'+(DB.mms.length+1),bean,stock_kg:kg,in_kg:kg,batch,roast_date,...extra}; DB.mms.push(m);return m};
 const req=(bean,kg,d=day,batch_no=8,extras={})=>{const id='P'+DB.roasting.length;DB.roasting.push({id,bean,plan_date:d,batches:1,plan_kg:kg}); DB.roast_lines.push({id:'line'+id,plan_id:id,bean,kg,roast_date:d,batch_no,...extras})};
 const ret={}, table={style:{},querySelector:()=>null,prepend:()=>{},querySelectorAll:()=>[]};
 const ctx={DB, SETTINGS:{},today:()=>day, shelfLife:()=>7, isCostcoProd:p=>p.channel==='COSTCO',PRODS:()=>[],YARD_OK:false,
   ymd:d=>[d.getFullYear(),String(1+d.getMonth()).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-'),
   rpActual:()=>({}),rpEndOf:()=>'', aggDays:(a,b)=>1+(Date.parse(b)-Date.parse(a))/86400000,aggGrpOf:()=>'기타',
   tbl:(id,head,rows,foot)=>Object.assign(ret,{id,head,rows,foot}),$:id=>id==='hsTbl'?table:null,document:{createElement:()=>({})}, console};
 const code=[ln('const fmt ='),ln('const xh ='),ln('const isHeld   ='),ln('const r3 = n =>'),ln('const addDaysStr ='),part('const batchNo = m =>','const batchLabel ='),part('const ageDays =','const batchNo = m =>'),part('function roastDateValid(v)','function orderBatchKey('),part('const mmsDateOK =','const heldAll '),part('function incomingLedger(','function roastIssue('),
 part('const RP_KEY = "roast_plan"','function rpSave('),ln('const rpOff ='),ln('const rpR ='),part('function rpStock(bean)','/* 한 원두의'),part('const RP_USE_KEY =','/* ★ 2026-12-10 채널별 출고 · 로스팅 정기 일정'),
 part('function hsPivotSet(','function renderHoldHist('),part(before?'function stockTopData(':'function stockIncomingHTML(','function stockTopDraw(')].join('\n');
 vm.runInNewContext(code,ctx);
 return {DB,entry,req,ctx,ret,day};
}
const {DB,entry,req,ctx,ret,day}=fixture();
entry('에스쇼콜라',200,day);entry('에스쇼콜라',117,'2026-12-29');entry('에스쇼콜라',12,day,2,{hold:true});
req('에스쇼콜라',60);req('하바나',14);req('프루티봉봉',12);req('내일',20,'2026-12-31');req('지난 일정',89,'2026-12-29');req('미연결',16,day,9,{done:true}); req('미정',28,day,0);req('중복1',8,day,5);req('중복1',12,day,5); req('에스쇼콜라',200,day,1);
const st=JSON.stringify(DB);ctx.holdPivot('에스쇼콜라'); const top=ctx.stockTopHTML();
assert.equal(ctx.stockTopData().okKg,317);assert.equal(ctx.stockTopData().holdKg,12);
const b=fixture(); b.entry('하바나',54,'2026-12-21');b.entry('하바나',12,'2026-12-30',1,{hold:true});
const plan=b.ctx.rpPlan('하바나',[0,0,0,40,0,0,0],'2026-12-27',{},null,null);
if(before){ console.log('baseline expired 54kg: plan.start='+plan.start+' auto[3]='+plan.auto[3]+'; pivot availability label='+ret.head[0].includes('가용'));assert.equal(plan.start,54);assert.equal(plan.auto[3],0); process.exit(0); }
assert.equal(plan.start,0);assert.equal(plan.auto[3],40);assert.equal(plan.dead.length,1);assert.equal(plan.dead[0].kg,54);
assert.match(ret.head[0],/가용 317kg · 총 잔량 329kg/); assert.match(ret.foot,/가용 \(kg\)/);assert.match(ret.foot,/200<\/b><br>212<br>12/);
assert.match(top,/오늘 입고 예정 86kg/); assert.match(top,/에스쇼콜라 60kg · 하바나 14kg · 프루티봉봉 12kg/); assert.match(top,/미확인 건은 합계에서 제외/);assert.match(top,/총 잔량 329kg/); assert.doesNotMatch(top,/내일|지난 일정|중복1/);
assert.equal(JSON.stringify(DB),st);
const p=fixture();p.entry('테스트',11.125,'2026-12-30',2);p.entry('테스트',5.002,'2026-12-30',2);p.entry('테스트',7,'2026-12-21',4);p.entry('테스트',2,null,3);p.entry('테스트',3.006,'2026-12-30',1);p.entry('테스트',5,'2026-12-30',3,{in_date:'2026-12-31'});
const beforePivot=JSON.stringify(p.DB);p.ctx.holdPivot('테스트');const text=p.ret.rows.join('');
assert.match(text,/11.125/);assert.match(text,/5.002/);assert.match(text,/기한 초과/);assert.equal((text.match(/openBatchHist/g)||[]).length,6);
assert.match(p.ret.head[0],/가용 3.006kg · 총 잔량 33.133kg/); assert.match(p.ret.head.join(''),/날짜 확인/);
assert.equal(p.ctx.stockTopData().okKg,3.006);assert.equal(p.ctx.stockTopData().dateCheckKg,23.127);assert.equal(JSON.stringify(p.DB),beforePivot);
assert.equal(ctx.rpLotUseEnd('2026-12-21','기본'),'2026-12-27');assert.equal(ctx.rpLotUseEnd('2026-12-30','기본'),'2027-01-01');assert.equal(ctx.rpLotUseEnd('','기본'),'');
const special=fixture();special.DB.products.push({bean:'코스트코',channel:'COSTCO'});
assert.equal(special.ctx.rpLotUseEnd('2026-12-21','코스트코'),'');assert.equal(special.ctx.rpLotUseEnd('2026-12-30','코스트코'),'2027-01-01');
const short=fixture(); short.ctx.shelfLife=()=>2; short.entry('당일',20,'2026-12-29');
const split=short.ctx.rpPlan('당일',[0,0,0,5,10,0,0],'2026-12-27',{},null,null);
assert.equal(split.start,20);assert.equal(split.auto[3],10);assert.equal(split.alloc[0].from[0].d,'2026-12-29'); assert.notEqual(split.alloc[1].from[0].d,'2026-12-29');
console.log('OK | pending 86kg, held 12kg, total 329, usable 317, all duplicates/history, expiry and Costco, last-day allocation, no inventory mutations');

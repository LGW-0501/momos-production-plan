'use strict';
// Run actual correction / receipt UI functions with synthetic form values and mocked RPC results.
const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
const names=['openEdit','editPreview','saveEdit','mesTell','receiveCheck','fixLog'];
for(const f of ['editLogKg','confirmLogQuantity','editLogWeightNotice','editLogLive']) if(html.includes('function '+f+'('))names.push(f);
const script=new vm.Script(names.map(f=>{
  const m=html.match(new RegExp('^(?:async )?function '+f+'\\([^\\n]*?\\{[\\s\\S]*?^\\}', 'm'));assert(m,f);return m[0];
}).join('\n'));
function fixture(){
  const l={id:'L',product_id:'P',qty_ea:100,input_kg:20.125,leftover_kg:0.125,lot:'A',work_date:'2026-12-27',status:'pending'};
  const p={id:'P',name:'가상 원두',std_g:200},db={logs:[l],orders:[]},calls=[],msgs=[],reply=[];
  const fields=Object.fromEntries(Object.entries({edProd:'P',edQty:'100',edDate:l.work_date,edInput:'20.125',edLeft:'0.125',edMach:'',edWorker:'',edLot:'A',edNote:'',edStd:''}).map(([k,value])=>[k,{value}]));
  for(const k of ['edTitle','edWarn','editDlg']) fields[k]={style:{}};
  for(const k of ['edMach','edWorker']) {const el=fields[k];el.options=[];el.add=o=>el.options.push(o);}
  db.machines=[{name:'리팩'}];
  const ctx={l,p,Option:function(txt,value){this.value=value},statusOf:r=>r.status,PRODS:()=>[p],workersABC:()=>[{name:'가상 작업자'}],fmtDT:()=>'',calls,msgs,reply,DB:db,editId:'L',$:x=>fields[x],fields,prodById:()=>p,stdKg:(p,q)=>p.std_g*q/1000,
    round3:x=>Math.round(Number(x||0)*1000)/1000,fmt:n=>String(Math.round(n*100)/100),toast:m=>msgs.push(m),
    logLive:x=>!x.void_of&&x.status!=='void',AMEND_LABEL:{},ask:async(m,o)=>{msgs.push(m);return o.choices?'accept':true},
    askText:async()=>reply.length?reply.shift():'사유',uid:()=>1,requireUser:async()=>true,
    renderAll(){},closeEdit(){},quickRender(){},
    mesCorrectLog:async a=>{calls.push(['correct',a.new_qty]);return {ok:true,new_log_id:'N'};},
    mesConfirmReceive:async a=>{calls.push(['receive',a.log_id]);return {ok:false,code:'network',message:'연결 오류'};},
    mesAmendLog:async a=>{calls.push(['amend',a.log_id]);return {ok:false,message:'저장 실패'};}};
  script.runInNewContext(ctx,{timeout:1000,contextCodeGeneration:{strings:false,wasm:false}});
  ctx.qty=n=>{fields.edQty.value=String(n);ctx.editPreview()};return ctx;
}
let ok=0,bad=0;
async function check(title,fn){
  const c=fixture();try{await fn(c);ok++}catch(e){bad++;console.log('FAIL',title,e.message.slice(0,130),JSON.stringify(c.calls))}
}
(async()=>{
  await check('투입량 단독 변경은 원실적을 취소하면 안 됨',async c=>{c.fields.edInput.value='22';await c.saveEdit();assert.equal(c.calls.length,0)});
  await check('잔량만 변경 시 완료로 오인하지 않음',async c=>{c.fields.edLeft.value='1';c.fields.edNote.value='수정';await c.saveEdit();assert.equal(c.calls.length,0)});
  await check('정정 수량의 표준 투입량과 잔량 표시',async c=>{c.qty(90);assert.equal(+c.fields.edInput.value,18);assert.equal(+c.fields.edLeft.value,0);await c.saveEdit();assert.deepEqual(c.calls,[['correct',90]]);assert.match(c.msgs.join(' '),/18\s*kg/);});
  await check('수량 원복 시 실측값 보존',async c=>{c.qty(90);c.qty(100);assert.equal(+c.fields.edInput.value,20.125);assert.equal(+c.fields.edLeft.value,.125);await c.saveEdit();assert.equal(c.calls.length,0)});
  await check('1g 단위 미리보기',async c=>{c.p.std_g=201;c.qty(3);await c.saveEdit();assert.match(c.msgs.join(' '),/0\.603\s*kg/)});
  await check('표준 미지정 수량 정정 차단',async c=>{c.p.std_g=0;c.qty(90);await c.saveEdit();assert.equal(c.calls.length,0)});
  await check('정보만 수정하면 재고 변경 없음',async c=>{c.fields.edLot.value='B';await c.saveEdit();assert.deepEqual(c.calls,[['amend','L']])});
  await check('수량 반영 후 LOT 저장 실패',async c=>{c.qty(90);c.fields.edLot.value='B';await c.saveEdit();assert.deepEqual(c.calls,[['correct',90],['amend','N']]);assert.match(c.msgs.at(-1),/저장 실패|저장하지 못|저장 여부/);assert.doesNotMatch(c.msgs.at(-1),/정정 완료/)});
  await check('정정 후 수령 실패',async c=>{c.reply.push('90');await c.receiveCheck('L');assert.deepEqual(c.calls,[['correct',90],['receive','N']]);assert.match(c.msgs.at(-1),/정정|반영/);assert.doesNotMatch(c.msgs.at(-1),/변경되지 않았/)});
  await check('통신 단절 상태에서 미반영 단정 금지',async c=>{await c.mesTell({ok:false,code:'network',message:'연결 실패'},'완료');assert.doesNotMatch(c.msgs.at(-1),/변경되지 않았/);assert.match(c.msgs.at(-1),/확인/)});
  await check('취소된 실적 수령 차단',async c=>{c.l.status='void';c.reply.push('100');await c.receiveCheck('L');assert.equal(c.calls.length,0)});
  await check('확인 창에서 취소된 실적 수령 차단',async c=>{c.askText=async()=>{c.l.voided_at='x';return '100'};await c.receiveCheck('L');assert.equal(c.calls.length,0)});
  await check('실제 수령 0은 수정 요청 가능',async c=>{c.reply.push('0','미수령');c.ask=async()=> 'revision';await c.receiveCheck('L');assert.deepEqual(c.calls,[['receive','L']])});
  await check('동일 수량 승인',async c=>{c.reply.push('100');await c.receiveCheck('L');assert.deepEqual(c.calls,[['receive','L']])});
  await check('기존 작업자·설비 보존',async c=>{
    c.l.worker='이전 작업자';c.l.machine='이전 설비';await c.openEdit('L');
    assert.equal(c.fields.edWorker.value,'이전 작업자');assert.equal(c.fields.edMach.value,'이전 설비');
    assert.equal(c.fields.edWorker.options[0].value,c.l.worker);await c.saveEdit();assert.equal(c.calls.length,0)});
  await check('정정 전 취소',async c=>{c.qty(90);c.ask=async()=>false;await c.saveEdit();assert.equal(c.calls.length,0)});
  await check('확인 중 기준 변경',async c=>{c.qty(90);c.askText=async()=>{c.p.std_g=201;return '입력 오류'};await c.saveEdit();assert.equal(c.calls.length,0)});
  await check('확인 중 원실적 교체',async c=>{c.qty(90);c.askText=async()=>{c.DB.logs=[{...c.l,status:'void'}];return '정정'};await c.saveEdit();assert.equal(c.calls.length,0)});
  await check('수령 조정 승인 완료',async c=>{c.reply.push('90');c.mesConfirmReceive=async a=>{assert.equal(a.log_id,'N');return {ok:true}};await c.receiveCheck('L');assert.deepEqual(c.calls,[['correct',90]]);assert.match(c.msgs.at(-1),/조정 후 승인/)});
  await check('실적 수정요청 처리',async c=>{c.reply.push('90');await c.fixLog('L');assert.deepEqual(c.calls,[['correct',90]])});
  await check('수령 불일치 정정 직전 취소',async c=>{c.reply.push('90');c.ask=async(_,o)=>o.choices?'accept':false;await c.receiveCheck('L');assert.equal(c.calls.length,0)});
  await check('수량과 LOT 정상 정정',async c=>{c.qty(90);c.fields.edLot.value='B';c.mesAmendLog=async a=>{assert.equal(a.log_id,'N');assert.equal(a.changes.lot,'B');return {ok:true}};await c.saveEdit();assert.match(c.msgs.at(-1),/정정 완료/)});
  await check('불명확한 수령 결과',async c=>{await c.mesTell(null,'완료');assert.doesNotMatch(c.msgs.at(-1),/변경되지 않았/)});
  await check('거절된 정정은 후속 처리 금지',async c=>{c.reply.push('90');c.mesCorrectLog=async()=>({ok:false,message:'실적 취소됨'});await c.receiveCheck('L');assert.equal(c.calls.length,0);assert.match(c.msgs.at(-1),/실적 취소됨/)});
  await check('수령 도중 수량 변경',async c=>{c.askText=async()=>{c.l.qty_ea=80;return '100'};await c.receiveCheck('L');assert.equal(c.calls.length,0)});
  await check('규격보다 작은 표준량은 정정 보류',async c=>{c.p.spec_g=1000;c.p.std_g=500;c.qty(90);await c.saveEdit();assert.equal(c.calls.length,0)});
  await check('규격과 일치하는 값은 허용',async c=>{c.p.spec_g=1000;c.p.std_g=1000;c.qty(90);await c.saveEdit();assert.deepEqual(c.calls,[['correct',90]])});
  await check('규격 초과 표준량은 그대로 계산',async c=>{c.p.spec_g=200;c.p.std_g=201;c.qty(90);await c.saveEdit();assert.equal(+c.fields.edInput.value,18.09);assert.deepEqual(c.calls,[['correct',90]])});
  for(const n of ['','-1','2.5','Infinity','NaN'])for(const fn of ['saveEdit','receiveCheck','fixLog']){
    await check(fn+' invalid '+n,async c=>{c.qty(n);c.reply.push(n);await c[fn]('L');assert.equal(c.calls.length,0)});
  }
  console.log(JSON.stringify({ok,bad}));if(bad)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});

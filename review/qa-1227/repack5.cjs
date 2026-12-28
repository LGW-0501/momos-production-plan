'use strict';
// Execute the real floor / supervisor choices with a controlled transport.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
const extract=n=>{
  const a=html.indexOf('async function '+n+'('), b=html.indexOf('\n}',a);
  assert(a>=0 && b>a,n); return html.slice(a,b+2);
};
const script=html.match(/const FIX_ACTIONS = .*?;/)[0]+'\n'+
  html.slice(html.indexOf('const packWaiting ='),html.indexOf('async function resubmitQcFloor('))+
  ['rpc','resubmitQcFloor','resubmitQc','mesResubmitQc'].map(extract).join('\n');
let count=0;
async function check(opt={}){
  const {floor=false,choice='재포장',qty=4,ica=false,mode='ok'}=opt;
  const order={id:'o',qty_done:4,product_id:'p',product_name:'원두'},bag={id:'m'},calls=[],tips=[],notes=[];
  let nonce=0,attempt=0;
  const noop=()=>{};
  const ctx=vm.createContext({requireUser:()=>true,isFloor:()=>floor,ordById:()=>order,qcState:()=>({}),
    CURRENT_USER:'QA',fmt:String,uid:()=>String(++nonce),MES_ERR:(code,message)=>({ok:false,code,message}),
    askText:()=>'',askNum:()=>qty,ask:(msg,o)=>{
      switch(o.title){
        case '반려품 처리':return 'ok';
        case '재검수 요청':return true;
        case '조치 내용':assert(o.choices.some(c=>c.v===choice));return choice;
        case '나머지 처리':return 'scrap';
        default:notes.push(msg);return false;
      }
    },ordIca:()=>ica,bagOfOrder:()=>mode==='missing'?null:bag,matActive:()=>mode!=='inactive',
    setTimeout:fn=>fn(),quickRender:noop,toast:t=>tips.push(t),errQuiet:noop,
    teamOrderWarning:noop,RETRY_SAFE:[],PQC_RPC:['record_repack_with_bag'],UNLOADING:false,BULK_FAST:false,
    pullOrder:noop,pullWhere:noop,pullPqcDay:noop,isNetErr:m=>m==='network',
    sb:{rpc:async (rpc,args)=>{
      calls.push({rpc,args});
      ++attempt;
      if(mode==='unavailable')return {error:{message:'PGRST202 schema cache'}};
      if(mode==='lost'&&attempt<=3)return {error:{message:'network'}};
      if(mode==='incomplete')return {data:{ok:true}};
      return {data:{ok:true,...(rpc==='record_repack_with_bag'?{bag:args.p_qty,bag_ref:'Q1'}:{})}};
    }}
  });
  vm.runInContext(script,ctx);
  const submit=()=>ctx.resubmitQc('o');
  await submit();
  const needs=!ica && qty>0 && /재포장/.test(choice);
  if(mode==='missing'||mode==='inactive'){
    assert.equal(calls.length,0);assert(notes.length);assert.equal(tips.length,0);++count;return;
  }
  assert.equal(calls.length,mode==='lost'?3:1);
  assert(calls.every(c=>c.rpc===(needs?'record_repack_with_bag':'resubmit_qc')));
  const {args}=calls[0]; assert.equal(args.p_qty,qty);
  if(needs){
    assert.equal(args.p_action,'resubmit');assert.equal(args.p_order_id,'o');
    assert.equal(args.p_details.expected_qty,4);
    if(qty<4)assert.equal(args.p_details.rest_action,'scrap');
  }
  if(mode!=='ok'){
    assert.equal(tips.length,0);assert(notes.length);
    if(mode==='lost'){
      await submit();assert.equal(calls.length,4);
      assert.equal(new Set(calls.map(c=>c.args.p_idempotency)).size,1);
      assert(tips.some(t=>t.includes('봉투 4장')));
      await submit();assert.notEqual(calls[4].args.p_idempotency,args.p_idempotency);
    }
  }else{
    assert(tips.length);assert.equal(tips.some(t=>t.includes('봉투 '+qty+'장')),needs);
  }
  ++count;
}
(async()=>{
  for(const floor of [true,false]){
    for(const mode of ['ok','missing','inactive','incomplete','unavailable','lost'])await check({floor,mode});
    await check({floor,ica:true});
  }
  for(const choice of ['재실링','라벨 교체','이물 제거 후 재포장','이상 없음 — 재확인만'])await check({choice});
  for(const qty of [0,2])await check({qty});
  console.log('PASS',count,'floor and manager actions including retries, zero and partial quantities');
})().catch(err=>{console.error(err);process.exitCode=1});

'use strict';
// node reversal.cjs path/to/index.html — in-memory orders and ledger only, no server calls.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
const functions=['finishWorkLocal','planCovered','localTx','putMove','pushEvent','idemHit','idemPut','consumeBeans','consumeMaterials','returnBeans','returnMaterials','addProductStock','mesRejectQcPartial','mesCloseRejected','mesVoidLog','mesCorrectLog','mesDeleteRejected','mesShipOrder','mesUnshipOrder'];
if(html.includes('function reversalCheck('))functions.push('reversalCheck');
functions.push("qtyFlag","qcPartialHold");
const code=functions.map(fn=>{
  const m=html.match(new RegExp('^(?:async )?function '+fn+'\\([^\\n]*?\\{[\\s\\S]*?^\\}', 'm'));
  assert(m,fn);return m[0];
}).join('\n');
const section=(a,b)=>{const i=html.indexOf(a),j=html.indexOf(b,i);assert(i>=0 && j>i);return html.slice(i,j)};
const script=new vm.Script([code,section('const UNS_PFX =','const unsCanShow ='),section('const planMadeValid =','const tallyLeft ='),
  section('function qcWaitMap()', 'const qcWaitLine ='),
  'Object.assign(globalThis,{planMadeValid,madeQty,qcWaitQty})'].join('\n')),day='2026-12-27',created=day+'T05:00:00Z',at=day+'T06:00:00Z';
function fixture(){
  const p={id:'p',name:'가상 원두 1kg',bean:'가상',cfe:100};
  const o={id:'o',product_id:'p',qty_done:100,qty_plan:100,log_id:'l',work_date:day,status:'생산완료'};
  const l={id:'l',product_id:'p',order_id:'o',qty_ea:100,input_kg:100,created_at:created,status:'pending',work_date:day};
  const lot={id:'lot',stock_kg:20,roast_date:day},bag={id:'bag',stock:30,kind:'봉투'};
  const DB={audit:[],products:[p],orders:[o],logs:[l],mms:[lot],materials:[bag],material_moves:[],material_tasks:[],
    consumptions:[{log_id:'l',mms_id:'lot',used_kg:100}],qc_rejections:[],shipments:[],pqc:[],idempotency_keys:[],order_events:[],
    stock_moves:[{id:'f',kind:'완제품',product_id:'p',qty:100,ref_type:'log',ref_id:'l'},
      {id:'b',kind:'원두',mms_id:'lot',qty:-100,ref_type:'log',ref_id:'l'},
      {id:'m',kind:'부자재',material_id:'bag',qty:-100,ref_type:'log',ref_id:'l'}]};
  let id=0;const calls=[],noop=()=>{};
  const c={DB,p,o,l,calls,SETTINGS:{},sb:null,save:noop,logAudit:noop,errQuiet:noop,CURRENT_USER:'qa',nowISO:()=>at,today:()=>day,fmt:String,uid:()=>String(++id),
    bagShortDirect:()=>[],ordLotCheck:()=>({ok:true}),makeSerial:()=>'QA',ordLabel:()=>null,inputKgFor:(_,qty)=>qty,
    orderWorkMinutes:()=>0,flushSaves:noop,logLive:l=>l.status!=='void'&&!l.voided_at&&!l.void_of,
    prodChan:()=> '일반',ordShipCh:o=>o.channel||'일반',swChOff:()=>false,tallyByCh:()=>({'일반':100}),
    MES_ERR:(code,message)=>({ok:false,code,message}),ordById:i=>DB.orders.find(x=>x.id===i),prodById:i=>DB.products.find(x=>x.id===i),
    matById:i=>DB.materials.find(x=>x.id===i),pSnap:()=>({}),freeBatches:()=>[lot],consLive:x=>!x.cancelled_at,daysLeft:()=>4,batchParts:()=>[],
    batchLabel:()=>day,batchFull:()=>day,consumeAtOf:()=>'production',unitOf:()=>'EA',labelById:()=>null,isFullPack:()=>false,
    bomOf:()=>[{material_id:'bag',qty:1}],stdKg:(_,n)=>n,qcHoldQty:()=>0,smSum:fn=>DB.stock_moves.filter(fn).reduce((s,m)=>s+m.qty,0),
    rpc:async(name,args,local)=>{calls.push(name);return await local();},
    inventory:()=>[p.cfe,lot.stock_kg,bag.stock],
    reject:()=>{o.status='생산중';DB.qc_rejections.push({order_id:o.id,log_id:l.id,resolved:false});},
    split:async(scrap=false)=>{
      const r=await c.mesRejectQcPartial({order_id:o.id,qty:20,reason:'QA',idem:'split'});assert.equal(r.ok,true);
      if(scrap){const x=await c.mesCloseRejected({order_id:r.child_id,action:'scrap',idem:'scrap'});assert.equal(x.ok,true);}
      assert.deepEqual(c.inventory(),[scrap?80:100,20,30]);return r.child_id;
    }};
  script.runInNewContext(c,{timeout:1000,contextCodeGeneration:{strings:false,wasm:false}});return c;
}
const args=(idem='req')=>({log_id:'l',order_id:'o',reason:'QA',new_qty:90,idem});
const cancel='mesVoidLog',redo='mesDeleteRejected',correct='mesCorrectLog';
let ok=0,bad=0;
async function test(name,fn){
  const c=fixture();
  try {await fn(c);ok++;console.log('PASS',name);}
  catch(e){bad++;console.log('FAIL',name,e.message.split('\n')[0],JSON.stringify({stock:c.inventory(),calls:c.calls}));}
}
async function blocked(c,fn=cancel,a=args()){
  const before=JSON.stringify(c.DB),n=c.calls.length;
  const r=await c[fn](a);
  assert.equal(r?.code,'reversal_conflict','expected reversal_conflict, got '+JSON.stringify(r));
  assert.equal(c.calls.length,n);assert.equal(JSON.stringify(c.DB),before);
}
(async()=>{
  for (const state of ['uns','confirm','split']) await test('부분 반려 전 확인 '+state,async c=>{
    if(state==='uns')c.SETTINGS['uns.o']={qty:1};
    if(state==='confirm')c.DB.order_events.push({order_id:'o',event:'qc_qty_diff',note:'{"received":97}'});
    if(state==='split')c.o.ship_split=[{ch:'네이버',qty:60},{ch:'컬리',qty:40}];
    const before=JSON.stringify(c.DB);
    const r=await c.mesRejectQcPartial({order_id:'o',qty:20,reason:'QA',idem:'ambiguous'});
    assert.equal(r.ok,false);assert.equal(r.code,'split_limit');
    assert.equal(JSON.stringify(c.DB),before);assert.equal(c.calls.length,0);
  });
  for(const manual of [true,false])for(const fn of [cancel,correct]){
    await test((manual?'수기 ':'일반 ')+fn,async c=>{
      if(manual){c.DB.orders=[];c.l.order_id=null;c.l.source='manual';}
      const r=await c[fn](args());assert.equal(r.ok,true);
      assert.deepEqual(c.inventory(),fn===cancel?[0,120,130]:[90,30,40]);
      assert.equal(c.DB.logs.filter(x=>x.void_of==='l').length,1);
      if(fn===correct){assert.equal(c.DB.logs.find(x=>x.id===r.new_log_id).corrects,'l');if(!manual)assert.equal(c.o.qty_done,90);}
    });
  }
  await test('정상 반려 재생산',async c=>{c.reject();const r=await c[redo](args());assert.equal(r.ok,true);assert.equal(c.o.status,'대기');assert.equal(c.o.qty_done,0);assert.deepEqual(c.inventory(),[0,120,130]);});
  for(const fn of [cancel,correct,redo]){
    await test('재시도 중복 수불 차단 '+fn,async c=>{
      if(fn===redo)c.reject();
      const r=await c[fn](args());assert.equal(r.ok,true);const before=JSON.stringify(c.DB);
      const replay=await c[fn](args());assert(replay.ok||replay.code==='reversal_conflict');assert.equal(JSON.stringify(c.DB),before);
      const again=await c[fn](args('second'));assert.equal(again.ok,false);assert.equal(JSON.stringify(c.DB),before);
    });
    for(const scrap of [false,true])await test((scrap?'분할 후 20개 폐기 ':'분할 후 반려 중 ')+fn,async c=>{
      await c.split(scrap);if(fn===redo)c.reject();await blocked(c,fn);
    });
    await test('선차감 '+fn,async c=>{
      if(fn===redo)c.reject();c.DB.stock_moves.push({kind:'완제품',ref_type:'order',ref_id:'o',at,qty:-20});c.p.cfe=80;await blocked(c,fn);
    });
  }
  await test('반려 전량 폐기 후 취소',async c=>{c.reject();const x=await c.mesCloseRejected({order_id:'o',action:'scrap',idem:'scrap'});assert.equal(x.ok,true);assert.equal(c.p.cfe,0);await blocked(c);});
  await test('원실적보다 앞선 차감은 별도',async c=>{c.DB.stock_moves.push({kind:'완제품',ref_type:'order',ref_id:'o',qty:-1,at:day+'T04:00:00Z'});assert.equal((await c[cancel](args())).ok,true);});
  await test('출고 중 취소 차단',async c=>{c.o.status='검수완료';assert.equal((await c.mesShipOrder(args('ship'))).ok,true);assert.equal(c.p.cfe,0);await blocked(c);});
  await test('출고 취소 후 정상 실적 취소',async c=>{
    c.o.status='검수완료';assert.equal((await c.mesShipOrder(args('ship'))).ok,true);assert.equal((await c.mesUnshipOrder(args('undo'))).ok,true);
    assert.equal(c.p.cfe,100);assert.equal((await c[cancel](args())).ok,true);assert.deepEqual(c.inventory(),[0,120,130]);
  });
  for(const [name,setup] of [
    ['미취소 출고 이력',c=>c.DB.shipments.push({order_id:'o'})],
    ['지시 누락',c=>c.DB.orders=[]],['실적 누락',c=>c.DB.logs=[]],['품목 불일치',c=>c.o.product_id='other'],
    ['지시 수량 불일치',c=>c.o.qty_done=80],['지시 수량 누락',c=>c.o.qty_done=null],
    ['폐기 상태',c=>c.o.status='폐기'],['자식 지시만 조회',c=>c.o.split_from='other'],
    ['이미 취소된 실적',c=>c.l.voided_at=at],['취소분개 자체',c=>c.l.void_of='other'],
    ['취소 이력만 조회',c=>c.DB.logs.push({id:'v',void_of:'l'})],['다른 실적 지시',c=>c.o.log_id='other']
  ])await test(name,async c=>{setup(c);await blocked(c);});
  const producedAgain=async c=>{
    c.reject();assert.equal((await c.mesDeleteRejected(args('return-first'))).ok,true);
    assert.equal(c.madeQty('p',day),0);assert.equal(c.o.log_id,null);
    const a={order_id:'o',good:80,ng:0,idem:'second-prod'};
    const result=c.finishWorkLocal(a);assert.equal(result.ok,true,JSON.stringify(result));
    assert.ok(c.o.log_id && c.o.log_id!=='l');assert.match(c.o.note,/반려 삭제/);
    assert.equal(c.finishWorkLocal(a).replayed,true);assert.deepEqual(c.inventory(),[80,40,50]);
  };
  await test('재생산 완료 실적 80개만 한 번 차감',async c=>{await producedAgain(c);assert.equal(c.madeQty('p',day),80);assert.equal(c.madeQty('p','2026-12-28'),0)});
  await test('재생산 후 100개 주문의 잔여 20개',async c=>{await producedAgain(c);const x=c.planCovered(c.p,day,{},0);assert.equal(x.tally-x.made,20)});
  await test('재생산분 검수 전 80개 분리',async c=>{await producedAgain(c);assert.equal(c.qcWaitQty('p'),80)});
  for(const st of ['검수완료','출고완료'])await test('재생산 후 '+st,async c=>{await producedAgain(c);c.o.status=st;assert.equal(c.qcWaitQty('p'),0);assert.equal(c.madeQty('p',day),80)});
  await test('재생산 후 다른 채널분 일반 차감 금지',async c=>{await producedAgain(c);c.o.channel='네이버';assert.equal(c.planCovered(c.p,day,{},0).made,0)});
  await test('재생산 후 재취소',async c=>{await producedAgain(c);const r=await c.mesVoidLog({log_id:c.o.log_id,idem:'again',reason:'qa'});assert.equal(r.ok,true);assert.equal(c.madeQty('p',day),0)});
  for (const [name,alter] of [
    ['폐기',c=>c.o.status='폐기'],['대기',c=>c.o.status='대기'],['실적 미연결',c=>c.o.log_id=null],
    ['이전 취소분',c=>c.o.log_id='l'],['다른 품목',c=>c.DB.logs.at(-1).product_id='different'],
    ['구형 삭제 메모',c=>c.o.note='[반려 삭제] 이전 삭제 건']
  ]) await test('재생산 제외 '+name,async c=>{await producedAgain(c);alter(c);assert.equal(c.madeQty('p',day),0);assert.equal(c.qcWaitQty('p'),0)});
  await test('재생산 80개 중 20개 부분 반려 후 폐기',async c=>{
    await producedAgain(c);const result=await c.mesRejectQcPartial({order_id:'o',qty:20,reason:'QA',idem:'split2'});
    assert.equal(result.ok,true);
    const closed=await c.mesCloseRejected({order_id:result.child_id,action:'scrap',idem:'scrap2'});
    assert.equal(closed.ok,true);assert.equal(c.p.cfe,60);assert.equal(c.madeQty('p',day),60);
    assert.equal(c.planCovered(c.p,day,{},0).made,60);
  });
  await test('재생산 중복 주문 차감 상한',async c=>{await producedAgain(c);assert.equal(c.planCovered(c.p,day,{'일반':40},0).made,60)});
  await test('재생산 로그 없는 경우 임의 계산 금지',async c=>{await producedAgain(c);c.DB.logs=[];assert.equal(c.madeQty('p',day),0)});
  await test('재생산 로그와 다른 지시 혼선 금지',async c=>{await producedAgain(c);c.DB.logs.at(-1).order_id='x';assert.equal(c.madeQty('p',day),0)});
  await test('재생산 수량 초과 제외',async c=>{await producedAgain(c);c.o.qty_done=81;assert.equal(c.madeQty('p',day),0)});
  await test('정상 기생산 계산 유지',async c=>{assert.equal(c.madeQty('p',day),100);assert.equal(c.qcWaitQty('p'),100)});
  console.log(JSON.stringify({guard:functions.includes('reversalCheck'),ok,bad}));if(bad)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});

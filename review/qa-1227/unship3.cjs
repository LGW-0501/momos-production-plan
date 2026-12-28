'use strict';
// node unship3.cjs path/to/index.html — in-memory ledger and mocked RPC, no network.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
const names=['localTx','idemHit','idemPut','putMove','pushEvent','addProductStock','mesShipOrder','mesUnshipOrder','mesShipDirect','mesCancelShipment','yardUndo','yardMark','mesLotOut','shipBackReview','shipBack'];
const code=names.map(fn=>{
  const m=html.match(new RegExp('^(?:async )?function '+fn+'\\([^\\n]*?\\{[\\s\\S]*?^\\}', 'm'));
  assert(m,fn);return m[0];
}).join('\n');
const script=new vm.Script([code,html.slice(html.indexOf('function yardLocalIn(o){'),html.indexOf('function yardTakeLocal(')),html.match(/^const shipBackBusy = .*$/m)?.[0]||''].join('\n'));
const day='2026-12-27',noop=()=>{};
function fixture(){
  const p={id:'p',name:'QA',cfe:100},o={id:'o',product_id:'p',qty_done:100,status:'검수완료',serial:'QA',work_date:day};
  const DB={products:[p],orders:[o],shipments:[],stock_moves:[{kind:'완제품',product_id:'p',qty:100}],order_events:[],idempotency_keys:[]};
  let id=0;
  const c={p,o,DB,YARD_LOTS:[],YARD_OUTS:[],YARD_OK:true,sb:null,calls:[],reload:0,save:noop,logAudit:noop,fmt:String,uid:()=>String(++id),
    nowISO:()=>day,today:()=>day,mfgDateOf:()=>day,CURRENT_USER:'QA',MES_ERR:(code,message)=>({ok:false,code,message}),ask:async()=>true,askText:async()=>'사유',
    requireUser:async()=>true,renderYard:noop,renderCount:noop,quickRender:noop,toast:noop,mesTell:noop,errQuiet:noop,loadYard:async()=>{c.reload++},round3:x=>x,
    pSnap:()=>({}),smSum:f=>DB.stock_moves.filter(f).reduce((s,m)=>s+m.qty,0),qcHoldQty:()=>0,ordById:i=>DB.orders.find(x=>x.id===i),prodById:i=>DB.products.find(x=>x.id===i),
    rpc:async(name,args,local)=>{c.calls.push(name);return c.sb ? {ok:!c.deny}:local();},
    tb:t=>t, pullOrder:noop,pullWhere:noop,
    remote:()=>{c.sb={from:()=>({select:()=>({eq:async()=>({data:[{...o}]})})})};},
    ship:async(idem='s')=>{assert((await c.mesShipOrder({order_id:o.id,idem})).ok);c.yardLocalIn(o);assert.equal(p.cfe,0);assert.equal(c.YARD_LOTS.length,1);},
    out:(qty,kind='dispatch',i=0)=>c.mesLotOut({lot_id:c.YARD_LOTS[i].id,qty,kind,date:day,
      expected_left:Number(c.YARD_LOTS[i].left_qty),is_buf:!!c.YARD_LOTS[i].is_buf,shipment_id:c.YARD_LOTS[i].shipment_id||null}),
    undo:()=>c.mesUnshipOrder({order_id:o.id,reason:'QA',idem:'u'}),
    cancel:()=>c.mesCancelShipment({shipment_id:DB.shipments[0].id,reason:'QA',idem:'d'}),
    snapshot:()=>JSON.stringify([DB,c.YARD_LOTS,c.YARD_OUTS])};
  script.runInNewContext(c,{timeout:1500,contextCodeGeneration:{strings:false,wasm:false}});return c;
}
let ok=0,bad=0;
async function test(name,fn,ship=true){
  const c=fixture();
  try{if(ship)await c.ship();await fn(c);console.log('PASS',name);ok++;}
  catch(e){console.log('FAIL',name,e.message.split('\n')[0],c.p.cfe,c.YARD_LOTS.length,c.calls);bad++;}
}
async function blocked(c,fn=c.undo){const b=c.snapshot();assert.equal((await fn()).ok,false);assert.equal(c.snapshot(),b);}
async function restored(c){
  assert((await c.undo()).ok);assert.equal(c.p.cfe,100);assert.equal(c.smSum(()=>true),100);assert.equal(c.o.status,'검수완료');
  assert(!c.YARD_LOTS.some(l=>l.order_id===c.o.id));const s=c.snapshot();assert((await c.undo()).ok);assert.equal(c.snapshot(),s);
}
(async()=>{
  for(const kind of ['dispatch','use','count'])for(const n of [10,100]){
    await test(kind+' '+n+' 차감 중 취소 금지',async c=>{assert((await c.out(n,kind)).ok);await blocked(c);});
    if(kind==='count'){
      await test(kind+' '+n+' 실사 감소는 출고 복원 금지',async c=>{
        const r=await c.out(n,kind);assert(r.ok);const before=c.snapshot();await c.yardUndo(r.batch_id);
        assert.equal(c.snapshot(),before);assert(!c.calls.includes('cfe_dispatch_undo_safe'));await blocked(c);
      });
      continue;
    }
    await test(kind+' '+n+' 되돌린 뒤 정상 취소와 재시도',async c=>{const r=await c.out(n,kind);assert(r.ok);await c.yardUndo(r.batch_id);await restored(c);});
  }
  await test('지시 출고 직접 취소 금지',c=>blocked(c,c.cancel));
  await test('직출고 정상 취소와 재시도',async c=>{assert((await c.mesShipDirect({channel:'일반',lines:[{product_id:'p',qty:20}],idem:'direct'})).ok);
    assert.equal(c.p.cfe,80);assert((await c.cancel()).ok);assert((await c.cancel()).ok);assert.equal(c.p.cfe,100);assert.equal(c.smSum(()=>true),100);},false);
  await test('분할 뒤 부분 소진',async c=>{await c.yardMark(c.YARD_LOTS[0].id,20,true);assert((await c.out(10,'use',1)).ok);await blocked(c);});
  await test('분할 취소시 타 지시 유지',async c=>{await c.yardMark(c.YARD_LOTS[0].id,20,true);c.YARD_LOTS.push({id:'other',order_id:'other',left_qty:2});await restored(c);assert.equal(c.YARD_LOTS.length,1);});
  await test('정상 취소 후 재출고',async c=>{await restored(c);await c.ship('new');});
  await test('입고 반복',async c=>{c.yardLocalIn(c.o);assert.equal(c.YARD_LOTS.length,1);});
  await test('출고 없음',c=>{c.DB.shipments=[];return blocked(c);});
  await test('모두 취소됨',c=>{c.DB.shipments[0].cancelled_at=day;return blocked(c);});
  await test('출고 중복',c=>{c.DB.shipments.push({...c.DB.shipments[0],id:'more'});return blocked(c);});
  await test('수량 불일치',c=>{c.o.qty_done=90;return blocked(c);});
  await test('품목 불일치',c=>{c.DB.shipments[0].product_id='wrong';return blocked(c);});
  await test('연결된 출고장 묶음 누락',c=>{c.YARD_LOTS=[];return blocked(c);});
  await test('잔량만 맞고 차감 미취소',async c=>{await c.out(10);c.YARD_LOTS[0].left_qty=100;await blocked(c);});
  await test('서버 판정, 중복 클릭과 재조회',async c=>{c.remote();c.YARD_LOTS[0].left_qty=0;c.calls.length=0;
    await Promise.all([c.shipBack('o'),c.shipBack('o')]);assert.deepEqual(c.calls,['unship_order']);assert.equal(c.reload,1);});
  await test('서버 거절 및 재시도',async c=>{c.remote();c.deny=true;await c.shipBack('o');assert.equal(c.reload,0);c.deny=false;await c.shipBack('o');assert.equal(c.reload,1);});
  await test('사유 입력 중 지시 변경',async c=>{c.askText=async()=>{c.o.qty_done=90;return 'QA';};await c.shipBack('o');assert(!c.calls.includes('unship_order'));});
  console.log({ok,bad});if(bad)process.exitCode=1;
})();

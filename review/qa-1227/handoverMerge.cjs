'use strict';
// node review/qa-1227/handoverMerge.cjs index.html
// 실제 화면 코드에서 인수/이월 함수를 추출한다. 기록과 서버 응답은 메모리에만 둔다.
const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(start,end){
  const i=html.indexOf(start), j=html.indexOf(end,i+start.length);
  assert(i>=0&&j>i,start); return html.slice(i,j);
}
function fn(name){
  const hit=html.match(new RegExp('^(?:async )?function '+name+'\\([^\\n]*\\{[\\s\\S]*?^\\}', 'm'));
  assert(hit,name);return hit[0];
}
const source=[
  part('const shortOfCode =','/* 배치 객체 목록'),part('const batchFull  =','const batchLabel ='),
  part('const mmsDateOK =','// 동일 원두'),part('function handMergeTargets(','/* [생산 시작] 때의 확인 창'),
  ...['batchParts','orderBatchKey','exactOrderLot','datedBatchAvailable','carryGeneration','readCarryRows',
      'checkCarryResult','carryBatchKg','handoverAsk','handoverApply'].map(fn)
].join('\n');
const date='2026-12-31',bean='에스쇼콜라';
function scenario(online=false){
  const o={id:'order',order_no:'QA',product_id:'bean',status:'대기',machine:'ICA',qty_plan:162,
    work_date:date,serial:'261231-1416',serial_full:'2026-12-31-14 + 2026-12-31-15 + 2026-12-31-16',
    batch_plan:'MMS0001-26123114 54.04kg + MMS0001-26123115 54kg + MMS0001-26123116 53.96kg',lot:'QA-LOT'};
  const lot=(batch,stock_kg)=>({id:'b'+batch,batch,bean,roast_date:date,in_date:date,stock_kg});
  const from=lot(13,9.26), a=lot(14,54.04), to=lot(15,54),z=lot(16,54.15),second=lot(12,2);
  const db={orders:[o],mms:[from,a,to,z,second],adjust:[],stock_moves:[]};
  const calls=[],alerts=[],errors=[],holds={};
  let id=0;
  const ctx={
    DB:db,sb:null,LOGIN_USER:{id:'user'},CURRENT_USER:'QA',HAND_MEMO:{},SAO_IX:{},
    today:()=>date,nowISO:()=>date+'T10:00:00Z',uid:()=>String(++id),cuID:Boolean,save:()=>{},
    prodById:()=>({bean}),ordById:k=>db.orders.find(v=>v.id===k),batchHolds:()=>holds,
    batchShort:m=>'31'+m.batch,batchLabel:m=>'MMS0001-261231'+m.batch,roastDateValid:v=>!!Date.parse(v),
    daysLeftOn:d=>d===date?3:-1,canUse:m=>!m.hold&&m.stock_kg>0,r3h:x=>Math.round(x*1000)/1000,
    cuKg:String,fmt:String,toast:()=>{},ask:m=>alerts.push(m),errQuiet:e=>errors.push(e),
    tb:t=>t,pullWhere:()=>{},rtApply:()=>{},logAudit:()=>{},handKept:()=>false,handoverList:()=>[from],
    rpc:async (name,params,local)=>{calls.push([name,params]);return local();},
    mesHandDiff:p=>{calls.push(['diff',p]);return {ok:true};},
    mesHandMark:p=>{calls.push([p.action,p]);if(p.action==='use')o.batch_plan=p.part+' + '+o.batch_plan;return {ok:true};}
  };
  // 같은 요청의 서버 조회 시점만 별도로 조작할 수 있게 한다.
  ctx.read=table=>structuredClone(db[table]);
  if(online)ctx.sb={from:t=>({select:()=>({in:(col,ids)=>({data:ctx.read(t).filter(x=>ids.includes(x[col]))})})})};
  vm.runInNewContext(source,ctx);
  const choose=(m=from,target=to)=>({act:'merge',ok:true,targetId:target.id,target:{...target},m:{...m},
    sourceStamp:ctx.handLotStamp(m),orderStamp:ctx.handOrderStamp(o),worker:ctx.CURRENT_USER,client:ctx.sb,account:ctx.LOGIN_USER});
  ctx.handoverDialog=()=>({[from.id]:choose()});
  return {db,o,from,a,to,z,second,calls,alerts,errors,holds,ctx,choose};
}
(async()=>{
  for(const online of [false,true]){
    const {o,ctx,from,to,a,z,db,calls,alerts,errors}=scenario(online);
    assert.deepEqual(Array.from(ctx.handMergeTargets(o),m=>m.id),[a.id,to.id,z.id]);
    const selected=await ctx.handoverAsk(o);
    assert.equal(selected.length,1);assert.equal(calls.length,0);
    o.status='생산중';const before=structuredClone(o);
    await ctx.handoverApply(o,selected);
    assert.deepEqual(errors,[]);assert.deepEqual(alerts,[]);assert.deepEqual(o,before);
    assert.deepEqual(calls.map(x=>x[0]),['carry_batch_kg']);
    const p=calls[0][1];assert.deepEqual([p.p_from,p.p_to,p.p_kg],[from.id,to.id,9.26]);
    assert.deepEqual([from.stock_kg,a.stock_kg,to.stock_kg,z.stock_kg],[0,54.04,63.26,54.15]);
    assert.deepEqual(db.stock_moves.map(m=>m.qty),[-9.26,9.26]);
    assert.deepEqual(db.adjust.map(m=>m.ref_id),[from.id,to.id]);
    await ctx.handoverApply(o,selected);
    assert.equal(calls.length,1,'no replay');assert.equal(alerts.length,1);
  }
  const changes=[
    x=>x.db.mms.splice(2,1),x=>x.to.stock_kg--,x=>x.from.stock_kg++,x=>x.to.hold=true,x=>x.to.bean='다른 원두',
    x=>x.to.roast_date='2026-10-31',x=>x.db.mms.push({...x.to,id:'duplicate'}),x=>x.o.batch_plan+=' + unreadable',
    x=>x.o.serial_full='',x=>x.o.status='생산완료',x=>x.holds[x.from.id]=[{}],x=>x.ctx.CURRENT_USER='changed',
    x=>x.ctx.LOGIN_USER={id:'other'},x=>x.selected.ok=false,x=>x.selected.targetId=x.a.id,x=>x.selected.target=null,
    x=>x.ctx.read=t=>t==='mms'?[x.from,{...x.to,stock_kg:53}]:x.db[t],
    x=>x.ctx.read=t=>t==='orders'?[{...x.o,qty_plan:1}]:x.db[t],
    x=>x.ctx.read=t=>t==='mms'?[]:x.db[t]
  ];
  for(const change of changes){
    const x=scenario(true);x.selected=x.choose();x.o.status='생산중';change(x);
    const before=structuredClone(x.db);
    await x.ctx.handoverApply(x.o,[x.selected]);
    assert.deepEqual(x.errors,[],String(change));assert.deepEqual(x.calls,[],String(change));
    assert.equal(x.alerts.length,1,String(change));assert.deepEqual(x.db,before);
  }
  {
    const x=scenario();const s=x.choose();x.ctx.handoverDialog=()=>({[x.from.id]:s});x.to.hold=true;
    assert.equal(await x.ctx.handoverAsk(x.o),null);
    x.o.batch_plan='MMS0001-26123114 54.04kg + MMS0001-26123116 53.96kg';
    x.o.serial_full='2026-12-31-14 + 2026-12-31-16';x.to.hold=false;
    assert.deepEqual(Array.from(x.ctx.handMergeTargets(x.o),m=>m.id),['b14','b16']);
    x.o.batch_plan+=' + unreadable';assert.equal(x.ctx.handMergeTargets(x.o).length,0);
  }
  {
    const x=scenario();x.o.batch_plan='MMS0001-26123115 54kg';x.o.serial_full='2026-12-31-15';x.o.serial='3115';
    const selected=[x.choose(),x.choose(x.second)];x.o.status='생산중';
    await x.ctx.handoverApply(x.o,selected);
    assert.deepEqual(x.alerts,[]);assert.equal(x.to.stock_kg,65.26);
    assert.equal(x.from.stock_kg+x.second.stock_kg,0);
  }
  {
    const x=scenario(true);const sel=[{...x.choose(x.second),act:'use'},x.choose()];x.o.status='생산중';
    await x.ctx.handoverApply(x.o,sel);
    assert.deepEqual(x.calls.map(x=>x[0]),['carry_batch_kg','use']);assert.deepEqual(x.alerts,[]);
  }
  {
    const x=scenario();x.o.status='생산중';
    await x.ctx.handoverApply(x.o,[{...x.choose(),act:'part',real:'9.25',diff:'loss'},{...x.choose(x.second),act:'keep'}]);
    assert.deepEqual(x.calls.map(([k,p])=>[k,p.kg]),[['diff',.01],['use',9.25],['keep',2]]);
  }
  {
    const x=scenario();const sel=[{...x.choose(x.second),act:'none',diff:'loss'},x.choose()];
    x.o.status='생산중';x.second.stock_kg=8;
    await x.ctx.handoverApply(x.o,sel);
    assert.deepEqual(x.calls.map(x=>x[0]),['carry_batch_kg']);assert.equal(x.alerts.length,1);
  }
  console.log('PASS handover merge, local and simulated server, '+changes.length+' stale/invalid cases, mixed handover');
})().catch(e=>{console.error(e);process.exitCode=1;});

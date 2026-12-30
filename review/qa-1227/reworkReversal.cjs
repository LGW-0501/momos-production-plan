'use strict';
// Execute application handlers only with a synthetic ledger. No external I/O.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
const code=['reversalCheck','mesVoidLog','mesCorrectLog','mesUndoRework','localTx','addProductStock','putMove','idemHit','idemPut','returnBeans','returnMaterials'].map(n=>{
  const m=html.match(new RegExp('^(?:async )?function '+n+'\\([^\\n]*?\\{[\\s\\S]*?^\\}', 'm'));assert(m,n);return m[0];
}).join('\n');
function fixture(){
  const day='2026-12-31',input={id:'in',product_id:'A',qty_ea:40},output={id:'out',product_id:'B',qty_ea:10,rework:true,source:'rework'};
  const w={id:'rw',log_id:'out',product_id:'B',qty:10};
  const DB={logs:[input,output],orders:[],products:[{id:'A',cfe:20},{id:'B',cfe:30}],stock_moves:[],consumptions:[],idempotency_keys:[],
    rework:[w],rework_in:[{id:'link',rework_id:'rw',product_id:'A',qty:20,log_id:'in'}]};
  let seq=0;
  const calls=[],c={DB,w,input,output,calls,stock:()=>DB.products.map(p=>p.cfe),rpc:async(n,p,local)=>{calls.push(n);return local();},
    prodById:id=>DB.products.find(p=>p.id===id),CURRENT_USER:'test',uid:()=>String(++seq),save(){},logAudit(){},today:()=>day,
    nowISO:()=>day+'T01:00:00Z',pSnap:()=>({}),fmt:String,pName:()=>'',MES_ERR:(code,message)=>({ok:false,code,message})};
  vm.runInNewContext(code,c);return c;
}
const args={log_id:'out',reason:'test',idem:'void',new_qty:8},undo={rework_id:'rw',reason:'test',idem:'restore'};
async function blocked(c,act){
  const before=JSON.stringify(c.DB),r=await act();
  assert.equal(r.code,'reversal_conflict','unexpected '+JSON.stringify(r)+' stock '+c.stock());
  assert.equal(c.calls.length,0);assert.equal(JSON.stringify(c.DB),before);
}
(async()=>{
  const c=fixture();
  const r=await c.mesVoidLog(args);
  if(r.ok){
    console.log('ordinary void',c.stock(),'rework active',!c.w.cancelled_at);
    await c.mesUndoRework(undo);
    console.log('dedicated undo after ordinary void',c.stock(),'reversal count',c.DB.logs.filter(l=>l.void_of==='out').length);
  }
  assert.equal(r.code,'reversal_conflict');
  for(const fn of ['mesVoidLog','mesCorrectLog']){
    for(const setup of [
      c=>{c.DB.rework=[];delete c.output.source;},c=>{c.DB.rework=[];delete c.output.rework;},
      c=>{delete c.output.rework;delete c.output.source;}
    ]){const t=fixture();setup(t);await blocked(t,()=>t[fn](args));}
    const t=fixture();await blocked(t,()=>t[fn]({...args,log_id:'in'}));
  }
  for(const setup of [c=>c.output.status='void',c=>c.output.voided_at='today',c=>c.DB.logs.push({id:'v',void_of:'out'})]){
    const t=fixture();setup(t);await blocked(t,()=>t.mesUndoRework(undo));
  }
  assert.equal((await c.mesUndoRework(undo)).ok,true);
  assert.equal((await c.mesUndoRework(undo)).replayed,true);
  assert.equal((await c.mesUndoRework({...undo,idem:'another'})).code,'already_cancelled');
  assert.deepEqual(c.stock(),[40,20]);assert.equal(c.DB.logs.filter(l=>l.void_of==='out').length,1);
  assert.equal(c.reversalCheck('in'),null);
  console.log('PASS rework reversal, regular void and correction, active inputs, old reversal, retry');
})().catch(e=>{console.error(e);process.exitCode=1});

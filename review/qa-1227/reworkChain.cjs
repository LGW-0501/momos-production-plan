'use strict';
// Run the preflight with a mock transport only. No stock mutations or remote calls.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
const code=html.match(/^async function mesUndoRework\([^\n]*?\{[\s\S]*?^\}/m)[0];
async function attempt({next=true,linked=true,loaded=false,other=false,prev=false,expectBlock}){
  const DB={rework:[{id:'a',log_id:linked?'L':null,cancelled_at:prev?'then':null},{id:'b',cancelled_at:next?null:'then'}],
    rework_in:[{id:'x',rework_id:'b',log_id:other?'X':'L'}]};
  if(loaded)DB.logs=[{id:'L',status:'pending',rework:true}];
  let n=0;
  const c={DB,MES_ERR:(code,message)=>({ok:false,code,message}),rpc:async()=>{n++;return {ok:true};}};
  vm.runInNewContext(code,c);
  const old=JSON.stringify(DB);
  const res=await c.mesUndoRework({rework_id:'a',idem:'undo'});
  assert.equal(n,expectBlock?0:1,JSON.stringify({next,linked,loaded,other,prev,n}));
  assert.equal(JSON.stringify(DB),old);
  if(expectBlock)assert.equal(res.code,'reversal_conflict');
}
(async()=>{
  for(const loaded of [false,true]){
    await attempt({loaded,expectBlock:true});
    await attempt({loaded,next:false});
    await attempt({loaded,linked:false});
    await attempt({loaded,other:true});
    await attempt({loaded,prev:true});
  }
  console.log('PASS 10 cases including chained rework, cancelled or independent link, unavailable logs, legacy IDs and retry');
})().catch(e=>{console.error(e);process.exitCode=1});

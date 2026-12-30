// Single-call correction for received, unused roast batches. Synthetic IDs only.
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const app=fs.readFileSync(process.argv[2]||'index.html','utf8');
const methods=['roastDateValid','rcvInputIssue','mesReceiveLine','reReceive'].map(n=>{
  const m=app.match(new RegExp('^(?:async )?function '+n+'\\([^\\n]*?\\{[\\s\\S]*?^\\}', 'm'));assert(m,n);return m[0];
}).join('\n');
async function sample(event,newNo){
  const d='2026-12-29',bean='가상 원두';
  const old={id:'before',bean,roast_date:d,in_date:d,batch:1,stock_kg:54,in_kg:54};
  const line={id:'x',bean,plan_id:'p',done:true,mms_id:old.id,kg:54,green_kg:60,roast_date:d,batch_no:1};
  const DB={mms:[old],lots:[{id:'linked',qty:480}],roasting:[{id:'p',bean,done:true}],roast_lines:[line]};
  const calls=[],kg=newNo?54:53.2;
  const c={DB,sb:{},pullWhere:async()=>{},today:()=>d,uid:()=>'key',batchUntouched:()=>true,askOnce:f=>f(),
    unreceiveBatch:async()=>{calls.push('cancel');DB.mms=[];return true;},
    mesEditRoastLine:async()=>{calls.push('edit');return {ok:false};},
    rpc:async(name,args)=>{
      calls.push(name);
      if(name!=='receive_roast_checked')return {ok:false,message:'failed after cancel'};
      assert.equal(args.p_line_id,line.id);
      assert.equal(args.p_in_date,d);
      assert.deepEqual(JSON.parse(JSON.stringify(args.p_expected)),{previous_mms_id:old.id,plan_id:'p',bean,roast_date:d,
        batch_no:1,kg:54,green_kg:60,actual_kg:kg,actual_date:d,actual_no:newNo||1});
      if(event==='timeout')throw Error('simulated');
      if(event==='rejected')return {ok:false,message:'review'};
      if(event==='unknown')return {ok:true};
      return {ok:true,mms_id:'after',kg};
    }};
  if(event==='held')old.hold=true;
  if(event==='mismatch')line.kg=52;
  const before=JSON.stringify(DB);
  vm.runInNewContext(methods,c);
  const res=await c.reReceive({...old},kg,newNo);
  assert.equal(DB.mms.length,1,'original receipt lost before re-receipt succeeded, calls '+calls);
  assert.equal(JSON.stringify(DB),before);
  assert.deepEqual(calls,['held','mismatch'].includes(event)?[]:['receive_roast_checked']);
  assert.equal(res.ok,event==='ok');
}
(async()=>{
  for(const event of ['rejected','held','mismatch','timeout','unknown','ok']){
    await sample(event);await sample(event,3);
  }
  console.log('PASS 12 single-call correction UI tests incl. rejected, held, stale, lost response, ambiguous ack and successful kg/no');
})().catch(e=>{console.error(e);process.exitCode=1});

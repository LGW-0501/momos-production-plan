'use strict';
// Fake material and film counts. No network or operational data.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const fixture=fs.readFileSync(path.join(__dirname,'stockLedgerM.cjs'),'utf8').split('const adjustments=')[0];
async function run(id,mode){
 const {c,day,calls}=new Function('require','process','__dirname',fixture+'\nreturn {c,day,calls}')(require,process,__dirname);
 let sent=0;
 Object.assign(c,{sb:{},LOGIN_USER:{id:'one'},pullMatAfter:async()=>true,ask:async()=>true,
  cntReasonDialog:async()=>{
   if(mode==='worker')c.CURRENT_USER='other';
   if(mode==='login')c.LOGIN_USER={id:'two'};
   if(mode==='client')c.sb={};
   if(mode==='disconnect')c.sb=null;
   return {};
  },
  rpc:async(name,p)=>{ sent++; if(mode==='whileSending')c.CURRENT_USER='other';
   if(mode==='failure')return {ok:false,code:'denied'};
   return {ok:true,before:p.p_expected,after:p.p_counted};
  }});
 const film=id==='new',amount=film?478.4:50;
 if(film)c.setCntMeter({dataset:{day,meter:id},value:String(amount)});
 else c.cntPut('mat',id,amount);
 if(mode==='double')await Promise.all([c.cntApplyOne(id),c.cntApplyOne(id)]);
 else await c.cntApplyOne(id);
 const draft=()=>c.cntDraft()[film?'meters':'mat']?.[id];
 const expected=['ok','double','whileSending','failure'].includes(mode)?1:0;
 const observed=[sent,calls.length,draft()];
 if(mode==='failure'){
   assert.equal(draft(),amount);
   mode='ok';await c.cntApplyOne(id);assert.equal(sent,2);assert.equal(draft(),undefined);
   return;
 }
 const desired=[expected,0,['ok','double'].includes(mode)?undefined:amount];
 if(JSON.stringify(observed)!==JSON.stringify(desired)) console.log(id,mode,'(server requests, local writes, draft)',observed,'expected',desired);
 assert.deepEqual(observed,desired);
}
(async()=>{
 let failed=0;
 for(const id of ['m0','new'])for(const mode of ['worker','login','client','disconnect','double','whileSending','failure','ok']){
   try{await run(id,mode)}catch(e){if(e.code!=='ERR_ASSERTION')throw e;failed++;}
 }
 assert.equal(failed,0);
 console.log('PASS 16 single count cases including user and connection changes, double click and retry');
})().catch(e=>{console.error(e.stack);process.exitCode=1;});

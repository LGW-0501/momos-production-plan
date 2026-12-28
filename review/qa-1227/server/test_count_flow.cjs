'use strict';
// Offline, only the app's RPC transport and role visibility are simulated.
// node test_count_flow.cjs defs.json fixture-schema.json count_guard.sql index.html
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const base=__dirname;
const isolate=(file,end,argv,exports)=>{
 const s=fs.readFileSync(path.join(base,file),'utf8');const i=s.indexOf(end);assert(i>0);
 return new Function('require','process',s.slice(0,i)+'\nreturn {'+exports+'};')(require,{argv});
};
const pg=isolate('test_count.cjs','async function baseline()',process.argv,'db,install,exec,seed,snap,post,sum,day,early,late,other,P');
const ui=isolate('../count14.cjs','let pass=0',['node','test',process.argv[5]],'fixture');
const {db,install,exec,seed,snap,post,sum,day,early,late,other,P}=pg;
async function test(){
 await install();await exec(fs.readFileSync(process.argv[4],'utf8'));
 const {c,done,draft}=ui.fixture();
 c.DB.products=[{id:P,name:'fixture',cfe:41}];c.today=c.cntDayOf=()=>day;c.cntPast=()=>false;
 const rows=t=>db.query('select to_jsonb(r) row from '+t+' r order by r.id').then(s=>s.rows.map(v=>v.row));
 c.loadYard=async()=>{c.YARD_LOTS=await rows('momos_cfe_lots');c.YARD_OUTS=await rows('momos_cfe_outs');};
 let requests=0,mode='';
 c.rpc=async(name,v,local,opts)=>{
   requests++;assert.equal(name,'cfe_yard_count_group');assert.equal(opts.noRetry,true);assert.equal(v.p_product_id,P);
   if(mode==='stale')await exec("reset role;update momos_cfe_lots set left_qty=left_qty+2,qty=qty+2 where serial='OLD-A';set role authenticated");
   const result=await post(v.p_expected,v.p_steps,v.p_date,v.p_product_id);
   if(mode==='lost')throw Error('offline after commit');
   return result;
 };
 for(mode of ['ok','stale','lost','fail','totalDown','totalUp']){
   const total=mode.startsWith('total');
   await seed();await c.loadYard();requests=done.length=0;
   draft.cfe[P]=total?(mode==='totalUp'?22:17):20;
   if(total)delete draft.mfg[P];else draft.mfg[P]={[early+'#NEW-A']:7,[late+'#NEW-B']:13};
   if(mode==='fail')await exec("set qa.fail='NEW-B'");
   const before=await snap();await c.cntApplyOne(P);
   assert.equal(requests,1,mode);assert.equal(await sum(other),14);
   if(mode==='fail')assert.deepEqual(await snap(),before);
   assert.equal(await sum(),mode==='stale'||mode==='totalUp'?22:mode==='totalDown'?17:20,mode);
   const committed=['ok','totalDown','totalUp'].includes(mode);
   assert.equal(done.length,Number(committed),mode);
   if(!committed)assert.equal(draft.cfe[P],20);
   if(mode==='ok'||mode==='lost'){
     const actual=(await rows('momos_cfe_lots')).filter(l=>l.product_id===P && l.left_qty>0);
     assert.deepEqual(actual.map(l=>[l.serial,l.left_qty]).sort(),[['NEW-A',7],['NEW-B',13]]);
   }
   console.log('PASS',mode);
 }
}
test().catch(e=>{console.error(e.message,e.stack?.slice(0,420));process.exitCode=1;}).finally(()=>db.close());

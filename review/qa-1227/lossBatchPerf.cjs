'use strict';
// Offline only. A second path compares every rendered cell with the preceding release.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const range=(n,f)=>Array.from({length:n},(_,i)=>f(i));
function load(path){
 const src=fs.readFileSync(path,'utf8'),i=src.indexOf('function renderLossBatch('),j=src.indexOf('\n}',i);
 assert(i>0&&j>i);
 const code=new vm.Script(src.slice(i,j+2));
 return (DB,month,manager)=>{
  const orig=JSON.stringify(DB);let html='',scans=0;
  const c={DB,CONSL(){scans++;return DB.consumptions.filter(c=>!c.cancelled_at)},
   today:()=>'2026-12-10',monthKey:d=>d.slice(0,7),$:()=>({value:month}),
   useLive:u=>!u.cancelled_at,logLive:l=>!l.void_of&&!l.voided_at,
   prodById:id=>id!=='missing',teamHistoryKg:l=>+l.out,batchLabel:m=>m.id,
   CNT_LOSS_REASONS:['로스(손실)','폐기','원인불명'],fmt:String,isManager:()=>manager,
   tbl:(...args)=>{html=JSON.stringify(args)}};
  code.runInNewContext(c);const t=performance.now();c.renderLossBatch(0.9,1.6);
  const ms=+(performance.now()-t).toFixed(1);
  assert(html.includes('lossBatch'));assert.equal(JSON.stringify(DB),orig);
  return {ms,html,scans};
 };
}
function fixture(n){
 return {mms:range(n,i=>({id:'b'+i,batch:i,stock_kg:i%3===0?0:0.35,roast_date:i%4?'2026-12-22':'2026-11-13'})),
   logs:range(n,i=>({id:'l'+i,product_id:i%11?'a':'missing',out:3+i%4,voided_at:i%7===0?'d':null,void_of:i%21===0?'void':null})),
   consumptions:range(2*n,i=>({log_id:'l'+(i%n),mms_id:'b'+((i+(i>=n?7:0))%n),used_kg:i%17?String(3.51+i%3):0,cancelled_at:i%23===0?'d':null})),
   usages:range(n,i=>({mms_id:'b'+i,reason:['폐기','검사','로스(손실)','원인불명'][i%4],kg:0.24,cancelled_at:i%13===0?'d':null})),
   stock_moves:range(3*n,i=>({mms_id:'b'+(i%n),ref_type:i%4?'count':'use',qty:i%3?-0.17:0.21,note:['[원인불명]','[폐기]','[로스(손실)]','정정',''][i%5]}))};
}
const current=load(process.argv[2]||'index.html'),prev=process.argv[3]?load(process.argv[3]):null;
for(const size of [0,47,1100]){
 let db=fixture(size);
 if(size===47){db.logs.push({...db.logs[3],out:980});db.logs.splice(6,1);}
 for(const m of size===1100?['all']:['all','tm','lm'])for(const manager of size===1100?[true]:[false,true]){
   const a=current(db,m,manager),b=prev&&prev(db,m,manager);
   if(b)assert.equal(a.html===b.html,true,'changed output '+size+'/'+m);
   if(size===1100)console.log({size,scans:a.scans,ms:a.ms,prevScans:b?.scans,prevMs:b?.ms});
   if(size===47&&m==='all'){assert(a.html.includes('b3'));assert.equal(a.html.includes('emptyBagToLog('),manager)}
   if(size===1100)assert(a.scans<=1,'rebuilding live consumption history for every batch');
 }
}
console.log('PASS loss report, all periods, split batches, cancelled rows, roles, missing items, same output, no mutations');

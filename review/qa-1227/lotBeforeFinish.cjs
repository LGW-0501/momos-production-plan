// Synthetic pouch allocations. Use a clean in-memory ledger per scenario.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b){
 const i=src.indexOf(a),j=src.indexOf(b,i+1);assert(i>=0&&j>i,a);return src.slice(i,j);
}
const script=new vm.Script(part('function lotLedger(M){','let lotKindFilter =')+part('const OLOT_PFX =','/* 부자재 폐기 — 손실로 따로 남긴다'));
async function run(qtys,n,good=n) {
 const M={id:'B',kind:'봉투',unit:'EA',name:'가상 봉투',stock:300},o={id:'O',product_id:'P',status:'생산중',qty_plan:100};
 const lots=['A','B','C'].map(lot=>({lot,qty:100})),p={id:'P',name:'가상 품목'};
 const SETTINGS={'olot.O':{mid:M.id,rows:qtys.map((qty,i)=>({lot:lots[i].lot,qty}))}};
 const DB={orders:[o],materials:[M],material_moves:[]},before=JSON.stringify({DB,lots,SETTINGS});
 const c={DB,SETTINGS,matLots:()=>({B:lots}),matById:()=>M,ordById:()=>o,prodById:()=>p,
  matActive:()=>true,isFullBag:()=>false,BOM_BASE:'기본',bomOf:()=>[{material_id:'B'}],bagMatOf:()=>M,
  can:()=>false,saveSetting:async(k,v)=>{SETTINGS[k]=v;return {ok:true}},CURRENT_USER:'QA',nowISO:()=>'',fmt:String,toast:assert.fail};
 script.runInNewContext(c);
 const result=await c.ordLotPreReg(o,n,good);
 assert.equal(JSON.stringify({DB,lots,SETTINGS}),before);
 if(result.ok){
  o.status='생산완료';o.log_id='L';M.stock-=n;
  await c.ordLotOnFinish(o,n,good);
  const used=c.lotLedger(M).reduce((t,l)=>t+l.used,0);
  assert.equal(used,n,'실제 생산 수량 '+n+'장, LOT 장부 사용 '+used+'장');
 }else assert.match(result.why,/LOT 관리/);
 return result.ok;
}
(async()=>{
 assert.equal(await run([50,50],20),false);
 assert.equal(await run([10,20,30],29),false);
 assert.equal(await run([10,20,30],35,25),true);
 assert.equal(await run([10,20,30],60),true);
 assert.equal(await run([100],25),true);
 assert.equal(await run([12,8],20),true);
 console.log('PASS ordinary pouch multi-LOT split · 2 impossible completion allocations rejected, 4 valid allocations retained');
})().catch(e=>{console.error(e);process.exitCode=1});

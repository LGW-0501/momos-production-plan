'use strict';
// node review/qa-1227/dispatch15.cjs index.html — local-only fixtures and mock dispatch receipt.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const s=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b){const i=s.indexOf(a),j=s.indexOf(b,i+1);assert(i>0&&j>i,a);return s.slice(i,j);}
const code=new vm.Script([part('const talliesOf =','/* ══ ★ 2026-11-17 채널별 생산'),
  part('async function loadYard()', 'const yardShelfDays ='),part('function yardTakeLocal(', 'var YARD_EDIT ='),
  part('const YARD_IDEM_KEY =','const yardUndoMsg =')].join('\n'));
const d='2026-07-15',k=d+'|P',l=d+'|Q';
const tally=(id,n)=>({date:d,product_id:id,qty:n});
function fixture(manual=false){
 const notes=[],posts=[],store={},noop=()=>{},receipts=new Set(),done={P:0,Q:0};let seq=0;
 const c={YARD_OK:true,YARD_EDIT:manual?{[k]:3}:{},YARD_OUTS:[],
   YARD_LOTS:[{id:'L',mfg_date:d,product_id:'P',left_qty:20,is_buf:false}],
   DB:{tallies:[tally('P',5),tally('P',3),tally('Q',0),{...tally('P',20),date:'2026-07-16'}]},
   remote:{P:8,Q:0},sb:{},
   prodById:id=>({id,name:id}),prodCmp:(a,b)=>a.id.localeCompare(b.id),yardExpQty:()=>0,yardLotExpired:()=>false,
   fmt:String,CURRENT_USER:'QA',nowISO:()=>d,uid:()=>String(++seq),today:()=>d,$:()=>({value:c.date||d}),
   localStorage:{getItem:k=>store[k],setItem:(k,v)=>store[k]=v},renderCount:noop,renderYard:noop,
   requireUser:async()=>true,toast:x=>notes.push(x),errQuiet:noop,
   ask:async(m,o)=>{if(o.only)notes.push(m);else c.before?.(c);return true;},
   rpc:async(n,p)=>{
    posts.push(p);const key=p.p_idempotency;
    if(receipts.has(key))return {ok:true,short:[],replayed:true};
    // Older screens omitted order; in that case the server falls back to its current sum.
    const expected=p.p_expect.map(e=>({...e,need:e.order??c.remote[e.product_id]}));
    c.during?.(c);
    if(expected.some(e=>e.done!==done[e.product_id]||e.need!==c.remote[e.product_id]))
      return {ok:false,code:'review_dispatch',message:'주문 집계 또는 출고 수량이 변경돼 이번 출고를 확정하지 않았습니다. 새로고침 후 수량을 다시 확인하세요.'};
    if(c.drop)return {ok:false,code:'network'};
    for(const row of p.p_items)done[row.product_id]+=row.qty;
    receipts.add(key);
    return c.lost?{ok:false,code:'network'}:{ok:true,short:[]};
   }};
 code.runInNewContext(c);c.loadYard=async()=>{};
 return {c,notes,posts,store,done,send:()=>c.yardDispatch()};
}
let pass=0,fail=0;
async function check(title,f){try{await f();pass++;}catch(e){fail++;if(fail<5)console.log('FAIL',title,e.message.slice(0,140));}}
async function main(){
 for(const manual of [false,true]){
  const q=manual?3:8;
  for(const qty of [0,2,9,19])await check('other device 8->'+qty,async()=>{
   const a=fixture(manual);a.c.before=c=>c.remote.P=qty;await a.send();
   assert.equal(a.done.P,0,'deducted '+a.done.P);assert.equal(a.posts.length,1);
   assert.equal(a.posts[0].p_expect[0].order,8);assert.equal(a.c.YARD_EDIT[k],undefined);assert.match(a.notes.join(' '),/주문/);
  });
  await check('same order incl manual partial',async()=>{
   const a=fixture(manual);await a.send();assert.equal(a.done.P,q);assert.equal(a.posts[0].p_expect[0].order,8);
  });
  await check('another item changes, whole request rolls back',async()=>{
   const a=fixture(manual);a.c.DB.tallies[2].qty=2;a.c.remote.Q=3;await a.send();
   assert.equal(a.done.P,0);assert.equal(a.done.Q,0);assert.equal(a.posts[0].p_expect[1].order,2);
  });
  await check('unrelated not selected',async()=>{
   const a=fixture(manual);a.c.remote.Q=3;await a.send();assert.equal(a.done.P,q);assert.equal(a.done.Q,0);
  });
  await check('before commit',async()=>{
   const a=fixture(manual);a.c.during=c=>c.remote.P=2;await a.send();assert.equal(a.done.P,0);
  });
  await check('user reviews new order after rejection',async()=>{
   const a=fixture(manual);a.c.remote.P=2;await a.send();a.c.DB.tallies=[tally('P',2)];await a.send();
   assert.equal(a.done.P,2);assert.equal(a.posts[1].p_expect[0].order,2);
  });
  for(const lost of [false,true])for(const modified of [false,true])await check('retry '+lost+'/'+modified,async()=>{
   const a=fixture(manual);a.c.drop=!lost;a.c.lost=lost;await a.send();
   assert.equal(a.done.P,lost?q:0);await a.send();assert.equal(a.posts.length,1);
   if(modified)a.c.remote.P=2;
   a.c.drop=a.c.lost=false;a.c.YARD_EDIT[k]=q;await a.send();
   assert.equal(a.posts.length,2);assert.equal(a.posts[0].p_idempotency,a.posts[1].p_idempotency);
   assert.equal(a.done.P,lost||!modified?q:0);
  });
 }
 await check('retain other edits made while waiting',async()=>{
  const a=fixture(true);a.c.during=c=>{c.remote.P=2;c.YARD_EDIT[k]=1;c.YARD_EDIT[l]=4;};await a.send();
  assert.equal(a.done.P,0);assert.equal(a.c.YARD_EDIT[k],1);assert.equal(a.c.YARD_EDIT[l],4);
 });
 await check('manual with no orders / explicit zero',async()=>{
  const a=fixture(true);a.c.DB.tallies=[];a.c.remote.P=0;await a.send();
  assert.equal(a.done.P,3);assert.equal(a.posts[0].p_expect[0].order,0);
 });
 await check('new order for manually selected product',async()=>{
  const a=fixture(true);a.c.DB.tallies=[];a.c.remote.P=9;await a.send();assert.equal(a.done.P,0);
 });
 await check('prior dispatch and remaining demand',async()=>{
  const a=fixture();a.c.YARD_OUTS=[{out_date:d,kind:'dispatch',product_id:'P',qty:2}];a.done.P=2;
  await a.send();assert.equal(a.done.P,8);assert.equal(a.posts[0].p_items[0].qty,6);
  assert.equal(a.posts[0].p_expect[0].order,8);assert.equal(a.posts[0].p_expect[0].done,2);
 });
 for(const v of [1.5,-12])await check('invalid order '+v,async()=>{
  const a=fixture(true);a.c.DB.tallies=[tally('P',v)];await a.send();assert.equal(a.posts.length,0);
 });
 console.log('dispatch15',{pass,fail});if(fail)process.exitCode=1;
}
main().catch(e=>{console.error(e);process.exitCode=1;});

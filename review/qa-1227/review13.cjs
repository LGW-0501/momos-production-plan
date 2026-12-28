'use strict';
// node review13.cjs index.html — synthetic daily dispatch screen changes during confirmation.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const s=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b){const i=s.indexOf(a),j=s.indexOf(b,i+1);assert(i>0&&j>i,a);return s.slice(i,j);}
const code=new vm.Script([
  part('async function loadYard()', 'const yardShelfDays ='),part('function yardTakeLocal(', 'var YARD_EDIT ='),
  part('const YARD_IDEM_KEY =','const yardUndoMsg =')].join('\n'));
const d='2026-07-15', k=d+'|P';
function fixture(remote=true,manual=false){
  const notes=[],confirm=[],posts=[],store={},noop=()=>{},name={id:'P',name:'상품'};
  const c={sb:remote?{}:null,YARD_OK:true,YARD_EDIT:manual?{[k]:8}:{},YARD_OUTS:[],
    YARD_LOTS:[{id:'L1',mfg_date:d,product_id:'P',left_qty:20,is_buf:false},{id:'L2',mfg_date:d,product_id:'P',left_qty:5,is_buf:false}],
    DB:{tallies:[{product_id:'P',date:d,qty:8},{product_id:'Q',date:d,qty:0}]},
    prodById:p=>p==='P'?name:{id:p,name:p},prodCmp:(a,b)=>a.id.localeCompare(b.id),hasTally:()=>true,
    tallyQty:p=>c.DB.tallies.find(x=>x.product_id===p).qty,yardExpQty:()=>c.exp||0,yardLotExpired:()=>false,
    fmt:String,CURRENT_USER:'QA',nowISO:()=>d,uid:()=>'K',today:()=>d,$:()=>({value:c.date||d}),
    localStorage:{getItem:k=>store[k],setItem:(k,v)=>store[k]=v},renderCount:noop,renderYard:noop,
    requireUser:async()=>true,toast:x=>notes.push(x),errQuiet:noop,
    ask:async(m,o)=>{if(o.only){notes.push(m);return true;}confirm.push(m);c.change?.(c,name);return !c.declined;},
    rpc:async(n,p,local)=>{posts.push(p);if(!remote)return local();
      return c.reply||{ok:true,short:[]};}
  };
  code.runInNewContext(c);c.loadYard=async()=>{if(c.lost)c.YARD_OK='missing';};
  return {c,notes,confirm,posts,store,send:()=>c.yardDispatch()};
}
const variations={
  'order reduced to 2':c=>c.DB.tallies[0].qty=2,
  'order cancelled':c=>c.DB.tallies[0].qty=0,
  'order increased':c=>c.DB.tallies[0].qty=12,
  'manual exclusion':c=>c.YARD_EDIT[k]=0,
  'manual change':c=>c.YARD_EDIT[k]=4,
  'new selected product':c=>c.DB.tallies[1].qty=5,
  'available decreased':c=>c.YARD_LOTS[0].left_qty=1,
  'expiry revised':c=>c.exp=19,
  'other dispatch':c=>c.YARD_OUTS.push({product_id:'P',qty:2,out_date:d,kind:'dispatch'}),
  'stock transfer between lots':c=>{c.YARD_LOTS[0].left_qty--;c.YARD_LOTS[1].left_qty++;},
  'lot classification':c=>c.YARD_LOTS[0].is_buf=true,
  'manufacture date revised':c=>c.YARD_LOTS[0].mfg_date='2026-07-13',
  'lot replaced':c=>c.YARD_LOTS[0].id='J',
  'date changed':c=>c.date='2026-07-16',
  'failed read':c=>c.YARD_OK='missing',
  'product label changed':(c,p)=>p.name='상품2'
};
let pass=0,fail=0;
async function test(title,fn){try{await fn();pass++;}catch(e){fail++;if(fail<=4)console.error(title,e.message.slice(0,105));}}
async function main(){
 for(const remote of [true,false])for(const manual of [false,true]){
  for(const [title,change] of Object.entries(variations))await test(title,async()=>{
    const a=fixture(remote,manual);a.c.change=change;await a.send();
    assert.equal(a.posts.length,0,'posted '+JSON.stringify(a.posts[0]?.p_items));
    assert.deepEqual(a.store,{});assert.match(a.notes.join(' '),/확인|변경/);
   });
  await test('review revised order',async()=>{
    const a=fixture(remote,manual);a.c.change=variations['order reduced to 2'];await a.send();
    a.c.change=null;a.c.YARD_EDIT[k]=2;await a.send();assert.equal(a.posts.length,1);
    assert.equal(a.posts[0].p_items[0].qty,2);assert.equal(a.posts[0].p_expect[0].done,0);
    if(!remote)assert.equal(a.c.YARD_LOTS[0].left_qty,18);
  });
  for(const revise of [()=>{},c=>c.DB.tallies.push({product_id:'R',date:d,qty:0}),c=>c.YARD_EDIT['2026-07-16|P']=2,c=>c.YARD_LOTS=c.YARD_LOTS.map(x=>({...x}))]){
   await test('identical selection',async()=>{const a=fixture(remote,manual);a.c.change=revise;await a.send();
    assert.equal(a.posts.length,1);assert.equal(a.posts[0].p_items[0].qty,8);});
  }
 }
 for(const stale of [true,false])await test('lost refresh after '+(stale?'refusal':'success'),async()=>{
    const a=fixture();a.c.lost=true;if(stale)a.c.reply={ok:false,code:'stale'};
    await a.send();await a.send();assert.equal(a.posts.length,1);
    assert.match(a.notes[0],/새로고침/);assert.doesNotMatch(a.notes[0],/화면을 다시 받았습니다/);
    if(!stale)assert.match(a.notes[0],/완료|반영됐/);
 });
 await test('short or replayed after refresh loss',async()=>{
    const a=fixture();a.c.lost=true;a.c.reply={ok:true,short:[{product_id:'P',short:1}],replayed:true};
    await a.send();assert.match(a.notes[0],/부족 1품목/);assert.match(a.notes[0],/중복 차감 없음/);
 });
 console.log('review13',{pass,fail});if(fail)process.exitCode=1;
}
main().catch(e=>{console.error(e);process.exitCode=1});

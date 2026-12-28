'use strict';
// Local fake stock. No network, no browser, no data supplied from production.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(process.argv[2]||'index.html','utf8');
const qa=fs.readFileSync(process.argv[3]||require('node:path').join(__dirname,'count14.cjs'),'utf8').split('let pass=0')[0];
const fixture=new Function('require','process',qa+'\nreturn fixture;')(require,process);
const get=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)+1));
const grid=get('function cntParseGrid(', 'function cntPutMfg(');
const D='2025-02-03',F='2025-02-01',S='2025-02-02';
const head=['품목코드','품목명','실재고',F,S,'기타','완제품창고'];
const groups=(tot=10,x=4,y=6,z='')=>['p','QA',tot,x,y,z,999];
const source='CFE 완제품(날짜 가로형)';
const make=()=>{
 const x=fixture();
 x.c.bulkDate=v=>/^\d{4}-\d{2}-\d{2}$/.test(v)?v:'';
 vm.runInContext(grid,x.c);
 x.read=(rows,header=head,sheet=source)=>x.c.cntParseGrid([header,...rows]).map(r=>({...r,sheet}));
 return x;
};
let ok=0,fail=0;
async function check(label,run){
 try{await run();ok++;}catch(e){fail++;console.error(label,e.message.slice(0,150),e.stack?.split('\n')[1]);}
}
const other=['q','QA2',4,2,2,'',103];
const vertical=(x,q=3)=>x.read([['p','QA',F,q]],['품목코드','품목명','제조일자','수량'],'CFE 완제품');
const cases={
 low:x=>x.read([groups(4,6,7)]),
 zero:x=>x.read([groups(0,10,2)]),
 otherExceeds:x=>x.read([groups(8,3,4,2)]),
 negative:x=>x.read([groups(-8,'','','')]),
 negativeDate:x=>x.read([groups(7,7,-1)]),
 negativeOther:x=>x.read([groups(10,4,6,-2)]),
 fraction:x=>x.read([groups(2,1.2,1)]),
 nonnumber:x=>x.read([groups('재확인',4,6)]),
 malformedOther:x=>x.read([groups('',1,3,'12장')]),
 invalidDateQty:x=>x.read([groups(12,'오타',10)]),
 duplicate:x=>x.read([groups(12,'',10),groups(12,10,'')]),
 repeated:x=>x.read([groups(7,2,5),groups(7,2,5)]),
 noTotalDuplicate:x=>x.read([groups('',12,''),groups('','',8)]),
 crossSheet:x=>[...x.read([groups()]),...x.read([groups()],head,'CFE 별도')],
 both:x=>[...vertical(x),...x.read([groups()])],
 reverse:x=>[...x.read([groups()]),...vertical(x)],
 duplicateDate:x=>x.read([groups('',4,6)],['품목코드','품목명','실재고',F,F,'기타','장부(참고)']),
 mixedTotals:x=>x.read([groups(15,'',''),groups(15,'','')]),
};
async function main(){
 for (const [name,bad] of Object.entries(cases))for(const noAsk of [true,false]){
  await check(name+' noAsk='+noAsk,async()=>{
   const x=make();x.draft.cfe.p=11;x.draft.mfg.p={[F]:11};x.draft.cfe.q=2;
   const before=JSON.stringify(x.draft);
   const res=await x.c.cntImportApply([...x.read([other]),...bad(x)],{noAsk});
   assert.equal(res,false);
   assert.equal(JSON.stringify(x.draft),before);
   assert.equal(x.saved.length+x.calls.length+x.audits.length+x.done.length,0);
   assert.match(x.notes.join(' '),/확인|정수|품목|입력/);
  });
 }
 for(const [label,inputs,want] of [
   ['normal',groups(10),10],['blank total',groups(''),10],['more',groups(14),14],
   ['other',groups(13,4,6,3),13],['other remainder',groups(16,4,6,3),16],
   ['zero',groups(0,'','',''),0],['only total',groups(5,'',''),5],
   ['no date qty',groups('',0,7),7],['thousands',groups('1,105','1,100','5'),1105],
   ['etc without dates',groups('','','',9),9],['integer decimal',groups('10.00',4,6),10]]){
   await check(label,async()=>{
    const x=make(), rows=x.read([inputs]);
    assert.equal(await x.c.cntImportApply(rows),true);
    assert.equal(x.draft.cfe.p,want);
    if (x.draft.mfg.p)assert.equal(Object.values(x.draft.mfg.p).reduce((s,q)=>s+q,0),want);
    assert.equal(x.calls.length,0);
    await x.c.cntApplyAll();
    assert.equal(x.calls.length,1);
    assert.equal(x.calls[0][1].p_steps.at(-1).counted,want);
   });
 }
 await check('blank ignored',async()=>{
   const x=make();assert.equal(x.read([groups('','','','')]).length,0);
 });
 await check('date-only vertical remains partial',async()=>{
   const x=make();
   const rows=x.read([['p','QA',S,4],['p','QA',S,7]],['품목코드','품목명','제조일자','수량'],'CFE 완제품');
   assert.equal(await x.c.cntImportApply(rows),true);assert.equal(x.draft.cfe.p,17);assert.equal(x.draft.mfg.p[S],7);
 });
 await check('confirmed change protected',async()=>{
   const x=make();x.c.ask=async()=>{x.draft.cfe.p=8;return true;};
   await x.c.cntImportApply(x.read([groups()]));assert.equal(x.draft.cfe.p,8);assert.equal(x.calls.length,0);
 });
 await check('cancel',async()=>{
   const x=make();x.c.ask=async()=>false;
   await x.c.cntImportApply(x.read([groups()]));assert.equal(x.draft.cfe.p,undefined);
 });
 await check('retry corrected',async()=>{
   const x=make();await x.c.cntImportApply(cases.low(x));assert.equal(x.draft.cfe.p,undefined);
   await x.c.cntImportApply(x.read([groups()]));await x.c.cntApplyAll();
   assert.equal(x.calls.length,1);assert.equal(x.calls[0][1].p_steps.at(-1).counted,10);
 });
 await check('beyond preview',async()=>{
   const x=make();const rows=x.read([...Array.from({length:16},(_,i)=>['r'+i,'other',5,5,'','','']),groups(4,6,7)]);
   assert.equal(await x.c.cntImportApply(rows),false);assert.deepEqual(Object.keys(x.draft.cfe),[]);
 });
 console.log('count16',{ok,fail});if(fail)process.exitCode=1;
}
main().catch(e=>{console.error(e.message,e.stack?.slice(0,280));process.exitCode=1});

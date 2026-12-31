'use strict';
// Production lookup and realtime merge functions with a read-only, in-memory PostgREST fixture.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
const extract=name=>{
  const m=html.match(new RegExp('^(?:async )?function '+name+'\\([^\\n]*?\\{[\\s\\S]*?^}', 'm'));
  assert(m,name);return m[0];
};
const script=new vm.Script(['fetchQ','fetchIn','rtApply','pullRelatedRows','pullAfterReceive'].map(extract).join('\n'));
const ids=n=>Array.from({length:n},(_,i)=>'m'+String(i).padStart(4,'0'));
const records=n=>ids(n).map((id,i)=>({id,stock_kg:25+i}));
function fixture(remote={},initial={}){
  const calls=[],notifications=[],errors=[];
  const DB={mms:[],roast_lines:[],roasting:[],stock_moves:[],...initial};
  const client={from:t=>({select:fields=>({in:(col,filter)=>({order:sort=>({range:async(from,to)=>{
    const call={t,col,ids:[...filter],fields,sort,from,to};
    calls.push(call);
    const rows=(remote[t]||[]).filter(r=>filter.includes(r[col])).slice(from,to+1).map(r=>({...r}));
    if(c.onRead)await c.onRead(call);
    return c.failAt===calls.length?{error:new Error('read failed')}:{data:rows};
  }})})})})};
  const c=vm.createContext({DB,sb:client,LOGIN_USER:{id:'qa'},CURRENT_USER:'A',receiptEdits:new WeakMap(),
    tb:t=>t,OPTIONAL_TABLES:[],notifyChange:(t,prev,next)=>notifications.push([t,prev,next.id]),
    errQuiet:e=>errors.push(e.message),liveRender(){}});
  script.runInContext(c);
  const check=(expectedErrors=[])=>{
    assert.equal(c.rtApply.readers?.size||0,0,'stale live reader');
    assert.deepEqual(errors,expectedErrors);
    for(const q of calls){assert.equal(q.fields,'*');assert.equal(q.sort,'id');assert.equal(q.to-q.from,999);}
  };
  return {c,DB,calls,notifications,check};
}
(async()=>{
  {
    const mms=records(60),roasting=ids(10).map(id=>({id,done:true})),
      roast_lines=mms.map((m,i)=>({id:'l'+i,plan_id:roasting[i%10].id,mms_id:m.id,done:true})),
      stock_moves=mms.flatMap(m=>[1,2].map(k=>({id:m.id+'-'+k,mms_id:m.id})));
    const f=fixture({mms,roast_lines,roasting,stock_moves});
    await f.c.pullAfterReceive(roast_lines,[null,'',...ids(60),...ids(60)]);
    assert.deepEqual(f.calls.map(q=>[q.t,q.col,q.ids.length]).sort(),[
      ['mms','id',60],['roast_lines','plan_id',10],['roasting','id',10],['stock_moves','mms_id',60]]);
    for(const [t,rows] of Object.entries({mms,roast_lines,roasting,stock_moves}))assert.deepEqual(f.DB[t],rows,t);
    assert.equal(f.notifications.length,250);f.check();
  }
  {
    const list=ids(241),f=fixture({mms:records(241)});
    await f.c.pullRelatedRows('mms','id',[undefined,null,'']);assert.equal(f.calls.length,0);
    await f.c.pullRelatedRows('mms','id',[...list,...list]);
    assert.deepEqual(f.calls.map(q=>q.ids.length),[120,120,1]);
    assert.deepEqual(f.calls.flatMap(q=>q.ids),list);assert.deepEqual(f.DB.mms,records(241));f.check();
  }
  const moves=ids(1005).map(id=>({id,mms_id:'m'}));
  {
    const f=fixture({stock_moves:moves});
    await f.c.pullRelatedRows('stock_moves','mms_id',['m','m']);
    assert.deepEqual(f.calls.map(q=>q.from),[0,1000]);assert.deepEqual(f.DB.stock_moves,moves);f.check();
  }
  {
    const original=records(3),untouched=original[2],f=fixture({mms:records(4)},{mms:original});
    untouched.stock_kg=0;untouched.lot='keep';
    f.c.onRead=()=>{
      f.c.rtApply('mms','UPDATE',{id:'m0000',stock_kg:3},null);
      f.c.rtApply('mms','DELETE',null,{id:'m0001'});
      f.c.rtApply('mms','INSERT',{id:'m0003',stock_kg:9},null);
    };
    await f.c.pullRelatedRows('mms','id',ids(4));
    assert.deepEqual(f.DB.mms.map(r=>[r.id,r.stock_kg]),[['m0000',3],['m0002',27],['m0003',9]]);
    assert.equal(f.DB.mms[1],untouched);assert.equal(untouched.lot,'keep');
    assert.equal(f.notifications.length,3);f.check();
  }
  {
    const lines=['draft','done','plain'].map(id=>({id,plan_id:'p',kg:25,done:false}));
    const f=fixture({roast_lines:lines.map(r=>({...r,kg:26,done:r.id==='done',mms_id:r.id==='done'?'m':null}))},
      {roast_lines:lines});
    for(const row of lines.slice(0,2))f.c.receiptEdits.set(row,{kg:20});
    await f.c.pullRelatedRows('roast_lines','plan_id',['p']);
    assert.equal(lines[0].kg,25);assert.equal(f.c.receiptEdits.get(lines[0]).kg,20);
    assert.equal(lines[1].mms_id,'m');assert.equal(lines[1].kg,26);assert(!f.c.receiptEdits.has(lines[1]));
    assert.equal(lines[2].kg,26);assert.equal(f.notifications.length,2);f.check();
  }
  for(const swap of ['sb','LOGIN_USER','CURRENT_USER','table']){
    for(const [t,col,keys] of [['mms','id',ids(121)],['stock_moves','mms_id',['m']]]){
      const f=fixture({mms:records(121),stock_moves:moves});
      f.c.onRead=()=>{
        if(swap==='table')f.DB[t]=[];
        else if(swap==='sb')f.c.sb={...f.c.sb};
        else f.c[swap]=swap==='CURRENT_USER'?'B':{id:'other'};
      };
      await f.c.pullRelatedRows(t,col,keys);
      assert.equal(f.calls.length,1,swap+' must stop subsequent reads for '+t);
      assert.equal(f.DB[t].length,0);assert.equal(f.notifications.length,0);f.check();
    }
  }
  {
    const f=fixture({mms:records(121)});f.c.failAt=2;
    await f.c.pullRelatedRows('mms','id',ids(121));
    assert.equal(f.DB.mms.length,0,'never merge incomplete grouped result');f.check(['read failed']);
    f.c.sb=null;await f.c.pullRelatedRows('mms','id',ids(121));assert.equal(f.calls.length,2);
  }
  console.log('PASS 60 receipts / 4 reads, deduplication, 120-ID chunks, 1000-row pages, realtime merge, draft, session and failure guards');
})().catch(e=>{console.error(e);process.exitCode=1;});

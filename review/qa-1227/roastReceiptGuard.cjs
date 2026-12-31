// Synthetic fixtures only. Test production functions without starting MES or contacting a server.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),a=require('node:assert/strict');
const text=fs.readFileSync(process.argv[2]||'index.html','utf8');
const get=name=>{
  const m=text.match(new RegExp('^(?:async )?function '+name+'\\([^\\n]*?\\{[\\s\\S]*?^\\}', 'm'));a(m,name);return m[0];
};
const script=new vm.Script(text.slice(text.indexOf('const receiptEdits='),text.indexOf('async function takeLineSend('))+('roastDateValid receiptBeanResolver pendingNos rcvInputIssue rcvLineIssue rcvReview takeLineCheck takeLineSend takeLine takeMany takeAll rcvWholeIssue ecPlan reReceive mesAddMms setLine').split(' ').map(get).join('\n'));
const date='2026-12-30',future='2026-12-31',bean='가상 원두';
function fixture(){
  const p={id:'p',bean,plan_date:date,roaster:'S70',plan_kg:100,batch_kg:50,batches:2};
  const lines=[1,2].map((n)=>({id:'l'+n,bean,plan_id:p.id,roast_date:date,in_date:date,kg:41,green_kg:50,batch_no:n,done:false}));
  const DB={roasters:[{id:'m',name:'S70',cap_kg:70}],roasting:[p],roast_lines:lines,mms:[{id:'old',bean:'다른 원두',batch:1,roast_date:date,stock_kg:20}],lots:[{id:'linked',qty:480}]};
  const before=JSON.stringify([[DB.mms[0]],DB.lots]);
  const rows=lines.map(l=>({l,r:p}));
  const sync=[],msg=[],received=new Map();
  const pullAfterReceive=async()=>{
    for(const [id,x] of received){
      const l=lines.find(l=>l.id===id);
      if(l.done)continue;
      l.done=true;l.batch_no=x.batch_no;l.mms_id=id;
      DB.mms.push({id,bean,batch:x.batch_no,roast_date:x.roast_date,in_date:x.in_date,in_kg:x.kg,stock_kg:x.kg});
    }
    p.received_kg=lines.reduce((v,l)=>v+(l.done?l.kg:0),0);p.done=lines.every(l=>l.done);
  };
  const c={DB,openLines:()=>rows,today:()=>date,CURRENT_USER:'QA',sb:{},can:()=>true,requireUser:async()=>true,
    MES_ERR:(code,message)=>({ok:false,code,message}),toast:t=>msg.push(t),uid:()=>1,
    isSmallBatch:()=>false,isBigBatch:()=>false,planPerOfLine:()=>50,fmt:String,batchShort:x=>x.batch||'?',renderAll(){},
    IN_SEL:new Set(),setBusy:()=>()=>{},pullAfterReceive,batchUntouched:()=>true,
    halfTyped:()=>false,typedRender(){},askOnce:f=>f(),ask:async()=>true,
    unreceiveBatch:async()=>{sync.push('unreceive');return true},
    mesEditRoastLine:async x=>{sync.push(['edit',x]);return {ok:true}},
    mesReceiveLine:async x=>{sync.push(['receive',x]);received.set(x.line_id,x);return {ok:true,mms_id:x.line_id}},
    rpc:async(name,p)=>{sync.push([name,p]);return {ok:true}}};
  script.runInNewContext(c);return {c,DB,p,rows,lines,sync,msg,unchanged:()=>a.equal(before,JSON.stringify([[DB.mms[0]],DB.lots]))};
}
(async()=>{
  for(const bad of [
    {kg:51},{kg:99999},{kg:Infinity},{kg:0},{kg:-1},{green_kg:0},
    {in_date:future},{roast_date:future,in_date:future},{roast_date:'2026-02-30'},
    {in_date:'2026-12-28'},{batch_no:100},{batch_no:2},{batch_no:1.2}
  ]){
    const {lines,rows,c,sync,unchanged}=fixture();Object.assign(lines[0],bad);
    const r=await c.takeMany(rows);a.equal(r.ok,0,JSON.stringify(bad));a(r.fail.length);a.deepEqual(sync,[]);
    await c.takeLine('l1');a.deepEqual(sync,[]);unchanged();
  }
  for(const kind of ['weight','no','plan','user','date','green','other client']){
    const {lines,rows,c,sync,p,unchanged}=fixture();
    const review=c.rcvReview(rows);
    if(kind==='user')c.CURRENT_USER='other';
    if(kind==='weight')lines[1].kg=43;
    if(kind==='no')lines[1].batch_no=5;
    if(kind==='plan')p.done=true;
    if(kind==='date')lines[1].roast_date='2026-12-25';
    if(kind==='green')lines[1].green_kg=51;
    if(kind==='other client')c.sb={};
    a.equal((await c.takeMany(rows,review)).ok,0);a.deepEqual(sync,[]);unchanged();
  }
  {
    const {lines,c,rows,sync,unchanged}=fixture();lines[0].batch_no=null;lines[1].batch_no=1;
    lines[0].green_kg=75;lines[0].kg=71;
    lines[1].green_kg=null;lines[1].kg=56;
    a.equal(c.pendingNos(lines).l1,2);a.equal((await c.takeMany(rows)).ok,2);
    a.deepEqual(sync.filter(x=>x[0]==='receive').map(x=>[x[1].batch_no,x[1].kg]),[[2,71],[1,56]]);unchanged();
  }
  {
    const {lines,c,sync,rows,DB}=fixture();lines[0].green_kg=null;lines[0].kg=71;
    a.match(c.rcvLineIssue(lines[0],1),/70kg/);
    lines[0].kg=56;DB.mms.push({bean,roast_date:date,batch:1});
    a.equal((await c.takeMany(rows)).ok,0);a.deepEqual(sync,[]);
  }
  {
    const {lines,c,sync,unchanged}=fixture();c.mesReceiveLine=async()=>{sync.push(['dup']);return {ok:false,code:'dup_batch'}};
    await c.takeLine('l1');a.deepEqual(sync.map(x=>x[0]),['dup']);a.equal(lines[0].batch_no,1);unchanged();
    sync.length=0;c.mesReceiveLine=async()=>undefined;await c.takeLine('l1');a.deepEqual(sync,[]);unchanged();
    a(c.receiptWaiting(bean));
    c.setLine('l1','kg','');a.equal(lines[0].kg,0);
    c.setLine('l1','kg','1,4');a.equal(lines[0].kg,0);
    c.setLine('l1','kg','41.00');a.equal(lines[0].kg,41);
  }
  {
    const {c,lines,p,sync,DB}=fixture();
    a(c.rcvWholeIssue(p,100,2,0));DB.roast_lines=[];
    a.equal(c.rcvWholeIssue(p,100,2,0),'');a(c.rcvWholeIssue(p,150,2,0));
    DB.roast_lines=lines;
    for(const [rd,batch,kg] of [[future,3,44],[date,1,44],[date,3,99999],[date,100,44]]){
      a.equal((await c.mesAddMms({bean,roast_date:rd,batch,kg})).ok,false);a.deepEqual(sync,[]);
    }
    const row={bean,rd:date,inD:date,no:1,kg:44};
    a.equal(c.ecPlan([row])[0].act,'recv');
    for(const bad of [{inD:future},{rd:future},{kg:55},{kg:99999}])a.equal(c.ecPlan([{...row,...bad}])[0].act,'skip');
    const m={id:'old2',bean,roast_date:date,in_date:date,batch:1,stock_kg:41,in_kg:41};
    lines[0].done=true;lines[0].mms_id=m.id;DB.mms.push(m);
    a.equal((await c.reReceive(m,51)).ok,false);a.deepEqual(sync,[]);
  }
  {
    const {lines,c,sync,msg,unchanged}=fixture();
    let confirm='',result;
    c.ask=async t=>{confirm=t;return true}; c.autoSnap=async()=>{}; c.takeManyTell=r=>result=r;
    lines[1].roast_date=future;lines[1].in_date=future;
    await c.takeAll();a.match(confirm,/미래 일정 1개/);a.equal(result.ok,1);a.equal(sync.filter(x=>x[0]==='receive').length,1);
    sync.length=0;lines[0].done=false;lines[0].mms_id=null;c.DB.mms.pop();lines[0].kg=0;await c.takeAll();a.equal(sync.length,0);a(msg.at(-1).includes('중량'));unchanged();
    lines[0].kg=42;c.mesReceiveLine=async()=>({ok:false,code:'already_received'});await c.takeAll();
    a.equal(result.ok,0);a.match(result.fail[0],/이미 입고/);
  }
  {
    const {lines,c,sync,unchanged}=fixture();
    c.pullAfterReceive=async()=>{};
    const r=await c.takeLine('l1');a.equal(r.pendingReview,true);a(c.receiptWaiting(bean));
    a.equal((await c.takeLine('l1')).ok,false);a.equal(sync.length,1);unchanged();
    a.equal(sync[0][1].expected.green_kg,50);a.equal(sync[0][1].expected.kg,41);
    lines[0].done=true;lines[0].mms_id='l1';c.DB.roasting[0].received_kg=41;
    c.DB.mms.push({id:'l1',bean,batch:1,in_kg:41,stock_kg:10,in_date:date,roast_date:date});
    a.equal(c.receiptWaiting(bean),false,'consumed stock is not reset');
  }
  {
    const {lines,c,sync,unchanged}=fixture();
    vm.runInContext(get('mesReceiveLine'),c);
    c.can=k=>k==='roast_in';c.rpc=async(name,args)=>{sync.push([name,args]);return {ok:false,code:'review'}};
    const r=await c.takeLine('l1');a.equal(r.ok,false);a.equal(sync.length,1);
    a.equal(sync[0][0],'receive_roast_checked');
    const data=sync[0][1].p_expected;
    a.deepEqual([data.bean,data.plan_id,data.roast_date,data.batch_no,data.green_kg,data.kg,data.actual_kg],[bean,'p',date,1,50,41,41]);
    c.can=()=>true;lines[0].green_kg=null;c.setLine('l1','kg','39.7');
    await c.takeLine('l1');const e=sync[1][1].p_expected;
    a.deepEqual([e.green_kg,e.kg,e.actual_kg],[null,41,39.7]);unchanged();
  }
  console.log('PASS roasting receipt — dates and actual weights, no partial preflight writes, reserved numbers, stale previews, no duplicate retry, Ecount, quick and corrected receipts, unchanged stock and LOT fixtures');
})().catch(e=>{console.error(e);process.exitCode=1});

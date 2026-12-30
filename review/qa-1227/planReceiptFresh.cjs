// node planReceiptFresh.cjs path/to/index.html
// No app startup or database. Use the weekly dialog + request functions against synthetic stock.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(from,to){
  const i=html.indexOf(from),j=html.indexOf(to,i+from.length);
  assert(i>=0&&j>i,from);return html.slice(i,j);
}
assert.match(html,/RP_LAST = \{ ws, dates, off, past, cur, plans, receiptStock:rpReceiptStock\(ws,cur,plans\)/);
const script=new vm.Script([
  part('function incomingLedger(','function bookedRoast('),
  part('function rpInbound(','const RP_SUN_KEY')
].join('\n'));
const bean='시험블렌드',dates=['2026-12-27','2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01'];
const ws=dates[0],d=dates[3];
function setup(){
  const DB={mms:[],roasting:[{id:'p',bean,plan_date:d,batches:2,plan_kg:108,done:false}],
    roast_lines:[1,2].map(batch_no=>({id:'l'+batch_no,plan_id:'p',bean,batch_no,roast_date:d,kg:54,green_kg:60,done:false}))};
  const els={},calls=[],notices=[];
  const c=vm.createContext({DB,RP:{ws},RP_LAST:null,RP_REQ:{},RP_DN:['일','월','화','수','목','금'],
    document:{createElement:()=>({style:{},querySelector:()=>({}),remove(){delete els[this.id];}}),
      body:{appendChild:e=>{els[e.id]=e;}}},$:id=>els[id],fmt:String,beanCmp:()=>0,xh:String,
    today:()=>d,ensureLines:p=>DB.roast_lines.filter(l=>l.plan_id===p.id),daysLeftOn:()=>1,
    rpCoverLedger:()=>({}),rpCoverOn:()=>0,rpUsable:()=>true,beanInfo:()=>null,
    ROLE:'lead',isManager:()=>true,can:()=>true,VIEW_AS:false,LOGIN_USER:{},sb:{},
    sendingRoastPlan:false,planSettingPending:()=>false,requireUser:async()=>true,ask:async()=>true,
    rwFreshSettings:async()=>true,toast:m=>notices.push(m),setBusy:()=>()=>{},calls,notices,
    uid:()=>String(calls.length),rwProfile:()=>null,batchKgDefault:()=>50,logAudit:()=>{},rpUnresSync:()=>{},
    mesUpsertRoast:async a=>{calls.push(a);return {ok:true,plan_id:'new-plan'};},
    renderRPlan(){
      const actual=DB.mms.reduce((s,m)=>s+(m.hold?0:m.stock_kg),0);
      const plans=[{bean,roast:[0,0,0,120-actual,0,0],fc:[],tgt:[],tgtParts:[],ed:[],end:[],start:actual}];
      c.RP_LAST={ws,cur:true,plans,dates,conf:dates.map(()=>true),past:i=>i<3,ch:[],part:[],off:[],kurCheck:[],
        receiptStock:c.rpReceiptStock(ws,true,plans)};
    }
  });
  script.runInContext(c,{timeout:1200});
  c.receive=(no,kg)=>{
    const line=DB.roast_lines[no-1],plan=DB.roasting[0];
    Object.assign(line,{done:true,mms_id:'b'+no,kg});
    plan.received_kg=(plan.received_kg||0)+kg;
    plan.done=DB.roast_lines.every(x=>x.done);
    DB.mms.push({id:line.mms_id,bean,batch:no,roast_date:d,in_date:d,in_kg:kg,stock_kg:kg});
  };
  c.kg=()=>JSON.parse(c.RP_REQ.preview)[0]?.kg||0;
  c.renderRPlan();
  return c;
}
(async()=>{
  const a=setup();
  a.receive(1,52.8);
  a.rpReqDlg(false);
  assert.equal(a.kg(),13.2,'120 - actual 52.8 - pending 54 at open');
  a.receive(2,55.4);
  await a.rpReqApply();
  assert.equal(a.calls.length,0,'never register stale 13.2');
  assert.equal(a.kg(),11.8,'120 - actual 52.8 - actual 55.4');
  await a.rpReqApply();
  assert.equal(a.calls.length,1);
  assert.equal(a.calls[0].patch.plan_kg,11.8);
  for(const rerender of [false,true]){
    const b=setup();b.rpReqDlg(false);
    assert.equal(b.kg(),12);
    b.ask=async()=>{b.receive(1,54);if(rerender)b.renderRPlan();return true;};
    await b.rpReqApply();
    assert.equal(b.calls.length,0,'receipt during confirmation requires review even with same kg');
    assert.equal(b.kg(),12);
  }
  const c=setup();c.receive(1,53);c.rpReqDlg(false);
  c.DB.mms[0].hold=true;
  await c.rpReqApply();
  assert.equal(c.calls.length,0,'hold invalidates the preview');assert.equal(c.kg(),66);
  const e=setup();e.receive(1,53);e.receive(2,55);e.rpReqDlg(false);
  e.DB.mms.reverse();assert.equal(e.rpStockChanged(e.RP_LAST),false,'stable across ordering');
  e.DB.mms[0].stock_kg-=3;
  await e.rpReqApply();assert.equal(e.calls.length,0);assert.equal(e.kg(),15);
  console.log('PASS weekly current stock refresh on open, partial and final actual weights, confirmation, hold and usage');
})().catch(e=>{console.error(e);process.exitCode=1;});

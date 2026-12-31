'use strict';
// Simulated realtime events and clock. No application boot, network, accounts or persistent state.
const vm=require('node:vm'),assert=require('node:assert/strict'),fs=require('node:fs');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b){
  const i=html.indexOf(a),j=html.indexOf(b,i+1);
  assert(i>0&&j>i,a);return html.slice(i,j);
}
const script=new vm.Script(part('let RT_CH =','async function pullWhere(')+
  part('function startRealtime(){','/* ══ 자동 새로고침'));
const roast=['mms','stock_moves','roast_lines','roasting','audit'];
function fixture(){
  let now=20000,seq=0,receive,screen='roast';
  const tasks=new Map(),draws=[],notices=[],events={};
  const channel={on(_,opts,fn){receive=fn;return this;},subscribe(){return this;}};
  const c=vm.createContext({
    DB:{},dbMode:'supabase',LOGIN_USER:{},CURRENT_USER:'test',sb:{channel:()=>channel,auth:{onAuthStateChange(){}}},
    TABLES:[...roast,'orders','workers','app_users','perms','holds','products','materials'],
    tb:t=>'mock_'+t,SETTINGS:{},applySetting:(k,v)=>{c.SETTINGS[k]=v;},notifySetting(){},
    document:{querySelector:()=>({id:'s-'+screen}),addEventListener:(name,fn)=>{events[name]=fn;}},
    window:{requestIdleCallback:true},requestIdleCallback(){},Date:{now:()=>now},performance,
    setTimeout:(fn,ms)=>{tasks.set(++seq,{fn,at:now+ms});return seq;},clearTimeout:id=>tasks.delete(id),
    console:{debug(){},warn:console.warn},$(){},pasteDrawingPaused:()=>false,movingTable:()=>false,
    orderDrawsPlan:()=>false,REPORT_ON_OPEN:new Set(),SPEED:{bg:true},mergeDraws(){},
    sortMasters(){},fillBeanList(){},menuBadges(){},keepFocus:fn=>fn(),render:s=>draws.push(s),
    notifyChange:(t,prev,row)=>notices.push([t,row.id]),errQuiet:e=>{throw e;}
  });
  script.runInContext(c);c.startRealtime();
  function tick(ms){
    const until=now+ms;
    for(let n=0;n<50;n++){
      const job=[...tasks].sort((a,b)=>a[1].at-b[1].at)[0];
      if(!job||job[1].at>until){now=until;return;}
      tasks.delete(job[0]);now=job[1].at;job[1].fn();
    }
    throw Error('Unexpected redraw loop');
  }
  const send=(t,row,eventType='UPDATE')=>receive({table:c.tb(t),eventType,
    new:eventType==='DELETE'?null:row,old:eventType==='DELETE'?row:null});
  return {c,send,tick,draws,notices,tasks,events,go:s=>{screen=s;}};
}
{
  const {c,send,tick,draws}=fixture();
  c.dbMode='need_login';c.LOGIN_USER=null;
  send('mms',{id:1,kg:15},'INSERT');tick(2000);
  assert.equal(c.DB.mms,undefined);assert.deepEqual(draws,[]);
}
{
  const {c,send,tick,draws,notices,tasks}=fixture();
  const end=c.beginBulkLive(roast),changes=new Map();
  c.rtApply.readers=new Set([changes]);
  for(let n=0;n<6;n++){
    for(const t of roast)send(t,{id:n,kg:26},'INSERT');
    tick(200);
  }
  assert.equal(c.DB.mms.length,6);assert.equal(changes.get('mms').ids.size,6);
  assert.equal(notices.length,30);assert.deepEqual(draws,[]);
  end();end();tick(2000);assert.deepEqual(draws,['roast']);assert.equal(tasks.size,0);
  const done=c.beginBulkLive(roast);
  send('mms',{id:1,kg:30});assert.equal(c.DB.mms[1].kg,30);
  c.render('roast');done(true);tick(2000);assert.equal(draws.length,2);
  send('mms',{id:1,kg:31});tick(130);assert.equal(draws.length,3);
}
{
  const {c,send,tick,draws}=fixture();
  const outer=c.beginBulkLive(roast),inner=c.beginBulkLive(['materials']);
  send('materials',{id:1});inner();tick(140);assert.deepEqual(draws,[]);
  send('mms',{id:1});
  assert.throws(()=>{try{throw Error('failed save');}finally{outer();}},/failed save/);
  tick(2000);assert.deepEqual(draws,['roast']);
  const slow=c.beginBulkLive(roast);
  for(let i=0;i<9;i++){send('mms',{id:1,kg:i});tick(200);}
  assert.equal(draws.length,2);slow();tick(500);assert.equal(c.DB.mms[0].kg,8);
}
{
  const {c,send,tick,draws}=fixture();
  const end=c.beginBulkLive([...roast,'workers','orders','app_users','perms','holds']);
  send('products',{id:1});tick(100);send('mms',{id:1});tick(25);
  assert.equal(draws.length,1,'a bulk event must not cancel an unrelated pending refresh');
  send('settings',{key:'test',value:1});tick(130);assert.equal(c.SETTINGS.test,1);assert.equal(draws.length,2);
  for(const [t,row,kind] of [['workers',{id:1}],['orders',{id:1}],['mms',{id:1,hold:true}],
    ['roasting',{id:2,cancelled_at:'now'}],['mms',{id:1},'DELETE']]){
    const before=draws.length;send(t,row,kind);tick(1);assert.equal(draws.length,before+1,t);
  }
  assert.equal(c.DB.mms.length,0);
  for(const t of ['app_users','perms','holds']){
    const before=draws.length;send(t,{id:1});tick(130);assert.equal(draws.length,before+1,t);
  }
  end(true);
}
for(const change of ['screen','LOGIN_USER','CURRENT_USER','sb']){
  const {c,send,tick,draws,go}=fixture(),end=c.beginBulkLive(roast);
  if(change==='screen')go('stock');else c[change]=change==='CURRENT_USER'?'other':{};
  send('mms',{id:1});tick(130);assert.deepEqual(draws,[change==='screen'?'stock':'roast']);end();
}
{
  const {c,send,tick,draws,events}=fixture(),end=c.beginBulkLive(roast);
  c.document.activeElement={tagName:'INPUT',type:'text',closest:()=>true};
  send('mms',{id:1});end();tick(200);assert.deepEqual(draws,[]);
  c.document.activeElement=null;events.focusout();tick(200);assert.deepEqual(draws,['roast']);
}
console.log('PASS bulk realtime: 30 immediate events, 1 redraw, nested scopes, failure, timeout, urgent events, screen, session and focus');

'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8'),prev=process.argv[3]&&fs.readFileSync(process.argv[3],'utf8');
const noop=()=>{};
function grab(h,start,end){const i=h.indexOf(start),j=h.indexOf(end,i+start.length);assert(i>=0&&j>i,start);return h.slice(i,j);}
function func(h,k){const a=h.indexOf('function '+k+'(');assert(a>0,k);return h.slice(a,h.indexOf('\n}',a)+2);}
function one(h,k){return grab(h,'function '+k+'(','\n');}
function renderTraceTest(h,n,fixed){
 const DB={mms:[],logs:[],consumptions:[],orders:[],materials:[{id:1}]};
 for(let i=0;i<n;i++){
  DB.mms.push({id:i,bean:'bean'+i,batch:i,roast_date:'2020-03-'+i});
  DB.logs.push({id:'l'+i,serial:'serial-'+i,work_date:'2020-03-'+i,product_id:i%3?'one':'two',lot:'lot-'+i,void_of:i%9?null:'void'});
  DB.consumptions.push({log_id:'l'+i,mms_id:i,used_kg:0.21,batch_code:'Code'+i},{log_id:'l'+i,mms_id:i,used_kg:'0.34',cancelled_at:i%7?'2020':null,batch_code:'XX'+i});
  DB.orders.push({id:i,order_no:'wo-'+i,log_id:'l'+i,product_id:i%3?'one':'two',status:'검수완료',qc_by:'A'});
  if(i%17===0)DB.orders.push({...DB.orders.at(-1),qc_by:'B',status:'출고완료'});
 }
 const data={trQ:{},trProd:{},trOld:{},trOut:{}}, before=JSON.stringify(DB);
 let scans=0,ledger=0;
 const ctx=vm.createContext({DB,$:k=>data[k],PRODS:()=>[],oldLimited:()=>false,trSelBar:noop,setTimeout:noop,batchFull:m=>m.batch,batchNo:m=>m.batch,batchShort:m=>m.batch,batchLabel:m=>m.batch,batchCard:m=>'M'+m.id,lotLedger:()=>{ledger++;return [{lot:'match-ledger',moves:[]}]},unitOf:()=>'',TR_SHOWN:[],TR_SEL:new Set(['log:l1']),canPurge:()=>true,pName:l=>l.id,dtFull:String,xh:String,fmt:String,uxReportNumbers:JSON.stringify,CONSL:()=>{scans++;return DB.consumptions.filter(c=>!c.cancelled_at)}});
 vm.runInContext(func(h,'renderTrace')+'\n'+grab(h,'function traceLogList(','function traceLogDlg('),ctx);
 function run(q,pid=''){
  data.trQ.value=q;data.trProd.value=pid;scans=0;ledger=0;
  let t=performance.now();ctx.renderTrace();let ms=performance.now()-t;
  if(fixed && (q||pid))assert.equal(scans,1);
  if(fixed && !q)assert.equal(ledger,0);
  return {s:data.trOut.innerHTML,sel:ctx.TR_SHOWN.join(','),ms,scans};
 }
 const checks=[[''],['','one'],['wo-16'],['serial-1','one'],['code13'],['xx1'],['xx7'],['bean8'],['match-ledger'],['nomatch'],['lot-12']].map(a=>run(...a));
 assert.equal(JSON.stringify(DB),before);
 const old=checks[5].s;DB.consumptions[3].cancelled_at=null;assert.notEqual(run('xx1').s,old);
 const trials=Array.from({length:5},()=>run('code')).sort((a,b)=>a.ms-b.ms);
 const {ms}=trials[2];
 return {checks:checks.concat(trials[2]).map(({s,sel})=>[s,sel]),ms:+ms.toFixed(2),scans};
}
function nav(h,fixed){
 let cur='home',locks=0,draws=[],reads=0,blocked=false;
 const body={scrollTop:99},screens=['home','base','stock','find','trace','capa','log'].map(s=>({id:'s-'+s,classList:{contains:k=>k==='on'&&cur===s,toggle:(k,v)=>{if(v)cur=s;}},querySelector:()=>body}));
 const data={'s-find':screens[3],fdReturn:{},trProd:{value:'old'},fdTbl:{closest:()=>body},trQ:{value:'q'},capaFrom:{value:'2020-01-01'},capaTo:{value:'2020-01-03'},fdFrom:{},fdTo:{},fdQ:{value:'abc'},tabBar:{querySelector:()=>ph,offsetHeight:35},'s-stock':screens[2]};
 const ph={dataset:{}};const menu=['find','stock','trace','log'].map(s=>({s,n:s}));const b={classList:{contains:()=>false},style:{}};
 const c=vm.createContext({$:s=>data[s],document:{body:{classList:{toggle:noop}},documentElement:{style:{setProperty:noop}},querySelector:q=>q==='.screen.on'?screens.find(e=>e.id==='s-'+cur):null,querySelectorAll:q=>q==='.screen'?screens:[]},window:{scrollTo:noop},STATION_SCREENS:{},EMBED:false,uxStock:{mode:'manager'},fdTab:'prod',uxMenuAllowed:()=>!blocked,uxCanBatch:()=>true,ROLE:'admin',closeFloatDlgs:noop,stationLeave:noop,stationRender:noop,accApply:noop,updateFavBtn:noop,errQuiet:e=>{throw e},render:s=>{({stock:c.renderStock,trace:c.renderTrace,find:c.renderFind})[s]();c.applyRoleLock();},renderStock:()=>draws.push(c.uxStock.mode),renderTrace:()=>draws.push(data.trQ.value),renderFind:()=>draws.push(c.fdTab),applyRoleLock:()=>{locks++;c.paneApply();},uxSync:noop,basePendCount:()=>0,mainScr:()=>cur,menuBtn:()=>b,menuShown:()=>true,paneScreens:()=>{reads++;return menu},PANE:{on:true,mode:'full',cur:'home',tabs:['home']},PANE_ADD:false,PANE_MAX_TABS:8,paneInit:noop,paneOk:()=>true,paneSave:noop});
 if (fixed) vm.runInContext('let fdReturnScroll=null;'+func(h,'fdVisit'),c);
 vm.runInContext(['go','uxStockMode','uxShowStock','uxNavItems','paneTabsFix','paneNote','paneHeadHTML','paneApply'].map(k=>func(h,k)).concat(['openTraceQ','logToFind','setFdTab','paneAutoTab'].map(k=>one(h,k)),grab(h,'function capaToFind(','function logToFind(')).join('\n'),c);
 const calls=[];
 const test=(fn,want)=>{draws=[];locks=0;reads=0;fn();assert.equal(draws.at(-1),want);assert.ok(locks>0);if(fixed){assert.equal(draws.length,1);assert.equal(locks,1);assert.equal(reads,1);}calls.push([want,draws.length,locks,reads]);};
 for(const mode of ['manager','board','batch']){cur='home';body.scrollTop=55;test(()=>c.uxShowStock(mode),mode);assert.equal(body.scrollTop,0);}
 blocked=true;cur='home';draws=[];c.uxShowStock('board');assert.equal(draws.length,0);assert.equal(cur,'home');blocked=false;
 if(fixed){
   const tabs=c.uxNavItems('lookup','find');
   assert.deepEqual(Array.from(tabs,t=>t[1]),['find','trace']);
   test(()=>vm.runInContext(tabs[0][2],c),'prod');
   for (const tab of ['bean','mat']) test(()=>c.go('find',{findTab:tab}),tab);
   test(()=>vm.runInContext(tabs[1][2],c),'q');
   test(()=>vm.runInContext(tabs[0][2],c),'mat');
   test(()=>vm.runInContext(c.uxNavItems('count','find')[3][2],c),'adj');
 }else{ for(const [k,i,x] of [['lookup',0,'prod'],['lookup',1,'bean'],['lookup',2,'mat'],['count',3,'adj']]){test(()=>vm.runInContext(c.uxNavItems(k,'find')[i][2],c),x);}}
 test(()=>c.logToFind(),'prod');test(()=>c.capaToFind(),'prod');assert.equal(data.fdFrom.value,data.capaFrom.value);assert.equal(data.fdTo.value,data.capaTo.value);assert.equal(data.fdQ.value,'');
 test(()=>c.openTraceQ('q-new'),'q-new');
 let summary=[calls.length,...[1,2,3].map(i=>calls.reduce((t,r)=>t+r[i],0))];
 if(fixed){cur='base';c.basePendCount=()=>2;c.ask=async()=>null;draws=[];const old=c.uxStock.mode;c.uxShowStock('board');assert.equal(draws.length,0);assert.equal(old,c.uxStock.mode);}
 return summary;
}
const n=1200;
if(prev){
 const x=renderTraceTest(prev,n,false),y=renderTraceTest(html,n,true);assert.deepEqual(y.checks,x.checks);
 console.log('PASS 12 trace results exactly equal and cancellation reload. Synthetic',n,'logs',n*2,'consumptions, medians ms',x.ms,'->',y.ms,'active consumption scans',x.scans,'->',y.scans);
 console.log('menu events [routes, renders, lock checks, tab menu reads]',nav(prev,false),'->',nav(html,true));
}else{console.log('PASS',renderTraceTest(html,n,true).scans,nav(html,true))}
// Production lookup never displays pause reasons. Both analysis rows still need them.
function checkEvents(h,small){
 const n=small?3:1100,ids=Array.from({length:n},(_,i)=>'o'+i),d='2026-12-30';
 const DB={orders:ids.map((id,i)=>({id,log_id:'l'+i,status:'생산완료',pause_sec:180})),
   logs:ids.map((id,i)=>({id:'l'+i,product_id:'p',work_date:d,worker:'B',qty_ea:2})),order_workers:[],qc_rejections:[]};
 let reads=0;
 const events=ids.flatMap(order_id=>['resume','qc_pass','start','done'].map(event=>({order_id,event,note:'점검 · 중단 3분'})));
 Object.defineProperty(DB,'order_events',{get:()=>{reads++;return events;}});
 const c=vm.createContext({DB,fdTab:'prod',logLive:()=>true,prodById:()=>({id:'p',name:'원두',spec_g:500}),specLabel:String,
   workTime:o=>({pause:o.pause_sec,elapsed:780,active:600}),lossOf:()=>0,fdBatchOf:()=>''});
 vm.runInContext(grab(h,'const CAPA_IX =','const CAPA_MIN_SEC =')+'\n'+func(h,'fdRows'),c);
 const start=performance.now(),out=c.fdRows(),ms=performance.now()-start,lookups=reads;
 assert.equal(out.length,n);assert.equal(out[0].t.pause,180);
 if(small){
  assert.equal(lookups,0);
  const rows=c.capaRows(d,d);
  for(const row of rows){assert.equal(row.pauses[0].reason,'점검');assert.equal(row.pauses[0].sec,180);}
  assert.equal(rows.length,n);
 }
 return {out:JSON.stringify(out),ms,lookups};
}
checkEvents(html,true);
if(prev){
 const p=checkEvents(prev,false),f=checkEvents(html,false);
 assert.equal(f.out,p.out);assert.equal(f.lookups,0);
 console.log('PASS production lookup 1100 rows, pause event scans',p.lookups,'->',f.lookups,'ms',p.ms.toFixed(2),'->',f.ms.toFixed(2));
}

// The tab header reflects the actual selected route, also on a secondary screen.
for(const mode of ['full','split','float']){
 const keys=['stock','trace','find','loss','matuse','capa','log'];
 const c={PANE:{mode,cur:'trace',tabs:['stock','find','trace','matuse','loss','capa']},PANE_MAX_TABS:8,PANE_ADD:true,
   current:mode==='full'?'trace':'find',mainScr:()=>c.current,show:keys,menuShown:b=>c.show.includes(b.dataset.s),
   document:{querySelectorAll:()=>keys.map(s=>({dataset:{s},querySelector:()=>({textContent:s})}))}};
 vm.runInNewContext(grab(html,'const paneScreens =','function paneInit(')+one(html,'paneAutoTab')+'\n'+func(html,'paneTabsFix')+'\n'+func(html,'paneHeadHTML'),c);
 c.paneTabsFix();
 assert.deepEqual([...c.PANE.tabs],['stock','trace','matuse','capa']);
 assert.equal(c.PANE.cur,'trace');
 assert.equal(c.paneHeadHTML().split('통합 조회·이력추적').length-1,2); // Title and label of one tab.
 if(mode==='full')c.current='find';else c.PANE.cur='find';
 c.paneTabsFix();
 assert.deepEqual([...c.PANE.tabs],['stock','find','matuse','capa']);
 c.show=['stock','trace','capa'];c.PANE.tabs=['stock','trace','capa'];c.current='trace';c.PANE.cur='trace';
 c.paneTabsFix();
 assert.deepEqual([...c.PANE.tabs],['stock','trace','capa']);
 assert.doesNotMatch(c.paneHeadHTML(),/통합 조회/);
}
console.log('PASS merged primary and secondary tabs, saved order and trace-only view');

// node screenPerf.cjs candidate.html [previous.html] — isolated data only. No browser, DB or RPC.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const read=file=>fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n');
const html=read(process.argv[2]||'index.html'),old=process.argv[3] && read(process.argv[3]);
const line=(s,key)=>{const i=s.indexOf('\n'+key);assert(i>=0,key);return s.slice(i+1,s.indexOf('\n',i+1))};
const fn=(s,name)=>{const first=line(s,'function '+name+'('),i=s.indexOf(first);return first.endsWith('}') ? first : s.slice(i,s.indexOf('\n}',i)+2)};
const range=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i);assert(i>=0&&j>i,a);return s.slice(i,j)};
const nop=()=>{};
function measure(f){const t=performance.now(),out=f();return {out,ms:Math.round((performance.now()-t)*10)/10}}
function report(s){
  let ledger=0;
  const DB={orders:[],logs:[],qc_rejections:[],material_moves:[],materials:[{id:'m',unit:'m',stock:480},{id:'b',unit:'장',stock:18}]};
  const lots={m:[{lot:'one',qty:3.4,at:'2026-12-01'},{lot:'two',qty:570,at:'2026-12-01'}],b:[{lot:'three',qty:555,at:'2026-12-01'}]};
  for(let i=0;i<600;i++)DB.material_moves.push({id:i,material_id:i%2?'b':'m',at:'2026-12-29',qty:i%2?-1:-0.4});
  DB.material_moves.push({id:891,material_id:'m',qty:200,note:'LOT note-only'},{id:892,material_id:'gone',qty:1});
  for (let i=0;i<200;i++){
    DB.orders.push({id:i,split_from:i%4? i-i%4:undefined,status:i%2?'검수완료':'출고완료',qty_done:10,qc_at:'2026-12-29'});
    DB.logs.push({id:i,work_date:'2026-12-29'});
    if (i%3===0) DB.qc_rejections.push({order_id:i,stage:i%2?'ship':'qc',qty_affected:i%5+1});
  }
  DB.qc_rejections.push({order_id:0,stage:'ship',qty_affected:2});
  const before=JSON.stringify({DB,lots});
  const c=vm.createContext({DB,fdTab:'mat',matById:id=>DB.materials.find(m=>m.id===id),lotRefLog:()=>null,
    fdMoveUnit:(m,M)=>M?.unit,matLots:()=>lots,isMeterLot:M=>M.id==='m',logLive:()=>true,prodById:()=>null,
    specLabel:String,lotOf:()=>'',fdBatchOf:()=>'',capaRow:l=>({p:{name:'test'},o:DB.orders[l.id],workers:[]})});
  vm.runInContext(['lotLedger','lotLedgerRows','fdRows'].map(f=>fn(s,f)).join('\n'),c);
  const ledgerFn=c.lotLedger;c.lotLedger=M=>{ledger++;return ledgerFn(M)};
  const {out,ms}=measure(()=>c.fdRows());
  assert.equal(out.length,602);assert.equal(out[16].lot,'one');assert.equal(out[18].lot,'two');
  assert.equal(out[600].lot,'note-only');assert.equal(out[601].lot,'');
  const firstLedger=ledger;
  if (s===html) assert.equal(firstLedger,2);
  const result={mat:out};
  for (const tab of ['prod','worker','mach','loss','qc','ship']) {c.fdTab=tab;result[tab]=c.fdRows()}
  assert.equal(result.prod[0].rej,1+4+2);assert.equal(result.prod[3].rej,4);
  assert.equal(result.ship[0].handling,'출고 반려 있음');
  assert.equal(result.qc.filter(x=>x.oid===0).length,2);
  const json=JSON.stringify(result);
  assert.equal(JSON.stringify({DB,lots}),before);
  if(s===html){
    lots.m[0].lot='changed';c.fdTab='mat';assert.equal(c.fdRows()[0].lot,'changed');
    assert.equal(ledger,4);
    DB.qc_rejections=[];c.fdTab='prod';assert.equal(c.fdRows()[0].rej,0);
  }
  return {json,ledger:firstLedger,ms};
}
function badges(s){
  const DB={orders:[],order_events:[],qc_rejections:[]};
  const statuses=['생산중','생산완료','대기','검수완료','출고완료','폐기'];
  for(let i=0;i<2000;i++){
    DB.orders.push({id:i,status:statuses[i%6],qty_done:15});
    DB.order_events.push({order_id:i,event:'create',seq:1},{order_id:i,seq:2,event:i%2?'qc_qty_diff':'qc_reject',at:'2026-12-22',note:'{"received":17}'});
    if(i%12===0) DB.qc_rejections.push({order_id:i,handling:'deleted',created_at:'2026-12-23'});
    if(i%12===1) DB.order_events.push({order_id:i,seq:3,event:'qc_qty_ack'});
    if(i%18===0) DB.order_events.push({order_id:i,seq:3,event:'qc_reject',at:'2026-12-24'});
  }
  const before=JSON.stringify(DB);
  let badge;
  const b={querySelector:()=>badge,appendChild:x=>badge=x};
  const c=vm.createContext({DB,document:{querySelector:()=>b,createElement:()=>({remove:()=>badge=null})},errQuiet:e=>{throw e}});
  const names=['qtyFlag','qcFlow','rejClosed','workBadge'];if(s===html)names.push('workAlertCounts');
  vm.runInContext(names.map(k=>fn(s,k)).join('\n'),c);
  const {ms}=measure(()=>c.workBadge());
  const snapshot=JSON.stringify(badge);
  assert.equal(badge.textContent,'99+');
  const expected={rej:DB.orders.filter(o=>c.qcFlow(o)==='조치 필요').length,qf:DB.orders.filter(o=>c.qtyFlag(o)).length};
  assert.equal(badge.title,'검수 반려 '+expected.rej+'건 — 조치 필요 · 검수 수량 확인 '+expected.qf+'건');
  if(s===html)assert.equal(JSON.stringify(c.workAlertCounts()),JSON.stringify(expected));
  assert.equal(JSON.stringify(DB),before);
  DB.order_events=[]; c.workBadge(); assert.equal(badge,null);
  return {snapshot,ms};
}
function schedules(s) {
  let cur='work',modal=false,now=10000;
  const queue=[],draws=[],badges=[],sync=[];
  const c=vm.createContext({
    document:{querySelector:()=>({id:'s-'+cur}),activeElement:null},console:{warn:e=>{throw e},debug:nop},performance,
    Date:{now:()=>now},LAST_TYPE_AT:0,SPEED:{all:false,bg:false,typed:false},RT_TIMER:null,RT_PENDING:false,PLAN_REST:null,
    setTimeout:f=>queue.push(f),clearTimeout:nop,window:{requestIdleCallback:true},requestIdleCallback:f=>queue.push(f),
    $:id=>id==='miLotDlg'&&modal?{}:null,typingNow:()=>false,sortMasters:nop,fillBeanList:nop,condTidy:nop,migrateMaterials:nop,
    matDedupeView:nop,renderOne:x=>draws.push(x),render:x=>draws.push(x),keepFocus:f=>f(),stationRender:nop,STATION_SCREENS:{},
    errQuiet:e=>{throw e},applyRoleLock:nop,costcoAutoSoon:nop,syncUserUI:()=>sync.push(true),grindBadge:()=>badges.push('grind')
  });
  for (const x of ['work','qc','pqc','mt']) c[x+'Badge']=()=>badges.push(x);
  vm.runInContext([range(s,'const REPORT_ON_OPEN =','function renderAll('),fn(s,'renderAll'),line(s,'function menuBadges('),
    range(s,'const SCREENS = [','function liveRender('),fn(s,'liveRender'),fn(s,'renderRestIdle')].join('\n'),c);
  const drain=()=>{let limit=150;while(queue.length){assert(--limit>0,'stuck');queue.shift()()}};
  c.renderAll();drain();assert.equal(draws.length,20);assert(!draws.includes('base'));assert.deepEqual(badges.sort(),['grind','mt','pqc','qc','work']);
  draws.length=0;c.renderAll();drain();assert.equal(draws.length,16);assert(!draws.includes('base'));
  cur='base';draws.length=0;c.renderAll();assert.equal(draws.filter(s=>s==='base').length,1);
  cur='work';draws.length=0;c.renderAll();drain();assert.equal(draws.length,16);
  const blocked=['find','capa','trace','matuse','stock','cal','log','base'];
  for(const x of blocked) assert(!draws.includes(x));
  cur='stock';draws.length=0;c.renderAll();assert.equal(draws.filter(x=>x==='stock').length,1);
  for(const method of ['renderRestIdle','renderAll','liveRender']){
    c.SPEED.all=true;cur='work';draws.length=0;
    c[method](cur);if(method==='liveRender') queue.shift()();
    const n=draws.length;
    c.LAST_TYPE_AT=now;cur='plan';queue.shift()();assert.equal(draws.length,n);
    now+=2000;modal=true;queue.shift()();assert.equal(draws.length,n);
    modal=false;drain();assert(!draws.includes('plan'));assert(draws.includes('qc'));
    for(const x of blocked) assert(!draws.includes(x));
  }
  draws.length=0;cur='find';c.liveRender();drain();assert.equal(draws[0],'find');
  draws.length=0;cur='matin';modal=true;c.liveRender();drain();assert(c.RT_PENDING);assert.equal(draws.length,0);
  modal=false;c.liveRender();drain();assert.deepEqual(draws,['matin']);assert(!c.RT_PENDING);
  c.document.activeElement={tagName:'INPUT',type:'text',closest:()=>true};cur='work';draws.length=0;
  c.liveRender();drain();assert(c.RT_PENDING);assert.equal(draws.length,0);
  c.document.activeElement=null;c.liveRender();drain();assert(!c.RT_PENDING);assert.equal(draws[0],'work');
  c.SPEED.bg=true;draws.length=0;c.liveRender();drain();assert(!draws.includes('dash'));
}
const sorted=s=>{const c=vm.createContext({beanRank:()=>1,mmsCodeOf:x=>x,codeOrd:x=>x});vm.runInContext([line(s,'const natCmp ='),line(s,'const beanCmp ='),'globalThis.sortFn=beanCmp;'].join('\n'),c);return ['하바나','하바나','MMS001','MMS023','MMS007','과일','원두','test','TEst','',null,'02','2'].sort(c.sortFn)};
schedules(html);
const r=report(html),b=badges(html);
if(old){
  const ro=report(old),bo=badges(old);
  assert.equal(r.json,ro.json);assert.equal(b.snapshot,bo.snapshot);assert.deepEqual(sorted(html),sorted(old));
  console.log('Synthetic 602 moves, LOT ledger calls',ro.ledger,'->',r.ledger,'elapsed ms',ro.ms,'->',r.ms);
  console.log('Synthetic 2000 orders, work badge ms',bo.ms,'->',b.ms);
}
console.log('PASS hidden tab switch, typing, LOT dialog, initial/target render, badges, seven query tabs, first LOT per split, fresh data and unchanged inputs');

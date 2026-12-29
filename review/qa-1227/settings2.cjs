'use strict';
// node settings2.cjs path/to/index.html. In-memory settings and waiting work orders. No browser or network.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b){
  const i=html.indexOf(a),j=html.indexOf(b,i);assert(i>=0&&j>i,a);
  return html.slice(i,j);
}
const code=new vm.Script([
  part('const SHELF_LIFE_DEF =','/* ── 연결설정 화면'),
  part('const SETTINGS = {};','/* ═════'),
  part('const BUF_TODAY_KEY =','/* 원두 상태 한 줄'),
  part('const SAFETY_AUTO_KEY =','/* 품목 하나의 계획'),
  part('async function syncOrdersToPlan(', 'async function planSyncAfterDelete('),
  ...(html.includes('function matPlanIssue(')?[part('function matPlanIssue(', 'function renderMatNeed(')]:[]),
  part('const planMadeValid =', 'const tallyLeft ='),
  part('function ordStaleFp(', 'async function addOrder('),
  'Object.assign(globalThis,{SETTINGS,planSettingPending,loadSettings,applySetting,setBufToday,saveBufDraft,setSafetyAuto});'
].join('\n'));
const day='2026-12-27',safe='plan.safety_auto',buf='cfe_buffer_today',clone=x=>JSON.parse(JSON.stringify(x));
function fixture(){
  const p={id:'p',name:'QA',spec_g:200},o={id:'o',product_id:'p',qty_done:0,qty_plan:90,status:'대기',channel:'일반',work_date:day};
  const db={[buf]:{[day]:{p:10}},[safe]:false};
  const writes=[],notes=[],noop=()=>{};
  const c={db,o,p,notes,writes,DB:{tallies:[],orders:[o],machines:[]},LOGIN_USER:{id:'u'},CURRENT_USER:'u',dbMode:'supabase',
    seed:60,cache:clone(db),localStorage:{getItem:()=>JSON.stringify(c.cache),setItem:(_,s)=>c.cache=JSON.parse(s)},hasMesLoginVerified:()=>true,
    requireUser:async()=>true,can:()=>true,keepFocus:f=>f(),renderAll:noop,renderPlan:noop,toast:x=>notes.push(x),logAudit:noop,
    dayAfter:()=>day,tallyDay:()=>day,numOf:Number,fmt:String,uid:()=>String(writes.length),setTimeout:()=>0,clearTimeout:noop,errQuiet:noop,console:{info:noop},
    tb:x=>x,sb:{from:table=>({select:(cols,optsQuery)=>{
      if (table==='products')return{in:()=>({data:[{id:p.id}]})};
      const read=keys=>({data:c.empty?null:keys.filter(k=>k in db).map(key=>({key,value:clone(db[key])})),error:c.error});
      if(optsQuery?.count==='exact')return {order:()=>({limit:n=>({count:Object.keys(db).length,...read(Object.keys(db).sort().slice(0,n))})})};
      return cols==='*'? read(Object.keys(db)):{in:(_,keys)=>read(keys)};
    }})},
    rpc:async(name,{p_key:k,p_value:v})=>{
      assert.equal(name,'set_setting');
      if(c.reject)return {ok:false,code:'forbidden'};
      db[k]=clone(v);
      if(c.lost)throw Error('lost response');
      if(c.network)return {ok:false,code:'network'};
      if(c.emptyReply)return null;
      if(c.readLost)c.error=true;
      return {ok:true};
    },
    amount:()=>c.seed+Number(c.SETTINGS[buf]?.[day]?.p||0)+(c.SETTINGS[safe]?8:0),
    planOrderDiff:d=>({d,channels:new Map(),many:[],gone:c.erase?[o]:[],changed:c.erase?[]:[{o,from:o.qty_plan,to:c.amount()}],n:1}),
    teamCheckProducts:()=>null,prodById:()=>p,ask:async(_,opt)=>{if(!opt?.only)c.duringAsk?.();return true;},
    autoSnap:async()=>c.duringSnap?.(),pullWhere:async()=>{},mesDeleteOrder:async a=>{writes.push(['delete',a.order_id]);return {ok:true};},
    mesEditOrder:async a=>{writes.push(['edit',a.patch.qty_plan]);return {ok:true};},
    ordAddRows:()=>[],planAlloc:{},orderChannelReview:()=>new Map(),planRows:()=>[{p,ea:c.amount()}],
    allocate:rows=>{for(const r of rows){r.alloc={};r.unalloc=r.ea;}},planBatches:noop,chQueue:()=>({q:[],def:'일반',buf:0}),splitByBatch:()=>[],planSplit:false,
    mixOf:()=>null,matActive:m=>m.active!==false,isLabelMat:()=>false,unitOf:()=> '장',
    needOf:(prod,ea)=>[{b:{qty:1},M:{id:'b',stock:c.short?-1:100,name:'봉투'},need:ea}],
    shareBatches:()=>'',labelNeed:()=>({bundles:1}),labelPick:()=>'',serialOfBatches:()=>({short:'S'}),labelOf:()=>null,
    $:()=>null,ensureLabels:()=>[],ordsOf:()=>[],costcoCarry:()=>[],isFullPack:()=>true,PACK_FULL:'F',PACK_LABEL:'L',
    mesCreateOrders:async a=>{writes.push(['create',a.draft[0].qty]);return {ok:true};},
    finSnapTake:noop,specAuto:()=>false,syncMatTasks:async()=>{},mtOf:()=>[],go:noop
  };
  code.runInNewContext(c,{timeout:2000,contextCodeGeneration:{strings:false,wasm:false}});
  return c;
}
let ok=0,bad=0;
async function test(label,fn){
 const c=fixture();await c.loadSettings();
 try{await fn(c);ok++;console.log('PASS',label);}
 catch(e){bad++;console.log('FAIL',label,JSON.stringify(c.writes),e.message.slice(0,100));}
}
(async()=>{
 for(const action of ['syncOrdersToPlan','makeOrders']){
  const name=action==='makeOrders'?'create':'edit';
  await test('confirmed '+name,async c=>{await c[action](day);assert.deepEqual(c.writes,[[name,70]]);});
  await test('buffer pending '+name,async c=>{c.setBufToday('p','0');await c[action](day);assert.deepEqual(c.writes,[]);});
  await test('change during confirmation '+name,async c=>{c.duringAsk=()=>c.applySetting(buf,{[day]:{p:0}});await c[action](day);assert.deepEqual(c.writes,[]);});
  await test('pending during confirmation '+name,async c=>{c.duringAsk=()=>c.setBufToday('p','4');await c[action](day);assert.deepEqual(c.writes,[]);});
  for(const mode of ['lost','network','emptyReply','readLost'])await test(mode+' then reload '+name,async c=>{
    c[mode]=true;await c.setSafetyAuto(true);assert.equal(c.db[safe],true);assert.equal(c.SETTINGS[safe],false);
    await c[action](day);assert.deepEqual(c.writes,[]);
    c[mode]=false;c.error=false;await c.loadSettings();await c[action](day);assert.deepEqual(c.writes,[[name,78]]);
  });
  for(const mode of ['empty','error'])await test('initial '+mode+' '+name,async c=>{
    c[mode]=true;c.db[buf][day].p=0;await c.loadSettings();await c[action](day);assert.deepEqual(c.writes,[]);
  });
  await test('buffer lost then reload '+name,async c=>{
    c.lost=true;c.setBufToday('p','0');await c.saveBufDraft();assert.equal(c.db[buf][day].p,0);
    await c[action](day);assert.deepEqual(c.writes,[]);c.lost=false;await c.loadSettings();await c[action](day);assert.deepEqual(c.writes,[[name,60]]);
  });
 }
 await test('short bag cancel without creating orders',async c=>{c.short=true;let warnings=0;c.ask=async(_,opt)=>{if(opt?.title==='부자재 확인'){warnings++;return false}return true};await c.makeOrders(day);assert.equal(warnings,1);assert.deepEqual(c.writes,[])});
 await test('short bag review accepted',async c=>{c.short=true;await c.makeOrders(day);assert.deepEqual(c.writes,[['create',70]])});
 await test('stale deletion during backup',async c=>{c.erase=true;c.duringSnap=()=>c.erase=false;await c.syncOrdersToPlan(day);assert.deepEqual(c.writes,[]);});
 await test('status change during backup',async c=>{c.duringSnap=()=>c.o.status='생산중';await c.syncOrdersToPlan(day);assert.deepEqual(c.writes,[]);});
 await test('valid deletion',async c=>{c.erase=true;await c.syncOrdersToPlan(day);assert.deepEqual(c.writes,[['delete','o']]);});
 await test('unrelated settings remain usable',async c=>{c.duringAsk=()=>c.applySetting('unrelated',true);await c.syncOrdersToPlan(day);assert.deepEqual(c.writes,[['edit',70]]);});
 await test('save another key does not clear uncertainty',async c=>{c.network=true;await c.setSafetyAuto(true);c.network=false;c.setBufToday('p','0');await c.saveBufDraft();assert.equal(c.planSettingPending(),true);});
 await test('retry after user checks conflict',async c=>{c.network=true;await c.setSafetyAuto(true);c.network=false;await c.setSafetyAuto(true);await c.setSafetyAuto(false);assert.equal(c.planSettingPending(),false);assert.equal(c.db[safe],false);});
 console.log(JSON.stringify({ok,bad}));if(bad)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1;});

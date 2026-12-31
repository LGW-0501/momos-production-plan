'use strict';
// node startup.cjs path/to/index.html. Actual startup and setting handlers with an in-memory fake client.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b){
  const i=html.indexOf(a),j=html.indexOf(b,i);
  assert(i>=0&&j>i,'source marker '+a);
  return html.slice(i,j);
}
const code=[
  part('const MES_LOGIN_OK_KEY =','let LOGIN_USER = null;'),
  part('async function connLogout(){','async function devSave(){'),
  part('const SHELF_LIFE_DEF =','/* ── 연결설정 화면'),
  part('async function initDB(){','\n}\n')+'\n}',
  part('const SETTINGS = {};','/* ═════'),
  part('const BUF_TODAY_KEY =','/* 원두 상태 한 줄'),
  part('const SAFETY_AUTO_KEY =','/* 품목 하나의 계획'),
  part('async function yardShelfSync(', 'function yardAge('),
  part('async function editShelfCfg(){','const CLOSE_ITEMS_KEY ='),
  'Object.assign(globalThis,{SETTINGS,planSettingPending,initDB,loadSettings,saveSetting,applySetting,setBufToday,resetBufToday,saveBufDraft,editShelfCfg,setSafetyAuto,yardShelfSync});'
].join('\n');
const today='2026-12-27',safe='plan.safety_auto',shelf='shelf_cfg',yard='cfe.shelf_days',buf='cfe_buffer_today';
const clone=x=>JSON.parse(JSON.stringify(x));
const start={ [safe]:false,[shelf]:{life:7,warn:2},[yard]:6,[buf]:{[today]:{a:4}} };
function mock(opts={}){
  const db=clone(start), cache=clone(start), calls=[], notes=[], audits=[], timers=new Map(), actions=[];
  const prefs=opts.prefs||new Map(),tab=new Map(),authEvents=[];
  let id=0;
  const nop=()=>{}, client={
    auth:{getSession:async()=>({data:{session:opts.session===false?null:{user:{id:opts.user||'u'}}}}),
      getUser:async()=>({data:{user:{id:opts.serverUser||'u'}}}),signOut:async o=>{authEvents.push(o?.scope)}},
    rpc:async name=>{actions.push(name);return{data:{ok:true}};},
    from:()=>({select:(cols,optsQuery)=>{
      const read=keys=>({data:keys.filter(k=>k in db).map(k=>({key:k,value:clone(db[k])})),error:opts.readError||null});
      if(optsQuery?.count==='exact')return {order:()=>({limit:n=>({count:Object.keys(db).length,...read(Object.keys(db).sort().slice(0,n))})})};
      if(cols==='*')return read(Object.keys(db));
      return {in:(_,keys)=>read(keys)};
    }})
  };
  const elem={classList:{add:nop},style:{},value:''};
  const c={db,cache,calls,notes,audits,timers,actions,opts,sb:client,dbMode:'supabase',LOGIN_USER:{id:'u'},CURRENT_USER:'test',
    prefs,tab,authEvents,location:{reload:nop},can:()=>!opts.deny,requireUser:async()=>true,
    tb:x=>x,tallyDay:()=>today,dayAfter:()=> '2026-12-20',beanLive:()=>true,numOf:Number,
    keepFocus:f=>f(),renderPlan:nop,renderAll:nop,toast:x=>notes.push(x),logAudit:(...a)=>audits.push(a),ask:async()=>c.answers.shift(),answers:['8','1'],
    mesRowsDialog:async o=>{assert.equal(o.columns.length,2);const rows=[c.answers.splice(0,2)];assert.equal(o.validate(rows),'');return rows;},
    console:{warn:nop,info:nop},errQuiet:nop,
    sessionStorage:{getItem:k=>tab.get(k)||null,setItem:(k,s)=>tab.set(k,s),removeItem:k=>tab.delete(k)},
    localStorage:{getItem:k=>k==='momos.settings'?JSON.stringify(cache):prefs.get(k)||null,
      setItem:(k,s)=>k==='momos.settings'?Object.assign(cache,JSON.parse(s)):prefs.set(k,s),removeItem:k=>prefs.delete(k)},
    rpc:async(name,{p_key:k,p_value:v})=>{
      assert.equal(name,'set_setting');calls.push([k,clone(v)]);
      if(opts.rpc)return opts.rpc(k,v,c);
      db[k]=clone(v);return {ok:true};
    },
    setTimeout:(f,ms)=>{timers.set(++id,{f,ms});return id},clearTimeout:n=>timers.delete(n),
    window:{supabase:{createClient:()=>client}},whoFetch:nop,seedDerived:nop,SB_URL:'fake',SB_KEY:'fake',DEV_TOKEN:'fake',DEV_OK:false,DEV_NAME:'',LOGIN_WHY:'',CONN_ERR:'',CONF:{},
    IS_ADMIN_SESSION:false,$:()=>elem,bootMark:nop,DB:{products:[]},TABLES:['materials','app_users'],matActive:()=>true,realAdmin:()=>true,
    loadTables:async()=>({materials:[],app_users:opts.inactive?[]:[{id:'u'}]}),hidePersonalLogin:nop,showPersonalLogin:nop,startRealtime:nop,today:()=>today,
    autoMergeMaterials:async()=>actions.push('materials'),autoMergeProducts:async()=>actions.push('products'),fixBizSplit:()=>actions.push('biz'),
    makeStdMaterials:()=>actions.push('std'),isCostcoProd:()=>false,syncAllPack:nop,syncMatCodes:()=>({}),offBeanCleanup:()=>({}),
    runTimers:async()=>{for(const [n,t] of timers){timers.delete(n);if(t.ms<4000) await t.f();} await new Promise(r=>setImmediate(r));}
  };
  vm.runInNewContext(code,c,{timeout:3000,contextCodeGeneration:{strings:false,wasm:false}});
  Object.defineProperty(c,'verified',{get:()=>c.hasMesLoginVerified(),set:on=>on?c.markMesLoginVerified('u'):c.clearMesLoginVerified()});
  c.verified=true;
  return c;
}
let ok=0;
async function test(name,f,opts={}){
 const c=mock(opts);await c.loadSettings();await f(c);console.log('PASS',name);ok++;
}
(async()=>{
 await test('new tab cannot terminate an existing session',async c=>{
   const d=mock({prefs:c.prefs});d.LOGIN_USER=null;d.verified=false;await d.initDB();
   assert.equal(d.dbMode,'need_login');assert.deepEqual(d.authEvents,[]);assert(c.verified);
 });
 await test('opt-in, new tab, opt-out, explicit logout',async c=>{
   const input={checked:true};await c.toggleMesLogin(input);assert(c.remembersMesLogin('u'));
   assert.deepEqual([...c.prefs.values()],['u']);
   const d=mock({prefs:c.prefs});d.LOGIN_USER=null;d.verified=false;await d.initDB();
   assert.equal(d.dbMode,'supabase');assert.equal(d.LOGIN_USER.id,'u');assert(d.verified);
   input.checked=false;await d.toggleMesLogin(input);assert(!c.remembersMesLogin('u'));assert(d.verified);
   c.finishMesLogin({user:{id:'u'}},true);await c.connLogout();
   assert(!c.verified&&!c.remembersMesLogin('u'));assert.deepEqual(c.authEvents,['local']);
 });
 for(const mode of [{session:false},{user:'other'},{serverUser:'other'},{inactive:true}]){
   await test('remembered session still requires matching active account '+JSON.stringify(mode),async c=>{
     c.finishMesLogin({user:{id:'u'}},true);c.verified=false;c.LOGIN_USER=null;
     await c.initDB();await c.runTimers();
     assert.equal(c.dbMode,'need_login');assert(!c.verified);assert.equal(c.LOGIN_USER,null);
     assert.deepEqual(c.authEvents,[]);assert.equal(c.calls.length,0);
   },mode);
 }
 await test('existing tab upgrade without enabling other devices',async c=>{
   c.tab.set('momos_mes_login_verified_v61','1');c.LOGIN_USER=null;await c.initDB();
   assert(c.verified);assert.equal(c.dbMode,'supabase');assert(!c.remembersMesLogin('u'));
 });
 for(const mode of ['no session','unverified','inactive']){
  await test(mode,async c=>{
    c.LOGIN_USER=null;c.verified=mode!=='unverified';await c.initDB();await c.runTimers();
    assert.equal(c.calls.length,0);assert.equal(c.actions.filter(x=>x!=='touch_device').length,0);
    if(mode!=='inactive')assert.equal(c.actions.length,0);
    assert.equal((await c.saveSetting('test',1)).ok,false);assert.equal(c.cache.test,undefined);
  },{session:mode!=='no session',inactive:mode==='inactive'});
 }
 await test('authenticated startup syncs days only once',async c=>{
   c.db[yard]=2;await c.initDB();await c.runTimers();await c.yardShelfSync();
   assert.deepEqual(c.calls,[[yard,6]]);assert.equal(c.cache[yard],6);assert(!c.actions.includes('materials'));assert(!c.actions.includes('products'));assert(c.actions.includes('std'));
 });
 await test('logout before startup callbacks',async c=>{c.db[yard]=2;await c.initDB();c.verified=false;await c.runTimers();assert.equal(c.calls.length,0);assert.deepEqual(c.actions,['touch_device']);});
 await test('settings read error skips yard sync',async c=>{c.db[yard]=2;await c.initDB();await c.runTimers();assert.equal(c.calls.length,0);},{readError:true});
 await test('no permission',async c=>{c.db[yard]=2;await c.loadSettings();await c.yardShelfSync();assert.equal(c.calls.length,0);},{deny:true});
 await test('shelf and yard confirmed',async c=>{await c.editShelfCfg();assert.deepEqual(c.calls,[[shelf,{life:8,warn:1}],[yard,7]]);assert.equal(c.cache[yard],7);assert.equal(c.audits.length,1);});
 for(const [name,r] of [['rejected',()=>({ok:false})],['lost response',()=>{throw Error('offline')}],['empty response',()=>null],['missing update',()=>({ok:true})]]){
  await test(name,async c=>{
   await c.editShelfCfg();await c.setSafetyAuto(true);c.setBufToday('a','0');await c.runTimers();await c.resetBufToday();
   assert.deepEqual(clone(c.SETTINGS),start);assert.deepEqual(c.cache,start);assert.equal(c.audits.length,0);assert.equal(c.calls.length,4);
   assert.equal(c.notes.length,4);assert(c.notes.every(s=>s.includes('미확인')));
  },{rpc:r});
 }
 await test('partial yard failure',async c=>{
   await c.editShelfCfg();assert.equal(c.SETTINGS[shelf].life,8);assert.equal(c.SETTINGS[yard],6);
   assert.match(c.notes.at(-1),/동기화 미확인/);assert.equal(c.cache[yard],6);
 },{rpc:(k,v,c)=>{if(k===yard)return{ok:false};c.db[k]=clone(v);return{ok:true}}});
 await test('safety confirmed',async c=>{await c.setSafetyAuto(true);assert.equal(c.audits.length,1);assert.equal(c.cache[safe],true);});
 await test('safety double click',async c=>{await Promise.all([c.setSafetyAuto(true),c.setSafetyAuto(true)]);assert.equal(c.calls.length,1);assert.equal(c.audits.length,1);});
 await test('buffer debounce, explicit zero, date reset',async c=>{
   c.setBufToday('a','0');c.setBufToday('b','11');assert.deepEqual(clone(c.SETTINGS[buf]),start[buf]);
   await c.runTimers();assert.deepEqual(c.db[buf][today],{a:0,b:11});assert.equal(c.calls.length,1);
   c.setBufToday('b','7');await c.resetBufToday();await c.runTimers();assert.deepEqual(c.db[buf],{});assert.equal(c.calls.length,2);
 });
 await test('buffer conflict while waiting',async c=>{
   c.setBufToday('a','20');c.db[buf][today].b=7;await c.runTimers();
   assert.equal(c.calls.length,0);assert.equal(c.SETTINGS[buf][today].b,7);
 });
 await test('buffer touched on another device after missing key',async c=>{
   delete c.db[buf];await c.loadSettings();c.setBufToday('a','20');
   c.db[buf]={[today]:{z:2}};c.applySetting(buf,c.db[buf]);await c.runTimers();
   assert.equal(c.calls.length,0);assert.equal(c.SETTINGS[buf][today].z,2);
 });
 await test('buffer edit during write',async c=>{
   c.setBufToday('a','3');await c.runTimers();assert.equal(c.calls.length,2);assert.deepEqual(c.db[buf][today],{a:3,b:9});
 },{rpc:(k,v,c)=>{if(c.calls.length===1)c.setBufToday('b','9');c.db[k]=clone(v);return {ok:true};}});
 await test('late result cannot replace newer realtime value',async c=>{
   await c.editShelfCfg();assert.equal(c.SETTINGS[shelf].life,10);assert.equal(c.calls.length,1);assert.equal(c.audits.length,0);
 },{rpc:(k,v,c)=>{c.db[k]=clone(v);c.applySetting(k,{life:10,warn:1});return{ok:true}}});
 await test('changed before yard sync',async c=>{
   c.db[yard]=4;await c.loadSettings();c.db[shelf].life=9;await c.yardShelfSync();assert.equal(c.calls.length,0);assert.equal(c.SETTINGS[shelf].life,9);
 });
 await test('response after logout',async c=>{await c.setSafetyAuto(true);assert.equal(c.SETTINGS[safe],false);assert.equal(c.audits.length,0);},{rpc:(k,v,c)=>{c.verified=false;return {ok:true}}});
 await test('no fallback on lost connection',async c=>{
   c.dbMode='conn_fail'; c.sb=null;
   assert.equal((await c.saveSetting('sample',44)).ok,false);
   await c.setSafetyAuto(true); assert.equal(c.SETTINGS[safe],false);assert.equal(c.audits.length,0);
 });
 await test('local setting without server',async c=>{
   c.dbMode='local';c.sb=null;await c.setSafetyAuto(true);
   assert.equal(c.SETTINGS[safe],true);assert.equal(c.cache[safe],true);assert.equal(c.calls.length,0);
 });
 await test('pending buffer blocks old quantity',async c=>{
   assert.equal(c.planSettingPending(),false);c.setBufToday('a','0');
   assert.equal(c.planSettingPending(),true);await c.runTimers();assert.equal(c.planSettingPending(),false);
   assert.equal(c.SETTINGS[buf][today].a,0);
 });
 for(const change of ['worker','account','client']){
   const swap=c=>{
     if(change==='worker')c.CURRENT_USER='other';
     if(change==='account'){c.LOGIN_USER={id:'other'};c.markMesLoginVerified('other');}
     if(change==='client')c.sb={...c.sb};
   };
   await test('debounce actor '+change,async c=>{
     c.setBufToday('a','8');swap(c);await c.runTimers();
     assert.equal(c.calls.length,0);assert.equal(c.planSettingPending(),false);
     assert.match(c.notes.at(-1),/작업자/);assert.deepEqual(c.db,start);
     c.setBufToday('a','3');await c.runTimers();assert.equal(c.calls.length,1);assert.equal(c.db[buf][today].a,3);
   });
   await test('pre-read actor '+change,async c=>{
     c.setBufToday('a','8');const p=c.saveBufDraft();swap(c);await p;await c.runTimers();
     assert.equal(c.calls.length,0);assert.deepEqual(c.db,start);assert.match(c.notes.at(-1),/미확인/);
   });
   await test('shared setting queue '+change,async c=>{
     const a=c.saveSetting('fixture',1),b=c.saveSetting('fixture.strict',2,{confirmFirst:true});
     swap(c);assert.equal((await a).ok,false);assert.equal((await b).ok,false);
     assert.equal(c.calls.length,0);assert.deepEqual(c.db,start);
   });
 }
 for(const reset of [true,false])await test('switched worker cannot combine drafts '+reset,async c=>{
   c.setBufToday('a','8');c.CURRENT_USER='other';
   if(reset)await c.resetBufToday();else c.setBufToday('b','9');
   await c.runTimers();assert.equal(c.calls.length,0);assert.deepEqual(c.db,start);
   assert.match(c.notes.at(-1),/다시 입력/);
 });
 await test('switched worker after settings response',async c=>{
   const reply=await c.saveSetting('fixture',1,{confirmFirst:true});
   assert.equal(reply.ok,false);assert.equal(c.calls.length,1);assert.equal(c.cache.fixture,undefined);
 },{rpc:async(k,v,c)=>{c.CURRENT_USER='other';return{ok:true}}});
 console.log('startup',ok,'passed');
})().catch(e=>{console.error(e);process.exitCode=1;});

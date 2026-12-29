'use strict';
// Actual settings loader with a bounded, in-memory paginated client. No network or actual cache.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
const start=html.indexOf('const SETTINGS = {};'),end=html.indexOf('/* ═════',start);
assert(start>0 && end>start);
const src=new vm.Script(html.slice(start,end)+
 '\nObject.assign(globalThis,{SETTINGS,loadSettings,applySetting,planUnverified,state:()=>sharedSettingsLoaded && SETTINGS_SERVER});');
const populate=n=>Array.from({length:n},(_,i)=>({key:'olot.'+String(i).padStart(5,'0'),value:{qty:i}}));
function setup(){
  const calls=[],cache={'olot.deleted':'gone',mat_lots:{outdated:1},'plan.safety_auto':'old',localOnly:'keep'};
  const c={cache,calls,SHELF_KEY:'shelf',LOGIN_USER:{id:'test'},dbMode:'supabase',hasMesLoginVerified:()=>c.verified,
    verified:true,localStorage:{getItem:()=>JSON.stringify(cache)},tb:x=>x,console:{info:()=>{}},errQuiet:assert.fail};
  c.connect=(rows,cap=1000,hook=()=>{})=>{c.sb={from:t=>({select:(cols,opts)=>{
    assert.equal(t,'settings');
    if(cols==='*') return {data:rows.slice(0,cap)};
    assert.equal(opts.count,'exact');assert.equal(cols,'key,value');
    let cursor=null;
    return {order(k,o){assert.equal(k,'key');assert.equal(o.ascending,true);return this;},
      gt(k,v){assert.equal(k,'key');cursor=v;return this;},
      async limit(n){
        calls.push(cursor);
        const rest=rows.filter(r=>cursor===null || r.key>cursor);
        const response={count:rest.length,data:rest.slice(0,Math.min(n,cap))};
        await hook(response,cursor);
        return response;
      }};
  }})};};
  src.runInNewContext(c);return c;
}
(async()=>{
 for(const [size,cap] of [[1108,1000],[1000,1000],[1001,1000],[0,1000],[1108,91]]){
   const c=setup();c.connect(populate(size),cap);
   await c.loadSettings();assert.equal(c.state(),true);
   assert.equal(Object.keys(c.SETTINGS).filter(k=>/^olot[.]\d+$/.test(k)).length,size,'incomplete settings');
   assert.equal(c.calls.length,Math.max(1,Math.ceil(size/Math.min(cap,500))));
   assert.equal(c.SETTINGS.localOnly,'keep');
   assert.equal(c.SETTINGS['olot.deleted'],undefined);assert.equal(c.SETTINGS.mat_lots,undefined);
   assert.equal(c.SETTINGS['plan.safety_auto'],undefined);
 }
 for(const mode of ['network','error','duplicate','missing','bad','drift','empty','account','disconnect']){
   const c=setup();
   c.applySetting('olot.00000','previous');
   c.applySetting('mat_lots','old LOT');
   c.planUnverified.add('plan.safety_auto');
   c.connect(populate(1108),500,(response,key)=>{
     if(!key)return;
     assert.equal(c.SETTINGS['olot.00000'],'previous');
     if(mode==='network')throw Error('offline');
     if(mode==='error')response.error={message:'offline'};
     if(mode==='duplicate')response.data[0].key=key;
     if(mode==='missing')response.count=null;
     if(mode==='bad')delete response.data[0].value;
     if(mode==='drift')response.count++;
     if(mode==='empty')response.data=[];
     if(mode==='account')c.LOGIN_USER=null;
     if(mode==='disconnect')c.sb=null;
   });
   await c.loadSettings();assert.equal(c.state(),false,mode);assert.equal(c.planUnverified.size,1);
   assert.equal(c.SETTINGS['olot.00000'],'previous');assert.equal(c.SETTINGS.mat_lots,'old LOT');
   assert.equal(c.SETTINGS['olot.00002'],undefined);
 }
 for(const oldError of [false,true]){
   const c=setup();let release;
   c.connect(populate(1),500,res=>new Promise(done=>{release=()=>{if(oldError)res.error={message:'late'};done();};}));
   const old=c.loadSettings();c.connect([{key:'olot.00000',value:'latest'}]);await c.loadSettings();
   release();await old;assert.equal(c.state(),true);assert.equal(c.SETTINGS['olot.00000'],'latest');
 }
 const c=setup();
 c.connect(populate(1108),500,(r,key)=>{
   if(!key){c.applySetting('olot.00001','newer');c.applySetting('olot.01005','live');c.applySetting('olot.99999','new');}
 });
 await c.loadSettings();assert.equal(c.state(),true);
 assert.equal(c.SETTINGS['olot.00001'],'newer');assert.equal(c.SETTINGS['olot.01005'],'live');
 assert.equal(c.SETTINGS['olot.99999'],'new');
 c.connect([]);await c.loadSettings();assert.equal(c.SETTINGS['olot.99999'],undefined);
 c.dbMode='local';c.sb=null;await c.loadSettings();assert.equal(c.state(),false);
 assert.equal(c.SETTINGS['olot.deleted'],'gone');assert.equal(c.SETTINGS.mat_lots.outdated,1);
 console.log('PASS settings pagination, lower row limits, page failures, count/row mismatch, out-of-order replies, realtime, local mode');
})().catch(e=>{console.error(e.stack);process.exitCode=1});

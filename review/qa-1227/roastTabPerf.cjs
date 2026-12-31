// Synthetic menu transitions. Count reads at the actual first batch lookup without touching any storage.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(process.argv[2]||'index.html','utf8');
const part=(a,b)=>{const i=src.indexOf(a),j=src.indexOf(b,i+1);assert(i>=0&&j>i,a);return src.slice(i,j)};
const mode=part('function setRoastTab(t){','\nlet planTab =');
const head=part('function renderRoast(){','  /* ★ 2026-11-01 — 상미기한별로');
const edit=part('function uxBatchRefresh(){','function uxBatchDiscard(){');
function make(){
 let active=true,permitted=true,hasShell=true,actual="in",reads=0,locks=0,batches=0,pending=0,retained=0,dirty=false;
 const DB={mms:Array.from({length:6000},()=>({stock_kg:1}))};
 const section={classList:{contains:n=>n==="on"?active:n==="uxScreen"&&hasShell}};
 const host={replaceChildren(){this.session=null;}};
 const panes=['in','hold','stock','shelf','flow','adjust','batch'].map(k=>({id:'rp-'+k,classList:{toggle(tag,on){if(on)actual=k;}}}));
 const c=vm.createContext({DB,document:{querySelector:()=>({id:'rp-'+actual}),querySelectorAll:sel=>sel.endsWith('.subpane')?panes:[]},
  localStorage:{setItem(){}},$:(id)=>id==='uxMaster'?host:section,
  render(s){assert.equal(s,'roast');c.renderRoast();locks++;c.uxSync();},
  uxSync(){c.uxBatchRefresh();},uxCanBatch:()=>permitted,can:()=>permitted,sharedLoginReady:()=>true,sharedSettingsLoaded:true,
  rwmOpen(){batches++;host.session={dirty:()=>dirty,valid:()=>permitted,current:()=>!dirty,busy:()=>false,warn(){retained++;}};},
  uxPending(){pending++;},withReserve:f=>f(),sortBatches:a=>a,shelfState:()=>{reads++;return "ok";}});
 vm.runInContext('let roastTab="in";'+mode+edit+head+'\n}',c);
 return {c,host,get actual(){return actual},get reads(){return reads},get locks(){return locks},get batches(){return batches},get pending(){return pending},get retained(){return retained},
  active(v){active=v;},permit(v){permitted=v;},shell(v){hasShell=v;},edit(){dirty=true;}};
}
for(const target of ['in','hold','stock','shelf','flow']){
 const t=make(),c=t.c;
 t.active(false);c.setRoastTab('batch');t.active(true);c.render('roast');
 assert.equal(t.batches,1);const old=t.host.session;t.edit();
 c.renderRoast();c.render('roast');assert.equal(t.host.session,old);assert(t.retained>0);
 c.setRoastTab('adjust');c.renderRoast();assert(t.pending>0);assert.equal(t.reads,0,"hidden batch lookups during settings");
 c.DB.mms.push({stock_kg:1});const prev=t.locks;c.setRoastTab(target);assert.equal(t.actual,target);
 assert.equal(t.reads,6001);assert.equal(t.locks,prev+1);c.setRoastTab(target);assert.equal(t.reads,6001);
}
for(const mode of ['sync','render','hidden','legacy']){
 const t=make(),c=t.c;c.setRoastTab('batch');c.renderRoast();assert.equal(t.reads,0);
 if(mode==='legacy'){t.shell(false);c.renderRoast();assert.equal(t.reads,6000);continue;}
 if(mode==='hidden'){t.active(false);c.setRoastTab('stock');assert.equal(t.reads,0);t.active(true);c.render('roast');assert.equal(t.reads,6000);continue;}
 t.permit(false);if(mode==='sync')c.uxSync();else c.renderRoast();
 assert.equal(t.host.session,null);assert.equal(t.actual,'in');assert.equal(t.reads,6000);
}
console.log('PASS settings, adjustments, dirty drafts, 5 regular tabs, latest data, permissions, hidden activation, legacy layout');

// Browser-side LOT edits with deterministic fake server replies. No network.
'use strict';
const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
const section=(a,b)=>{const i=html.indexOf(a),j=html.indexOf(b,i+1);assert(i>=0&&j>i,a);return html.slice(i,j);};
assert(!html.includes('matDedupeView('));
assert(!html.includes('autoMergeMaterials('));
assert(!html.includes('autoMergeProducts()'));
assert(html.includes('autoMergeProducts({manual:true})'));
const cp=x=>JSON.parse(JSON.stringify(x)),nop=()=>{};
const bag={id:'b',stock:51,code:'B',name:'QA'},roll={id:'r',stock:480,code:'CFP0105'};
const original={b:[{lot:'A',qty:51}],r:[{lot:'TEST',qty:480,link_id:'test'}]};
let calls=[],audit=[],notes=[],stored={},answers=[],response,confirm=true;
const c=vm.createContext({
  SHELF_KEY:"test",sb:{},dbMode:'supabase',LOGIN_USER:{name:'Worker'},CURRENT_USER:'test',hasMesLoginVerified:()=>true,
  toast:s=>notes.push(s),logAudit:(...a)=>audit.push(a),requireUser:async()=>true,renderBase:nop,
  renderLots:()=>{},renderWork:nop,matById:id=>id==='b'?bag:roll,miFmt:(m,n)=>n,miReadQty:(m,x)=>Number(x),
  miIsMeter:()=>false,unitOf:()=>'장',nowISO:()=>'',today:()=>'',errQuiet:assert.fail,
  mesRowsDialog:async opt=>{
    const row=answers.splice(0,opt.columns.length).map(v=>typeof v==="function"?v():v);
    assert.equal(opt.validate([row]),"");return [row];
  },
  askText:async()=>{const x=answers.shift();return typeof x==='function'?x():x;},ask:async()=>confirm,
  localStorage:{getItem:k=>stored[k],setItem:(k,v)=>stored[k]=v},
  rpc:async(n,a)=>{calls.push([n,cp(a)]);return response(a);}
});
vm.runInContext(section("const SETTINGS = {};","/* ═════")+section('const MAT_LOT_KEY =','function curLotOf(')+
  section('function lotEditSnapshot(mid)','function lotLedger(M)')+section('async function editLot(mid, i)','const lotOf =')+
  '\nglobalThis.shared=SETTINGS;',c);
const reset=()=>{
 c.shared.mat_lots=cp(original);calls=[];audit=[];stored={};notes=[];answers=['B','50'];bag.stock=51;
 c.renderLots.seen=new Map([['b',{stock:51,rows:cp(original.b)}]]);
};
const unchanged=()=>{assert.deepEqual(cp(c.shared.mat_lots),original);assert.equal(audit.length,0);assert.deepEqual(stored,{});};
(async()=>{
 reset();answers=[()=>{bag.stock=49;return 'new';},'50']; await c.editLot('b',0);unchanged();assert.equal(calls.length,0);
 reset();answers=[()=>{c.shared.mat_lots.b[0].lot='concurrent';return 'new';},'50'];await c.editLot('b',0);
 assert.equal(calls.length,0);assert.equal(c.shared.mat_lots.b[0].lot,'concurrent');assert.equal(audit.length,0);
 reset();response=()=>({ok:false,message:'conflict'});await c.delLot('b',0);unchanged();
 assert.equal(calls[0][0],'set_lot_setting_checked');assert.deepEqual(calls[0][1].p_expected,original.b);
 assert.deepEqual(calls[0][1].p_value,[]);assert.equal(calls[0][1].p_expected_stock,51);
 reset();response=()=>({ok:true});await c.editLot('b',0);unchanged();
 reset();response=a=>({ok:true,ledger:{...cp(original),b:a.p_value,extra:[{lot:'also new'}]}});
 await c.editLot('b',0);assert.equal(calls.length,1);assert.equal(audit.length,1);assert.equal(c.shared.mat_lots.b[0].qty,50);
 assert.equal(c.shared.mat_lots.extra[0].lot,'also new');assert.deepEqual(cp(c.shared.mat_lots.r),original.r);
 assert.deepEqual(JSON.parse(stored['momos.settings']).mat_lots,cp(c.shared.mat_lots));
 reset();c.shared['olot.o']={rows:[1]};const submit=()=>c.saveSetting('olot.o',{rows:[2]},{confirmFirst:true,lotCheck:{expected:{rows:[1]}}});
 response=()=>({ok:false,message:'stale'});assert.equal((await submit()).ok,false);assert.equal(c.shared['olot.o'].rows[0],1);
 assert.equal(calls[0][0],'set_lot_setting_checked');assert.deepEqual(calls[0][1].p_expected,{rows:[1]});
 c.shared['olot.o']={rows:[3]};assert.equal((await submit()).ok,false);assert.equal(calls.length,1);
 assert.equal(roll.stock,480);assert.equal(bag.stock,51);
 console.log('PASS no automatic merge, stale stock, LOT change during input, rejection, missing receipt, unrelated LOT preserved, order CAS');
})().catch(e=>{console.error(e);process.exitCode=1});

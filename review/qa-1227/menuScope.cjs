// Use only mock controls. Verify a role change, a newly opened screen and a popup never inherit a stale lock.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
const i=html.indexOf('const ROLE_LOCK_MEMO'),end=html.indexOf('  // 메뉴 —',i);
assert(i>0 && end>i);
const src=html.slice(i,end)+'\n}';
let view='a',reads=0;
function item(tab,field){
 const state=new Set();
 return {tab,field,dataset:field?{t:'materials'}:{},title:'',disabled:false,closest:()=>null,
  removeAttribute(k){this[k]=''},classList:{contains:k=>state.has(k),toggle:(k,v)=>v?state.add(k):state.delete(k)},
  getAttribute:n=>{reads++;return n==='onclick'?'applyAction()':null}};
}
const controls=['a','b','dialog'].flatMap(t=>[item(t,false),item(t,true)]);
const field=s=>s.startsWith('[data-t]');
const el=s=>({classList:{contains:k=>k==='screen'||k==='on'&&s==='s-'+view}});
const c=vm.createContext({document:{querySelectorAll(s){
 const filtered=s.endsWith(':not(.screen:not(.on) *)');
 return controls.filter(e=>e.field===field(s)&&(!filtered||e.tab==='dialog'||e.tab===view));
}},$:el,CSS:{supports:()=>true},MUT:{applyAction:'work'},CAP:{floor:{work:false,base:false},lead:{work:true,base:true}},
 ROLE:'floor',CURRENT_USER:'QA',LOGIN_USER:{},VIEW_AS:null,can:k=>c.CAP[c.ROLE][k],CAP_NAME:{work:'work'},syncInboundAccess(){},SPEED:{lock:true}});
vm.runInContext(src,c);
const lock=t=>{reads=0;c.applyRoleLock(t);return reads};
const check=(e,expected)=>assert.equal(e.disabled,expected);
assert.equal(lock(view),9);controls.forEach(e=>check(e,true));
controls[2].disabled=false;controls[3].disabled=false;controls[4].disabled=false;
assert.equal(lock(view),6);check(controls[4],true);check(controls[2],false);
view='b';assert.equal(lock(view),6);check(controls[2],true);check(controls[3],true);
c.ROLE='lead';assert.equal(lock(view),9);controls.forEach(e=>check(e,false));
c.CAP.lead.work=false;assert.equal(lock(view),9);controls.forEach(e=>check(e,!e.field));
c.LOGIN_USER={};assert.equal(lock(view),9);c.CURRENT_USER='QA2';assert.equal(lock(view),9);
c.VIEW_AS={};assert.equal(lock(view),9);
assert.equal(lock(),9);assert.equal(lock('a'),9);c.CSS.supports=()=>false;assert.equal(lock(view),9);
console.log('PASS current screen, hidden screen re-entry, dialog, role/account/worker/permission change, full refresh and CSS fallback');

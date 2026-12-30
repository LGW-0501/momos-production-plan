// Synthetic PostgREST replies only. No network and no real work orders.
'use strict';
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const html=fs.readFileSync(process.argv[2]||"index.html","utf8");
function part(s,e){const a=html.indexOf(s),b=html.indexOf(e,a+s.length);assert(a>0&&b>a,s);return html.slice(a,b)}
const d='2026-12-30',A={id:'a',date:d,grind:'드립',product_id:'p',qty:3,note:null,round:'1차',done_at:null,done_by:null};
function fixture(){
 const a={...A},b={...A,id:'b',qty:4}, DB={grind_tallies:[a,b],materials:[{stock:480}],lots:[{qty:480}]};
 const remote=structuredClone(DB.grind_tallies),calls=[],errors=[],messages=[],audits=[];
 const c=vm.createContext({DB,day:d,grindDay:()=>c.day,GRIND_ROUND:'1차',LOGIN_USER:{id:'qa'},SB_URL:'test',dbMode:'supabase',
  noteSaveFail:(...p)=>errors.push(p),toast:m=>messages.push(m),errQuiet:()=>{},sharedLoginReady:()=>true,tb:t=>t,
  can:()=>true,MISSING_TABLES:[],YARD_OK:true,grindItems:()=>[{rows:[a],pid:'p',state:'todo',qty:3}],
  gsnSuggest:()=>({list:[{sn:'SN',qty:3}],lack:0}),gsnCands:()=>[],requireUser:async()=>true,
  logAudit:(...p)=>audits.push(p),renderGrind:()=>{},ask:assert.fail,IS_ADMIN_SESSION:true,
  save:()=>assert.fail("whole-row write"),onRead:()=>{},reply:async()=>({data:{ok:true}}),
  sb:{from:t=>{assert.equal(t,'grind_tallies');return {select:()=>({eq:(k,id)=>({single:async()=>{
    assert.equal(k,'id');c.onRead();return {data:remote.find(r=>r.id===id)};
  }})})}},rpc:async(n,p)=>{assert.equal(n,'grind_set_serial');calls.push(p);return c.reply(p)}}});
 vm.runInContext([part('const gsnParse =','/* 그 품목의 출고장 묶음을'),part('async function poolRun(', '\n/*'),part('async function grindSnAuto(){','/* 한 줄의 일련번호 창')].join('\n'),c);
 return {a,b,c,DB,calls,errors,audits,messages,remote};
}
(async()=>{
 for(const r of [{data:{ok:false}},{data:null},{error:{message:'PGRST202 grind_set_serial'}},null,'offline']){
  const {a,c,calls,errors,audits,messages}=fixture();
  c.reply=async()=>{if(r==='offline')throw Error('offline');return r};
  await c.grindSnAuto();assert.equal(a.note,null);assert.equal(calls.length,1);assert.equal(errors.length,1);
  assert.equal(audits.length,0);assert.match(messages.at(-1),/확인하지 못했습니다/);
 }
 for(const change of [{note:'sn=OLD:1'},{done_at:'new'},{qty:5},{date:'2026-12-29'},{round:'2차'}]){
  const {c,a,calls,remote}=fixture();Object.assign(remote[0],change);
  assert.equal(await c.gsnSave(a,'sn=T:1'),false);assert.equal(calls.length,0);assert.equal(a.note,null);
 }
 {const {c,a,calls}=fixture();c.onRead=()=>{c.day='2026-12-29'};assert.equal(await c.gsnSave(a,'sn=T:1'),false);assert.equal(calls.length,0)}
 {const {c,a,calls}=fixture();c.requireUser=async()=>{a.qty=9;return true};await c.grindSnAuto();assert.equal(calls.length,0)}
 {const {c,a,b,calls}=fixture();c.reply=async p=>({data:{ok:p.p_id==='a'}});
  assert.equal(await c.gsnPut([a,b],[{sn:'T',qty:7}]),false);assert.equal(a.note,'sn=T:3');assert.equal(b.note,null);assert.equal(calls.length,2)}
 {const {c,a,calls}=fixture();c.reply=async()=>{a.note='sn=X:1';return {data:{ok:true}}};
  assert.equal(await c.gsnSave(a,'sn=T:3'),false);assert.equal(a.note,'sn=X:1');assert.equal(calls.length,1)}
 {const {c,a,b,calls,DB}=fixture();assert.equal(await c.gsnPut([a,b],[{sn:'T',qty:6}]),true);
  assert.equal(a.note,'sn=T:3');assert.equal(b.note,'sn=T:3');assert.equal(calls.length,2);
  assert.equal(DB.materials[0].stock,480);assert.equal(DB.lots[0].qty,480)}
 {const {c,a,calls}=fixture();const both=await Promise.all([c.gsnSave(a,'sn=T:3'),c.gsnSave(a,'sn=Y:2')]);
  assert.deepEqual(both,[true,false]);assert.equal(calls.length,1);assert.equal(a.note,'sn=T:3')}
 console.log('PASS grind serial confirmation, stale data, duplicate click, connection loss, errors, no entire row write, partial results, unchanged stock');
})().catch(err=>{console.error(err);process.exitCode=1});

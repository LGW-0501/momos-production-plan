// No DB/network. Simulate unsealed handoff, undo, serial assignment, round and date guards.
'use strict';
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const run=async(file,fixed)=>{
 const html=fs.readFileSync(file,'utf8');
 const part=(s,e)=>{const i=html.indexOf(s),j=html.indexOf(e,i+s.length);assert(i>=0&&j>i,s);return html.slice(i,j)};
 const d='2026-12-30',other='2026-12-29',noop=()=>{}, yes=()=>true;
 const order={id:'o',status:'생산완료',qty_done:8,work_date:d,product_id:'p',serial:'SN1'};
 const row={id:'r',date:d,grind:'커피',round:'1차',product_id:'p',qty:12,note:'sn=SN0:1'};
 const alt={...row,id:'s',round:'2차',note:'sn=SN2:12'};
 const DB={orders:[order],grind_tallies:[{...row,date:other,id:'old'},row,alt],materials:[{stock:480}]};
 const SETTINGS={'uns.o':{qty:3,sn:'SN1',pid:'p',date:d},mat_lots:{m:[{lot:'QA',qty:480}]}};
 const state=()=>JSON.stringify([DB.materials,SETTINGS.mat_lots,DB.orders,DB.grind_tallies[0],alt]);
 const before=state(),calls=[],msgs=[],writes=[];
 let day=d,raw='3',reply;
 const c=vm.createContext({DB,SETTINGS,LOGIN_USER:{id:'test'},CURRENT_USER:'A',can:yes,canGrind:yes,requireUser:yes,ask:yes,
    ordById:id=>DB.orders.find(o=>o.id===id),prodById:id=>({name:id}),grindDay:()=>day,
    settingSig:JSON.stringify,saveSetting:async(k,v)=>{SETTINGS[k]=v;return {ok:true}},gsnSave:async(t,note)=>{t.note=note;writes.push(note);return true},
    $:()=>({value:raw}),renderAll:noop,renderGrind:noop,toast:m=>msgs.push(m),logAudit:noop,nowISO:()=>d+'T02:00:00Z',
    fmt:String,xh:String,errQuiet:assert.fail,MISSING_TABLES:[],sb:true,GRIND_ROUND:'',grindWho:async()=>'A',grindTimeRec:yes,
    grindItems:()=>[{pid:'p',grind:'커피',qty:12,round:'1차',name:'p',rows:[row],state:row.done_at?'done':'todo'}],
    pullWhere:noop,rpc:async(n,a)=>{assert.equal(n,'grind_mark');calls.push(a);return reply(a)}
 });
 vm.runInContext([part('const UNS_PFX = ','const OLOT_PFX = '),part('const gsnParse =','/* 고른 일련번호 목록'),
   part('function gsnLine(', '/* [일련번호 자동 지정]'),part('async function mesGrindMark(', '/* ══ ★ 2026-11-19 분쇄 작업 소요시간')].join('\n'),c);
 await c.unsRecv('o');assert.equal(row.note,'sn=SN0:1,SN1:3');
 await c.unsRecvUndo('o');assert.equal(row.note,'sn=SN0:1,SN1:3');assert(!SETTINGS['uns.o'].recv_at);
 await c.unsRecv('o');const count=c.gsnSum([row]).find(x=>x.sn==='SN1').qty;
 assert.equal(count,fixed?3:6);assert.equal(writes.length,fixed?1:2);
 if(fixed){
    await c.unsRecvUndo('o');raw='2';await c.unsRecv('o');assert.equal(SETTINGS['uns.o'].recv_qty,2);
    assert.equal(writes.length,1);assert.match(msgs.at(-1),/변경/);
    await c.unsRecvUndo('o');row.note='sn=SN0:1';await c.unsRecv('o');assert.equal(row.note,'sn=SN0:1,SN1:2');
    await c.unsRecvUndo('o');raw='0';await c.unsRecv('o');assert.doesNotMatch(c.gsnLine({rows:[row],pid:'p',qty:12}),/미실링/);
    await c.unsRecvUndo('o');raw='3';row.note='sn=SN0:1';c.gsnSave=async()=>false;
    await c.unsRecv('o');assert.equal(SETTINGS['uns.o'].recv_qty,3);assert.equal(row.note,'sn=SN0:1');
    assert.match(msgs.at(-1),/수령 저장.*배정 확인 0개/);

 }
 row.note='sn=SN1:12';const done=()=>c.grindMark('커피','p',true,'1차');
 reply=a=>'p_round' in a?{ok:false,code:'PGRST202'}:{ok:true};await done();
 const rounds=calls.map(x=>x.p_round||'ALL');assert.deepEqual(rounds,fixed?['1차']:['1차','ALL']);
 calls.length=0;reply=()=>({ok:true});c.grindWho=()=>{day=other;return 'A'};await done();
 assert.equal(calls.length,fixed?0:1);const stale=calls.length;
 if(fixed){
    day=d;c.grindWho=()=>{row.note='';return 'A'};await done();assert.equal(calls.length,0);
    row.note='sn=SN1:12';c.grindWho=()=>'A';await done();assert.equal(calls.length,1);assert.equal(calls[0].p_round,'1차');
    row.done_at=d;reply=()=>({ok:false,message:'schema cache'});await c.grindMark('커피','p',false,'1차');
    assert.equal(calls.length,2);assert.equal(calls[1].p_round,'1차');assert.equal(calls[1].p_done,false);
 }
 assert.equal(state(),before);
 console.log(file,JSON.stringify({count,rounds,stale}));
};
(async()=>{if(process.argv[3])await run(process.argv[3],false);await run(process.argv[2]||'index.html',true)})().catch(e=>{console.error(e);process.exitCode=1});

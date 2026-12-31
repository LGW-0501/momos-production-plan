'use strict';
// Synthetic production-plan notices and mocked approvals only. No network, DB or browser storage.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(process.argv[2]||'index.html','utf8');
const section=(a,b)=>{const i=src.indexOf(a),j=src.indexOf(b,i+1);assert(i>=0&&j>i,a);return src.slice(i,j)};
const day='2026-12-31',range=(n,f)=>Array.from({length:n},(_,i)=>f(i));
const m=i=>({bean:'원두 <예시> '+i,id:'b'+i,stock_kg:0.125});
const info={d:day,exc:range(12,i=>({bean:m(i).bean,b:m(i),mms_id:m(i).id,d:day,fromSpec:1000,toSpec:200,ch:'일반',lockCh:'일반',free:1,kg:0.8,ea:4})),
 locks:range(14,i=>({b:m(i),spec:500,ea:4,ch:'일반',left:0.003,virtual:i===13})),
 small:range(9,i=>({b:m(i),kg:0.003})),sep20:range(7,i=>({p:{name:'별도'+i},ea:2})),
 usedApprove:[{spec:500,ea:2}],greedy:[{bean:'미확정',timedOut:true}]};
const rel=range(10,i=>({m:m(i),ch:'네이버',spec:1000})),snap=JSON.stringify([info,rel]);
const writes=[],notes=[];
let allowed=true,openDay;
const c=vm.createContext({planBatches:{info:{bw:info}},bwReleaseCands:()=>rel,bwCanApprove:()=>allowed,batchShort:b=>b.id,
 document:{querySelector:s=>s.includes('change')?{open:true,dataset:{day:openDay}}:null},
 requireUser:async()=>true,deny:()=>notes.push("deny"),toast:s=>notes.push(s),renderPlan(){},renderAll(){},
 bwLockOf:()=>({}),SETTINGS:{},BW_APPROVE_KEY:'approve',BW_RELEASE_KEY:'release',CURRENT_USER:'QA',today:()=>day,uid:()=>1,
 ask:async(s,opt)=>opt.title.includes('잔량')?'0.12':'가상시험',logAudit(){},
 bwSaveStrict:async(k,list)=>{writes.push([k,list[0].mms_id]);return {ok:true}}});
vm.runInContext([section('const fmt = n =>','\n'),section('const xh = s =>','\n'),
 section('function bwNoteHTML(){','/* 별도 채널로 잠긴 배치'),section('async function bwApprove(','/* 승인 · 잔량 확인 저장'),
 section('async function bwRelease(mid){','/* 집계 표 — 품목마다')].join('\n'),c);
(async()=>{
 let html=c.bwNoteHTML();
 assert.equal((html.match(/onclick="bwApprove\(/g)||[]).length,12,'all approval candidates accessible');
 assert.equal((html.match(/onclick="bwRelease\(/g)||[]).length,10);
 assert.equal((html.match(/<details /g)||[]).length,3);
 assert(!html.includes(' open>'));assert(!html.includes('<예시>'));assert(html.includes('&lt;예시&gt;'));
 const headers=html.replace(/<div class="bnBody">[\s\S]*?<\/details>/g,'');
 for(const label of ['배정 미확정','승인 전 미배정','중량 변경 후보 12건','잔량 확인 10건','배치별 중량 14건','소량 잔여 9배치 0.027kg','20g 별도 생산 7품목','승인 예외 사용 1건'])assert(headers.includes(label),label);
 assert(!headers.includes('button'));assert(html.includes('예정 원두 &lt;예시&gt; 13 b13'));assert(html.includes('별도6'));assert(html.includes('0.003kg'));
 openDay=day;assert.equal(c.bwNoteHTML().match(/ open>/g).length,1);
 openDay='2026-12-30';assert(!c.bwNoteHTML().includes(' open>'));
 assert.deepEqual(writes,[]);allowed=false;assert(!c.bwNoteHTML().includes('button'));await c.bwApprove(11);assert.deepEqual(writes,[]);
 allowed=true;await c.bwApprove(11);await c.bwRelease('b9');
 assert.deepEqual(writes,[['approve','b11'],['release','b9']]);assert.equal(JSON.stringify([info,rel]),snap);
 c.planBatches.info={};assert.equal(c.bwNoteHTML(),'');
 console.log('PASS compact headings, timeout visible, 12 approvals, 10 channel confirmations, day change, read-only role, precise kg, no ledger mutation');
})().catch(e=>{console.error(e);process.exitCode=1});

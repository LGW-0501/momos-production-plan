'use strict';
// Count rendering, day-level storage and adjustment isolation. Synthetic data only.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const html=path.resolve(process.argv[2]||'index.html');
const setup=fs.readFileSync(path.join(__dirname,'stockPack.cjs'),'utf8').split('(async()=>{')[0];
const {c,part,before,sheet}=new Function('require','process',setup+'\nreturn {c,part,before,sheet}')(require,{argv:['','',html]});
const day=c.today(),older='2025-07-08',key='momos.count.byDate',data={},writes=[],calls=[],notes=[];
const legacy={mat:{m4:7},cfe:{},done:{mat:{},cfe:{}}};
const prior={meters:{m4:124.2},mat:{other:7}};
data[key]=JSON.stringify({[day]:legacy,[older]:prior});
let view,block=false,current=day;
Object.assign(c,{
  ROLE:'admin',sb:null,CNT_FLOW:false,matDupGroups:()=>[],cntDayFix:()=>{},cntDayOf:()=>current,
  CURRENT_USER:'test',uid:()=>1,nowISO:()=>day,dtFull:String,renderAll:()=>{},
  errQuiet:()=>{},toast:x=>notes.push(x),requireUser:async()=>true,
  cntReasonDialog:async()=>({}),cntNoteOf:()=>'',mesMoveMaterial:async p=>{calls.push(p);return {ok:true};},
  tbl:(id,head,rows,foot)=>{view={head,rows,foot};},
  localStorage:{getItem:k=>data[k]??null,setItem(k,v){if(block)throw Error('full');writes.push(k);data[k]=v;},removeItem:k=>delete data[k]}
});
vm.runInContext([
 part('const CNT_DRAFT_KEY =','/* ★ 2026-11-01 — 재고 세기에'),
 part('async function cntDraftClear(){','function setCntType('),
 part('function renderCount(){','/* 마이너스 CFE 재고'),
 part('function cntReviewRow(r){','function cntPastCanTake('),
 part('async function cntApplyRow(r, why){','\n/* ═')
].join('\n'),c,{timeout:2500});
const input=value=>({dataset:{day,meter:'m4'},value});
const roll=()=>view.rows.find(row=>row.includes('CFP0105'));
const stored=()=>JSON.parse(data[key]);
(async()=>{
 c.renderCount();
 assert.equal(view.rows.length,19);
 assert.match(roll(),/value=""/);
 assert.doesNotMatch(roll(),/7 EA|cntApplyOne|setCntOne/);
 assert.equal(writes.length,0);
 for(const [meters,qty] of [[480,1200],[479.25,1198],[1.2,3],[0.399,0],[0.4,1],[0,0],[0.001,0]]){
   c.setCntMeter(input(String(meters)+' m'));
   assert.equal(stored()[day].meters.m4,meters);
   assert.equal(stored()[day].mat.m4,7);
   assert(roll().includes(qty+'개 포장 가능'));
   assert(view.foot.includes(meters+' m'));
   assert.equal(c.$('cntApplyBtn').style.display,'none');
 }
 const saved=data[key];
 for(const value of ['-1','0.0001','25장','abc','0.4.0','400mm']) c.setCntMeter(input(value));
 assert.equal(data[key],saved);
 current=older;c.renderCount();assert(roll().includes('124.2'));c.setCntMeter(input('55.5'));assert.equal(data[key],saved);
 current=day;block=true;c.setCntMeter(input('12'));assert.equal(data[key],saved);block=false;
 await c.cntApplyAll();await c.cntApplyOne('m4');
 assert.equal((await c.cntApplyRow({key:'m4',act:23,app:2,unit:'m'})).ok,false);
 assert.equal(calls.length,0);assert.equal(data[key],saved);
 // Load 19 counts, confirm the sum excludes meters, and exercise "apply all" against an in-memory stub.
 const table=sheet.rows.map((r,i)=>[r[0],r[1],i===4?480:100,i===4?'m':'장']);
 const parsed=c.cntReadStockGrid([['기존 품목코드','품목명','수량','단위'],...table]);
 assert.equal(parsed.rows.length,19);
 const n=writes.length;
 c.ask=async()=>{current=older;return true;};await c.cntImportApply(parsed.rows);assert.equal(writes.length,n);
 current=day;c.ask=async()=>true;
 assert.equal(await c.cntImportApply(parsed.rows),true);assert.equal(writes.length,n+1);
 assert.match(c.$('cntCards').innerHTML,/19 <small>\/ 19/);
 assert(view.foot.includes('1800장'));assert(view.foot.includes('480 m'));
 assert.equal(stored()[day].mat.m4,7);
 assert.equal(stored()[day].meters.m4,480);
 assert.deepEqual(stored()[older],prior);
 assert.equal(calls.length,0);
 await c.cntApplyAll();
 assert.equal(calls.length,18);assert(calls.every(x=>x.material_id!=='m4'));
 assert.equal(stored()[day].meters.m4,480);assert.equal(stored()[day].mat.m4,7);
 assert(!stored()[day].done.mat.m4);
 c.renderCount();assert.match(roll(),/1200개/);
 await c.cntDraftClear();assert.deepEqual(stored()[day].meters,{});assert.deepEqual(stored()[older],prior);
 assert.equal(JSON.stringify(c.DB),before);
 console.log('PASS meter rendering, dated counts, legacy isolation, BOM, storage error, 19 rows, simulated adjustment excludes meters');
})().catch(err=>{console.error(err);process.exitCode=1;});

'use strict';
// Offline: test the count dialog against synthetic material rows, never a server.
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
const setup=fs.readFileSync(path.join(__dirname,'stockLedgerM.cjs'),'utf8').split('const adjustments=')[0];
const {c,part,stored,calls,notes,sheet,day}=new Function('require','process','__dirname',setup+'\nreturn {c,part,stored,calls,notes,sheet,day}')(require,process,__dirname);
const tbl=c.$('bkTbl'),dlg=c.$('bulk'),el=c.$('cntFile'),events={},stations=[];
let body,answer=true,who=true,hook=()=>{};
const mockTr=()=>({
  cells:[{}],why:{},fields:{},remove(){body.rows.splice(body.rows.indexOf(this),1);},
  set innerHTML(s){for(const [,key] of s.matchAll(/data-bk="([^"]+)"/g))this.fields[key]={dataset:{bk:key},value:''};},
  querySelector(s){return s==='.why'?this.why:this.fields[s.split('"')[1]];},
  querySelectorAll(){return Object.values(this.fields);}
});
Object.defineProperty(tbl,'innerHTML',{set(){body={rows:[],appendChild(r){this.rows.push(r);}};}});
tbl.querySelector=s=>s==='tbody'?body:null;
tbl.querySelectorAll=()=>body.rows;
dlg.addEventListener=tbl.addEventListener=(ev,f)=>{events[ev]=f;};
Object.assign(c,{YARD_OK:true,cntLotReview:()=>day,bulkT:'',BULK_FAST:null,TCAP:{},sb:null,can:()=>true,document:{createElement:mockTr},
  requireUser:async opt=>{if(opt)stations.push(opt.station);return who;},ask:async s=>{notes.push(s);hook();return answer;},
  setTimeout:()=>{},setBusy:()=>()=>{},bulkPullFlush:async()=>{},console});
vm.runInContext([
 part('function parseTSV(text){','function lines(){'),part('const isCode ='),
 'const BULK_DEFS={'+part('  cntpaste: { title:', '  mms: { title:')+'};',part('const bulkTitle ='),
 part('function openBulk(t){','$("bulk").addEventListener("keydown"'),
 part('$("bulk").addEventListener("dragover",','$("cntSheet").addEventListener("paste"'),
 part('$("bkTbl").addEventListener("paste", e=>{','\n});')+'\n});',
 part('async function cntImport(how){','/* 읽어 낸 행을 실사 화면의')
].join('\n'),c,{timeout:2500});
const before=JSON.stringify(c.DB),initial=JSON.stringify(stored());
const grid=[['코드','이름','수량','단위'],...sheet.rows.map(([code,name],i)=>[code,name,i===4?12.8:25+i,i===4?'m':'장'])];
const tsv=g=>g.map(r=>r.join('\t')).join('\n');
const file={name:'count.txt',text:async()=>tsv(grid)};
el.files=[file];el.click=()=>el.onchange();
function open(){c.openBulk('cntpaste');assert.equal(c.$('bkCountFile').style.display,'flex');}
function intact(){assert.equal(JSON.stringify(c.DB),before);assert.equal(calls.length,0);}
function noDraft(){intact();assert.equal(JSON.stringify(stored()),initial);}
const paste=(s,files=[])=>events.paste({clipboardData:{files,getData:()=>s},preventDefault(){}});
function expectPreview(){
  intact();assert.equal(dlg.style.display,'none');
  assert.equal(c.cntRows().filter(x=>x.act!=null).length,19);
  assert.equal(stored()[day].meters.new,12.8);assert.equal(stored()[day].mat.m0,25);
}
(async()=>{
 open();answer=false;await c.cntImport('bulk');noDraft();assert.equal(dlg.style.display,'block');
 answer=true;hook=()=>{body.rows[0].fields.name.value='busy';};await c.cntImport('bulk');noDraft();
 hook=()=>{};await c.cntImport('bulk');noDraft();assert.equal(body.rows[0].fields.name.value,'busy');
 open();await c.cntImport({file:{...file,text:async()=>{c.closeBulk();return tsv(grid);}}});noDraft();
 open();await c.cntImport({file:{...file,text:async()=>{c.cntDayOf=()=>'2025-08-01';return tsv(grid);}}});noDraft();c.cntDayOf=()=>day;
 open();await events.drop({dataTransfer:{files:[file,file]},preventDefault(){}});noDraft();
 open();who=false;
 c.DB.products.push({code:'CFE9905',id:'item',name:'완제품 시험'});
 const cfe=['CFE9905','완제품 시험',3,'개'];
 await paste(tsv([grid[0],cfe]));await c.bulkSave();assert.equal(stations.at(-1),'ship');
 await paste(tsv([grid[0],grid[1]]));await c.bulkSave();assert.equal(stations.at(-1),'ship');
 c.DB.products.pop();noDraft();
 open();who=true;await paste(tsv([grid[0],grid[1]]));
 const first=c.DB.materials.find(x=>x.id==='m0'),stock=first.stock;
 hook=()=>{first.stock=44;};await c.bulkSave();first.stock=stock;hook=()=>{};noDraft();
 who=false;
 open();await paste(tsv(grid));assert.equal(c.bulkRows().filter(r=>r.filled).length,19);
 await c.bulkSave();assert.equal(stations.at(-1),'work');noDraft();
 who=true;hook=()=>{body.rows[0].fields.qty.value='1';};await c.bulkSave();noDraft();
 hook=()=>{};open();await paste(tsv(grid));await c.bulkSave();expectPreview();
 open();await paste('',[file]);expectPreview();
 open();await events.drop({dataTransfer:{files:[file]},preventDefault(){}});expectPreview();
 open();await c.cntImport('bulk');expectPreview();
 console.log('PASS count dialog: file, drop, paste, work vs ship, cancel, stale input & day, draft only');
})().catch(e=>{console.error(e.stack,notes.slice(-2));process.exitCode=1;});

'use strict';
// Node VM only. Synthetic inventory and a fake sheet with the existing count controls.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const dir=fs.existsSync(path.join(__dirname,'stockImportUI.cjs'))?__dirname:path.resolve('review/qa-1227');
const setup=fs.readFileSync(path.join(dir,'stockImportUI.cjs'),'utf8').split('const before=JSON.stringify')[0].replace("'const BULK_DEFS={'+part(", "'const BULK_DEFS={'+part('  cfestock: { title:', '  orders: { title:')+part(");
const {c,part,day,stored,calls,notes,getBody,answer,dlg}=new Function('require','process','__dirname',setup+
 '\nreturn {c,part,day,stored,calls,notes,getBody:()=>body,answer:(yes,cb)=>{answer=yes;hook=cb||(()=>{})},dlg}')(require,process,dir);
vm.runInContext(part('const normName =')+'\nthis.lookup=v=>BULK_DEFS.cfestock.readRows([v])[0]',c);
const original=c.cntMeterStore;
let writes=0,scans=0,draws=0,rest=0;
Object.assign(c,{cfsDays:()=>[day],renderCount:()=>draws++,go:s=>{assert.equal(s,'count');draws++},renderAll:()=>rest++,
 cntMeterStore:(d,l)=>{writes++;return original(d,l)},LOGIN_USER:{id:'A'},sharedLoginReady:()=>true});
const match=c.cntMatchRow;c.cntMatchRow=(...args)=>{scans++;return match(...args)};
const product=i=>({code:'CFE'+(7000+i),name:'가상원두 '+i+' 200g',id:'qa'+i});
c.DB.products=Array.from({length:300},(_,i)=>product(i));
const before=JSON.stringify(c.DB),existing=JSON.stringify(stored());
const row=(i,v={})=>({...product(i),tot:'2',['d_'+day]:'1',...v});
const missing=(n,tot='0',v={})=>({code:'CFE'+n,name:'미등록 '+n,tot,...v});
function open(rows){
  c.openBulk('cfestock');if(rows.length>5)c.bulkAddRows(rows.length-5);
  rows.forEach((v,i)=>{const t=getBody().rows[i];for(const [k,val] of Object.entries(v))if(t.fields[k])t.fields[k].value=val});
  scans=0;draws=0;rest=0;notes.length=0;answer(true);return getBody().rows;
}
async function blocked(rows){open(rows);await c.bulkSave();assert.equal(writes,0);assert.equal(JSON.stringify(stored()),existing);}
(async()=>{
 // Exact product names take precedence over normalisation. Ambiguous aliases cannot auto-select.
 c.DB.products.push({id:'a',code:'CFE9800',name:'원두 테스트 1kg'},{id:'b',code:'CFE9801',name:'테스트 1000g'});
 assert.equal(c.lookup({name:'테스트 1000g',tot:'2'}).m?.id,'b');
 assert.equal(c.lookup({name:'원두 테스트 1kg',tot:'2'}).m?.id,'a');
 assert.match(c.lookup({name:'테스트 1kg',tot:'2'}).err,/코드/);
 assert(!c.lookup({name:'테스트 1000g',code:'CFE9951',tot:'0'}).m);
 for(const t of ['','#VALUE!','#N/A','-',' — ',' ','=0','-1','0.1'])assert(!c.lookup(missing(9951,t)).zero);
 c.DB.products.splice(-2);
 vm.runInContext(part('function cfsFill(grid){','const bulkFillAny ='),c);
 c.cntHdrDate=()=>null;
 for(const input of ['-','#N/A',' ']){
   open([]);const n=c.cfsFill([['품목코드','품목명','실재고'],['CFE9951','미등록',input],['CFE7000',product(0).name,'1']]);
   assert.equal(n,2);await c.bulkSave();assert.equal(writes,0);
 }
 const valid=Array.from({length:31},(_,i)=>row(i));
 const sample=[...valid,missing(9951),missing(9952)];
 const both=open(sample);answer(false);const t=performance.now();await c.bulkSave();
 console.log('31+2 preview',scans,'matches',Math.round(performance.now()-t),'ms',notes.at(-1)?.slice(0,40));assert.equal(writes,0);
 for(const r of both.slice(-2)){for(const el of Object.values(r.fields))el.value='';}
 answer(false);await c.bulkSave();
 assert(!both.slice(-2).some(r=>r.className==='bad'||r.why.textContent),'cleared rows retain an error');
 await blocked([row(0),missing(9951,'2')]);await blocked([row(0),missing(9951,'0',{etc:'1'})]);
 await blocked([row(0),missing(9951,'0',{['d_'+day]:'1'})]);await blocked([row(0),missing(9951,'')]);
 await blocked([row(0),missing(9951,'0',{etc:'x'})]);await blocked([row(0),row(0)]);
 await blocked([row(0),missing(9951,'1',{name:product(1).name})]);
 await blocked([row(0),row(1,{name:product(3).name})]);
 c.DB.products.push({...product(2),id:'dup'});await blocked([row(2)]);c.DB.products.pop();
 open(sample);answer(true,()=>{getBody().rows[31].fields.tot.value='9'});await c.bulkSave();assert.equal(writes,0);
 open(sample);answer(true,()=>{c.DB.products.push({...missing(9951),id:'late'})});await c.bulkSave();assert.equal(writes,0);c.DB.products.pop();
 open(valid);let revision=0;c.cntLotReview=()=>String(revision);answer(true,()=>revision++);await c.bulkSave();assert.equal(writes,0);
 open(sample);answer(true,()=>{c.CURRENT_USER='alt'});await c.bulkSave();assert.equal(writes,0);c.CURRENT_USER='test';
 const left=open(sample);const tick=performance.now();await Promise.all([c.bulkSave(),c.bulkSave()]);
 console.log('31+2 save',scans,'matches',Math.round(performance.now()-tick),'ms',draws,'screen',rest,'global',writes,'writes');
 assert.equal(writes,1);assert.equal(draws,1);assert.equal(rest,0);assert(scans<=sample.length*3);
 assert.equal(left.length,2);assert.equal(left[0].fields.code.value,'CFE9951');assert.equal(left[1].fields.code.value,'CFE9952');
 assert(notes.some(t=>t.includes('미등록')&&t.includes('9951')&&t.includes('9952')));
 assert(notes.some(t=>t.includes('31행')&&t.includes('임시 저장 완료')));
 assert.equal(Object.keys(stored()[day].cfe).length,31);assert.equal(stored()[day].cfe.qa0,2);
 assert.equal(stored()[day].mfg.qa1[day],1);assert.equal(stored()[day].mfg.qa1[''],1);
 open([row(3,{tot:'0',['d_'+day]:''})]);await c.bulkSave();
 assert.equal(stored()[day].cfe.qa3,0);assert.equal(dlg.style.display,'none');
 assert.equal(calls.length,0);assert.equal(JSON.stringify(c.DB),before);
 // Discontinued products with positive yard stock or a draft (zero counts included).
 const p=c.DB.products,old=p.map(x=>({...x}));
 for(const i of [0,3,100,101,102]){p[i].off=true;p[i].cfe=0;}
 p[102].cfe=10;
 c.yardQtyAt=(id,d)=>{assert.equal(d,day);return id==='qa101'?5:0};
 c.cntMfgPlan=()=>({same:false});c.cntMfgText=()=>'';c.cntType='cfe';
 const visible=()=>Array.from(c.cntRows().filter(r=>r.off),r=>r.key);
 assert.deepEqual(visible(),['qa0','qa3','qa101']);
 assert.equal(c.cntRows().find(r=>r.key==='qa3').act,0);
 assert(c.cntRows().filter(r=>r.off).every(r=>r.sub.includes('사용중지')));
 c.$('cntFind').value='CFE7101';assert.deepEqual(visible(),['qa101']);c.$('cntFind').value='';
 c.YARD_OK=false;assert.deepEqual(visible(),['qa0','qa3','qa102']);c.YARD_OK=true;
 open([row(100)]);answer(false);await c.bulkSave();assert(notes.some(x=>/사용중지/.test(x)));
 p.splice(0,p.length,...old);assert.equal(JSON.stringify(c.DB),before);
 console.log('PASS CFE stock sheet: unknown zero, exact name, ambiguous variants, retired stock/draft and search');
})().catch(e=>{console.error(e);process.exitCode=1});

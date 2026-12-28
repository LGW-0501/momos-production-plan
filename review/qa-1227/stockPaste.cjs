'use strict';
// node review/qa-1227/stockPaste.cjs index.html [copy-range.tsv ...]
// The actual Excel paste listener, validation, preview and draft save. No network or real inventory.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const html=path.resolve(process.argv[2]||'index.html');
const fixture=path.join(__dirname,'stockPack.cjs');
const source=fs.readFileSync(fs.existsSync(fixture)?fixture:path.join(path.dirname(html),'review/qa-1227/stockPack.cjs'),'utf8');
const start=source.indexOf('(async()=>{');
assert(start>0,'stockPack fixture boundary not found');
const setup=source.slice(0,start);
const {c,part,D,sheet,before,fixtures,commits}=new Function('require','process',setup+'\nreturn {c,part,D,sheet,before,fixtures,commits:()=>saves}')(require,{argv:['','',html]});
const ids=Object.fromEntries(fixtures.map(([key],i)=>[key,'m'+i]));
const rows=sheet.rows.filter(([code])=>code!=='CFP0105').map(([code,name],i)=>({code,name,b:i+1,l:i%6}));
assert.equal(rows.length,18);
const [first,second,third]=rows,roll=sheet.rows.find(([code])=>code==='CFP0105');
const log=[],body={rows:[]},table=c.$('bkTbl');
let listener;
table.addEventListener=(ev,fn)=>{assert.equal(ev,'paste');listener=fn;};
table.querySelector=()=>body;
c.bulkT='cntpaste';
c.toast=s=>log.push(String(s));
c.ask=async s=>{log.push(String(s));return true;};
c.bulkAddRows=n=>{
  while(n-->0){
    const fields=Object.fromEntries(c.def.cols.map(({k})=>[k,{value:'',dataset:{bk:k}}]));
    const row={fields,querySelectorAll:()=>Object.values(fields),querySelector:s=>fields[s.split('"')[1]]};
    for(const el of Object.values(fields))el.closest=s=>s==='td'?{closest:()=>row}:row;
    body.rows.push(row);
  }
};
vm.runInContext([
  part('function parseTSV(text){','function lines(){'),part('const isCode ='),
  'const BULK_DEFS={cfestock:{},cfecount:{},'+part('  cntpaste: { title:', '  mms: { title:')+'};this.def=BULK_DEFS.cntpaste;',
  part('$("bkTbl").addEventListener("paste", e=>{','\n});')+'\n});'
].join('\n'),c,{timeout:2500});
const quote=v=>/[\n\r"\t]/.test(String(v))?'"'+String(v).replace(/"/g,'""')+'"':String(v);
const tsv=grid=>grid.map(row=>row.map(quote).join('\t')).join('\r\n')+'\r\n';
const split=['기존 품목코드','품목명','묶음','낱장'],total=['기존 품목코드','품목명','수량'];
const full=modern=>['기존 품목코드','품목명','생산 후','기준 묶음','기준 낱장','실사 묶음',
 modern?'실사 낱장\n또는 길이(m)':'실사 낱장\n또는 EA',modern?'실사 수량\n(장 / m)':'실사 수량','차이','결과'];
const pouch=(r,b,l,q)=>[r.code,r.name,'1,025장',41,0,b,l,q,'',''];
const rollLine=modern=>{const value=modern?'480.00 m':'480 EA';
 return [roll[0],roll[1],value,'해당 없음','해당 없음','해당 없음',value,value,0,'일치'];};
const title=[['모모스커피 포장재 재고 실사표'],['재고 실사','원두파트 생산 후 수량 기준','','','','실사일','2025-07-09','','실사자','담당자'],[],
 ['봉투 한 묶음','25장','실사 완료','2종','미완료','17종','차이 품목','1종','입력 오류','0종'],
 ['봉투는 묶음과 낱장을 모두 입력하고, 없는 쪽은 0으로 적으세요. 자동롤은 H열에 길이(m)를 입력하세요. 차이는 실사 수량에서 생산 후 수량을 뺀 값입니다.'],[]];
const totals=modern=>[
 [modern?'봉투 합계':'봉투 소계','품목별 묶음과 낱장의 합','1,025장','41묶음','0장','','','1,025장',0,'전체 일치'],
 [modern?'자동롤 길이':'전체 합계',modern?roll[1]:'자동롤 포함',modern?'480 m':'1,505개','','','','',modern?'480.00 m':'1,505개',0,'전체 일치']
];
const sentinel={prior:71},metersBefore={m4:88.5};
async function paste(grid,expected,expectRoll=false){
  D.mat={...sentinel};D.meters={...metersBefore};D.cfe={};body.rows.length=log.length=0;c.bulkAddRows(5);
  const {m4,...pouches}=expected,pre=commits();
  const txt=tsv(grid);
  let prevented=false;
  await listener({clipboardData:{getData:key=>key==='text/plain'?txt:''},preventDefault(){prevented=true;},target:body.rows[0].fields.code});
  assert(prevented,'native paste not intercepted');
  const values=body.rows.map(({fields})=>Object.fromEntries(Object.entries(fields).map(([key,el])=>[key,el.value]))).filter(v=>Object.values(v).some(v=>v!==''));
  const note=log.join(' ');
  assert.deepEqual(D.mat,sentinel,'paste must not write draft before confirmation');
  assert.deepEqual(D.meters,metersBefore,'paste must not write measured length before confirmation');
  assert.equal(commits(),pre,'preview must not save');
  assert.equal(values.length,Object.keys(expected).length,note||'unexpected row count');
  if(expectRoll)assert.match(note,/자동롤|CFP0105|롤\s*자재|미터/,'missing roll warning: '+note);
  if(!values.length)assert(note,'silent failure');
  for(const v of values){
    const id=ids[v.code],err=c.def.validate(v);
    assert(Object.hasOwn(expected,id),'unexpected code '+v.code);assert(!err,v.code+' '+err);
    const plan=c.def.plan(v);
    assert(plan.note.replace(/,/g,'').includes(String(expected[id])),plan.note);
    if(id==='m4'){
      assert(/(?:\d\s*m\b|미터)/i.test(plan.note),plan.note);
      assert(!v.bund && !v.loose,'do not put the roll in the bundle fields');
    }else assert(plan.note.includes('부자재'),plan.note);
  }
  if(values.length){
    const res=await c.def.saveAll(values);
    assert(res.length===values.length&&res.every(x=>x.ok),log.join(' '));
  }
  if(m4!=null)assert.equal(commits(),pre+1,'mixed paste must be atomic');
  assert.deepEqual(D.mat,{...sentinel,...pouches});
  assert.deepEqual(D.meters,m4==null?metersBefore:{m4});
  const display=c.cntRows().find(r=>r.key==='m4');
  assert.equal(display.measured,m4??metersBefore.m4);
  assert.equal(display.act,null,'no EA stock adjustment from meters');
  assert.deepEqual(D.cfe,{});
  assert.equal(JSON.stringify(c.DB),before);
}
let passed=0;
const failures=[];
async function check(label,grid,want={},warn=false){
  try{await paste(grid,want,warn);passed++;}
  catch(e){failures.push({label,error:e.message.slice(0,145),at:e.stack?.split('\n').find(x=>x.includes('at '))});}
}
(async()=>{
 const all=Object.fromEntries(rows.map(r=>[ids[r.code],r.b*25+r.l]));
 await check('18 bundled',[split,...rows.map(r=>[r.code,r.name,r.b,r.l])],all);
 await check('18 code only',[['기존 품목코드','묶음','낱장'],...rows.map(r=>[r.code,r.b,r.l])],all);
 await check('18 totals',[total,...rows.map(r=>[r.code,r.name,r.b*25+r.l])],all);
 await check('count in sheets',[total,[first.code,first.name,'1,589장']],{m0:1589});
 await check('reference only',[full(true).slice(0,5),pouch(first,63,14,'1,589장').slice(0,5)]);
 await check('zero vs blank',[total,[first.code,first.name,0],[second.code,second.name,'']],{m0:0});
 for(const modern of [false,true]){
   const label=modern?'meter':'legacy', hdr=full(modern), seen=pouch(first,63,14,'1,589장');
   const blank=pouch(second,'','','');
   await check(label+' blank',[hdr,blank]);
   await check(label+' complete',[hdr,seen,blank,pouch(third,0,0,'0장')],{m0:1589,m2:0});
   const length=modern?{m4:480}:{};
   await check(label+' titles, totals and roll',[...title,hdr,seen,blank,rollLine(modern),...totals(modern)],{m0:1589,...length},!modern);
   const fullGrid=[[],...title,hdr,...rows.map(r=>pouch(r,r.b,r.l,(r.b*25+r.l)+'장')), ...totals(modern)];
   fullGrid.splice(12,0,rollLine(modern));
   await check(label+' 19 items and empty left margin',fullGrid.map(row=>['',...row]),{...all,...length},!modern);
   await check(label+' roll only',[hdr,rollLine(modern)],length,!modern);
   for(const [why,b,l,q] of [['mismatch',3,2,'78장'],['missing pieces',3,'',''],['missing bundles','',2,''],['negative',-1,2,''],['fraction',1.5,2,''],['bad units',3,2,'77m'],['text',3,'확인중','']]){
     await check(label+' '+why,[hdr,seen,pouch(second,b,l,q)]);
   }
 }
 await check('unknown code',[total,['CEP9999',first.name,7]]);
 await check('wrong spec',[total,['CEP0089','프루티봉봉 500g 박스파우치',7]]);
 await check('meters in simple sheet',[total,[first.code,first.name,'52장'],[roll[0],roll[1],'173m']],{m0:52,m4:173});
 await check('reference unit must not supply measurement unit',[['품목코드','생산 후','수량'],[roll[0],'480m',15]],{},true);
 await check('unrelated length header',[['품목코드','기준 길이(m)','수량'],[roll[0],480,15]],{},true);
 await check('meter hidden in name',[['품목코드','품목명','수량'],[roll[0],'자동롤 480m',15]],{},true);
 await check('meter with conflicting unit',[['품목코드','수량','단위'],[roll[0],'480m','EA']]);
 await check('meter column',[['품목코드','단위','수량'],['CFP0105','m',480]],{m4:480});
 await check('legacy meter column',[['품목코드','단위','수량'],['CFE0004F','미터',480]],{},true);
 await check('roll without unit',[total,['CFP0105',roll[1],480]],{},true);
 await check('roll explicitly in ledger units',[['기존 품목코드','단위','수량'],['CFP0105','EA',2]],{},true);
 const unitHead=[...total,'단위'];
 const measured=qty=>[roll[0],roll[1],qty,'m'];
 const samplePouch=[first.code,first.name,23,'장'];
 // Optional exported copy ranges. No production quantities are stored in this test.
 for(const fileName of process.argv.slice(3)){
   const grid=c.parseTSV(fs.readFileSync(fileName,'utf8').replace(/^\uFEFF/,''));
   assert.deepEqual(Array.from(grid[0]),grid[0][0]==='코드'?['코드','이름','수량','단위']:unitHead);
   assert.equal(grid.length,20);
   const want={};
   for(const [code,,qty,unit] of grid.slice(1)){
     const id=ids[code];
     assert(id && !Object.hasOwn(want,id),'unknown or duplicate code '+code);
     assert.equal(unit,id==='m4'?'m':'장');
     assert(qty.trim() && Number.isFinite(Number(qty)) && Number(qty)>=0);
     if(id!=='m4')assert(Number.isSafeInteger(Number(qty)));
     want[id]=Number(qty);
   }
   await check('copy range '+path.basename(fileName),grid,want);
 }
 for(const qty of [480,479.25,0,0.005,'1,250.125','']){
   const mixed=rows.map(r=>[r.code,r.name,r.b*25+r.l,'장']);
   mixed.splice(4,0,measured(qty));
   await check('19-item mixed paste '+String(qty),[unitHead,...mixed],
     qty===''?all:{...all,m4:Number(String(qty).replace(/,/g,''))});
 }
 await check('meters in Hangul',[unitHead,[roll[0],roll[1],7.8,'미터']],{m4:7.8});
 await check('meter header',[['기존 품목코드','수량(m)'],[roll[0],46.18]],{m4:46.18});
 const reportMeters=(v,q)=>[roll[0],roll[1],480,'해당 없음','해당 없음','해당 없음',v,q,'',''];
 await check('numeric xlsx meter cells',[full(true),reportMeters(479.25,479.25)],{m4:479.25});
 await check('reference meters must not be counted',[full(true),reportMeters('','')]);
 await check('meter mismatch',[full(true),pouch(first,1,2,27),reportMeters(479.25,480)]);
 await check('repeat roll',[unitHead,samplePouch,measured(10),measured(11)]);
 await check('pouch in meters',[unitHead,measured(480),[first.code,first.name,11,'m']]);
 await check('mixed copy blocks',[[...unitHead,'',...unitHead],[...measured(480),'',...measured(476)]]);
 await check('wrong code for roll',[unitHead,samplePouch,['CFP9999',roll[1],200,'m']]);
 for(const bad of [-1,0.0001,'1,2','24m EA','1e3','NaN','480장','미확인']){
   await check('invalid meter '+bad,[unitHead,samplePouch,measured(bad)]);
 }
 await check('headerless code qty',[[first.code,'1,589장']],{m0:1589});
 await check('headerless code name qty',[[first.code,first.name,'1589'],[second.code,second.name,'']],{m0:1589});
 await check('ambiguous headerless bundle',[[first.code,63,14]]);
 await check('ambiguous headerless blank',[[first.code,63,'']]);
 await check('stale total',[full(true),pouch(first,'','','0장')]);
 await check('duplicate quantity columns',[[...total,'실사 수량'],[first.code,first.name,0,19]]);
 await check('bad thousands',[total,[first.code,first.name,'15,89장']]);
 await check('two copy blocks',[[...total,'',...total],[first.code,first.name,10,'',first.code,first.name,12]]);
 await check('duplicate rows',[total,[first.code,first.name,10],[first.code,first.name,12]]);
 await check('too many loose in report',[full(true),pouch(first,1,25,'50장')]);
 await check('bundle units',[split,[first.code,first.name,'63묶음','14장']],{m0:1589});
 // A repeated paste must not double the quantities or overwrite earlier inputs after a gap.
 const makeEvent=txt=>({clipboardData:{getData:()=>txt},preventDefault(){this.prevented=true;},target:body.rows[0].fields.code});
 const sample=tsv([total,[first.code,first.name,6],[second.code,second.name,25]]);
 body.rows.length=0;c.bulkAddRows(5);
 body.rows[1].fields.code.value=third.code;body.rows[1].fields.qty.value='78';
 await listener(makeEvent(sample));
 assert.equal(body.rows[1].fields.qty.value,'78');
 assert.equal(body.rows[1].fields.code.value,third.code);
 assert.equal(body.rows[2].fields.code.value,first.code);
 assert.equal(body.rows[3].fields.qty.value,'25');
 await listener(makeEvent(sample));
 assert.equal(body.rows.filter(r=>r.fields.code.value).length,3);passed++;
 for(const wrong of ['cfestock','cfecount']){
   c.bulkT=wrong;log.length=0;await listener(makeEvent(sample));assert.match(log.join(' '),/부자재/);passed++;
 }
 let direct,opens=0;
 c.$('cntSheet').addEventListener=(ev,fn)=>{assert.equal(ev,'paste');direct=fn;};
 c.requireUser=async()=>true;
 c.openBulk=t=>{opens++;c.bulkT=t;body.rows.length=0;c.bulkAddRows(5);c.$('bulk').style.display='block';};
 vm.runInContext(part('$("cntSheet").addEventListener("paste",','\n});')+'\n});',c);
 const single=makeEvent("14");await direct(single);assert(!single.prevented);assert.equal(opens,0);passed++;
 const meters=makeEvent("480 m");await direct(meters);assert(meters.prevented);assert.equal(opens,0);passed++;
 const popupMeters=makeEvent("480.00 m");c.bulkT="cntpaste";await listener(popupMeters);assert(popupMeters.prevented);passed++;
 const multi=makeEvent(sample);await direct(multi);
 assert(multi.prevented);assert.equal(opens,1);assert.equal(c.bulkT,'cntpaste');
 assert.equal(body.rows[0].fields.code.value,first.code);assert.equal(body.rows[1].fields.qty.value,"25");passed++;
 assert.equal(JSON.stringify(c.DB),before);
 // File upload must ignore the second, copy-only sheet, even when it has reference counts.
 vm.runInContext(part('async function cntImport(how){','async function cntImportApply('),c);
 const file=c.$('cntFile');file.files=[{name:'test.xlsx',arrayBuffer:async()=>new ArrayBuffer(0)}];file.click=()=>file.onchange();
 const sheets={'재고 실사':[full(true),pouch(first,1,2,27),rollLine(true)],'MES 복사용':[total,[first.code,first.name,30],[second.code,second.name,99]]};
 c.loadXLSX=async()=>{};c.XLSX={read:()=>({Sheets:sheets,SheetNames:Object.keys(sheets)}),utils:{sheet_to_json:s=>s}};
 D.mat={...sentinel};D.cfe={};D.meters={...metersBefore};
 await c.cntImport('file');assert.deepEqual(D.mat,{...sentinel,m0:27});assert.deepEqual(D.meters,{m4:480});passed++;
 sheets['재고 실사'].push(pouch(first,2,2,52));D.mat={...sentinel};D.meters={...metersBefore};
 await c.cntImport('file');assert.deepEqual(D.mat,sentinel);assert.deepEqual(D.meters,metersBefore);passed++;
 sheets['재고 실사']=[full(true),pouch(first,1,2,27),reportMeters(479.25,479.25)];
 const confirm=c.ask;
 c.ask=async()=>false;
 await c.cntImport('file');assert.deepEqual(D.mat,sentinel);assert.deepEqual(D.meters,metersBefore);passed++;
 c.ask=confirm;
 const save=c.cntSaveAll;let attempts=0;
 c.cntSaveAll=()=>{attempts++;return false;};
 await c.cntImport('file');assert.equal(attempts,1);assert.deepEqual(D.mat,sentinel);assert.deepEqual(D.meters,metersBefore);passed++;
 c.cntSaveAll=save;
 assert.deepEqual(D.cfe,{});assert.equal(JSON.stringify(c.DB),before);
 console.log('QA stockPaste',{passed,failed:failures.length});
 if(failures.length){console.error(failures);process.exitCode=1;}
})().catch(e=>{console.error(e);process.exitCode=1;});

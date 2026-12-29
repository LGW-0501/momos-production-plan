'use strict';
// node review/qa-1227/stockPack.cjs index.html — synthetic counts, DOM and movements. No server.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b='\n'){
  const i=src.indexOf(a),j=src.indexOf(b,i+a.length);
  assert(i>0 && j>i,a);return src.slice(i,j);
}
const fixtures=[
 ['CPF0055','CFP0055','CFE0004','에스쇼콜라 1kg'],['CPF0035','CFP0035','','공용봉투 500g'],
 ['CPF0034','CFP0034','','공용봉투 200g'],['CPF0024','CFP0024','CFE0057','코스트코 하우스 블렌드 1kg'],
 ['CFP0105','','CFE0004F','에스쇼콜라 사업자 1kg'],['CFP0100','','CFE0009','부산 100g'],
 ['CFP0099','','CFE0005','프루티봉봉 100g'],['CFP0098','','CFE0013','므쵸베리 100g'],
 ['CFP0097','','CFE0001','에스쇼콜라 100g'],['CFP0092','CFP0038','CFE0003','에스쇼콜라 500g'],
 ['CFP0088','CFP0088','CFE0002','에스쇼콜라 200g'],['CFP0071','CFP0071','','하바나 봉투 100g'],
 ['CFP0036','CFP0036','','공용봉투 1kg'],['CEP0104','CFP0104','CFE0015','므쵸베리 500g'],
 ['CEP0103','CFP0103','CFE0011','부산 500g'],['CEP0091','CFP0091','CFE0014','므쵸베리 200g'],
 ['CEP0090','CFP0090','CFE0010','부산 200g'],['CEP0093','CFP0093','CFE0007','프루티봉봉 500g'],
 ['CEP0089','CFP0089','CFE0006','프루티봉봉 200g']
];
const bags=fixtures.map(([, ,code,name],i)=>({id:'m'+i,code,name:(code?'원두 ':'')+name,kind:code?'풀패키지':'봉투',
 spec:name.match(/\d+k?g/)[0],unit:i===18?'장':'EA',pack_qty:i===18?25:1,stock:i===18?-3:53}));
const materials=[...bags,{...bags[0],kind:'라벨',name:'라벨 테스트',id:'label',pack_qty:40,unit:'장'},
 {...bags[2],id:'disabled',active:false},{...bags[2],id:'merged',merged_into:'m2'},
 {...bags[4],id:'other',kind:'기타',name:'이카 롤패키지',code:''},
 {...bags[3],id:'unmapped',kind:'봉투',name:'공용봉투 100g',spec:'100g',code:''}].reverse();
const products=bags.filter(m=>m.code).map(m=>({id:'p'+m.id,name:m.name,code:m.code}));
const D={mat:{},meters:{},cfe:{},done:{mat:{},cfe:{}},mfg:{}},dom={},tables={},noop=()=>{},today=()=>'2025-07-09';
// Each read returns a fresh copy, just like an in-browser localStorage round trip.
const copy=v=>JSON.parse(JSON.stringify(v));
const archive={'2025-07-08':{mat:{old:17},meters:{m4:120},cfe:{}}};
let saves=0;
const c={DB:{materials,products,material_moves:[]},cntKind:'포장재',cntType:'mat',MI_KIND:'포장재',MAT_KINDS_OFF:[],
  matKindsUse:()=>['봉투','풀패키지','라벨','기타'],matHistN:()=>0,lotLedger:()=>[],lotLedgerRows:()=>[],mtOf:()=>[],canMatIn:()=>true,
  cntAll:()=>copy({...archive,[today()]:D}),cntDraft:()=>copy(D),cntPut:(type,id,n)=>{D[type][id]=n;},cntDayOf:today,today,YARD_OK:false,
  cntSaveAll(all){
    assert.deepEqual(copy(all['2025-07-08']),archive['2025-07-08'],'other dates must be left alone');
    Object.assign(D,copy(all[today()]));saves++;return true;
  },
  prodCmp:()=>0,addDaysStr:today,$:k=>dom[k]??={value:'',style:{}},tbl:(id,h,rows)=>{tables[id]=rows;},
  fmt:String,xh:String,logAudit:noop,toast:noop,typedRender:noop,ask:async()=>true,renderCount:noop,
  normName:v=>v,matchProduct:()=>null,findProductLike:()=>null
};
const code=[
 part('const MAT_FULL  =','const matHasLot ='),part('const matHasLot ='),part('const codeKey ='),part('const numOf ='),
 part('const matNorm =','function matDupOf('),part('const SPEC_SIGN1 =','function bagMatOf('),
 part('function miGroups(', 'function miMerge(').split('async function')[0].replace(/async\s*$/,''),
 part('function renderMatIn(){','const labelById ='),part('function bulkDate(', 'function bulkMmsRow('),
 part('let CNT_IMPORT_HINT =','function cntPutMfg('),part('function cntTemplateSheets(){','async function cntTemplate('),
 part('async function cntImportApply(', 'async function cntDraftClear('),
 part('function cntRows(){','var CNT_FLOW ='), 'this.hint=s=>{CNT_IMPORT_HINT=s;};'
].join('\n');
vm.runInNewContext(code,c,{timeout:2500});
const before=JSON.stringify(c.DB);
const sheet=c.cntTemplateSheets().find(s=>s.name==='부자재-포장재');
const read=(header,rows)=>c.cntReadStockGrid([header,...rows]);
const parse=(header,rows,s=sheet.name)=>{
 const parsed=read(header,rows);
 assert(!parsed.error,parsed.error);
 return parsed.rows.map(r=>({...r,sheet:s}));
};
const reject=async(header,rows,s=sheet.name)=>{
 const saved=JSON.stringify(D),parsed=read(header,rows);
 if(!parsed.error)assert.equal(await c.cntImportApply(parsed.rows.map(r=>({...r,sheet:s}))),false,JSON.stringify(rows));
 assert.equal(JSON.stringify(D),saved,'no partial import');
};
const eq=assert.equal;
(async()=>{
 const rows=c.cntRows();eq(rows.length,19);eq(sheet.rows.length,19);
 eq(c.cntTemplateSheets().filter(t=>t.name.startsWith('부자재-')).reduce((s,t)=>s+t.rows.length,0),22);
 eq(parse(sheet.head,sheet.rows).length,0);
 c.renderMatIn();eq(tables.miTbl.length,19);assert(dom.miKinds.innerHTML.includes('포장재 19'));
 const filled=[];
 for (const [i,[code,excel,link]] of fixtures.entries()){
   const m=bags[i],q=i===4?1:25;
   eq(rows[i].key,m.id);eq(rows[i].pack,q);eq(rows[i].unit,i===4?'m':'장');
   assert(rows[i].name.startsWith(code));eq(sheet.rows[i][0],code);eq(sheet.rows[i][3],i===4?'':q);
   assert(tables.miTbl[i].includes(code));assert(!tables.miTbl[i].includes('CFE'));
   const x=[...sheet.rows[i]];
   if(i===4){
     eq(rows[i].meter,true);eq(rows[i].act,null);eq(rows[i].measured,null);
     eq(c.stockUnit(m),'EA');eq(x[sheet.head.indexOf('단위')],'m');
     assert.notEqual(x[sheet.head.indexOf('장부(참고)')],m.stock,'do not relabel the EA ledger as meters');
     x[6]=479.25;
   }else{x[4]=2;x[5]=i;}
   filled.push(x);
   for(const alias of [code,excel].filter(Boolean)){
     eq(c.cntMatchRow(alias.toLowerCase(),'').id,m.id);
     eq(c.cntMatchRow(alias,sheet.rows[i][1],m.spec).id,m.id);
     assert(c.stockSearch(m,alias.toLowerCase()));
   }
   if (link){
     c.hint('CFE 완제품');eq(c.cntMatchRow(link,m.name).id,'p'+m.id);
     eq(c.cntMatchRow(code,m.name),null);
     c.hint('부자재-풀패키지');eq(c.cntMatchRow(link,m.name).id,m.id);c.hint('');
   }
 }
 const lastSave=saves;
 eq(await c.cntImportApply(parse(sheet.head,filled)),true);
 eq(saves,lastSave+1,'one commit for all 19 rows');
 for(const [i,m] of bags.entries())eq(D.mat[m.id],i===4?undefined:50+i);
 assert.deepEqual(D.meters,{m4:479.25});
 const measured=c.cntRows().find(r=>r.key==='m4');
 eq(measured.measured,479.25);eq(measured.act,null);eq(measured.unit,'m');
 eq(Object.keys(D.cfe).length,0);
 dom.cntFind.value=dom.miQ.value='cfp0038';c.renderMatIn();
 eq(c.cntRows().length,1);eq(c.cntRows()[0].key,'m9');eq(tables.miTbl.length,1);assert(tables.miTbl[0].includes('CFP0092'));
 c.hint('부자재-라벨');eq(c.cntMatchRow('CFE0004','라벨 테스트').id,'label');c.hint('');
 eq(c.stockPackSize(materials.find(m=>m.id==='label')),40);eq(c.stockPackSize({...bags[4],pack_qty:25}),1);
 eq(c.stockPackSize(materials.find(m=>m.id==='unmapped')),25);
 eq(c.stockPackText(-3,25,'장'),'');eq(c.stockPackText(53,25,'장'),'2묶음 + 3장');
 const head=['기존 품목코드','소모품목코드(엑셀)','품목명','규격','묶음','낱장','수량','장부(참고)'];
 const good=['CEP0093','CFP0093','프루티봉봉 500g','500g',1,2,'',888];
 for (const bad of [
   ['CEP0089','CFP0093','프루티봉봉 500g','500g',1,2],['CEP0089','','프루티봉봉 500g','',1,2],
   ['CEP0089','','프루티봉봉 (500g) 박스파우치','',2,3],['CFP0105','','','','',33],['CEP0089','','','500g',1,2],['CEP0089','','부산 200g','200g',1,2],['CFP0105','','','',1,0],
   ['CEP9999','','프루티봉봉 500g','',1,2],['CEP0089','','','',1,2,53],
   ...[-1,1.5,'abc','1,5',Number.MAX_SAFE_INTEGER].map(v=>['CEP0089','','','',v,1])
 ]){
   await reject(head,[good,bad]);
 }
 const err=[...filled[1]];err[3]=1;await reject(sheet.head,[err]);
 eq(await c.cntImportApply(parse(head,[good])),true);eq(D.mat.m17,27);
 eq(await c.cntImportApply(parse(['소모품목코드(엑셀)','실사 수량'],[['CFP0038','1,100']])),true);eq(D.mat.m9,1100);
 eq(await c.cntImportApply(parse(['기존 품목코드','묶음','낱장'],[['CPF0035','',0]])),true);eq(D.mat.m1,0);
 eq(parse(['기존 품목코드','품목명','생산 전','사용 수량','생산 후'],[['CPF0055','에스쇼콜라 1kg',90,40,50]]).length,0);
 c.$('cp-m2').value='3';c.setCntPack('m2','2',25);eq(D.mat.m2,53);
 c.$('cp-m2').value='';c.setCntPack('m2','',25);eq(D.mat.m2,null);
 const last=JSON.stringify(D);
 await reject(['코드','수량'],[['CFE0004','확인중']],'CFE 완제품');
 await reject(['기존 품목코드','규격','2025-07-08'],[['CEP0089','500g',12]]);
 eq(JSON.stringify(D),last);
 eq(await c.cntImportApply(parse(['자재명','묶음','낱장'],[['프루티봉봉 500g',2,3]],'')),true);eq(D.mat.m17,53);
 eq(c.cntMatchRow('','프루티봉봉 500g','','',true).id,'m17');
 eq(Object.keys(D.cfe).length,0);
 eq(JSON.stringify(c.DB),before);
 console.log('PASS 19 packaging codes, aliases, receipts, count template round-trip, unit conversion, rejection and no inventory mutation');
})().catch(e=>{console.error(e);process.exitCode=1;});

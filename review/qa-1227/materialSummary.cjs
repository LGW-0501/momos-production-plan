
'use strict';
const fs=require('fs'),assert=require('assert/strict');
const src=fs.readFileSync(process.argv[2]||'index.html','utf8');
function pick(a,z){let i=src.indexOf(a),j=src.indexOf(z,i+a.length);assert(i>0&&j>i);return src.slice(i,j)}
// Reference material grouping from baee4d5. Synthetic records only.
const originalGroups="function reference(list){ const out = [], used = new Set();\n  list.forEach(M=>{ if (used.has(M.id)) return; const g = [M]; used.add(M.id); let grew = true;\n    while (grew) { grew = false; list.forEach(x=>{ if (!used.has(x.id) && g.some(y=>miIsMeter(y)===miIsMeter(x) && matSame(y, x))) { g.push(x); used.add(x.id); grew = true; } }); }\n    g.sort((a,b)=>matHistN(b) - matHistN(a) || (b.code ? 1 : 0) - (a.code ? 1 : 0) || (Number(b.stock)||0) - (Number(a.stock)||0)); out.push(g); });\n  return out; }\n";
const DB={orders:[],materials:[],material_moves:[]}, SETTINGS={mat_lots:{}};
const c=new Function("DB","SETTINGS",[
  pick('const matNorm =','function matDupOf('),pick('const codeKey =','\n'),
  'const miIsMeter=m=>m.unit==="m"&&m.code==="CFP0105", matHistN=m=>m.count, matById=id=>DB.materials.find(x=>x.id===id), prodById=()=>null;',
  pick('function miGroups(list)','async function miMerge('),originalGroups,pick('const MAT_LOT_KEY =','function curLotOf('),pick('function lotLedger(M)','let lotKindFilter ='),pick('const OLOT_PFX =','async function saveOrdLot('),
 'return {miGroups,reference,lotLedger,lotLedgerRows,ordLotRec}'
].join('\n'))(DB,SETTINGS);
const numbers=n=>Array.from({length:n},(_,i)=>i);
let seed=1243;
const rand=n=>{seed=(seed*16807)%2147483647;return seed%n};
for(let t=0;t<50;t++){
 let group=numbers(85).map(i=>{let kind=['봉투','라벨','풀패키지'][rand(3)];return {id:i,kind,name:['','원두 1kg','원두 1000g','가나다 ('+i+')','A LOT:42','가상'+rand(20)+'봉투',kind+'명 2'][rand(7)],code:['',null,'테스트-'+rand(21),'TEST'+rand(22),'CFP0105'][rand(5)],unit:rand(10)?'장':'m',stock:rand(100),count:rand(6)}});
 assert.deepEqual(c.miGroups(group),c.reference(group));
}
DB.materials=numbers(22).map(i=>({id:'m'+i,unit:i?'장':'m',kind:'풀패키지',code:i?'MAT'+i:'CFP0105',stock:i?125:480}));
DB.orders=numbers(1132).map(i=>({id:'o'+i,status:['폐기','생산중','대기','출고완료','생산완료'][rand(5)],log_id:i%3?'log'+i:null,product_name:'QA'}));
for(const i of numbers(1095)) SETTINGS['olot.o'+i]={mid:'m'+rand(22),rows:[{lot:'L1',qty:rand(20)},{lot:'L2',qty:rand(3)}]};
DB.material_moves=numbers(1883).map(i=>({id:'u'+i,kind:'생산사용',material_id:'m'+rand(22),qty:-rand(9),date:'2026-12-20'}));
const before=JSON.stringify(DB);
for(const m of DB.materials)SETTINGS.mat_lots[m.id]=[{lot:'L1',qty:500,date:'2026-12-10',m0:2,u0:8,hold:true},{lot:'L1',qty:199,date:'2026-12-10'}, {lot:'L2',qty:250,date:'2026-12-10',cur:true}];
for(const m of DB.materials) {
 const full=c.lotLedger(m),orders=DB.orders.filter(x=>c.ordLotRec(x)?.mid===m.id),brief=c.lotLedgerRows(m,orders,false);
 assert.deepEqual(brief,full.map(x=>({...x,moves:[]})));
}
assert.equal(before,JSON.stringify(DB));
console.log('PASS grouping equivalence (50 shuffled duplicate/mixed material sets), 22 full LOT vs summary, no inventory changes.');

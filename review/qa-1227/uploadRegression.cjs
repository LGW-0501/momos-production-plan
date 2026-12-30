// Synthetic-only spreadsheet & selection checks.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const s=fs.readFileSync(process.argv[2]||'index.html','utf8');
const take=(a,b)=>{const i=s.indexOf('function '+a+'('),j=s.indexOf('function '+b+'(',i);assert.ok(i>0&&j>i,a);return s.slice(i,j);};
const day='2026-12-30',DB={
 beans:[{name:'가상',mms_code:'M1'},{name:'종료',mms_code:'M2',end_date:day}],
 products:[{code:'C1',name:'현행',bean:'가상'},{code:'C2',name:'이전',bean:'종료'},{code:'C3',name:'중지',off:true},{code:'C4',name:'단종',until:'2026-12-29'}],
 roasters:[{name:'S35'},{name:'S70'},{name:'S11',active:false}],workers:[],machines:[]
};
const c={DB,today:()=>day,tallyDay:()=>day,CHIN:{day},rpEndOf:()=>'',roastDateValid:x=>x===day};
vm.runInNewContext([take('mesTSV','mesChFields'),take('mesMachineRows','mesChooseMachine').replace(/async\s*$/,''),take('parseTSV','lines'),take('planEnded','planProducts')].join("\n"),c);
const rows=Array.from({length:260},(_,i)=>['M1',day,'가상','4','22.45','"테스트"\n'+i,...Array(15).fill('a\t1')]);
assert.equal(JSON.stringify(c.parseTSV(c.mesTSV(rows))),JSON.stringify(rows));
for (const mode of ['plan','tally','ch'])assert.equal(c.mesImportOpt(mode).columns[0].list.join(),'C1');
assert.equal(c.mesImportOpt('stock_cfe').columns[0].list.join(),'C1,C2,C3,C4');
const batch=c.mesImportOpt('mms_batch');
assert.equal(batch.check([rows[0]]),'');
for (const index of [1,3,4])assert.ok(batch.check([rows[0].map((v,i)=>i===index?'':v)]));
assert.ok(batch.check([['M1',day,'가상','100','1']]));
const master=c.mesImportOpt('beanmaster');
assert.ok(master.columns[1].machine);
assert.equal(c.mesMachineValue(c.mesMachineRows('S35_일반 싱글 / S70_블렌드')),'S35_일반 싱글 / S70_블렌드');
assert.equal(c.mesImportOpt('beanroaster').check([['가상','0','']]),'');
assert.ok(c.mesImportOpt('beanroaster').check([['가상','','']]));
console.log('TSV, availability, batch, roaster choices OK');

const csv='C01,"A,B","1,200"\r\nC02,"a""b\nc",3';
assert.equal(JSON.stringify(c.mesDelimited(csv,",")),JSON.stringify([["C01","A,B","1,200"],["C02",'a"b\nc',"3"]]));
assert.throws(()=>c.mesDelimited('A,"unterminated',","));

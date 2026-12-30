// Offline only. Local drafts, fake storage errors, shared-tab changes, CFE tables and order counts.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),path=require('node:path');
const fixture=fs.readFileSync(path.join(__dirname,'stockLedgerM.cjs'),'utf8').split('const adjustments=')[0];
const {c,part,stored,day,calls,notes}=new Function('require','process','__dirname',fixture+'\nreturn {c,part,stored,day,calls,notes}')(require,process,__dirname);
const prior='2025-07-08',before=JSON.stringify(c.DB), noop=()=>{};
const save=c.cntSaveAll;let writes=0;const now=()=>c.cntDraft();
c.cntSaveAll=a=>{writes++;return save(a)};
const change=f=>{const all=c.cntAll();f(all);assert(save(all))};
const qty=()=>now().mat.m0,rows=[{code:'CPF0055',qty:53},{code:'CPF0035',qty:8}];
c.renderCount=noop;c.typedRender=noop;c.cntType='mat';c.toast=t=>notes.push(t);
const test=async()=>{
 c.cntPut('mat','m0',11);
 c.ask=async()=>{change(a=>a[prior].mat.other=48);return true};
 await c.cntDraftClear();
 assert.equal(stored()[prior].mat.other,48,'overwrote another day during confirmation');
 assert.equal(qty(),undefined);
 c.cntPut('mat','m0',11);
 c.ask=async()=>{change(a=>{a[day].mat.m0=22;a[day].matBatch={m0:{state:'hold'}}});return true};
 await c.cntDraftClear();assert.equal(qty(),22);assert.equal(stored()[day].matBatch.m0.state,'hold');
 c.ask=async()=>true;await c.cntDraftClear();assert.equal(qty(),22,'pending count must be retained');
 change(a=>delete a[day].matBatch);c.cntSaveAll=()=>false;
 assert.equal(await c.cntImportApply(rows,{noAsk:true}),false);assert.equal(qty(),22);
 c.cntSaveAll=a=>{writes++;return save(a)};writes=0;
 assert.equal(await c.cntImportApply(rows,{noAsk:true}),true);assert.equal(writes,1);assert.equal(qty(),53);assert.equal(now().mat.m1,8);
 c.$('cp-m0').value='-2';c.setCntPack('m0','1',25);assert.equal(qty(),53);
 const lookup=c.cntMatchRow;c.cntMatchRow=code=>({type:'cfe',id:code,label:code,pack:1});
 c.cntLotReview=()=>day;c.go=noop;
 vm.runInContext('const BULK_DEFS={'+part('  cfestock: { title:', '  orders: { title:')+'};this.cf=BULK_DEFS.cfestock;this.plan=BULK_DEFS.cfecount;'+
  part('const BULK_PLAN_SPECS =')+part('function bulkPlanRow(v){','function bulkOrdFill('),c);
 c.cfsDays=()=>[day];const form=(q,sum='10')=>({code:'A',name:'가상',tot:sum,['d_'+day]:q,etc:''});
 for(const v of [form('-1'),form('2.9'),form('1,2'),form('오류'),form(1,'-2'),form(1,'2.7')])assert(c.cf.row(v).err,JSON.stringify(v));
 assert.equal(c.cf.row(form('3')).map[''],7);assert.equal(c.cf.row(form('0','0')).q,0);
 assert.equal(c.cf.row(form('1,010','1,010')).q,1010);
 const old=JSON.stringify(stored());c.cntSaveAll=()=>false;
 assert.equal((await c.cf.saveAll([form('9')]))[0].ok,false);
 assert.equal(JSON.stringify(stored()),old);c.cntSaveAll=save;
 const ok=await c.cf.saveAll([form('9')]);assert(ok[0].ok);assert.equal(now().cfe.A,10);assert.equal(now().mfg.A[day],9);
 for(const q of ['-5','1.5','oops','1,2',NaN])assert.equal(await c.cntImportApply([{code:'A',qty:q}],{noAsk:true}),false);
 assert.equal(now().cfe.A,10);assert.equal(now().mfg.A[day],9);
 Object.assign(c,{bulkPlanBeans:()=>['QA'],PRODS:()=>[{id:'P',bean:'QA',name:'QA',spec_g:200}],prodChan:()=>'일반',bulkT:'cfecount'});
 for(const q of ['-3','2.4','1,2','3-2'])assert(c.bulkPlanRow({prod:'QA',roast_date:day,q200:q,batch:'1'}).err,q);
 assert.equal(c.bulkPlanRow({prod:'QA',roast_date:day,q200:'1,200',batch:'1'}).items[0].qty,1200);
 for(const batch of ['1.5','-1','101'])assert(c.bulkPlanRow({prod:'QA',roast_date:day,q200:'5',batch}).err);
 const formRow={prod:'QA',roast_date:day,q200:'3',batch:'1'};
 assert((await c.plan.saveAll([formRow,formRow])).every(v=>!v.ok));
 assert.equal(now().cfe.P,undefined);
 for (const grid of [
  [['코드','수량',day],['A','12','1,2']],
  [['코드','수량',day,day],['A','12','6','6']],
  [['코드','수량','제조일자'],['A','14','2026-02-30']],
  [['코드','수량','제조일자'],['A','14','2099-02-01']]
 ]){
  const parsed=c.cntParseGrid(grid);assert(parsed[0]?.invalidCount,JSON.stringify(parsed));
  assert.equal(await c.cntImportApply(parsed,{noAsk:true}),false);assert.equal(now().cfe.A,10);
 }
 assert(!c.cntParseGrid([['코드','수량',day],['A','10.00','10']])[0].invalidCount);
 const expiry={'2000-01-01':{mat:{m0:9},matBatch:{m0:{state:'hold'}}},'2000-01-02':{mat:{m0:12}}};
 for(let year=2001;year<=2045;year++)expiry[year+'-01-01']={};
 assert(save(expiry));assert.equal(stored()['2000-01-01'].matBatch.m0.state,'hold');
 assert.equal(stored()['2000-01-02'],undefined);assert.equal(Object.keys(stored()).length,46);
 c.cntMatchRow=lookup;assert.equal(JSON.stringify(c.DB),before);assert.equal(calls.length,0);
 console.log('PASS counts: clear race, holds, single storage write, full storage, rejected malformed quantities, CFE date distribution, correct zero, stock unchanged');
};
test().catch(e=>{console.error(e);process.exitCode=1});

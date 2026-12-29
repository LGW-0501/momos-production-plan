'use strict';
// Synthetic old EA row and separate meter ledger. Exercise actual parsing, day storage and confirmation, never the network.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'stockMeters.cjs'),'utf8').split('(async()=>{\n c.renderCount();')[0];
const {c,part,day,roll,stored,calls,notes,sheet,viewOf}=new Function('require','process','__dirname',source+'\nreturn {c,part,day,roll,stored,calls,notes,sheet,viewOf:()=>view};')(require,process,__dirname);
const past=c.DB.materials.find(x=>x.id==='m4'),saved=JSON.stringify(past);
const film={...past,id:'new',code:'CFP0105',unit:'m',kind:'풀패키지',name:'에스쇼콜라 1kg 자동롤',stock:0,spec:'1kg'};
c.DB.materials.push(film);
const adjustments=[],checked=[];let confirm=true,alter=false;
Object.assign(c,{sb:{},pullMatAfter:async()=>{},ask:async()=>confirm,uid:()=>String(adjustments.length),
 rpc:async (n,r,fallback)=>{
  if(n==='count_material_stock_checked'){
   assert.equal(fallback,null);assert.equal(r.p_date,day);assert(r.p_idempotency);
   const mat=c.DB.materials.find(x=>x.id===r.p_material_id);
   assert(mat && !['new','m4'].includes(mat.id));assert.equal(r.p_expected,mat.stock);assert.equal(r.p_counted,100);
   checked.push(r);const before=mat.stock;mat.stock=r.p_counted;return {ok:true,before,after:mat.stock};
  }
  assert.equal(n,'count_ica_roll_m');assert.equal(r.p_material_id,'new');assert.equal(r.p_date,day);
  adjustments.push(r);if(alter)return {ok:false,code:'stale'};
  assert.equal(r.p_expected,film.stock);
  const before=film.stock;film.stock=r.p_counted;
  return {ok:true,before,after:film.stock};
 }});
const manual=n=>c.setCntMeter({dataset:{meter:'new',day},value:String(n)});
const data=sheet.rows.map(([code,name],i)=>[code,name,i===4?480:100,i===4?'m':'장']);
const fields=['코드','이름','수량','단위'];
(async()=>{
 c.renderCount();
 assert.equal(c.cntRows().length,19);assert.equal(c.stockVisible(past),false);assert.equal(c.stockPack(past),null);
 assert.equal(c.cntMatchRow('CFP0105',film.name).id,film.id);
 assert.equal(c.cntTemplateSheets().find(s=>s.name==='부자재-포장재').rows[4][7],0);
 assert(roll().includes('0 m'));assert(!roll().includes('장부 조정 제외'));
 const read=c.cntReadStockGrid([fields,...data]);assert.equal(read.rows.length,19);
 assert.equal(await c.cntImportApply(read.rows),true);
 assert.equal(film.stock,0);assert.equal(calls.length,0);assert.equal(adjustments.length,0);
 assert.equal(c.cntRows()[4].act,480);assert.equal(c.cntRows()[4].app,0);
 assert(roll().includes('1200개'));assert(roll().includes('cntApplyOne'));
 assert(viewOf().foot.includes('1800장'));assert(viewOf().foot.includes('480 m'));
 assert.match(c.$('cntCards').innerHTML,/19 <small>\/ 19/);
 confirm=false;await c.cntApplyAll();assert.equal(adjustments.length,0);
 confirm=true;await c.cntApplyAll();assert.equal(adjustments.length,1);assert.equal(film.stock,480);
 assert.equal(calls.length,0);assert.equal(checked.length,18);assert.equal(new Set(checked.map(x=>x.p_material_id)).size,18);
 assert.equal(stored()[day].meters.new,undefined);assert.equal(stored()[day].done.mat.new.act,480);
 assert.equal(stored()[day].mat.m4,7);assert.equal(JSON.stringify(past),saved);
 await c.cntApplyAll();assert.equal(adjustments.length,1);
 manual(479.251);await c.cntApplyOne('new');assert.equal(film.stock,479.251);assert.equal(adjustments.length,2);
 manual(481);film.stock=478.851;await c.cntApplyAll();assert.equal(adjustments.length,2);
 assert.equal(stored()[day].meters.new,481);
 manual(478.001);alter=true;await c.cntApplyOne('new');assert.equal(stored()[day].meters.new,478.001);
 alter=false;manual(0);await c.cntApplyOne('new');assert.equal(film.stock,0);
 assert.equal(JSON.stringify(past),saved);
 // New credentials or a reconnect cannot reinterpret a prior EA count as m.
 assert.equal(c.cntRows()[4].act,null);
 console.log('PASS 19 rows, new m ledger, legacy isolation, confirmation, stale balance, duplicate, fraction and zero');
})().catch(err=>{console.error(err.stack);process.exitCode=1});
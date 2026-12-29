// Read-only UI state tests. Use with the repo's synthetic count fixture, not a server.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const qa=__dirname;
const setup=fs.readFileSync(path.join(qa,'stockLedgerM.cjs'),'utf8').split('const adjustments=')[0];
const {c,day,film,stored,calls,notes,viewOf,roll}=new Function('require','process','__dirname',setup+'\nreturn {c,day,film,stored,calls,notes,viewOf,roll}')(require,process,qa);
const bag=c.DB.materials.find(m=>m.id==='m0');
const drafts=()=>c.cntAll();
const linked={},before=()=>JSON.stringify([c.DB,stored()]);
let chosen=day,permitted=true,invalid=false;
Object.assign(c,{
  canMatIn:()=>permitted,cntDayOf:()=>chosen,
  matLotGap:M=>({stock:M.stock,linked:linked[M.id]??M.stock,free:Math.round((M.stock-(linked[M.id]??M.stock))*1000)/1000,invalid:invalid&&M===film}),
  miLot:()=>{throw Error("no writes allowed")},rpc:()=>{throw Error("no writes allowed")}
});
function show(){
  const snapshot=before();
  c.renderCount();
  assert.equal(before(),snapshot);
  assert.equal(calls.length,0);
  return roll();
}
function patch(changes){
  const all=drafts(),d=all[chosen]??={};
  Object.assign(d,changes);assert(c.cntSaveAll(all));
}
const summary=()=>c.$('cntCards').innerHTML, notice=()=>c.$('cntBookState').innerHTML;
const apply=/onclick="miLot\('new'\)"/;
const edit=n=>c.setCntMeter({dataset:{day:chosen,meter:'new'},value:String(n)});
linked.new=0;
edit(480);
let r=show();
assert.match(r,/임시 저장 · 미반영/);
assert.match(r,/장부 0 m/);
assert.match(r,/신규 입고하지 마세요/);
assert.doesNotMatch(r,apply);
assert.match(notice(),/이 기기/);
assert.match(summary(),/장부 반영 완료 · 이 기기.*?>0 <small>/);
assert.equal(film.stock,0);
patch({matBatch:{new:{state:'failed',act:480,expected:0,meter:true}}});
assert.match(show(),/반영 실패/);
patch({matBatch:{new:{state:'hold'}}});film.stock=480;
r=show();
assert.match(r,/반영 여부 미확인/);
assert.doesNotMatch(r,/장부 반영 완료|>장부와 일치|onclick="miLot/);
patch({matBatch:{}});
assert.match(show(),/임시 저장 · 장부 재확인/);
assert.doesNotMatch(roll(),apply);
c.cntDone('mat','new',480,0);
r=show();
assert.match(r,/장부 반영 완료 · 실측 480 m/);
assert.match(r,/LOT 미등록 · 480 m/);
assert.match(r,apply);
assert.match(notice(),/LOT 확인 필요 1건/);
assert.match(summary(),/장부 반영 완료 · 이 기기.*?>1 <small>/);
permitted=false;assert.doesNotMatch(show(),apply);permitted=true;
linked.new=416.855;r=show();
assert.match(r,/LOT 일부 미연결 · 63.145 m/);
assert.match(r,apply);
invalid=true;assert.doesNotMatch(show(),apply);assert.match(roll(),/LOT 잔량 확인 필요/);invalid=false;
linked.new=480;
assert.match(show(),/전량 LOT 연결/);
assert.doesNotMatch(roll(),apply);assert.doesNotMatch(notice(),/LOT 확인 필요/);
edit(460);assert.doesNotMatch(show(),/장부 반영 완료/);assert.match(summary(),/장부 반영 완료 · 이 기기.*?>0 <small>/);
edit(480);assert.match(show(),/임시 저장 · 장부와 일치/);
c.cntDone('mat','new',480,480);assert.doesNotMatch(show(),/장부 반영 완료/);
chosen='2025-07-08';linked.new=0;edit(360);r=show();
assert.match(r,/임시 저장 · 마감 대조 전/);assert.doesNotMatch(r,apply);assert.match(notice(),/마감 대조/);
assert.equal(stored()[day].done.mat.new.act,480);
chosen=day;linked[bag.id]=5;show();
assert.match(viewOf().rows.find(t=>t.includes('CPF0055')),/LOT 일부 미연결 · 48 장/);
assert.match(notice(),/LOT 확인 필요 2건/);
c.cntType='cfe';c.DB.products=[];show();
assert.equal(notice(),'');assert.equal(c.$('cntBookState').style.display,'none');
console.log('PASS temporary, posted, same, retry, uncertain, changed, past date, zero, unlinked/partial/full LOT, roles, non-meter bag, CFE, zero writes');

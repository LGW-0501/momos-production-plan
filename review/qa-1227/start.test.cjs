// Offline test. No remote calls, no real orders, no stock writes.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync(process.argv[2]||'index.html','utf8');
const part=(a,b)=>{const i=source.indexOf(a),j=source.indexOf(b,i);assert(i>=0&&j>i,a);return source.slice(i,j)};
const fn=name=>{
 const i=source.search(new RegExp('^(?:async )?function '+name+'\\(','m'));assert(i>=0,name);
 const e=source.indexOf('\n',i);
 return source.slice(i,source[e-1]==='}'?e:source.indexOf('\n}',i)+2);
};
const M={id:'film',code:'CFP0105',kind:'풀패키지',unit:'m',name:'자동롤',stock:0};
const B={id:'bag',code:'CEP0093',kind:'봉투',unit:'장',name:'일반',stock:120};
const o={id:'o',product_id:'p',status:'대기',qty_plan:108,serial:'QA'};
const other={...o,id:'other',qty_plan:5,status:'생산중'};
const b={...o,id:'b',product_id:'b'};
const DB={orders:[o,other,b],materials:[M,B],material_moves:[]},SETTINGS={},lots={film:[],bag:[]};
let prompts=[],starts=[],answer=null,blocked=false,rd={},group=[o,b];
const noop=()=>{},c=vm.createContext({
 DB,SETTINGS,matLots:()=>lots,matById:id=>DB.materials.find(m=>m.id===id),ordById:id=>DB.orders.find(o=>o.id===id),
 prodById:id=>({id,ica:id==='p',code:id==='p'?'CFE0004F':'bag',name:id,bean:'QA'}),matActive:()=>true,isFullBag:m=>m.kind==='풀패키지',
 BOM_BASE:'기본',bomOf:id=>[{material_id:id==='p'?M.id:B.id}],bagMatOf:p=>p.id==='p'?M:B,
 CURRENT_USER:'QA',nowISO:()=>'2026-12-29T00:00:00Z',fmt:String,stockPack:x=>x,ordPlan:x=>x.qty_plan,
 toast:noop,ordReady:()=>rd,INFLIGHT:new Set(),requireUser:async()=>true,labelBlocked:async()=>blocked,
 ask:async(msg,opt)=>{prompts.push({msg,...opt});return answer},
 beanReceived:()=>true,machineBusy:()=>false,handoverAsk:async()=>[],sb:null,currentWorkerId:()=>'',uid:()=>'id',
 mesStartWork:async arg=>{starts.push(arg.order_id);return {ok:true}},openWorkers:()=>['QA'],renderWork:noop,renderDash:noop,
 wkgMembers:()=>group,wkgOk:()=>true,specOf:x=>x.id==='o'?1000:500,specLabel:String
});
vm.runInContext([part('function lotLedger(M){','let lotKindFilter ='),part('const OLOT_PFX =','/* 부자재 폐기 — 손실로 따로 남긴다'),
   ...['curLotOf','miFmt','miIsMeter','meterStartInfo','startWork','wkgStart'].map(fn)].join('\n'),c);
const link=(id,mid,lot,qty)=>SETTINGS['olot.'+id]={mid,rows:[{lot,qty}]};
const snapshot=()=>JSON.stringify({DB,SETTINGS,lots});
const run=async(expected,id='o')=>{
  prompts=[];starts=[];answer=expected?'':null;
  const before=snapshot();await c.startWork(id);
  assert.equal(snapshot(),before);
  if(expected) {assert.deepEqual(starts,[]);assert.equal(prompts.length,1);assert.match(prompts[0].msg,expected);return prompts[0].msg;}
  assert.deepEqual(starts,[id]);assert.equal(prompts.length,0);
};
(async()=>{
 let text=await run(/LOT 미등록/); assert.match(text,/108개 × 0.4 m = 43\.2 m/);assert.match(text,/장부 재고 0 m · 부족 43\.2 m/);
 assert.match(text,/재고 실사/);assert.doesNotMatch(text,/입고 등록|기존 재고 LOT 연결/);
 M.stock=480;text=await run(/기존 재고 LOT 연결/);assert.match(text,/미연결 480 m/);
 lots.film=[{lot:'A',qty:0.4}];text=await run(/가용 1개분/);assert.match(text,/미연결 479\.6 m/);
 M.stock=43.2;lots.film=[{lot:'A',qty:43.2}];await run(null);
 M.stock=43.199;await run(/부족 0\.001 m/);
 M.stock=43.2;lots.film[0].hold=true;await run(/보류/);
 o.lot='A';await run(/지정 LOT 보류/);
 lots.film[0].hold=false; o.lot='Z';await run(/등록 내역에 없는 LOT/);
 o.lot='A·B';lots.film=[{lot:'A',qty:40},{lot:'B',qty:3.2}];await run(/LOT별 양품 수량 미지정/);
 o.lot='A';await run(/지정 LOT의 잔량/);
 o.lot='';await run(null);
 link('o','bag','X',108);await run(/다른 자재의 LOT/);
 lots.film=[{lot:'A',qty:43.2}];link('o','film','A',108);await run(null);
 link('other','film','A',5);text=await run(/다른 지시 예약/);assert.match(text,/가용 103개분/);
 delete SETTINGS['olot.o'];await run(/다른 지시 예약/);
 delete SETTINGS['olot.other'];lots.film=[{lot:'A',qty:43.1},{lot:'B',qty:0.1}];await run(/가용 107개분/);
 M.stock=0;lots.film=[];await run(/카드의 \[LOT 관리\]/, 'b');assert.doesNotMatch(prompts[0].msg,/자동롤/);
 prompts=[];starts=[];answer='go';const before=snapshot();
 await c.wkgStart('test',false);assert.deepEqual(starts,['o','b']);assert.equal(prompts.length,1);assert.match(prompts[0].msg,/43\.2 m/);assert.equal(snapshot(),before);
 prompts=[];starts=[];rd={lotReason:'원두 보류'};await c.startWork('o');assert.deepEqual(starts,[]);assert.equal(prompts.length,2);assert.equal(prompts[1].msg,'원두 보류');
 blocked=true;prompts=[];await c.startWork('o');assert.equal(prompts.length,0);assert.deepEqual(starts,[]);
 assert.equal(snapshot(),before);
 console.log('PASS roll pre-start 0m, 480m, partial, mm boundary, held, invalid, different material, FIFO vs selected, own/other reservations, no repeated group prompt, ordinary bag, existing blocks, no writes');
})().catch(e=>{console.error(e);process.exitCode=1});

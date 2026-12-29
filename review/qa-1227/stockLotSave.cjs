// Offline test: no DB, saved data or browser sessions.
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const source=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b){
  const x=source.indexOf(a), y=source.indexOf(b,x+a.length);
  assert(x>=0 && y>x, a); return source.slice(x,y);
}
const js=part('function lotLedger(M){','let lotKindFilter =')+part('const OLOT_PFX =','/* 부자재 폐기 — 손실로 따로 남긴다');
const plain=x=>JSON.parse(JSON.stringify(x));
const M={id:'film',code:'CFP0105',kind:'풀패키지',unit:'m',name:'에스쇼콜라 1kg 자동롤',stock:480};
const L={id:'old',code:'CFE0004F',kind:'풀패키지',unit:'EA',name:'과거',stock:8};
const B={id:'bag',code:'CEP0093',kind:'봉투',unit:'EA',name:'일반',stock:20};
const lots={old:[{lot:'Y',qty:10}],bag:[{lot:'Z',qty:20}]};
const order={id:'o',product_id:'p',status:'대기'};
const old={id:'legacy',product_id:'p',status:'생산완료',qty_done:2};
const bag={id:'b',product_id:'b',status:'생산중'};
const DB={orders:[order,old,bag],materials:[M,L,B],material_moves:[]};
const SETTINGS={'olot.legacy':{mid:'old',rows:[{lot:'Y',qty:2}]}};
const oldSaved=JSON.stringify(SETTINGS['olot.legacy']);
const c=vm.createContext({DB,SETTINGS,matLots:()=>lots,matById:id=>DB.materials.find(m=>m.id===id),ordById:id=>DB.orders.find(o=>o.id===id),
  prodById:id=>({id,ica:id==='p',code:id==='p'?'CFE0004F':'bag',name:id}),matActive:()=>true,isFullBag:m=>m.kind==='풀패키지',
  BOM_BASE:'기본',bomOf:id=>[{material_id:id==='p'?M.id:B.id}],bagMatOf:p=>p.id==='p'?M:B,curLotOf:m=>lots[m.id]?.[0]?.lot,
  can:()=>false,saveSetting:async(k,v)=>{SETTINGS[k]=v;return {ok:true}},CURRENT_USER:'QA',nowISO:()=>'2026-12-28T00:00:00Z',fmt:String,toast:assert.fail});
const noop=()=>{},store={},calls=[],updates=[],toasts=[];
let server=Object.create(null),reply=async()=>{throw new Error('Failed to fetch');};
c.sb={rpc:async(name,p)=>{calls.push(p.p_key);return reply(p);}};
Object.assign(c,{
  SHELF_KEY:'shelf_cfg',dbMode:'supabase',LOGIN_USER:{name:'QA'},hasMesLoginVerified:()=>true,
  localStorage:{getItem:k=>store[k],setItem:(k,v)=>{store[k]=v;}},errQuiet:assert.fail,toast:x=>toasts.push(x),
  MES_ERR:(code,message)=>({ok:false,code,message}),teamOrderWarning:noop,UNLOADING:false,
  uid:()=>1,can:()=>true,mesEditOrder:async p=>{updates.push(p);return{ok:true}}
});
vm.runInContext([
  part("const isNetErr =","\n"),part("const RETRY_SAFE =","\n"),part("async function rpc(name,", "/* 멱등키 —"),
  part("const SETTINGS = {};","/* ═════"),"globalThis.SETTINGS=SETTINGS;",
  part("function curLotOf(M){","/* 이 품목이 쓰는 봉투"),js
].join('\n'),c);
const key='olot.o',cache=()=>JSON.parse(store["momos.settings"]||'{}'),tick=()=>new Promise(r=>setImmediate(r));
lots.film=[{lot:'A',qty:3.2},{lot:'B',qty:476.8}];
const invoke=()=>c.ordLotPreReg(order,5,4);
const rec=(lot,qty)=>({mid:'film',rows:[{lot,qty}]});
const report=()=>({rpc:calls.length,cached:!!cache()[key],memory:!!c.SETTINGS[key],server:!!server[key],orderWrites:updates.length});
(async()=>{
 const one=await invoke(),first=report();
 const two=await invoke(),second=report();
 console.log('Offline attempts',one.ok,first,two.ok,second);
 assert.equal(one.ok,false);assert.equal(two.ok,false);assert.equal(second.rpc,2);
 assert.deepEqual(first,{rpc:1,cached:false,memory:false,server:false,orderWrites:0});
 assert.equal(second.memory,false);assert.equal(second.cached,false);assert.equal(second.orderWrites,0);
 let released;
 reply=p=>new Promise(resolve=>{released=()=>{server[p.p_key]=plain(p.p_value);resolve({data:{ok:true}})};});
 const pending=invoke();await tick();
 assert.deepEqual(report(),{rpc:3,cached:false,memory:false,server:false,orderWrites:0});
 released();assert.equal((await pending).ok,true);
 assert.deepEqual(report(),{rpc:3,cached:true,memory:true,server:true,orderWrites:1});
 assert.deepEqual(cache()[key],server[key]);assert.deepEqual(plain(c.SETTINGS[key]),server[key]);
 const prior=server[key];
 reply=async()=>({error:{message:'unavailable'}});
 assert.equal((await c.saveOrdLot(order,rec('B',3))).ok,false);
 assert.deepEqual(cache()[key],prior);assert.deepEqual(plain(c.SETTINGS[key]),prior);assert.equal(order.lot,'A');
 reply=async()=>({data:null});
 assert.equal((await c.saveOrdLot(order,rec('B',3))).ok,false);
 assert.deepEqual(cache()[key],prior);
 reply=async p=>{server[key]=plain(p.p_value);return {data:{ok:true}}};
 assert.equal((await c.saveOrdLot(order,rec('B',3))).ok,true);
 assert.deepEqual(cache()[key],rec('B',3));assert.equal(order.lot,'B');
 // An unrelated real-time update or an account change wins over the outstanding request.
 const writer=c.LOGIN_USER, persisted=cache()[key], previousUpdates=updates.length;
 reply=async p=>{c.SETTINGS[key]=rec('A',7);return {data:{ok:true}};};
 assert.equal((await c.saveOrdLot(order,rec('A',1))).ok,false);
 assert.deepEqual(plain(c.SETTINGS[key]),rec('A',7));assert.deepEqual(cache()[key],persisted);
 reply=async()=>{c.LOGIN_USER={name:'new test user'};return {data:{ok:true}};};
 assert.equal((await c.saveOrdLot(order,rec('A',1))).ok,false);
 assert.equal(updates.length,previousUpdates);assert.deepEqual(cache()[key],persisted);
 c.LOGIN_USER=writer;
 // A real-time echo of the requested change is a confirmation, even if it's a new JS object.
 reply=async p=>{c.SETTINGS[key]=plain(p.p_value);return {data:{ok:true}};};
 assert.equal((await c.saveOrdLot(order,rec('B',3))).ok,true);
 c.dbMode='local';c.sb=null;c.can=()=>false;
 assert.equal((await c.saveOrdLot(order,rec('A',2))).ok,true);assert.deepEqual(cache()[key],rec('A',2));
 assert.deepEqual(server[key],rec('B',3));assert.equal(M.stock,480);
 console.log('PASS LOT offline retries, pending RPC, confirmed write, rejected edit, empty response, local mode');
})().catch(e=>{console.error(e);process.exitCode=1});

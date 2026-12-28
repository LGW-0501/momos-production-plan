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
vm.runInContext(js,c);
(async()=>{
  assert.equal(c.ordLotCheck(order).code,'lot_required');
  assert.equal(c.ordLotMat(old),L);
  assert.equal(c.ordLotMat(order),M);
  assert.equal(c.lotProductQty(M,480),1200);
  assert.equal(c.lotProductQty(M,1.199),2);
  assert.equal(c.lotProductQty(M,1.2-Number.EPSILON),3);
  assert.equal(c.lotMaterialQty(M,3),1.2);
  assert.equal(c.lotMaterialQty(L,3),3);
  assert.equal(c.lotLedger(L)[0].left,8);
  assert.equal(c.ordLotMap(L.id).used.Y,2);
  lots.film=[{lot:'A',qty:1.2,date:'2026-12-26'},{lot:'B',qty:478.8,date:'2026-12-26'}];
  const reg=await c.ordLotPreReg(order,7,5);
  assert.equal(reg.ok,true);
  const split=[{lot:'A',qty:3},{lot:'B',qty:2}];
  assert.deepEqual(plain(reg.rows.map(({lot,qty})=>({lot,qty}))),split);
  assert.deepEqual(plain(c.ordLotMap(M.id).plan),{A:1.2,B:0.8});
  assert.deepEqual(plain(c.lotFifoSplit(M,5,'o')),split);
  assert.deepEqual(plain(c.lotFifoSplit(M,5,'other')),[{lot:'B',qty:5}]);
  assert.equal(c.ordLotCheck(order,{server:true}).ok,true);
  Object.assign(order,{log_id:'l',status:'생산완료',qty_done:5}); M.stock=478;
  DB.material_moves.push({ref:'l',qty:-2,material_id:M.id,date:'2026-12-28'});
  await c.ordLotOnFinish(order,7,5);
  assert.deepEqual(plain(c.ordLotMap(M.id).used),{A:1.2,B:0.8});
  assert.deepEqual(plain(c.lotLedger(M).map(l=>[l.left,l.used,l.moves.map(m=>m.take)])),[[0,1.2,[1.2]],[478,0.8,[0.8]]]);
  order.serial='S1';DB.material_moves[0].ref='S1';DB.material_moves[0].kind='생산사용';
  assert.deepEqual(plain(c.lotLedger(M).map(l=>l.moves.map(m=>m.take))), [[1.2],[0.8]]);
  order.qty_done=3;M.stock=478.8;DB.material_moves[0].qty=-1.2;
  await c.ordLotOnFinish(order,5,3);
  assert.deepEqual(plain(c.ordLotMap(M.id).used),{A:1.2});
  SETTINGS['olot.o'].rows=split;
  order.qty_done=2;M.stock=479.2;DB.material_moves[0].qty=-0.8;
  await c.ordLotOnFinish(order,4,2);
  assert.deepEqual(plain(c.ordLotMap(M.id).used),{A:0.8});
  assert.equal(c.lotLedger(M)[0].left,0.4);
  delete order.log_id;order.status='폐기';M.stock=480;DB.material_moves.length=0;
  assert.deepEqual(plain(c.ordLotMap(M.id).used),{});
  assert.equal(c.lotLedger(M)[0].left,1.2);
  const other=await c.ordLotPreReg(bag,7,5);
  assert.equal(other.rows[0].qty,7);
  assert.equal(JSON.stringify(SETTINGS['olot.legacy']),oldSaved);
  for(const s of ['ordLotPreReg(o, r.qty + Number(o.qty_ng||0), r.qty)','ordLotPreReg(o, good + (ng||0), good)',
                  'ordLotOnFinish(ordById(o.id) || o, r.qty + ng, r.qty)','ordLotOnFinish(ordById(o.id) || o, good + (ng||0), good)'])assert(source.includes(s),s);
  console.log('PASS CFP0105 LOT conversions, FIFO, reservations, 0.4 m per good unit, legacy data, pouch NG and finish paths');
})().catch(e=>{console.error(e.message,e.stack.split('\n').filter(l=>l.includes(' at ')).slice(0,4));process.exitCode=1;});

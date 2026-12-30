// Synthetic orders only. Run with node review/qa-1227/unsealedDay.cjs index.html
'use strict';
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const html=fs.readFileSync(process.argv[2]||"index.html","utf8");
function part(a,b){
  const i=html.indexOf(a),j=html.indexOf(b,i+a.length);
  assert(i>=0&&j>i,a);
  return html.slice(i,j);
}
const source=[
  part('const SETTINGS = {};','/* ═════'),
  'globalThis.dbSettings=SETTINGS;',
  part('const UNS_PFX = ', 'const OLOT_PFX = '),
  part('function grindBadge(){','function renderGrindCharts(){'),
  part('function menuBadges(){','\n'),
  part('let grindCalendarDay=today();','setInterval(syncGrindDay,'),
  part('function gsnLine(', '/* [일련번호 자동 지정]')
].join('\n');
const nop=()=>{},yes=()=>true,D='2026-12-30',A='2026-12-28',B='2026-12-29',E='2026-12-31';
let now=D,badge,tab,draws=0,confirm=true,cache={},calls=[],dialogs=[],toasts=[],serials=[],audits=[];
const data={},fmt=String;
const button={querySelector:()=>badge,appendChild:b=>badge=b};
const DB={orders:[],materials:[{stock:480}],grind_tallies:[],products:[]};
const c=vm.createContext({
 DB,console,document:{querySelector:()=>button,createElement:()=>({remove:()=>{badge=null;}}),hidden:false},
 dbMode:'supabase',LOGIN_USER:{id:1},CURRENT_USER:'QA',SHELF_KEY:'shelf',hasMesLoginVerified:yes,tb:fmt,
 sb:{from:()=>({select:()=>({order:()=>({limit:async()=>({data:[],count:0,error:null})})})})},
 localStorage:{getItem:()=>JSON.stringify(cache),setItem:(_,x)=>cache=JSON.parse(x)},
 rpc:async(n,a)=>{assert.equal(n,'set_setting');calls.push(a);return {ok:true};},
 grindDate:'',tallyDate:'',today:()=>now,grindDay:()=>c.grindDate||c.tallyDate||now,curScreen:()=>'grind',
 $:k=>data[k],prodById:id=>({name:id}),ordById:id=>DB.orders.find(o=>o.id===id),fmt,xh:fmt,dtFull:fmt,
 ask:async msg=>{dialogs.push(msg);return confirm;},requireUser:yes,can:yes,isManager:yes,deny:assert.fail,
 workBadge:nop,qcBadge:nop,pqcBadge:nop,mtBadge:nop,paneApply:()=>tab=badge?.textContent,grindItems:()=>[],bladeState:()=>({}),
 gsnOf:t=>JSON.parse(t.note||'[]'),gsnText:JSON.stringify,gsnSave:async(t,note)=>{t.note=note;serials.push(t.date);return true},gsnSum:()=>[{sn:'2801',qty:1}],
 renderGrind:()=>draws++,renderAll:nop,errQuiet:assert.fail,toast:m=>toasts.push(m),
 logAudit:(...a)=>audits.push(a),nowISO:()=>D+'T00:00:00Z'
});
vm.runInContext(source,c);
const S=c.dbSettings;
function add(id,d,qty,serial,status='생산완료'){
 DB.orders.push({id,work_date:d,qty_done:qty,serial,product_id:id,status});
 S['uns.'+id]={qty,at:d+'T00:00:00Z',date:d,sn:serial,pid:id};
 data['unsq-'+id]={value:String(qty)};
}
function check(d,w,r,q){
 c.grindDate=d;
 const h=c.unsPanelHTML();
 assert.deepEqual([...h.matchAll(/data-uns="(.*?)"/g)].map(a=>a[1]),w);
 assert.deepEqual([...h.matchAll(/data-uns-done="(.*?)"/g)].map(a=>a[1]),r);
 assert.deepEqual([...h.matchAll(/data-uns-req="(.*?)"/g)].map(a=>a[1]),q);
 assert(h.includes(d||now));assert(h.includes("상단 일자"));
}
(async()=>{
 S['uns.old']={qty:1};cache={'uns.removed':{qty:4},myUi:'keep'};
 await c.loadSettings();
 assert(!S['uns.old']&&!S['uns.removed']);assert.equal(S.myUi,'keep');
 S.mat_lots={roll:[{lot:'TEST',qty:480}]};
 const protectedState=()=>JSON.stringify([DB.materials,S.mat_lots,DB.orders]);
 add('a',A,26,'2715');add('b',A,12,'2801','출고완료');add('c',B,36,'2813');add('d',B,11,'2803','검수완료');add('e',B,3,'2801');
 const first=protectedState();
 check(D,[],[],[]);c.menuBadges();assert.equal(tab,undefined);
 check(A,['a','b'],[],[]);assert(c.unsPanelHTML().includes('2건 · 38개'));
 check(B,['c','d','e'],[],[]);assert(c.unsPanelHTML().includes('3건 · 50개'));
 assert.equal(protectedState(),first);assert.equal(calls.length,0);
 add('old','2026-11-12',3,'1212');check('2026-11-12',['old'],[],[]);
 add('today',D,4,'2801');add('future',E,5,'2801');add('asked',B,0,'2801','대기');S['uns.asked'].req_qty=3;
 add('cancelled',D,7,'2801','취소');
 check(B,['c','d','e'],[],['asked']);c.menuBadges();assert.equal(tab,1);
 check(D,['today'],[],[]);check(E,['future'],[],[]);
 const locked=protectedState();
 DB.grind_tallies=[A,B,D].map(date=>({product_id:'e',date,qty:10}));
 await c.unsRecv('e');assert.equal(calls.length,0);
 c.grindDate=B;
 for(const v of ['', ' ', '-1','1.2','1e2','1x','9007199254740992']){
   data['unsq-e'].value=v;await c.unsRecv('e');assert.equal(calls.length,0);
 }
 confirm=false;
 for(const v of ['0','2','4']){data['unsq-e'].value=v;await c.unsRecv('e');}
 assert.equal(dialogs.length,3);assert.equal(calls.length,0);confirm=true;
 data['unsq-e'].value='3';
 c.requireUser=()=>{c.grindDate=D;return true;};await c.unsRecv('e');assert.equal(calls.length,0);
 c.grindDate=B;c.requireUser=()=>{S['uns.e'].qty=2;return true;};
 await c.unsRecv('e');assert.equal(calls.length,0);S['uns.e'].qty=3;c.requireUser=yes;
 const ok=c.rpc;
 for (const reply of [null,{ok:false,message:'offline'}]){
   c.rpc=async()=>reply;await c.unsRecv('e');assert(!S['uns.e'].recv_at);assert(!cache['uns.e']);assert.equal(audits.length,0);assert.equal(serials.length,0);
 }
 c.rpc=ok;
 await Promise.all([c.unsRecv('e'),c.unsRecv('e')]);
 assert.equal(calls.length,1);assert.equal(calls[0].p_key,'uns.e');assert.deepEqual(serials,[B]);
 assert.equal(S['uns.e'].recv_qty,3);assert.deepEqual(S['uns.b'].recv_at,undefined);
 check(B,['c','d'],['e'],['asked']);assert.match(c.gsnLine({pid:'e',qty:1}),/미실링/);
 check(D,['today'],[],[]);assert.doesNotMatch(c.gsnLine({pid:'e',qty:1}),/미실링/);
 await c.unsRecvUndo('e');assert.equal(calls.length,1);
 c.grindDate=B;const ask=c.ask;
 c.ask=async()=>{c.grindDate=D;return true;};await c.unsRecvUndo('e');assert.equal(calls.length,1);
 c.ask=ask;c.grindDate=B;c.rpc=async()=>({ok:false});await c.unsRecvUndo('e');assert(S['uns.e'].recv_at);
 c.rpc=ok;await c.unsRecvUndo('e');check(B,['c','d','e'],[],['asked']);assert.deepEqual(serials,[B]);
 c.rpc=async(n,a)=>{c.grindDate=D;return ok(n,a);};
 await c.unsRecv('e');assert.equal(S['uns.e'].recv_qty,3);assert.deepEqual(serials,[B]);
 c.rpc=ok;c.grindDate=B;
 data['unsq-c'].value='0';await c.unsRecv('c');assert.equal(S['uns.c'].recv_qty,0);
 data['unsq-d'].value='12';await c.unsRecv('d');assert.equal(S['uns.d'].recv_qty,12);
 c.grindDate='';data['unsq-today'].value='4';await c.unsRecv('today');c.menuBadges();assert.equal(tab,undefined);
 let seen=draws;now=E;c.syncGrindDay();assert.equal(tab,1);assert.equal(draws,seen+1);check('', ['future'],[],[]);
 c.grindDate=A;seen=draws;now='2027-01-01';c.syncGrindDay();assert.equal(tab,undefined);assert.equal(draws,seen);
 assert.equal(protectedState(),locked);
 console.log('PASS five old rows / 88 units, selected day waits/receipts/requests, today badge, ID isolation, rollover, stale prompts, invalid/mismatched amounts, save failures, undo, duplicate click, stock/LOT unchanged');
})().catch(e=>{console.error(e);process.exitCode=1;});

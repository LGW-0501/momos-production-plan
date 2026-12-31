'use strict';
// Use the app's actual functions with an isolated order book. No network or persistent storage.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function range(a,b){const start=html.indexOf(a),end=html.indexOf(b,start+a.length);assert(start>=0&&end>start,a);return html.slice(start,end);}
const fn=name=>range('async function '+name+'(','\n}')+'\n}';
const script=new vm.Script([
 range('const QFIX_RE =','function qtyFixOf('),
 range('const shipQtyOf =','async function setOrdShip('),
 range('function qcQtyHint(','\n}')+'\n}',
 range('const SHIP_REJ =','async function mesShipOrder('),
 ...['mesRejectShip','qcDone','qcDone0','qcFlagQty','qcRejDiff','qcForceFix','ackQty','qcReject','mesRejectQcPartial',
 'resubmitQc','resubmitQcFloor','resubmitPack','mesResubmitQc','rejFixQty','rejNg'].map(fn)
].join('\n'));
const noop=()=>{}, ok=async()=>({ok:true});
let cases=0;
function fixture(mode='child',limit=5){
 const o={id:'a',status:'생산완료',qty_done:limit,qty_plan:40,product_id:'p',log_id:'l',channel:'네이버',ship_split:null};
 if(mode==='child'||mode==='only')o.split_from='b';
 const DB={orders:[o],logs:[{id:'l',qty_ea:40}],qc_rejections:[],stock_moves:[]},product={id:'p',cfe:40};
 if(mode==='child'||mode==='parent')DB.orders.push({id:'b',log_id:'l',qty_done:40-limit,status:'검수완료',...(mode==='parent'?{split_from:'a'}:{})});
 const calls=[],notes=[],dialogs=[],el={};
 const node=(id,v='')=>el[id]={v,get value(){return String(this.v)},set value(n){this.v=n},style:{},dataset:{},textContent:''};
 for(const k of ['qct-a','qcd-a','qcp-a','qcg-a','qcgr-a','qcs-a-네이버','qclimit-a'])node(k);
 const raw=node('qcq-a',limit);
 let flag=null,seq=0;
 const cx={DB,shipConfirmBusy:new Set(),ROLE:'ship',lotOf:()=>'',tb:x=>x,fmt:String,xh:String,uid:()=>String(++seq),save:noop,nowISO:()=>'',logAudit:noop,pushEvent:noop,idemHit:noop,idemPut:noop,
   localTx:cb=>cb({add:(k,x)=>{DB[k].push(x);return x},upd:(o,v)=>Object.assign(o,v)}),
   ordById:id=>DB.orders.find(o=>o.id===id),prodById:()=>product,isCostcoProd:()=>false,qtyFlag:()=>flag,
   unsQty:()=>0,qcSep:()=>0,qcSepEv:()=>0,qcSentOf:x=>x.qty_done-cx.unsQty(x)+cx.qcSep(x),
   CURRENT_USER:'qa',LOGIN_USER:{},CHANNELS:['일반','컬리','네이버'],chName:String,$:id=>el[id],setTimeout:noop,
   qcOK:()=>true,can:()=>true,isManager:()=>true,isFloor:()=>false,QC_WHO:null,qcUser:()=>'qa',ordIca:()=>false,
   requireUser:async opt=>{if(opt?.ask)dialogs.push(opt.ask);return true},pickWho:async()=>{dialogs.push('pickWho');return 'qa'},
   ask:async (q,opt)=>{dialogs.push(opt?.title);return true},askNum:async()=>Number(raw.value),askText:async()=>{dialogs.push('memo');return ''},
   rpc:async (k,d,local)=>{calls.push([k,d]);return k==='reject_qc_partial'?local():{ok:true}},MES_ERR:(code,message)=>({ok:false,code,message}),
   sb:null,toast:x=>notes.push(x),renderQc:noop,renderShip:noop,renderAll:noop,mesTell:noop,quickRender:noop,pullOrder:noop,pullWhere:noop,
   mesRegisterNg:async x=>{calls.push(['ng',x]);return {ok:true}},mesCompleteQc:async x=>{calls.push(['pass',x]);return {ok:true}},
   mesCloseRejected:async x=>{calls.push(['close',x]);return {ok:true}},savePackBag:async(...x)=>{calls.push(['bag',x]);return {ok:true}},bagOfOrder:noop,
   FIX_ACTIONS:['재포장','폐기','원두로 되돌려 다른 배치와 합침'],qcState:()=>({reason:'실링'}),freeBatches:()=>[],mesChooseRow:async()=>({direct:'a'}),
   QC_ITEMS:[['q','실링']],canDelRejected:()=>false,errQuiet:e=>{throw e}};
 script.runInNewContext(cx);
 const input=n=>{raw.value=n;cx.qcQtyHint('a',String(n));return el['qclimit-a']};
 const wait=n=>{flag={received:n,produced:limit,diff:n-limit}};
 const unchanged=()=>{assert.equal(calls.length,0,JSON.stringify(calls));assert.equal(DB.logs[0].qty_ea,40);assert.equal(o.qty_done,limit);assert.equal(product.cfe,40)};
 const reject=async(q,change=noop)=>{
  cx.askNum=async(...a)=>{assert.equal(a[3].max,undefined);return q};
  cx.ask=async (msg,opt)=>{if(opt.title==='검수 반려 — 사유')return '실링';change();return true};
  await cx.qcReject('a');
 };
 return {o,DB,product,cx,calls,notes,dialogs,el,input,wait,unchanged,reject};
}
(async()=>{
 for(const mode of ['child','only','parent']){
  const cap=mode==='parent'?35:5;
  for(const n of [0,cap-1,cap+1,40]){
   for(const fn of ['qcDone','qcDone0','qcFlagQty','qcForceFix','ackQty','qcRejDiff']){
    const t=fixture(mode,cap);
    const notice=t.input(n);
    assert.match(notice.textContent,n===0?/전량.*보류/:n<cap?/반려 수량 1개.*미처리 1개/:/초과/);
    if(fn==='ackQty'||fn==='qcForceFix')t.wait(n);
    await t.cx[fn]('a',n);
    t.unchanged();assert.deepEqual(t.dialogs,[],fn);assert(t.notes.length>0);cases++;
   }
  }
  const t=fixture(mode,cap);t.input(cap+1);assert(t.input(cap).hidden);
  await t.cx.qcDone('a');assert.equal(t.calls[0][0],'pass');assert.equal(t.calls[0][1].received,cap);cases++;
 }
 const t=fixture('child',1);t.DB.orders[1].qty_done=25;
 for(let i=0;i<14;i++)t.DB.orders.push({id:'r'+i,log_id:'l',split_from:'b',qty_done:1});
 t.input(28);await t.cx.qcDone('a');t.unchanged();assert.match(t.notes[0],/1개.*27개 초과/);cases++;
 for(const [sep,uns,raw,pass] of [[2,1,6,true],[2,1,7,false],[0,2,4,false],[0,2,2,false],[2,0,6,false],[4,0,3,false]]){
  const t=fixture();t.cx.qcSep=()=>sep;t.cx.unsQty=()=>uns;t.input(raw);
  await t.cx.qcDone('a');
  if(pass)assert.equal(t.calls[0][1].received,5);else t.unchanged();cases++;
 }
 for(const v of [6,'',-1,'4.1']){
  const t=fixture();t.cx.isCostcoProd=()=>true;t.input(v);await t.cx.qcDone0('a');t.unchanged();cases++;
 }
 for(const action of ['flag','fix']){
  const t=fixture('ordinary',40);t.input(36);t.cx.ask=async()=>action;
  await t.cx.qcDone('a');assert.equal(t.calls[0][0],action==='flag'?'qc_flag_qty':'complete_qc_fix');cases++;
  const stale=fixture('ordinary',40);stale.input(36);stale.cx.ask=async()=>action;
  stale.cx.askText=async()=>{stale.DB.orders.push({id:'new',log_id:'l',split_from:'a'});return ''};
  await stale.cx.qcDone('a');stale.unchanged();cases++;
 }
 for(const manual of [null,[],[{ch:'네이버',qty:5,note:'기록'}]]){
  const t=fixture();t.o.ship_split=manual;
  t.input(4);await t.cx.qcDone('a');t.unchanged();
  await t.reject(1);assert.deepEqual(t.calls.map(x=>x[0]),['reject_qc_partial']);
  const pending=t.DB.orders.find(o=>o.split_from==='a');
  assert.equal(pending.qty_done,1);assert.equal(pending.status,'생산중');assert.equal(t.DB.qc_rejections[0].resolved,false);
  assert.equal(t.DB.orders.filter(o=>o.status==='검수완료').reduce((s,o)=>s+o.qty_done,0),39);
  assert.equal(t.DB.logs[0].qty_ea,40);assert.equal(t.product.cfe,40);assert.equal(t.DB.stock_moves.length,0);
  if(manual?.length){assert.equal(pending.ship_split[0].qty,1);assert.equal(t.o.ship_split[0].qty,4)}
  cases++;
 }
 for(const adjust of [t=>t.cx.unsQty=()=>1,t=>t.wait(4),t=>t.o.ship_split=[{ch:'네이버',qty:2},{ch:'컬리',qty:3}],
  t=>t.o.ship_split=[{ch:'네이버',qty:2}],t=>t.o.ship_split=[{ch:'컬리',qty:5}],t=>t.o.ship_split=[{ch:'네이버',qty:5,shipped_at:'2026'}]]){
  const t=fixture();adjust(t);await t.reject(1);t.unchanged();cases++;
 }

 for(const n of [6,28,0,3]){
  const t=fixture();t.input(n);await t.reject(1);t.unchanged();cases++;
 }
 for(const key of ['log_id','qty_done','serial','ship_split','error','missing','offline','unchanged']){
  const t=fixture();t.input(4);t.cx.errQuiet=noop;
  t.cx.sb={from:()=>({select:()=>({eq:async()=>{
   if(key==='offline')throw Error('offline');
   const row={...t.o};if(key!=='unchanged')row[key]='changed';
   return {data:key==='missing'?[]:[row],error:key==='error'};
  }})})};
  await t.reject(1);
  if(key==='unchanged')assert.equal(t.calls[0][0],'reject_qc_partial');else t.unchanged();
  cases++;
 }
 for(const q of [0,6,28]){const t=fixture();await t.reject(q);t.unchanged();cases++}
 {const t=fixture();await t.reject(1,()=>{t.o.qty_done=4});assert.equal(t.calls.length,0);cases++}
 for(const mode of ['child','parent']){
  for(const name of ['rejFixQty','rejNg']){
   const t=fixture(mode,1);t.o.status='생산중';t.input(28);await t.cx[name]('a');t.unchanged();assert.deepEqual(t.dialogs,[]);cases++;
  }
  for(const args of [{qty:6},{qty:28},{qty:5,note:'수량 정정 5 → 28'},{qty:5,note:'수량 정정 5 → 4 · 반려 후 부적합 1개'}]){
   const t=fixture(mode);t.o.status='생산중';t.cx.sb={};
   for(const call of [a=>t.cx.mesResubmitQc(a),a=>t.cx.resubmitPack(t.o,a,true,5)]){
    assert.equal((await call({order_id:'a',...args})).code,'split_limit');t.unchanged();cases++;
   }
  }
 }
 for(const [qty,rest,act='재포장'] of [[28,null],[6,null],[4,null],[4,'scrap'],[4,'bean'],[0,'scrap'],[0,'bean'],[5,null],[null,null,'폐기'],[null,null,'원두로 되돌려 다른 배치와 합침']]){
  const t=fixture();t.o.status='생산중';t.cx.sb={};
  t.cx.askNum=async(title,q,d,opt)=>{assert.equal(opt.max,undefined);return qty};
  t.cx.ask=async(msg,opt)=>opt.title==='조치 내용'?act:opt.title==='나머지 처리'?rest:true;
  await t.cx.resubmitQc('a');
  if(qty===null){assert.equal(t.calls[0][0],'close');assert.equal(t.calls[0][1].action,act==='폐기'?'scrap':'bean')}
  else if(qty>5||qty<5&&!rest)t.unchanged();
  else if(qty===0){assert.equal(t.calls[0][0],'resubmit_qc');assert.equal(t.calls[0][1].p_rest_action,rest)}
  else{assert.equal(t.calls[0][0],'bag');assert.equal(t.calls[0][1][3],qty);assert.equal(t.calls[0][1][4].rest_action,rest)}
  cases++;
 }

 for(const q of [0,1,5,6,28]){
  const t=fixture();t.o.status='검수완료';
  t.cx.askNum=async(title,msg,d,opt)=>{assert.equal(opt.max,undefined);return q};
  t.cx.ask=async(msg,opt)=>opt.title==='출고 반려 — 사유'?'포장 상태':true;
  await t.cx.shipReject('a');
  if(q<1||q>5)t.unchanged();else{assert.equal(t.calls[0][0],'reject_ship');assert.equal(t.calls[0][1].p_qty,q)}
  cases++;
 }
 for(const note of ['수량 정정 없음','재포장 — 수량 정정 확인 완료']){
  const t=fixture();t.o.status='생산중';
  await t.cx.mesResubmitQc({order_id:'a',qty:5,note});assert.equal(t.calls[0][0],'resubmit_qc');cases++;
 }
 console.log('PASS',cases,'split-limit UI and local transaction checks. 40 produced, 35 + 4 approved, 1 held separately.');
})().catch(e=>{console.error(e);process.exitCode=1});

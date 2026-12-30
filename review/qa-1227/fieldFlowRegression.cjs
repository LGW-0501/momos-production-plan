'use strict';
// Synthetic records only. No app startup, persistent storage or network.
const fs=require('node:fs'),vm=require('node:vm'),a=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function pick(name){
  const tag='function '+name+'(',i=html.indexOf(tag);a.ok(i>0,name);
  return html.slice(html.slice(i-6,i)==='async '?i-6:i,html.indexOf('\n}',i)+2);
}
const names=['addRound','mtSuggest','transferFormStamp','transferForm','transferOrderBean','transferBatchOne',
  'lossFields','lossReasonForm','editLoss','lossPrompt','mesWorkDate','roastDateValid','editShelfCfg'];
const code=names.map(pick).join('\n');
a.doesNotMatch(code,/askText\(|prompt:\s*true/);
for(const fn of ['toggleBeanOff','setBlade','moveOrdersDate','yardBackfill'])a.match(pick(fn),/await mesWorkDate\(/);
const day='2026-12-30', noop=()=>{};
const p={id:'p',bean:'가상 원두',name:'가상 포장',std_g:1000};
const m={id:'m',bean:p.bean,batch:1,roast_date:day,stock_kg:20};
const order={id:'o',product_id:p.id,batch_plan:'B 20kg',status:'대기',qty_plan:20,work_date:day};
const stock={auto:480,lot:'TEST',pouch:400};
const l={id:'l',product_id:p.id,qty_ea:8,qty_ng:1,input_kg:10,serial:'001',created_at:'2026-12-30'};
const previous={id:'a',created_at:'2026-12-29',leftover_kg:2,serial:'001',input_kg:4,qty_ea:2,product_id:p.id};
const DB={orders:[],mms:[m],material_tasks:[{date:day,product_id:'p',material_id:'label',need_qty:10,order_qty:6}],logs:[l],stock};
const calls=[],forms=[],pending=[],confirms=[],notes=[],date={value:day};
const c={DB,LOGIN_USER:{id:'1'},CURRENT_USER:'QA',today:()=>day,fmt:String,settingSig:JSON.stringify,sb:null,
  requireUser:async()=>true,canMoveBean:()=>true,toast:t=>notes.push(t),batchFull:()=> 'B',batchLabel:()=> 'B',
  stIdx:()=>0,prodById:()=>p,ordById:()=>order,ordBatchMms:()=>m,batchParts:()=>[{text:'B 20kg',full:'B',kg:20}],needKg:()=>1,
  renderAll:noop,logAudit:noop,errQuiet:noop,setBusy:()=>noop,uid:()=>1,matById:()=>({name:'label'}),$:()=>date,openLeftovers:()=>[],dtFull:String,
  stdKg:(_,q)=>Number(q),kgOf:Number,LOSS_REASONS:['설비','기타 직접 입력'],LOSS_FLAG_T:{high:'높음',open:'대기'},
  lossFlagOf:()=> 'ok',lossRuleOf:()=>({lo:1,hi:2,pct:1.5,tol:0.5}),lossChainOf:x=>[x],orderBatchKg:()=>10,
  ask:async(msg,opt)=>{a.doesNotMatch(String(opt.prompt),/true/);a.match(msg,/재고에서 바로 차감/);const ans=confirms.shift();return typeof ans==='function'?ans(opt):ans;},
  mesRowsDialog:async opt=>{
    a.equal(opt.maxRows,1);forms.push(opt);a.ok(pending.length,'unexpected '+opt.title);
    const next=pending.shift();const row=typeof next==='function'?next(opt):next;
    if(!row)return null;
    a.equal(row.length,opt.columns.length);a.equal(opt.validate?.([row])||'','');return [row];
  },
  mesTransferBatch:async args=>{calls.push(args);return {ok:true};},
  mesAddRound:async args=>{calls.push(args);return {ok:true,round:2};},
  recordLoss:async(id,args)=>{a.equal(id,'l');calls.push(args);return {ok:true};},
  SETTINGS:{},SHELF_KEY:'s',shelfCfg:()=>({life:7,warn:2}),can:()=>true,savePlanSetting:async(_,v)=>{calls.push(v);},yardShelfSync:noop
};
vm.runInNewContext(code,c);
const unchanged=()=>a.equal(JSON.stringify(stock),'{"auto":480,"lot":"TEST","pouch":400}');
(async()=>{
  pending.push(o=>{a.equal(o.columns[0].type,'date');a.ok(o.validate([['2026-02-30']]));return [day];});
  a.equal(await c.mesWorkDate('t','날짜','',day,'선택'),day);
  pending.push(o=>{a.ok(o.validate([['-2','0']]));a.ok(o.validate([['7','7']]));a.ok(o.validate([['7.5','1']]));return ['7','0'];});
  await c.editShelfCfg();a.equal(calls.pop().warn,0);
  pending.push(o=>{a.equal(o.rows[0][0],'4');a.ok(o.validate([['1.2','']]));return ['9','가상 추가'];});
  await c.addRound('p','label');const round=calls.pop();a.equal(round.qty,9);a.equal(round.reason,'가상 추가');
  pending.push(()=>{DB.material_tasks[0].order_qty=8;return ['4',''];});await c.addRound('p','label');a.equal(calls.length,0);
  pending.push(o=>{a.ok(o.validate([['21','점']]));a.ok(o.validate([['0','점']]));a.ok(o.validate([['1','']]));return ['1.205','가상'];});
  confirms.push(true);await c.transferBatchOne('m');const res=calls.pop();a.equal(res.kg,1.205);a.equal(res.to,'가상');a.equal(res.order_id,undefined);
  DB.orders=[order];
  pending.push(['4','가상']);confirms.push(true);await c.transferBatchOne('m');const linked=calls.pop();a.equal(linked.order_id,'o');a.equal(linked.new_qty,16);
  pending.push(['20','가상']);confirms.push(opt=>{a.equal(opt.danger,true);return false;});await c.transferOrderBean('o');a.equal(calls.length,0);
  pending.push(['4','가상']);confirms.push(()=>{m.stock_kg=17;return true;});await c.transferOrderBean('o');a.equal(calls.length,0);m.stock_kg=20;
  c.canMoveBean=()=>false;await c.transferBatchOne('m');a.equal(calls.length,0);
  pending.push(o=>{
    const delta=o.columns[1].options.at(-1),cells=[{value:'1.5'},{value:delta},{value:''}];
    o.link(cells,1);a.equal(cells[2].value,'1');a.ok(o.validate([['1.5',delta,'2']]));
    a.ok(o.validate([['1.5','선택 필요','']]));a.ok(o.validate([['-1',delta,'']]));
    return cells.map(x=>x.value);
  });
  await c.editLoss('l');const ng=calls.pop();a.equal(ng.loss_kg,1);a.match(ng.note,/부적합/);
  DB.logs.push(previous);c.openLeftovers=()=>[previous];
  pending.push(o=>[o.columns[0].options[1],'1','다음 생산에 합산','']);
  await c.editLoss('l');const carry=calls.pop();a.equal(carry.carried_from,'a');a.equal(carry.carried_kg,2);a.equal(carry.flag,'open');
  c.lossFlagOf=()=> 'high';
  pending.push(['합산하지 않음','0','선택 필요',''],o=>{a.ok(o.validate([['기타 직접 입력','']]));return ['기타 직접 입력','내용'];});
  await c.editLoss('l');a.equal(calls.pop().note,'내용');
  pending.push(['합산하지 않음','0','선택 필요',''],null);
  await c.editLoss('l');a.equal(calls.length,0);
  c.lossFlagOf=()=> 'ok';
  pending.push(o=>{l.qty_ea=9;return ['합산하지 않음','0','선택 필요',''];});await c.editLoss('l');a.equal(calls.length,0);
  pending.push(o=>{const cells=o.rows[0].map(value=>({value}));cells[0].value=o.columns[0].options[1];o.link(cells,0);a.equal(cells[1].value,'12');return cells.map(x=>x.value);});
  const newLoss=await c.lossPrompt(order,p,8);a.equal(newLoss.batchKg,10);a.equal(newLoss.carried_kg,2);
  a.equal(pending.length,0);a.equal(confirms.length,0);unchanged();
  console.log('PASS operational forms: transfer, label, loss, dates, shelf, stale edits, cancellation, inventory and LOT unchanged');
})().catch(e=>{console.error(e);process.exitCode=1;});

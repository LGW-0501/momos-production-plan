// Standalone Ecount form regression tests, synthetic records only. No app startup or database.
'use strict';
const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2] || 'index.html','utf8');
const common=html.includes('function mesPasteBar(') ? html : fs.readFileSync(process.argv[3],'utf8');
function take(start, stop, src=html) {
  const a=src.indexOf(start), b=src.indexOf(stop,a);
  assert.ok(a!==-1 && b>a, start);
  return src.slice(a,b);
}
const inbound=take('function ecBeanOf(','async function ecApply(');
const done=take('function ecDoneParse(','async function ecDoneApply(');
assert.doesNotMatch(inbound+done, /<textarea|ecTxt|edTxt/);
const code=[take('function rcvInputIssue(','function rcvLineIssue('),take('function mesNode(','let mesFieldSeq',common),inbound,done,take('function roastDateValid(','function orderBatchKey(')].join('\n');
const ids=new Map(), applied=[];
let allowed=true, loggedIn=true, denied=0, workerStopped=0, released=0;
let recognized='', clipboard='';
const date='2026-12-30', db={
  beans:[{name:'샘플'},{name:'기타'}], roast_lines:[],
  mms:[{bean:'샘플',roast_date:date,batch:3,stock_kg:0,in_kg:5}],
  products:[{id:'a',name:'상품 1',code:'CFE0001'},{id:'b',name:'상품 2',code:'CFE0002'}], logs:[],
  orders:['a','b'].map((id,i)=>({id,product_id:id,serial:'300'+(i+1),work_date:date,qty_plan:10,status:'대기'}))
};
const dbBefore=JSON.stringify(db);
const $=id=>ids.get(id);
class El {
  constructor(tag) {this.tagName=tag; this.children=[]; this.style={}; this.dataset={}; this.events={}; this.value='';}
  get isConnected(){return this===body || !!this.parent?.isConnected;}
  appendChild(el) {el.parent=this; this.children.push(el); if (el.id) ids.set(el.id,el); return el;}
  remove(){for(const child of [...this.children]) child.remove(); if(this.id) ids.delete(this.id); this.parent.children=this.parent.children.filter(c=>c!==this); this.parent=null;}
  addEventListener(k,fn){this.events[k]=fn;}
  focus(){}
  closest(){return null;}
  set innerHTML(html) {
    this.html=html;
    for(const child of [...this.children]) child.remove();
    for(const [tag,type] of html.matchAll(/<(button|div|span|input|select|tbody)\b[^>]*>/g)){
      const attr=k=>tag.match(new RegExp(k+'="([^"]*)"'))?.[1];
      const el=new El(type);
      el.id=attr('id'); el.className=attr('class'); el.value=attr('value') || '';
      el.dataset.i=attr('data-i'); el.dataset.k=attr('data-k');
      el.disabled=/\bdisabled\b/.test(tag); el.checked=/\bchecked\b/.test(tag);
      this.appendChild(el);
    }
  }
  querySelectorAll(sel) {
    const [key,checked]=sel.split(':');
    const test=el=>key.startsWith('.')?el.className===key.slice(1):el.tagName===key;
    return this.children.flatMap(el=>[...(test(el) && (!checked || el.checked) ? [el] : []),...el.querySelectorAll(sel)]);
  }
  querySelector(sel){return this.querySelectorAll(sel)[0];}
}
const body=new El('body'), id=x=>x;
const env=vm.createContext({
  DB:db, today:()=>date, $, document:{body,createElement:tag=>new El(tag)}, navigator:{clipboard:{readText:async()=>clipboard}},
  requireUser:async()=>loggedIn, can:()=>allowed, deny:()=>{denied++;}, beanCmp:()=>0, natCmp:()=>0, codeOrd:id, fmt:String, numOf:Number,
  isSmallBatch:()=>false, batchUntouched:()=>false, batchExpKg:b=>b==='샘플'?10.5:12,
  matchBean:()=> '샘플', prodById:x=>db.products.find(p=>p.id===x), orderBatchKey:o=>date+'-'+o.serial.slice(2), batchParts:()=>[],orderLotCheck:()=>null,
  ecApply:async rows=>{applied.push(rows); return null;}, ecDoneApply:async rows=>{applied.push(rows); return null;},
  URL:{createObjectURL:()=> 'fake',revokeObjectURL:()=>{released++;}}, loadImg:async()=>({}), prepShot:id, fixNums:id,ocrToTable:id, errQuiet:e=>{throw e;},
  loadOCR:async()=>({createWorker:async()=>({recognize:async()=>({data:await recognized}),terminate:async()=>{workerStopped++;}})})
},{codeGeneration:{strings:false,wasm:false}});
new vm.Script(code).runInContext(env,{timeout:1000});
let mode='ec';
const wrap=()=>$(mode+'InDlg'), get=s=>$(mode+s);
const cells=()=>wrap().querySelectorAll('.'+mode+'Ed'), field=(key,row=0)=>cells().find(el=>el.dataset.k===key && +el.dataset.i===row);
const checkbox=(i=0)=>wrap().querySelectorAll('.'+mode+'Chk')[i];
function change(el,v){
  if (typeof v==='boolean') el.checked=v; else el.value=String(v);
  wrap().events.input({target:el}); wrap().events.change({target:el}); el.onchange({target:el});
}
function paste(text){wrap().onpaste({clipboardData:{items:[],getData:()=>text},target:wrap(),preventDefault(){},stopPropagation(){}});}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function image(){const el=get('Img');el.files=[{}];el.onchange({target:el});}
(async()=>{
  loggedIn=false; await env.openEcIn(date);assert.ok(!wrap()); loggedIn=true;
  allowed=false; await env.openEcDone(date); assert.equal(denied,1); allowed=true;
  await env.openEcIn(date);
  assert.equal(cells().length,5);assert.ok(get('Go').disabled && checkbox().disabled);
  assert.equal(field('kg').value,'');assert.equal(field('no').value,'');
  change(field('bean'),'샘플');assert.equal(field('no').value,'4');assert.equal(field('kg').value,'10.5');
  change(field('kg'),'11.5');change(checkbox(),false);get('Add').onclick();
  assert.equal(field('no',1).value,'5');assert.ok(!checkbox().checked && checkbox(1).checked);
  change(field('rd'),'2026-12-29');assert.equal(field('no').value,'1');assert.equal(field('kg').value,'11.5');
  change(field('no'),7);change(field('rd'),date);assert.equal(field('no').value,'7');
  change(field('inD'),'');assert.ok(checkbox().disabled);
  change(field('inD'),date);assert.ok(!checkbox().checked && !checkbox().disabled);
  await get('Go').onclick();assert.equal(applied.length,1);assert.equal(applied[0].length,1);assert.equal(applied[0][0].no,5);
  change(get('All'),false);change(field('kg',1),12);assert.ok(!checkbox(1).checked && get('Go').disabled);
  change(get('All'),true);change(field('no',1),7); await get('Go').onclick();assert.equal(applied.length,1);
  assert.match(get('Ocr').textContent,/중복/);
  paste('읽을 수 없는 행');assert.equal(field('no').value,'7');
  paste('원두 샘플\t12.5\t12/30-3');assert.ok(get('Go').disabled && checkbox().disabled); // already used
  paste('원두 샘플\t12.5\t12/30-9');assert.equal(field('no').value,'9');
  let resolve;
  clipboard=new Promise(r=>resolve=r);
  const pending=get('Paste').querySelector('button').onclick();
  change(field('no'),10);resolve('원두 샘플\t12.5\t12/30-22');await pending;assert.equal(field('no').value,'10');
  recognized=new Promise(r=>resolve=r);image();await tick();
  wrap().events.input({target:field('no')});resolve('원두 샘플\t12.5\t12/30-17');await tick();assert.equal(field('no').value,'10');
  recognized='원두 샘플\t13.5\t12/30-18';image();await tick();assert.equal(field('no').value,'18');
  assert.equal(workerStopped,2);assert.equal(released,2);
  get('Close').onclick();await env.openEcIn(date,'샘플');assert.equal(field('no').value,'4');get('Close').onclick();
  mode='ed';await env.openEcDone(date);
  assert.equal(cells().length,3);assert.ok(get('Go').disabled);
  change(field('pid'),'a');change(field('sn'),'3001');change(field('qty'),2.8);assert.ok(get('Go').disabled);
  change(field('qty'),5);change(checkbox(),false);get('Add').onclick();
  change(field('pid',1),'b');change(field('qty',1),7);assert.ok(!checkbox().checked && checkbox(1).checked);
  await get('Go').onclick();assert.equal(applied.length,2);assert.equal(applied[1].length,1);assert.equal(applied[1][0].pid,'b');
  paste('CFE0001\t8\t3001\nCFE0002\t9\t3002');assert.equal(cells().length,6);assert.equal(field('qty',1).value,'9');
  change(field('sn',1),'9090');assert.ok(checkbox(1).disabled);
  recognized=new Promise(r=>resolve=r);image();await tick();get('Close').onclick(); await env.openEcDone(date);
  resolve('CFE0001\t8\t3001');await tick();assert.equal(field('qty').value,'');assert.equal(workerStopped,3);
  assert.equal(JSON.stringify(db),dbBefore);
  console.log('PASS ecFields — manual edits, suggestions, selection, dates, duplicate batches, clipboard, OCR races, permissions, preview-only');
})().catch(e=>{console.error(e);process.exitCode=1;});

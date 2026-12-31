// Real scroll handlers with synthetic screens only. Optional baseline argument compares DOM operations.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
function run(file,after){
 const text=fs.readFileSync(file,'utf8');
 function section(a,b){let i=text.indexOf(a),j=text.indexOf(b,i);assert(i>=0&&j>i);return text.slice(i,j);}
 const screens={},listeners={},blocking=new Set(),jobs=[];
 let watcher,active,reads=0,queries=0,nav=false,time=10000;
 const document={body:{classList:{contains:()=>nav}},documentElement:{classList:{toggle:()=>{}}},
  querySelector:s=>s==='.screen.on'?active:null,getElementById:id=>screens[id],
  addEventListener:(k,f,o)=>{if(k==='touchmove'&&o.passive===false)blocking.add(f);else listeners[k]=f;},
  removeEventListener:(k,f)=>blocking.delete(f)};
 const ctx=vm.createContext({document,CSS:{escape:s=>s},Date:{now:()=>time},$:()=>null,errQuiet:e=>{throw e},
   MutationObserver:class{constructor(fn){watcher=fn} observe(){}},queueMicrotask:f=>jobs.push(f)});
 vm.runInContext(section('function navLock()','$("menu").addEventListener("click"')+section('const SCROLL_KEEP = new Map()', '/* ★ 2026-11-27 카드 화면'),ctx);
 const flush=()=>{while(jobs.length)jobs.shift()()};
 const mutate=target=>{watcher([{target}]);flush()};
 const scroll=target=>listeners.scroll({target});
 function screen(id){
  const a=screens[id]={id,els:[],contains:e=>a.els.includes(e),querySelectorAll:()=>{queries++;return a.els},
    closest:sel=>sel==='.screen.on'&&active===a?a:null};
  return a;
 }
 function box(s,top=0,left=0){
  const e={isConnected:true,nodeType:1,id:'',classList:['panel-b'],className:'panel-b',
    closest:sel=>sel==='.screen.on'?s===active?s:null:s,
    get scrollTop(){reads++;return top},set scrollTop(v){top=v},
    get scrollLeft(){reads++;return left},set scrollLeft(v){left=v}};
  s.els=[e];return e;
 }
 const old=screen('s-old'),cur=screen('s-current');
 active=old;let h=box(old,30,9);scroll(h);
 active=cur;const x=box(cur,22,11);
 queries=0;for(let i=1;i<=120;i++){x.scrollTop=i;scroll(x)}
 const scans=queries;reads=0;
 for(let i=0;i<50;i++)mutate(old);
 for(let i=0;i<50;i++)mutate({closest:()=>null});
 const unrelatedReads=reads;
 const initialBlocking=blocking.size;
 nav=true;ctx.navLock();ctx.navLock(); assert.equal(blocking.size,1);
 let blocked=0;const event=g=>({target:{closest:()=>g},cancelable:true,preventDefault:()=>blocked++});
 for(const t of [null,{scrollHeight:10,clientHeight:10},{scrollHeight:50,clientHeight:10}])for(const f of blocking)f(event(t));
 assert.equal(blocked,2);nav=false;ctx.navLock();
 x.isConnected=false;const y=box(cur);mutate(cur);assert.deepEqual([y.scrollTop,y.scrollLeft],[120,11]);
 y.scrollTop=0;y.scrollLeft=0;scroll(y);mutate(cur);assert.equal(y.scrollTop,0);
 y.scrollTop=98;scroll(y);listeners.wheel();y.scrollTop=54;mutate(cur);assert.equal(y.scrollTop,54);scroll(y);
 time+=300; y.scrollTop=0;mutate(cur);assert.equal(y.scrollTop,54);
 if(after){
  assert.equal(initialBlocking,0);assert.equal(blocking.size,0);assert.equal(scans,1);assert.equal(unrelatedReads,0);
  assert(text.includes('typeof scrollQueue==="function"'));
  h.isConnected=false;h=box(old);mutate(old);assert.equal(h.scrollTop,0);
  active=old;ctx.scrollQueue();flush();assert.deepEqual([h.scrollTop,h.scrollLeft],[30,9]);
 }
 console.log({scans,unrelatedReads,initialBlocking,after});
}
if(process.argv[3])run(process.argv[3],false);
run(process.argv[2]||'index.html',true);

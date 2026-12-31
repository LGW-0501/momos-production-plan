'use strict';
// Deterministic emulation of browser events. No storage or network.
const vm=require('node:vm'),assert=require('node:assert/strict'),fs=require('node:fs');
const src=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b){const i=src.indexOf(a),j=src.indexOf(b,i);assert(i>=0&&j>i);return src.slice(i,j);}
const code=part('const REPORT_ON_OPEN =','function renderAll(')+part('const SCREENS = [','let RT_PENDING = false;')+part('function rtApply(', 'async function pullWhere(');
let now=20000,id=0,cur='work',focus,hold=false,typed=false;
const timers=new Map(),events={},calls=[],draws=[];
const c=vm.createContext({RT_TIMER:null,RT_PENDING:false,LAST_TYPE_AT:0,DB:{orders:[],mms:[],workers:[]},SPEED:{bg:false},
 console:{debug(){},warn:console.warn},performance,Date:{now:()=>now},document:{querySelector:()=>({id:'s-'+cur}),addEventListener:(n,f)=>events[n]=f},
 window:{requestIdleCallback:true},requestIdleCallback(){},clearTimeout:k=>timers.delete(k),
 setTimeout:(f,ms)=>{timers.set(++id,{at:now+ms,f});return id},$:k=>k==='overlay'?{style:{display:hold?'block':'none'}}:null,
 sortMasters:()=>calls.push(now),fillBeanList(){},menuBadges(){},keepFocus:fn=>{focus=fn;if(!typed)fn()},render:s=>draws.push(s),
 notifyChange(){},errQuiet:e=>{throw e}});
vm.runInContext(code,c);
function advance(ms){
 const until=now+ms;
 for(let i=0;i<50;i++){
  const entry=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];
  if(!entry||entry[1].at>until){now=until;return}
  timers.delete(entry[0]);now=entry[1].at;entry[1].f();
 }
 throw Error('refresh loop');
}
for(let i=0;i<30;i++){
 events.wheel();if(i%10===0){c.rtApply('mms','UPDATE',{id:8,value:i},null);c.liveRender()}
 advance(40);
}
assert.equal(c.DB.mms[0].value,20);assert.equal(draws.length,0);
advance(400);assert.deepEqual(draws,['work']);assert.equal(timers.size,0);
const start=now;
for(let i=0;i<47;i++){events.touchmove(); c.liveRender();advance(40);}
assert.equal(calls.length,2);assert(calls.at(-1)-start<=1800);
for(const [t,row] of [['workers',{id:1}],['orders',{id:1}],['mms',{id:8,hold:true}]]){
 events.scroll();const n=draws.length;c.rtApply(t,'UPDATE',row,null);c.liveRender();advance(1);assert.equal(draws.length,n+1);
}
const n=draws.length;advance(400);typed=true;c.liveRender();advance(140);cur='qc';focus();assert.equal(draws.length,n);
c.liveRender();advance(140);c.document.activeElement={tagName:'INPUT',type:'text',closest:()=>true};focus();
assert.equal(draws.length,n);assert(c.RT_PENDING);
typed=false;c.document.activeElement=null;c.liveRender();advance(140);assert.equal(draws.at(-1),'qc');
hold=true;c.liveRender();assert(c.RT_PENDING);assert.equal(timers.size,0);
console.log('PASS immediate data, 3 changes 1 draw, bounded delay, priority delivery, screen switch, focus, paste');

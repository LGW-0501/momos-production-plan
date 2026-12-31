// Offline large master fixture. Run: node commonRender.cjs candidate.html [baseline.html]
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),{performance}=require('node:perf_hooks');
const arr=(n,f)=>Array.from({length:n},(_,i)=>f(i)),noop=()=>{},copy=v=>JSON.parse(JSON.stringify(v));
function make(n=1){
 const beans=arr(28*n,i=>({id:'b'+i,name:(['쇼콜라','봉봉','므쵸','부산','하바나','블렌드','원두'][i%7])+' '+(i*7%53)+'-'+i,mms_code:'MMS'+(i%11),machine:i%2?'S35':'S70'}));
 beans.push({...beans[1],id:'late',mms_code:'MMS9000',machine:'하바나'});
 const products=arr(93*n,i=>({id:'p'+i,name:'품목 '+(i%17),code:'CFE'+(i%71),bean:i%5?beans[i*17%beans.length].name:'외부'+i%9,
   spec_g:[200,100,1000,500][i%4],channel:i%2?'네이버':'일반',grind:i%7?'홀빈':'더치',label_id:i%3?'m'+(i%89):null,ica:i%4===1}));
 const materials=arr(165*n,i=>({id:'m'+i,name:i%6?'자재 '+i:' 품목 '+(i%17)+' ',code:i%4?'CFE'+i%71+' / CFE'+(i+3)%71:'X'+i,
    kind:['봉투','풀패키지','라벨'][i%3],stock:10+i}));
 const mms=arr(1579*n,i=>({id:'r'+i,bean:beans[(i*37+17)%beans.length].name,roast_date:'2020-01-'+(1+i%28),batch:i%61,stock_kg:12.5}));
 return {products,beans,materials,mms,roasters:[{id:'3',name:'S70'},{id:'4',name:'P60'}],orders:[{id:'T',lot:'KEEP'}]};
}
function setup(file,n){
 const text=fs.readFileSync(file,'utf8');
 const range=(a,b)=>{const i=text.indexOf(a),j=text.indexOf(b,i+1);assert(i>=0&&j>i,a);return text.slice(i,j)};
 const line=k=>range('\n'+k,'\n');
 let cur='work',now=10000,seq=0,sorts=0,worker=0,checks=0;
 const DB=make(n),jobs=new Map(),draws=[],queue=[],types=[],counts=[],untouched=()=>JSON.stringify([DB.materials.map(m=>[m.id,m.stock]).sort(),DB.mms.map(m=>[m.id,m.stock_kg]).sort(),DB.orders]),original=untouched();
 const draw=s=>draws.push([s,DB.products[0].name]);
 const c=vm.createContext({DB,Date:{now:()=>now},document:{querySelector:()=>({id:'s-'+cur}),activeElement:null},window:{requestIdleCallback:true},
   requestIdleCallback:f=>queue.push(f),setTimeout:f=>{jobs.set(++seq,f);return seq;},clearTimeout:i=>jobs.delete(i),
   $:()=>null,console:{warn:e=>{throw e},debug:noop},errQuiet:e=>{throw e},performance,
   LAST_TYPE_AT:0,SPEED:{all:true,bg:false},RT_TIMER:null,PLAN_REST:null,MAT_KINDS:['봉투','풀패키지','라벨'],
   PACK_FULL:'풀패키지',PACK_LABEL:'라벨 부착',renderOne:draw,render:draw,keepFocus:f=>f(),fillBeanList:noop,
   syncUserUI:()=>worker++,menuBadges:noop,stationRender:noop,STATION_SCREENS:{},notifyChange:noop,
   condTidy:noop,migrateMaterials:noop,applyRoleLock:noop,costcoAutoSoon:noop});
 vm.runInContext([
  ...['const beanNrm =','const beanInfo =','const mmsCodeOf =','const codeKey =','const GRINDS =','const CHANNELS =','function isCostcoProd(','const isFullPack ='].map(line),
  range('const natCmp =','function renderAll('),range('function renderAll(','\n}')+'\n}',range('const SCREENS = [','document.addEventListener("focusout", ()=>{ if (RT_PENDING'),
  range('function renderRestIdle(cur){','function planRenderSoon('),range('function rtApply(','\n}')+'\n}'
 ].join('\n'),c);
 const sort=c.sortMasters;
 c.sortMasters=()=>{sorts++;sort()};
 const tick=()=>{for(const [id,f] of [...jobs])if(jobs.delete(id))f()};
 const drain=()=>{let i=100;while(queue.length){assert(--i>0);queue.shift()();}};
 const oracle=()=>{
   const lists=vm.runInContext(`(()=>{
    const labels = m=>DB.products.find(q=>q.label_id===m.id)||DB.products.find(q=>isFullPack(q)&&(String(m.code||'').split(' / ').includes(q.code)||String(m.name).trim()===String(q.name).trim()));
    const prod=[...DB.products].sort(prodCmp), before=DB.products;DB.products=prod;
    const pk=new Map(DB.materials.map(m=>[m.id,labels(m)]));
    const mats=[...DB.materials].sort((a,b)=>MAT_KINDS.indexOf(a.kind)-MAT_KINDS.indexOf(b.kind)||((x,y)=>x&&y?prodCmp(x,y):(x?-1:0)-(y?-1:0))(pk.get(a.id),pk.get(b.id))||natCmp(codeOrd(a.code),codeOrd(b.code))||natCmp(a.name,b.name));
    DB.products=before;
    return [prod,[...DB.beans].sort((a,b)=>beanCmp(a.name,b.name)),mats,[...DB.mms].sort((a,b)=>beanCmp(a.bean,b.bean)||natCmp(a.roast_date,b.roast_date)||(Number(a.batch)||0)-(Number(b.batch)||0))].map(list=>list.map(x=>x.id));
   })()`,c);
   return copy(lists);
 };
 const sample=()=>{
   const expected=oracle(),all=[DB.products,DB.beans,DB.materials,DB.mms],refs=all.map(a=>new Set(a));
   const begin=performance.now();sort();const cold=performance.now()-begin;
   assert.deepEqual(all.map(list=>list.map(x=>x.id)),expected);
   assert(all.every((a,i)=>a.every(x=>refs[i].has(x))));
   const start=performance.now();for(let k=0;k<3;k++)sort();
   const warm=(performance.now()-start)/3;
   DB.products[0].label_id='m33';DB.products[0].bean='다른원두';DB.products[4].ica=!DB.products[4].ica;
   DB.materials[2].code='CFE30 / CFE7';DB.beans[2].mms_code='MMS800';
   const expected2=oracle();sort();assert.deepEqual(all.map(list=>list.map(x=>x.id)),expected2);
   assert.equal(untouched(),original);
   return {n,rows:all.map(a=>a.length),coldMs:+cold.toFixed(1),warmMs:+warm.toFixed(1)};
 };
 function exercise(fixed){
   c.document.activeElement={tagName:'INPUT',type:'text',closest:()=>true};
   for(let i=0;i<3;i++){c.rtApply('products','UPDATE',{id:'p0',name:'changed'+i});c.liveRender();tick();}
   const typingSorts=sorts;
   assert.equal(draws.length,0);assert.equal(DB.products.find(p=>p.id==='p0').name,'changed2');
   if(fixed)assert.equal(typingSorts,0);
   c.document.activeElement=null;c.liveRender();tick();drain();
   assert.equal(draws[0][0],cur);assert.equal(worker,1);assert.equal(sorts,typingSorts+1);
   draws.length=0;c.renderAll();c.renderRestIdle(cur);c.liveRender();tick();drain();
   const background=draws.map(([s])=>s).filter(s=>s!==cur);
   const duplicates=background.length-new Set(background).size;
   for(const s of ['plan','stock','qc','pqc','grind','mt','count','home','close'])assert(background.includes(s),s);
   if(fixed)assert.equal(duplicates,0);
   assert.equal(worker,3);assert.equal(untouched(),original);
   return {typingSorts,hidden:background.length,duplicates};
 }
 return {sample,exercise};
}
for(const file of [process.argv[3],process.argv[2]||'index.html'].filter(Boolean)){
 console.log(file,setup(file,1).sample(),setup(file,4).sample(),setup(file,1).exercise(file!==process.argv[3]));
}

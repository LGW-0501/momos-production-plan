// Offline regression for the order import form. No network, timer sleeps or writes.
'use strict';
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const path=process.argv[2]||"index.html", baseline=process.argv[3];
const array=(n,f)=>Array.from({length:n},(_,i)=>f(i)),noop=()=>{};
class El{
  constructor(tag="div"){this.tagName=tag.toUpperCase();this.children=[];this.style={};this.dataset={};this.classList={add:k=>this.className=k};this.validity={valid:true};this.value="";this.textContent="";}
  setAttribute(k,v){this[k]=v;}
  appendChild(c){c.parent=this;this.children.push(c);return c;}
  get lastElementChild(){return this.children.at(-1)}
  get childElementCount(){return this.children.length}
  remove(){this.parent.children=this.parent.children.filter(x=>x!==this);}
  after(el){el.remove();this.parent.children.splice(this.parent.children.indexOf(this)+1,0,el);}
  replaceChildren(){this.children=[];}
  focus(){this.focused=true;}
  querySelectorAll(sel){
    const list=[];for(const el of this.children){
      if(sel.split(",").includes(el.tagName.toLowerCase())||el.className==="mesCopy"&&sel===".mesCopy")list.push(el);
      list.push(...el.querySelectorAll(sel));
    }
    return list;
  }
  querySelector(s){return this.querySelectorAll(s)[0];}
}
function test(file,fixed){
 const s=fs.readFileSync(file,'utf8');
 const range=(a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i+1);assert(i>=0&&j>i,a);return s.slice(i,j)};
 const line=k=>range('\n'+k,'\n');
 const els={}, $=k=>k==='miLotDlg'?null:els[k]??=new El();
 $('pMode').options=['plan','tally','stock_cfe','mms_batch'].map(value=>({value}));
 const beans=array(28,i=>({id:'b'+i,name:'가상 원두 '+i,mms_code:'MMS'+(1000+i),end_date:i===25?"2026-12-10":""}));
 const day="2026-12-30",DB={beans,
  products:array(93,i=>({id:'p'+i,code:'CFE'+(1000+i),name:'가상 품목 '+i,bean:i<86?beans[i%28].name:'예전'+i,spec_g:200,ica:i%5===2})),
  mms:array(1579,i=>({id:i,bean:beans[i%28].name,batch:i%58+1,roast_date:day,stock_kg:10})),
  roasters:[],materials:array(165,i=>({id:i,code:'C'+i,name:'가상 봉투 '+i,kind:'봉투',stock:25})),
  tallies:array(1473,i=>({id:i,date:day,qty:10})),orders:[{id:'fake',lot:'test_lot'}]};
 const snap=()=>JSON.stringify([DB.mms.map(x=>[x.id,x.stock_kg]).sort(),DB.materials.map(x=>[x.id,x.stock]).sort(),DB.orders]);
 const original=snap();
 let id=0;const jobs=new Map(),queue=[],micro=[],rendered=[],bg=[],sortTimes=[];
 const c=vm.createContext({$,DB,performance,console:{debug:noop,warn:e=>{throw e}},document:{createElement:t=>new El(t),activeElement:null,querySelector:()=>({id:'s-plan'})},
   setTimeout:f=>{jobs.set(++id,f);return id},clearTimeout:id=>jobs.delete(id),queueMicrotask:f=>micro.push(f),
   window:{requestIdleCallback:true},requestIdleCallback:f=>queue.push(f),
   LAST_TYPE_AT:0,RT_TIMER:null,RT_PENDING:false,SPEED:{bg:true,typed:true,all:true},
   matLots:()=>({}),notifyChange:noop,keepFocus:f=>f(),menuBadges:noop,syncUserUI:noop,fillBeanList:noop,renderOne:t=>bg.push(t),
   render:t=>rendered.push(DB.tallies[0].qty),errQuiet:e=>{throw e},readImage:noop,pDropSet:noop,
   tallyDay:()=>day,today:()=>day,tallyRound:"1차",HELP:{},finOn:()=>false,CHIN:null,rpEndOf:()=>"",pRows:[],pHdr:null,pSkip:[],pGrind:[],U1_FILE:"",P_FILE:{},pWB:null,pSheetName:"",
   MAT_KINDS:['봉투'],toast:t=>{throw Error(t)},PACK_FULL:"풀패키지",PACK_LABEL:"라벨 부착",
   migration:noop,condTidy:noop,migrateMaterials:noop,stationRender:noop,STATION_SCREENS:{},applyRoleLock:noop,costcoAutoSoon:noop,matDedupeView:noop});
 const sources=[
   ...['const beanNrm =','const beanInfo =','const mmsCodeOf =','const codeKey =','const GRINDS =','const CHANNELS =','function isCostcoProd(','const isFullPack ='].map(line),
   range('const natCmp =','function renderAll('),range('function renderAll(','\n}')+'\n}',range('const SCREENS = [','document.addEventListener("focusout", ()=>{ if (RT_PENDING'),
   range('function rtApply(','\n}')+'\n}',range('let PLAN_TM =','function setPlan('),
   range('function planEnded(','function planProducts('),range('function mesNode(','function mesChFields('),
   range('let mesPasteVersion=','function ask(message'),range('const PASTE_GROUP =','let pWB ='),range('function parseTSV(text)','function lines()')
 ];vm.runInContext(sources.join('\n'),c);
 const runMicro=()=>{while(micro.length)micro.shift()()};
 const tick=()=>{runMicro();for(const [i,f] of [...jobs]){if(jobs.delete(i))f()}};
 const idle=()=>{const batch=queue.splice(0);for(const f of batch)f()};
 const sort=c.sortMasters;sort();
 c.sortMasters=()=>{const begin=performance.now();sort();sortTimes.push(+(performance.now()-begin).toFixed(2))};
 const edit=(el,value)=>{el.value=value;el.oninput()};
 const open=()=>{c.openPaste('ship');assert.equal($('pMode').value,'tally');assert.match($('pHelp').textContent,/출고지시서/);};
 const fields=$('pFields');
 c.liveRender(); c.planRenderSoon(); c.renderRestIdle('plan');open();
 const row=fields.querySelectorAll('input');assert.equal(row.length,3);assert(row[0].focused);
 edit(row[0],'cfe1001');edit(row[2],'27');assert.equal(row[1].value,'가상 품목 1');
 assert(!fields.querySelectorAll("option").some(o=>o.value==="CFE1025"));
 tick();idle();
 for(let i=1;i<=3;i++){c.rtApply("tallies","UPDATE",{id:0,qty:10+i});c.liveRender();tick();idle();}
 assert.equal(DB.tallies[0].qty,13);assert.equal(row[2].value,'27');assert(vm.runInContext("RT_PENDING",c));
 const modal={sorts:sortTimes.length,sortMs:sortTimes.slice(),renders:rendered.length,background:bg.length};
 if(fixed){assert.equal(modal.sorts+modal.renders+modal.background,0)}
 fields.flush?.();assert(fields.verify());assert($('pText').value.endsWith('\t27'));
 c.closePaste();tick();idle();if(fixed){assert.deepEqual(rendered,[13]);assert.equal(sortTimes.length,1);assert.equal(vm.runInContext("RT_PENDING",c),false)}
 c.openPaste('tally');
 const add=fields.querySelectorAll('button').find(b=>b.textContent==="+ 행 추가");
 for(let i=0;i<89;i++)add.onclick();
 const all=fields.querySelectorAll('input');assert.equal(all.length,270);
 fields.flush?.();let writes=0;const tsv=c.mesTSV;c.mesTSV=rows=>{writes++;return tsv(rows)};
 c.pRows=[{qty:7}];$('pApply').style.display='block';
 const before=performance.now();
 for(let i=0;i<90;i++){edit(all[i*3],"CFE1001");edit(all[i*3+2],String(i+1))}
 const inputMs=+(performance.now()-before).toFixed(2);
 assert.equal(c.pRows.length,0);assert.equal($('pApply').style.display,'none');
 fields.flush?.();fields.flush?.();assert(fields.verify());
 const txt=$('pText').value;assert.equal(c.parseTSV(txt).length,91);
 assert.equal(c.parseTSV(txt)[90][2],'90');if(fixed)assert.equal(writes,1);
 c.closePaste();assert.equal(snap(),original);
 if(fixed){
   // Closing and quickly reopening must not refresh behind the new dialog.
   open();c.liveRender();c.closePaste();open();tick();idle();
   assert.deepEqual(rendered,[13]);assert.equal(sortTimes.length,1);
   // The app mutates master rows in place. Do not autofill using an obsolete key.
   c.rtApply("products","UPDATE",{id:"p1",code:"CFE9001"});
   const pair=fields.querySelectorAll("input");
   edit(pair[0],"CFE1001");assert.equal(pair[1].value,"");
   edit(pair[0],"CFE9001");assert.equal(pair[1].value,"가상 품목 1");
   c.rtApply("tallies","UPDATE",{id:0,qty:18});c.liveRender();
   // Successful import closes and then redraws in the same turn.
   const after='closePaste(); renderAll({deferPlanToGo:true}); go("plan");';
   assert.equal(s.split(after).length-1,2);
   c.go=screen=>c.renderOne(screen);
   bg.length=0;
   vm.runInContext(after,c);tick();idle();tick();
   assert.equal(bg.filter(x=>x==="plan").length,1);
   c.renderAll();assert.equal(bg.filter(x=>x==="plan").length,2);
   assert.equal(sortTimes.length,3);assert.deepEqual(rendered,[13]);
   assert.equal(vm.runInContext("RT_PENDING",c),false);assert.equal(snap(),original);
 }
 console.log(file,JSON.stringify({modal,inputMs,writes}));return txt;
}
if(baseline){const orig=test(baseline,false);assert.equal(test(path,true),orig)}else test(path,true);

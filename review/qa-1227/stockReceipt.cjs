'use strict';
// node stockReceipt.cjs index.html. The real receipt form runs against local synthetic materials only.
const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const src = fs.readFileSync(process.argv[2] || 'index.html','utf8');
function part(start,end='\n'){
  const i=src.indexOf(start), j=src.indexOf(end,i+start.length);
  assert(i>=0&&j>i,'Missing code section '+start); return src.slice(i,j);
}
const script=new vm.Script([
 part('/* 실사·입고 전용 코드.', 'const matHasLot ='),
 part('const codeKey ='),part('const matNorm =', '/* ★ 2026-10-29 — 같은 이름'),part('const SPEC_SIGN1 =','const specGOf ='),
 part('const numOf ='),part('const matHasLot ='),
 part('const MI_NEW =','const lotSnap ='),
 'this.state=MI_NEW;this.newRow=miNewRow;'
].join('\n'));
const day='2026-12-28', id='material-id-a', nop=()=>{};
const attr=(s,n)=>(s.match(new RegExp('(?:^|\\s)'+n+'="([^"]*)"'))||[])[1] ?? '';
function dom(){
  const ids={};let rows=[],html='';
  const box=ids.miNewBox={
    get innerHTML(){return html;},
    set innerHTML(text){
      html=text;
      for(const name of ['miNewAdd','miNewSave','miNewTot']){
        const tag=(text.match(new RegExp('<[^>]*id="'+name+'"[^>]*>'))||[])[0]||'';
        assert(tag,'Missing receipt control '+name);
        ids[name]={disabled:/\bdisabled\b/.test(tag),textContent:'',click(){if(!this.disabled)return this.onclick?.();}};
      }
      ids.miNewTot.textContent=(text.match(/id="miNewTot"[^>]*>([\s\S]*?)<\/b>/)||[])[1]||'';
      rows=Array.from(text.matchAll(/<tr\b[^>]*data-i="(\d+)"[^>]*>([\s\S]*?)<\/tr>/g),([,i,row])=>{
        const inputs=Array.from(row.matchAll(/<input\b[^>]*>/g),([tag])=>{
          const classes=attr(tag,'class').split(/\s+/);
          return {value:attr(tag,'value'),focus:nop,classList:{contains:name=>classes.includes(name)}};
        });
        const del=/miNewDel/.test(row)?{}:null;
        return {dataset:{i},querySelector:q=>q==='.miNewDel'?del:inputs.find(x=>x.classList.contains(q.slice(1)))||null,
          querySelectorAll:q=>q==='input'?inputs:[]};
      });
    },
    querySelectorAll:q=>q==='tbody tr'?rows:[],querySelector:q=>ids[q.slice(1)]||null
  };
  const field=(name,i=0)=>rows[i]?.querySelector('.miNew'+name);
  function input(name,v,i=0){
    const el=field(name,i);assert(el,'Missing .miNew'+name);el.value=String(v);assert.equal(typeof el.oninput,'function');el.oninput();
  }
  return {ids,box,field,input};
}
function fixture({kind='라벨',pack=25,approve=true}={}){
 const view=dom(),calls=[],dialogs=[],notes=[],lots={},saved=[];
 const m={id,name:'시험 자재',code:'CFE9999',kind,pack_qty:pack,stock:100,unit:'장'};
 const c={
   today:()=>day,nowISO:()=>day+'T00:00:00Z',sb:null,DB:{materials:[m]},matById:k=>k===id?m:null,unitOf:x=>x.unit,
   $:k=>view.ids[k]||null,xh:String,fmt:String,canMatIn:()=>true,requireUser:async()=>true,uid:()=>String(calls.length+1),
   CURRENT_USER:'QA',SETTINGS:{},MAT_LOT_KEY:'local_qa',matLots:()=>lots,lotLedger:()=>[],
   ask:async(msg,opt)=>{dialogs.push(msg);return opt.only||approve;},toast:s=>notes.push(s),logAudit:nop,errQuiet:nop,renderMatIn:nop,renderWork:nop,
   settingSig:JSON.stringify,
   saveSetting:async(k,v,opts)=>{
     saved.push([k,v,opts]); Object.assign(lots,v);return {ok:true,ledger:v};
   },
   mesMoveMaterial:async a=>{
     const before=calls.length?calls.at(-1).after:m.stock,after=Math.round((before+a.qty)*1000)/1000;
     calls.push({...a,before,after});return {ok:true,before,after};
   }
 };
 script.runInNewContext(c,{timeout:1000,contextCodeGeneration:{strings:false,wasm:false}});
 c.state.mid=m.id;c.state.rows=[c.newRow()]; c.miNewDraw();
 return {...view,c,m,calls,dialogs,notes,lots,saved,save:()=>c.miNewSave()};
}
function verify(a,qty){
 assert.deepEqual(a.calls.map(r=>[r.material_id,r.kind,r.qty]),qty.map(n=>[id,'입고',n]));
 assert.equal(a.c.state.busy,false);
 assert.equal(a.m.code,'CFE9999');assert.equal(a.m.id,id);
 if(qty.length)assert.ok(a.dialogs[0].includes(String(qty.reduce((v,n)=>v+n,0))),'Confirmation quantity mismatch');
}
let pass=0,fail=0;
async function test(label,run){try{await run();pass++;}catch(e){fail++;if(fail<=5)console.error('FAIL',label,e.message.slice(0,125));}}
(async()=>{
 for(const kind of ['라벨','봉투']){
  for(const [bund,pieces,total] of [[2,3,53],[2,'',50],['',53,53],[0,53,53],[1,0,25]]){
   await test(kind+' '+bund+' packs + '+pieces,async()=>{
    const a=fixture({kind,pack:kind==='봉투'?1:25});
    if(bund!=='')a.input('Bund',bund);
    if(pieces!=='')a.input('Qty',pieces);
    assert.equal(!!a.field('Lot'),kind==='봉투');
    if(kind==='봉투')a.input('Lot','TESTLOT');
    const live=a.ids.miNewTot.textContent;
    assert(live.includes(String(total))&&live.includes(String(100+total)),'Preview: '+live);
    assert.equal(a.ids.miNewSave.disabled,false);
    a.c.miNewDraw();assert.equal(a.field('Qty').value,String(pieces));
    if(bund!=='')assert.equal(a.field('Bund').value,String(bund));
    await a.ids.miNewSave.click();verify(a,[total]);
    if(kind==='봉투'){assert.equal(a.lots[id][0].qty,total);assert.equal(a.lots[id][0].lot,'TESTLOT');}
    else assert.equal(a.saved.length,0);
   });
  }
  await test(kind+' single unit remains single',async()=>{
   const a=fixture({kind:kind==='봉투'?'기타':kind,pack:1});assert(!a.field('Bund'));a.input('Qty',53);await a.save();verify(a,[53]);
  });
  await test(kind+' zero or blank',async()=>{const a=fixture({kind});a.input('Qty',0);await a.save();verify(a,[]);});
  await test(kind+' cancel',async()=>{const a=fixture({kind,approve:false});a.input('Bund',2);a.input('Qty',3);await a.save();verify(a,[]);assert.equal(a.saved.length,0);});
  await test(kind+' multiple',async()=>{
    const a=fixture({kind});a.input('Bund',2);a.input('Qty',3);a.ids.miNewAdd.click();a.input('Qty',53,1);
    assert(a.ids.miNewTot.textContent.includes('106'));await a.save();verify(a,[53,53]);
  });
  for(const v of [-1,1.5,'abc',Number.MAX_SAFE_INTEGER])await test(kind+' invalid pack '+v,async()=>{
    const a=fixture({kind});a.input('Qty',3);a.input('Bund',v);await a.save();verify(a,[]);assert.equal(a.saved.length,0);
  });
 }
 console.log('material receipt',{pass,fail});if(fail)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1;});

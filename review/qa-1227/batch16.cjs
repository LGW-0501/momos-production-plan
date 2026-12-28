'use strict';
// Only the workbook decoder and network are mocked. Use the real upload, confirmation and local replacement code.
const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
const cut=(a,b)=>{const i=html.indexOf(a),j=html.indexOf(b,i+1);assert(i>=0&&j>i,a);return html.slice(i,j);};
const script=new vm.Script(cut('var SHEET = []','async function loadSheet(')+'\n'+cut('function sheetFileKey(','/* ══ ★ 2026-12-08 생산계획에서 올린 출고지시서'));
function file(suffix,n=10,day='12-28',tag='가상') {
  const rows=[['쇼핑몰','SKU코드','주문수량','SKU상품명'],['아임웹','CFE9999',n,'원두 QA 200g']];
  return {name:tag+'_2026('+day+')'+suffix+'.xlsx',arrayBuffer:async()=>rows};
}
async function exercise(files,{remote,initial=[],locked=false,approve=true}={}){
  const dialogs=[], calls=[],notes=[];
  const ctx={DB:{products:[]},sb:remote?{}:null, AGG:{},ROLE:'lead',CURRENT_USER:'QA',
    isManager:()=>false,uid:()=>1,nowISO:()=>'',toast:s=>notes.push(s),fmt:String,
    ask:async(s,o)=>{dialogs.push({s,o});return approve;},
    loadSheet:async()=>{},loadXLSX:async()=>{},renderAgg:()=>{},
    u3SheetLocked:async()=>locked?{rounds:[1]}:null,u3LockedMsg:()=> 'locked',MES_ERR:(code,message)=>({ok:false,code,message}),
    XLSX:{read:g=>({Sheets:{'마스터파일':g}}),utils:{sheet_to_json:s=>s}},
    rpc:async(name,a,local)=>{assert.equal(name,'ship_sheet_upload');calls.push([a.p_date,a.p_round,a.p_rows[0].qty]);return local();}
  };
  script.runInNewContext(ctx);
  ctx.SHEET=structuredClone(initial);ctx.SHEET_M=structuredClone(initial);
  await ctx.sheetUpload(files);
  return {dialogs,calls,notes,qty:ctx.SHEET.reduce((n,x)=>n+x.qty,0)};
}
(async()=>{
 let pass=0,fail=0;
 const check=async(name,f)=>{try{await f();pass++;}catch(e){if(fail++<2)console.error(name,e.message);}};
 const old=[{ship_date:'2026-12-28',round:1,qty:7}];
 for(const remote of [true,false]){
  for (const initial of [[],old]) {
   for (const pair of [['-1차','-1차'],['','-1차'],['_10차',' 10 차'],['-20차','_20차'],['-2차','_02차']]) {
    const [a,b]=pair;
    await check('duplicate '+pair,async()=>{
     const r=await exercise([file(a,10),file(b,20,'12-28','수정')],{remote,initial});
     assert.equal(r.calls.length,0,JSON.stringify([r.calls,r.qty]));
     assert.equal(r.qty,initial.length?7:0);assert.match(r.dialogs[0].s,/중복/);
     assert.match(r.dialogs[0].s,/수정_/);assert.match(r.dialogs[0].s,/가상_/);
     assert.equal(r.dialogs[0].o.only,true);
    });
   }
   await check('later duplicate',async()=>{
    const r=await exercise([file('1차'),file('2차'),file('_3차'),file(' 2차')],{remote,initial});
    assert.equal(r.calls.length,0); assert.equal(r.qty,initial.length?7:0);
   });
   await check('different rounds',async()=>{
    const r=await exercise([file('_10차',20),file('1차')],{remote,initial});
    assert.deepEqual(r.calls.map(x=>x[1]),[1,10]);assert.equal(r.qty,30);
   });
   await check('different days',async()=>{
    const r=await exercise([file('1차'),file('1차',35,'12-29')],{remote,initial});
    assert.equal(r.calls.length,2);assert.equal(r.qty,45);
   });
   await check('single replace',async()=>{
    const r=await exercise([file('-1차')],{remote,initial});
    assert.equal(r.qty,10);assert.equal(r.calls.length,1);
    if(initial.length)assert.match(r.dialogs[0].s,/이미 올라와/);
   });
   for(const extra of [{locked:true},{approve:false}])await check('cancel or locked',async()=>{
    const r=await exercise([file('-1차')],{remote,initial,...extra});
    assert.equal(r.calls.length,0);assert.equal(r.qty,initial.length?7:0);
   });
   await check('invalid date or round',async()=>{
    const r=await exercise([file('-1차',10,'2-30'),file('-21차')],{remote,initial});
    assert.equal(r.calls.length,0);
   });
  }
 }
 console.log('batch16',{pass,fail}); if(fail)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1;});

'use strict';
// node review/qa-1227/baseStockGuard.cjs index.html
// Synthetic rows and a recording fake client. No browser, deployment, or real DB.
const fs=require("node:fs"), assert=require("node:assert/strict"), vm=require("node:vm");
const html=fs.readFileSync(process.argv[2]||"index.html","utf8").replace(/\r\n/g,"\n");
function part(start,end) {
  const i=html.indexOf(start), j=html.indexOf(end,i+start.length);
  assert(i>=0&&j>i, start);return html.slice(i,j);
}
function fn(name) {
  const i=html.search(new RegExp("^(?:async )?function "+name+"\\(","m"));
  assert(i>=0,name);
  const first=html.slice(i,html.indexOf("\n",i));
  if(first.trim().endsWith("}"))return first;
  const j=html.indexOf("\n}",i);assert(j>i);
  return html.slice(i,j+2);
}
const code=new vm.Script([
  part('function baseStockKey(', 'function del(t,id)'),
  fn('saveRowAsync'),fn('friendlyDbErr'),fn('stockMeterLedger'),fn('miReadQty'),fn('miQtyError'),fn('fixLabel'),
  part("async function baseStockEdit(","/* 이 품목을 쓴 기록이 몇 건인지 */"),
  "this.pending=BASE_PEND;"
].join("\n"),{filename:"master-stock-guard.js"});
function fixture(){
  const DB={
    materials:[{id:"m",name:"가상 롤",kind:"풀패키지",unit:"m",code:"CFP0105",stock:10.4,pack_qty:1,safety:1,last_in:"old",last_use:"older",active:true,merged_into:null}],
    products:[{id:"p",name:"가상 완제품",cfe:108,safety:1,code:"TEST",spec_g:1000,std_g:1000}],
    mms:[{id:"b",bean:"가상 배치",roast_date:"2026-12-28",batch:2,stock_kg:12.5,hold:true}],
    machines:[{id:"machine",name:"가상 설비"}],
    lots:[{id:"test",material_id:"m",balance:10.4}]
  };
  const server=structuredClone(DB);
  const log={writes:[],notes:[],rpc:[],audits:[],renders:0,pulls:[],syncs:[],errors:[]};
  const api={beforeWrite:()=>{},answer:'9.6',denied:false};
  function from(t){
    let kind,patch;const filters={};
    const q={
      update(p){kind="update";patch={...p};return q;},
      insert(p){kind="insert";patch={...p};return q;},
      upsert(p){kind="upsert";patch={...p};return q;},
      eq(k,v){filters[k]=v;return q;},is(k,v){return q.eq(k,v);},select(){return q;},single(){return q;},
      then(ok,no){return Promise.resolve().then(()=>{
        log.writes.push({t,kind,patch,filters});api.beforeWrite(t);
        if(api.denied)return {error:{message:"permission denied"}};
        const found=(server[t]||[]).filter(r=>Object.keys(filters).every(k=>r[k]===filters[k]));
        if(kind==="update")found.forEach(r=>Object.assign(r,patch));
        return {data:found.map(r=>({id:r.id}))};
      }).then(ok,no);}
    };return q;
  }
  const ctx=vm.createContext({DB,sb:{from},dbMode:"supabase",CURRENT_USER:"테스트",LOGIN_USER:{id:"test"},sharedLoginReady:()=>true,
    CURRENT_DAY:"2026-12-29",today:()=>ctx.CURRENT_DAY,uid:()=>"uuid",tb:x=>x,
    ask:async()=>true,askText:async()=>api.answer,requireUser:async()=>true,
    noteSaveFail:(...a)=>log.errors.push(a),toast:t=>log.notes.push(t),logAudit:(...a)=>log.audits.push(a),
    $:()=>null,renderAll:()=>log.renders++,quickRender:()=>log.renders++,teamWeightSku:()=>false,
    syncProdPack:p=>log.syncs.push(p.id),batchFull:b=>String(b.batch),ROAST_EDITABLE:[],
    prodById:id=>DB.products.find(r=>r.id===id),matById:id=>DB.materials.find(r=>r.id===id),
    miIsMeter:m=>m.unit==="m",miFmt:(m,v)=>String(v),stockUnit:m=>m.unit,stockTitle:m=>m.name,
    stockPouch:()=>false,stockRoll:()=>false,numOf:v=>Number(v),canMatIn:()=>true,
    mesMoveMaterial:()=>assert.fail('legacy delta write'),
    mesCountStock:async p=>{log.rpc.push(["mms",p]);return{ok:true};},
    mesCountProductStock:async p=>{log.rpc.push(["cfe",p]);return{ok:true};},
    mesTell:async r=>log.notes.push(r),rpc:async (name,p)=>{
      log.rpc.push([name,p]);const m=server.materials[0];
      if(api.denied)return {ok:false,code:"denied",message:"denied"};
      if(m.stock!==p.p_expected)return {ok:false,code:"stale",message:"stale"};
      const before=m.stock;m.stock=p.p_counted;return {ok:true,before,after:m.stock};
    },
    pullMatAfter:async id=>{log.pulls.push(id);DB.materials[0].stock=server.materials[0].stock;},
    matKindFilter:"",MAT_UNIT:{'풀패키지':"m",'라벨':"장"},PACK_DEFAULT:25,MAT_HINT:{},PACK_LABEL:"라벨",
    isLabelMat:r=>r.kind==="라벨"
  });
  code.runInContext(ctx);
  const pend=(t,k,v)=>{const row=DB[t][0];ctx.basePendPut(t,row.id,k,v,row[k]);};
  const edit=(t,k,v,book=DB[t][0][k])=>ctx.baseStockEdit({value:String(v),defaultValue:String(book)},t,DB[t][0],k);
  return {ctx,DB,server,pend,edit,log,api};
}
async function run(){
  assert.match(html,/if\(k===baseStockKey\(t\)\)\{\s*baseStockEdit\(el,t,row,k\);/);
  assert.match(html,/\.upsert\(made,\{ignoreDuplicates:true\}\)/);
  assert.match(html,/X\.ensureProduct\(r,true\)/);
  assert.match(html,/if\(!deferInsert\)save\("products", p, true\)/);
  assert.equal([...html.matchAll(/DB\.(products|materials)\.push\((\w+)\); (?:if\(!deferInsert\))?save\("\1", \2, true\);/g)].length,11);
  {
    const {ctx,DB,server,log}=fixture();
    for(const t of ["materials","products","mms"]){
      const r=DB[t][0];ctx.save(t,r);
      ctx.save(t,{...r,id:"test-new"},true);
    }
    await ctx.saveRowAsync("products",{id:"new",cfe:5});
    await ctx.saveRowAsync("materials",{id:"new",stock:0});
    assert.equal(log.writes.filter(x=>x.kind==="insert").length,5);
    for(const {patch} of log.writes.filter(x=>x.kind==="update"))for(const key of ["stock","stock_kg","cfe","last_in","last_use","merged_into","hold"])assert(!Object.hasOwn(patch,key));
    assert.deepEqual(log.errors,[]);assert.deepEqual(DB,server);
  }
  {
    const {ctx,DB,server,log,pend,api}=fixture();
    pend("products","name","수정");pend("products","safety",7);pend("products","spec_g",800);
    pend("materials","safety",3);pend("materials","name","새 이름");pend("mms","batch",5);
    server.products[0].cfe=99;server.materials[0].stock=8;server.mms[0].stock_kg=7;
    api.beforeWrite=t=>{DB[t][0]={...DB[t][0],[ctx.baseStockKey(t)]:server[t][0][ctx.baseStockKey(t)]};};
    const a=ctx.baseSave();assert.equal(await ctx.baseSave(),false);assert.equal(await a,true);
    assert.equal(log.writes.length,3);assert.equal(log.renders,1);assert.deepEqual(log.syncs,["p"]);
    assert.equal(DB.products[0].cfe,99);assert.equal(DB.materials[0].stock,8);assert.equal(DB.mms[0].stock_kg,7);
    assert.deepEqual(DB,server);assert.equal(Object.keys(ctx.pending).length,0);
  }
  for(const mode of ["denied","stale","cancel","conn_fail","inflight","stock"]){
    const {ctx,DB,server,log,pend,api}=fixture();
    pend("products",mode==="stock"?"cfe":"safety",25);
    if(mode==="denied")api.denied=true;
    if(mode==="stale")server.products[0].safety=12;
    if(mode==="cancel")ctx.ask=async()=>false;
    if(mode==="conn_fail"){ctx.sb=null;ctx.dbMode=mode;}
    if(mode==="inflight")api.beforeWrite=()=>pend("products","safety",50);
    assert.equal(await ctx.baseSave(),false,mode);
    assert.equal(Object.keys(ctx.pending).length,1);
    assert.equal(DB.products[0].safety,mode==="inflight"?25:1);
    if(["cancel","conn_fail","stock"].includes(mode))assert.equal(log.writes.length,0);
  }
  {
    const {ctx,DB,pend,log}=fixture();pend("materials","kind","라벨");pend("products","ica",true);
    assert.equal(await ctx.baseSave(),true);
    assert.equal(DB.materials[0].unit,"장");assert.equal(DB.materials[0].pack_qty,25);
    assert.equal(DB.products[0].pack_type,"라벨");assert.deepEqual(log.syncs,["p"]);
  }
  for(const [t,k,n] of [["mms","stock_kg",4.123],["products","cfe",85]]){
    for(const mode of ["ok","blank","negative","invalid","stale","changed","logout","day","cancel"]){
      const {ctx,DB,log,edit}=fixture(),r=DB[t][0],was=r[k];
      ctx.ask=async()=>{if(mode==="changed")r[k]--;if(mode==="logout")ctx.LOGIN_USER={};if(mode==="day")ctx.CURRENT_DAY="2026-12-30";return mode!=="cancel";};
      await edit(t,k,({blank:"",negative:"-1",invalid:"3.1234"})[mode]??n,mode==="stale"?was+1:was);
      assert.equal(log.writes.length,0);assert.equal(log.rpc.length,mode==="ok"?1:0,mode);
      if(mode==="ok"){assert.equal(log.rpc[0][1].expected,was);assert.equal(log.rpc[0][1].counted,n);}
    }
  }
  for(const mode of ["material","roll","stale","denied","offline","changed","malformed"]){
    const {ctx,DB,server,log,api}=fixture();
    if(mode==="material"){for(const m of [server.materials[0],DB.materials[0]])Object.assign(m,{unit:"장",code:"X",stock:100});api.answer="93";}
    if(mode==="stale")server.materials[0].stock=10;
    if(mode==="denied")api.denied=true;
    if(mode==="changed")ctx.askText=async()=>{DB.materials[0].stock=7;return "6";};
    if(mode==="malformed")api.answer="1e3";
    if(mode==="offline"){ctx.sb=null;ctx.dbMode="conn_fail";}
    await ctx.fixLabel("m");
    assert.equal(log.writes.length,0);assert.deepEqual(server.lots,DB.lots);
    assert.equal(log.audits.length,["material","roll"].includes(mode)?1:0);
    if(["changed","malformed","offline"].includes(mode))assert.equal(log.rpc.length,0);
    else {
      assert.equal(log.rpc[0][0],mode==="material"?"count_material_stock_checked":"count_ica_roll_m");
      assert.equal(log.rpc[0][1].p_expected,mode==="material"?100:10.4);
    }
    if(mode==="stale")assert.equal(DB.materials[0].stock,10);
  }
  console.log("PASS master metadata, create-only paths, 6 edits / 3 writes / 1 render, stale edits, retry, count checks and LOT isolation");
}
run().catch(e=>{console.error(e);process.exitCode=1;});

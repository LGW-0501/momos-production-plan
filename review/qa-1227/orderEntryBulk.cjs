"use strict";
// 수동 작업지시의 실제 대화상자 결과와 서버 계약을 모의한다. 네트워크·운영 데이터 접근 없음.
const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const html=fs.readFileSync(process.argv[2]||"index.html","utf8");
function part(from,to){
  const i=html.indexOf(from),j=html.indexOf(to,i+from.length);assert(i>=0&&j>i,from);
  return html.slice(i,j);
}
const program=new vm.Script([
  part("function teamCheckProducts(","// 관리자 참고용."),
  part("async function rpc(name,", "/* 멱등키 —"),
  part("const machPatch =", "function planMachDiff("),
  part("async function fetchQ(","const idsNotIn ="),
  part("async function addOrder(){","/* 치는 중에는 화면에만 둡니다 */")
].join("\n"));
const day="2026-12-31", clone=x=>JSON.parse(JSON.stringify(x));
const fixture=(n,mode="")=>{
  const logs=[],calls=[],reads=[],single=[],picked=[],draft={value:day};
  const DB={products:[],machines:[{id:"M",name:"ICA"}],orders:[{id:"prior",qty_plan:10}],order_events:[],
    materials:[{stock:10}],mms:[{stock_kg:7,lot:"held"}]};
  for(let i=0;i<n;i++){
    const p={id:"p"+i,name:"원두"+i,bean:"원두"+i,code:"P"+i};
    DB.products.push(p);picked.push({id:p.id,item:p,v:{qty:100+i}});
  }
  if(mode==="invalid"){DB.products[1].code="CFE0004F";DB.products[2].off=true;}
  const before=clone({materials:DB.materials,mms:DB.mms,prior:DB.orders[0],picked});
  let serial=0,active=0,refreshes=0;
  const server={
    rpc:async(name,params)=>{
      calls.push({name,...clone(params)});
      if(mode==="network")return {error:{message:"failed to fetch"}};
      if(mode==="throw")throw new Error("failed to fetch");
      if(mode==="unknown")return {data:{ok:true,rows:[]}};
      if(mode==="role")ctx.cap=false;
      if(mode==="worker")ctx.CURRENT_USER="다른 작업자";
      if(mode==="client")ctx.sb={};
      const rows=params.p_items.map(x=>({ok:true,made:true,order_id:x.product_id+"-o"}));
      if(mode==="mixed"){rows[1]={ok:false,made:false,message:"실패"};rows[2].ok=false;}
      if(mode==="dup")rows[1].order_id=rows[0].order_id;
      if(mode==="malformed")delete rows[1].order_id;
      return {data:{ok:true,rows}};
    },
    from:t=>({select:()=>({in:(col,ids)=>({order:()=>({range:async()=>{
      reads.push({t,col,ids:clone(ids)});
      if(mode==="read-error")return {error:Error("read")};
      if(mode==="read-account")ctx.LOGIN_USER={id:"new"};
      if(mode==="realtime"&&t==="orders"){
        DB.orders.push({id:ids[0],qty_plan:99});
        for(const r of ctx.rtApply.readers)r.set("orders",{ids:new Set([ids[0]])});
      }
      return {data:ids.map(id=>t==="orders"?{id,qty_plan:100}:{id:id+"-e",order_id:id})};
    }})})})})
  };
  const ctx={DB,sb:mode==="local"?null:server,CURRENT_USER:"담당자",LOGIN_USER:{id:"me"},cap:true,
    can:k=>ctx.cap&&k==="order_make",today:()=>day,$:()=>draft,prodById:id=>DB.products.find(p=>p.id===id),
    pickProdItems:()=>DB.products,pickDlg:async()=>{if(mode==="date")draft.value="2027-01-01";return picked;},
    planMachineOf:id=>id==="p0"?"ICA":"",uid:()=>String(++serial),fmt:String,beanIsOff:()=>false,
    toast:t=>logs.push(t),ask:async t=>logs.push(t),setBusy:()=>{active++;return ()=>active--;},errQuiet:()=>{},
    isNetErr:m=>/failed to fetch/.test(m),MES_ERR:(code,message)=>({ok:false,code,message}),UNLOADING:false,
    RETRY_SAFE:[],OPTIONAL_TABLES:[],tb:t=>t,liveRender:()=>refreshes++,
    rtApply:(t,op,row,old,index)=>{assert(!index.has(row.id));DB[t].push(row);},
    mesAddOrder:async a=>{single.push(a);return {ok:true,order_id:"ord"+a.product_id};},
    mesEditOrder:async a=>{single.push(a);return {ok:true};},renderWork(){},renderOrder(){},pullOrder(){}};
  program.runInNewContext(ctx);
  return {calls,reads,logs,single,DB,run:async()=>{
    await Promise.all([ctx.addOrder(),ctx.addOrder()]);
    assert.equal(active,0);assert(!ctx.addOrder.busy);assert.equal(ctx.rtApply.readers?.size||0,0);
    assert.deepEqual(clone({materials:DB.materials,mms:DB.mms,prior:DB.orders[0],picked}),before);
    assert(refreshes<=1);
    return logs.join("\n");
  }};
};
(async()=>{
  const full=fixture(40);assert.match(await full.run(),/40건을 추가/);
  assert.equal(full.reads.length,2);assert.equal(full.calls.length,1);assert.equal(full.single.length,0);
  assert.equal(full.calls[0].name,"add_orders_bulk");assert.equal(full.calls[0].p_date,day);
  assert.deepEqual(full.calls[0].p_items.slice(0,2),[
    {product_id:"p0",patch:{qty_plan:100,machine:"ICA",machine_id:"M"}},
    {product_id:"p1",patch:{qty_plan:101}}]);
  assert.equal(full.DB.orders.length,41);assert.equal(full.DB.order_events.length,40);
  const many=fixture(81);await many.run();assert.deepEqual(many.calls.map(x=>x.p_items.length),[40,40,1]);
  assert.equal(new Set(many.calls.map(x=>x.p_idempotency)).size,3);
  assert.deepEqual(many.calls.flatMap(x=>x.p_items.map(r=>r.product_id)),Array.from({length:81},(_,i)=>"p"+i));
  const mixed=fixture(4,"mixed");assert.match(await mixed.run(),/2건 추가 · 1건 실패 · 1건 확인 필요/);
  assert.deepEqual(mixed.reads[0].ids,["p0-o","p2-o","p3-o"]);
  const bad=fixture(4,"invalid");assert.match(await bad.run(),/2건 추가 · 2건 실패/);
  assert.deepEqual(bad.calls[0].p_items.map(x=>x.product_id),["p0","p3"]);
  for(const mode of ["network","throw","unknown","dup","malformed"]){
    const c=fixture(42,mode);assert.match(await c.run(),/2건 미전송/);assert.equal(c.calls.length,1);assert.equal(c.single.length,0);
  }
  for(const mode of ["date","worker","client","role","read-account"]){
    const c=fixture(42,mode);await c.run();assert.equal(c.calls.length,mode==="date"?0:1);assert.equal(c.DB.orders.length,1);
  }
  const lost=fixture(2,"read-error");assert.match(await lost.run(),/다시 추가하지/);assert.equal(lost.calls.length,1);
  const live=fixture(2,"realtime");assert.match(await live.run(),/2건을 추가/);assert.equal(live.DB.orders[1].qty_plan,99);
  for(const [n,mode] of [[1,""],[2,"local"]]){
    const c=fixture(n,mode);await c.run();assert.equal(c.single.length,n*2);assert.equal(c.calls.length,0);
  }
  console.log("PASS manual orders: 40 rows in one RPC + two queries, 81 in three chunks, mixed outcomes, no replay, session, real-time, local and single");
})().catch(e=>{console.error(e);process.exitCode=1;});

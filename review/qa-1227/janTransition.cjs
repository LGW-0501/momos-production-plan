// node janTransition.cjs index.html · simulated paged server, no network or database writes
"use strict";
const fs=require("node:fs"),vm=require("node:vm"),a=require("node:assert/strict");
const src=fs.readFileSync(process.argv[2]||"index.html","utf8");
const cut=(x,y)=>{const i=src.indexOf(x),j=src.indexOf(y,i);a.ok(i>=0&&j>i,x);return src.slice(i,j);};
const fn=x=>cut("function "+x+"(","\n}")+"\n}";
const day="2026-12-30",draft={};
const ctx=vm.createContext({today:()=>day,tb:t=>t,decKst:()=>day+"T19:00",cntAll:()=>({[day]:draft})});
vm.runInContext([fn("roastDateValid"),src.match(/^const codeKey = .*/m)[0],
 cut("// JAN-MATCH-BEGIN","// JAN-MATCH-END"),cut("// JAN-READ-BEGIN","// JAN-READ-END"),
 cut("// JAN-STATUS-BEGIN","// JAN-STATUS-END"),fn("janCsvCheck")].join("\n"),ctx);
const {janCompare,janProgress,janPending,janBasisOf,janCsvCheck,janFetch}=ctx;
const kinds=["생산실적","완제품","부자재","원두"];
const rows=kinds.map((kind,i)=>({kind,code:"P"+i,qty:i===1?0:5,unit:["개","개","장","kg"][i]}));
const input=rows.map(r=>[day,r.kind,r.code,r.unit,String(r.qty)]);
const state={choice:["자체 프로그램","ERP"],localData:{pending:[],warnings:[]},verified:true};
const ev={title:"입력 기준",kind:"recon",basis:state.choice,id:"A",prior:[]};
const progress=(MES,ERP,events=[ev],st=state)=>janProgress(day,janCompare(day,rows,{MES,ERP}),st,events);
a.equal(progress(input,input).label,"전체 대조 일치");
for(const p of [progress(input,[]),progress(input,input,[]),progress(input,input,[ev],{...state,verified:false}),
 progress(input,input,[ev],{...state,localData:{pending:["실사"],warnings:[]}}),progress(input,input.slice(1)),
 progress(input.filter((_,i)=>i!==1),input),progress([...input,input[1]],input)])a.equal(p.label,"점검 중");
const conflict={...ev,id:"B",basis:["ERP","ERP"]};
a.equal(janBasisOf([ev,conflict]).basis,null);
a.equal(progress(input,input,[ev,conflict]).label,"점검 중");
a.equal(progress(input,input,[ev,conflict,{...ev,id:"C",prior:["A","B"]}]).label,"전체 대조 일치");
a.equal(janBasisOf([{kind:"recon",title:"마감 대조",text:"old data"}]),null);
const sample=[...rows,{...rows[2],code:"XX"}];
for(const [u,v] of [["m","1"],["장","-1"],["장",""]]){
  const value=janCompare(day,sample,{MES:[[day,"부자재","P2",u,v]]});
  a.equal(value.records.find(r=>r.code==="XX").status,"미대조");
}
a.ok(janCompare(day,[],{MES:[input[1]]},true).records[0].flags.includes("해당일 장부 조회 불가"));
draft.cfe={a:0};draft.meters={r:480};draft.matBatch={x:{state:"hold"}};draft.mat={a:""};
a.match(janPending(day).join(),/2건.*대기 1건/);
a.equal(janPending("2026-12-01").length,0);
const header=["마감일","구분","품목코드","단위","수량"];
a.throws(()=>janCsvCheck([header,[...input[0],"234"]]));
janCsvCheck([header,[...input[0].slice(0,4),"1,234"]]);
const server={products:[{id:"P"}],beans:[],mms:Array.from({length:1588},(_,i)=>({id:"B"+i})),
 materials:[{id:"M",stock:480}],cfe_lots:[],orders:[{id:"O",status:"생산완료",work_date:day}],
 logs:[{id:"L",work_date:day},{id:"V",work_date:"2026-12-31",void_of:"L"}],
 order_events:[{id:"E",order_id:"O",event:"qc_qty_diff"}]};
const before=JSON.stringify(server);
let mode="";
const client={from(k){
  a.ok(Object.hasOwn(server,k));let data=server[k];
  return {select(cols,opts){a.equal(opts.count,"exact");a.ok(cols.startsWith("id,"));return this;},
    order(id){a.equal(id,"id");return this;},
    in(c,ids){data=data.filter(x=>ids.includes(x[c]));return this;},
    eq(c,v){data=data.filter(x=>x[c]===v);return this;},or(){return this;},
    range(i,j){const page=data.slice(i,j+1);
      if(k==="mms"&&i===1000&&mode){
        if(mode==="duplicate")page[0]=data[0];
        if(mode==="short")return {data:[],count:data.length};
        if(mode==="changed")return {data:page,count:data.length+1};
        if(mode==="failed")return {error:{},data:null,count:null};
      }
      return {data:page,count:data.length};}};
}};
(async()=>{
  const s=await janFetch(client,day);
  a.equal(s.mms.length,1588);a.equal(s.logs[1].void_of,"L");a.equal(s.order_events[0].id,"E");
  for(mode of ["duplicate","short","changed","failed"])await a.rejects(janFetch(client,day));
  const historical=await janFetch(client,"2026-12-21");
  a.equal(historical.materials.length+historical.mms.length+historical.cfe_lots.length,0);
  a.equal(JSON.stringify(server),before);
  console.log("PASS full vs partial, input basis conflicts, unposted counts, missing units, CSV, pagination, cross-day void, no mutations");
})().catch(e=>{console.error(e);process.exitCode=1});

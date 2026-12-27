'use strict';
// QA-1227-02. Node built-ins only. The VM exposes no browser, network or file APIs.
const fs=require('node:fs'), vm=require('node:vm');
const src=fs.readFileSync(process.argv[2],'utf8');
function part(a,b) {
  const i=src.indexOf(a), j=src.indexOf(b,i);
  if (i<0||j<i||src.lastIndexOf(a)!==i) throw Error("Missing/ambiguous anchor: "+a);
  return src.slice(i,j);
}
const engine=part('const AP_DEFAULTS = Object.freeze({','if (typeof module !== "undefined") module.exports = { AP, AP_DEFAULTS };');
const rv=part('function reserveReviewHTML(R,night=false){','const reserveStyle=');
const panel=part('function apPanelHTML(){','function renderApPanel(');
const results=vm.runInNewContext(engine+'\nlet AP_DAY=0, AP_OPEN=false, VM_RESULT; const can=()=>true, apCalc=()=>VM_RESULT, fsCanReview=()=>false, fmt=String, xh=String, tpCompare=()=>"";\n'+rv+'\n'+panel+'\n('+suite.toString()+')()',Object.create(null),
  {timeout:5000,contextCodeGeneration:{strings:false,wasm:false}});
console.log(JSON.stringify(results,null,2));
if (results.failed.length>0) process.exitCode=1;
function suite(){
  const dT="2026-12-28",dN="2026-12-29",p={id:"P",name:"가상 원두",channel:"일반",spec_g:200,bean:"부산"};
  const results={passed:0,failed:[],main:{},dispatchRisk:{}};
  function check(name,actual,expected){
    if(JSON.stringify(actual)===JSON.stringify(expected))results.passed++;
    else results.failed.push({name,actual,expected});
  }
  function run(mix,{sent=60,target=10,demand=12,review=false,fin=[],additional=[]}={}){
    const item={product_id:p.id,date:dT,channel:p.channel};
    const input={dT,dN,products:[p],closed:{[dT]:true,[dN]:true},reserveReview:review,
      tallies:[{...item,qty:60},{...item,date:dN,qty:demand}],buffers:{[dT]:{P:target}},
      made:[...Object.entries(mix).map(([qc,qty])=>({...item,qc:qc==='unknown'?undefined:qc,qty})),...additional],
      shipped:[{...item,qty:sent}],fin,orders:[],lots:[],machines:[],materials:[],bom:[],roastReq:[]};
    const R=AP.plan(input,{});R.ledger=[];
    const [t,n]=R.days.map(d=>d.lines.find(x=>x.pid===p.id&&x.ch===p.channel));
    return {R,t,n};
  }
  const core=run({pass:68,pending:2});
  const {R,t,n}=core; VM_RESULT=R;
  results.main={todayPack:t.pack,carryOut:t.carryOut,carryUse:n.carryUse,nextPack:n.pack,why:n.carryWhy};
  check("기생산 중복 차감 방지", t.pack,0);
  check("합격 잔여와 대기 분리",[t.madeTgtOk,t.madeTgtCond],[8,2]);
  check("검수 대기 2개 익일 차감 제외",[t.carryOut,n.carryUse,n.pack],[8,8,4]);
  check("조건부 이월 미반영 시 보수적 포장",R.days[1].sum.packCons,12);
  check("주문 차감 후 실제 구분값 표시",/검수 합격 8개.*검수 대기.*2개 차감 제외/.test(n.carryWhy),true);
  const rvCase=run({pass:68,pending:2},{review:true});
  check("일반 검토 경로도 분리",[rvCase.t.carryOut,rvCase.n.carryUse,rvCase.n.pack],[8,8,4]);
  for(const day of [0,1]){
    const html=reserveReviewHTML(rvCase.R,!!day);
    check("목표 검토 화면 "+day,/검수 합격 8개.*검수 대기.*2개 차감 제외/.test(html),true);
    AP_DAY=day;
    const ap=apPanelHTML();
    check("자동 추천 화면 "+day,/data-f="carryQc"[^<]*검수 합격 8개.*검수 대기.*2개 차감 제외/.test(ap),true);
  }
  for(const qc of ["pending","inprog","unknown","unmapped","hold","mismatch","rework"]){
    const r=run({pass:60,[qc]:10});
    check(qc+" 전량 제외",[r.t.pack,r.t.carryOut,r.n.carryUse,r.n.pack],[0,0,0,12]);
  }
  const full=run({pass:70});
  check("대기 해소 후 재계산",[full.t.carryOut,full.n.pack],[10,2]);
  const partial=run({pass:68,pending:2},{sent:62});
  check("초과 출고는 한 번 차감",[partial.t.carryOut,partial.n.pack],[6,6]);
  const useLess=run({pass:68,pending:2},{demand:3});
  check("차감 하한 0",[useLess.n.carryUse,useLess.n.pack],[3,0]);
  const exp=run({},{target:20,fin:[{product_id:"P",qty:80,useUntil:dT}]});
  check("오늘 상미 종료 재고",[exp.n.finUse,exp.n.carryUse,exp.n.pack],[0,0,12]);
  const duplicate=run({pass:68,pending:2},{additional:[{date:dT,product_id:"P",qty:10,qc:"pass",inStock:true}]});
  check("재고에 이미 편입된 기생산 제외",[duplicate.t.madeOut,duplicate.t.madeIn,duplicate.n.pack],[70,10,4]);
  const risk=run({shipped:70},{sent:70}), actual=run({shipped:70},{sent:60});
  results.dispatchRisk={ifTransferred70IsMistakenForDispatched:risk.n.carryUse,ifDispatched60:actual.n.carryUse};
  return results;
}

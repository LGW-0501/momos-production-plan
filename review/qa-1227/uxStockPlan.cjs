// Compare stock UI and actual production planning code through partial receipts in a local-only fixture.
"use strict";
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),a=require('node:assert/strict');
const file=process.argv[2]||"index.html",html=fs.readFileSync(file,'utf8');
const qa=process.argv[3]||path.join(__dirname,"receiptProjection.cjs");
const fixture=fs.readFileSync(qa,"utf8");
const hook=fixture.indexOf("function part("),end=fixture.indexOf("(async()=>{");
a(hook>0&&end>hook);
const run=vm.createContext({html,vm,a,console});
vm.runInContext(fixture.slice(hook,end)+'\nthis.fixture=fixture;this.part=part;this.line=line;',run);
const {part,line}=run;
const scripts=[part("/* ux stock start */","/* ux stock end */"),part("function stockBeanState(","function holdPivot("),line('const mmsCodeOf ='),line("const xh ="),"this.s=uxStock;"].join("\n");
(async()=>{
  for(const [id,spec,ea,k1,k2] of [["a",1000,112,54.7,54.3],["b",100,630,29.28,30.61]]){
    const {c,DB,adjust,receive}=run.fixture(id),day=c.today();
    const dom={},$=k=>dom[k]??={querySelectorAll:()=>[],querySelector:()=>({scrollTop:0}),clientWidth:1100,dataset:{}};
    Object.assign(c,{document:{},$,daysLeft:()=>1,shelfLabel:()=>"D-1",uxIcon:()=>"",addDaysStr:(d,n)=>new Date(+new Date(d)+n*86400000).toISOString().slice(0,10)});
    c.planEA.prod=ea;DB.products[0].spec_g=DB.products[0].std_g=spec;
    adjust(0,id==="a"?61:34,k1);adjust(1,id==="a"?61:36,k2);
    vm.runInContext(scripts,c);
    for(const stage of [0,1,2,3]){
      if(stage===3) DB.mms[1].hold=true;
      const snapshot=JSON.stringify(DB);
      const q=c.reqDraftCalc(day).R[0];
      c.uxStockRender();
      const [b]=c.uxStockList(),pending=Math.round(1000*(stage===0?k1+k2:stage===1?k2:0))/1000;
      a.equal(b.avail,Math.round(q.have*1000)/1000);a.equal(b.total,Math.round(1000*(3+(stage>=1?k1:0)+(stage>=2?k2:0)))/1000);
      a.equal(b.hold,stage===3?k1:0);a.equal(b.need,q.need);a.equal(b.extra,q.lack);a.equal(b.short,q.lack0);
      a.equal(b.pending,pending);a.equal(b.lots.length,1+Math.min(2,stage));
      const ui=$("uxStockResults").innerHTML,kpi=$("uxStockKpis").innerHTML;
      for(const val of [b.avail,b.pending,b.extra,b.hold])a(kpi.includes(">"+val+"<small>"),"KPI "+val);
      a(ui.includes("총 "+b.total+" kg · 보류 "+b.hold+" kg · 가용 "+b.avail+" kg"),"detail");
      a(ui.includes("생산계획 필요 "+b.need+" kg · 부족 "+b.short+" kg"),"shortage");
      a(ui.includes('class="st-extra" data-t="추가 요청">'+b.extra+"</span>"),"extra");
      a.equal(JSON.stringify(DB),snapshot);
      console.log("PASS",id,stage,"total",b.total,"usable",b.avail,"pending",b.pending,"need",b.need,"short",b.short,"extra",b.extra);
      if(stage<2) await receive(stage);
    }
  }
})().catch(e=>{console.error(e);process.exitCode=1;});

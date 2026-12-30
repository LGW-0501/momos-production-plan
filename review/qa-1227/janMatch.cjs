// node janMatch.cjs index.html — isolated comparison of system totals, no DB or network
"use strict";
const fs=require("node:fs"),vm=require("node:vm"),a=require("node:assert/strict");
const src=fs.readFileSync(process.argv[2]||"index.html","utf8");
const fn=name=>{
  const i=src.indexOf("\nfunction "+name+"(");
  a.ok(i>=0,name);return src.slice(i+1,src.indexOf("\n}",i)+2);
};
const date="2026-12-30",kind="부자재",code="CFP0105",label="테스트 자동롤";
const raw={kind,code,name:label,unit:"m",qty:480,aliases:["OLD01"]};
const mock={date,type:"A",qty:2,product_id:"p"};
const ctx=vm.createContext({DB:{pqc:[]},PQCS:()=>[mock],prodById:()=>({spec_g:500})});
vm.runInContext([src.match(/^const codeKey = .*/m)[0],fn("roastDateValid"),
 src.slice(src.indexOf("// JAN-MATCH-BEGIN"),src.indexOf("// JAN-MATCH-END")),fn("decQualityReview")].join("\n"),ctx);
const {janColumns,janCompare,janDelta,janQty,decQualityReview}=ctx;
const header=["마감일","구분","품목코드","단위","수량","품목명"];
const row=(v="480",u="m",c=code,k=kind,d=date,n=label)=>[d,k,c,u,v,n];
const check=(mes=[],erp=[],local=[raw])=>{
  const data={MES:mes,ERP:erp},snapshot=JSON.stringify([local,data]);
  const result=janCompare(date,local,data);
  a.equal(JSON.stringify([local,data]),snapshot);
  return result.records;
};
a.equal(janColumns([header,row()]).length,1);
for(const grid of [[header],[[...header.slice(0,3),"수량","단위"],row()],Array(2001).fill(row()),[[date,kind,code]]]){
  a.throws(()=>janColumns(grid));
}
a.equal(janQty("1,250.600","m"),1250.6);
a.equal(janQty("2.000","장"),2);
for(const v of ["","12,0","-1","NaN","1.0002","1e2","3m","9007199254740993"])a.equal(janQty(v,"kg"),null);
a.equal(janQty("1.2","장"),null);
a.equal(check()[0].status,"미대조");
a.equal(check([row()])[0].status,"한쪽 일치");
a.equal(check([row()],[row("480.000","M","old-01")])[0].status,"양쪽 일치");
let r=check([row()],[row("479.6")])[0];
a.ok(r.flags.includes("ERP 수량 차이"));a.equal(janDelta(r,"ERP"),-0.4);a.equal(janDelta(r,"MES"),0);
a.equal(janDelta(check([row("480.001")])[0],"MES"),0.001);
for(const [x,tag] of [[row(""),"수량 미입력"],[row("480","EA"),"단위 확인"],[row("0.0001"),"수량 형식 확인"],[row("480","m",code,kind,"2026-12-29"),"마감일 확인"],[row("480","m",code,kind,date,"다른 품목"),"품목명 확인"]]){
  r=check([x])[0];a.ok(r.flags.includes("MES "+tag));a.equal(janDelta(r,"MES"),null);
}
r=check([row("240"),row("240","m","OLD01")])[0];
a.ok(r.flags.includes("MES 중복 후보"));a.equal(janDelta(r,"MES"),null);
a.equal(check([row("0")],[row("0")],[{...raw,qty:0}])[0].status,"양쪽 일치");
a.equal(check([row("0")],[],[{...raw,qty:null}])[0].status,"확인");
const other={...raw,code:"X1",aliases:[]};
a.ok(check([row()],[],[raw,other]).find(x=>x.code===other.code).flags.includes("MES 누락 후보"));
a.equal(check([row()],[],[raw,{...other,kind:"완제품"}]).find(x=>x.code===other.code).status,"미대조");
a.ok(check([row()],[],[raw,{...other,aliases:[code]}]).every(x=>x.flags.includes("코드 중복")));
a.equal(check([row("480","m","UNLISTED")]).find(x=>x.code==="UNLISTED").issue,"자체 자료 없음");
const sameCode=["생산실적","완제품"].map(kind=>({...raw,kind,unit:"개",qty:10}));
const totals=sameCode.map(x=>row("10","EA",code,x.kind));
a.equal(check(totals,totals,sameCode).filter(x=>x.status==="양쪽 일치").length,2);
mock.action_at="2026-12-29T15:00:00Z";a.equal(decQualityReview(date).review.length,0);
Object.assign(mock,{action_at:"2026-12-29T14:59:59Z",hold_kg:1,spec_g:"200.g"});
const issues=decQualityReview(date).review[0].issues;
for(const tag of ["발생 전 조치일","보류분 처리 확인","규격 확인"])a.ok(issues.includes(tag));
console.log("PASS system closing comparison, units, duplicates, missing rows, signed deltas, quality warnings and KST boundaries");

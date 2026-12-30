// node quality.cjs index.html
const fs=require("node:fs"),assert=require("node:assert/strict"),vm=require("node:vm");
const app=fs.readFileSync(process.argv[2]||"index.html","utf8");
const extract=(name)=>{
  const from=app.indexOf("\nfunction "+name+"(");
  if(from>=0)return app.slice(from,app.indexOf("\n}",from)+2);
  const m=app.match(new RegExp("^const "+name+"\\s*=.*$","m"));
  assert.ok(m,name);return m[0];
};
const src=["decQualityReview","decQualityStats","decQualityHTML"].map(extract).join("\n");
const deps="fmt xh prodById beanInfo ordsOf PQCS pqcLive isQcDet isUnlinked isQcSep QCNG_RE isQcNoDed qcJudgeOf qcMis qcConfirmed qcSameAsRef roastDateValid shortOfCode serialOfText mfgDateOf rejClosed qcFlow".split(" ").map(extract);
deps.push(app.slice(app.indexOf("const fullOfCode "),app.indexOf("/* 배치 객체 목록")));
const day="2026-12-30";
const pqc=(id,props={})=>({id,date:day,qty:2,type:"인쇄불량",product_id:1,note:"라벨 <오류>",...props});
const ray=(id,j)=>pqc(id,{type:"X-ray 검출",note:"[미연결] 검사",action_note:"판정: "+j,qty:5});
const order=(id,extra)=>({id,product_id:1,work_date:day,status:"생산완료",order_no:"W"+id,serial:"260901",...extra});
const DB={products:[{id:1,name:"에스 <script>",bean:"에스"}],beans:[{name:"에스",compose:"콜롬비아 & 페루",report_no:"123"}],
  pqc:[pqc("a"),pqc("b"),pqc("c",{qty:-1}),pqc("d",{qty:1.2}),pqc("e",{date:"2026-12-31"}),pqc("f",{date:"2026-11-30"}),
    pqc("g",{cancelled_at:"x"}),pqc("h",{date:"2026-11-31"}),ray("i","이물 확인"),ray("j","이물 아님"),ray("k","보류"),ray("l","")],
  orders:[order(1,{batch_plan:"MMS-26122902"}),order(2,{status:"폐기"}),order(3,{log_id:"A",serial:""}),order(4,{note:"[반려 삭제]"}),order(5,{work_date:"2026-12-29"})],
  logs:[{id:"A",batch_codes:"MMS-26122801"}],qc_rejections:[],order_events:[{order_id:3,event:"qc_resubmit"}]};
const initial=JSON.stringify(DB);
const ctx={DB,isFloor:()=>false,can:()=>true,logLive:l=>!l.void_of};
vm.runInNewContext(deps.join("\n")+"\n"+src,ctx);
const r=ctx.decQualityReview(day);
assert.deepEqual([r.records,r.units,r.badQty,r.badDate,r.duplicates,r.pending,r.review.length],[5,9,2,1,1,2,6]);
const out=ctx.decQualityHTML(day);
for(const s of ["표시값 미확인 1건","작업지시 2건","2026-12-29","2026-12-28","검수 대기","재검수 대기","초물 사진","&amp;","&lt;script&gt;","&lt;오류&gt;","중복 후보","5건 / 9개","X-ray 판정 보류"])assert.ok(out.includes(s),s);
assert.ok(out.indexOf("W3")<out.indexOf("W1"));
assert.doesNotMatch(out,/W2|W4|W5|<script>|<오류>/);
assert.equal(JSON.stringify(DB),initial);
ctx.isFloor=()=>true;
assert.doesNotMatch(ctx.decQualityHTML(day),/내부 부적합|중복 후보/);
ctx.can=()=>false;
assert.match(ctx.decQualityHTML(day),/권한이 없습니다/);
console.log("PASS quality · source data, bounds, quantity, duplicates, X-ray, labels, status, escaping, access, unchanged records");

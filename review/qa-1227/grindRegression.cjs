const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const source=fs.readFileSync(process.argv[2]||"index.html","utf8");
function between(a,b){const i=source.indexOf(a), j=source.indexOf(b,i);assert.ok(i>=0 && j>i);return source.slice(i,j);}
const products=Array.from({length:100},(_,i)=>({id:"id"+i,code:"C"+i,name:"원두"+i,off:i===98}));
const state={DB:{products,tallies:[],workers:[{name:"가상 작업자"}]},MISSING_TABLES:[],sb:null,SB_URL:"",LOGIN_USER:{},CURRENT_USER:"가상 작업자",
 prodById:id=>products.find(x=>x.id===id),can:()=>true,grindDay:()=>"2026-12-30",prodCodeCmp:(a,b)=>a.code.localeCompare(b.code),grindOrd:()=>["기본","굵게"],
 putGrind:(p,g,n,r,d)=>added.push([p.id,g,n,r,d]),renderGrind(){},toast:t=>messages.push(t),setUser:n=>chosen=n};
let chosen;
const added=[],messages=[];
vm.runInNewContext(between("const TALLY_ROUNDS =","let tallyDate =")+'\nlet tallyRound="19차";\n'+between('async function addGrindRow(','/* ══ 분쇄량 통계')+'\n'+between('async function pickUser(){','/* ★ 2026-11-22 작업자'),state);
(async()=>{
 const rounds=vm.runInNewContext('tallyRoundOpts(grindDay(),tallyRound,true)',state);
 assert.equal((rounds.match(/<option /g)||[]).length,21);
 assert.ok(rounds.includes("20차") && rounds.includes("selected>19차") && !rounds.includes("__more"));
 const input={classList:{contains:()=>true},value:'3'}, btn={nextElementSibling:input};
 const list=[["C99","기본","1"],["C99 원두99","기본","8"],["원두99","굵게","3"]];
 state.mesRowsDialog=async opt=>{
   assert.equal(opt.columns[0].list.length,99);assert.equal(opt.rows.length,3);
   for(const r of [["C98","기본","5"],["C99","없는 값","1"],["C99","기본","0"],["C99","기본","3.2"]])
     assert.ok(opt.validate([r]));
   assert.equal(opt.validate(list),"");
   return opt.mapPaste([["품목코드","분쇄도","수량"],...list]);
 };
 await state.addGrindRow(btn);assert.deepEqual(added,[["id99","기본",9,"19차","2026-12-30"],["id99","굵게",3,"19차","2026-12-30"]]);assert.equal(input.value,1);
 state.mesRowsDialog=async()=>null;await state.addGrindRow(btn);assert.equal(added.length,2);
 state.mesRowsDialog=async()=>{products[99].off=true;return list;};await state.addGrindRow(btn);assert.equal(added.length,2);assert.ok(messages.length);
 state.mesRowsDialog=async opt=>{assert.ok(opt.validate([[""]]) && opt.columns[0].options.includes("가상 작업자"));return [["가상 작업자"]];};
 await state.pickUser();assert.equal(chosen,"가상 작업자");
 console.log("grind, workers, rounds OK");
})().catch(e=>{console.error(e);process.exitCode=1;});

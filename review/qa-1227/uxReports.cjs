'use strict';
const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const s=fs.readFileSync(process.argv[2] || 'index.html','utf8'), baseline={
 "dash": [
  "asof-dash",
  "dashKpi",
  "gaugeWrap",
  "gProgress",
  "gSafety",
  "gShelf",
  "chDaily",
  "chMms",
  "dashChannel",
  "dashEvents",
  "dashCh",
  "dashWO",
  "dashMach",
  "dashShort",
  "negWrap",
  "dashNeg"
 ],
 "find": [
  "fdFrom",
  "fdTo",
  "fdQuick",
  "fdQ",
  "fdFilters",
  "fdTabs",
  "asof-find",
  "fdCards",
  "fdTitle",
  "fdTbl"
 ],
 "agg": [
  "aggBar",
  "asof-agg",
  "aggHead",
  "aggTbl",
  "aggOne",
  "aggSheetBox",
  "aggCos"
 ],
 "trace": [
  "trProd",
  "trQ",
  "trOld",
  "asof-trace",
  "trSelBar",
  "trOut"
 ],
 "loss": [
  "lossRange",
  "asof-loss",
  "lossHero",
  "teamLossHint",
  "mbLoss"
 ],
 "matuse": [
  "muFrom",
  "muTo",
  "muKind",
  "muAll",
  "muHero",
  "muInfo",
  "muTbl"
 ],
 "capa": [
  "capaMode",
  "capaFrom",
  "capaTo",
  "asof-capa",
  "capaCards",
  "capaChPanel",
  "capaChInfo",
  "capaCh",
  "capaSpec",
  "capaMach",
  "capaHour",
  "capaWorker",
  "capaPause",
  "capaProd",
  "capaSumBox",
  "byMach",
  "bySpec",
  "byProd",
  "byGrind",
  "capaAvg",
  "capaLogsBtn",
  "capaRetroMon",
  "capaRetro",
  "capaYear",
  "capaYearTbl",
  "capaYearCh",
  "capaForecast"
 ]
};
let parsed=0;
for (const x of s.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
 if(!x[2].trim()||x[1].includes('application/json'))continue;
 new vm.Script(x[2]);parsed++;
}
console.log('PASS JS parse',parsed);
function get(a,b='\n'){const i=s.indexOf(a),j=s.indexOf(b,i+a.length);assert(i>=0&&j>i,a);return s.slice(i,j)}
const fn=name=>get('function '+name+'(','\n}')+'\n}';
const seen={}; const $=id=>seen[id]??={innerHTML:'',textContent:'',options:[],value:''};
const DB={materials:[{id:'A',kind:'봉투',unit:'EA',stock:25,name:'봉투 <임시>'},{id:'B',kind:'풀패키지',unit:'m',stock:22.6,name:'자동롤'},{id:'C',kind:'라벨',unit:'장',stock:10,name:'상표'}],
material_moves:[['A','입고',30],['A','생산사용',-5],['B','입고',23.4],['B','생산사용',-1.2],['B','사용취소',0.4],['C','입고',15],['C','폐기',-5]].map(([material_id,kind,qty])=>({material_id,kind,qty,date:'2026-12-28'})),
orders:[],mms:[],logs:[],grind_tallies:[]};
const initial=JSON.stringify(DB);
const table={};
const ctx=vm.createContext({$,DB,today:()=>'2026-12-30',MAT_FULL:'풀패키지',MAT_KINDS:['봉투','풀패키지','라벨'],codeKey:x=>x,matActive:()=>true,miFmt:(M,n)=>M.unit==="m"?Number(n||0).toLocaleString("ko-KR",{maximumFractionDigits:3}):String(n),
isBagLossMove:()=>false,bagLossWhy:()=>'',wantFrom(){},tbl(id,h,r,f){table[id]={h,r,f}},
swOn:()=>true,ordPlan:o=>o.plan,ordShipCh:o=>o.ch,chBucket:x=>x,stIdx:o=>o.i,shipParts:o=>o.parts||[],tallyProds:()=>[],setTimeout(){},trSelBar(){},oldLimited:()=>false,PRODS:()=>[],lotLedger:()=>[],traceLogList:()=>'<table id="existing"/>',batchCard:()=>'',CONSL:()=>[],TR_SHOWN:[]});
const run=source=>vm.runInContext(source,ctx);
run([get('const fmt = n =>'),get('const xh = s =>'),get('const CH_MAIN = '),get('const MAT_UNIT  = '),get('const unitOf  ='),get('function stockRoll(M){','// 신규 CFP0105'),get('let MU_OPEN = {}','function csvMatUse()'),fn('uxReportNumbers'),fn('uxDashStages'),fn('chStageSum'),fn('renderTrace')].join('\n'));
const testOrders=[{ch:'컬리',plan:12,qty_done:8,i:3,parts:[{qty:3,shipped_at:'now'},{qty:2}]},{ch:'네이버',plan:20,qty_done:12,i:2},{ch:'기타',plan:8,qty_done:8,i:4,status:'출고완료'}];
ctx.work=testOrders;
run('uxDashStages(chStageSum(work,today()))');
const html=()=>$('uxDashStages').innerHTML;
assert(html().includes('작업지시</span><strong>40</strong>'));
assert(html().includes('검수 대기</span><strong>12</strong>'));
assert(html().includes('출고 대기</span><strong>5</strong>'));
assert(html().includes('11개'));
$('uxDashChannel').value='컬리';$('uxDashChannel').onchange();
assert(html().includes('3개') && !html().includes('네이버'));
run('uxDashStages(chStageSum([],today()))');
assert(!/NaN|Infinity|undefined/.test(html()));
console.log('PASS channel progress, partial shipping, channel change, empty states');
$('muKind').value='all';run('renderMatUse()');
assert.equal(table.muTbl.r.length,3);
assert(table.muTbl.f.includes('합계 (장)')&&table.muTbl.f.includes('합계 (m)'));
assert($('muHero').innerHTML.includes('<strong>0.8</strong> <small>m</small>'));
assert(table.muTbl.r.join('').includes('&lt;임시&gt;'));
for (const [kind,n] of [['roll',1],['pouch',1],['bag',2],['label',1]]) {
  $('muKind').value=kind;run('renderMatUse()');assert.equal(table.muTbl.r.length,n);
}
$('muKind').value='roll';run('muToggle("B")');assert.match(table.muTbl.r[0],/사용취소/);
$('muFrom').value='2026-12-29';run('renderMatUse()');assert.equal($('muHero').innerHTML,'');
assert.equal(JSON.stringify(DB),initial);
console.log('PASS materials m / sheets, period, roll/pouch/label filters, drill down, unchanged stock');
$('trQ').value='abcd';run('renderTrace()');assert.match($('trOut').innerHTML,/검색된 기록이 없습니다/);
DB.logs=[{serial:'abcd',id:'A'}];run('renderTrace()');
assert.match($('trOut').innerHTML,/생산 기록<\/span><strong>1<\/strong>/);
assert.match($('trOut').innerHTML,/existing/);
console.log('PASS trace results, original detail, no-match state');
const agg=get('  if ($("uxReportAgg"))', '  if ($("aggSheetBox"))');
Object.assign(ctx,{rows:[1],R:{s:[{n:7,v:12}],p:[{n:7,v:15}],st:{tot:24},cover:2},U:'개',B:'<임시 원두>',aggF1:String});
run(agg);
assert.match($('uxReportAgg').innerHTML,/&lt;임시 원두&gt;/);assert.match($('uxReportAgg').innerHTML,/약 2일분/);
ctx.rows=[];run(agg);assert.equal($('uxReportAgg').innerHTML,'');
console.log('PASS aggregate summary, escaped names and no records');
const capa=get('  if ($("uxReportCapa"))');
run(get('const CAPA_CARD_G =')+'\n let gs;');
for(const i of [null,0,4,5,7,8,9,10]) {
 run('gs=CAPA_CARD_G['+i+'];'+capa);
 assert.equal($('uxReportCapa').value, i==null?'':String(({5:4,7:6,9:8})[i]??i));
}
for(const id of ['dash','find','agg','trace','loss','matuse','capa']){
 const ids=(text)=>[...text.split('id="s-'+id+'">')[1].split('</section>')[0].matchAll(/\bid="([\w-]+)"/g)].map(r=>r[1]);
 for (const v of baseline[id])assert(ids(s).includes(v),v);
}
console.log('PASS CAPA group mappings, existing controls retained on 7 screens');

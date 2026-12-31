// 조회 목록→이력추적, 배치 ID 연결, 조회 조건 복귀. 격리한 예시만 사용한다.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b='\n'){
  const i=html.indexOf(a),j=html.indexOf(b,i+a.length);
  assert(i>=0&&j>i,a);
  return html.slice(i,j);
}
const fn=k=>part('function '+k+'(','\n}')+'\n}';
let current='find', permitted=true, opened, shown, downloaded;
const noop=()=>{}, body={scrollTop:120}, panel={scrollTop:88,scrollLeft:340};
const data={fdQ:{value:'겨울'},fdFrom:{value:'2026-12-01'},fdTo:{value:'2026-12-31'},trQ:{value:''},trProd:{value:'previous'},fdReturn:{hidden:true},fdTbl:{closest:()=>panel}};
const screens=['find','trace','log'].map(s=>{
 const e={id:'s-'+s,querySelector:()=>body,classList:{toggle(k,v){if(v)current=s}}};
 data[e.id]=e;return e;
});
const text=s=>s.replace(/<[^>]*>/g,'');
const ctx=vm.createContext({
 $:id=>id==='fdBeanHint'?null:(data[id]??={value:'',innerHTML:''}),
 document:{
  querySelector:q=>q==='.screen.on'?data['s-'+current]:null,
  querySelectorAll:q=>q==='.screen'?screens:q==='#fdTbl thead th'?
   shown.h.map(t=>({querySelector:()=>t.includes('fdAction'),innerText:text(t)})):
   q==='#fdTbl tbody tr'?shown.r.map(row=>({children:[...row.matchAll(/<td([^>]*)>(.*?)<\/td>/g)].map(m=>({classList:{contains:k=>m[1].includes(k)},innerText:text(m[2])}))})):[]
 },
 window:{scrollX:5,scrollY:90,scrollTo(x,y){this.scrollX=x;this.scrollY=y}},
 STATION_SCREENS:{},EMBED:false,closeFloatDlgs:noop,stationLeave:noop,stationRender:noop,
 updateFavBtn:noop,accApply:noop,paneNote:noop,render:s=>{if(s==='find')ctx.renderFind()},
 uxMenuAllowed:k=>k==='find'||permitted,DB:{products:[],workers:[],machines:[]},oldLimited:()=>false,wantFrom:noop,
 tbl:(id,h,r)=>{shown={h,r}},csv:(name,h,r)=>{downloaded={h,r}},
 openBatchHist:id=>{opened=id},dtFull:String,specLabel:String,MAT_KINDS:[],
 errQuiet:e=>{throw e}
});
const run=code=>vm.runInContext(code,ctx);
run([part('const fmt = n =>'),part('const xh = s =>'),part('const natCmp ='),fn('go'),part('const FD_TABS =','let capaMode =')].join('\n'));
const move={mat:'겨울',text:'겨울',date:'2026-12-15',status:'사용',movekind:'사용',lot:'L01',unit:'장',qty:-1};
const materials=[{...move,tab:'mat',q:'P-01'},{...move,tab:'mat',q:'',lot:'L02'}];
const beans=['겨울','여름'].map((mat,i)=>({...move,text:mat,tab:'bean',mat,batch:'3001',mid:'id-'+i,unit:'kg'}));
const snapshot=JSON.stringify([materials,beans]);
ctx.fdRows=()=>run('fdTab')==='bean'?beans:materials;
ctx.setFdTab('mat');
assert.equal((data.fdFilters.innerHTML.match(/FD.status=/g)||[]).length,1);
assert.doesNotMatch(data.fdFilters.innerHTML,/FD.movekind/);
run('FD.status="사용";renderFind()');
assert.match(shown.r[0],/이력 보기/);assert.match(shown.r[1],/data-ref="L02"/);
ctx.csvFind();assert.equal(downloaded.h[5],'수량');assert.equal(downloaded.r[0][5],'-1 장');
function click(row){
 ctx.ref=row.match(/data-ref="([^"]+)"/)[1];
 run('(function(){'+row.match(/onclick="([^"]+)"/)[1]+'}).call({dataset:{ref}})');
}
click(shown.r[0]);
assert.equal(current,'trace');assert.equal(data.trProd.value,'');assert.equal(data.trQ.value,'P-01');
assert.equal(data.fdReturn.hidden,false);
body.scrollTop=0;panel.scrollLeft=0;panel.scrollTop=0;
ctx.go('find');
assert.equal(current,'find');assert.equal(data.fdReturn.hidden,true);
assert.deepEqual([body.scrollTop,panel.scrollTop,panel.scrollLeft,ctx.window.scrollY],[120,88,340,90]);
assert.equal(run('fdTab'),'mat');assert.equal(run('FD.status'),'사용');
assert.deepEqual([data.fdQ.value,data.fdFrom.value,data.fdTo.value],['겨울','2026-12-01','2026-12-31']);
permitted=false;
ctx.renderFind();assert.doesNotMatch(shown.r[0],/openTraceQ|이력 보기/);
ctx.openTraceQ('blocked');assert.equal(current,'find');
ctx.setFdTab('bean');assert.equal(run('FD.status'),'');assert.equal(shown.r.length,1);
click(shown.r[0]);assert.equal(current,'find');assert.equal(opened,'id-0');
assert.equal(snapshot,JSON.stringify([materials,beans]));
console.log('PASS lookup history, LOT, batch ID, role visibility, one movement filter, CSV and scroll restoration');

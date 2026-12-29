const fs=require('fs'),vm=require('vm'),s=fs.readFileSync(process.argv[2]||'index.html','utf8');
const part=(a,b='\n')=>{const i=s.indexOf(a),j=s.indexOf(b,i+a.length);if(i<0||j<0)throw Error(a);return s.slice(i,j)};
const code=[part("const AP_DEFAULTS = Object.freeze({",'if (typeof module !== "undefined") module.exports = { AP, AP_DEFAULTS };'),part("const AP_EDIT_KEY =",'function apInputFromApp('),part('function apCalc(){','function apPanelHTML('),part('async function apEdit(d, key){','function apEditClear('),part('const planFor = p =>'),part('const planRows = () =>'),part('function planCovered(','function planNeedRaw('),part('function planCalc(p, day)','/* ★ 2026-12-10 생산계획에 로스팅 요청 초안'),part('function roastRows(){','function reserveShell('),part('function reqNeedRows(){','/* ★ 2026-12-14 배치 정리'),part('function beanPlanKg(', '/* ★ 2026-11-01 — "필요'),part('const needKg = (p,ea)'),part('const teamPlanNeedKg = '),part('function chQueue(p, d){','/* 오늘 생산을 채널'),part('function ndNeedByDate(d)','function ndBuild('),part('function ordAddRows(d, rows0)','function ordAddAsk(')].join('\n');
const dT='2026-12-28',dN='2026-12-29',p={id:'p',name:'sample 200g',bean:'sample',spec_g:200,std_g:200,line:'싱글',channel:'일반',grind:'홀빈',safety:0};
const T={네이버:40,컬리:20}, tallies=[dT,dN].flatMap(date=>Object.entries(T).map(([channel,qty])=>({date,product_id:'p',channel,qty})));
const c=vm.createContext({sessionStorage:{getItem:()=>null,setItem:()=>{}},DB:{orders:[]},tallyDay:()=>dT,ND_DATE:dN,planProducts:()=>[p],planEA:{},tallyByCh:()=>T,prodChan:()=>p.channel,automaticGoal:()=>null,hasTally:()=>true,finUseCh:()=>({}),swChOff:()=>false,swOn:()=>false,autoEA:()=>0,lossPctOf:()=>0,teamWeightEligible:()=>false,teamUseKgOverride:()=>false,withReserve:fn=>{c.reserveFrame={};return fn()},bwBeanLack:()=>({}),incomingNow:()=>[],mmsUsableByBean:()=>0,r3:n=>Math.round(n*1000)/1000,roastPendKg:()=>0,fsCanReview:()=>true,CURRENT_USER:'test',toast:console.log,renderApPanel:()=>{},carryList:()=>[],ordOpenMap:()=>({}),talliesOf:d=>tallies.filter(t=>t.date===d),apInputFromApp:()=>({dT,dN,products:[p],tallies,closed:{[dT]:true,[dN]:true},machines:[{id:'M',name:'수동',kind:'수동',hours:8,speed:{200:10}}],lots:[],materials:[{id:'b',stock:500}],bom:[{product_id:'p',material_id:'b',qty:1}],fin:[],existing:{[dT]:{p:60}}})});
vm.runInContext(code+'\nglobalThis.planRows=planRows;',c);

const assert=require('node:assert/strict');
const more=[part('function tpCompare(R)','function tpOpenOrders('),part('function apPanelHTML()','function renderApPanel('),part('function ordStaleFp(','async function addOrder('),part('async function syncOrdersToPlan(', 'async function planSyncAfterDelete('),part('function reqFromPlan()', '/* ══'),part('async function ndSend()', 'async function ndCloseMark(')].join('\n');
let prompts=[], notices=[], moved=[], loaded=[], yes=false, change, role=true;
Object.assign(c,{requireUser:async()=>true,ndCanSend:()=>true,planSettingPending:()=>false,can:()=>role,isManager:()=>role,
  prodById:id=>p,fmt:String,xh:v=>String(v).replace(/</g,'&lt;'),errQuiet:e=>{throw e},toast:v=>notices.push(v),
  roastWeightIssues:()=>[],go:page=>moved.push(page),loadNeed:day=>loaded.push(day),
  ask:async(t,o)=>{prompts.push([t,o]);if(change) change(); return yes}});
vm.runInContext(more+'\nglobalThis.ed=AP_EDIT;',c);
async function edit(d,ch,qty,why){
  const x=c.apCalc().days.find(z=>z.d===d).lines.find(l=>l.ch===ch);
  c.prompt=t=>t.includes('사유')?why:String(qty);
  await c.apEdit(d,x.key);
}
(async()=>{
  assert.equal(c.apReviewText(dT),'');
  await c.reqFromPlan();
  assert.deepEqual(moved,['req']);assert.deepEqual(loaded,[dT]);assert.equal(prompts.length,0);
  await edit(dT,'네이버',30,'물량 조정 <test>');await edit(dT,'컬리',30,'대체');await edit(dN,'네이버',0,'내일 제외');
  const t=c.apReviewText(dT);
  for(const str of ['현 계획 품목 합계 60개','추천 합계 60개','네이버 자동 40 → 조정 30개','컬리 자동 20 → 조정 30개','네이버 40개','컬리 20개','대체']) assert.ok(t.includes(str),t);
  assert.ok(!t.includes('내일 제외'));assert.ok(!c.apReviewText(dN).includes('현 계획'));assert.match(c.apReviewText(dN),/조정 0개 · 내일 제외/);
  assert.equal(c.apReviewText(dT,new Set(['기타'])),'');assert.equal(c.apReviewText(dT,new Set(['sample'])),t);
  const panel=c.apPanelHTML();assert.match(panel,/총수량 일치 · 채널별 조정 2건/);assert.match(panel,/사유 물량 조정 &lt;test>/);assert.ok(!panel.includes('<test>'));
  await c.reqFromPlan(); await c.reviewLoadNeed(); await c.makeOrders(); await c.syncOrdersToPlan(dT); await c.ndSend();
  assert.equal(prompts.length,5);assert.deepEqual(moved,['req']);assert.deepEqual(loaded,[dT]);assert.ok(prompts.at(-1)[0].includes('내일 제외'));
  role=false;assert.equal(c.apReviewText(dT),'');role=true;
  yes=true;await c.reviewLoadNeed();assert.deepEqual(loaded,[dT,dT]);assert.deepEqual(moved,['req']);
  const key=Object.keys(c.ed)[0], before=c.ordStaleFp(dT);
  change=()=>{c.ed[key].ea=25;};await c.reqFromPlan();
  assert.notEqual(c.ordStaleFp(dT),before);assert.equal(loaded.length,2);assert.match(notices.at(-1),/다시 확인/);
  change=null;c.ed[key].base=99;assert.match(c.apReviewText(dT),/자동값 변경/);assert.match(c.apReviewText(dT),/추천 합계 55개/);
  c.ed[dT+'|gone|일반']={ea:1};assert.match(c.apReviewText(dT),/찾지 못한 조정 1건/);
  assert.equal(c.planRows()[0].ea,60);assert.equal(c.reqNeedRows()[0].lack,12);assert.equal(c.ndNeedByDate(dN).kg.sample,12);assert.equal(c.DB.orders.length,0);
  // 직접 불러오기 → 등록 직전. 희망일은 다음 날이지만 생산일 기준으로만 검토한다.
  let submitted=0;
  Object.assign(c,{reqRows:[],rpPendLate:()=>0,uid:()=>'one',reqMode:()=>'manual',renderReq:()=>{},window:{},planNoSpec:()=>[],
    reqUnassignedText:()=>'', $:()=>({value:dN}),roastRequestStamp:r=>JSON.stringify(r),roastIssue:()=>false,roastBeanState:()=>'same',
    roasterById:()=>true,capFor:()=>100,reqLoad:()=>({}),ndPendAll:()=>0,reviewRoastSubmission:()=>{submitted++;return false}});
  Object.assign(c.DB,{roasters:[],roasting:[]});
  vm.runInContext(part('function loadNeed(planDay)','function fillAssign(')+part('async function sendRoastRows()', 'function csvReq('),c);
  await c.reviewLoadNeed();assert.equal(c.reqRows[0].apPlanDay,dT);assert.equal(c.reqRows[0].need_kg,12);
  yes=false;await c.sendRoastRows();assert.ok(prompts.at(-1)[0].includes('물량 조정'));assert.equal(submitted,0);
  c.reqRows[0].nd={date:dN,pend:0};await c.sendRoastRows();assert.ok(prompts.at(-1)[0].includes('내일 제외'));assert.equal(submitted,0);
  yes=true;await c.sendRoastRows();assert.equal(submitted,1);assert.equal(c.reqRows.length,1);
  console.log('PASS channel edits, equal totals, date, zero, reasons, current queue, scope, cancel, stale, missing SKU and no issue or write');
})().catch(e=>{console.error(e);process.exitCode=1});

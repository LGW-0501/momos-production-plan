// node planRoastRequest.cjs path/to/index.html
// No app startup or real client. Real weekly calculation, preview, ledger and request handlers.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b){
  const i=html.indexOf(a),j=html.indexOf(b,i+a.length);
  assert(i>=0&&j>i,'missing marker '+a+' through '+b);return html.slice(i,j);
}
const fn=s=>part('function '+s+'(','\n}')+'\n}';
const script=new vm.Script([
  '"use strict";',part('const beanInfo = n =>','\n'),part('const beanOff  = b =>','\n'),
  part('const xh = s =>','\n'),part('const ROASTER_ORD =','const beanCmp ='),part('const BKG_KEY =','async function editBatchKgRules('),
  part('const planSaving =','async function savePlanSetting('),
  fn('virtBatchKg'),part('let reqRows = [];','const reqMode ='),part('const RWT_KEY=','function rwOpen('),
  fn('roastDateValid'),part('function incomingLedger(','function bookedRoast('),fn('roastBeanState'),
  part('function rpCoverLedger(','const rpCoverOn ='),part('const rpCoverOn =','\n'),
  part('function rpInbound(','const RP_SUN_KEY'),
  'async '+fn('mesUpsertRoast'),fn('bookedRoast'),fn('roastPendKg'),
  part('function reqNeedRows()', 'async function reviewLoadNeed('),'async '+fn('reviewLoadNeed'),
  part('function reqUnassigned(r)','function clearAssign()'),fn('setReq'),
  part('let sendingRoastPlan=false;', 'function csvReq()'),
  'function requests(rows){if(rows)reqRows=rows;return reqRows;}',
].join('\n'),{filename:'weekly-roast-helpers.js'});
const bean='가상블렌드',M='roast.bean.machine.weights.v1',B='roast.bean.weights.v1';
const dates=['2026-12-30','2026-12-31','2027-01-01','2027-01-02','2027-01-03','2027-01-04'];
const d=dates[0],small='rig-K',large='rig-A',blocked='rig-Z';
const selection=JSON.stringify([d,bean]);
const plain=x=>JSON.parse(JSON.stringify(x));
function freeze(x){
  if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;
}
const machine=(id,name,cap_kg)=>({id,name,active:true,cap_kg,yield_pct:80});
const rule=(roaster_id,allowed,batch_kg)=>({bean,roaster_id,allowed,batch_kg});
const protectedState=freeze({
  mms:[{id:'existing',bean,roast_date:'2026-12-28',batch:1,stock_kg:18.5}],
  materials:[{id:'mat',stock:123.4}],lots:[{id:'lot',material_id:'mat',qty:123.4}],
  mat_lots:{mat:[{id:'link',lot:'lot',qty:123.4}]}
});
const before=JSON.stringify(protectedState);
function setup(amounts=[55]){
  const DB={beans:[{name:bean,id:'b1',machine:'S70_시그니처 블렌드'}],
    roasters:[machine(blocked,'P60',60),machine(small,'S35',35),machine(large,'S70',70)],
    bean_roasters:[rule(small,true,30),rule(large,true,50),rule(blocked,false,60)],
    roasting:[],roast_lines:[],mms:protectedState.mms,materials:protectedState.materials,lots:protectedState.lots};
  const SETTINGS={mat_lots:protectedState.mat_lots,
    [M]:{b1:{[small]:{green:35,out:29},[large]:{green:60,out:54},[blocked]:{green:60,out:55}}}};
  const week={dates,past:()=>false,off:[],conf:amounts.map(()=>true),part:[],ch:[],kurCheck:[],items:[],
    plans:[{bean,roast:[...amounts],fc:[...amounts],start:0,tgt:[],tgtParts:[],end:[],ed:[]}]};
  const records=new Map(),server=new Map(),elements={rqWant:{value:d}};
  let seq=0;
  const report=()=>assert.equal(JSON.stringify({mms:DB.mms,materials:DB.materials,lots:DB.lots,mat_lots:SETTINGS.mat_lots}),before);
  const c=vm.createContext({
    DB,SETTINGS,RP_LAST:week,RP_REQ:{all:false,pick:{},machines:{}},RP:{ws:d},RP_DN:['수','목','금','토','일','월'],
    document:{createElement:()=>({style:{},querySelector:()=>({}),querySelectorAll:()=>[],remove(){delete elements[this.id];}}),
      body:{appendChild:e=>{elements[e.id]=e;}}},$:id=>elements[id],
    today:()=>d,fmt:String,beanCmp:()=>0,beanHelp:()=>'',mmsCodeOf:()=>'',rpR:Math.round,
    window:{},reserveFrame:{},withReserve:f=>{c.reserveFrame={};return f();},
    beanNeeds:()=>({[bean]:73.5}),mmsUsableByBean:()=>DB.mms[0].stock_kg,
    talliesOf:()=>[{qty:1}],tallyDay:()=>d,roastRows:()=>[],bwBeanLack:()=>({}),
    apReviewKeys:()=>[],planNoSpec:()=>[],reqMode:()=>'auto',r3:n=>Math.round(n*1000)/1000,
    rpUnresAll:()=>({}),daysLeftOn:()=>1,rpUsable:()=>true,ensureLines:p=>DB.roast_lines.filter(l=>l.plan_id===p.id),
    uid:()=>String(++seq),numOf:Number,halfTyped:()=>false,typedRender:()=>{},renderReq:()=>{},renderAll:()=>{},
    LOGIN_USER:{id:'qa'},tb:k=>k,sb:{from:table=>{
      assert.equal(table,'settings');
      return {select(){return this;},async in(k,names){
        const remote=c.remoteSettings||SETTINGS;
        const data=names.filter(key=>key in remote).map(key=>({key,value:plain(remote[key])}));
        return {data,error:c.readFailed?{message:'simulated'}:null};
      }};
    }},isManager:()=>true,ROLE:'manager',can:()=>true,VIEW_AS:false,sharedLoginReady:()=>true,sharedSettingsLoaded:true,
    requireUser:async()=>true,planSettingPending:()=>false,reviewRoastSubmission:async()=>true,
    setBusy:()=>()=>{},renderRPlan:()=>{},rpUnresSync:()=>{},logAudit:()=>{},errQuiet:e=>{throw e;},
    go:()=>{},gotoIn:()=>{},openLines:()=>DB.roast_lines,pulls:[],messages:[],calls:[],questions:[],report,
    toast:m=>c.messages.push(m),ask:async m=>{c.questions.push(m);return true;},batchKgDefault:()=>50,
    async rpc(name,args){
      c.calls.push([name,plain(args)]);
      if(name==='upsert_roast_plan')return {ok:true,plan_id:'legacy-id',lines:args.p_patch.batches};
      if(name!=='save_roast_weights')throw Error('unexpected mock dispatch '+name);
      const {p_plan:p,p_rows:rows,p_idempotency:key}=args;
      if(!records.has(key)){
        const id='p'+(++seq);
        const lines=rows.map((r,i)=>({...r,id:id+'-'+i,plan_id:id,bean:p.bean,seq:i+1,done:false,
          roast_date:p.plan_date,batch_no:i+1}));
        const header={...p,id,done:false,created_at:'mock',batches:rows.length,plan_kg:rows.reduce((s,r)=>s+r.kg,0)};
        server.set(id,{header,lines});records.set(key,{ok:true,plan_id:id,plan_kg:header.plan_kg,lines:rows.length});
      }
      return c.loseReply?null:records.get(key);
    },
    async pullWhere(table,k,id){
      c.pulls.push([table,k,id]);
      if(!server.has(id))return;
      const {header,lines}=server.get(id);
      if(table==='roasting'&&k==='id'){
        if(!DB.roasting.some(p=>p.id===id))DB.roasting.push(plain(header));
      }else if(table==='roast_lines'&&k==='plan_id'){
        if(!DB.roast_lines.some(l=>l.plan_id===id))DB.roast_lines.push(...plain(lines));
      }else throw Error('unexpected mock read '+table);
    }
  },{codeGeneration:{strings:false,wasm:false}});
  script.runInContext(c,{timeout:1500});
  c.RP_REQ.pick=Object.fromEntries(amounts.map((_,i)=>[String(i),true]));
  c.rows=()=>plain(c.rpSelectedRows(week,c.rpReqCalc(week,c.RP_REQ.all)));
  c.preview=(rid)=>{
    if(rid)c.RP_REQ.machines[selection]=rid;
    c.rpReqDlg(true);const list=c.rows();
    assert.deepEqual(JSON.parse(c.RP_REQ.preview),list,'render and submit agree');return list;
  };
  c.apply=async()=>{await c.rpReqApply();report();};
  return c;
}
function checkPayload(c,i,name,green,out,n,date=d){
  const [endpoint,p]=c.calls[i]||[];
  assert.equal(endpoint,'save_roast_weights',c.messages.join(', '));
  assert.equal(p.p_plan_id,null);
  assert.deepEqual([p.p_plan.bean,p.p_plan.plan_date,p.p_plan.roaster,p.p_plan.batch_kg],[bean,date,name,green]);
  assert.deepEqual(p.p_rows,Array(n).fill({green_kg:green,kg:out}));
  assert(p.p_idempotency);
}
async function ordinary(){
  for(const [rid,name,g,out] of [[large,'S70',60,54],[small,'S35',35,29]]){
    const c=setup();
    const r={bean,need_kg:55,id:'r',roaster_id:null};
    c.requests([r]);c.fillAssign(true);
    assert.equal(r.roaster_id,large,'machine spec wins over earlier machines and smaller excess');
    c.setReq('r','roaster_id',rid);
    const p=c.roastRequestPatch(r,d);
    assert.equal(p.plan_kg,out*2);assert.equal(p.batch_kg,g);
    await c.sendToPlan();checkPayload(c,0,name,g,out,2);c.report();
  }
  const c=setup();
  c.requests([{id:'blocked',bean,roaster_id:blocked,need_kg:55}]);
  await c.sendToPlan();
  assert.equal(c.calls.length,0,'P60 rule blocks even a stored pair');
  console.log('PASS ordinary request auto S70 and manual S35');
}
async function daily(){
  const c=setup(),draft=c.reqDraftCalc(d);
  assert.equal(draft.kg,55);
  assert.equal(draft.nb,2);
  assert.deepEqual([draft.R[0].lack,draft.R[0].bk,draft.R[0].n],[55,54,2]);
  const preview=c.rwPlanPreview([{bean,need_kg:55}]).get(bean);
  assert.deepEqual(plain(preview),plain(draft.R[0].rec));
  assert.deepEqual([preview.rid,preview.cap,preview.per,preview.green,preview.out,preview.over],[large,60,54,120,108,53]);
  const ui=c.reqDraftPanelHTML(d);
  assert(ui.includes('S70')&&ui.includes('108'),'daily draft should distinguish required kg from planned output');
  await c.reqFromPlan();
  const [r]=c.requests();
  assert.deepEqual([r.apPlanDay,r.roaster_id,r.need_kg],[d,large,55]);
  assert.equal(c.reqCalc(r).out,108);
  await c.sendToPlan();checkPayload(c,0,'S70',60,54,2);c.report();
  if(c.pulls.length){
    assert.equal(c.reqDraftCalc(d).kg,0,'existing machine plan is not requested again');
    c.loadNeed(d);assert.equal(c.requests().length,0);
  }
  const manual=setup();
  manual.reqMode=()=>'none';manual.loadNeed(d);
  const [m]=manual.requests();
  assert(!m.roaster_id);
  manual.setReq(m.id,'roaster_id',small);
  assert.deepEqual([manual.reqCalc(m).green,manual.reqCalc(m).out],[70,58]);
  await manual.sendToPlan();checkPayload(manual,0,'S35',35,29,2);manual.report();
  const spread=setup(),other='테스트 원두';
  spread.DB.beans.push({name:other,id:'b2',machine:'S35_블렌드 / S70_블렌드'});
  spread.SETTINGS[M].b2={[small]:{green:33,out:25},[large]:{green:56,out:50}};
  const input=[{id:'secondary',bean:other,need_kg:50},{id:'main',bean,need_kg:55}];
  const rec=spread.rwPlanPreview(freeze(plain(input)));
  spread.requests(input);spread.fillAssign(true);
  for(const r of input){
    const machine=rec.get(r.bean);
    assert.equal(machine.rid,r.roaster_id,'draft and request agree under cumulative load');
    assert.equal(machine.out,spread.reqCalc(r).out);
  }
  assert.equal(rec.get(other).rid,small,'second bean runs on idle S35');
  const stale=setup();stale.loadNeed(d);
  stale.DB.roasting.push({id:'other',bean,plan_date:d,batches:1,plan_kg:52});
  stale.DB.roast_lines.push({id:'l',plan_id:'other',bean,roast_date:d,seq:1,batch_no:1,kg:52});
  await stale.sendToPlan();assert.equal(stale.calls.length,0,'pending inbound changed after loading');
  stale.loadNeed(d);assert.equal(stale.requests()[0].need_kg,3,'recalculate after inbound change');
  const retry=setup();retry.loadNeed(d);const id=retry.requests()[0].id;
  retry.loseReply=true;await retry.sendToPlan();retry.loadNeed(d);
  assert.equal(retry.requests()[0].id,id,'unverified result preserves the original draft');
  retry.loseReply=false;await retry.sendToPlan();assert.deepEqual(retry.calls[0],retry.calls[1]);
  retry.report();stale.report();
  console.log('PASS production-plan draft, daily shortage, automatic and manual loading, stale and retry');
}
async function weekly(){
  for(const [rid,name,g,out] of [[null,'S70',60,54],[small,'S35',35,29]]){
    const c=setup(),[x]=c.preview(rid);
    assert.equal(x.kg,55,'retain net demand');
    assert.equal(x.machine?.rid,rid||large,'weekly selected machine');
    assert.deepEqual([x.machine.name,x.machine.n,x.machine.green,x.machine.out,x.machine.cap,x.machine.per],[name,2,g*2,out*2,g,out]);
    const ui=c.$('rpReqDlg').innerHTML;
    assert(ui.includes(name)&&ui.includes(String(2*out)),'preview includes machine and planned output');
    assert(ui.includes('data-roast-key="['+'&quot;'+d+'&quot;,&quot;'+bean+'&quot;]"'),'escaped selector key');
    assert(!ui.includes('value="'+blocked+'"'),'disallowed machine not offered');
    await c.apply();
    assert.equal(c.calls.length,1);checkPayload(c,0,name,g,out,2);
    assert.equal(c.DB.roasting[0].plan_kg,2*out);
    assert.equal(c.incomingNow().pending.reduce((s,l)=>s+l.kg,0),2*out);
    assert.deepEqual(c.rows(),[],'saved pending batch covers shortage');
  }
  const controls=setup();
  controls.rpReqDlg(false);
  const pick=value=>controls.rpPickMachine({dataset:{roastKey:selection},value});
  pick(small);assert.equal(JSON.parse(controls.RP_REQ.preview)[0].machine.out,58);
  pick('');assert.equal(JSON.parse(controls.RP_REQ.preview)[0].machine.out,108);
  console.log('PASS weekly preview, machine weights, request, readback and no repeat');
}
async function fallback(){
  for (const common of [false,true]){
    const c=setup();
    delete c.SETTINGS[M];
    if(common)c.SETTINGS[B]={b1:{green:35,out:29}};
    const [x]=c.preview();assert(!x.machine);
    await c.apply();
    assert.equal(c.calls.length,1);
    const [type,{p_patch:patch}]=c.calls[0];
    assert.equal(type,'upsert_roast_plan');
    assert.deepEqual([patch.plan_date,patch.bean,patch.plan_kg,patch.batches],[d,bean,55,common?2:1]);
  }
  console.log('PASS legacy exact shortage with or without bean common values');
}
async function readback(){
  const c=setup();
  const row={bean,need_kg:55,roaster_id:large};
  const args=c.rwFromRequest(row,c.roastRequestPatch(row,d),'readback-test');
  const {plan_id:id}=await c.rwSend(args);
  assert.equal(await c.rwPlanReadback(id,args),true);
  const header=c.DB.roasting[0],line=c.DB.roast_lines[0];
  for(const [record,key,value] of [[header,'roaster','S35'],[header,'plan_kg',undefined],
    [header,'batches',1],[header,'batch_kg',12],[line,'batch_no',2],[line,'batch_no',null],[line,'batch_no',100],[line,'kg',53],[line,'green_kg',61],[line,'mms_id','existing']]){
    const original=record[key];
    record[key]=value;
    assert.equal(await c.rwPlanReadback(id,args),false,'mismatching readback '+key);
    record[key]=original;
  }
  c.report();
  console.log('PASS plan and row readback mismatch guards');
}
async function guards(){
  for(const mutate of [
    c=>{c.SETTINGS[M].b1[large]={green:62,out:53};},
    c=>{c.RP_REQ.machines[selection]=small;},
    c=>{c.remoteSettings={};},
    c=>{c.readFailed=true;},
    c=>{c.isManager=()=>false;},
    c=>{c.VIEW_AS=true;},
    c=>{c.can=()=>false;},
    c=>{c.DB.bean_roasters.find(r=>r.roaster_id===large).allowed=false;},
    c=>{c.RP_LAST.plans[0].roast[0]=54;},
    c=>{c.DB.roasting.push({id:'other',bean,plan_date:d,batches:1,plan_kg:80});},
  ]){
    const c=setup();c.preview();c.ask=async()=>{mutate(c);return true;};
    await c.apply();assert.equal(c.calls.length,0,'changed while confirming '+String(mutate));
  }
  for(const [amount,rid] of [[55,blocked],[54*99+1,large]]){
    const c=setup([amount]);c.preview(rid);await c.apply();
    assert.equal(c.calls.length,0,'never register a blocked machine or >99 batches via legacy fallback');
  }
  const warning=setup();
  warning.DB.roasting.push({id:'check',bean,plan_date:d,batches:1,plan_kg:55});
  assert.deepEqual(warning.preview(),[],'unverified incoming plan held');
  await warning.apply();assert.equal(warning.calls.length,0);
  const c=setup();c.preview();c.loseReply=true;await c.apply();
  assert.equal(c.calls.length,1);c.loseReply=false;await c.apply();
  assert.equal(c.calls.length,2);assert.deepEqual(c.calls[0],c.calls[1],'retry with same key and payload');
  console.log('PASS stale preview, unverified receipts and response loss retry');
}
async function carry(){
  for(const [need,remaining] of [[53,0],[55,2]]){
    const c=setup([55,need]),list=c.preview();
    assert.deepEqual(list.map(x=>x.kg),remaining?[55,remaining]:[55],'use day one excess exactly once');
    await c.apply();
    assert.equal(c.calls.length,list.length,c.messages.join(', '));
    checkPayload(c,0,'S70',60,54,2);
    if(remaining)checkPayload(c,1,'S70',60,54,1,dates[1]);
  }
  for(const deny of ['daysLeftOn','rpUsable']){
    const c=setup([55,53]);c[deny]=()=>deny==='rpUsable'?false:-1;
    assert.deepEqual(c.preview().map(x=>x.kg),[55,53],'do not carry across '+deny);
  }
  const c=setup([55,53]);c.RP_REQ.pick[0]=false;
  assert.deepEqual(c.preview().map(x=>x.kg),[53],'no projected surplus on unchecked date');
  const cent=setup([55,53.03]);cent.SETTINGS[M].b1[large].out=54.01;
  assert.deepEqual(cent.preview().map(x=>x.kg),[55,0.01]);
  await cent.apply();
  checkPayload(cent,0,'S70',60,54.01,2);
  checkPayload(cent,1,'S70',60,54.01,1,dates[1]);
  const fail=setup([55,55]);fail.preview();fail.loseReply=true;await fail.apply();
  assert.equal(fail.calls.length,1,'do not rely on unconfirmed previous surplus');
  const partial=setup([55,55]);partial.preview();partial.pullWhere=async()=>{};
  await partial.apply();
  assert.equal(partial.calls.length,1,'do not rely on a plan absent from readback');
  console.log('PASS selected-day surplus carry, expiry and use restrictions');
}
async function demandChanged(){
  for(const during of [false,true]){
    const c=setup();
    c.loadNeed(d);
    const row=c.requests()[0];
    assert.equal(row.need_kg,55);
    const changed=()=>{ c.beanNeeds=()=>({[bean]:18.5}); };
    if(during)c.reviewRoastSubmission=async()=>{changed();return true;};
    else changed();
    await c.sendToPlan();
    assert.equal(c.calls.length,0,'cancelled demand must not create a roast plan');
    assert.equal(c.requests()[0],row,'preserve the editable draft');
    assert.equal(c.reqDraftCalc(d).kg,0);
    c.report();
  }
  for(const change of [
    c=>{c.beanNeeds=()=>({[bean]:126.5});},
    c=>{c.tallyDay=()=>dates[1];},
    c=>{c.bwBeanLack=()=>({[bean]:62});}
  ]){
    const c=setup();
    c.loadNeed(d);
    c.ask=async()=>true;
    c.rwFreshSettings=async()=>{change(c);return true;};
    await c.sendToPlan();
    assert.equal(c.calls.length,0,'changed day, demand or batch shortage during last confirmation');
    assert.equal(c.requests().length,1);
    c.report();
  }
  const lost=setup();
  lost.loadNeed(d);
  lost.loseReply=true;
  await lost.sendToPlan();
  assert.equal(lost.calls.length,1);
  lost.loseReply=false;
  lost.beanNeeds=()=>({[bean]:18.5});
  await lost.sendToPlan();
  assert.equal(lost.calls.length,1,'unknown result must never allow a stale request after cancellation');
  assert.ok(lost.messages.at(-1).includes('새로고침'));
  lost.report();
  const manual=setup();
  manual.loadNeed(d);
  manual.setReq(manual.requests()[0].id,'need_kg',52);
  await manual.sendToPlan();
  checkPayload(manual,0,'S70',60,54,1);
  manual.report();
  const multi=setup(),other='시험원두';
  multi.DB.beans.push({name:other,id:'b2',machine:'S35_블렌드'});
  multi.SETTINGS[M].b2={[small]:{green:34,out:26}};
  multi.beanNeeds=()=>({[bean]:73.5,[other]:44.5});
  multi.loadNeed(d);
  const rpc=multi.rpc;
  multi.rpc=async(...args)=>{
    const res=await rpc(...args);
    multi.beanNeeds=()=>({[bean]:73.5});
    return res;
  };
  await multi.sendToPlan();
  assert.equal(multi.calls.length,1,'do not send cancelled second line');
  checkPayload(multi,0,'S70',60,54,2);
  assert.equal(multi.requests()[0].bean,other);
  multi.report();
  console.log('PASS stale daily demand, batch shortage, day change, editable request and in-flight cancellation');
}
(async()=>{
  await demandChanged();await ordinary();await fallback();await weekly();await daily();await guards();await carry();await readback();
  console.log('PASS immutable synthetic stock and connected LOT');
})().catch(e=>{console.error(e);process.exitCode=1;});

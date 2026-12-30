// node roastMachineProfiles.cjs path/to/index.html
// Only evaluate the pure MES helpers and request controls; no app startup, network, DB or files written.
'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const src=fs.readFileSync(process.argv[2] || require('node:path').join(__dirname,'../../index.html'),'utf8');
function part(a,b){
  const i=src.indexOf(a),j=src.indexOf(b,i+a.length);
  assert(i>=0&&j>i,'source marker '+a+' ... '+b);
  return src.slice(i,j);
}
const fn=a=>part('function '+a+'(', '\n}')+'\n}';
const script=new vm.Script([
  '"use strict";',
  part('const beanInfo = n =>','\n'),
  part('const beanOff  = b =>','\n'),
  part('const ROASTER_ORD =','const beanCmp ='),
  part('const BKG_KEY =','async function editBatchKgRules('),
  fn('virtBatchKg'),
  part('var BEAN_TYP =','function mmsSmall('),
  part('let reqRows = [];','const reqMode ='),
  part('const RWT_KEY=', 'function rwOpen('),
  fn('roastDateValid'),fn('rcvInputIssue'),
  part('function itemCard(r){','/* 그 원두의 로스터기별 행'),
  part('function roastRequestPatch(row,day){','async function sendToPlan()'),
  'async '+fn('sendRoastRows'),fn('setReq'),fn('clearManual'),fn('roastPasteInfo'),fn('csvReq'),
  'function requests(rows){if(rows)reqRows=rows;return reqRows;}',
].join('\n'), {filename:'roasting-helpers.js'});
const frozen=o=>{if(o&&typeof o==='object'){Object.values(o).forEach(frozen);Object.freeze(o);}return o;};
const plain=o=>o==null?o:JSON.parse(JSON.stringify(o));
const bean='가상블렌드',day='2026-12-30',baseKey='roast.bean.weights.v1',key='roast.bean.machine.weights.v1';
const small='machine-41',large='machine-07',off='machine-08',blocked='machine-32',missing='machine-17';
const S={green:35,out:29},L={green:60,out:54},old={green:40,out:32};
const maps={b1:{[small]:S,[large]:L,[off]:{green:100,out:99},[blocked]:L,[missing]:S},
            b2:{[small]:{green:20,out:18}},b3:{[small]:L}};
const rig=(id,name,cap_kg,active=true)=>({id,name,cap_kg,active,yield_pct:80});
const rule=(roaster_id,batch_kg,allowed=true)=>({bean,roaster_id,batch_kg,allowed});
// IDs, names, sort order, legacy weights and machine default yields all differ.
const DB=frozen({
  beans:[{id:'b1',name:bean,machine:'S35_블렌드 / S70_블렌드'},{id:'b2',name:'다른원두',machine:'S35_블렌드'},
          {id:'b3',name:'종료원두',end_date:'2026-12-29'}],
  roasters:[rig(large,'S70',70),rig(off,'P60',60,false),rig(small,'S35',35),rig(blocked,'금지',35),rig(missing,'미등록',35)],
  bean_roasters:[rule(blocked,35,false),rule(small,30),rule(large,55),rule(off,60)],
  mms:[{id:'stock',stock_kg:12}],lots:[{id:'LOT-1',qty:4}],roasting:[{id:'p',received_kg:9}],
  roast_lines:[{id:'l',plan_id:'p',bean,mms_id:'stock',green_kg:12,kg:9}]
});
const saved=JSON.stringify(DB);
const row=(rid=small,extra={})=>({id:'req',bean,need_kg:54,roaster_id:rid,...extra});
function ctx(data=maps,legacy){
  const SETTINGS=frozen({[key]:data,...(legacy?{[baseKey]:{b1:legacy}}:{})});
  const c=vm.createContext({
    DB,SETTINGS,fmt:String,xh:String,mmsCodeOf:()=>'',beanHelp:()=>'',today:()=>day,beanCmp:()=>0,
    numOf:Number,halfTyped:()=>false,typedRender:()=>{},renderReq:()=>{},$:()=>({value:day}),
    csv:(name,head,body)=>{c.sheet=plain({name,head,body});},
    can:()=>true,VIEW_AS:false,sharedLoginReady:()=>true,sharedSettingsLoaded:true,roastIssue:()=>false,
    calls:[],rpc:(name,args)=>{c.calls.push([name,plain(args)]);return {ok:true};},
  },{codeGeneration:{strings:false,wasm:false}});
  script.runInContext(c,{timeout:1500});return c;
}
// Mock only the narrow shared settings contract. Enforce write isolation and CAS expected values.
async function sharedSave(){
  const c=ctx(),server=new Map([['mat_lots',DB.lots],[baseKey,{b1:old}]]);
  const local={'momos.settings':JSON.stringify({[key]:maps})};
  let raced=null,missingAck=false;
  c.SETTINGS={[key]:maps};
  Object.assign(c,{
    dbMode:'supabase',LOGIN_USER:{name:'tester'},CURRENT_USER:'tester',SHELF_KEY:'test-shelf',
    SETTINGS_SERVER:true,bufDraft:null,bufSending:false,toast:()=>{},hasMesLoginVerified:()=>true,
    tb:k=>k,errQuiet:e=>{throw e;},
    localStorage:{getItem:k=>local[k],setItem:(k,v)=>{local[k]=v;}},
    sb:{from(table){
      assert.equal(table,'settings','only settings are queried');
      const rows=()=>[...server.entries()].map(([key,value])=>({key,value:plain(value)}));
      return {
        select(v){assert.equal(v,'key,value');return this;},order(){return this;},not(){return this;},
        async limit(){return {data:rows(),count:server.size};},
        async in(field,names){assert.equal(field,'key');return {data:rows().filter(x=>names.includes(x.key))};}
      };
    }},
    rpc:async(name,args)=>{
      c.calls.push([name,plain(args)]);
      if(name!=='set_roast_machine_weights_checked')throw Error('unexpected write: '+name);
      if(raced){server.set(key,raced);raced=null;}
      if(JSON.stringify(args.p_expected)!==JSON.stringify(server.get(key)??null))
        return {ok:false,code:'changed',message:'다른 변경이 감지됐습니다.'};
      server.set(key,plain(args.p_value));
      if(missingAck)throw Error('mock response lost');
      return {ok:true};
    },
  });
  const code=[
    part('const planSettingKeys =','async function saveSetting('),
    part('const planSaving =','async function savePlanSetting('),
    'async '+fn('savePlanSetting'),fn('planSettingPending')
  ].join('\n');
  vm.runInContext(code,c,{timeout:1500});
  await c.loadSettings();
  assert(c.sharedSettingsLoaded,'fake shared settings read');
  assert.equal(c.SETTINGS[key],undefined,'stale device cache cleared when absent from shared settings');
  assert.deepEqual(plain(c.rwProfile(bean,small)),old,'legacy survives cache cleanup');
  const initial={b1:{[small]:S}},both={b1:{[small]:S,[large]:L}};
  const pending=c.savePlanSetting(key,initial,undefined);
  assert(c.planSettingPending(),'block planning during save');
  assert(await c.savePlanSetting(key,both,undefined),'two local saves cannot overlap');
  assert.equal(await pending,'');
  assert.deepEqual(c.calls,[['set_roast_machine_weights_checked',{p_expected:null,p_value:initial,p_user_name:'tester'}]]);
  assert.deepEqual(plain(c.rwProfile(bean,small)),S);
  assert.deepEqual(plain(c.rwProfile(bean,large)),old);
  assert.equal(c.planSettingPending(),false);
  assert.equal(await c.savePlanSetting(key,both,initial),'');
  assert.deepEqual(c.calls[1][1].p_expected,initial);
  assert.deepEqual(JSON.parse(local['momos.settings'])[key],both,'cache reflects read-back');
  c.SETTINGS={};
  await c.loadSettings();
  assert.deepEqual(plain(c.rwProfile(bean,small)),S);
  assert.deepEqual(plain(c.rwProfile(bean,large)),L);
  const peer={b1:{[small]:S,[large]:{green:59,out:53}}};
  server.set(key,peer);
  assert(await c.savePlanSetting(key,initial,both),'conflicting value before save');
  assert.equal(c.calls.length,2,'stale pre-read aborts before writing');
  await c.loadSettings();
  raced=both;
  assert(await c.savePlanSetting(key,initial,peer),'conflicting value after pre-read');
  assert.deepEqual(c.calls[2][1].p_expected,peer,'checked save includes the full prior map');
  assert.deepEqual(server.get(key),both,'no overwrite of concurrent update');
  await c.loadSettings();
  missingAck=true;
  assert(await c.savePlanSetting(key,initial,both),'no success on lost response');
  assert.equal(c.planSettingPending(),true,'block planning until saved value checked');
  await c.loadSettings();
  assert.equal(c.planSettingPending(),false);
  assert.deepEqual(plain(c.rwProfile(bean,small)),S);
  assert.deepEqual(plain(c.rwProfile(bean,large)),old,'clearing only S70 falls back to legacy');
  assert.deepEqual(server.get('mat_lots'),DB.lots);
  assert.deepEqual(server.get(baseKey),{b1:old});
  assert.equal(c.calls.length,4);
  assert(c.calls.every(([n])=>n==='set_roast_machine_weights_checked'));
  console.log('PASS mock shared settings, checked save, cache reload, stale and racing updates, lost ACK guard');
}

// Exercise the real merge and import branches after decoding spreadsheet cells.
async function sheetRows(){
  const c=ctx();
  Object.assign(c,{mode:'roast',pRows:[],matchBean:n=>n===bean?bean:null,
    beanByCode:s=>s==='MMS0001'?DB.beans[0]:null,uid:()=>'test',
    mesUpsertRoast:async args=>{c.calls.push(plain(args.patch));return {ok:true};}});
  vm.runInContext([
    'function decode(nameRaw,qty,code,ex){',
    part('      const bc = code ? beanByCode(code) : null;', '\n    });'),
    '}',
    'async function mockImport(r,bean){',
    part('        const RS = roastPasteInfo({ ...r, bean });','      } else actual.mms[bean] = r.qty;'),
    '}'
  ].join('\n'),c,{timeout:1000});
  const line=(kg,n,code='',roaster='S35',date=day)=>c.decode(code?'':bean,kg,code,{roaster,date,batches:n});
  line(29,1,'MMS0001');line(58,2);line(87,3,'MMS0001');
  line(58,null);line(54,1,'MMS0001','S70');line(29,2,'','S35','2026-12-31');
  assert.deepEqual(c.pRows.map(r=>[r.roaster,r.qty,r.batches]),[
    ['S35',174,6],['S35',58,null],['S70',54,1],['S35',29,2]
  ]);
  for(const r of c.pRows)await c.mockImport(r,r.bean);
  assert.deepEqual(c.calls.map(p=>[p.roaster,p.plan_kg,p.batches,p.batch_kg]),[
    ['S35',174,6,35],['S35',58,2,35],['S70',54,1,60],['S35',29,2,35]
  ],'total is never multiplied by batch count for a configured machine');
  console.log('PASS Excel code/name merge, separate dates, machines, automatic and explicit counts, retained totals');
}
// Execute the actual request submission loop using synthetic dispatches only.
async function dispatch(){
  const c=ctx();
  let serial=0,ack=false;
  Object.assign(c,{
    sb:{},planSettingPending:()=>false,roastRequestRetry:new Map(),
    incomingNow:()=>[],roastBeanState:()=>'',openLines:()=>[],
    reviewRoastSubmission:async()=>true,renderAll:()=>{},toast:()=>{},gotoIn:()=>{},go:()=>{},
    uid:()=>String(++serial),rpc:async(name,args)=>{
      c.calls.push([name,plain(args)]);
      return ack?{ok:true,plan_id:'mock-plan'}:null;
    }
  });
  c.requests([row()]);
  await c.sendRoastRows();
  assert.equal(c.calls.length,1);
  assert.equal(c.calls[0][0],'save_roast_weights');
  assert.deepEqual(c.calls[0][1].p_rows,[{green_kg:35,kg:29},{green_kg:35,kg:29}]);
  assert.equal(c.requests().length,1,'unknown result keeps draft');
  ack=true;
  c.setReq('req','roaster_id',large);
  await c.sendRoastRows();
  assert.equal(c.calls.length,1,'unknown result cannot be retried on another machine');
  c.setReq('req','roaster_id',small);
  await c.sendRoastRows();
  assert.deepEqual(c.calls[1],c.calls[0],'unchanged retry preserves key');
  assert.equal(c.requests().length,0,'verified result removes draft');
  c.requests([row(large)]);
  c.reviewRoastSubmission=async()=>{c.setReq('req','roaster_id',small);return true;};
  await c.sendRoastRows();
  assert.equal(c.calls.length,2,'changing the selected machine during review cancels dispatch');
  console.log('PASS request submission, unknown result, idempotency and review guard');
}
async function main(){
  const c=ctx(),before=JSON.stringify(c.SETTINGS);
  assert.deepEqual(plain(c.rwProfile(bean,small)),S,'S35 profile by IDs');
  assert.equal(c.virtBatchKg(bean),54,'exclude inactive and blocked machines from virtual output');
  assert.equal(c.beanTypKg(bean,'S35'),29);
  assert.equal(c.beanTypKg(bean,'S70'),54);
  assert.equal(c.isBigBatch(bean,54,'S70'),false,'S70 output should not trigger a S35 warning');
  assert.equal(c.isBigBatch(bean,54,'S35'),true);
  assert.equal(c.isSmallBatch(bean,25,0,'S70'),true);
  assert.equal(c.isSmallBatch(bean,25,0,'S35'),false);
  assert.deepEqual(plain(c.rwProfile(bean,large)),L,'S70 profile by IDs');
  assert.equal(c.rwProfile(bean),null,'no implicit device');
  assert.equal(c.rwProfile(bean,'S35'),null,'device name is not an ID');
  assert.equal(c.rwProfile('종료원두',small),null,'inactive bean');
  assert.deepEqual(plain(c.rwProfile('다른원두',small)),{green:20,out:18},'separate bean');
  assert.equal(c.rwMachineId(' s 35 '),small,'normalized name');
  assert.equal(c.rwMachineId('70'),large,'unambiguous machine rank');
  assert.equal(c.rwMachineId('P60'),'','inactive equipment');
  const sameRank=ctx();
  sameRank.DB={...DB,roasters:[rig('sample','S35-2',35),...DB.roasters]};
  assert.equal(sameRank.rwMachineId('S35'),small,'exact name beats alias');
  assert.equal(sameRank.rwMachineId('35'),'','ambiguous short code');
  const legacy=ctx({b1:{[large]:L}},old);
  assert.deepEqual(plain(legacy.rwProfile(bean)),old);
  assert.deepEqual(plain(legacy.rwProfile(bean,small)),old);
  assert.deepEqual(plain(legacy.rwProfile(bean,large)),L);
  assert.equal(legacy.reqCalc(row(small)).out,64);
  assert.equal(legacy.reqCalc(row(large)).out,54);
  assert.equal(ctx({}).capFor(bean,small),30,'old bean/machine capacity');
  assert.equal(ctx({}).reqCalc(row(small)).per,24,'no saved pair → machine yield');
  for(const v of [{green:0,out:1},{green:35,out:35.01},{green:12.345,out:10},{green:30},{green:1e4,out:30}]){
    assert.equal(ctx({b1:{[small]:v}}).rwProfile(bean,small),null,'reject malformed '+JSON.stringify(v));
    assert.equal(typeof c.rwPair(v.green,v.out),'string');
  }
  for(const rid of [off,blocked,missing,'unknown']){
    assert.equal(c.rwProfile(bean,rid),null,'blocked profile '+rid);
    assert.equal(legacy.rwProfile(bean,rid),null,'legacy cannot override blocked '+rid);
    assert.equal(c.capFor(bean,rid),0,'a profile cannot enable '+rid);
    assert.equal(c.reqCalc(row(rid,{cap_kg:20,green_kg:60})).out,0);
  }
  const request=row();
  c.requests([request]);
  const calc=()=>{const {base,cap,per,n,green,out,auto}=c.reqCalc(request);return [base,cap,per,n,green,out,auto];};
  assert.deepEqual(calc(),[35,35,29,2,70,58,true]);
  assert.match(c.itemCard(request),/35kg → (?:원두 )?29kg/);
  const stamp=c.roastRequestStamp(request,day);
  c.setReq('req','roaster_id',large);
  assert.notEqual(c.roastRequestStamp(request,day),stamp);
  assert.deepEqual(calc(),[60,60,54,1,60,54,true]);
  assert.match(c.itemCard(request),/60kg → (?:원두 )?54kg/);
  c.setReq('req','cap_kg','30');
  assert.deepEqual(calc(),[60,30,27,2,60,54,true],'one-time input uses chosen machine ratio');
  c.setReq('req','batches','3');
  assert.deepEqual(calc(),[60,30,27,3,90,81,false]);
  c.setReq('req','green_kg','45');
  assert.deepEqual(calc(),[60,30,27,1.5,45,40.5,false]);
  assert.equal(c.rwFromRequest(request,c.roastRequestPatch(request,day),'key'),null,'no silent redistribution');
  c.setReq('req','roaster_id',small);
  assert.deepEqual(calc(),[35,35,29,2,70,58,true],'previous manual input cleared when switching device');
  c.setReq('req','cap_kg','32');
  c.setReq('req','bean','다른원두');
  assert.deepEqual(calc(),[20,20,18,3,60,54,true],'previous manual input cleared when switching bean');
  c.setReq('req','bean',bean);
  c.clearManual('req');
  c.setReq('req','roaster_id',small);
  assert.deepEqual(calc(),[35,35,29,2,70,58,true]);
  const loads=c.reqLoad([]);
  assert.equal(c.pickRoaster(bean,54,loads),large,'S70 yields exactly 54');
  assert.equal(c.pickRoaster(bean,29,loads),small,'S35 yields exactly 29');
  const decimal=ctx({b1:{[small]:{green:35.01,out:29.01}}});
  assert.equal(decimal.reqCalc(row(small,{need_kg:145.05})).n,5);
  assert.equal(decimal.reqCalc(row(small,{need_kg:145.06})).n,6);
  for(const [rid,name,a,b,n] of [[small,'S35',35,29,2],[large,'S70',60,54,1]]){
    const r=row(rid),p=c.roastRequestPatch(r,day);
    assert.deepEqual(plain(p),{plan_date:day,bean,roaster:name,batch_kg:a,plan_kg:n*b,batches:n});
    const args=c.rwFromRequest(r,p,'key');
    assert.equal(args.p_plan.roaster,name);
    assert.equal(args.p_plan.batch_kg,a);
    assert.deepEqual(plain(args.p_rows),Array(n).fill({green_kg:a,kg:b}));
    const past=(qty,batches)=>c.roastPasteInfo({bean,roaster:name,qty,batches,date:day});
    const info=past(54);
    assert.deepEqual([info.rid,info.rname,info.cap,info.batches],[rid,name,a,n]);
    assert.equal(past(b+.01).batches,2,'Excel quantity compared with output');
    assert.equal(past(b).batches,1);
    assert.equal(past(b,3).batches,3,'retain entered batch count');
  }
  const args=c.rwBatchArgs({bean,plan_date:day,roaster:'S35'},[{...S},{green:34,out:28.5}],'abc');
  assert.equal(args.p_plan.batch_kg,null,'mixed charge');
  assert.deepEqual(plain(args.p_rows),[{green_kg:35,kg:29},{green_kg:34,kg:28.5}]);
  for (const delta of [{done:true},{mms_id:'stock'},{bean:'다른원두'},{plan_id:'other'}]){
    const line={id:'known',plan_id:'p',bean,...delta};
    assert.throws(()=>c.rwBatchArgs({id:'p',bean,plan_date:day},[{line,...S}],'abc'),/입고|계획/);
  }
  assert.equal(c.rcvInputIssue(bean,day,day,1,28,{green_kg:28},{roaster:'S35'}),'');
  assert.match(c.rcvInputIssue(bean,day,day,1,28.01,{green_kg:28},{roaster:'S35'}),/투입/);
  c.VIEW_AS=true;await assert.rejects(()=>c.rwSend(args));c.VIEW_AS=false;
  c.sharedSettingsLoaded=false;await assert.rejects(()=>c.rwSend(args));c.sharedSettingsLoaded=true;
  c.can=()=>false;await assert.rejects(()=>c.rwSend(args));c.can=()=>true;
  assert.equal(c.calls.length,0,'unauthorized mock saves');
  await c.rwSend(args);
  assert.deepEqual(c.calls,[['save_roast_weights',plain(args)]]);
  c.requests([row(large,{id:'req2'}),row(small)]); c.csvReq();
  const {head,body}=c.sheet;
  assert.deepEqual(body[0].slice(8,14),[35,35,29,2,58,70]);
  assert.deepEqual(body[1].slice(8,14),[60,60,54,1,54,60]);
  assert.equal(body[2].length,head.length,'CSV totals align with headings');
  assert.deepEqual(body[2].slice(11,14),[3,112,130]);
  await sheetRows();
  await dispatch();
  await sharedSave();
  assert.equal(JSON.stringify(c.SETTINGS),before,'request modifications do not overwrite defaults');
  assert.equal(JSON.stringify(DB),saved,'stock, LOT, plans and received lines remain unchanged');
  console.log('PASS independent bean×machine defaults, legacy fallback, blocked machines, switching, manual & decimal overrides, assignment, Excel, CSV, plan rows, received lines, permissions and immutable sample stock/LOT');
}
main().catch(error=>{console.error(error);process.exitCode=1;});

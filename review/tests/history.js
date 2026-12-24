(async function testBatchHistory(){
  if(sb||SB_URL||SB_KEY)throw Error('not isolated');
  const qs=s=>document.querySelector(s);
  let checks=0;
  function check(v,c){if(!v)throw Error('assert '+(checks+1)+' '+c);checks++}
  const digest=()=>JSON.stringify([DB.mms,DB.adjust,DB.stock_moves,DB.usages,DB.orders,DB.logs,DB.consumptions]);
  const clone=x=>JSON.parse(JSON.stringify(x));
  const delay=async()=>{for(let i=0;i<9;i++)await Promise.resolve()};
  function setRoleQA(role){
    ROLE=role;
    LOGIN_USER={id:'a0000000-0000-4000-8000-000000000001',role,system_admin:false,name:'시험 계정',active:true};
    VIEW_AS=null; CURRENT_USER='시험 계정'; IS_ADMIN_SESSION=role==='admin';
  }
  const uidN=(a,i)=>a+'0000000-0000-4000-8000-'+String(i).padStart(12,'0');
  const bean='QA블렌드', prev='2026-10-01',day='2026-10-02', at=day+'T09:00:00+09:00',at2=day+'T10:00:00+09:00';
  const from=uidN(1,1),to=uidN(1,2),out=uidN(2,1),inc=uidN(2,2),n1=uidN(2,3),n2=uidN(2,4);
  const product={...P(bean,1000,0,0,{code:'TEST1',ica:false,std:1000,name:'시험 상품 1kg'}),id:uidN(5,1)};
  DB.products=[product];seedDerived();
  setRoleQA('admin');
  $('personalLoginGate')?.remove();
  document.querySelectorAll('.screen').forEach(el=>el.classList.toggle('on',el.id==='s-stock'));
  $('navWho').textContent='독립 UI 시험 · 가상 원두';$('updBar').style.display='none';
  if(innerWidth<650)document.body.classList.add('mobile');
  document.documentElement.dataset.theme='light';
  const req=[],reads=[];
  let rows,mode='standard';
  function reset(f='standard'){
    mode=f;setRoleQA('admin');
    const prior=f==='used';
    const a={id:from,bean,roast_date:prev,in_date:prev,batch:1,stock_kg:0,in_kg:8.125,hold:false};
    const b={id:to,bean,roast_date:day,in_date:day,batch:1,stock_kg:prior?7.520:20.500,in_kg:12.375,hold:false};
    const mv=(id,m,kind,before,after,note)=>({id,bean,kind,ref_id:m.id,batch_code:bean+'-'+m.roast_date.slice(2).replace(/-/g,'')+'01',batch_full:batchFull(m),roast_date:m.roast_date,batch:1,adj_date:day,before,after,delta:after-before,note,user:'시험 계정',at});
    const adj=[mv(out,a,'잔량 이월(출)',8.125,0,'→ 2026-10-02-01 배치로 이월 · 시험'),mv(inc,b,'잔량 이월(입)',12.375,20.5,'← 2026-10-01-01 배치에서 이월 · 시험')];
    const moves=adj.map((v,i)=>({id:uidN(3,i+1),kind:'원두',ref_type:'carry',ref_id:v.id,mms_id:v.ref_id,bean,qty:v.delta,unit:'kg',reason:v.kind,note:v.note,move_date:day,at:v.at}));
    if(prior)moves.push({id:uidN(3,9),kind:'원두',ref_type:'log',ref_id:uidN(4,1),mms_id:to,bean,qty:-12.980,unit:'kg',reason:'생산',move_date:day,at:at2});
    const usages=[];
    rows={mms:[a,b],adjust:adj,stock_moves:moves,usages,orders:[],logs:[],consumptions:[]};
    Object.assign(DB,clone(rows));req.length=0;reads.length=0;
  }
  function display(m=from){openBatchHist(m);check(qs('#bhOne')?.dataset.id===m,'batch history');}
  function pass(label){check(externalCalls===0,'network');document.title='PASS '+innerWidth+' '+label+' checks='+checks+' network='+externalCalls+' reads='+reads.length+' rpc='+req.length;}
  reset();display();check(qs('#bhOne').innerText.includes('합치기'),'carry visible');
  if(QA_MODE==='smoke')return pass('fixture');
  const copyResponse=x=>({data:clone(x),error:null});
  const issues=[];
  const query=(table,op,col,values)=>{
    const key=table.replace(/^momos_/,'');
    reads.push([key,col,op]);
    if(!Array.isArray(rows[key])){issues.push('unexpected select '+table);return {data:null,error:{message:'table not mocked'}};}
    const many=Array.isArray(values)?values:[values];
    if(mode==='lostread'&&key==='adjust')return {data:null,error:{message:'test read failed'}};
    const found=rows[key].filter(r=>many.includes(r[col]));
    return copyResponse(found);
  };
  const fake={
    from(table){return {select(cols){return {
      in:(col,values)=>Promise.resolve(query(table,'in',col,values)),
      eq:(col,value)=>Promise.resolve(query(table,'eq',col,value)),
    }}}},
    async rpc(method,p){
      req.push([method,clone(p)]);
      if(method!=='admin_undo_carry'){issues.push('unexpected RPC '+method);return {data:null,error:{message:'wrong method'}};}
      if(p.p_out!==out||p.p_in!==inc){issues.push('wrong pair '+Object.keys(p));return copyResponse({ok:false,code:'pair'});}
      if(mode==='denied')return copyResponse({ok:false,code:'deny',message:'관리자만 처리할 수 있습니다'});
      if(mode==='invalid')return copyResponse({ok:true});
      if(mode==='network')return {data:null,error:{message:'Network request failed'}};
      if(mode==='stale')return copyResponse({ok:false,code:'changed',message:'이미 달라진 잔량'});
      if(mode==='used'){issues.push('sent risky reversal');return copyResponse({ok:false,code:'used'});}
      rows.mms[0].stock_kg=8.125;rows.mms[1].stock_kg=12.375;
      const opposites=rows.adjust.slice(0,2).map((orig,i)=>({...orig,id:i?n2:n1,kind:'합치기 취소',undo_of_carry:orig.id,undo_peer:i?out:inc,before:orig.after,after:orig.before,delta:-orig.delta,note:'실물 분리 확인',at:at2}));
      rows.adjust.push(...opposites);
      rows.stock_moves.push(...opposites.map((adj,i)=>({id:uidN(3,i+3),kind:'원두',ref_type:'carry_undo',ref_id:adj.id,mms_id:adj.ref_id,bean,qty:adj.delta,unit:'kg',reason:adj.kind,note:adj.note,move_date:day,at:at2,reverses:uidN(3,i+1)})));
      await delay();
      if(mode==='lostreply')throw Error('disconnected after commit');
      if(mode==='badref')rows.stock_moves[2].reverses=null;
      if(mode==='crossed'){
        rows.stock_moves[2].reverses=rows.stock_moves[1].id;
        rows.stock_moves[3].reverses=rows.stock_moves[0].id;
      }
      if(mode==='oldread'){rows.mms[0].stock_kg=0;rows.mms[1].stock_kg=20.5}
      if(mode==='newread')rows.mms[1].stock_kg=11.875;
      if(mode==='oldadjust')rows.adjust[2].after=null;
      if(mode==='missing_original')rows.stock_moves.shift();
      return copyResponse({ok:true,out_id:out,in_id:inc,undo_out:n1,undo_in:n2});
    },
  };
  sb=fake;dbMode='supabase';
  const btn=()=>qs('#bhDlg button[data-carry-review]');
  const promptReason='실물 분리 완료 확인';
  const blocked=()=>!qs('#cuSubmit')||qs('#cuSubmit').disabled;
  function fill(id,v){const e=$(id);check(!!e,'input '+id); e.value=v;
    for(const ev of ['input','change'])e.dispatchEvent(new Event(ev,{bubbles:true}));}
  async function panel(){
    check(!!btn()&&!btn().disabled,'actionable admin button');
    btn().click();await delay();
    check(!!$('cuPanel'),'panel rendered '+$('toast')?.textContent);
  }
  async function ready(validate){
    await panel();
    check(!qs('#cuConfirm')||qs('#cuConfirm').disabled,'no instant confirm');
    check(blocked(),'initial approval disabled');
    if(!$('cuFrom')) throw Error($('cuPanel').innerText+' records '+DB.adjust.map(x=>x.batch_full+' '+x.note+' '+x.at+' '+x.delta).join(','));
    check(!$('cuFrom').value&&!$('cuTo').value,'do not pre-fill physical measurements');
    check(!$('cuSeparate').checked,'physical separation not assumed');
    fill('cuFrom','8.125'); fill('cuTo','12.375');
    check(blocked(),'without checkbox/reason');
    $('cuSeparate').click();await delay();
    check(blocked(),'missing reason');
    fill('cuReason','    ');check(blocked(),'whitespace reason');
    fill('cuReason',promptReason);
    if(validate){
      $('cuSeparate').click();await delay();check(blocked(),'physical mixing unchecked');
      $('cuSeparate').click();
      for(const [id,x] of [['cuFrom',''],['cuFrom','8.124'],['cuTo',''],['cuTo','12.370'],['cuTo','-2.1']]){
        fill(id,x);check(blocked(),'blocked measurement '+id+'='+x);
        fill(id,id==='cuFrom'?'8.125':'12.375');
      }
    }
    await delay();check(!blocked(),'complete valid state '+$('cuPanel').innerText.slice(-100));
    check(!req.length,'no implicit RPC');
    check($('cuPanel').scrollWidth<=$('cuPanel').clientWidth+2,'panel width');
    const b=$('cuSubmit').getBoundingClientRect();
    check(b.width>0&&b.left>=-1&&b.right<=innerWidth+1,'submit in visible width '+[b.left,b.right]);
  }
  async function submit(){
    $('cuSubmit').click();await delay();
    check(!!$('cuConfirm')&&!$('cuConfirm').disabled,'final confirm button');
    check(req.length===0,'separate final confirmation');
    const button=$('cuConfirm');button.click();button.click();
    for(let i=0;i<5;i++)await delay();
    check(req.length===1,'one RPC on double-click '+req.length);
    check(issues.length===0,'mock mismatch '+issues.join(','));
  }
  const mmsStock=()=>[from,to].map(id=>Number(DB.mms.find(m=>m.id===id)?.stock_kg)).join('/');
  if(QA_MODE==='used'){
    reset('used');display();await panel();
    check(blocked()&&$('cuPanel').innerText.includes('자동 취소 불가'),'used stock warning');
    return pass('used');
  }
  if(QA_MODE==='confirm'){reset();display();await ready(false);return pass('form');}
  for(const role of ['floor','qc','lead','ship']){
    setRoleQA(role);display();
    check(!btn(),'unauthorized '+role);
  }
  setRoleQA('admin');VIEW_AS={sys:false,role:'admin'};display();
  check(!btn(),'view-as suppression');VIEW_AS=null;
  setRoleQA('floor');ROLE='admin';display();check(!btn(),'role spoof');
  setRoleQA('admin');
  DB.mms[0].in_kg=9.125;
  DB.usages.push({id:uidN(8,1),mms_id:from,kg:1,reason:'시험 사용',bean,use_date:prev,at:prev+'T10:00:00+09:00'});
  display();
  const old=qs('#bhOne tr[data-usage] button');
  check(old?.innerText.includes('취소'),'legacy action preserved');
  const before=digest();
  ASK_SKIP=1;old.click();await delay();ASK_SKIP=0;
  check($('dlg').style.display==='flex'&&$('dlgTitle').innerText.includes('사용'),'legacy usage prompt');
  $('dlgNo').click();await delay();
  check(req.length===0&&digest()===before,'legacy cancel no write');
  reset('used');display();const usedBefore=digest();await panel();
  check(blocked()&&$('cuPanel').innerText.includes('자동 취소 불가'),'used stock warning');
  check(req.length===0&&digest()===usedBefore,'used no write');
  reset();display();
  for(const flag of ['대기','생산중','진행중','일시정지']){
    reset();DB.orders=[{status:flag,product_id:product.id,serial_full:day+'-01'}];display();await panel();
    check(blocked() && $('cuPanel').innerText.includes('작업')||blocked() && $('cuPanel').innerText.includes('지시'),'order '+flag);
  }
  reset();DB.orders=[{status:'대기',product_id:product.id,serial_full:'2026-09-02-01',serial:'0201',batch_plan:'TEST-26090201 5kg'}];display(to);await ready(false);
  for(const [name,status,serial_full,serial,batch_plan,stop] of [
    ["34-multi-dated", "생산중", "2026-12-09-02 + 2026-10-02-01", null, null, true],
    ["35-multi-compact", "대기", "26100902+26100101", null, null, true],
    ["36-full-long", "대기", null, "2026100201", null, true],
    ["37-legacy", "대기", "  ", "0902·0101", null, true],
    ["38-empty", "  ", "2026-10-01-01", null, null, true],
    ["39-unknown", null, "26100201", null, null, true],
    ["40-other-full", "대기", "2025-10-01-01 + 2025-10-02-01", "0101·0201", null, false],
    ["41-other-compact", "대기", "25100101+25100201", "0101·0201", null, false],
    ["42-plan-other", "대기", null, "0101·0201", "QA-25100101 8kg + QA-25100201 12kg", false],
    ["43-plan-match", "대기", "2026-09-02-01", "0201", "QA-26090201 12kg + QA-26100101 8kg", true],
    ["44-done", "생산완료", "2026-10-01-01", null, null, false],
    ["45-boundary", "대기", "20261001010", null, null, false],
    ["46-short-plan", "생산중", null, "0101", "QA-26100101 8kg", true]
  ]){
    reset();DB.orders=[{status,serial_full,serial,batch_plan,product_id:product.id}];display();await panel();
    check(stop ? !$('cuSubmit') && $('cuPanel').innerText.includes('지시가 연결') : !!$('cuSubmit'), 'batch match '+name);
    check(req.length===0,'read only '+name);
  }
  reset();DB.mms[0].hold=true;display();await panel();check(blocked(),'held');
  reset();DB.mms[0].roast_date='2025-10-01';display();await panel();check(blocked(),'same date last year');
  reset();DB.adjust.push({...DB.adjust[1],id:uidN(2,99)});display();await panel();check(blocked(),'ambiguous event');
  reset();DB.stock_moves.push({...DB.stock_moves[0],ref_id:uidN(3,111),at:at2,qty:0});display();await panel();check(blocked(),'later movement net zero');
  reset();display();await ready(false);$('cuSubmit').click();DB.mms[1].stock_kg=18;$('cuConfirm').click();await delay();check(req.length===0&&blocked(),'stale confirm');
  reset('used');DB.mms[0].stock_kg=7.445;DB.mms[1].stock_kg=0;
  DB.adjust.push(...DB.adjust.slice(0,2).map((x,i)=>({...x,id:i?n2:n1,kind:'합치기 실측 정정',delta:i?-7.52:7.445,at:at2,before:i?7.52:0,after:i?0:7.445,note:'실물 분리 · 원이월 '+x.id})));
  for(const dest of [from,to]){
    display(dest);
    check(!btn(),'manual correction cannot be reversed again');
    check(qs('#bhOne').innerText.includes('합치기 실측 정정 완료'),'closed on count');
    check(!qs('#bhOne').innerText.includes('원이월 '),'internal ID not rendered');
    check(!qs('#bhOne').innerText.includes('-0kg'),'no negative zero');
  }
  check(!carryIn(DB.mms[1]).length&&!carryOut(DB.mms[0]).length,'no double count on field card');
  for(const failMode of ['lostreply','lostread','badref','oldread','newread','oldadjust','crossed','missing_original']){
    reset(failMode);display();const d=digest();await ready(false);await submit();
    check(req.length===1&&rows.adjust.length===4&&digest()===d,'commit unknown, no local mutations or blind repeat '+failMode);
    check($('cuPanel').innerText.includes('미확인'),'tell staff about unverified result');
    Object.assign(DB,clone(rows));display();check(!btn(),'reload protects confirmed reversal');
  }
  for(const failMode of ['denied','stale','invalid','network']){
    reset(failMode);display();const d=digest();await ready(false);await submit();
    check(digest()===d&&mmsStock()==='0/20.5','refused or unresolved '+failMode);
  }
  reset();display();await ready(true);await submit();
  check(mmsStock()==='8.125/12.375','restored stocks '+mmsStock()+' '+$('toast')?.textContent+' '+JSON.stringify(reads));
  check(DB.adjust.length===4&&DB.adjust.filter(x=>x.undo_of_carry).length===2,'adjustments refreshed');
  check(DB.stock_moves.length===4&&DB.stock_moves.filter(x=>x.reverses).length===2,'moves refreshed');
  check(Object.values(req[0][1]).includes(promptReason)&&Object.values(req[0][1]).includes(true),'reason and checkbox');
  check([8.125,12.375].every(x=>Object.values(req[0][1]).some(v=>+v===x)),'measurements submitted');
  check(carryIn(DB.mms.find(m=>m.id===to)).length===0,'inbound aggregate');
  check(carryOut(DB.mms.find(m=>m.id===from)).length===0,'outbound aggregate');
  check(!btn()||btn().disabled,'no second action');
  check(qs('#bhOne').innerText.includes('취소'),'cancel marker');
  for(const id of [to,from]){
    display(id);check(!btn()||btn().disabled,'reverse not offered on '+(id===to?'receipt':'source'));
    const summary=qs('#bhOne').children[1].innerText.replace(/\s+/g,'');
    check(summary.includes('합치기(나감)0kg')&&summary.includes('합치기(들어옴)0kg'),'corrected header '+summary);
  }
  check(req.length===1&&issues.length===0,'exact call count');
  const undoCalls=req.slice();
  const carryCalls=[];
  function preMerge(){
    reset();
    DB.mms.find(m=>m.id===from).stock_kg=8.125;
    DB.mms.find(m=>m.id===to).stock_kg=12.375;
    DB.adjust=[]; DB.stock_moves=[];
    sb={...fake,async rpc(method,p){
      if(method!=='carry_batch_kg')throw Error('unexpected carry RPC');
      carryCalls.push(p);
      return copyResponse({ok:true,kg:8.125,from_after:0,to_after:20.5});
    }};
  }
  const runMerge=()=>carryBatchKg(from,to,8.125,'시험');
  preMerge();
  const success=await runMerge();
  check(success.ok===true&&carryCalls.length===1&&mmsStock()==='0/20.5','carry confirmed '+JSON.stringify(success)+' '+mmsStock());
  check(DB.adjust.length===2,'carry history refreshed');
  preMerge();
  rows.adjust.push({...rows.adjust[0],id:n1,kind:'합치기 취소',undo_of_carry:out,delta:8.125,at:at2});
  check((await runMerge()).code==='changed'&&carryCalls.length===1,'stale screen before carry');
  preMerge(); mode='lostread';
  check((await runMerge()).code==='unavailable'&&carryCalls.length===1,'failed preflight');
  for(const fault of ['wrongStock','missingPeer','badTime','badNote','wrongDate','excessRows']){
    preMerge();
    if(fault==='wrongStock')rows.mms[1].stock_kg=19.5;
    if(fault==='missingPeer')rows.adjust.pop();
    if(fault==='badTime')rows.adjust[1].at=at2;
    if(fault==='badNote')rows.adjust[1].note='unrelated';
    if(fault==='wrongDate')rows.adjust[1].batch_full='2025-10-02-01';
    if(fault==='excessRows')rows.adjust.push(...Array(999).fill(rows.adjust[1]));
    const before=digest(), last=carryCalls.length;
    const decision=await runMerge();
    check(decision.ok===false&&decision.code==='carry_unverified'&&digest()===before&&carryCalls.length===last+1,'unconfirmed carry '+fault);
  }
  preMerge();
  const generationRow={...rows.adjust[0],id:n1,kind:'합치기 취소',undo_of_carry:uidN(2,20),delta:8.125,at:prev+'T09:00:00+09:00'};
  DB.adjust=[clone(generationRow)];rows.adjust.push(generationRow);
  check((await runMerge()).ok&&carryCalls[carryCalls.length-1].p_idempotency.endsWith('-after-'+n1),'new key after reversal');
  preMerge();
  const part=await carryBatchKg(from,to,9,'시험');
  check(!part.ok&&part.code==='partial'&&mmsStock()==='0/20.5','partial amount update and stop');
  check(issues.length===0,'merge unexpected calls');sb=fake;
  reset();req.push(...undoCalls);
  pass('admin reversal and carry verification');
})().catch(e=>document.title='FAIL '+e.message+' '+String(e.stack).slice(0,105));

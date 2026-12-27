'use strict';
// node receive4.cjs index.html — synthetic local state. No remote client or production data.
const assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const src=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(begin,end='\n'){
  const i=src.indexOf(begin),j=src.indexOf(end,i+begin.length);
  assert(i>=0&&j>i,begin);
  return src.slice(i,j);
}
const funcs=['editLogLive','editLogKg','editLogWeightNotice','mesTell','receiveCell','receiveCheck','fixLog',
  'saveEdit','mesSetLogSign','unsign','mesConfirmReceive','idemHit','idemPut','localTx','rpc'];
const script=new vm.Script([
  part('const statusOf ='),part('const LOG_VOID =','function statusBadge('),
  part('const MES_ERR =',';')+';',
  ...funcs.map(name=>{
    const m=src.match(new RegExp('^(?:async )?function '+name+'\\([^\\n]*?\\{[\\s\\S]*?^\\}', 'm'));
    assert(m,name);return m[0];
  })
].join('\n'));
function fixture(patch={}){
  const l={id:'L',product_id:'P',qty_ea:100,status:'pending',...patch};
  const DB={logs:[l],idempotency_keys:[]}, audit=[],saves=[],messages=[],corrections=[],prompts=[];
  let seq=0;
  const c={l,DB,audit,saves,messages,corrections,prompts,keys:[],pName:()=>'QA',renderLog(){},
    CURRENT_USER:'QC',nowISO:()=> 'T',uid:()=>++seq,sb:null,teamOrderWarning:()=>null,
    save:(t,r)=>saves.push([t,r.id||r.key]),logAudit:label=>audit.push(label),
    requireUser:async()=>true,fmt:String,fmtDT:()=>'',prodById:()=>({name:'QA',std_g:200}),
    round3:n=>Math.round(n*1000)/1000,stdKg:(p,q)=>p.std_g*q/1000,
    toast:m=>messages.push(m),renderAll(){},quickRender(){},errQuiet(){},
    qty:'100',choice:'revision',step(){},
    askText:async (m,d,t)=>{prompts.push(t);c.step(t);return t==='수정요청'?'재확인':c.qty},
    ask:async (m,o)=>{prompts.push(o.title);c.step(o.title);return o.choices?c.choice:true},
    mesCorrectLog:async a=>{
      corrections.push([a.log_id,a.new_qty]);c.keys.push(a.idem);
      l.status='void';l.voided_at='T';
      DB.logs.push({id:'N',status:'pending',product_id:'P',qty_ea:a.new_qty});
      return {ok:true,new_log_id:'N'};
    }};
  script.runInNewContext(c,{timeout:1000,contextCodeGeneration:{strings:false,wasm:false}});
  c.setSign=(kind,on,idem='S')=>c.mesSetLogSign({log_id:'L',kind,on,idem});
  c.submit=(qty,idem='A')=>c.mesConfirmReceive({log_id:'L',received:qty,idem});
  return c;
}
let ok=0,bad=0;
async function check(name,fn){
  try{await fn();ok++}catch(e){bad++;if(bad<=6)console.error('FAIL',name,e.message.slice(0,180))}
}
function untouched(c){
  assert.deepEqual([c.saves.length,c.audit.length,c.corrections.length,c.DB.idempotency_keys.length],[0,0,0,0]);
}
(async()=>{
  for(const [name,patch,code='receipt_conflict'] of [
    ['승인 완료',{status:'approved',received_qty:100}],
    ['수정요청',{status:'revision',received_qty:80}],
    ['기존 승인',{status:null,received_by:'A'}],
    ['미지원 상태',{status:'unknown'}],
    ['취소',{status:'void'},'void_receipt'],
    ['취소 시각',{voided_at:'T'},'void_receipt'],
    ['취소 분개',{void_of:'X'},'void_receipt']
  ]){
    await check(name+' 화면',async()=>{
      const c=fixture(patch);await c.receiveCheck('L');untouched(c);assert.equal(c.prompts.length,0);
    });
    await check(name+' 로컬',async()=>{
      const c=fixture(patch), before=JSON.stringify(c.DB);const r=await c.submit(95);
      assert.equal(r.code,code);untouched(c);assert.equal(JSON.stringify(c.DB),before);
    });
  }
  for(const state of ['pending','fixed',null]){
    for(const qty of [100,80,0]){
      await check('정상 '+state+' '+qty,async()=>{
        const c=fixture({status:state,received_by:state==='fixed'?'old':null});
        assert.match(c.receiveCell(c.l),/receiveCheck/);
        c.qty=String(qty);await c.receiveCheck('L');
        assert.equal(c.l.status,qty===100?'approved':'revision');
        assert.equal(c.l.received_qty,qty);assert.equal(c.l.qty_diff,qty-100);
        assert.equal(c.audit.length,1);assert.equal(c.DB.idempotency_keys.length,1);
      });
    }
  }
  for(const stage of ['수령 확인','수량 불일치','수정요청','수령 수량으로 정정']){
    for(const status of ['approved','revision','fixed','void']){
      await check(stage+' 도중 '+status,async()=>{
        const c=fixture();c.qty=stage==='수령 확인'?'100':'80';c.choice=stage==='수정요청'?'revision':'accept';
        c.step=t=>{if(t===stage)c.DB.logs=[{...c.l,status}]};
        await c.receiveCheck('L');assert.equal(c.prompts.at(-1),stage);untouched(c);
        assert.equal(c.DB.logs[0].status,status);
      });
    }
  }
  for(const badQty of [null,undefined,'',-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1]){
    await check('수령 수량 '+String(badQty),async()=>{
      const c=fixture();assert.equal((await c.submit(badQty)).code,'bad_qty');untouched(c);
    });
  }
  for(const first of [80,100]){
    await check('로컬 재시도 및 별도 요청 '+first,async()=>{
      const c=fixture();const a=await c.submit(first);assert(a.ok);
      const before=JSON.stringify(c.DB);const retry=await c.submit(first);assert(retry.ok&&retry.replayed);
      assert.equal((await c.submit(first===100?80:100,'B')).code,'receipt_conflict');
      assert.equal(JSON.stringify(c.DB),before);assert.equal(c.audit.length,1);assert.equal(c.saves.length,2);
    });
    await check('동시에 연 수령 창 '+first,async()=>{
      const c=fixture(), answers=[];
      c.askText=async (m,d,t)=>t==='수정요청'?'재확인':new Promise(resolve=>answers.push(resolve));
      const a=c.receiveCheck('L'),b=c.receiveCheck('L');
      await new Promise(resolve=>setImmediate(resolve));assert.equal(answers.length,2);
      answers[0](String(first));await a;
      const before=JSON.stringify(c.DB);
      answers[1](first===100?'80':'100');await b;
      assert.equal(JSON.stringify(c.DB),before);assert.equal(c.audit.length,1);assert.equal(c.saves.length,2);
    });
  }
  await check('취소 분개가 기존 배열에 추가됨',async()=>{
    const c=fixture();c.DB.logs.push({id:'X'});
    c.step=()=>{c.DB.logs[1].void_of='L'};await c.receiveCheck('L');untouched(c);
    assert.equal((await c.submit(100)).code,'void_receipt');untouched(c);
  });
  await check('수정요청 처리 및 재확인',async()=>{
    const c=fixture({status:'revision',received_qty:80});assert.match(c.receiveCell(c.l),/fixLog/);
    c.qty='80';await c.fixLog('L');assert.deepEqual(c.corrections,[['L',80]]);
    assert.equal(c.DB.logs[1].status,'pending');await c.receiveCheck('N');
    assert.equal(c.DB.logs[1].status,'approved');assert.equal(c.audit.length,1);
  });
  await check('수량 정정 후 새 실적 승인',async()=>{
    const c=fixture();c.qty='80';c.choice='accept';await c.receiveCheck('L');
    assert.deepEqual(c.corrections,[['L',80]]);assert.equal(c.l.status,'void');
    assert.equal(c.DB.logs[1].status,'approved');assert.equal(c.DB.logs[1].received_qty,80);
    assert.equal(c.audit.length,1);
  });
  for(const [name,prefix,run] of [
    ['수령 정정','rcq',async c=>{c.qty='80';c.choice='accept';await c.receiveCheck('L');}],
    ['수정요청 처리','fx',async c=>{c.l.status='revision';c.qty='80';await c.fixLog('L');}],
    ['관리자 정정','cl',async c=>{
      c.editId='L';c.closeEdit=()=>{};
      c.$=id=>({value:({edProd:'P',edQty:'80',edInput:'16',edLeft:'0'})[id]||''});
      await c.saveEdit();
    }]
  ])await check(name+' 요청 구분',async()=>{
    const c=fixture();await run(c);assert.deepEqual(c.keys,[prefix+'-L-1']);
  });
  for(const kind of ['received','checked'])for(const on of [true,false]){
    for(const [label,patch] of [
      ['취소 상태',{status:'void'}],['취소 시각',{voided_at:'T'}],['취소 분개',{void_of:'O'}],['원실적 취소',{}]
    ])await check(label+' '+kind+' '+on,async()=>{
      const c=fixture({status:'approved',received_by:'A',received_qty:100,...patch});
      if(label==='원실적 취소'){
        c.DB.logs.push({id:'X'});c.logVoidSet();c.DB.logs[1].void_of='L';
      }
      const before=JSON.stringify(c.DB);
      assert.equal((await c.setSign(kind,on)).code,'void_receipt');
      assert.equal(JSON.stringify(c.DB),before);untouched(c);
    });
  }
  for(const status of ['revision','fixed','unknown']){
    await check('수령 취소 충돌 '+status,async()=>{
      const c=fixture({status,received_by:'A',received_qty:80,revision_note:'메모'});
      const before=JSON.stringify(c.DB);
      assert.equal((await c.setSign('received',false)).code,'receipt_conflict');
      assert.equal(JSON.stringify(c.DB),before);untouched(c);
    });
    await check('수령 취소 확인창 도중 변경 '+status,async()=>{
      const c=fixture({status:'approved',received_by:'A',received_qty:100});
      c.step=()=>{c.DB.logs[0]={...c.l,status,received_qty:80,revision_note:'신규'};};
      await c.unsign('L','received');untouched(c);
      assert.deepEqual(c.DB.logs[0],{...c.l,status,received_qty:80,revision_note:'신규'});
    });
    for(const [kind,on] of [['checked',true],['checked',false],['received',true]])
      await check(status+' '+kind+' '+on+' 유지',async()=>{
        const c=fixture({status,checked_by:'A'});assert((await c.setSign(kind,on)).ok);
        assert.equal(c.l.status,status);assert.equal(c.l[kind+'_by'],on?'QC':null);
      });
  }
  for(const status of ['approved','pending',null])await check('수령 취소 및 재시도 '+status,async()=>{
    const c=fixture({status,received_by:'A',received_qty:100,checked_by:'B'});
    assert((await c.setSign('received',false)).ok);
    assert.equal(c.l.status,'pending');assert.equal(c.l.received_qty,null);assert.equal(c.l.checked_by,'B');
    const before=JSON.stringify(c.DB);
    assert((await c.setSign('received',false)).replayed);assert.equal(JSON.stringify(c.DB),before);
    assert.equal(c.audit.length,1);
  });
  console.log(JSON.stringify({ok,bad}));if(bad)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});

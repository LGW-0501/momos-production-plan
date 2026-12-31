// Synthetic offline fixture. Exercise the actual local receipt transaction, demand,
// per-batch allocation, availability, incoming ledger and weekly cover together.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),a=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(s,e){
  const i=html.indexOf(s),j=html.indexOf(e,i+s.length);
  a(i>=0&&j>i,'missing '+s+' ... '+e);return html.slice(i,j);
}
const line=s=>part(s,'\n'),fn=s=>part('function '+s+'(','\n}')+'\n}';
const program=new vm.Script([
  '"use strict";',line('const beanInfo = n =>'),line('const beanOff  = b =>'),
  part('const ROASTER_ORD =','const beanCmp ='),part('const BKG_KEY =','async function editBatchKgRules('),
  part('let reqRows = [];','const reqMode ='),part('const RWT_KEY=','function rwOpen('),
  line('const M = (bean,date,batch,kg)'),line('const r3 = n =>'),
  part('const needKg = (p,ea)','const planNoSpec ='),part('const batchNo = m =>','const autoSpecsFor ='),
  part('const isHeld   = m =>','const heldAll '),
  fn('roastDateValid'),fn('virtBatchKg'),fn('localTx'),fn('putMove'),'async '+fn('mesReceiveLine'),
  fn('ensureLines'),fn('receiptBeanResolver'),fn('rcvInputIssue'),fn('rcvLineIssue'),fn('ndLedger'),fn('rpInbound'),line('const rpPendOfRow ='),fn('rpReqCap'),
  part('function incomingLedger(','function pendingReviewText('),fn('roastPendKg'),
  part('let reserveFrame=null;','const reserveNext='),fn('roastRows'),fn('pendingForGoal'),
  part('function beanPlanKg(','\nfunction beanNeedDetail('),
  part('function planBatches(rows)','function bwMachSplit('),
  part('function reqNeedRows()','function reqDraftBarHTML('),
  'function available(){return mmsUsableByBean(DB.beans[0].name,today());}',
].join('\n'),{filename:'receipt-projection.js'});
const day='2026-12-30',bean='가상블렌드';
const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
const standard=freeze({a:{green:60,out:54},b:{green:35,out:29}});
const SETTINGS=freeze({'roast.bean.machine.weights.v1':{x:standard},
  'roast.bean.weights.v1':{x:{green:40,out:32}},mat_lots:{mat:[{id:'lot',qty:480}]}});
const protectedData=freeze({existing:{id:'prior',bean,roast_date:day,in_date:day,batch:1,in_kg:3,stock_kg:3},
  lots:[{id:'lot',material_id:'mat',qty:480}],materials:[{id:'mat',stock:480}]});
const baseline=JSON.stringify([SETTINGS,protectedData]);
const plain=x=>JSON.parse(JSON.stringify(x));
const kg=x=>Math.round(x*1000)/1000;
function fixture(rid){
  const device=rid==='a'?'S70':'S35',std=standard[rid];
  const p={id:'prod',bean,spec_g:100,std_g:100,code:'DUMMY'};
  const plan={id:'p',bean,roaster:device,plan_date:day,batch_kg:std.green,
    plan_kg:std.out*2,received_kg:0,batches:2,done:false};
  const lines=[1,2].map(seq=>({id:'l'+seq,plan_id:plan.id,bean,seq,roast_date:day,batch_no:seq+1,
    kg:std.out,green_kg:std.green,done:false,mms_id:null}));
  const DB={roasting:[plan],roast_lines:lines,beans:[{id:'x',name:bean,machine:device+'_블렌드'}],products:[p],
    roasters:[{id:'a',name:'S70',cap_kg:70},{id:'b',name:'S35',cap_kg:35}],
    bean_roasters:['a','b'].map(roaster_id=>({bean,roaster_id,allowed:true,batch_kg:30})),
    mms:[protectedData.existing],orders:[],stock_moves:[],lots:protectedData.lots,materials:protectedData.materials};
  let seq=0;
  const c=vm.createContext({DB,SETTINGS,planEA:{prod:1200},planProducts:()=>[p],lossPctOf:()=>0,
    tallyDay:()=>day,today:()=>day,daysLeftOn:()=>1,can:()=>true,talliesOf:()=>[{qty:1200}],
    batchHolds:()=>({}),fixedBindKg:()=>({list:[]}),errQuiet:e=>{throw e;},
    sb:null,fmt:String,CURRENT_USER:'QA',uid:()=>String(++seq),nowISO:()=>day+'T00:00:00Z',
    save:t=>a(['mms','stock_moves','roast_lines','roasting'].includes(t)),logAudit:()=>{},
    MES_ERR:(code,message)=>({ok:false,code,message}),idemHit:()=>null,idemPut:()=>{},
    rpc:(name,args,local)=>{a.equal(name,'receive_roast_line');return local();},
  },{codeGeneration:{strings:false,wasm:false}});
  program.runInContext(c,{timeout:1000});
  function check(received,pending,expectedShort){
    const draft=c.reqDraftCalc(day),q=draft.R[0],cap=c.rpReqCap(plan);
    a.equal(draft.R.length,1);a.equal(q.need,120);a.equal(c.incomingNow().warnings.length,0);
    a.equal(kg(c.available()),kg(3+received));a.equal(kg(q.have),kg(3+received));
    a.equal(kg(q.pend),pending);a.equal(kg(cap.recv),received);a.equal(kg(cap.pend),pending);
    a.equal(kg(cap.cap),kg(received+pending));a.equal(kg(plan.received_kg),received);
    a.equal(kg(draft.kg),expectedShort);a.equal(q.rec.per,std.out);a.equal(q.rec.cap,std.green);
    a.equal(kg(DB.stock_moves.reduce((v,m)=>v+m.qty,0)),received);
    a.equal(DB.stock_moves.length,lines.filter(l=>l.done).length);
    a.equal(DB.mms.length,1+DB.stock_moves.length);
    a.equal(JSON.stringify([SETTINGS,{existing:DB.mms[0],lots:DB.lots,materials:DB.materials}]),baseline);
    a.deepEqual(plain(c.rwMachineProfile(bean,rid)),std);
  }
  function adjust(i,green,out){
    const l=lines[i],pair=c.rwPair(String(green),String(out));
    const args=c.rwBatchArgs({...plan},[{line:{...l},...pair}],'edit-'+i);
    a.equal(args.p_plan_id,plan.id);a.equal(args.p_rows.length,1);
    const row=args.p_rows[0];
    a.deepEqual([row.id,row.previous_green_kg,row.previous_kg,row.green_kg,row.kg],[l.id,l.green_kg,l.kg,green,out]);
    // Emulate only the isolated SQL edit result. No RPC or network clients.
    plan.plan_kg=kg(plan.plan_kg-l.kg+row.kg);Object.assign(l,{green_kg:row.green_kg,kg:row.kg});
  }
  async function receive(i){
    const l=lines[i];
    a.equal(c.rcvLineIssue(l,l.batch_no),'');
    const send=()=>c.mesReceiveLine({line_id:l.id,kg:l.kg,batch_no:l.batch_no,in_date:day,idem:'fixture-'+(++seq)});
    const res=await send();
    a.equal(res.ok,true);a.equal(l.done,true);
    const m=DB.mms.find(x=>x.id===l.mms_id);
    a.deepEqual([m.batch,m.in_kg,m.stock_kg],[l.batch_no,l.kg,l.kg]);
    a.equal((await send()).ok,false,'duplicate receipt rejected');
  }
  return {c,DB,plan,lines,check,adjust,receive,std};
}
(async()=>{
  // Both examples have enough raw kg in total, but mixed remnants cannot fill one more package.
  for(const [spec,ea,k1,k2,use1,use2] of [[1000,112,54.7,54.3,54,54],[100,1096,51.39,55.29,51.3,55.2]]){
    const {c,DB,adjust,receive}=fixture('a');
    c.planEA.prod=ea;DB.products[0].spec_g=DB.products[0].std_g=spec;
    adjust(0,61,k1);adjust(1,61,k2);
    const need=kg(spec*ea/1000),short=kg(need-3-use1-use2);
    for(const [i,available,pending,usablePending] of [
      [0,3,kg(k1+k2),kg(use1+use2)],[1,kg(3+k1),k2,use2],[2,kg(3+k1+k2),0,0]
    ]){
      a.equal(kg(c.available()),available);a.equal(kg(c.roastPendKg(bean,day)),pending);
      const draft=c.reqDraftCalc(day),row=draft.R[0];
      a.equal(draft.kg,short,'whole package shortage, '+spec+'g after '+i+' arrivals');
      a.equal(row.pend,usablePending);a.equal(draft.nb,1);
      const projections=c.ndLedger({today:day,next:'2026-12-31',todayNeed:need,todayUnitLack:row.bwLack,
        nextNeed:1,bk:54,unitReceipts:row.unitReceipts,
        lots:DB.mms.map(m=>({id:m.id,d:m.roast_date,kg:m.stock_kg})),
        pend:c.incomingNow().pending.map(l=>({id:l.id,d:l.plan_date,kg:l.kg}))});
      a.equal(projections.todayAdd,short);a.equal(projections.todayPend,usablePending);
      for(const lot of [...projections.pend,...projections.lots]){
        a.equal(kg(lot.usedT+lot.usedN+lot.left),lot.kg);
        a(lot.left>=-1e-8&&lot.usedT>=0&&lot.usedN>=0);
      }
      if(i<2)await receive(i);
    }
    console.log('PASS',spec+'g batches retain a',short+'kg shortage before, during and after receipt, with no double counting');
  }

  for(const [id,g1,k1,g2,k2] of [['a',58,51.3,61,55.2],['b',34,28.5,36,30.1]]){
    const {check,adjust,receive,c,lines,plan,std,DB}=fixture(id);
    check(0,2*std.out,117-2*std.out);
    adjust(0,g1,k1);a.equal(lines[1].kg,std.out);
    check(0,kg(k1+std.out),kg(117-k1-std.out));
    await receive(0);
    check(k1,std.out,kg(117-k1-std.out));
    a.equal(plan.done,false);
    a.throws(()=>adjust(0,g1,k1-1));
    adjust(1,g2,k2);
    check(k1,k2,kg(117-k1-k2));
    await receive(1);
    check(kg(k1+k2),0,kg(117-k1-k2));
    a.equal(plan.done,true);a.equal(plan.plan_kg,kg(k1+k2));
    a.deepEqual(lines.map(l=>l.green_kg),[g1,g2]);
    DB.mms[1].hold=true;
    a.equal(kg(c.reqDraftCalc(day).kg),kg(117-k2),'held stock excluded');
    console.log('PASS',plan.roaster,'adjusted',k1,'+',k2,'kg, partial and full receipt, daily shortage, weekly cover, unchanged presets/other stock/LOT');
  }
})().catch(e=>{console.error(e);process.exitCode=1;});

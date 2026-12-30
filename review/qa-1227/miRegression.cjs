'use strict';
// Only synthetic receipts are used. No database or browser access.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(begin,end){
  const a=html.indexOf(begin),b=html.indexOf(end,a+begin.length);
  assert(a>=0&&b>a,begin);return html.slice(a,b);
}
const script=new vm.Script([
  part('function miInRows(', 'function miLotView('),
  part('function miMoveMatches(', 'async function miNewSave(')
].join('\n'));
const day='2026-12-28', later='2026-12-29', clean=v=>JSON.parse(JSON.stringify(v)),nop=()=>{};
function fixture(options={}){
 const m={id:'M',name:'시험 자재',stock:20,kind:'봉투',code:'QA'},x={id:'in',material_id:'M',kind:'입고',qty:10,date:day,note:'발주 입고 10장 · LOT B 1'};
 const history=[x],lots={M:[{lot:'B 1',qty:8,date:day,link_id:'linked',note:'기존 재고 연결'},{lot:'B 1',qty:10,date:day,by:'A'}]},moves=[],saves=[],notes=[],warnings=[],audit=[],ids={},guard={ok:true};
 const state={m,x,history,lots,moves,saves,notes,warnings,audit,ids,guard};
 const c={DB:{material_moves:history},CURRENT_USER:'worker',sb:options.online?{}:null,
   $:id=>ids[id],matById:id=>id===m.id?m:null,today:()=>later,matLots:()=>lots,matHasLot:o=>o.kind!=='라벨',
   settingSig:JSON.stringify,stockUnit:()=> '장',miIsMeter:()=>false,miFmt:(m,n)=>String(n),miReadQty:(m,n)=>Math.round(Number(n)),
   miQtyError:()=> '수량 확인',canMatIn:()=>guard.ok,requireUser:async()=>options.auth!==false,stockTitle:()=>m.name,
   lotLedger:()=>lots.M.map((l,i)=>({used:i?guard.used||0:0,plan:i?guard.plan||0:0})),
   ask:async(msg,args)=>{if(args.only){warnings.push(msg);return true;}if(options.confirm)await options.confirm(state);return options.approve!==false;},
   pullMatAfter:async()=>{if(options.pull)options.pull(state);return options.pulled!==false;},
   mesMoveMaterial:async a=>{
     moves.push(a);
     if(options.failAt===moves.length)return {ok:false,message:'가상 실패'};
     if(options.throwAt===moves.length)throw new Error('가상 응답 유실');
     const before=m.stock,after=before+a.qty;
     m.stock=after;history.push({...a,id:'h'+moves.length});
     if(options.after)options.after(state);
     return {ok:true,before,after,...options.response};
   },
   miWriteLotRows:async(mid,expected,next,stock)=>{
     assert.equal(mid,m.id);assert.equal(stock,m.stock);assert.deepEqual(clean(expected),lots.M);
     saves.push(clean(next));if(options.rejectLot)return false;
     lots.M=clean(next);return true;
   },
   toast:t=>notes.push(t),errQuiet:nop,logAudit:t=>audit.push(t),renderMatIn:nop,renderWork:nop,xh:String,setTimeout:nop,
   document:{body:{appendChild:o=>{ids[o.id]=o;}},createElement:()=>({style:{},querySelector:k=>ids[k.slice(1)]={},remove(){delete ids[this.id];}})}
 };
 state.c=c;
 script.runInNewContext(c,{timeout:2000});
 state.open=()=>{
   c.miInEdit('in');ids.miInWhy={value:'가상 정정'};ids.miInQ={value:'9'};ids.miInD={value:options.redate?later:day};
 };
 state.save=()=>c.miInSave('in',!!options.cancel);
 if(options.init)options.init(state);
 state.open();
 return state;
}
async function run(){
 let count=0;
 for(const [name,opts] of Object.entries({
   '취소 확인 거부':{approve:false},'사용자 미확인':{auth:false},'순간 권한 변경':{confirm:s=>s.guard.ok=false},
   '사용자 변경':{confirm:s=>s.c.CURRENT_USER='other'},'수량 변동':{confirm:s=>s.m.stock++},
   'LOT 변동':{confirm:s=>s.lots.M[1].hold=true},'입고 날짜 변동':{confirm:s=>s.x.date=later},
   '확인 중 입력 변동':{confirm:s=>s.ids.miInQ.value='10'},'확인 중 닫기':{confirm:s=>s.ids.miInDlg.remove()},
   '서버 새 이력':{online:true,pull:s=>s.history.push({...s.x,id:'fix',qty:-1,ref:'infix:in'})},
   '최신 이력 실패':{online:true,pulled:false},'사용 예정량 초과':{init:s=>s.guard.plan=10},
   '사용량 초과':{cancel:true,init:s=>s.guard.used=1},'연결 LOT 제외':{init:s=>s.lots.M[1].link_id='manual'},
   '동일 LOT 중복':{init:s=>s.lots.M.push({...s.lots.M[1]})},'수량 불일치':{init:s=>s.lots.M[1].qty=11},
   '다른 입고일':{init:s=>s.lots.M[1].date=later},'정리되지 않은 날짜 정정':{init:s=>s.history.push({...s.x,id:'new',ref:'inredate:in'})}
 })){
   const a=fixture(opts);await a.save();assert.equal(a.moves.length,0,name);assert.equal(a.saves.length,0,name);count++;
 }
 for(const act of [a=>a.m.stock++,a=>a.lots.M.pop(),a=>a.x.qty++,a=>a.ids.miInD.value='2026-02-30',a=>a.ids.miInD.value='',a=>a.ids.miInQ.value='7.7',a=>a.ids.miInQ.value='1e2',a=>a.ids.miInQ.value='9007199254740992']){
   const a=fixture();act(a);await a.save();assert.equal(a.moves.length,0);assert.equal(a.saves.length,0);count++;
 }
 for(const opts of [{failAt:1},{throwAt:1},{response:{replayed:true}},{response:{before:0}},{response:{after:99}},
   {redate:true,failAt:2},{redate:true,throwAt:2},{redate:true,after:s=>s.x.qty++},
   {redate:true,after:s=>s.lots.M[1].hold=true},{rejectLot:true}]){
   const a=fixture(opts);await a.save();
   assert.equal(a.warnings.length,1);assert.match(a.warnings[0],/중복/);
   assert.equal(a.audit.length,0);assert.equal(a.saves.length,opts.rejectLot?1:0);
   assert.equal(a.lots.M[1].qty,10);assert(!a.ids.miInDlg);
   const n=a.moves.length;
   if(opts.redate){a.open();await a.save();assert.equal(a.moves.length,n);}
   count++;
 }
 for(const opts of [{},{cancel:true},{redate:true},{redate:true,cancel:false,online:true}]){
   const a=fixture(opts),linked=clean(a.lots.M[0]);await Promise.all([a.save(),a.save()]);
   assert.equal(a.moves.length,opts.redate?2:1);
   assert.equal(a.moves[0].idem,'infix-in-v0');assert.equal(a.m.stock,opts.cancel?10:19);
   assert.equal(a.saves.length,1);assert.equal(a.warnings.length,0);assert.equal(a.audit.length,1);
   assert.deepEqual(a.lots.M[0],linked);assert.equal(a.lots.M.length,opts.cancel?1:2);
   if(!opts.cancel)assert.deepEqual(a.lots.M[1],{lot:'B 1',qty:9,date:opts.redate?later:day,by:'A'});
   count++;
 }
 const label=fixture({init:s=>{s.m.kind='라벨';s.x.note='발주 입고 10장';}});
 await label.save();assert.equal(label.moves.length,1);assert.equal(label.saves.length,0);assert.equal(label.m.stock,19);count++;
 console.log('PASS '+count+' simulated material edits, stale dialogs, partial failures, idempotency and linked LOT protection');
}
run().catch(e=>{console.error(e);process.exitCode=1;});

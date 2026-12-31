'use strict';
// node label6.cjs index.html. Real label popup and RPC retry logic over a synthetic connection.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync(process.argv[2]||'index.html','utf8');
function cut(from,to){
 const start=source.indexOf(from),end=source.indexOf(to,start+from.length);
 assert(start>0 && end>start,from); return source.slice(start,end);
}
const body=[
 cut('async function rpc(', '/* 멱등키 —'),
 cut('async function mesTell(', '\n}'),'}',
 cut('const INFLIGHT =','function setMt(')
].join('\n');
const script=new vm.Script(body);
const joint='finish_label_with_bag', undo='revert_label_with_bag', end='2026-12-28T10:05:00+09:00';
const create=({mode='ok',offline=false,stock=100,bag=true,pack=1,inputs=[10,2,3],accept=true,kind='label',start=true,backQty=3,backIds=['B','B2'],active=true}={})=>{
 const task={id:'T1',product_id:'P',product_name:'가상원두',material_id:'L',material_name:'가상라벨',task_type:kind,
   status:start?'작업중':'대기',order_qty:10,pack_qty:pack,unit:'장',date:'2026-12-28',start_at:start?'10:00':null};
 const label={id:'L',stock,name:'가상라벨'},bagM=bag?{id:'B',name:'가상봉투',stock:50,active}:null;
 const requests=[],alerts=[],tips=[],prompts=[],refresh=[],groups=[],split=[],applied=new Map();
 const db={material_tasks:[task],materials:[label,bagM].filter(Boolean),material_moves:[]};
 const no=()=>{}, bagTotal=()=>Array.from(applied.values()).reduce((a,x)=>a+(x.bag||0),0);
 let seq=0, left=inputs.slice();
 const transport=async(name,args)=>{
   requests.push({name,args});
   const n=requests.length;
   if(mode==='noRpc')return {error:{message:'PGRST202 schema cache'}};
   if(mode==='reject')return {data:{ok:false,code:'bad_mat',message:'사용할 수 없는 봉투'}};
   if(mode==='empty')return {data:null};
   if(mode==='incomplete')return {data:{ok:true,done:10,ng:2,used:12}};
   if(mode==='mismatch')return {data:{ok:true,done:10,ng:2,used:12,bag:1}};
   if(mode==='fault')throw Error('network');
   const k=args.p_idempotency,prior=applied.get(k);
   const r=name===undo ? {ok:true,bag:args.p_expected_end?backQty:0,bag_ids:args.p_expected_end&&backQty>0?backIds:[],revert_id:'R'} :
    {ok:true,done:args.p_done,ng:args.p_ng,used:args.p_done+args.p_ng,bag:args.p_bag_qty||0,
     short:mode==='shortOnServer'?8:Math.max(0,args.p_done+args.p_ng-stock)};
   if(!prior)applied.set(k,r);
   // Server acknowledged and applied the transaction, then the response was lost.
   if((mode==='lost'&&n<=3)||(mode==='retry'&&n===1))return {error:{message:'network'}};
   return {data:prior?{...prior,replayed:true}:r};
 };
 const context={sb:offline?null:{rpc:transport},DB:db,CURRENT_USER:'QA',currentWorkerId:()=>"W",
   packWaiting:new Map(),matById:id=>db.materials.find(m=>m.id===id),prodById:()=>({id:'P'}),bagOfProd:()=>bagM,
   requireUser:async()=>true,matActive:m=>m?.active!==false,teamOrderWarning:no,UNLOADING:false,
   RETRY_SAFE:[],BULK_FAST:false,PQC_RPC:[],isNetErr:m=>m==='network',noteSaveFail:no,
   MES_ERR:(code,message)=>({ok:false,code,message}),uid:()=>String(++seq),numOf:Number,
   renderMt:no,renderAll:no,errQuiet:no,quickRender:no,liveRender:no,setTimeout:fn=>fn(),
   nowISO:()=>'10:05',minsSince:()=>5,durText:String,fmtTime:String,fmt:String,packText:n=>String(n),xh:String,
   askNum:async(title)=>{prompts.push(title);assert(left.length,'unexpected extra quantity prompt');return left.shift();},
   ask:async (msg,opt={})=>{alerts.push(opt.title+' '+msg);return accept;},toast:s=>tips.push(s),
   pullWhere:async(...args)=>{refresh.push(args);if(mode==='refreshErr')throw Error('Read failed');return true;},
   pullRelatedRows:async(t,col,values)=>{
     const ids=[...new Set(values.filter(v=>v!=null&&v!==''))];
     groups.push([t,col,ids]);
     await Promise.all(ids.map(id=>context.pullWhere(t,col,id)));
   },
   pullMatAfter:async id=>{refresh.push(['materials','id',id]);return true;},
   mesStartMt:async args=>{split.push(['start',args]);return {ok:true};},
   mesFinishMt:async args=>{split.push(['finish',args]);return {ok:true,short:Math.max(0,args.done+args.ng-stock),replayed:mode==='retry'};},
   mesBagLossEx:async args=>{split.push(['bag',args]);return mode==='reject'?{ok:false}:{ok:true};},
   mesRevertMt:async args=>{split.push(['revert',args]);return {ok:true};},
   bagLossUndo:async ref=>{split.push(['bagUndo',ref]);return backQty;},
   bagLossFail:()=>alerts.push('봉투 기록 실패')};
 script.runInNewContext(context,{timeout:1000,contextCodeGeneration:{strings:false,wasm:false}});
 const run=async(repeat=inputs)=>{left=repeat.slice();await context.mtDone(task.id);};
 const back=async(status='작업완료',when=end)=>{task.status=status;task.end_at=when;await context.mtBack(task.id);};
 return {requests,alerts,tips,prompts,refresh,groups,split,applied,bagTotal,run,back,task,start:()=>context.mtStart(task.id),all:()=>[...alerts,...tips].join('\n')};
};
function atomic(c,count=1,done=10,ng=2,bag=3){
 assert.equal(c.split.length,0,'separate label/bag writes');
 assert.equal(c.requests.length,count);
 for(const {name,args} of c.requests){
   assert.equal(name,joint);
   assert.equal(args.p_task_id,'T1');assert.equal(args.p_worker_id,'W');assert.equal(args.p_material_id,'B');assert(args.p_idempotency);
   assert.equal(args.p_done,done);assert.equal(args.p_ng,ng);assert.equal(args.p_bag_qty,bag);
 }
 assert.equal(new Set(c.requests.map(q=>q.args.p_idempotency)).size,1);
}
function success(c,n=3){assert.match(c.all(),new RegExp('봉투(?: 로스| 폐기)? ?'+n+'장'));assert.equal(c.bagTotal(),n);}
function warning(c){
 assert(c.alerts.length+c.tips.length>0);assert.doesNotMatch(c.all(),/작업 완료 —|봉투 로스 3장/);
}
function reverted(c,count=1,when=end){
 assert.equal(c.split.length,0,'separate label/bag undo');
 assert.equal(c.requests.length,count);
 for(const {name,args} of c.requests){
   assert.equal(name,undo);assert.equal(args.p_worker_id,'W');assert.equal(args.p_task_id,'T1');
   assert.equal(args.p_expected_end,when);assert(args.p_idempotency);
 }
 assert.equal(new Set(c.requests.map(q=>q.args.p_idempotency)).size,1);
}
function refreshed(c,ids=['B']){
 assert.deepEqual(c.groups,[['materials','id',['L',...ids]],['material_moves','ref',['T1','bl:mt:T1']]]);
 for(const r of [['materials','id','L'],['material_tasks','id','T1'],['material_moves','ref','T1'],['material_moves','ref','bl:mt:T1'],
    ...ids.map(id=>['materials','id',id])]) assert(c.refresh.some(x=>x.join(':')===r.join(':')), 'missing refresh '+r);
}
let passed=0,failed=0;
async function test(name,options,verify,operation=c=>c.run()){
 try{const c=create(options);await operation(c);await verify(c);passed++;}
 catch(e){failed++;console.error('FAIL',name,e.message.slice(0,120));process.exitCode=1;}
}
(async()=>{
 for(const mode of ['ok','refreshErr'])await test(mode,{mode},c=>{atomic(c);success(c);});
 await test('묶음과 낱장 합산',{pack:5,inputs:[2,1,1,4]},c=>{atomic(c,1,11,1,4);success(c,4);});
 await test('폐기 라벨 0, 봉투 폐기 독립',{inputs:[10,0,3]},c=>{atomic(c,1,10,0);success(c);});
 await test('완료 후 응답 1회 손실',{mode:'retry'},c=>{success(c);atomic(c,2);assert.equal(c.applied.size,1);});
 await test('연속 응답 손실과 수동 재시도',{mode:'lost'},async c=>{
   warning(c);assert.doesNotMatch(c.all(),/재고는 변경되지 않았습니다/);atomic(c,3);assert.equal(c.applied.size,1);
   await c.run();atomic(c,4);success(c);assert.equal(c.applied.size,1);
 });
 for(const mode of ['noRpc','reject','empty','incomplete','mismatch','fault'])await test(mode,{mode},c=>{
   warning(c);atomic(c,mode==='fault'?3:1);if(mode!=='reject'&&mode!=='noRpc')assert.doesNotMatch(c.all(),/재고는 변경되지 않았습니다/);
 });
 await test('장부 부족 확인 후 완료',{stock:5},c=>{atomic(c);success(c);assert.match(c.alerts.join(' '),/장부 재고 부족/);assert.match(c.tips.join(' '),/7장 부족/);});
 await test('서버 조회 시점의 부족 수량 표시',{mode:'shortOnServer'},c=>{atomic(c);success(c);assert.match(c.tips.join(' '),/8장 부족/);});
 await test('작업 시작 이력 없는 완료',{start:false},c=>{atomic(c);success(c);assert.match(c.tips.join(' '),/소요 시간은 기록되지 않았습니다/);});
 await test('장부 부족 취소',{stock:5,accept:false},c=>{assert.equal(c.requests.length+c.split.length,0);});
 for(const inputs of [[null],[10,null],[10,2,null]])await test('입력 취소 '+inputs.length,{inputs},c=>assert.equal(c.requests.length+c.split.length+c.tips.length,0));
 for(const opts of [{inputs:[10,2,0]},{bag:false,inputs:[10,2]},{kind:'post',inputs:[10,2]}])await test('봉투 차감 없음',opts,c=>{
   assert.equal(c.requests.length,0);assert.equal(c.split.length,1);assert.equal(c.split[0][0],'finish');
   assert.equal(c.split[0][1].ng,2);assert.doesNotMatch(c.all(),/봉투 로스/);
 });
 await test('오프라인 기존 처리',{offline:true},c=>{
   assert.equal(c.requests.length,0);assert.deepEqual(c.split.map(x=>x[0]),['finish','bag']);assert.equal(c.split[1][1].qty,3);
 });
 await test('완료 후 라벨·봉투와 두 수불 새로고침',{},c=>{atomic(c);refreshed(c);});
 await test('사용 중지 봉투 차단',{active:false},c=>{warning(c);assert.equal(c.requests.length+c.split.length,0);});
 const testBack=(title,opts,verify,status='작업완료',when=end)=>test('취소 '+title,opts,verify,c=>c.back(status,when));
 await testBack('작업 중',{},c=>{
   reverted(c,1,null);refreshed(c,[]);assert.equal(c.alerts.length,0);
   assert.match(c.all(),/대기 상태/);assert.doesNotMatch(c.all(),/봉투 로스/);
 },'작업중',null);
 await testBack('기록된 여러 봉투만 새로고침',{bag:false,backIds:['B2','B3']},c=>{
   reverted(c);refreshed(c,['B2','B3']);assert.match(c.all(),/봉투 로스 3장/);
   assert(!c.refresh.some(x=>x[0]==='materials'&&x[2]==='B'));
 });
 await testBack('0장 복원',{backQty:0},c=>{
   reverted(c);refreshed(c,[]);assert.match(c.all(),/대기 상태/);assert.doesNotMatch(c.all(),/봉투 로스/);
 });
 await testBack('완료 시각 누락',{},c=>{
   assert.equal(c.requests.length+c.split.length,0);assert.match(c.all(),/완료 시각/);assert.doesNotMatch(c.all(),/대기 상태/);
 },'작업완료',null);
 await testBack('철회',{accept:false},c=>assert.equal(c.requests.length+c.split.length,0));
 await testBack('응답 1회 손실',{mode:'retry'},c=>{
   reverted(c,2);refreshed(c,['B','B2']);assert.equal(c.applied.size,1);assert.match(c.all(),/중복 처리하지 않았습니다/);
 });
 await testBack('응답 손실과 수동 재시도',{mode:'lost'},async c=>{
   reverted(c,3);assert.equal(c.applied.size,1);assert.match(c.all(),/이력/);assert.doesNotMatch(c.all(),/재고와 기록은 변경되지|대기 상태/);
   await c.back();reverted(c,4);refreshed(c,['B','B2']);assert.equal(c.applied.size,1);assert.match(c.all(),/중복 처리하지 않았습니다/);
 });
 for(const mode of ['reject','noRpc','empty','fault','incomplete'])await testBack(mode,{mode},c=>{
   reverted(c,mode==='fault'?3:1);assert.equal(c.applied.size,0);assert.equal(c.refresh.length,0);
   assert.match(c.all(),/처리하지 못했습니다/);assert.doesNotMatch(c.all(),/대기 상태|봉투 로스 3장/);
   if(['empty','fault','incomplete'].includes(mode))assert.doesNotMatch(c.all(),/재고와 기록은 변경되지/);
 });
 for(const opts of [{offline:true},{kind:'post'}])await testBack('기존 기타 작업 경로',opts,c=>{
   assert.equal(c.requests.length,0);assert.deepEqual(c.split.map(x=>x[0]),['revert','bagUndo']);assert.equal(c.split[1][1],'bl:mt:T1');
 });
 await test('이전 완료의 응답 손실 뒤 실시간 반영, 취소, 같은 수량으로 재완료',{mode:'lost'},async c=>{
   atomic(c,3);warning(c);await c.back();assert.equal(c.requests[3].name,undo);
   c.task.status='대기';c.task.start_at=null;c.task.end_at=null;
   await c.run();assert.equal(c.requests[4].name,joint);
   assert.notEqual(c.requests[0].args.p_idempotency,c.requests[4].args.p_idempotency,'stale key after successful undo');
   assert.equal(c.applied.size,3);
 });
 await testBack('이전 작업 중 취소 응답 손실 후 재시작·재취소',{mode:'lost'},async c=>{
   reverted(c,3,null);assert.equal(c.applied.size,1);c.task.status='대기';c.task.start_at=null;
   await c.start();assert.equal(c.task.status,'작업중');assert.equal(c.split[0][0],'start');
   await c.back('작업중',null);assert.equal(c.requests[3].name,undo);
   assert.notEqual(c.requests[0].args.p_idempotency,c.requests[3].args.p_idempotency,'stale undo key after restart');
   assert.equal(c.applied.size,2);
 },'작업중',null);
 for(const backQty of [-1,1.5])await testBack('잘못된 복원 수량 '+backQty,{backQty},c=>{
   reverted(c);assert.match(c.all(),/확인/);assert.doesNotMatch(c.all(),/대기 상태|봉투 로스/);
 });
 await test('취소 연속 클릭',{},c=>{reverted(c);assert.equal(c.applied.size,1);},c=>Promise.all([c.back(),c.back()]));
 console.log('label6',{passed,failed});
})().catch(e=>{console.error(e);process.exitCode=1;});

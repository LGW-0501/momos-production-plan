// VM only. Exercise the actual bulk dialog, insert-only master creation, numeric parsing and LOT movement.
'use strict';
const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const text=fs.readFileSync(process.argv[2]||'index.html','utf8');
const part=(a,b)=>{const i=text.indexOf(a),j=text.indexOf(b,i);assert(i>=0&&j>i,a);return text.slice(i,j);};
const script=new vm.Script([
  part('function miIsMeter(','function stockQty('),part('const matHasLot =','\n'),
  part('async function miWriteLotRows(','async function miNewSave('),
  part('async function saveRowAsync(','const BULK_DEFS ='),
  'const BULK_DEFS={'+part('  materials: { title:"부자재 일괄 입력"','  machines: { title:')+'};',
  part('const bulkTitle =','\n'),part('function bulkRows(){','$("bulk").addEventListener("keydown"')
].join('\n'));
const copy=v=>JSON.parse(JSON.stringify(v));
async function run(mode,meter){
 const body={rows:[]},dlg={style:{display:'block'}},tbl={querySelector:()=>body,querySelectorAll:()=>body.rows};
 const target=meter?2.125:5,lot=mode==='noLot'||mode==='noQty'?'':'L1';
 const base={name:'EXISTING',id:'prior',stock:54,kind:'봉투'},DB={materials:[copy(base)]};
 const lots={prior:[{lot:'KEEP',qty:54}]},created=[],moves=[],rpc=[],writes=[],messages=[],errs=[];
 const store=new Map(),remoteLots={},offline=mode==='offline';
 const multi=['multi','reject','lost','userAtCreate','userAtReply','failCreate','lostCreate','secondFail','disconnect','updateSecond'].includes(mode);
 let seq=0,canIn=true;
 function add(n){
   const row={name:'sample '+n,kind:meter?'풀패키지':'봉투',unit:meter?'m':'EA',code:meter?'CFP0105':'CPF0055',lot,stock:String(target)};
   if(mode==='noQty')row.stock='';
   if(mode==='lotNoQty')row.stock='0';
   if(mode==='bad')row.stock=meter?'0.0001':'1.5';
   if(mode==='existing'){row.kind=base.kind;row.name=base.name;}
   const why={},tr={parentNode:body,cells:[{textContent:n}],why,row,
     querySelector:s=>s==='.why'?why:{value:row[s.split('"')[1]]??''},
     remove(){body.rows.splice(body.rows.indexOf(tr),1);tr.parentNode=null;}};
   body.rows.push(tr);
 }
 add(1);if(multi)add(2);
 const client={from:()=>({insert:async row=>{
   created.push(copy(row));
   if(mode==='failCreate')return {error:{message:'denied'}};
   if(store.has(row.id))return {error:{message:'duplicate key'}};
   store.set(row.id,copy(row));
   if(mode==='lostCreate')throw Error('network failure');
   if(mode==='userAtCreate')c.CURRENT_USER='other';
   if(mode==='disconnect')c.sb=null;
   if(mode==='accountAtCreate')c.LOGIN_USER={id:'another'};
   if(mode==='rightsAtCreate')canIn=false;
   if(mode==='settingsAtCreate')c.sharedSettingsLoaded=false;
   if(mode==='newStock')DB.materials.push({...row,stock:1});
   if(mode==='realTime')DB.materials.push(copy(row));
   if(mode==='newLot')lots[row.id]=[{lot:'unexpected',qty:1}];
   if(mode==='updateSecond')body.rows[1].row.stock='60';
   return {error:null};
 }})};
 const c={CURRENT_USER:'initial',LOGIN_USER:{id:'user'},sb:offline?null:client,dbMode:offline?'local':'supabase',
   sharedLoginReady:()=>true,sharedSettingsLoaded:true,CURRENT_DAY:'2026-12-31',DB,
   tb:x=>x,TCAP:{},can:()=>true,canMatIn:()=>canIn,uid:()=>String(++seq),matById:id=>DB.materials.find(r=>r.id===id),
   MAT_UNIT:{},MAT_KINDS:['봉투','풀패키지'],MAT_LOT_KEY:'mat_lots',stockPack:m=>m,PACK_DEFAULT:25,fmt:String,
   today:()=>'2026-12-31',nowISO:()=>'2026-12-31T00:00:00Z',matActive:v=>v&&v.active!==false,matNorm:String,
   matLots:()=>lots,settingSig:JSON.stringify,applySetting:(key,v)=>Object.assign(lots,copy(v)),
   ask:async(msg,opt)=>{messages.push(msg);if(opt.title==='저장'){
      if(mode==='confirmWorker')c.CURRENT_USER='other';
      if(mode==='confirmAccount')c.LOGIN_USER={id:'other'};
      if(mode==='confirmClient')c.sb={};
      if(mode==='confirmDraft')body.rows[0].row.stock='19';
      if(mode==='confirmDelete')dlg.style.display='none';
   }return mode!=='cancel';},
   requireUser:async()=>{c.CURRENT_USER='worker';if(mode==='switchAtPick')c.LOGIN_USER={id:'different'};return true;},
   toast:x=>messages.push(x),renderAll(){},logAudit(){},setBusy:()=>()=>{},closeBulk:()=>{dlg.style.display='none';},
   bulkT:'materials',BULK_FAST:null,bulkPullFlush:async()=>{},poolRun:async(a,n,fn)=>{const out=[];for(const r of a)out.push(await fn(r));return out;},
   $:id=>id==='bkTbl'?tbl:dlg,errQuiet:e=>errs.push(e),console,
   mesMoveMaterial:async a=>{moves.push(a);const r=!c.sb?c.matById(a.material_id):store.get(a.material_id);r.stock+=a.qty;return {ok:true,before:0,after:r.stock}},
   saveSetting:async(k,v)=>{writes.push(k);if(mode==='reject')return {ok:false};Object.assign(lots,copy(v));return {ok:true};},
   rpc:async(name,p,local,opt)=>{
     rpc.push([name,copy(p),local,opt]);const m=store.get(p.p_material_id),v=p.p_value;
     if(mode==='reject'||(mode==='secondFail'&&rpc.length===2))return {ok:false,code:'stale'};
     m.stock+=v.qty;remoteLots[m.id]=copy(v.rows);
     if(mode==='lost')throw Error('response lost');
     if(mode==='userAtReply')c.CURRENT_USER='other';
     return {ok:true,before:0,after:m.stock,lot_rows:copy(v.rows)};
   },
   pullMatAfter:async id=>{if(mode==='pullLost')throw Error('pull lost');c.matById(id).stock=store.get(id).stock;return true;}
 };
 script.runInNewContext(c);
 if(mode==='double')await Promise.all([c.bulkSave(),c.bulkSave()]);else await c.bulkSave();
 if(!['lost','pullLost'].includes(mode)&&errs.length)throw errs[0];
 assert.deepEqual(DB.materials[0],base);assert.deepEqual(lots.prior,[{lot:'KEEP',qty:54}]);
 if(['bad','lotNoQty','existing','cancel','confirmDraft','confirmDelete','switchAtPick','confirmClient','confirmAccount','confirmWorker'].includes(mode)){
   assert.equal(created.length+rpc.length+moves.length+writes.length,0,'changed or invalid draft must not insert');return;
 }
 if(mode==='offline'){
   assert.equal(created.length+rpc.length,0);assert.equal(moves.length,1);assert.equal(writes.length,1);
   assert.equal(DB.materials[1].stock,target);return;
 }
 assert.equal(created.length,['multi','secondFail'].includes(mode)?2:1,'unexpected insert count');
 for(const m of created)assert.equal(m.stock,0);
 if(mode==='lostCreate'){
   assert.equal(store.size,1);await c.bulkSave();
   assert.equal(created[0].id,created[1].id);assert.equal(store.size,1,'duplicate master');
 }
 if(['failCreate','lostCreate','userAtCreate','disconnect','accountAtCreate','rightsAtCreate','settingsAtCreate','newStock','newLot','noQty'].includes(mode)){
   assert.equal(rpc.length+moves.length+writes.length,0,'must not initialize');
   for(const m of store.values())assert.equal(m.stock,0);return;
 }
 if(mode==='noLot'){assert.equal(moves.length,1);assert.equal(rpc.length+writes.length,0);assert.equal(moves[0].qty,target);return;}
 if(mode==='reject')assert.equal([...store.values()][0].stock,0,'stock moved while lot failed');
 assert.equal(moves.length+writes.length,0,'split write');
 assert.equal(rpc.length,created.length);
 for(const [i,[name,p,local,opt]] of rpc.entries()){
   const id=created[i].id,q=p.p_value;
   assert.equal(name,'set_lot_setting_checked');assert.equal(p.p_key,'mat_lots');assert.equal(p.p_user_name,'worker');
   assert.equal(local,null);assert.ok(opt.quiet&&opt.noRetry);assert.equal(p.p_material_id,id);
   assert.deepEqual(p.p_expected,[]);assert.equal(p.p_expected_stock,0);
   assert.equal(q.kind,'입고');assert.equal(q.idx,0);assert.equal(q.qty,target);assert.equal(q.op,'move_v1');assert.ok(q.token);
   assert.equal(q.rows.length,1);assert.equal(q.rows[0].lot,'L1');assert.equal(q.rows[0].by,'worker');assert.equal(q.rows[0].qty,target);
   if(mode==='reject'||(mode==='secondFail'&&i===1)){assert.equal(store.get(id).stock,0);assert.equal(remoteLots[id],undefined);continue;}
   assert.equal(store.get(id).stock,target);assert.deepEqual(remoteLots[id],q.rows);
   if(mode==='lost'||mode==='userAtReply')assert.equal(lots[id],undefined);
   else assert.deepEqual(lots[id],q.rows);
 }
 if(['lost','failCreate','reject','userAtCreate','userAtReply'].includes(mode))assert.equal(body.rows.length,2);
 if(mode==='realTime')assert.equal(DB.materials.length,2);
 if(mode==='multi')assert.equal(body.rows.length,0);
 if(mode==='secondFail')assert.equal(body.rows.length,1);
}
(async()=>{
 let checked=0;const errors=[];
 for(const meter of [false,true])for(const mode of ['ok','double','reject','multi','lost','failCreate','lostCreate','userAtCreate','userAtReply',
   'switchAtPick','confirmWorker','confirmAccount','confirmClient','confirmDraft','confirmDelete','accountAtCreate','rightsAtCreate',
   'settingsAtCreate','disconnect','updateSecond','realTime','newStock','newLot','pullLost','bad','lotNoQty','noQty','existing','noLot','offline','cancel','secondFail']){
    checked++;try{await run(mode,meter);}catch(e){errors.push([mode,meter?'m':'EA',e.message.slice(0,120)])}
 }
 console.log({checked,failed:errors.length});for(const err of errors.slice(0,16))console.error(...err);
 if(errors.length)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1;});

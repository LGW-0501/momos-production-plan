'use strict';
// Offline fixtures only. node test_dual.cjs base.json index.html guard.sql
// Overlapping requests on one PGlite connection, serial SQL, no cross-session lock test.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const read=p=>fs.readFileSync(p,'utf8'),{funcs,cols}=JSON.parse(read(process.argv[2]||'../core11/base.json'));
const patch=process.argv[4]||'../core11/guard.sql';
const db=new PGlite('memory://'),exec=q=>db.exec(q);
const val=async(q,args=[])=>(await db.query('select '+q+' as v',args)).rows[0].v;
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [lot,prod,ship,order,other]=[1,2,3,4,5].map(id);
const tables=['momos_cfe_lots','momos_cfe_outs','momos_orders','momos_shipments','momos_tallies','audit_qa'];
const snap=()=>val('jsonb_build_array('+tables.map(t=>'(select jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text) from '+t+' x)').join(',')+')');
async function install(){
 await exec(`create role authenticated;create schema extensions;create schema auth;
 create table momos_perms(role text,cap text,"on" boolean);
 create table audit_qa(what text);
 create function app_role() returns text language sql as $$select current_setting('qa.role',true)$$;
 create function is_admin() returns boolean language sql as $$select app_role()='admin'$$;
 create function is_device() returns boolean language sql as $$select false$$;
 create function deny_err(text) returns jsonb language sql as $$select jsonb_build_object('ok',false,'code','denied')$$;
 create function actor_name(uuid) returns text language sql as $$select 'QA'::text$$;
 create function write_audit(text,text,text,text) returns void language sql as $$insert into audit_qa values($1)$$;`);
 for(const name of tables.slice(0,-1)){
   await exec('create table '+name+'('+cols.find(x=>x.table_name===name).cols+');alter table '+name+' add primary key(id),alter column id set default gen_random_uuid()');
 }
 for(const name of ['may','cfe_lot_out','cfe_mark_buffer','cfe_lot_out_checked','cfe_mark_buffer_checked']){
   const f=funcs.find(t=>t.name===name);
   await exec('create function public.'+name+'('+f.args+') returns '+f.ret+' language '+f.lang+(f.prosecdef?' security definer':'')+(f.proconfig||[]).map(s=>' set '+s).join('')+' as $qa$'+f.body+'$qa$');
   assert.equal(await val("(select md5(prosrc) from pg_proc where proname=$1)",[name]),f.md);
 }
 await exec('grant select on all tables in schema public to authenticated');
}
const post=({l=lot,q=10,buf=true,n=80,s=ship}={})=>val('public.cfe_mark_buffer_checked(p_lot_id=>$1::uuid,p_qty=>$2::numeric,p_buf=>$3::boolean,p_user_name=>null,p_expected_left=>$4::numeric,p_shipment_id=>$5::uuid)',[l,q,buf,n,s]);
const out=(n,l=lot,kind='dispatch')=>val('public.cfe_lot_out($1,$2,$3,current_date,null,null)',[l,n,kind]);
async function seed({used=20,role='ship',manual=false,kind='dispatch',buf=false}={}){
 await exec(`reset role;set qa.role='${role}';truncate ${tables.join(",")};
 insert into momos_cfe_lots(id,product_id,product_name,order_id,shipment_id,serial,mfg_date,in_date,qty,left_qty,src,is_buf)
 values('${lot}','${prod}','가상 원두',${manual?'null':"'"+order+"'"},${manual?'null':"'"+ship+"'"},'QA01',current_date,current_date,100,100,'${manual?'manual':'ship'}',${buf})`);
 if(used){const r=await out(used,lot,kind);assert.equal(r.qty,used);}
}
const summary=()=>val(`jsonb_build_array(
 (select sum(qty) from momos_cfe_lots),(select sum(left_qty) from momos_cfe_lots),
 (select coalesce(sum(left_qty),0) from momos_cfe_lots where is_buf),
 (select coalesce(sum(qty),0) from momos_cfe_outs where cancelled_at is null),
 (select count(*) from momos_cfe_lots where left_qty<0 or qty<left_qty),
 (select count(*) from momos_cfe_outs o left join momos_cfe_lots l on l.id=o.lot_id where l.id is null),
 (select count(*) from momos_cfe_lots l where l.qty-l.left_qty<>(select coalesce(sum(qty),0) from momos_cfe_outs where lot_id=l.id and cancelled_at is null)))`);
const verify=async(used,buf)=>assert.deepEqual(await summary(),[100,100-used,buf,used,0,0,0]);
const yes=(r,q)=>{assert.equal(r?.ok,true,JSON.stringify(r));assert.equal(r.moved,q);};
const vm=require('node:vm'),html=read(process.argv[3]||'../core11/index.html');
const cut=(a,b)=>{const i=html.indexOf(a),j=html.indexOf(b,i+1);assert(i>=0&&j>i);return html.slice(i,j)};
const ui=new vm.Script([cut('async function yardMark(', '/* ★ 2026-11-27 품목'),cut('const YARD_KIND =','async function yardLotAct('),cut('async function yardAutoBuf(', 'var SH_DAY =')].join('\n'));
const day='2026-12-28';
const [lotB,shipB,orderB]=[6,7,8].map(id);
const list=async()=> (await db.query('select *,mfg_date::text,in_date::text from momos_cfe_lots order by id')).rows;
const orderRows=[order,orderB].map((o,i)=>({id:o,product_id:prod,log_id:id(11+i),status:'출고완료',qty_done:100,work_date:day,order_no:i?'B':'A',ship_at:day+'T10:00:0'+i+'+09:00'}));
const shipments=[ship,shipB].map((sid,i)=>({id:sid,order_id:orderRows[i].id,product_id:prod,ship_date:day,qty:100,shipped_at:orderRows[i].ship_at,cancelled_at:null}));
const receipt=i=>({ok:true,shipment_id:shipments[i].id,qty:100});
async function dualSeed(tally=100){
 await seed({used:0});
 for(const o of orderRows)await db.query("insert into momos_orders (id,product_id,status,qty_done,work_date,log_id) values ($1,$2,'출고완료',100,$3,$4)",[o.id,prod,day,o.log_id]);
 for(const s of shipments)await db.query("insert into momos_shipments(id,order_id,product_id,qty)values($1,$2,$3,100)",[s.id,s.order_id,prod]);
 for(const qty of [Math.ceil(tally/2),Math.floor(tally/2)]) if(qty)await db.query('insert into momos_tallies(date,product_id,qty)values ($1,$2,$3)',[day,prod,qty]);
 await exec(`update momos_cfe_lots set at='2026-12-28T10:00:00+09:00',mfg_date='${day}',in_date='${day}';
 insert into momos_cfe_lots(id,product_id,product_name,order_id,shipment_id,serial,mfg_date,in_date,qty,left_qty,src,is_buf,at)
 values('${lotB}','${prod}','가상 원두','${orderB}','${shipB}','QA02','${day}','${day}',100,100,'ship',false,'2026-12-28T10:00:01+09:00')`);
}
async function client({tally=100,phone=false,qty=4}={}){
 const calls=[],notes=[],messages=[],noop=()=>{},input={value:String(qty),dataset:{id:lot}};
 function btn(){return{dataset:{id:lot,b:'BB'}}}
 const btns={'.ylShip':btn(),'.ylUse':btn(),'.ylQ':input,'.ylUndo':btn()};
 const ov={style:{},remove:noop,querySelector:q=>q.startsWith('.ylQ')?input:{value:''},querySelectorAll:q=>[btns[q]]};
 const context={window:{innerWidth:phone?380:900},document:{getElementById:()=>null,body:{appendChild:noop},createElement:()=>ov},
  sb:{},DB:{orders:structuredClone(orderRows),shipments:structuredClone(shipments)},CURRENT_USER:'QA',YARD_OK:true,YARD_LOTS:await list(),YARD_OUTS:[],
  requireUser:async()=>true,ordById:o=>context.DB.orders.find(k=>k.id===o),prodById:id=>({id,name:'가상 원두'}),
  hasTally:()=>true,tallyQty:()=>tally,today:()=>day,loadYard:async()=>{context.YARD_LOTS=await list()},
  errQuiet:e=>{throw e},renderYard:noop,renderCount:noop,yardShelfTag:()=>'',yardMadeDay:x=>x.in_date,dtFull:String,
  toast:s=>notes.push(s),logAudit:noop,ask:async(msg,opt)=>{messages.push([msg,opt]);return true},
  xh:String,fmt:String,numOf:Number,yardLotsOf:pid=>context.YARD_LOTS.filter(l=>l.product_id===pid&&l.left_qty>0),
  rpc:async(name,p)=>{
   calls.push({name,p});assert(['cfe_mark_buffer_checked','cfe_lot_out_checked','cfe_auto_buffer_checked','cfe_lot_out_reviewed'].includes(name));
   const types={p_lot_id:'uuid',p_qty:'numeric',p_buf:'boolean',p_user_name:'text',p_expected_left:'numeric',p_shipment_id:'uuid',p_kind:'text',p_date:'date',p_note:'text',p_is_buf:'boolean',p_order_id:'uuid',p_product_id:'uuid',p_work_date:'date',p_log_id:'uuid',p_tally:'numeric',p_lots:'jsonb'};
   return val(name+'('+Object.keys(p).map((n,i)=>n+'=>$'+(i+1)+'::'+types[n]).join(',')+')',Object.entries(p).map(([k,v])=>types[k]==='jsonb'?JSON.stringify(v):v));
  }};
 ui.runInNewContext(context);
 return {context,calls,notes,messages,auto:i=>context.yardAutoBuf(context.ordById(orderRows[i].id),receipt(i)),open:()=>context.yardProdDlg(prod),
  act:k=>btns[k==='dispatch'?'.ylShip':'.ylUse'].onclick()};
}
const failures=[];
const cases=[];
function shipmentSetup(first,tie){
 const early=day+'T10:00:00.000+09:00',late=tie?early:day+'T10:00:01.000+09:00';
 for(const i of [0,1]){
  orderRows[i].ship_at=i===first?early:late;
  shipments[i].shipped_at=orderRows[i].ship_at;
 }
}
async function attempt({tally=100,first=0,tie=false,submitFirst=0,visibility='both',mode='parallel',prior=false}){
 shipmentSetup(first,tie);await dualSeed(tally);
 for(const i of [0,1])await db.query('update momos_cfe_lots set at=$1 where id=$2',[orderRows[i].ship_at,[lot,lotB][i]]);
 if(prior) await post({l:[lot,lotB][first],q:20,n:100,s:[ship,shipB][first]});
 async function device(i){
  const c=await client({tally});
  if(i){c.context.DB.shipments.reverse();c.context.DB.orders.reverse();c.context.YARD_LOTS.reverse()}
  if(visibility==='lateOrder'){
    const opposite=c.context.ordById(orderRows[1-i].id);
    opposite.status='검수완료';opposite.ship_at=null;
    c.context.DB.shipments=c.context.DB.shipments.filter(x=>x.order_id===orderRows[i].id);
  }
  return c;
 }
 const i=submitFirst,j=1-i;
 const a=await device(i);
 let ok;
 if(mode==='parallel'){
  const b=await device(j);ok=await Promise.all([a.auto(i),b.auto(j)]);
 }else{
  const firstDone=await a.auto(i);
  const b=await device(j);ok=[firstDone,await b.auto(j)];
 }
 const s=await summary();
 const [total,left,buf]=s;
 const expected=Math.min(tally,200-(prior?20:0));
 const outcome={tally,first,tie,submitFirst,visibility,mode,prior,total,left,buf,need:left-buf,ok,expected};
 cases.push(outcome);
 assert.equal(total,200);assert.equal(left,200);
 if(left-buf!==expected||!ok.every(Boolean))failures.push(outcome);
}
async function popup(){
 let good=0,bad=0;
 for(const phone of [false,true])for(const kind of ['dispatch','use'])for(const buf of [false,true])for(const move of [0,10,100,'shipment','fullLive']){
   await seed({used:0,buf});
   const a=await client({phone}),b=await client();
   await a.open();
   if(move==='shipment')await db.query('update momos_cfe_lots set shipment_id=$1 where id=$2',[shipB,lot]);
   else if(move) {
    const q=move==='fullLive'?100:move;
    yes(await b.context.yardMark(lot,q,!buf,100,ship),q);
    if(move==='fullLive')await a.context.loadYard();
   }
   const before=await snap();
   await a.act(kind);
   const [total,left,balance,out]=await summary();
   assert.equal(total,100);assert.equal(left+out,100);
   if(!move){
     await verify(4,buf?96:0);
     assert.equal(await val('(select kind from momos_cfe_outs)'),kind);
     assert(a.notes.some(n=>n.includes('처리했습니다')));
     good++;continue;
   }
   try{
    assert.deepEqual(await snap(),before);
    assert(!a.notes.some(n=>n.includes('처리했습니다')));
    assert(a.messages.length||a.notes.length);
    good++;
   }catch(e){
    if(bad===0)console.error('popup failure',JSON.stringify({phone,kind,buf,move,left,balance,out,notes:a.notes,messages:a.messages}));
    bad++;process.exitCode=1;
   }
 }
 console.log('popup results',good,'/',good+bad);
}
async function stale(){
 let passed=0;
 const changes={
  tally:"update momos_tallies set qty=qty+1",
  cancellation:"update momos_shipments set cancelled_at=now() where id='"+ship+"'",
  log:"update momos_orders set log_id=null where id='"+order+"'",
  status:"update momos_orders set status='검수완료' where id='"+order+"'",
  day:"update momos_orders set work_date=work_date-1 where id='"+order+"'",
  role:"set qa.role='none'",
  classification:"update momos_cfe_lots set is_buf=true where id='"+lot+"'",
  quantity:"update momos_cfe_lots set left_qty=left_qty-1 where id='"+lot+"'"
 };
 for(const [key,sql] of Object.entries(changes)){
  await dualSeed();
  const a=await client();
  await exec(sql);
  const before=await snap();
  assert.equal(await a.auto(0),false,key);
  assert.deepEqual(await snap(),before,key);passed++;
 }
 await dualSeed();
 const a=await client(),b=await client();
 const rr=await Promise.all([a.auto(0),b.auto(0)]);
 assert.equal(rr.filter(Boolean).length,1,'duplicate request moved twice');
 const after=await snap();
 const fresh=await client();
 assert.equal(await fresh.auto(0),true);
 assert.deepEqual(await snap(),after);
 console.log('stale or duplicate',passed+2,'/',Object.keys(changes).length+2);
}

async function auditSplit(){
  const rollback='drop function public.cfe_auto_buffer_checked(uuid,uuid,uuid,date,uuid,numeric,numeric,jsonb,text); drop function public.cfe_lot_out_reviewed(uuid,numeric,text,date,text,text,numeric,boolean,uuid)';
  const old=await snap();
  await exec(rollback);
  assert.deepEqual(await snap(),old,'uninstall modified business rows');
  await exec(read(patch));
  assert.deepEqual(await snap(),old,'reinstall modified business rows');
  await dualSeed(130);
  await exec(`update momos_cfe_lots set qty=20,left_qty=20 where id='${lot}';
    insert into momos_cfe_lots(id,order_id,product_id,shipment_id,qty,left_qty,src,is_buf,serial,mfg_date)
    select '${id(71)}',order_id,product_id,shipment_id,80,80,src,false,serial,mfg_date from momos_cfe_lots where id='${lot}';
    create function refuse_second() returns trigger language plpgsql as $$begin
       if old.id='${id(71)}'::uuid then raise exception 'fixture interruption'; end if;
       return new;
    end$$;
    create trigger stop_second before update on momos_cfe_lots for each row execute function refuse_second();`);
  const before=await snap();
  const c=await client({tally:130});
  await exec('set role authenticated');
  let threw=false;
  try {await c.auto(0);} catch(e){threw=true;assert.match(e.message,/fixture interruption/);}
  assert(threw);
  await exec('reset role; drop trigger stop_second on momos_cfe_lots; drop function refuse_second()');
  assert.deepEqual(await snap(),before,'second failure left first split in place');
  const okay=await client({tally:130});
  await exec('set role authenticated');
  assert.equal(await okay.auto(0),true);
  await exec('reset role');
  assert.equal(Number(await val('(select sum(qty) from momos_cfe_lots where is_buf)')),70);
  for(const filter of ["update momos_shipments set cancelled_at=now()", "update momos_orders set work_date=work_date-1","update momos_orders set status='검수완료'"]){
    await dualSeed(100);
    await exec(filter+" where id='"+(filter.includes('shipments')?shipB:orderB)+"'");
    const device=await client({tally:100}), start=await snap();
    await exec('set role authenticated');
    assert.equal(await device.auto(0),true);
    await exec('reset role');
    assert.deepEqual(await snap(),start,'other-day, cancelled or stale orders must not use up demand');
  }
  console.log('passed: install, isolated restore, read-only caller, multi-lot recovery, excluded orders');
}


async function main(){
 await install();await dualSeed();const existing=await snap();
 if(patch!=='-')await exec(read(patch));
 assert.deepEqual(await snap(),existing,'migration changed fixture');

 for(const first of [0,1])for(const submitFirst of [0,1])for(const tally of [0,60,100,130,180,200,210]){
  for(const visibility of ['both','lateOrder'])for(const mode of ['parallel','serial'])await attempt({tally,first,submitFirst,visibility,mode});
  if(first===0)await attempt({tally,first,tie:true,submitFirst});
  if(tally>=100)await attempt({tally,first,submitFirst,prior:true});
 }
 console.log('results',cases.length-failures.length,'/',cases.length);
 const key=r=>[r.visibility,r.mode,r.tie?'tied':r.prior?'previous':'ordinary'].join(',');
 for(const k of new Set(cases.map(key))){
  const bad=failures.filter(r=>key(r)===k);
  console.log(k,'failed',bad.length,'/',cases.filter(r=>key(r)===k).length,bad[0]||'');
 }
 if(failures.length)process.exitCode=1;
 await popup();
 if(patch!=='-') { await stale(); await auditSplit(); }

}
main().catch(e=>{console.error(e.message,e.where,e.stack.slice(0,540));process.exitCode=1}).finally(()=>db.close());

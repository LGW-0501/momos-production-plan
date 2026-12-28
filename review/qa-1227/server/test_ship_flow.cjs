'use strict';
// Offline fixtures only. node test_ship_flow.cjs base.json index.html guard.sql ../live7/base.json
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
const summary=()=>val(`jsonb_build_array(
 (select sum(qty) from momos_cfe_lots),(select sum(left_qty) from momos_cfe_lots),
 (select coalesce(sum(left_qty),0) from momos_cfe_lots where is_buf),
 (select coalesce(sum(qty),0) from momos_cfe_outs where cancelled_at is null),
 (select count(*) from momos_cfe_lots where left_qty<0 or qty<left_qty),
 (select count(*) from momos_cfe_outs o left join momos_cfe_lots l on l.id=o.lot_id where l.id is null),
 (select count(*) from momos_cfe_lots l where l.qty-l.left_qty<>(select coalesce(sum(qty),0) from momos_cfe_outs where lot_id=l.id and cancelled_at is null)))`);
const vm=require('node:vm'),html=read(process.argv[3]||'../core11/index.html');
const cut=(a,b)=>{const i=html.indexOf(a),j=html.indexOf(b,i+1);assert(i>=0&&j>i);return html.slice(i,j)};
const ui=new vm.Script([cut('async function yardMark(', '/* ★ 2026-11-27 품목'),cut('const YARD_KIND =','async function yardLotAct('),cut('async function yardAutoBuf(', 'var SH_DAY =')].join('\n'));
const day='2026-12-28';
const [lotB,shipB,orderB]=[6,7,8].map(id);
const list=async()=> (await db.query('select *,mfg_date::text,in_date::text from momos_cfe_lots order by id')).rows;
const orderRows=[order,orderB].map((o,i)=>({id:o,product_id:prod,log_id:id(11+i),status:'출고완료',qty_done:100,work_date:day,order_no:i?'B':'A',ship_at:day+'T10:00:0'+i+'+09:00'}));
const shipments=[ship,shipB].map((sid,i)=>({id:sid,order_id:orderRows[i].id,product_id:prod,ship_date:day,qty:100,shipped_at:orderRows[i].ship_at,cancelled_at:null}));
const receipt=i=>({ok:true,shipment_id:shipments[i].id,qty:shipments[i].qty});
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
async function setupBase(){
 const src=JSON.parse(read(process.argv[5]||'../live7/base.json'));
 cols.find(x=>x.table_name==='momos_orders').cols=src.cols.find(x=>x.table_name==='momos_orders').cols;
 cols.find(x=>x.table_name==='momos_shipments').cols+=', ship_date date,channel text,product_name text,product_code text,product_spec numeric,shipped_by uuid,shipped_by_name text,shipped_at timestamptz';
 for(const t of ['momos_products','momos_stock_moves']){
   cols.push(src.cols.find(x=>x.table_name===t));
   tables.unshift(t);
 }
 for(const fn of ['put_stock_move','idem_hit','idem_put'])funcs.push(src.funcs.find(x=>x.name===fn));
 await install();
 await exec(`
    alter table momos_cfe_lots alter column is_buf set default false;
    create table momos_idempotency_keys (${src.cols.find(x=>x.table_name==='momos_idempotency_keys').cols},primary key(key));
    create function auth.uid() returns uuid language sql as $$select null::uuid$$;
    create function device_id() returns uuid language sql as $$select null::uuid$$;
    create function _cfe_mfg_date(uuid) returns date language sql as $$select work_date from momos_orders where id=$1$$;
    create function push_order_event(uuid,text,text,text,text,uuid,uuid) returns void language sql as $$insert into audit_qa values('ship_event')$$;
 `);
 tables.push('momos_idempotency_keys');
 for(const fn of ['put_stock_move','idem_hit','idem_put','ship_order','_cfe_ship_trg']){
   const f=funcs.find(x=>x.name===fn);
   await exec('create function public.'+fn+'('+f.args+') returns '+f.ret+' language '+f.lang+(f.prosecdef?' security definer':'')+(f.proconfig||[]).map(s=>' set '+s).join('')+' as $qa$'+f.body+'$qa$');
   assert.equal(await val("(select md5(prosrc) from pg_proc where proname=$1)",[fn]),f.md);
 }
 await exec('create trigger shipping_lots after insert or update or delete on public.momos_shipments for each row execute function public._cfe_ship_trg()');
 if(patch!=='-')await exec(read(patch));
}
async function reset({tally,units,opening}){
 await exec(`reset role;set qa.role='ship';truncate ${tables.join(',')}`);
 await db.query("insert into momos_products(id,name,cfe)values ($1,'가상 원두',$2)",[prod,opening]);
 await db.query("insert into momos_stock_moves(kind,product_id,qty,ref_type)values ('완제품',$1,$2,'opening')",[prod,opening]);
 await db.query('insert into momos_tallies(date,product_id,qty)values ($1,$2,$3)',[day,prod,tally]);
 for(let i=0;i<2;i++) {
   const o=orderRows[i];o.qty_done=units[i];o.ship_at=null;o.status='검수완료';
   shipments[i].qty=units[i];shipments[i].id=null;
   await db.query("insert into momos_orders (id,order_no,serial,product_id,product_name,status,qty_done,work_date,log_id) values ($1,$2,$2,$3,'가상 원두','검수완료',$4,$5,$6)",[o.id,o.order_no,prod,o.qty_done,day,o.log_id]);
 }
}
const shipReq=(i,key='request'+i)=>val("ship_order($1::uuid,'QA',$2::text)",[orderRows[i].id,key]);
async function shipMsg(i){
 const result=await shipReq(i);
 assert(result.ok,JSON.stringify(result));assert.equal(result.qty,orderRows[i].qty_done);
 const row=(await db.query("select status,ship_at::text from momos_orders where id=$1",[orderRows[i].id])).rows[0];
 assert.equal(row.status,'출고완료');
 Object.assign(orderRows[i],row);shipments[i].id=result.shipment_id;shipments[i].shipped_at=row.ship_at;
 const before=await snap(),replay=await shipReq(i);
 assert.equal(replay.replayed,true);assert.equal(replay.shipment_id,result.shipment_id);
 assert.deepEqual(await snap(),before);
}
const ledger=()=>val(`jsonb_build_array(
    (select sum(cfe) from momos_products),
    (select sum(qty) from momos_stock_moves where kind='완제품'),
    (select count(*) from momos_stock_moves where ref_type='shipment'),
    (select count(*) from momos_shipments where cancelled_at is null),
    (select count(*) from momos_orders where status='출고완료'))`);
async function attempt({units,tally,first,reverse,schedule}){
 const total=units[0]+units[1];
 await reset({units,tally,opening:total});
 const i=first,j=1-i;
 let a,b,firstDone;
 await shipMsg(i);
 if(schedule!=='both')a=await client({tally});
 if(schedule==='serial')firstDone=await a.auto(i);
 await shipMsg(j);
 a??=await client({tally});
 b=await client({tally});
 assert.deepEqual(await ledger(),[0,0,2,2,2]);
 let result;
 if(schedule==='serial')result=[firstDone,await b.auto(j)];
 else result=await Promise.all(reverse?[b.auto(j),a.auto(i)]:[a.auto(i),b.auto(j)]);
 assert.deepEqual(result,[true,true]);
 assert.deepEqual(await ledger(),[0,0,2,2,2]);
 assert.deepEqual(await summary(),[total,total,Math.max(0,total-tally),0,0,0,0],JSON.stringify({units,tally,first,reverse,schedule}));
}
async function main(){
 await setupBase();
 let passed=0;
 for(const units of [[100,100],[40,140]])for(const tally of [0,60,100,130,180,200,210])for (const first of [0,1])for(const reverse of [false,true])for(const schedule of ['both','stale','serial']){
  if(reverse&&schedule==='serial')continue;
  await attempt({units,tally,first,reverse,schedule});passed++;
 }
 console.log('ship_order+trigger+UI+auto_buffer',passed,'/',passed);
 for(const first of [0,1]){
  await reset({units:[100,100],tally:100,opening:100});
  const out=await Promise.all([shipReq(first),shipReq(1-first)]);
  assert.equal(out.filter(x=>x.ok).length,1);assert.equal(out.find(x=>!x.ok).code,'stock_short');
  assert.deepEqual(await ledger(),[0,0,1,1,1]);
  assert.deepEqual(await summary(),[100,100,0,0,0,0,0]);
  await reset({units:[100,100],tally:100,opening:200});
  const dup=await Promise.all([shipReq(first),shipReq(first)]);
  assert.equal(dup[0].shipment_id,dup[1].shipment_id);assert.equal(dup.filter(x=>x.replayed).length,1);
  assert.deepEqual(await ledger(),[100,100,1,1,1]);
  assert.deepEqual(await summary(),[100,100,0,0,0,0,0]);
 }
 console.log('stock shortage and identical-key replay 4 / 4');
}
main().catch(e=>{console.error(e.message,e.where,e.stack.slice(0,540));process.exitCode=1}).finally(()=>db.close());

'use strict';
// node test_review.cjs index.html unship_review.sql live.json funcs.json test_shipping.cjs
// In-memory PostgreSQL only. The schema and rows are fictional and never loaded from a running instance.
const fs=require('node:fs'), assert=require('node:assert/strict'), vm=require('node:vm');
const {PGlite}=require('@electric-sql/pglite');
const read=p=>fs.readFileSync(p,'utf8');
const [html,guard,live,fixtureFuncs,fixtureScript]=process.argv.slice(2).map(read);
const db=new PGlite('memory://'),exec=q=>db.exec(q),one=async(q,p=[])=>(await db.query(q,p)).rows[0];
const id=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0');
const [product,order,ship,log,replacement,move]=[1,2,3,4,5,6].map(id);
const source=JSON.parse(live);
const ui=new vm.Script(html.slice(html.indexOf('const shipBackBusy ='),html.indexOf('/* ── 진행 막대',html.indexOf('const shipBackBusy =')))+
 '\n'+html.match(/^async function mesUnshipOrder\([\s\S]*?^\}/m)[0]);
const fixture=fixtureScript.split('const fixture = `')[1].split('`;')[0];
const setup=async()=>{
 await exec(fixture);
 for(const [n,t] of [['put_stock_move','uuid'],['_cfe_ship_trg','trigger'],['unship_order','jsonb']]){
  const f=n==='unship_order'?source:JSON.parse(fixtureFuncs).find(v=>v.name===n);
  await exec('create function public.'+n+'('+f.args+') returns '+t+' language plpgsql'+
    (f.prosecdef?' security definer':'')+(f.proconfig||[]).map(x=>' set '+x).join('')+' as $stub$'+f.body+'$stub$;');
  assert.equal((await one('select md5(prosrc) h from pg_proc where proname=$1',[n])).h,f.md||f.pre);
 }
 await exec('create trigger shipping_lots after insert or update or delete on public.momos_shipments for each row execute function public._cfe_ship_trg()');
 await exec("create or replace function idem_hit(text) returns jsonb language sql as $$select r || jsonb_build_object('replayed',true) from receipts where k=$1$$");
};
const clean=async()=>{
 await exec(`truncate momos_products,momos_orders,momos_shipments,momos_cfe_lots,momos_cfe_outs,momos_stock_moves,calls,receipts;
 insert into momos_products values('${product}',0,'QA');
 insert into momos_orders(id,order_no,status,product_id,qty_done,serial,channel,ship_at,log_id)
 values('${order}','O','출고완료','${product}',100,'A','일반',now(),'${log}');
 insert into momos_shipments(id,order_id,product_id,qty,channel,ship_date)
 values('${ship}','${order}','${product}',100,'일반',current_date);
 insert into momos_stock_moves(id,kind,ref_type,ref_id,product_id,qty,unit)
 values('${move}','완제품','shipment','${ship}','${product}',-100,'EA');`);
};
const key=(s=ship,n=100,p=product)=>'unship13:'+s+':'+p+':'+n+':test';
const post=async k=>(await one("select public.unship_order($1,'QA','QA',$2) r",[order,k])).r;
const state=async()=>one("select (select cfe::int from momos_products) stock,(select sum(left_qty)::int from momos_cfe_lots) balance,(select count(*)::int from momos_stock_moves where ref_type='shipment_cancel') restores");
const snapshot=()=>one('select '+['momos_orders','momos_shipments','momos_products','momos_cfe_lots','momos_cfe_outs','momos_stock_moves','calls','receipts'].map(t=>'(select jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text) from '+t+' x) '+t).join(','));
async function reissue(){
 assert((await post('other-terminal')).ok);
 await exec(`update momos_products set cfe=0;
 update momos_orders set status='출고완료', ship_at=(select shipped_at from momos_shipments where id='${ship}');
 insert into momos_shipments(id,order_id,product_id,qty,channel,ship_date,shipped_at)
 select '${replacement}',order_id,product_id,qty,channel,ship_date,shipped_at from momos_shipments where id='${ship}';
 insert into momos_stock_moves(kind,ref_type,ref_id,product_id,qty,unit)
 values('완제품','shipment','${replacement}','${product}',-100,'EA');`);
}
const get=(t,n)=>one('select to_jsonb(x) r from '+t+' x where id=$1',[n]).then(v=>v?.r);
async function screen(mode){
 const o=await get('momos_orders',order),sh=await get('momos_shipments',ship),notes=[],calls=[],noop=()=>{};
 const c={DB:{orders:[o],shipments:[sh]},ordById:()=>o,prodById:()=>({name:'QA'}),CURRENT_USER:'QA',
  tb:t=>t,uid:()=>'test',fmt:String,errQuiet:noop,pullOrder:noop,pullWhere:noop,loadYard:noop,YARD_OK:true,
  quickRender:noop,toast:s=>notes.push(s),mesTell:r=>notes.push(r.ok?'completed':r.code),ask:async()=>mode!=='cancel',
  askText:async()=>{
   if(mode==='during'){sh.cancelled_at='x';c.DB.shipments.push({...sh,id:replacement,cancelled_at:null});}
   if(mode==='split')o.ship_split=[{ch:'온라인',qty:70}];
   if(mode==='empty')return null;
   return 'QA';
  },
  sb:{from:()=>({select:()=>({eq:async()=>{
   if(mode==='offline')throw Error('offline');
   const v=await get('momos_orders',order);
   if(mode==='channel')v.channel='컬리';
   if(mode==='qty')v.qty_done=50;
   return {data:[v]};
  }})})},
  rpc:async(n,a)=>{
   assert.equal(n,'unship_order');calls.push(a);
   if(mode==='race')await reissue();
   return post(a.p_idempotency);
  }};
 ui.runInNewContext(c);
 const shown=c.shipBackReview(o)?.stamp;
 if(mode==='render')o.channel='네이버';
 if(mode==='dup')c.DB.shipments.push({...sh,id:replacement});
 if(mode==='missing')c.DB.shipments=[];
 if(mode==='differentTime')sh.shipped_at='2024-05-21T01:00:00Z';
 if(mode==='stale')await reissue();
 const before=await snapshot();
 await Promise.all([c.shipBack(order,shown),c.shipBack(order,shown)]);
 return {before,calls,notes};
}
async function main(){
 await setup();await clean();await reissue();
 assert((await post(key())).ok);
 assert.deepEqual(await state(),{stock:100,balance:null,restores:2});
 console.log('BASE stale cancel of A also restored new shipment B');
 await clean();const saved=await snapshot();await exec(guard);assert.deepEqual(await snapshot(),saved);
 const d=await one("select prosrc,prosecdef,proconfig,md5(prosrc) sig from pg_proc where proname='unship_order'");
 assert.equal(d.prosecdef,source.prosecdef);assert.deepEqual(d.proconfig,source.proconfig);
 assert.equal(d.prosrc.replace(guard.split('$guard$')[1],''),source.body);
 console.log('checked new body',d.sig);
 for(const m of ['render','during','channel','split','cancel','empty','offline','qty','missing','dup','differentTime','stale','race','normal']){
   await clean();const {before,calls,notes}=await screen(m);
   if(m==='normal'){
    assert.equal(calls.length,1);assert.equal(calls[0].p_idempotency,key());
    assert.deepEqual(await state(),{stock:100,balance:null,restores:1});assert(notes.includes('completed'));
    const changed=await snapshot();assert((await post(key())).replayed);assert.deepEqual(await snapshot(),changed);
   }else if(m==='stale'||m==='race'){
    assert.equal(calls.length,1);assert.deepEqual(await state(),{stock:0,balance:100,restores:1});
    if(m==='stale')assert.deepEqual(await snapshot(),before);
    assert(!notes.includes('completed'));assert((await post(key(replacement))).ok);
   }else {assert.equal(calls.length,0,m);assert.deepEqual(await snapshot(),before,m);}
 }
 console.log('screen 14/14');
 for(const k of [key(replacement),key(ship,50),key(ship,100,log),'unship13:','unship13']){
   await clean();const b=await snapshot();assert.equal((await post(k)).code,'shipment_changed');assert.deepEqual(await snapshot(),b);
 }
 await clean();assert((await post('unship-legacy')).ok);
 await clean();await exec('update momos_cfe_lots set left_qty=80');const b=await snapshot();
 assert.equal((await post(key())).code,'yard_mismatch');assert.deepEqual(await snapshot(),b);
 await clean();await reissue();assert.equal((await post('other-terminal')).code,'replay_reshipped');
 const final=await snapshot();await exec('begin; create or replace function public.unship_order('+source.args+') returns jsonb language plpgsql security definer set '+source.proconfig[0]+' as $restore$'+source.body+'$restore$;commit;');
 assert.equal((await one("select md5(prosrc) h from pg_proc where proname='unship_order'")).h,source.md);
 assert.deepEqual(await snapshot(),final);await exec(guard);assert.deepEqual(await snapshot(),final);
 console.log('server 8/8, isolated rollback and reinstall verified');
}
main().catch(e=>{console.error(e.message,e.where,e.stack.slice(0,700));process.exitCode=1}).finally(()=>db.close());

'use strict';
// Run from the synthetic test folder with a reviewed copy of the function bodies. Never connects to an external database.
const path=require('node:path'),fs=require('node:fs'), assert=require('node:assert/strict'), crypto=require('node:crypto');
const {PGlite}=require('@electric-sql/pglite');
const read=f=>fs.readFileSync(f,'utf8'), parse=f=>JSON.parse(read(f)), db=new PGlite('memory://');
const sql=(s)=>db.exec(s), one=async(s,c=db)=>(await c.query(s)).rows[0];
const value=async(s,c=db)=>(await one('select '+s+' as v',c)).v;
// Provide pre-migration definitions in a local fixture directory. Keep database exports outside the repository.
const fixtureDir=process.argv[2];
if(!fixtureDir)throw Error('node test_receipt.cjs <fixture directory with funcs-current.json (proname,body) and meta.json (proname,args,identity,md)>');
const raw=parse(path.join(fixtureDir,'funcs-current.json')),meta=parse(path.join(fixtureDir,'meta.json')),patch=read(path.join(__dirname,'../receipt_guard.sql'));
const match=n=>raw.find(q=>q.proname===n),info=n=>meta.find(q=>q.proname===n);
const names=['confirm_receive','correct_log','set_log_sign'], md=s=>crypto.createHash('md5').update(s).digest('hex');
const L="'00000000-0000-4000-8000-000000000004'", P="'00000000-0000-4000-8000-000000000001'",O="'00000000-0000-4000-8000-000000000002'";
const seed=async(st='pending')=>sql(`truncate momos_products,momos_orders,momos_shipments,momos_cfe_lots,momos_cfe_outs,momos_stock_moves,momos_logs,calls,receipts;
insert into momos_products(id,cfe,name,std_g,bean) values(${P},100,'QA',200,'QA');
insert into momos_orders(id,product_id,qty_done,log_id,status) values(${O},${P},100,${L},'생산완료');
insert into momos_logs(id,order_id,product_id,product_name,qty_ea,status,created_at) values(${L},${O},${P},'QA',100,'${st}',now());
insert into momos_stock_moves(kind,ref_type,ref_id,product_id,qty) values('완제품','log',${L},${P},100);`);
const rec=(q=100,k='a',l=L)=>`confirm_receive(${l},${q},'QA','${k}')`;
const revoke=(k='u',kind='received',on=false)=>`set_log_sign(${L},'${kind}',${on},'QA','${k}')`;
const correct=(k='rcq-1',reason='수령 수량으로 조정 (생산 100 → 80)')=>`correct_log(${L},80,'${reason}','${k}')`;
const cancel=`void_log(${L},'QA','cancel')`;
const state=()=>one(`select l.status, l.received_qty::int as received, p.cfe::int as inventory,
 (select sum(qty)::int from momos_stock_moves) as ledger,
 (select count(*)::int from calls where kind='audit') as audits,
 (select count(*)::int from receipts) as keys, (select count(*)::int from momos_logs) as logs from momos_logs l cross join momos_products p where l.id=${L}`);
async function setup(){
 const file=read(path.join(__dirname,'test_shipping.cjs'));
 const fixture=file.split('const fixture = `')[1].split('`;')[0];
 await sql(fixture+`
 alter table momos_products add std_g numeric,add bean text;
 alter table momos_orders add split_from uuid;
 alter table momos_logs add work_date date,add serial_full text,add label_id uuid,add lot text,add product_code text,add product_spec text,
  add machine text,add machine_id uuid,add worker text,add input_kg numeric,add input_kg_plan numeric,add leftover_kg numeric,add batch_codes text,
  add entered_by text,add created_at timestamptz default now(),add source text,add void_reason text,add voided_by uuid,
  add corrects uuid,add checked_by text,add checked_at timestamptz;
 create function is_admin() returns boolean language sql as 'select true';
 create function app_role() returns text language sql as 'select null::text';
 create function return_beans(uuid,date,text,text) returns numeric language sql as $$insert into calls values('beans');select 4::numeric$$;
 create function return_materials(uuid,date,text,text) returns int language sql as $$insert into calls values('materials');select 20$$;
 create function consume_beans(uuid,uuid,text,numeric,date,text,text) returns text language sql as $$insert into calls values('used');select 'QA'::text$$;
 create function consume_materials(uuid,uuid,numeric,date,text,text) returns void language sql as $$insert into calls values('pack')$$;
 create function add_product_stock(uuid,numeric,text,text,uuid,text,date,text) returns void language sql as $$
  insert into momos_stock_moves(kind,ref_type,ref_id,product_id,qty) values ('완제품',$4,$5,$1,$2);
  update momos_products set cfe=cfe+$2 where id=$1$$;
 create or replace function idem_hit(text) returns jsonb language sql as $$select r||jsonb_build_object('replayed',true) from receipts where k=$1$$;
 `);
 for (const name of ['void_log',...names]) {
   const b=match(name).body; assert.equal(md(b),info(name).md);
   await sql('create function public.'+name+'('+info(name).args+') returns jsonb language plpgsql security definer set search_path=public,extensions,auth as $fn$'+b+'$fn$;');
 }
}
async function sig(){return (await db.query("select proname as name,md5(prosrc) as md,prosrc,oid,proacl,proconfig,prosecdef from pg_proc where proname in ('void_log','confirm_receive','set_log_sign','correct_log') and pronamespace='public'::regnamespace order by 1")).rows}
let checks=0;
async function ok(expr){const r=await value(expr);assert(r.ok,expr+JSON.stringify(r));checks++;return r}
async function refuse(expr,code){const before=await state(),r=await value(expr);assert.equal(r.code,code,JSON.stringify(r));assert.deepEqual(await state(),before);checks++}
async function pair(a,b,rollback=false){
 // Two live application requests on a shared single-backend DB. Submit B before A settles.
 let second, observed;
 const first=await db.transaction(async tx=>{
   const r=await value(a,tx); assert(r.ok,JSON.stringify(r));
   second=value(b); observed=true;
   if(rollback)throw Error('QA_CANCEL');
   return r;
 }).catch(e=>{if(rollback&&e.message==='QA_CANCEL')return null;throw e});
 assert(observed);
 return [first,await second];
}
async function main(){
 await setup();
 for(const [first,next] of [[100,80],[80,100]]){await seed();await ok(rec(first));await ok(rec(next,'b'));assert.equal((await state()).received,next)}
 await seed();await ok(rec());await ok(correct('cl-legacy'));assert.equal((await state()).inventory,80);
 await seed();await ok(cancel);await ok(revoke());assert.equal((await state()).status,'pending');
 console.log('Baseline defects: competing approval and revision, stale correction, un-sign of a void log reproduced');
 const before=await sig();
 await sql("begin; do $x$ declare d text; begin select pg_get_functiondef('public.correct_log(uuid,numeric,text,text)'::regprocedure) into d; execute replace(d,'v_need numeric;', 'v_need  numeric;'); end $x$;");
 await assert.rejects(sql(patch),/변경 감지/);await sql('rollback');assert.deepEqual(await sig(),before);
 await sql(patch);const after=await sig();await sql(patch);assert.deepEqual(await sig(),after);
 const specs=rows=>rows.map(({md,prosrc,...params})=>params);assert.deepEqual(specs(after),specs(before));
 assert.deepEqual(after.filter((x,i)=>x.md!==before[i].md).map(x=>x.name),names);
 for (const [a,b] of [[100,80],[80,100],[100,100],[0,75],[60,0]]) for (const rollback of [false,true]){
   await seed();const [,r]=await pair(rec(a),rec(b,'b'),rollback);
   if(rollback)assert(r.ok);else assert.equal(r.code,'receipt_conflict');
   const q=rollback?b:a;assert.deepEqual(await state(),{status:q===100?'approved':'revision',received:q,inventory:100,ledger:100,audits:1,keys:1,logs:1});
   const replay=await ok(rec(q,rollback?'b':'a'));assert.equal(replay.replayed,true);checks++;
 }
 for(const st of ['approved','revision','unknown']){await seed(st);await refuse(rec(),'receipt_conflict')}
 for(const st of ['pending','fixed']){await seed(st);await ok(rec());await ok(revoke());await ok(rec(90,'other'));await refuse(revoke('late'),'receipt_conflict')}
 await seed();await sql("update momos_logs set status=null, received_by='QA'");await refuse(rec(),'receipt_conflict');
 await seed();await sql("update momos_logs set status=null");await ok(rec());
 await seed();await ok(cancel);await refuse(rec(),'void_receipt');await refuse(revoke(),'void_receipt');await refuse(revoke('s','checked',true),'void_receipt');
 for(const n of [100,80]){
   for(const k of ['rcq-1','cl-legacy']){await seed();const [,r]=await pair(rec(n),correct(k));assert.equal(r.code,'receipt_conflict');assert.equal((await state()).inventory,100);checks++}
   await seed();const [first,r]=await pair(correct(),rec(n));assert.equal(r.code,'void_receipt');assert.equal((await state()).ledger,80);
   await ok(rec(80,'replacement',"'"+first.new_log_id+"'"));assert.equal((await state()).logs,3);
 }
 await seed();await ok(rec(80));await ok(correct('fx-1','수정요청 처리'));assert.equal((await state()).inventory,80);
 await seed();await ok(rec(100));await refuse(correct('fx-1','수정요청 처리'),'receipt_conflict');await ok(correct('cl-regular','일반 정정'));assert.equal((await state()).inventory,80);
 await seed();await ok(rec());await ok(revoke('check','checked',true));await ok(revoke('uncheck','checked',false));
 await seed();await sql("create function qa_fail() returns trigger language plpgsql as $$begin raise exception 'QA_FAIL'; end$$; create trigger qa_fail before insert on calls for each row execute function qa_fail();");
 const s=await state();await assert.rejects(value(rec()),/QA_FAIL/);assert.deepEqual(await state(),s);await sql('drop trigger qa_fail on calls');await ok(rec());
 await seed();await ok(rec());await sql("create or replace function idem_hit(text) returns jsonb language sql volatile as $$select case when nextval('qa_n')>1 then r||jsonb_build_object('replayed',true) else null end from receipts where k=$1$$;".replace('create or replace','create sequence qa_n; create or replace'));
 assert((await ok(rec())).replayed);assert.equal((await state()).audits,1);
 console.log('PASS checks including competing clients, manual corrections, retries, conflicting schema and atomic rollback',checks);
 const back=after.filter(x=>names.includes(x.name)).map(x=>{
   const original=match(x.name).body;
   return "do $undo$ declare d text; o text; begin select pg_get_functiondef(oid),prosrc into strict d,o from pg_proc where oid='public."+x.name+"("+info(x.name).identity.split(', ').map(s=>s.split(' ')[1]).join(',')+")'::regprocedure; if md5(o)<>'"+x.md+"' then raise exception 'fingerprint changed'; end if; execute replace(d,o,$prev$"+original+"$prev$); end $undo$;";
 }).join('\n');
 await sql('begin;'+back+'commit;');assert.deepEqual(await sig(),before);console.log('Tested restoration of exact original bodies.');
}
main().catch(e=>{console.error(e.message,e.where,e.stack.split('\n').filter(x=>x.includes('test_receipt.cjs')));process.exitCode=1}).finally(()=>db.close());

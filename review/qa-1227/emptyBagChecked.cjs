// node emptyBagChecked.cjs index.html [empty_bag_checked.sql [empty_actual.sql]]
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{PGlite}=require('@electric-sql/pglite');
const read=p=>fs.readFileSync(p,'utf8');
const html=read(process.argv[2]||'index.html'),migration=read(process.argv[3]||require('node:path').join(__dirname,'empty_bag_checked.sql'));
const legacy=process.argv[4] ? read(process.argv[4]) : `
create function public.empty_bag_to_log(uuid,uuid,text,text) returns jsonb language plpgsql set search_path=public as $$
declare q numeric;kg numeric; r jsonb;
begin
 select stock_kg into q from momos_mms where id=$2;
 update momos_mms set stock_kg=0 where id=$2;
 update momos_logs set input_kg=input_kg+q where id=$1 returning input_kg into kg;
 insert into momos_consumptions(id,log_id,mms_id,used_kg) values(gen_random_uuid(),$1,$2,q);
 r:=jsonb_build_object('ok',true,'added_kg',q,'input_kg',kg);
 perform idem_put($4,'qa',$2,r);
 return r;
end $$;`;
const A='00000000-0000-4000-8000-000000000001',B='00000000-0000-4000-8000-000000000002';
(async()=>{
const db=new PGlite(),one=async(s,a=[])=>Object.values((await db.query(s,a)).rows[0])[0];
try{
await db.exec(`create role anon;create role authenticated;
create table momos_logs(id uuid primary key,void_of uuid,status text,input_kg numeric,product_id uuid,product_name text,product_code text,product_spec text,serial text,work_date date,input_source text);
create table momos_mms(id uuid primary key,stock_kg numeric,bean text,roast_date date,batch int);
create table momos_consumptions(id uuid primary key,log_id uuid,work_date date,product_id uuid,product_name text,product_code text,product_spec text,bean text,mms_id uuid,roast_date date,batch int,batch_code text,batch_full text,used_kg numeric,cancelled_at timestamptz);
create table momos_idempotency_keys(key text primary key,result jsonb);
create function is_admin() returns boolean language sql as $$select current_setting('qa.admin',true)='yes'$$;
create function deny_err(text) returns jsonb language sql as $$select '{"ok":false,"code":"denied"}'::jsonb$$;
create function actor_name(text) returns text language sql as $$select 'QA'::text$$;
create function write_audit(text,text,text,text) returns void language sql as $$select null::void$$;
create function put_stock_move(text,text,uuid,uuid,uuid,uuid,text,numeric,text,text,text,date,text) returns void language sql as $$select null::void$$;
create function idem_hit(text) returns jsonb language sql as $$select result from public.momos_idempotency_keys where key=$1$$;
create function idem_put(text,text,uuid,jsonb) returns void language sql as $$insert into public.momos_idempotency_keys values($1,$4)$$;
insert into momos_logs(id,input_kg) values('${A}',10);
insert into momos_mms(id,stock_kg) values('${B}',2.1);`);
await db.exec(legacy);await db.exec(migration);
const run=(m=2.1,l=10,key='eb-'+A+'-'+B)=>one('select empty_bag_to_log_checked($1,$2,$3,$4,null,$5)',[A,B,m,l,key]);
assert.equal(await one("select has_function_privilege('anon',oid,'execute') from pg_proc where proname='empty_bag_to_log_checked'"),false);
assert.equal((await run()).code,'denied');await db.exec("set qa.admin='yes'");
assert.equal((await run()).code,'unlinked');assert.equal((await run(2.1,10,'bad')).code,'invalid');
await db.exec(`insert into momos_consumptions(id,log_id,mms_id,used_kg,cancelled_at) values(gen_random_uuid(),'${A}','${B}',5,now())`);
assert.equal((await run()).code,'unlinked');
await db.exec('update momos_consumptions set cancelled_at=null');
assert.equal((await run(2)).code,'stale_stock');assert.equal((await run(2.1,3)).code,'stale_stock');
assert.equal(Number(await one('select stock_kg from momos_mms')),2.1);
assert.equal((await run()).input_kg,12.1);assert.equal((await run()).replayed,true);
assert.equal((await run(2)).code,'duplicate');assert.equal(Number(await one('select count(*) from momos_consumptions')),2);
assert.equal(Number(await one('select stock_kg from momos_mms')),0);
}finally{await db.close()}
const start=html.indexOf('async function emptyBagToLog('),script=new vm.Script(html.slice(start,html.indexOf('\n}',start)+2));
for(const mode of ['ok','left','input','missing','replayed','user','reject']){
 let calls=0,loss=0,dialogs=0; const m={id:B,stock_kg:2.1},l={id:A,input_kg:10},noop=()=>{};
 const ctx={sb:{},CURRENT_USER:'QA',DB:{logs:[l],mms:[m]},requireUser:async()=>true,isManager:()=>true,
 CONSL:()=>dialogs===2&&mode==='missing'?[]:[{mms_id:B,log_id:A,used_kg:5}],logLive:()=>true,batchLabel:String,fmt:String,
 prodById:()=>({}),stdKg:()=>10,lossFlagOf:noop,lossRuleOf:()=>({}),LOSS_FLAG_T:{},renderAll:noop,pullWhere:noop,toast:noop,uid:noop,
 mesChooseRow:async opt=>{
   assert.equal(opt.items.length,1);
   assert.equal(opt.items[0].id,A);dialogs++;return {item:opt.items[0]};
 },
 ask:async()=>{dialogs++;if(mode==='left')m.stock_kg=1;if(mode==='input')l.input_kg=20;if(mode==='user')ctx.CURRENT_USER='other';return true},
 rpc:async(n,a,fn,opt)=>{calls++;assert.equal(n,'empty_bag_to_log_checked');assert.equal(a.p_expected,2.1);assert.equal(a.p_expected_input,10);assert(opt.noRetry);return {ok:mode!=='reject',added_kg:2.1,input_kg:12.1,replayed:mode==='replayed'}},
 mesSetLogLoss:async()=>{loss++;return {ok:true}}};
 script.runInNewContext(ctx);await ctx.emptyBagToLog(B);assert.equal(calls,+['ok','reject','replayed'].includes(mode),mode);assert.equal(loss,+(mode==='ok'));
}
console.log('PASS used batch remaining correction, stale stock/input, cancelled consumption, admin, duplicate and client checks');
})().catch(e=>{console.error(e.message,e.stack?.split('\n')[1]);process.exitCode=1});

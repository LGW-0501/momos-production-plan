'use strict';
// Run with trusted schema and function fixtures, never a connection URL.
// node test_lot.cjs base.json lot_guard.sql
const fs=require('node:fs'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const [base,candidate]=process.argv.slice(2).map(p=>fs.readFileSync(p,'utf8'));
const {funcs,cols}=JSON.parse(base);
const db=new PGlite('memory://'),exec=q=>db.exec(q);
const val=async(q,args=[])=>(await db.query('select '+q+' as v',args)).rows[0].v;
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const lot=id(1),prod=id(2);
async function setup(){
 await exec(`create role authenticated;create schema extensions;
 create table momos_perms(role text, cap text, "on" boolean);
 create table audit_qa(what text);
 create function app_role() returns text language sql as $$select current_setting('qa.role',true)$$;
 create function is_admin() returns boolean language sql as $$select app_role()='admin'$$;
 create function is_device() returns boolean language sql as $$select false$$;
 create function deny_err(text) returns jsonb language sql as $$select jsonb_build_object('ok',false,'code','denied')$$;
 create function actor_name(uuid) returns text language sql as $$select 'QA'::text$$;
 create function write_audit(text,text,text,text) returns void language sql as $$insert into audit_qa values($1)$$;`);
 for(const name of ['momos_cfe_lots','momos_cfe_outs']){
   await exec('create table '+name+'('+cols.find(x=>x.table_name===name).cols+');alter table '+name+' add primary key(id),alter column id set default gen_random_uuid()');
 }
 for(const name of ['may','cfe_lot_out']){
   const f=funcs.find(t=>t.name===name);
   await exec('create function public.'+name+'('+f.args+') returns '+f.ret+' language '+f.lang+(f.prosecdef?' security definer':'')+(f.proconfig||[]).map(s=>' set '+s).join('')+' as $qa$'+f.body+'$qa$');
   assert.equal(await val("(select md5(prosrc) from pg_proc where proname=$1)",[name]),f.md);
 }
 await exec('grant select on all tables in schema public to authenticated');
}
const seed=async (n=20,role='ship')=>exec("set qa.role='"+role+"';truncate momos_cfe_outs,momos_cfe_lots,audit_qa;insert into momos_cfe_lots(id,product_id,product_name,left_qty)values('"+lot+"','"+prod+"','QA',"+n+")");
const snap=()=>val("jsonb_build_array((select left_qty from momos_cfe_lots),(select coalesce(sum(qty),0) from momos_cfe_outs),(select count(*) from momos_cfe_outs),(select count(*) from audit_qa))");
const post=({q=4,n=20,k='dispatch',l=lot}={})=>val("public.cfe_lot_out_checked(p_lot_id=>$1,p_qty=>$2,p_kind=>$3,p_date=>current_date,p_note=>null,p_user_name=>null,p_expected_left=>$4)",[l,q,k,n]);
const old=()=>val("cfe_lot_out($1,4,'dispatch',current_date,null,null)",[lot]);
async function test(){
 await setup();await seed();await old();await old();assert.deepEqual(await snap(),[12,8,2,2]);
 await seed(2);assert.equal((await old()).qty,2);
 const original=await snap();await exec(candidate);assert.deepEqual(await snap(),original);
 let n=0;
 for(const k of ['dispatch','use']){
   for(const role of ['admin','lead','floor','ship','qc']){
    await seed(20,role);await exec('set role authenticated');
    const [a,b]=await Promise.all([post({k}),post({k})]);
    assert(a.ok&&a.batch_id&&a.qty===4&&a.left===16);assert(!b.ok&&b.code==='stale_lot');
    assert.deepEqual(await snap(),[16,4,1,1]);assert.equal(await val('(select kind from momos_cfe_outs)'),k);
    assert.equal((await post({n:16,k,q:16})).left,0);assert.equal((await post({n:16,k,q:16})).ok,false);
    assert.deepEqual(await snap(),[0,20,2,2]);await exec('reset role');n++;
   }
   for(const stock of [0,2,5,19,21,25]){
    await seed(stock);const before=await snap();assert.equal((await post({k})).ok,false);assert.deepEqual(await snap(),before);n++;
   }
 }
 for(const spec of [{q:0},{q:-1},{q:0.5},{q:21},{q:null},{n:null},{n:'NaN'},{l:id(6)},{k:null},{k:'unknown'}]){
  await seed();assert.equal((await post(spec)).ok,false);assert.deepEqual(await snap(),[20,0,0,0]);n++;
 }
 await seed(20,'none');assert.equal((await post()).ok,false);assert.deepEqual(await snap(),[20,0,0,0]);n++;
 await seed();await exec("alter table audit_qa add constraint fail check(false)");
 await assert.rejects(post());assert.deepEqual(await snap(),[20,0,0,0]);await exec("alter table audit_qa drop constraint fail");assert((await post()).ok);n++;
 const last=await snap();await exec("drop function public.cfe_lot_out_checked(uuid,numeric,text,date,text,text,numeric)");await exec(candidate);
 assert.deepEqual(await snap(),last);console.log('PASS',n,'LOT checks, stale receipts rolled back, single connection and reinstall');
}
test().catch(e=>{console.error(e.message,e.where,e.stack.slice(0,450));process.exitCode=1}).finally(()=>db.close());

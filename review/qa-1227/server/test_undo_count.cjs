'use strict';
// Offline only. node test_undo_count.cjs private-definitions.json undo_guard.sql
const fs=require('node:fs'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const defs=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const patch=fs.readFileSync(process.argv[3],'utf8');
const db=new PGlite('memory://'),exec=q=>db.exec(q);
const val=async q=>(await db.query('select '+q+' as v')).rows[0].v;
const snap=()=>val("jsonb_build_array((select jsonb_agg(l order by id) from momos_cfe_lots l),(select jsonb_agg(o order by id) from momos_cfe_outs o),(select count(*) from qa_audit))");
const batch="'00000000-0000-4000-8000-000000000001'::uuid";
const call=()=>val("cfe_dispatch_undo_safe("+batch+",'QA')");
const total=()=>val("(select sum(left_qty)::int from momos_cfe_lots)");
const md=()=>val("(select md5(prosrc) from pg_proc where proname='cfe_dispatch_undo_safe')");
const reset=kind=>exec(`truncate momos_cfe_lots,momos_cfe_outs,qa_audit;
  insert into momos_cfe_lots values(1,20,0,null,'A'),(2,20,20,null,'B');
  insert into momos_cfe_outs values(1,${batch},current_date,1,'A',20,'${kind}',null);`);
(async()=>{
  await exec(`create table momos_cfe_lots(id int primary key,qty numeric,left_qty numeric,shipment_id int,product_name text);
    create table momos_shipments(id int primary key,cancelled_at timestamptz);
    create table momos_cfe_outs(id int primary key,batch_id uuid,out_date date,lot_id int,product_name text,qty numeric,kind text,cancelled_at timestamptz);
    create table qa_audit(event text);
    create function may(text) returns boolean language sql as $$select current_setting('qa.allow',true)='yes'$$;
    create function deny_err(text) returns jsonb language sql as $$select '{"ok":false,"code":"denied"}'::jsonb$$;
    create function actor_name(uuid) returns text language sql as $$select 'QA'::text$$;
    create function write_audit(text,text,text,text) returns void language sql as $$insert into qa_audit values($1)$$;
    set qa.allow='yes';`);
  for(const f of defs){
    await exec('create function public.'+f.name+'('+f.args+') returns '+f.ret+' language plpgsql '+(f.prosecdef?'security definer ':'')+(f.proconfig||[]).map(s=>' set '+s).join('')+' as $qa$'+f.body+'$qa$');
    assert.equal(await val("(select md5(prosrc) from pg_proc where proname='"+f.name+"')"),f.md);
  }
  await reset('count');const initial=await snap(),old=await md();
  assert.equal(await total(),20);assert.equal((await call()).ok,true);assert.equal(await total(),40);
  console.log('BASE count returns 20 twice -> 40');await reset('count');
  await exec("begin;"+patch);const expected=await md();assert.notEqual(expected,old);assert.deepEqual(await snap(),initial);
  await exec("rollback");assert.equal(await md(),old);
  await exec(patch);assert.equal(await md(),expected);assert.deepEqual(await snap(),initial);
  for(const kind of ['count','dispatch','use']){
    await reset(kind);const before=await snap();
    await exec("set qa.allow='no'");assert.equal((await call()).code,'denied');assert.deepEqual(await snap(),before);await exec("set qa.allow='yes'");
    if(kind==='count'){
      for(let i=0;i<2;++i){assert.equal((await call()).code,'count_review');assert.deepEqual(await snap(),before);assert.equal(await total(),20);}
    }else{
      assert.deepEqual(await call(),{ok:true,rows:1});assert.equal(await total(),40);
      const after=await snap();assert.equal((await call()).already,true);assert.deepEqual(await snap(),after);
    }
  }
  await reset('dispatch');
  await exec(`insert into momos_cfe_outs values(2,${batch},current_date,2,'B',1,'count',null)`);
  const mixed=await snap();assert.equal((await call()).code,'count_review');assert.deepEqual(await snap(),mixed);
  await reset('use');await exec('update momos_cfe_lots set left_qty=1 where id=1');
  const over=await snap();assert.equal((await call()).code,'qty_mismatch');assert.deepEqual(await snap(),over);
  await reset('dispatch');await exec('delete from momos_cfe_lots where id=1');
  const gone=await snap();assert.equal((await call()).code,'ship_cancelled');assert.deepEqual(await snap(),gone);
  await assert.rejects(exec(patch));assert.equal(await md(),expected);
  console.log('PASS count, mixed, use, dispatch, repeat, denied, missing, over, rollback, reinstall guard',expected);
})().catch(e=>{console.error(e.message,e.where);process.exitCode=1;}).finally(()=>db.close());

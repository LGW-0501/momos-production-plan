// Offline, isolated PostgreSQL. No application settings, credentials, or stored rows are read.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {PGlite} = require('@electric-sql/pglite');
const migration = fs.readFileSync(path.join(__dirname,'roastMachineSettings.sql'),'utf8');
const id = n => '10000000-0000-4000-8000-0000000000'+String(n).padStart(2,'0');
const [A,B,C,D,S,T,U,V] = [1,2,3,4,11,12,13,14].map(id);
const k = 'roast.bean.machine.weights.v1';
const fixture = `
CREATE ROLE authenticated;
CREATE ROLE anon;
CREATE TABLE public.momos_beans(id uuid PRIMARY KEY,name text,end_date text,machine text);
CREATE TABLE public.momos_roasters(id uuid PRIMARY KEY,name text,active boolean);
CREATE TABLE public.momos_bean_roasters(bean text,roaster_id uuid,allowed boolean,batch_kg numeric);
CREATE TABLE public.momos_settings(key text PRIMARY KEY,value jsonb,updated_by text);
CREATE TABLE public.test_audit(key text,who text);
CREATE TABLE public.stock(qty numeric, lot text);
INSERT INTO public.stock VALUES (123.4,'test');
INSERT INTO public.momos_settings VALUES ('mat_lots','{"example":[]}',null),('roast.bean.weights.v1','{}',null);
INSERT INTO public.momos_beans VALUES ('${A}','가상A','--','S35_블렌드'),('${B}','가상B',NULL,' S 35_싱글 / p60_블렌드'),
  ('${C}','가상C','','없는 기종'),('${D}','가상D','2026-01-01','');
INSERT INTO public.momos_roasters VALUES ('${S}','S35',true),('${T}','S70',true),('${U}','P60',true),('${V}','P20',false);
INSERT INTO public.momos_bean_roasters VALUES ('가상A','${S}',true,0),('가상A','${T}',NULL,60),('가상A','${U}',false,35);
CREATE FUNCTION public.may(text) RETURNS boolean LANGUAGE sql AS $$ SELECT $1=current_setting('test.access',true) $$;
CREATE FUNCTION public.deny_err(text) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"ok":false,"code":"denied"}'::jsonb $$;
CREATE FUNCTION public.set_setting(text,jsonb,text) RETURNS jsonb LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  INSERT INTO momos_settings VALUES ($1,CASE WHEN current_setting('test.fail',true)='mismatch' THEN '{}'::jsonb ELSE $2 END,$3)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_by=excluded.updated_by;
  INSERT INTO test_audit VALUES ($1,$3);
  RETURN jsonb_build_object('ok',current_setting('test.fail',true) IS DISTINCT FROM 'denied');
END $$;`;
async function verify(db){
  const q = async (sql,args=[]) => (await db.query(sql,args)).rows;
  const snap = () => q(`SELECT (SELECT jsonb_agg(m ORDER BY key) FROM public.momos_settings m) settings,
     (SELECT jsonb_agg(t) FROM public.test_audit t) audit, (SELECT jsonb_agg(s) FROM public.stock s) stock`);
  const save = async (v,e) => (await q('SELECT public.set_roast_machine_weights_checked($1,$2,$3) result',
    [JSON.stringify(v),e===null?null:JSON.stringify(e),'test']))[0].result;
  let rejected=0;
  async function reject(v,e,code){
    const before=await snap(),res=await save(v,e);
    assert.equal(res.ok,false,JSON.stringify(v));
    assert.equal(res.code,code,JSON.stringify(v));
    assert.deepEqual(await snap(),before);
    rejected++;
  }
  await db.exec(fixture);
  const original=await snap();
  await db.exec(migration);
  await db.exec(migration);
  assert.deepEqual(await snap(),original);
  assert.deepEqual(await q(`SELECT has_function_privilege('anon',$1,'EXECUTE') anon,
    has_function_privilege('authenticated',$1,'EXECUTE') app`,['public.set_roast_machine_weights_checked(jsonb,jsonb,text)']),
    [{anon:false,app:true}]);
  const s={green:35,out:29},t={green:60,out:54};
  const v={[A]:{[S]:s,[T]:t}};
  await reject(v,null,'denied');
  await db.exec("SET test.access='roast'; SET ROLE authenticated");
  assert.deepEqual(await save(v,null),{ok:true});
  await db.exec("RESET ROLE");
  assert.deepEqual(await q('SELECT value,updated_by FROM public.momos_settings WHERE key=$1',[k]),[{value:v,updated_by:'test'}]);
  assert.deepEqual(await save(v,v),{ok:true,unchanged:true});
  await reject({},null,'changed');
  await reject({}, {},'changed');
  for (const invalid of [null,[],{},'a',{green:'35',out:29},{green:35,out:0},{green:0,out:0},{green:-1,out:-1},
    {green:35,out:35.01},{green:10000,out:2},{green:35.001,out:35},{green:35,out:34.999},{green:35},{out:35},{...s,extra:true}])
    await reject({[A]:{[S]:invalid}},v,'invalid');
  for(const invalid of [null,'x',[],{x:{[S]:s}},{[A]:{}},{[A]:[]},{[A]:null}]) await reject(invalid,v,'invalid');
  for(const b of [id(9),D]) await reject({...v,[b]:{[S]:s}},v,'bean');
  for(const [b,r] of [[A,U],[B,T],[C,V],[C,id(99)],[C,'unknown']]) await reject({...v,[b]:{[r]:s}},v,'roaster');
  await db.exec("SET test.access='base'");
  const v2={...v,[B]:{[S]:s,[U]:t},[C]:{[T]:{green:9999.99,out:0.01}}};
  for(const fail of ['mismatch','denied']){
    await db.exec("SET test.fail='"+fail+"'");
    await reject(v2,v,'write');
  }
  await db.exec("SET test.fail='off'");
  assert.equal((await save(v2,v)).ok,true);
  await reject(v,v,'changed');
  await db.exec(`UPDATE public.momos_beans SET end_date='2026-01-01' WHERE id='${B}';
    UPDATE public.momos_roasters SET active=false WHERE id='${T}';`);
  const v3={...v2,[A]:{[T]:t}};
  assert.equal((await save(v3,v2)).ok,true);
  await reject({...v3,[A]:{[T]:s}},v3,'roaster');
  const {[B]:removedBean,...withoutB}=v3, {[A]:removedMachine,...withoutA}=v3;
  await reject(withoutB,v3,'bean');
  await reject(withoutA,v3,'roaster');
  await db.exec(`UPDATE public.momos_beans SET end_date=NULL WHERE id='${B}';
    UPDATE public.momos_roasters SET active=true WHERE id='${T}';
    UPDATE public.momos_bean_roasters SET batch_kg=0 WHERE roaster_id='${T}';`);
  await reject(withoutA,v3,'roaster');
  await db.exec(`UPDATE public.momos_bean_roasters SET batch_kg=60 WHERE roaster_id='${T}';`);
  assert.equal((await save({},v3)).ok,true);
  const [final]=await snap();
  assert.equal(final.audit.length,4);
  assert.deepEqual(final.stock,original[0].stock);
  assert.deepEqual(final.settings.filter(x=>x.key!==k),original[0].settings);
  assert.deepEqual(final.settings.find(x=>x.key===k).value,{});
  console.log('PASS CAS, 4 writes incl. role, clear, hidden-preserving edit and '+rejected+' rejected saves with unchanged data');
}
const db=new PGlite();
verify(db).catch(e=>{console.error(e.message,e.where,e.stack.slice(0,1000));process.exitCode=1;}).finally(()=>db.close());

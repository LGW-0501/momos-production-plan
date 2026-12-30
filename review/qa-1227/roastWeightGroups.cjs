// In-memory only, using the existing single-plan SQL and its synthetic plan/idempotency fixture.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
const fixture = read('roastWeights.cjs').match(/const fixture = `([\s\S]*?)`;/)[1];
const base = read('roastWeights.sql'), migration = read('roastWeightGroups.sql');
const master = `
CREATE TABLE public.momos_beans(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text,end_date text,machine text);
CREATE TABLE public.momos_roasters(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text,active boolean);
CREATE TABLE public.momos_bean_roasters(bean text,roaster_id uuid,allowed boolean,batch_kg numeric);
CREATE TABLE public.momos_settings(key text PRIMARY KEY,value jsonb);
CREATE TABLE public.stock(qty numeric,lot text);
INSERT INTO public.stock VALUES (123.45,'test');
INSERT INTO public.momos_settings VALUES ('mat_lots','{"test":[]}'),('roast.bean.machine.weights.v1','{}');
INSERT INTO public.momos_beans(name,end_date,machine) VALUES
  ('가상A','--','S35_블렌드'),('가상B',NULL,' S 35_싱글 / p60_블렌드'),('가상C','','기타'),('가상D','2026-12-01','');
INSERT INTO public.momos_roasters(name,active) VALUES ('S35',true),('S70',true),('P60',true),('P20',false);
INSERT INTO public.momos_bean_roasters SELECT '가상A',id,CASE WHEN name='S70' THEN NULL ELSE name='S35' END,60
  FROM public.momos_roasters;`;
const group=(roaster,green_kg,kg,bean='가상A',count=1)=>({
  p_plan:{bean,plan_date:'2026-12-30',roaster,batch_kg:green_kg},p_rows:Array(count).fill({green_kg,kg})
});
async function verify(db) {
  const q=async(sql,args=[]) => (await db.query(sql,args)).rows;
  const save=async(v,key) => (await q('SELECT public.save_roast_weight_groups($1,$2) result',[JSON.stringify(v),key]))[0].result;
  const snap=async()=> (await q(`SELECT
     (SELECT jsonb_agg(p ORDER BY id) FROM public.momos_roasting p) plans,
     (SELECT jsonb_agg(l ORDER BY id) FROM public.momos_roast_lines l) lines,
     (SELECT jsonb_agg(i ORDER BY key) FROM public.idem i) keys,
     (SELECT jsonb_agg(s ORDER BY key) FROM public.momos_settings s) settings,
     (SELECT jsonb_agg(t) FROM public.stock t) stock`))[0];
  let rejects=0;
  async function reject(input,key='new'){
    const before=await snap(),res=await save(input,key);
    assert.equal(res.ok,false,JSON.stringify(input));
    assert.deepEqual(await snap(),before,'failed save must roll back all groups and keys');
    rejects++;
    return res;
  }
  await db.exec(fixture+master);
  await db.exec(base);
  const original=await snap();
  await db.exec(migration);
  await db.exec(migration);
  assert.deepEqual(await snap(),original);
  assert.deepEqual(await q(`SELECT has_function_privilege('anon',$1,'EXECUTE') anon,
    has_function_privilege('authenticated',$1,'EXECUTE') app`,['public.save_roast_weight_groups(jsonb,text)']),
    [{anon:false,app:true}]);
  const a=group('S35',35,29),b=group('S70',60,54),c=group('P60',60,54);
  const mix={p_plan:{...b.p_plan,batch_kg:null},p_rows:[...b.p_rows,{green_kg:59.35,kg:52.19}]};
  const rows=[a,mix];
  assert.equal((await reject(rows)).code,'denied');
  await db.exec("SET test.permit='on'");
  for(const bad of [null,{},[],[a],[a,a],[a,c],[a,group('P20',25,20)],[a,null],[a,group('missing',35,29)],
    [a,{...b,p_plan:{...b.p_plan,plan_date:'2026-12-31'}}],[a,{...b,p_plan:{...b.p_plan,roaster:''}}],
    [a,{...b,p_rows:[]}],[a,{...b,p_rows:[{green_kg:50,kg:50.01}]}],[a,{...b,p_rows:[{green_kg:50,kg:49.001}]}],
    [a,{...b,p_rows:[{green_kg:60,kg:54,done:true}]}],[a,{...b,p_rows:undefined}],[a,{...b,p_plan_id:'id'}],
    [a,group('S70',60,54,'가상A',99)],[a,group('S70',60,54,'가상B')],
    [group('S35',35,29,'가상B'),group('S70',60,54,'가상B')],
    ...['미등록','가상D'].map(bean=>[group('S35',35,29,bean),group('S70',60,54,bean)])])
    await reject(bad);
  await reject(rows,'');
  await reject(rows,'a'.repeat(151));
  await db.exec("SET test.fail_fit='on'");
  await reject(rows);
  await db.exec("SET test.fail_fit='off'; SET ROLE authenticated");
  const created=await save(rows,'new');
  assert.equal(created.ok,true,JSON.stringify(created));
  await db.exec('RESET ROLE');
  assert.equal(new Set(created.plan_ids).size,2);
  const [s,t]=created.plan_ids;
  const first=await snap();
  assert.equal(first.keys.length,3);
  assert.equal(first.plans.length,3);
  assert.equal(first.lines.length,4);
  assert.deepEqual(first.plans.filter(x=>x.id===s).map(x=>[x.roaster,x.batch_kg,x.plan_kg]),[['S35',35,29]]);
  assert.deepEqual(first.plans.filter(x=>x.id===t).map(x=>[x.roaster,x.batch_kg,x.plan_kg]),[['S70',null,106.19]]);
  assert.deepEqual(first.lines.filter(x=>x.plan_id===t).sort((x,y)=>x.seq-y.seq).map(x=>[x.green_kg,x.kg]),[[60,54],[59.35,52.19]]);
  await reject([b,a],'new');
  await reject([a,b],'new');
  await db.exec("UPDATE public.momos_roasters SET active=false WHERE name='S70'");
  assert.deepEqual(await save(rows,'new'),{...created,replayed:true});
  assert.deepEqual(await snap(),first);
  await reject(rows,'fresh');
  await db.exec("UPDATE public.momos_roasters SET active=true WHERE name='S70'");
  const second=await save([group('S35',35,29,'가상B',98),group('P60',60,54,'가상B')],'second');
  assert.equal(second.ok,true,JSON.stringify(second));
  assert.equal((await snap()).lines.length,103);
  const third=await save([group('S35',35,29,'가상C'),group('S70',60,54,'가상C'),group('P60',60,54,'가상C')],'third');
  assert.equal(third.plan_ids.length,3);
  const final=await snap();
  assert.deepEqual(final.settings,original.settings);
  assert.deepEqual(final.stock,original.stock);
  assert.deepEqual(final.plans.filter(x=>x.done),original.plans);
  assert.deepEqual(final.lines.filter(x=>x.done),original.lines);
  console.log('PASS group save, mixed weights, 99 total, replay, 3 machines, '+rejects+' atomic rejections and stock/LOT preservation');
}
const db=new PGlite();
verify(db).catch(e=>{console.error(e.message,e.where,e.stack.slice(0,1000));process.exitCode=1;}).finally(()=>db.close());

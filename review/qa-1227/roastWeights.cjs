// node roastWeights.cjs — requires @electric-sql/pglite (tested on 0.6.4).
// Only an in-memory PostgreSQL instance, synthetic rows, and the SQL next to this file.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const migration = fs.readFileSync(path.join(__dirname, 'roastWeights.sql'), 'utf8');

// Minimal interfaces for the existing permission, idempotency, and plan helpers.
// The fake creator deliberately starts with equal outputs, like a newly fitted plan.
const fixture = `
  create role anon;
  create role authenticated;
  create table momos_roasting(
    id uuid primary key default gen_random_uuid(), plan_date date, bean text, plan_kg numeric,
    received_kg numeric, roaster text, batch_kg numeric, batches numeric, done boolean, note text
  );
  create table momos_roast_lines(
    id uuid primary key default gen_random_uuid(), plan_id uuid references momos_roasting,
    bean text, seq numeric, roast_date date, kg numeric, done boolean, mms_id uuid,
    batch_no integer, note text
  );
  create table idem(key text primary key, op text, ref_id uuid, result jsonb);
  create function may(text) returns boolean language sql as $$
    select $1 = 'roast' and current_setting('test.permit',true)::boolean
  $$;
  create function deny_err(text) returns jsonb language sql as $$
    select '{"ok":false,"code":"denied"}'::jsonb
  $$;
  create function idem_claim(text,text) returns jsonb language plpgsql set search_path=public as $$
  begin
    insert into idem(key,op) values($1,$2) on conflict do nothing;
    if found then return null; end if;
    return (select result || '{"replayed":true}'::jsonb from idem where key=$1);
  end $$;
  create function idem_put(text,text,uuid,jsonb) returns void language sql set search_path=public as $$
    update idem set ref_id=$3, result=$4 where key=$1 and op=$2
  $$;
  create function upsert_roast_plan(uuid,jsonb,text) returns jsonb language plpgsql set search_path=public as $$
  declare p momos_roasting%rowtype;
  begin
    if $1 is not null or $3 is not null then raise exception 'unexpected nested update or key'; end if;
    insert into momos_roasting(plan_date,bean,batches,plan_kg,batch_kg,roaster,note,done)
      values(($2->>'plan_date')::date,$2->>'bean',($2->>'batches')::numeric,($2->>'plan_kg')::numeric,
             ($2->>'batch_kg')::numeric,$2->>'roaster',$2->>'note',false) returning * into p;
    insert into momos_roast_lines(plan_id,bean,seq,roast_date,kg,done)
      select p.id,p.bean,i,p.plan_date,trunc(p.plan_kg/p.batches,2),false
      from generate_series(1,p.batches::int) i;
    if current_setting('test.fail_fit',true)='on' then
      update momos_roast_lines set seq=0 where plan_id=p.id and seq=1;
    end if;
    return jsonb_build_object('plan_id',p.id,'ok',true,'lines',p.batches);
  end $$;
  insert into momos_roasting(bean,plan_date,plan_kg,batches,done)
    values ('이전 원두','2026-12-28',22,1,true);
  insert into momos_roast_lines(plan_id,bean,seq,roast_date,kg,done,mms_id,batch_no,note)
    select id,bean,1,plan_date,22,true,gen_random_uuid(),7,'입고 완료' from momos_roasting;
`;

async function verify(db) {
  const query = async (sql, args=[]) => (await db.query(sql,args)).rows;
  const call = async (id,plan,rows,key) => (await query(
    'select public.save_roast_weights($1,$2,$3,$4) result',
    [id, JSON.stringify(plan), JSON.stringify(rows), key]
  ))[0].result;
  const snapshot = () => query(`
    select (select jsonb_agg(p order by id) from momos_roasting p) plans,
           (select jsonb_agg(l order by id) from momos_roast_lines l) lines,
           (select jsonb_agg(i order by key) from idem i) requests
  `);
  let rejected = 0;
  async function reject(label,...args) {
    const before = await snapshot();
    const result = await call(...args);
    assert.equal(result.ok,false,label);
    assert.deepEqual(await snapshot(),before,label + ' must roll back all writes, including the claim');
    rejected++;
    return result;
  }
  await db.exec(fixture);
  const original = (await query('select * from momos_roast_lines'))[0];
  await db.exec(migration);
  await db.exec(migration);
  const legacy = () => query('select * from momos_roast_lines where id=$1',[original.id]);
  assert.deepEqual(await legacy(),[{...original,green_kg:null}]);
  const sig = 'public.save_roast_weights(uuid,jsonb,jsonb,text)';
  assert.deepEqual(await query(`
    select has_function_privilege('anon',$1,'EXECUTE') as anon,
           has_function_privilege('authenticated',$1,'EXECUTE') as app
  `,[sig]),[{anon:false,app:true}]);

  const plan = {bean:'가상 원두',plan_date:'2026-12-30',roaster:'가상 기계',batch_kg:60,note:'시험'};
  const weights = [{green_kg:60,kg:51.22},{green_kg:55,kg:44.11}];
  assert.equal((await reject('no permission',null,plan,weights,'new')).code,'denied');
  await db.exec("set test.permit='on'");
  for (const [label,invalid] of [
    ['empty',[]],['over 99',Array(100).fill(weights[0])],['invalid row',[null]],
    ['metadata injection',[{...weights[0],done:true}]],['absent input',[{kg:10}]],
    ['bad input precision',[{green_kg:50.001,kg:40}]],
    ...[null,'NaN',0,-2,50.001,51].map(kg=>['invalid kg '+kg,[{green_kg:50,kg}]])
  ]) await reject(label,null,plan,invalid,'bad');
  await reject('bad date',null,{...plan,plan_date:'2026-02-30'},weights,'bad');
  await reject('blank key',null,plan,weights,' ');
  await reject('untrusted header',null,{...plan,plan_kg:300},weights,'bad');
  await db.exec("set test.fail_fit='on'");
  await reject('bad sequence after creation',null,plan,weights,'new');
  await db.exec("set test.fail_fit='off'");

  const created = await call(null,plan,weights,'new');
  const id = created.plan_id;
  assert.deepEqual(created,{ok:true,plan_id:id,lines:2,plan_kg:95.33});
  const lines = () => query('select * from momos_roast_lines where plan_id=$1 order by seq',[id]);
  const header = async () => (await query('select * from momos_roasting where id=$1',[id]))[0];
  const saved = await lines();
  assert.deepEqual(saved.map(l=>({green_kg:+l.green_kg,kg:+l.kg})),weights);
  assert.equal(+(await header()).plan_kg,95.33);
  const beforeReplay = await snapshot();
  assert.deepEqual(await call(null,plan,weights,'new'),{...created,replayed:true});
  assert.deepEqual(await snapshot(),beforeReplay);
  await reject('changed replay',null,plan,[weights[0]],'new');
  const old = {plan_date:plan.plan_date,bean:plan.bean,plan_kg:95.33,batches:2};
  const edits = saved.map(l=>({
    id:l.id,previous_kg:+l.kg,previous_green_kg:+l.green_kg,roast_date:plan.plan_date,
    batch_no:null,green_kg:50,kg:40
  }));
  for (const patch of [{bean:'다른 원두'},{plan_date:'2026-12-29'},{batches:3},{plan_kg:90}])
    await reject('stale header '+Object.keys(patch),id,{...old,...patch},edits,'edit');
  for (const patch of [{previous_kg:1},{previous_green_kg:null},{previous_green_kg:undefined},
    {batch_no:2},{roast_date:'2026-12-29'},{id:original.id},{note:'미허용'}])
    await reject('conflicting second row '+Object.keys(patch),id,old,[edits[0],{...edits[1],...patch}],'edit');
  await reject('repeated id',id,old,[edits[0],edits[0]],'edit');
  await query('update momos_roasting set done=true where id=$1',[id]);
  await reject('closed plan',id,old,edits,'edit');
  await query('update momos_roasting set done=false where id=$1',[id]);
  await query('update momos_roast_lines set done=true where id=$1',[saved[1].id]);
  await reject('received second line',id,old,edits,'edit');
  await query('update momos_roast_lines set done=false,mms_id=gen_random_uuid() where id=$1',[saved[1].id]);
  await reject('linked second line',id,old,edits,'edit');

  const protectedRow = (await lines())[1], prior = await header();
  const changed = await call(id,old,[edits[0]],'edit');
  assert.deepEqual(changed,{ok:true,plan_id:id,plan_kg:84.11,lines:2});
  assert.deepEqual(await lines(),[{...saved[0],kg:'40',green_kg:'50'},protectedRow]);
  assert.deepEqual(await header(),{...prior,plan_kg:'84.11'});
  assert.deepEqual(await call(id,old,[edits[0]],'edit'),{...changed,replayed:true});
  await reject('stale second client',id,old,[edits[0]],'other');

  // A legacy unset weight is not zero. Recalculate only when all outputs are known.
  await query('update momos_roast_lines set green_kg=null,kg=null where id=$1',[saved[0].id]);
  const change = {...edits[0],previous_green_kg:null,previous_kg:null,kg:42};
  assert.equal((await call(id,{...old,plan_kg:84.11},[change],'legacy')).plan_kg,86.11);
  assert.deepEqual((await lines())[1],protectedRow);
  assert.equal((await call(null,plan,Array(99).fill(weights[0]),'max')).lines,99);
  assert.deepEqual(await legacy(),[{...original,green_kg:null}]);
  assert.equal(+(await query('select count(*) n from idem'))[0].n,4);
  console.log('PASS roastWeights — creation, edits, retries, 99 rows, legacy data, ACLs, '+rejected+' rejected requests with complete rollback');
}

(async()=>{
  const db = new PGlite();
  try { await verify(db); }
  finally { await db.close(); }
})().catch(error=>{ console.error(error); process.exitCode=1; });

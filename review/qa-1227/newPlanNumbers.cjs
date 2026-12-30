// Synthetic in-memory PostgreSQL only. Reuse the exact single-plan SQL and its synthetic fixture.
'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const {PGlite}=require('@electric-sql/pglite');
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
const fixture=read('roastWeights.cjs').match(/const fixture = `([\s\S]*?)`;/)[1];
const single=read('roastWeights.sql'),group=read('roastWeightGroups.sql'),patch=read('newPlanNumbers.sql');
const app=fs.readFileSync(path.join(__dirname,'../../index.html'),'utf8');
const ledger=vm.runInNewContext(app.slice(app.indexOf('function incomingLedger('),app.indexOf('function incomingNow('))+';incomingLedger');
const setup=`
  create table momos_mms(id uuid primary key default gen_random_uuid(),bean text,roast_date date,batch numeric,stock_kg numeric);
  create table momos_settings(key text primary key,value jsonb);
  insert into momos_settings values ('mat_lots','{"sample":[{"lot":"abc","qty":12}]}');
  create table momos_beans(name text,end_date text,machine text);
  create table momos_roasters(id uuid primary key default gen_random_uuid(),name text,active boolean);
  create table momos_bean_roasters(bean text,roaster_id uuid,allowed boolean,batch_kg numeric);
  insert into momos_beans values ('가상A',NULL,''),('끝번호',NULL,'');
  insert into momos_roasters(name,active) values ('S35',true),('S70',true);
  insert into momos_mms(bean,roast_date,batch,stock_kg) values
    ('가상A','2026-12-30',4,0),('가상A','2026-12-30',3,20.32),
    ('가상A','2026-12-31',95,100),('끝번호','2026-12-30',98,10);
  insert into momos_roasting(bean,plan_date,plan_kg,batches,done) values
    ('가상A','2026-12-30',29,1,false),('가상B','2026-12-30',29,1,false);
  insert into momos_roast_lines(plan_id,bean,seq,roast_date,kg,done,batch_no)
    select id,bean,1,plan_date,29,false,case when bean='가상A' then 7 else 99 end from momos_roasting where not done;
  -- Simulate a future fitter supplying some numbers, without changing the existing fixture.
  create function fixture_number() returns trigger language plpgsql as $$
  declare mode text := current_setting('test.preassign',true);
  begin
    if mode='duplicate' then new.batch_no:=32;
    elsif mode='collision' then new.batch_no:=4;
    elsif mode='pending' then new.batch_no:=7;
    elsif mode='partial' and new.seq=1 then new.batch_no:=15;
    elsif mode='wrongdate' then new.roast_date:=new.roast_date+1;
    end if;
    return new;
  end $$;
  create trigger fixture_number before insert on momos_roast_lines for each row execute function fixture_number();
`;
async function verify(db) {
  const q=async(text,args=[])=>(await db.query(text,args)).rows;
  const call=async(plan,rows,key,id=null)=>(await q('select public.save_roast_weights($1,$2,$3,$4) r',
    [id,JSON.stringify(plan),JSON.stringify(rows),key]))[0].r;
  const multi=async(groups,key)=>(await q('select public.save_roast_weight_groups($1,$2) r',[JSON.stringify(groups),key]))[0].r;
  const snap=async()=>(await q(`select (select jsonb_agg(p order by id) from momos_roasting p) plans,
    (select jsonb_agg(l order by id) from momos_roast_lines l) lines,
    (select jsonb_agg(i order by key) from idem i) requests,
    (select jsonb_agg(m order by id) from momos_mms m) stock,
    (select jsonb_agg(s order by key) from momos_settings s) settings`))[0];
  const def=async()=>(await q(`select pg_get_functiondef('public.save_roast_weights(uuid,jsonb,jsonb,text)'::regprocedure) d`))[0].d;
  const nums=async id=>(await q('select batch_no from momos_roast_lines where plan_id=$1 order by seq',[id])).map(l=>l.batch_no);
  let errors=0;
  async function reject(fn,label){
    const before=await snap(),res=await fn();
    assert.equal(res.ok,false,label);
    assert.deepEqual(await snap(),before,label+' must roll back all writes and idempotency keys');
    errors++;
    return res;
  }
  const day='2026-12-30',p={bean:'가상A',plan_date:day,roaster:'S35',batch_kg:35};
  const row={green_kg:35,kg:29},s=[row],pair=[row,row],end={...p,bean:'끝번호'};
  const groups=plan=>[{p_plan:plan,p_rows:s},{p_plan:{...plan,roaster:'S70',batch_kg:60},p_rows:[{green_kg:60,kg:54}]}];
  await db.exec(fixture+setup);
  await db.exec(single);await db.exec(group);
  await db.exec("set test.permit='on'");
  const legacy={...p,bean:'기존 미지정'};
  const prior=await call(legacy,s,'before');
  assert.deepEqual(await nums(prior.plan_id),[null]);
  const before=await snap(),old=await def();
  await db.exec(patch);await db.exec(patch);
  assert.deepEqual(await snap(),before);
  const delta=patch.split('$delta$')[1];
  assert.equal((await def()).replace(delta,''),old,'preserve old function including edit branch and permissions');
  assert.notEqual(await def(),old);
  await assert.rejects(db.exec(patch.replace('신규 배치 순번이 일치하지 않습니다.','invalid anchor')),/신규 계획 검증/);
  assert.deepEqual(await q(`select has_function_privilege('anon',$1,'execute') anon,
    has_function_privilege('authenticated',$1,'execute') app`,['public.save_roast_weights(uuid,jsonb,jsonb,text)']),
    [{anon:false,app:true}]);
  assert.equal((await call(legacy,s,'before')).replayed,true);
  assert.deepEqual(await snap(),before,'existing unnumbered replay must not backfill');
  await db.exec("set test.permit='off'");
  await reject(()=>call(p,pair,'new'),'permission');
  await db.exec("set test.permit='on';set role authenticated");
  const first=await call(p,pair,'new');
  await db.exec('reset role');
  assert.equal(first.ok,true,JSON.stringify(first));
  assert.deepEqual(await nums(first.plan_id),[8,9]);
  const saved=await snap();
  const booked=ledger(saved.plans,saved.lines,saved.stock,day);
  assert.equal(booked.pending.filter(x=>x.plan_id===first.plan_id).reduce((a,x)=>a+x.kg,0),58);
  assert.equal(booked.warnings.some(x=>x.plan_id===first.plan_id),false);
  assert.deepEqual(await call(p,pair,'new'),{...first,replayed:true});
  assert.deepEqual(await snap(),saved);
  await reject(()=>call(p,s,'new'),'changed request');
  for(const mode of ['duplicate','collision','pending','wrongdate']){
    await db.exec("set test.preassign='"+mode+"'");
    await reject(()=>call(p,pair,'retry'),mode);
  }
  await db.exec("set test.preassign='partial'");
  const pre=await call(p,pair,'retry');
  assert.deepEqual(await nums(pre.plan_id),[15,16]);
  await db.exec("set test.preassign='off'");
  const split=await multi(groups(p),'both');
  assert.equal(split.ok,true,JSON.stringify(split));
  assert.deepEqual(await nums(split.plan_ids[0]),[17]);
  assert.deepEqual(await nums(split.plan_ids[1]),[18]);
  const post=await snap();
  assert.deepEqual(await multi(groups(p),'both'),{...split,replayed:true});
  assert.deepEqual(await snap(),post);
  await reject(()=>multi(groups(end),'limit'),'2nd machine exceeds 99');
  await reject(()=>call(end,pair,'limit'),'single plan exceeds 99');
  assert.deepEqual(await nums((await call(end,s,'limit')).plan_id),[99]);
  await reject(()=>call(end,s,'limit-2'),'no remaining slots');
  assert.deepEqual(await nums((await call({...p,plan_date:'2026-12-31'},s,'tomorrow')).plan_id),[96]);
  assert.deepEqual(await nums((await call({...p,bean:'새 원두'},Array(99).fill(row),'fresh')).plan_id),
    Array.from({length:99},(_,i)=>i+1));
  const line=saved.lines.find(l=>l.plan_id===first.plan_id&&l.seq===1);
  const edit={bean:p.bean,plan_date:day,plan_kg:58,batches:2};
  const changes=[{id:line.id,previous_kg:29,previous_green_kg:35,roast_date:day,batch_no:8,kg:28.7,green_kg:34}];
  assert.equal((await call(edit,changes,'edit',first.plan_id)).ok,true);
  assert.deepEqual(await nums(first.plan_id),[8,9]);
  const final=await snap();
  assert.deepEqual(final.stock,before.stock);
  assert.deepEqual(final.settings,before.settings);
  for(const table of ['plans','lines'])for(const x of before[table])assert.deepEqual(final[table].find(y=>y.id===x.id),x);
  console.log('PASS new plans only, incomingLedger 58kg, no duplicate numbers, mixed machines, replay, edits, preserved stock/LOT, '+errors+' atomic rejections');
}
const db=new PGlite();
verify(db).catch(e=>{console.error(e.message,e.where,e.stack.slice(0,1300));process.exitCode=1;}).finally(()=>db.close());

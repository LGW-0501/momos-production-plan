// node receiveRoastChecked.cjs — isolated PGlite, no credentials or network.
// ROAST_QA_SOURCES optionally points to local function definitions (never committed).
'use strict';
const a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {PGlite}=require('@electric-sql/pglite');
const src=process.env.ROAST_QA_SOURCES,qa=process.env.ROAST_QA_DIR||__dirname;
const read=f=>fs.readFileSync(f,'utf8'),local=f=>read(path.join(qa,f));
const base=local('roastWeights.cjs').match(/const fixture = `([\s\S]*?)`;/)[1];
const check=read(process.env.ROAST_CHECK_SQL||path.join(__dirname,'receiveRoastChecked.sql'));
const app=read(process.argv[2]||path.join(qa,'../../index.html'));
const ledger=vm.runInNewContext(app.slice(app.indexOf('function incomingLedger('),app.indexOf('function incomingNow('))+';incomingLedger');
const schema=`
  alter table momos_roasting add received_by text,add received_at timestamptz;
  alter table momos_roast_lines add received_by text,add received_at timestamptz,add batch_full text;
  create view momos_idempotency_keys as select * from idem;
  create or replace function may(text) returns boolean language sql as $$
    select $1=any(string_to_array(current_setting('test.allow',true),','))
  $$;
  create function actor_name(text) returns text language sql as $$ select 'QA'::text $$;
  create function write_audit(text,text,text,text) returns void language sql as $$ select $$;
  create table momos_beans(id uuid primary key default gen_random_uuid(),name text,mms_code text);
  create table momos_settings(key text primary key,value jsonb);
  insert into momos_settings values ('mat_lots','{"rolled":[{"lot":"test","qty":99.25}]}'),
    ('roast.bean.weights.v1','{"sample":{"green":33,"out":27}}'),
    ('roast.bean.machine.weights.v1','{"sample":{"S35":{"green":35,"out":29},"S70":{"green":60,"out":54}}}');
  create table momos_mms(id uuid primary key default gen_random_uuid(),bean text,roast_date date,batch integer,
    stock_kg numeric,in_date date,in_kg numeric,hold boolean,unique(bean,roast_date,batch));
  create table momos_stock_moves(id uuid primary key default gen_random_uuid(),kind text,ref_type text,ref_id uuid,
    mms_id uuid,bean text,qty numeric,unit text,reason text,move_date date,user_name text);
  create function put_stock_move(text,text,uuid,uuid,uuid,uuid,text,numeric,text,text,text,date,text)
   returns void language sql as $$
     insert into momos_stock_moves(kind,ref_type,ref_id,mms_id,bean,qty,unit,reason,move_date,user_name)
       values($1,$2,$3,$6,$7,$8,$9,$10,$12,$13)
   $$;
  insert into momos_mms(bean,roast_date,batch,stock_kg,in_date,in_kg,hold)
    values ('가상',current_date-2,1,19.75,current_date-2,24.25,false),('기존',current_date-1,9,77,current_date-1,77,true);
  set test.allow='roast';
`;
// Synthetic dependency for the regular offline suite. The optional source mode
// replaces this and the planning RPC with the supplied SQL in the same fixture.
const receiveStub=`
  create function public.receive_roast_line(p_line_id uuid,p_kg numeric default null,
      p_idempotency text default null,p_in_date date default null)
  returns jsonb language plpgsql security definer set search_path=public as $$
  declare r momos_roast_lines%rowtype; m uuid; x jsonb; n numeric;
  begin
    if not may('roast_in') then return deny_err('roast_in'); end if;
    if p_idempotency is not null then
      x:=idem_claim(p_idempotency,'receive_roast_line');
      if x is not null then return x; end if;
    end if;
    select * into strict r from momos_roast_lines where id=p_line_id for update;
    if r.done then return '{"ok":false,"code":"already_received"}'::jsonb; end if;
    n:=coalesce(p_kg,r.kg);
    if exists(select 1 from momos_mms where (bean,roast_date,batch)=(r.bean,r.roast_date,r.batch_no))
      then return '{"ok":false,"code":"dup_batch"}'::jsonb; end if;
    insert into momos_mms(bean,roast_date,batch,stock_kg,in_date,in_kg,hold)
      values (r.bean,r.roast_date,r.batch_no,n,p_in_date,n,false) returning id into m;
    perform put_stock_move('원두','roast_line',r.id,null,null,m,r.bean,n,'kg','입고','',p_in_date,'QA');
    update momos_roast_lines set kg=n,done=true,mms_id=m where id=r.id;
    update momos_roasting set
      (received_kg,done)=(select sum(kg) filter(where done),bool_and(done) from momos_roast_lines where plan_id=r.plan_id)
      where id=r.plan_id;
    x:=jsonb_build_object('ok',true,'mms_id',m,'kg',n,'batch_full','sample');
    if p_idempotency is not null then perform idem_put(p_idempotency,'receive_roast_line',r.id,x); end if;
    return x;
  end $$;
`;
async function verify(db){
  const rows=async(t,args=[])=>(await db.query(t,args)).rows;
  const one=async(t,args=[])=>(await rows(t,args))[0];
  await db.exec(base+schema);
  if(src){
    await db.exec('alter table momos_roast_lines add green_kg numeric');
    for(const f of ['save_roast_weights','receive_roast_line'])await db.exec(read(path.join(src,f+'.sql')));
  }else{
    await db.exec(local('roastWeights.sql'));
    await db.exec(local('newPlanNumbers.sql'));
    await db.exec(receiveStub);
  }
  const snap=async()=>one(`select
    (select jsonb_agg(x order by id) from momos_mms x) stock,
    (select jsonb_agg(x order by id) from momos_stock_moves x) moves,
    (select jsonb_agg(x order by key) from momos_settings x) settings,
    (select jsonb_agg(x order by id) from momos_roast_lines x) lines,
    (select jsonb_agg(x order by id) from momos_roasting x) plans`);
  await db.exec(`create function idem_hit(text) returns jsonb language sql as $$ select result from idem where key=$1 $$;`);
  if(src)await db.exec(read(path.join(src,'receive_roast_plan.sql')));
  else await db.exec(`create function public.receive_roast_plan(p_plan_id uuid,p_kg numeric,p_batches integer,p_idempotency text)
    returns jsonb language plpgsql as $f$ begin
  -- 조건부 update 로 중복 입고를 막는다 (동시에 눌러도 한 번만 통과)
  update momos_roasting set done = true where id=p_plan_id;
  return '{"ok":true}'::jsonb; end $f$;`);
  await db.exec(`
    create table momos_consumptions(mms_id uuid,cancelled_at timestamptz);
    create table momos_usages(mms_id uuid,cancelled_at timestamptz);
    create table momos_holds(mms_id uuid);
  `);
  await db.exec(process.env.ROAST_QA_UNDO?read(process.env.ROAST_QA_UNDO):`
    create function unreceive_batch(uuid,text) returns jsonb language plpgsql set search_path=public as $test$
    declare l momos_roast_lines%rowtype;
    begin
      if not may('roast') or exists(select 1 from momos_consumptions where mms_id=$1 and cancelled_at is null)
         or exists(select 1 from momos_usages where mms_id=$1 and cancelled_at is null) then
        return '{"ok":false}'::jsonb;
      end if;
      select * into strict l from momos_roast_lines where mms_id=$1;
      delete from momos_stock_moves where mms_id=$1;
      delete from momos_mms where id=$1;
      update momos_roast_lines set done=false,mms_id=null where id=l.id;
      update momos_roasting set done=false,received_kg=received_kg-l.kg where id=l.plan_id;
      return jsonb_build_object('ok',true,'line_id',l.id);
    end $test$;
  `);
  const original=await snap();
  await db.exec(check);
  a.deepEqual(await snap(),original,'install does not edit existing data');
  const signature='public.receive_roast_checked(uuid,jsonb,date,text)';
  a.deepEqual(await one(`select has_function_privilege('anon',$1,'execute') anon,
    has_function_privilege('authenticated',$1,'execute') auth`,[signature]),{anon:false,auth:true});
  const {day,inDay}=await one(`select (current_date-2)::text "day",(current_date-1)::text "inDay"`);
  const save=async(id,p,b,k)=>(await one('select save_roast_weights($1,$2,$3,$4) r',[id,JSON.stringify(p),JSON.stringify(b),k])).r;
  const plan={bean:'가상',plan_date:day,roaster:'S70',batch_kg:60};
  const pair={green_kg:60,kg:54};
  const result=await save(null,plan,[pair,pair],'create');a.equal(result.ok,true,JSON.stringify(result));
  const pid=result.plan_id;
  const lines=()=>rows('select id,bean,plan_id,roast_date::text,batch_no,kg::float8,green_kg::float8,done,mms_id from momos_roast_lines where plan_id=$1 order by seq',[pid]);
  const expected=({id,done,mms_id,...other})=>other;
  const [l1,l2]=await lines();
  const adjust=async(l,green,kg,total,k)=>save(pid,{bean:plan.bean,plan_date:day,batches:2,plan_kg:total},
    [{id:l.id,previous_kg:l.kg,previous_green_kg:l.green_kg,roast_date:l.roast_date,batch_no:l.batch_no,green_kg:green,kg}],k);
  const receive=async(l,x=expected(l),key='receive-'+l.id,date=inDay)=>{
    await db.exec('set role authenticated');
    try{return (await one('select receive_roast_checked($1,$2,$3,$4) r',[l.id,JSON.stringify(x),date,key])).r;}
    finally{await db.exec('reset role');}
  };
  let failures=0;
  async function reject(f,label){
    const before=await snap(),r=await f();
    a.equal(r?.ok,false,label+': '+JSON.stringify(r));
    a.deepEqual(await snap(),before,label+' changed state');failures++;
  }
  const show=async(total,received,pending,done)=>{
    const s=await snap();
    const p=s.plans.find(h=>h.id===pid);
    a.deepEqual([p.plan_kg,Number(p.received_kg),p.done,p.batch_kg,p.batches],[total,received,done,60,2]);
    const book=ledger(s.plans,s.lines,s.stock,day);
    a.deepEqual(Array.from(book.pending).filter(x=>x.plan_id===pid).sort((a,b)=>a.batch_no-b.batch_no).map(x=>x.kg),pending);
    a.deepEqual(Array.from(book.warnings).filter(x=>x.plan_id===pid),[]);
    a.deepEqual(s.stock.filter(x=>original.stock.some(m=>m.id===x.id)),original.stock);
    a.deepEqual(s.settings,original.settings);
    const actual=s.stock.filter(x=>s.lines.some(l=>l.plan_id===pid&&l.mms_id===x.id));
    a.equal(actual.reduce((n,m)=>n+m.in_kg,0),received);
    a.equal(s.moves?.length||0,actual.length);
    for(const m of actual){
      const l=s.lines.find(x=>x.mms_id===m.id),move=s.moves.find(x=>x.mms_id===m.id);
      a.deepEqual([m.in_kg,m.stock_kg,m.in_date,m.batch,m.roast_date,m.bean,l.done,l.kg],
        [l.kg,l.kg,inDay,l.batch_no,day,plan.bean,true,m.in_kg]);
      a.deepEqual([move.ref_id,move.ref_type,move.qty,move.unit,move.reason,move.move_date],[l.id,'roast_line',m.in_kg,'kg','입고',inDay]);
    }
  };
  const whole=async()=>(await one('select receive_roast_plan($1,108,2,null) r',[pid])).r;
  await reject(whole,'whole plan cannot bypass adjusted batches');
  await show(108,0,[54,54],false);
  a.equal((await adjust(l1,59.5,53.25,108,'changed')).ok,true);
  await show(107.25,0,[53.25,54],false);
  await reject(whole,'whole after adjustment');
  const [x,other]=await lines();a.deepEqual(other,l2);
  await reject(()=>receive(x),'editor without receipt permission');
  await db.exec("set test.allow='roast_in'");
  await reject(()=>receive(l1),'stale before adjustment');
  const exp=expected(x);
  for(const [field,value] of Object.entries({kg:53.26,green_kg:59.6,batch_no:9,bean:'별도',plan_id:x.id,roast_date:inDay})){
    await reject(()=>receive(x,{...exp,[field]:value},'bad-'+field),field);
    const missing={...exp};delete missing[field];
    await reject(()=>receive(x,missing,'missing-'+field),'missing '+field);
  }
  await reject(()=>receive(x,{...exp,green_kg:null},'lost-green'),'green lost');
  await reject(()=>receive(x,exp,'early','2000-01-01'),'too early');
  const r1=await receive(x);a.equal(r1.ok,true,JSON.stringify(r1));a.equal(+r1.kg,53.25);
  await show(107.25,53.25,[54],false);
  const once=await snap();
  const replay=await receive(x);
  if(replay.ok)a.equal(replay.mms_id,r1.mms_id);else a.equal(replay.ok,false);
  a.deepEqual(await snap(),once,'network retry');
  await reject(()=>receive(x,exp,'new-duplicate'),'duplicate receipt');
  await db.exec("set test.allow='roast'");
  await reject(()=>adjust(x,57,52,107.25,'closed'),'edit after receipt');
  a.equal((await adjust(other,61.8,55.5,107.25,'up')).ok,true);
  await show(108.75,53.25,[55.5],false);
  const [prior,y]=await lines();a.equal(prior.green_kg,59.5);a.equal(prior.mms_id,r1.mms_id);
  await db.exec("set test.allow='roast_in'");
  await reject(()=>receive(other),'stale second batch');
  const r2=await receive(y);a.equal(r2.ok,true,JSON.stringify(r2));a.equal(+r2.kg,55.5);
  await show(108.75,108.75,[],true);
  a.equal((await lines())[1].green_kg,61.8);
  // Correction runs as a single call. The receipt may fail after cancellation.
  const previous={...expected(x),previous_mms_id:r1.mms_id,actual_kg:52.75,actual_no:6};
  await reject(()=>receive(x,previous,'correction'),'receipt-only role');
  await db.exec("set test.allow='roast'");
  await reject(()=>receive(x,previous,'correction'),'edit-only role');
  await db.exec("set test.allow='roast,roast_in'");
  for (const delta of [{previous_mms_id:null},{previous_mms_id:r2.mms_id},{kg:51},{green_kg:55},
    {actual_date:inDay},{actual_kg:100},{actual_no:y.batch_no},{actual_kg:x.kg,actual_no:x.batch_no}]){
    await reject(()=>receive(x,{...previous,...delta},'correction'),'invalid correction '+JSON.stringify(delta));
  }
  for(const table of ['momos_holds','momos_consumptions','momos_usages']){
    await rows('insert into '+table+'(mms_id) values ($1)',[r1.mms_id]);
    await reject(()=>receive(x,previous,'correction'),'protected '+table);
    await rows('delete from '+table+' where mms_id=$1',[r1.mms_id]);
  }
  for(const edit of ['stock_kg=2','hold=true']){
    await rows('update momos_mms set '+edit+' where id=$1',[r1.mms_id]);
    await reject(()=>receive(x,previous,'correction'),'protected '+edit);
    await rows('update momos_mms set stock_kg=in_kg,hold=false where id=$1',[r1.mms_id]);
  }
  await db.exec(`create function qa_move_failed() returns trigger language plpgsql as $test$
    begin new.qty:=new.qty+0.5;return new;end $test$;
    create trigger qa_move_failed before insert on momos_stock_moves for each row execute function qa_move_failed()`);
  await reject(()=>receive(x,previous,'correction'),'failure after nested cancellation must restore the full original receipt');
  await db.exec('drop trigger qa_move_failed on momos_stock_moves');
  const corrected=await receive(x,previous,'correction');
  a.equal(corrected.ok,true,JSON.stringify(corrected));
  a.notEqual(corrected.mms_id,r1.mms_id);
  await show(108.25,108.25,[],true);
  const [newX]=await lines();a.equal(newX.batch_no,6);
  await reject(()=>receive(x,previous,'correction'),'retry old receipt after lost response');
  await reject(()=>receive(x,previous,'another-correction'),'other worker with previous id');
  const next={...expected(newX),previous_mms_id:corrected.mms_id,actual_no:x.batch_no};
  await reject(()=>receive(newX,next,'correction'),'key from different correction');
  const renumbered=await receive(newX,next,'renumber');
  a.equal(renumbered.ok,true,JSON.stringify(renumbered));a.equal((await lines())[0].batch_no,x.batch_no);
  await show(108.25,108.25,[],true);
  console.log('PASS correction, renumber, permission, hold, usage, stale receipt and post-cancel rollback');
  // Ecount can supply a different confirmed output. Only the incremental
  // difference belongs on the parent, even if a user adjusted the line first.
  await db.exec("set test.allow='roast,roast_in'");
  const sm={...plan,roaster:'S35',batch_kg:35};
  const smResult=await save(null,sm,[{green_kg:35,kg:29}],'small');a.equal(smResult.ok,true);
  const smId=smResult.plan_id;
  const smLine=await one('select id,bean,plan_id,roast_date::text,batch_no,kg::float8,green_kg::float8 from momos_roast_lines where plan_id=$1',[smId]);
  const firstEdit=await save(smId,{bean:plan.bean,plan_date:day,batches:1,plan_kg:29},[{
    id:smLine.id,previous_kg:29,previous_green_kg:35,roast_date:day,batch_no:smLine.batch_no,green_kg:34.25,kg:28.55
  }],'small-adjust');a.equal(firstEdit.ok,true);
  const reviewed={...expected(smLine),green_kg:34.25,kg:28.55};
  const actual={...reviewed,actual_kg:28.12,actual_no:9,actual_date:inDay};
  await db.exec("set test.allow='roast_in'");
  for(const alt of [{actual_kg:28.12},{actual_no:9},{actual_date:inDay}]){
    await reject(()=>receive(smLine,{...reviewed,...alt},'permissions'),'edit requires roast');
  }
  await db.exec("set test.allow='roast,roast_in'");
  for(const alt of [{actual_kg:34.26},{actual_kg:0},{actual_kg:28.123},{actual_no:0},{actual_no:100},{actual_date:'2200-01-01'},
                     {actual_no:1},{actual_no:x.batch_no}]){
    await reject(()=>receive(smLine,{...reviewed,...alt},'target'),'bad receipt '+JSON.stringify(alt));
  }
  await reject(()=>receive(smLine,actual,'receive-'+x.id),'key from another receipt');
  const key='weighed-override';
  await db.exec(`create function qa_bad_move() returns trigger language plpgsql as $test$
      begin new.qty:=new.qty+0.1;return new;end $test$;
      create trigger qa_bad_move before insert on momos_stock_moves for each row execute function qa_bad_move()`);
  await reject(()=>receive(smLine,actual,key),'movement mismatch must roll back');
  await db.exec('drop trigger qa_bad_move on momos_stock_moves');
  const receipt=await receive(smLine,actual,key);
  a.equal(receipt.ok,true,JSON.stringify(receipt));
  a.deepEqual(await one(`select r.plan_kg::float8,r.received_kg::float8,r.done,r.batch_kg::float8,
    l.green_kg::float8,l.kg::float8,l.batch_no,l.roast_date::text,m.in_kg::float8,m.stock_kg::float8,m.batch,s.qty::float8
    from momos_roasting r join momos_roast_lines l on l.plan_id=r.id
    join momos_mms m on m.id=l.mms_id join momos_stock_moves s on s.mms_id=m.id where r.id=$1`,[smId]),{
    plan_kg:28.12,received_kg:28.12,done:true,batch_kg:35,green_kg:34.25,kg:28.12,batch_no:9,roast_date:inDay,
    in_kg:28.12,stock_kg:28.12,batch:9,qty:28.12});
  const complete=await snap();
  await receive(smLine,actual,key);
  a.deepEqual(await snap(),complete,'repeat must not change plan or stock');
  // Old unpaired line is accepted only with an explicit unknown green weight.
  const legacy=await one(`with added as (
    insert into momos_roasting(bean,plan_date,plan_kg,batches,done)
      values ('기존',current_date-2,28.5,1,false) returning *
  ) insert into momos_roast_lines(plan_id,bean,seq,roast_date,kg,batch_no,done)
    select id,bean,1,plan_date,plan_kg,1,false from added
    returning id,bean,plan_id,roast_date::text,batch_no,kg::float8,green_kg,done,mms_id`);
  const rl=await receive(legacy);a.equal(rl.ok,true,JSON.stringify(rl));
  a.equal((await one('select in_kg::float8 n from momos_mms where id=$1',[rl.mms_id])).n,28.5);
  const final=await snap();a.deepEqual(final.settings,original.settings);
  a.deepEqual(final.stock.filter(x=>original.stock.some(m=>m.id===x.id)),original.stock);
  console.log('PASS',src?'local RPC sources':'isolated dependency stub','59.5→53.25 + 61.8→55.5 = 108.75; S35 29→28.55→28.12, partial ledger, rollback, replay, legacy, stock, LOT and defaults;',failures,'rejections');
}
(async()=>{const db=new PGlite();try{await verify(db);}finally{await db.close();}})().catch(e=>{
  console.error(e.stack,e.detail||'',e.where||'');process.exitCode=1;
});

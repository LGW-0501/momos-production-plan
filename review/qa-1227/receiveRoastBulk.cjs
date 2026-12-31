// Run against in-memory PostgreSQL only. Reuse the checked receipt's synthetic
// dependency and tables, with no production credentials, network or live data.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const read = name => fs.readFileSync(path.join(__dirname,name),'utf8');
function fixture(file,name) {
  const part=read(file).split('const '+name+'=').pop();
  assert(part.startsWith('`'),name+' fixture missing');
  return part.slice(1,part.indexOf('`;'));
}

async function verify(db) {
  const query=async (sql,args=[]) => (await db.query(sql,args)).rows;
  const one=async (...args) => (await query(...args))[0];
  await db.exec(read('roastWeights.cjs').match(/const fixture = `([\s\S]*?)`;/)[1]);
  await db.exec(fixture('receiveRoastChecked.cjs','schema'));
  await db.exec('alter table momos_roast_lines add green_kg numeric');
  await db.exec(fixture('receiveRoastChecked.cjs','receiveStub'));
  await db.exec(read('receiveRoastChecked.sql').split('-- Old whole-plan')[0]);
  const snapshot=()=>one(`select
    (select jsonb_agg(p order by id) from momos_roasting p) plans,
    (select jsonb_agg(l order by id) from momos_roast_lines l) lines,
    (select jsonb_agg(m order by id) from momos_mms m) stock,
    (select jsonb_agg(s order by id) from momos_stock_moves s) moves,
    (select jsonb_agg(k order by key) from momos_settings k) settings,
    (select jsonb_agg(i order by key) from idem i) requests`);
  const original=await snapshot();
  const migration=read('receiveRoastBulk.sql');
  await db.exec(migration);
  await db.exec(migration);
  assert.deepEqual(await snapshot(),original,'install changes no rows');
  assert.deepEqual(await one(`select
    has_function_privilege('anon',oid,'execute') anon,
    has_function_privilege('authenticated',oid,'execute') auth,prosecdef as definer,
    has_table_privilege('authenticated','momos_roast_lines','select') table_read
    from pg_proc where oid='public.receive_roast_bulk_checked(jsonb)'::regprocedure`),
    {anon:false,auth:true,definer:false,table_read:false});
  const submit=async items=>{
    await db.exec('set role authenticated');
    try {return (await one('select public.receive_roast_bulk_checked($1::jsonb) r',[JSON.stringify(items)])).r;}
    finally {await db.exec('reset role');}
  };
  const add=async (bean,n)=>{
    const {id}=await one(`insert into momos_roasting(bean,plan_date,plan_kg,batches,done)
      values($1,current_date-2,52*$2::int,$2,false) returning id`,[bean,n]);
    const rows=await query(`insert into momos_roast_lines(plan_id,bean,seq,roast_date,kg,green_kg,batch_no,done)
      select $1,$2,i,current_date-2,52,60,i,false from generate_series(1,$3) i
      returning id,plan_id,bean,roast_date::text,kg::float8,green_kg::float8,batch_no`,[id,bean,n]);
    return rows.map(({id,...expected})=>({
      p_line_id:id,p_expected:{...expected,actual_kg:52,actual_date:expected.roast_date,actual_no:expected.batch_no},
      p_in_date:expected.roast_date,p_idempotency:'rl-'+id
    }));
  };
  let rejected=0;
  const reject=async (items,code='bad_input')=>{
    const before=await snapshot();
    const result=await submit(items);
    assert.equal(result.ok,false);assert.equal(result.code,code);
    assert.deepEqual(await snapshot(),before,'invalid group wrote rows');
    rejected++;
  };
  const a=await add('가상 므쵸베리',3);
  await reject(a,'denied'); // fixture deny_err
  await db.exec("set test.allow='roast_in'");
  for(const items of [null,{},[],Array(101).fill(a[0]),[a[0],null],
    [a[0],{...a[1],p_line_id:'bad'}],[a[0],{...a[1],p_line_id:a[0].p_line_id.toUpperCase()}],
    [a[0],{...a[1],p_idempotency:a[0].p_idempotency}],[a[0],{...a[1],p_idempotency:' '}],
    [a[0],{...a[1],previous_mms_id:original.stock[0].id}],
    [a[0],{...a[1],p_expected:{...a[1].p_expected,previous_mms_id:original.stock[0].id}}]]) await reject(items);

  const expect=async (items,flags)=>{
    const r=await submit(items);
    assert.equal(r.ok,true,JSON.stringify(r));
    assert.deepEqual(r.items.map(x=>x.line_id),items.map(x=>x.p_line_id),'input order');
    assert.deepEqual(r.items.map(x=>x.ok),flags,JSON.stringify(r.items.slice(0,3)));
    const valid=r.items.filter(x=>x.ok);
    assert(valid.every(x=>x.mms_id));
    assert.equal(new Set(valid.map(x=>x.mms_id)).size,valid.length);
    assert(r.items.filter(x=>!x.ok).every(x=>x.code&&x.message&&!x.mms_id));
    return r.items;
  };
  const change=(item,patch)=>({...item,p_expected:{...item.p_expected,...patch}});
  const mixed=await expect([a[2],change(a[1],{kg:50}),a[0]],[true,false,true]);
  assert.equal(mixed[1].code,'review');
  const partial=await snapshot();
  assert.equal(partial.requests.length,2);
  assert.equal(partial.moves.length,2);
  assert.equal(partial.lines.find(x=>x.id===a[1].p_line_id).done,false);
  const p=partial.plans.find(x=>x.id===a[0].p_expected.plan_id);
  assert.equal(p.received_kg,104);assert.equal(p.done,false);
  const retry=await expect(a,[false,true,false]);
  assert.equal(retry[0].code,'already_received');
  const after=await snapshot();
  assert.equal(after.moves.length,3);assert.equal(after.requests.length,3);
  assert.equal(after.plans.find(x=>x.id===p.id).received_kg,156);
  assert.equal(after.plans.find(x=>x.id===p.id).done,true);
  await expect(a,[false,false,false]);
  assert.deepEqual(await snapshot(),after,'repeat created duplicate receipts');

  const b=await add('권한 시험',3);
  const edited=change(b[1],{actual_kg:51.5});
  const auth=await expect([b[0],edited,{...b[2],p_in_date:'bad-date'}],[true,false,false]);
  assert.equal(auth[1].code,'denied');assert.equal(auth[2].code,'bad_input');
  await db.exec("set test.allow='roast_in,roast'");
  await expect([edited,b[2]],[true,true]);
  const adjusted=(await snapshot()).plans.find(x=>x.id===b[0].p_expected.plan_id);
  assert.equal(adjusted.plan_kg,155.5);assert.equal(adjusted.received_kg,155.5);

  // An error after stock creation rolls back this row and its claim only.
  const c=await add('수불 시험',3);
  await db.exec(`create function qa_bulk_fault() returns trigger language plpgsql as $$
    begin
      if new.ref_id='${c[1].p_line_id}' then raise exception 'PRIVATE_DETAIL' using errcode='XX000'; end if;
      if new.ref_id='${c[2].p_line_id}' then new.qty:=0; end if;
      return new;
    end $$;
    create trigger qa_bulk_fault before insert on momos_stock_moves for each row execute function qa_bulk_fault()`);
  const fault=await expect(c,[true,false,false]);
  assert(!JSON.stringify(fault).includes('PRIVATE_DETAIL'));
  const broken=await snapshot();
  assert.equal(broken.requests.length,7);assert.equal(broken.moves.length,7);
  assert.equal(broken.stock.length,original.stock.length+7);
  await db.exec('drop trigger qa_bulk_fault on momos_stock_moves');
  await expect(c.slice(1),[true,true]);
  const hundred=[...await add('가상 A',50),...await add('가상 B',50)].reverse();
  await expect(hundred,Array(100).fill(true));
  const final=await snapshot();
  assert.equal(final.requests.length,109);assert.equal(final.moves.length,109);
  assert.equal(final.stock.length,original.stock.length+109);
  assert.deepEqual(final.stock.filter(x=>original.stock.some(s=>s.id===x.id)),original.stock);
  assert.deepEqual(final.settings,original.settings,'existing LOT and weight settings');
  assert.deepEqual(final.lines.filter(x=>original.lines.some(s=>s.id===x.id)),original.lines);
  assert.deepEqual(final.plans.filter(x=>original.plans.some(s=>s.id===x.id)),original.plans);
  console.log('PASS checked bulk receipt: partial success, per-row rollback, retry, permissions, input order, 100 rows, stock/LOT unchanged,',rejected,'whole-group rejections');
}
(async()=>{const db=new PGlite();try{await verify(db);}finally{await db.close();}})().catch(e=>{
  console.error(e.stack,e.detail||'',e.where||'');process.exitCode=1;
});

// node test_material_move.cjs [path/to/stock_screen_checked.sql]
// Requires @electric-sql/pglite. Only the QA guard runs, in an ephemeral
// database with synthetic inventory, permissions, events and helper stubs.
'use strict';
const {PGlite}=require('@electric-sql/pglite');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const candidate=fs.readFileSync(process.argv[2]||path.join(__dirname,'../stock_screen_checked.sql'),'utf8');
const guard=candidate.match(/CREATE (?:OR REPLACE )?FUNCTION public\.set_lot_setting_checked\([\s\S]+?\$body\$;/i)?.[0];
assert.ok(guard && guard.includes("move_v1") && guard.includes("edit_v1"),'missing QA LOT movement function');
const schema=String.raw`
-- Disposable PostgreSQL test database. Synthetic objects only.
CREATE SCHEMA extensions;
CREATE SCHEMA auth;
CREATE TABLE public.momos_materials (
 id uuid PRIMARY KEY, name text, kind text, unit text, stock numeric, code text,
 active boolean DEFAULT true, merged_into uuid, last_in date, last_use date);
CREATE TABLE public.momos_material_moves (
 id uuid PRIMARY KEY, date date, at timestamptz, material_id uuid, material_name text,
 label_id uuid, label_name text, kind text, qty numeric, before numeric, after numeric,
 note text, ref text, "user" text);
CREATE TABLE public.momos_settings (key text PRIMARY KEY,value jsonb,updated_at timestamptz,updated_by text);
CREATE TABLE public.momos_idempotency_keys (key text PRIMARY KEY,op text,ref_id uuid,result jsonb);
CREATE TABLE public.momos_orders (id uuid PRIMARY KEY);
CREATE TABLE public.fixture_stock_moves (mid uuid,qty numeric,unit text,kind text);
CREATE TABLE public.fixture_audit (verb text,actor text);
CREATE FUNCTION public.actor_name(text) RETURNS text AS $$ SELECT 'fixture'::text $$ LANGUAGE sql;
CREATE FUNCTION public.may(text) RETURNS boolean AS $$
 SELECT $1=ANY(string_to_array(COALESCE(NULLIF(current_setting('fixture.roles',true),''),'stock,work'),','))
$$ LANGUAGE sql;
CREATE FUNCTION public.deny_err(text) RETURNS jsonb AS $$ SELECT jsonb_build_object('ok',false,'code','forbidden','role',$1) $$ LANGUAGE sql;
CREATE FUNCTION public.fixture_fail() RETURNS trigger AS $$
BEGIN
 IF current_setting('fixture.fail',true) = TG_TABLE_NAME THEN
   RAISE EXCEPTION 'synthetic failure in %',TG_TABLE_NAME;
 END IF;
 RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['momos_materials','momos_material_moves','momos_settings',
  'momos_idempotency_keys','fixture_stock_moves','fixture_audit'] LOOP
   EXECUTE format('CREATE TRIGGER fail_injected BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.fixture_fail()',t);
 END LOOP;
END;
$$;
-- Exercise the second leg returning {ok:false} rather than throwing.
CREATE FUNCTION public.fixture_revoke() RETURNS trigger AS $$
BEGIN
 IF current_setting('fixture.deny_after_stock',true)='yes' THEN
  PERFORM set_config('fixture.roles','none',true);
 END IF;
 RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER deny_second_leg AFTER UPDATE OF stock ON public.momos_materials
 FOR EACH ROW EXECUTE FUNCTION public.fixture_revoke();
CREATE FUNCTION public.fail_edit_leg() RETURNS trigger AS $$
BEGIN
 IF split_part(NEW.ref,':',1)=current_setting('fixture.edit_fail',true) THEN
   RAISE EXCEPTION 'synthetic edit failure in %',NEW.ref;
 END IF;
 RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER inject_failure BEFORE INSERT ON public.momos_material_moves
 FOR EACH ROW EXECUTE FUNCTION public.fail_edit_leg();
-- Reduced dependencies for the QA fixture, not migrations.
CREATE FUNCTION public.set_setting(k text,v jsonb,actor text) RETURNS jsonb LANGUAGE plpgsql SET search_path=public AS $qa$
BEGIN
 IF NOT (may('work') OR may('plan') OR (k LIKE 'olot.%' AND may('qc'))) THEN RETURN deny_err('work'); END IF;
 INSERT INTO momos_settings(key,value,updated_by) VALUES(k,v,actor)
 ON CONFLICT(key) DO UPDATE SET value=v,updated_by=actor;
 RETURN '{"ok":true}';
END;
$qa$;
CREATE FUNCTION public.move_material_stock(mid uuid,op_kind text,n numeric,note_arg text,ref_arg text,dt date,token text)
RETURNS jsonb LANGUAGE plpgsql SET search_path=public AS $qa$
DECLARE item momos_materials; answer jsonb;
BEGIN
 IF NOT (may('stock') OR (op_kind='입고' AND may('work'))) THEN RETURN deny_err('stock'); END IF;
 SELECT result INTO answer FROM momos_idempotency_keys WHERE key=token;
 IF FOUND THEN RETURN answer || '{"replayed":true}'::jsonb; END IF;
 SELECT * INTO STRICT item FROM momos_materials WHERE id=mid FOR UPDATE;
 answer:=jsonb_build_object('ok',true,'before',item.stock,'after',item.stock+n);
 UPDATE momos_materials SET stock=item.stock+n WHERE id=mid;
 INSERT INTO momos_material_moves(id,material_id,qty,kind,before,after,note,date,ref) VALUES(gen_random_uuid(),mid,n,op_kind,item.stock,item.stock+n,note_arg,dt,ref_arg);
 INSERT INTO fixture_stock_moves VALUES(mid,n,item.unit,op_kind);
 INSERT INTO fixture_audit VALUES(op_kind,'qa');
 INSERT INTO momos_idempotency_keys VALUES(token,'qa',mid,answer);
 RETURN answer;
END;
$qa$;
`;
const mid='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const date='2020-01-01',at=date+'T00:00:00Z',by='QA';
const old=[{lot:'L0',qty:60,date},{lot:'L1',qty:40,date,cur:true}],otherRows=[{lot:'KEEP',qty:9,date}];
const tables=['momos_materials','momos_settings','momos_material_moves','momos_idempotency_keys','fixture_stock_moves','fixture_audit'];
const clone=x=>JSON.parse(JSON.stringify(x));
const inc=(qty=3,expected=old,lot='N1')=>({op:'move_v1',qty,kind:'입고',note:'입고 '+lot,idx:expected.length,
  token:'qa-add-'+lot,rows:[...clone(expected),{lot,qty,date,at,by}]});
const loss=(qty=3,expected=old)=>{const rows=clone(expected).map(x=>({...x,u0:x.u0||0,m0:x.m0||0})),idx=1,r=rows[idx];
 r.u0=(r.u0||0)+qty;r.loss=(r.loss||0)+qty;
 if(r.u0>=r.qty){delete r.cur;r.end={how:'로스 처리',at,by}}
 return {op:'move_v1',qty:-qty,kind:'폐기',note:'폐기 L1',idx,token:'qa-loss',rows};};
let db,checks=0,failures=0;
async function scalar(sql,args=[]){return Object.values((await db.query(sql,args)).rows[0])[0];}
const snapshot=()=>scalar('select jsonb_build_array('+tables.map(t=>'(select jsonb_agg(to_jsonb(f) order by to_jsonb(f)::text) from public.'+t+' f)').join(',')+')');
const enc=x=>x===null?null:JSON.stringify(x);
const call=(payload,{key='mat_lots',id=mid,expected=old,stock=100}={})=>
 scalar('select public.set_lot_setting_checked($1::text,$2::jsonb,$3::jsonb,$4::text,$5::uuid,$6::numeric)',
 [key,enc(expected),enc(payload),by,id,stock]);
async function roles(x){await scalar("select set_config('fixture.roles',$1,true)",[x]);}
async function setLedger(ledger){await db.query("update momos_settings set value=$1::jsonb where key='mat_lots'",[enc(ledger)]);}
async function blocked(payload,opts,code){
 const before=await snapshot(),r=await call(payload,opts);
 assert.equal(r?.ok,false,'expected denial, received '+JSON.stringify(r).slice(0,220));
 if(code)assert.equal(r.code,code);
 assert.deepEqual(await snapshot(),before,'blocked RPC left changes');
 return r;
}
async function saved(payload,opts={}){
 const start=opts.stock??100,end=Math.round(1000*(start+payload.qty))/1000;
 const n=await scalar('select count(*)::int from momos_material_moves');
 const movedBefore=await scalar('select to_jsonb(coalesce(sum(qty),0)) from fixture_stock_moves');
 const r=await call(payload,opts);
 assert.equal(r?.ok,true,JSON.stringify(r));assert.equal(r.before,start);assert.equal(r.after,end);
 assert.deepEqual(r.lot_rows,payload.rows);
 assert.equal(await scalar("select to_jsonb(stock) from momos_materials where id=$1",[mid]),end);
 assert.equal(await scalar("select to_jsonb(stock) from momos_materials where id=$1",[other]),9);
 const ledger=await scalar("select value from momos_settings where key='mat_lots'");
 assert.deepEqual(ledger[mid],payload.rows); assert.deepEqual(ledger[other],otherRows);
 assert.equal(await scalar('select count(*)::int from momos_material_moves'),n+1);
 assert.equal(await scalar('select count(*)::int from fixture_stock_moves'),n+1);
 assert.equal(await scalar('select count(*)::int from momos_material_moves where material_id=$1 and qty=$2 and before=$3 and after=$4 and kind=$5',[mid,payload.qty,start,end,payload.kind]),1);
 assert.equal(await scalar('select sum(qty)=$1::numeric from fixture_stock_moves',[Math.round(1000*(movedBefore+payload.qty))/1000]),true);
 return r;
}
async function test(name,body){
 checks++;
 await db.exec('begin');
 try{await body()}catch(e){failures++;console.error('FAIL',name,String(e.message).slice(0,300),e.where?.slice(0,220)||'');}
 finally{await db.exec('rollback')}
}
async function main(){
 db=await PGlite.create();
 await db.exec(schema);
 await db.query("insert into momos_materials(id,name,kind,unit,stock,code) values($1,'TEST-A','봉투','장',100,'TEST-01'),($2,'TEST-B','봉투','장',9,'TEST-02')",[mid,other]);
 await db.query("insert into momos_settings(key,value) values('mat_lots',$1::jsonb)",[enc({[mid]:old,[other]:otherRows})]);
 await db.query('insert into momos_orders values ($1)',[other]);
 const seed=await snapshot();
 await db.exec(guard);
 assert.deepEqual(await snapshot(),seed);
 await test('legacy LOT hold',async()=>{
   const rows=clone(old);rows[0].hold=true;
   const r=await call(rows);assert.equal(r.ok,true);assert.deepEqual(r.ledger,{[mid]:rows,[other]:otherRows});
   assert.equal(await scalar('select count(*)::int from momos_material_moves'),0);await blocked(rows,{},'stale_lot');
 });
 await test('legacy order LOT',async()=>{
   await roles('qc');const opts={key:'olot.'+other,expected:null,id:null,stock:null};
   const r=await call({mid,rows:old},opts);assert.equal(r.ok,true);await blocked({mid,rows:old},opts,'stale_lot');
 });
 const meter=()=>db.query("update momos_materials set unit='m',kind='풀패키지',code='TEST-03' where id=$1",[mid]);
 await test('int receipt',()=>saved(inc()));
 await test('int disposal',()=>saved(loss()));
 await test('whole remaining lot disposed',()=>saved(loss(40)));
 await test('previously partially discarded',async()=>{
  const prev=loss(4).rows; await setLedger({[mid]:prev,[other]:otherRows});
  await saved(loss(2,prev),{expected:prev});
 });
 await test('lotSnap tracks previous FIFO and targeted usage',async()=>{
   await db.query('update momos_materials set stock=83 where id=$1',[mid]);
   const p=loss(3);p.rows[0].u0=5;p.rows[0].m0=5;
   p.rows[1].u0=15;p.rows[1].m0=4;
   await saved(p,{stock:83});
 });
 await test('initial LOT for new material',async()=>{
  await setLedger({[other]:otherRows});await saved(inc(1,[]),{expected:[]});
 });
 await test('two sequential receipts',async()=>{
  const first=inc();await saved(first);await saved(inc(2,first.rows,'N2'),{expected:first.rows,stock:103});
 });
 await test('work receipt',async()=>{await roles('work');await saved(inc());});
 await test('work denied disposal',async()=>{await roles('work');await blocked(loss());});
 await test('plan denied receipt',async()=>{await roles('plan');await blocked(inc());});
 await test('no privilege',async()=>{await roles('none');await blocked(inc());await blocked(loss());});
 for(const make of [inc,loss]){
   const label=make().kind;
   for(const n of [.4,1.125])await test(label+' meters '+n,async()=>{await meter();await saved(make(n));});
   await test(label+' exact retry',async()=>{
    const p=make();await saved(p);const state=await snapshot();const r=await call(p);
    assert.deepEqual(await snapshot(),state);
    if(r.ok){assert.equal(r.after,100+p.qty);assert.deepEqual(r.lot_rows,p.rows);}
    else assert.ok(r.code);
   });
   await test(label+' old token after fresh changes',async()=>{
    const p=make();await saved(p);const next=inc(5,p.rows,'N2');
    await saved(next,{expected:p.rows,stock:100+p.qty});const state=await snapshot();await call(p);assert.deepEqual(await snapshot(),state);
   });
   await test(label+' conflicting token',async()=>{
    const p=make();await saved(p);const next=inc(5,p.rows,'N2');next.token=p.token;
    await blocked(next,{expected:p.rows,stock:100+p.qty});
   });
   await test(label+' stale stock',async()=>{await db.query('update momos_materials set stock=97 where id=$1',[mid]);await blocked(make(),{},'stale_stock')});
   await test(label+' stale LOT',async()=>{const l=clone(old);l[1].hold=true;await setLedger({[mid]:l,[other]:otherRows});await blocked(make(),{},'stale_lot')});
   await test(label+' missing ledger',async()=>{await db.exec('delete from momos_settings');await blocked(make())});
   await test(label+' merged',async()=>{await db.query('update momos_materials set merged_into=$1 where id=$2',[other,mid]);await blocked(make())});
   await test(label+' disabled',async()=>{await db.query('update momos_materials set active=false where id=$1',[mid]);await blocked(make())});
   await test(label+' missing stock',()=>blocked(make(),{stock:null}));
   await test(label+' LOT denied after stock write',async()=>{
     await db.exec("set local fixture.deny_after_stock='yes'; savepoint before_rpc");
     const before=await snapshot();
     let r;try{r=await call(make());}
     catch(e){await db.exec('rollback to savepoint before_rpc');r={ok:false};}
     assert.equal(r.ok,false);assert.deepEqual(await snapshot(),before,'nonthrowing denial left changes');
   });
   for(const table of tables){
    await test(label+' DB fails '+table,async()=>{
     await scalar("select set_config('fixture.fail',$1,true)",[table]);
     const before=await snapshot();await db.exec('savepoint before_rpc');
     let r;try{r=await call(make());}
     catch(e){await db.exec('rollback to savepoint before_rpc');assert.match(e.message,/synthetic failure/);r={ok:false};}
     assert.equal(r.ok,false);assert.deepEqual(await snapshot(),before,'partial state detected');
    });
   }
   for(const [name,mutate] of Object.entries({
    'invalid op':p=>p.op='typo','no token':p=>delete p.token,'empty token':p=>p.token='','overlong token':p=>p.token='z'.repeat(129),
    'bad index':p=>p.idx=9,'missing index':p=>delete p.idx,'bad sign':p=>p.qty=-p.qty,
    'missing quantity':p=>delete p.qty,'zero quantity':p=>p.qty=0,'string quantity':p=>p.qty=String(p.qty),
    'wrong kind':p=>p.kind='조정','missing rows':p=>delete p.rows,'wrong row count':p=>p.rows.pop(),
    'sibling changed':p=>p.rows[0].qty=2,'wrong delta':p=>p.qty*=2
   })){await test(label+' '+name,async()=>{const p=make();mutate(p);await blocked(p)});}
 }
 await test('negative balance',async()=>{await db.query('update momos_materials set stock=2 where id=$1',[mid]);await blocked(loss(),{stock:2});});
 await test('changed source LOT',()=>{const p=loss();p.rows[1].lot='swapped';return blocked(p)});
 await test('changed source qty',()=>{const p=loss();p.rows[1].qty=99;return blocked(p)});
 await test('loss exceeds LOT',()=>blocked(loss(41)));
 await test('loss without changed u0',()=>{const p=loss();delete p.rows[1].u0;return blocked(p)});
 await test('blank new LOT',()=>blocked(inc(4,old,' ')));
 await test('too many decimals',async()=>{await meter();await blocked(inc(.0009));});
 const receiptId='33333333-3333-4333-8333-333333333333', later='2020-01-02';
 const receipt=async({note='가상 입고 · LOT L1',qty=40,day=date}={})=>{
   await db.query("insert into momos_material_moves(id,date,material_id,kind,qty,note) values ($1,$2,$3,'입고',$4,$5)",[receiptId,day,mid,qty,note]);
 };
 const correction=({id=receiptId,qty=35,day=date,prior=40,priorDay=date,lot='L1',idx=1,expected=old,fixes=0}={})=>{
   const rows=clone(expected);
   if(idx>=0){if(qty===0)rows.splice(idx,1);else rows[idx]={...rows[idx],qty,date:day};}
   return {op:'edit_v1',id,qty,day,idx,lot,rows,why:'가상 정정',prior_qty:prior,prior_day:priorDay,fix_count:fixes,token:'test-edit-'+id+'-'+fixes};
 };
 const checked=async(p,{stock=100,expected=old,originalDay=date}={})=>{
   const before=await scalar("select jsonb_object_agg(id,to_jsonb(t)) from momos_material_moves t");
   const after=Math.round(1000*(stock+p.qty-p.prior_qty))/1000,redate=p.day!==p.prior_day;
   const response=await call(p,{stock,expected});
   assert.equal(response?.ok,true,JSON.stringify(response));assert.equal(response.before,stock);assert.equal(response.after,after);
   assert.deepEqual(response.lot_rows,p.rows);
   const all=await scalar("select jsonb_object_agg(id,to_jsonb(t)) from momos_material_moves t");
   for(const [id,value] of Object.entries(before))assert.deepEqual(all[id],value);
   const created=Object.values(all).filter(row=>!before[row.id]);
   assert.equal(created.length,redate?2:1);
   const close=created.find(row=>row.ref==='infix:'+p.id);
   assert.equal(close?.material_id,mid);assert.equal(close.date,originalDay);
   assert.equal(close.qty,redate?-p.prior_qty:Math.round(1000*(p.qty-p.prior_qty))/1000);
   assert.equal(close.after,after);assert.ok(close.note.includes(p.why));
   const opened=created.find(row=>row.ref==='inredate:'+p.id);
   if(redate){assert.equal(opened.date,p.day);assert.equal(opened.qty,p.qty);assert.equal(opened.before,stock);
     assert.equal(close.before,opened.after);assert.ok(opened.note.includes('입고일 '+p.day));}
   assert.equal(await scalar("select to_jsonb(stock) from momos_materials where id=$1",[mid]),after);
   assert.equal(await scalar("select to_jsonb(stock) from momos_materials where id=$1",[other]),9);
   assert.deepEqual(await scalar("select value from momos_settings where key='mat_lots'"),{[mid]:p.rows,[other]:otherRows});
   return opened;
 };
 for(const qty of [35,45,0])await test('simple edit '+qty,async()=>{await receipt();await checked(correction({qty}));});
 for(const qty of [40,42,33])await test('date edit '+qty,async()=>{
   await receipt();const p=correction({qty,day:later});await checked(p);await blocked(p);
 });
 await test('date->new receipt->edit again',async()=>{
   await receipt();const p=correction({day:later});const row=await checked(p);
   await checked(correction({id:row.id,day:later,priorDay:later,prior:p.qty,qty:31,expected:p.rows}),{stock:95,expected:p.rows,originalDay:later});
 });
 await test('cumulative quantity then date',async()=>{
   await receipt();const p=correction();await checked(p);
   const q=correction({qty:43,prior:35,fixes:1,expected:p.rows});await checked(q,{stock:95,expected:p.rows});
   const r=correction({qty:33,day:later,prior:43,fixes:2,expected:q.rows});await checked(r,{stock:103,expected:q.rows});
 });
 await test('meter repeated edits',async()=>{
   await meter();await receipt();const p=correction({qty:39.999});await checked(p);
   const q=correction({qty:39.599,prior:39.999,fixes:1,expected:p.rows});await checked(q,{stock:99.999,expected:p.rows});
   await checked(correction({qty:0,prior:39.599,fixes:2,expected:q.rows}),{stock:99.599,expected:q.rows});
 });
 for(const leg of ['infix','inredate','lot'])await test('injected failure in '+leg,async()=>{
   await receipt();
   const before=await snapshot(),p=correction({day:later});
   if(leg==='lot')await db.exec("set local fixture.fail='momos_settings'");
   else await scalar("select set_config('fixture.edit_fail',$1,true)",[leg]);
   await db.exec('savepoint edit_call');
   let r;try{r=await call(p);}
   catch(e){await db.exec('rollback to savepoint edit_call');assert.match(e.message,/synthetic/);r={ok:false};}
   assert.equal(r.ok,false);assert.deepEqual(await snapshot(),before);
   await db.exec("set local fixture.fail='';set local fixture.edit_fail=''");
   await checked(p);
 });
 for(const role of ['work','plan','stock','none','qc'])await test('edit permission '+role,async()=>{
   await roles(role);await receipt();
   if(role==='work')await checked(correction({day:later}));else await blocked(correction({day:later}));
 });
 for(const day of [date,later]){
   await test('permission lost after first stock write '+day,async()=>{
     await receipt();await db.exec("set local fixture.deny_after_stock='yes'");
     await blocked(correction({day}));await db.exec("set local fixture.deny_after_stock='no'");await checked(correction({day}));
   });
   await test('no LOT edit '+day,async()=>{
     await receipt({note:'일반 입고'});const p=correction({idx:-1,lot:'',day});
     await checked(p);await blocked(p);
   });
   await test('link excluded on duplicate LOT code '+day,async()=>{
     await receipt();const expected=clone(old);expected.unshift({...old[1],link_id:'QA-existing',note:'기존 재고 연결'});
     await setLedger({[mid]:expected,[other]:otherRows});await checked(correction({expected,idx:2,day}),{expected});
   });
   await test('ambiguous receipt must not move '+day,async()=>{
     await receipt();const expected=clone(old);expected.push({...old[1]});
     await setLedger({[mid]:expected,[other]:otherRows});await blocked(correction({expected,day}),{expected});
   });
   await test('different concurrent edit '+day,async()=>{
     await receipt();const a=correction({qty:36}),b=correction({qty:33,day});
     await checked(a);await blocked(b,{},'stale_stock');
   });
   await test('post-commit retry '+day,async()=>{
     await receipt();const p=correction({qty:35,day});
     await checked(p);await blocked(p);
     await blocked({...p,token:'another-call'}); // changed token still cannot reuse the prior version
   });
   await test('same balance after two edits '+day,async()=>{
     await receipt();const stale=correction({qty:45,day}),a=correction({qty:33});
     await checked(a);
     const b=correction({qty:40,prior:33,fixes:1,expected:a.rows});await checked(b,{stock:93,expected:a.rows});
     await blocked(stale,{},'stale_receipt');
   });
   await test('another session changed only the LOT '+day,async()=>{
     await receipt();const updated=clone(old);updated[1].hold=true;
     await setLedger({[mid]:updated,[other]:otherRows});await blocked(correction({day}),{},'stale_lot');
   });
   await test('different movement source '+day,async()=>{
     await receipt();await db.query('update momos_material_moves set material_id=$1 where id=$2',[other,receiptId]);
     await blocked(correction({day}),{},'stale_receipt');
   });
   await test('short stock '+day,async()=>{
     await receipt();await db.query('update momos_materials set stock=1 where id=$1',[mid]);
     await blocked(correction({day}),{stock:1});
   });
 }
 for(const field of [{link_id:'QA-linked'},{note:'기존 재고 연결'},{end:{how:'소진 처리'}},{u0:36},{loss:36},{date:later}]){
   for(const qty of [35,0])await test('protected LOT '+JSON.stringify(field)+' '+qty,async()=>{
     await receipt();const expected=clone(old);Object.assign(expected[1],field);await setLedger({[mid]:expected,[other]:otherRows});
     await blocked(correction({expected,qty}),{expected});
   });
 }
 for(const [key,v] of Object.entries({
   token:'',fix_count:1,id:'not-a-receipt',idx:-1,qty:-1,day:'2020-02-30',why:' ',prior_qty:45,prior_day:later,lot:'ABC'
 }))await test('invalid edit '+key,async()=>{await receipt();await blocked({...correction(),[key]:v});});
 await test('missing version',async()=>{await receipt();const p=correction();delete p.fix_count;await blocked(p);});
 await test('no change requested',async()=>{await receipt();await blocked(correction({qty:40}));});
 await test('cancel plus date change',async()=>{await receipt();await blocked(correction({qty:0,day:later}));});
 await test('wrong LOT selected',async()=>{await receipt();await blocked(correction({idx:0}));});
 await test('unrelated LOT changed',async()=>{await receipt();const p=correction({day:later});p.rows[0].qty++;await blocked(p);});
 await test('no LOT but attempted row change',async()=>{
   await receipt({note:'일반 입고'});const p=correction({idx:-1,lot:''});p.rows.pop();await blocked(p);
 });
 await test('edit applied to correction row',async()=>{
   await receipt();await db.query("update momos_material_moves set ref='infix:other' where id=$1",[receiptId]);await blocked(correction());
 });
 await test('original with date override in note',async()=>{
   await receipt({day:later,note:'가상 입고 · LOT L1 · 입고일 '+date});await checked(correction(),{originalDay:later});
 });
 await test('prior broken date amendment',async()=>{
   await receipt();await db.query("insert into momos_material_moves(id,kind,qty,material_id,ref) values(gen_random_uuid(),'입고',35,$1,$2)",[mid,'inredate:'+receiptId]);
   await blocked(correction({day:later}),{},'stale_receipt');
 });
 await test('fractional bag',async()=>{await receipt();await blocked(correction({qty:35.8}));});
 await test('meter precision exceeded',async()=>{await meter();await receipt();await blocked(correction({qty:35.8081}));});
 for(const close of [false,true])await test('prior key consumed '+(close?'second':'first'),async()=>{
   await receipt();
   const key='infix-'+receiptId+'-v0'+(close?'-close':'');
   await db.query("insert into momos_idempotency_keys(key,op,ref_id,result) values($1,'qa',$2,$3::jsonb)",[key,mid,enc({ok:true,before:close?135:100,after:close?95:135})]);
   await blocked(correction({day:later}),{},'review');
 });
 assert.deepEqual(await snapshot(),seed);
}
main().catch(e=>{console.error(e.message,e.where||e.stack?.slice(0,350));failures++;})
.finally(async()=>{if(db)await db.close();console.log({checks,failures});if(failures)process.exitCode=1;});

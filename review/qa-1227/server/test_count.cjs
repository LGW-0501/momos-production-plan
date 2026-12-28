'use strict';
// Offline only. node test_count.cjs definitions.json fixture-schema.json count_guard.sql
// Use '-' instead of the migration for an isolated baseline reproduction.
// PGlite has one connection. Paired submissions check repeated requests, not inter-session locks.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const [defsPath,basePath,sqlPath]=process.argv.slice(2);
const read=p=>fs.readFileSync(p,'utf8');
const defs=JSON.parse(read(defsPath)),{cols}=JSON.parse(read(basePath));
const db=new PGlite('memory://');
const exec=q=>db.exec(q),val=async(q,args=[])=>(await db.query('select '+q+' as v',args)).rows[0].v;
const id=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0');
const P=id(1),other=id(2),A=id(3),B=id(4),C=id(5),old=id(6);
const day='2025-02-10',early='2025-02-06',late='2025-02-08',past='2025-02-09';
const tables=['momos_products','momos_cfe_lots','momos_cfe_outs','audit_qa'];
const snap=()=>val('jsonb_build_array('+tables.map(t=>'(select jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text) from '+t+' x)').join(',')+')');
const expected=(product=P)=>val(`(select coalesce(jsonb_agg(jsonb_build_object('id',id,'left_qty',left_qty,
 'mfg_date',mfg_date,'serial',serial,'is_buf',is_buf) order by id),'[]'::jsonb)
 from momos_cfe_lots where product_id=$1 and left_qty>0)`,[product]);
const sum=(p=P)=>val('coalesce((select sum(left_qty)::int from momos_cfe_lots where product_id=$1),0)',[p]);
const count=t=>val('(select count(*)::int from '+t+')');
const step=(counted,mfg=null,serial=null,note=null)=>({counted,mfg,serial,note});
const split=()=>[step(0),step(7,early,'NEW-A','first'),step(20,late,'NEW-B','second')];
const callOld=s=>val('public.cfe_yard_count($1,$2,$3,$4,$5,$6,$7)',[P,s.counted,day,s.mfg,s.note,'QA',s.serial]);
const post=(expect,steps,when=day,p=P)=>val('public.cfe_yard_count_group($1::uuid,$2::date,$3::jsonb,$4::jsonb,$5::text)',
 [p,when,JSON.stringify(expect),JSON.stringify(steps),'QA']);
async function install(){
 await exec(`create role authenticated; create schema extensions; create schema auth;
 create table momos_perms(role text,cap text,"on" boolean);
 create table audit_qa(what text,msg text);
 create function app_role() returns text language sql as $$select current_setting('qa.role',true)$$;
 create function is_admin() returns boolean language sql as $$select app_role()='admin'$$;
 create function is_device() returns boolean language sql as $$select false$$;
 create function deny_err(text) returns jsonb language sql as $$select jsonb_build_object('ok',false,'code','denied')$$;
 create function actor_name(uuid) returns text language sql as $$select 'QA'::text$$;
 create function write_audit(text,text,text,text) returns void language sql as $$insert into audit_qa values($1,$3)$$;
 create function cfe_shelf_days() returns int language sql as $$select 4$$;`);
 for (const name of tables.slice(0,-1)){
   await exec('create table '+name+'('+cols.find(x=>x.table_name===name).cols+');alter table '+name+' add primary key(id),alter column id set default gen_random_uuid()');
 }
 await exec(`alter table momos_cfe_lots alter column is_buf set default false, alter column at set default now();
    grant select on all tables in schema public to authenticated;
    create function fail_count() returns trigger language plpgsql as $$begin
      if new.serial=current_setting('qa.fail',true) then raise exception 'QA: injected failure'; end if;
      if new.serial=current_setting('qa.distort',true) then new.left_qty:=new.left_qty-1; end if;
      return new; end$$;
    create trigger fail_count before insert on momos_cfe_lots for each row execute function fail_count();`);
 for(const name of ['may','_cfe_take','cfe_yard_count']){
   const f=defs.find(t=>t.name===name);assert(f);
   await exec('create function public.'+name+'('+f.args+') returns '+f.ret+' language plpgsql'+(f.prosecdef?' security definer':'')+(f.proconfig||[]).map(s=>' set '+s).join('')+' as $qa$'+f.body+'$qa$');
   assert.equal(await val("(select md5(prosrc) from pg_proc where proname=$1)",[name]),f.md);
 }
}
async function seed(role='ship',zero=false){
 await exec(`reset role;set qa.role='${role}';set qa.fail='';set qa.distort='';truncate ${tables.join(',')};
 insert into momos_products(id,name,cfe) values('${P}','fixture',41),('${other}','other',12);
 insert into momos_cfe_lots(id,product_id,product_name,serial,mfg_date,in_date,qty,left_qty,src,is_buf) values
 ('${A}','${P}','fixture','OLD-A','${early}','${early}',15,${zero?0:8},'ship',false),
 ('${B}','${P}','fixture','OLD-B','${late}','${late}',12,${zero?0:12},'count',true),
 ('${old}','${P}','fixture',null,null,'${early}',5,0,'count',false),
 ('${C}','${other}','other','OTHER','${late}','${late}',14,14,'ship',false);
 set role authenticated;`);
}
async function baseline(){
 for(const [serial,left] of [['NEW-A',0],['NEW-B',7]]){
   await seed();const steps=split();await exec("set qa.fail='"+serial+"'");
   for(const s of steps){
     if(s.serial===serial){await assert.rejects(callOld(s),/injected failure/);break;}
     assert.equal((await callOld(s)).ok,true);
   }
   assert.equal(await sum(),left);assert.equal(await sum(other),14);
   console.log('BASE 20 -> 0, interruption at '+serial+' leaves '+left);
 }
}
let pass=0;
async function sameOuter(){
 assert.equal(await sum(other),14);
 assert.equal(await val('(select cfe::int from momos_products where id=$1)',[P]),41);
 assert.equal(await val('(select left_qty::int from momos_cfe_lots where id=$1)',[old]),0);
}
async function accept(steps,{when=day,order=false}={}){
 const e=await expected(),before=await sum();
 const r=await post(order?e.reverse():e,steps,when);
 assert.equal(r?.ok,true,JSON.stringify(r));assert.equal(r.before,before);
 assert.equal(r.after,steps.at(-1).counted);assert.equal(await sum(),r.after);
 assert.equal(r.steps,steps.length);assert.equal(await count('audit_qa'),steps.length);
 await sameOuter();pass++;return e;
}
async function deny(e,steps,key,when=day,p=P){
 const before=await snap();
 let r;try{r=await post(e,steps,when,p);}catch(err){
   if(!String(err.message).includes('injected failure'))throw err;
   r={ok:false};
 }
 assert.equal(r?.ok,false,key+' unexpectedly accepted '+JSON.stringify(r));
 assert.deepEqual(await snap(),before,key+' changed data');pass++;
}
async function run(){
 await install();await baseline();
 if(sqlPath==='-')return;
 await seed();
 const original=await snap();await exec('reset role');await exec(read(sqlPath));await exec('set role authenticated');
 assert.deepEqual(await snap(),original,'install touched data');
 assert.equal(await val("(select prosecdef from pg_proc where proname='cfe_yard_count_group')"),false);
 for(const role of ['admin','lead','floor','qc','ship']){
   await seed(role);
   const e=await accept(split(),{order:true});
   const lots=await expected();
   assert.deepEqual(lots.map(l=>[l.serial,l.left_qty,l.mfg_date,l.is_buf]).sort(),[['NEW-A',7,early,false],['NEW-B',13,late,false]]);
   assert.equal(await count('momos_cfe_outs'),2);
   assert.equal(await val("(select sum(qty)::int from momos_cfe_outs where kind='count')"),20);
   await deny(e,split(),'stale same-total replay');
 }
 await seed('unknown');await deny(await expected(),split(),'role');
 await seed();
 await accept([step(25,late,'ADD'),step(31,day,'MORE')]);
 assert.equal((await expected()).find(l=>l.serial==='MORE').left_qty,6);
 await seed();
 await accept([step(14)],{when:past});
 assert.equal(await val('(select out_date::text from momos_cfe_outs)'),past);
 assert.deepEqual((await expected()).map(l=>l.left_qty),[2,12]);
 await seed();await accept([step(15),step(18,early,'PAST')],{when:past});
 assert.deepEqual((await expected()).map(l=>l.left_qty).sort((a,b)=>a-b),[3,3,12]);
 await seed();await accept([step(0)]);assert.equal((await expected()).length,0);
 await seed('ship',true);
 await accept([step(6,early,'ZERO'),step(16,late,'MORE')],{when:past});
 assert.equal(await val("(select count(*)::int from momos_cfe_lots where in_date=$1 and left_qty>0 and product_id=$2)",[past,P]),2);
 await seed('ship',true);await accept([step(10,day)]);
 assert.equal((await expected())[0].mfg_date,day);
 await seed();await exec("reset role;update momos_cfe_lots set serial=null,mfg_date=null where id='"+A+"';set role authenticated");
 await accept([step(21,late,'A')]);
 for(const serial of ['NEW-A','NEW-B']){
   await seed();await exec("set qa.fail='"+serial+"'");
   const e=await expected();await deny(e,split(),serial);
   await exec("set qa.fail=''");await accept(split());
 }
 await seed();await exec("set qa.distort='NEW-B'");
 await deny(await expected(),split(),'unexpected inserted quantity');
 await seed();const e=await expected();
 for(const [key,value] of Object.entries({id:id(13),mfg_date:late,left_qty:7,serial:'ALT',is_buf:true})){
   const v=structuredClone(e);v[0][key]=value;await deny(v,split(),'stale '+key);
 }
 for(const [name,v] of Object.entries({missing:e.slice(0,1),extra:e.concat(e[0]),duplicate:[e[0],e[0]],empty:[],null:null,object:{}}))
   await deny(v,split(),name);
 await deny([],split(),'unknown product',day,id(11));
 for(const [name,v] of Object.entries({empty:[],null:null,object:{},negative:[step(-1)],decimal:[step(5.2)],badQty:[step(null)],
   resetTwice:[step(0),step(0)],backwards:[step(0),step(7,early),step(5,late)],
   repeat:[step(0),step(7,early),step(7,late)],increaseThenReset:[step(27,late),step(0)],
   noQty:[{}],missingMfg:[step(25)],badDate:[step(0),step(8,early),step(16,'2025-02-30')],badFormat:[step(0),step(8,'25-1-1')],string:[step('25',day)],decreaseSerial:[step(2,null,'A')],decreaseMfg:[step(2,day)]}))
   await deny(e,v,name);
 for(const [reason,assignment] of Object.entries({serial:"serial='NEW-SERIAL'",date:"mfg_date=mfg_date+1",classification:"is_buf=not is_buf",
   quantitySwap:"left_qty=case when id='"+A+"' then left_qty+1 else left_qty-1 end"})){
   await seed();const stale=await expected();
   await exec(`reset role;update momos_cfe_lots set ${assignment} where product_id='${P}' and left_qty>0;set role authenticated`);
   assert.equal(await sum(),20);await deny(stale,split(),'same total, different '+reason);
 }
 await seed();
 const r=await Promise.all([post(e,split()),post(e,split())]);
 assert.equal(r.filter(x=>x.ok).length,1);
 assert.equal(await sum(),20);assert.equal(await count('audit_qa'),3);pass++;
 const end=await snap();
 await exec('reset role;drop function public.cfe_yard_count_group(uuid,date,jsonb,jsonb,text)');
 await exec(read(sqlPath));assert.deepEqual(await snap(),end);
 console.log('PASS count',pass,'rollback + reinstall, no business mutations during installation');
}
run().catch(e=>{console.error(e.message,e.where,e.stack?.slice(0,550));process.exitCode=1}).finally(()=>db.close());

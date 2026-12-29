// Only an in-memory disposable PostgreSQL instance. No network or operational data.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {PGlite}=require('@electric-sql/pglite');
const sql=fs.readFileSync(process.argv[2]||path.join(__dirname,'link_existing_roll_lot.sql'),'utf8');
const db=new PGlite(), id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const roll=id(1),bag=id(2),order=id(101),q=async(s,args=[])=>Object.values((await db.query(s,args)).rows[0])[0];
const init=`
CREATE ROLE authenticated;
CREATE ROLE anon;
CREATE TABLE public.momos_materials(id uuid PRIMARY KEY,code text NOT NULL,kind text NOT NULL,unit text NOT NULL,stock numeric,active boolean DEFAULT true,merged_into uuid);
CREATE TABLE public.momos_material_moves(id uuid PRIMARY KEY,material_id uuid,kind text,qty numeric);
CREATE TABLE public.momos_stock_moves(id uuid PRIMARY KEY,material_id uuid,kind text,qty numeric);
CREATE TABLE public.momos_orders(id uuid PRIMARY KEY,status text NOT NULL,log_id uuid,lot text);
CREATE TABLE public.momos_settings(key text PRIMARY KEY,value jsonb,updated_at timestamptz DEFAULT now(),updated_by text);
CREATE TABLE public.momos_audit(action text,target text,detail text,"user" text);
CREATE FUNCTION public.may(text) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT $1=ANY(string_to_array(current_setting('qa.caps',true),','))
$$;
CREATE FUNCTION public.write_audit(text,text,text,text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('qa.fail_audit',true)='yes' THEN RAISE EXCEPTION 'QA audit unavailable'; END IF;
 INSERT INTO public.momos_audit VALUES($1,$2,$3,$4);
END $$;
INSERT INTO public.momos_materials(id,code,kind,unit,stock)
 VALUES('${roll}','CFP0105','풀패키지','m',480),('${bag}','CFP0036','봉투','장',1000);
INSERT INTO public.momos_material_moves VALUES('${id(201)}','${roll}','조정',480);
INSERT INTO public.momos_stock_moves VALUES('${id(202)}','${bag}','입고',1000);
INSERT INTO public.momos_orders VALUES('${order}','생산중',null,'A');
INSERT INTO public.momos_settings(key,value) VALUES('unrelated','{"other":1}'),('mat_lots','{"${bag}":[{"lot":"pouch","qty":1000}]}');
SET qa.caps='work';
`;
const snap=()=>q(`SELECT jsonb_build_object(
 'stock',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.momos_materials x),
 'receipts',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.momos_material_moves x),
 'moves',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.momos_stock_moves x),
 'orders',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) FROM public.momos_orders x),
 'other',(SELECT jsonb_agg(to_jsonb(x) ORDER BY x.key) FROM public.momos_settings x WHERE key<>'mat_lots'),
 'other_lots',(SELECT value-'${roll}'::text FROM public.momos_settings WHERE key='mat_lots'))`);
const lotRows=()=>q("SELECT coalesce(value->$1::text,'[]'::jsonb) FROM public.momos_settings WHERE key='mat_lots'",[roll]);
const auditCount=()=>q('SELECT count(*)::int FROM public.momos_audit');
const stock=()=>q('SELECT stock::text FROM public.momos_materials WHERE id=$1::uuid',[roll]);
let calls=0;
async function link(params={},want=false,why){
 const balance=await stock(),before=await lotRows(),state=await snap(),audits=await auditCount();
 const opt={id:roll,expected:balance,rows:before,lot:'NEW',qty:'0.4',worker:'QA',key:'qa-token-'+(++calls),...params};
 const args=[opt.id,opt.expected,JSON.stringify(opt.rows),opt.lot,opt.qty,opt.worker,opt.key];
 let result;
 await db.exec('SET ROLE authenticated');
 try{result=await q('SELECT public.link_existing_roll_lot_checked($1::uuid,$2::numeric,$3::jsonb,$4::text,$5::numeric,$6::text,$7::text)',args)}
 finally{await db.exec('RESET ROLE')}
 assert.equal(result.ok,want,'request '+JSON.stringify(params)+' -> '+JSON.stringify(result));
 if(why) assert.match([result.code,result.message].join(' '),why);
 const after=await lotRows();
 assert.deepEqual(await snap(),state,'stock, receipts, stock moves, orders, other settings and other lots unchanged');
 if(!want||result.replay){
   assert.deepEqual(after,before);assert.equal(await auditCount(),audits);
 }else{
   assert.equal(await auditCount(),audits+1);assert.deepEqual(after,[...before,result.linked]);
   assert.equal(result.linked.lot,opt.lot.trim());assert.equal(result.linked.qty,Number(opt.qty));
   assert.equal(result.linked.by,opt.worker.trim());assert.equal(result.linked.link_id,opt.key);
 }
 return result;
}
async function fixture(n,rows=[],status='생산중',booked=0,logged=false){
 await db.query('UPDATE public.momos_materials SET stock=$1,active=true,merged_into=null WHERE id=$2',[n,roll]);
 await db.query("UPDATE public.momos_settings SET value=jsonb_set(value,ARRAY[$1::text],$2::jsonb) WHERE key='mat_lots'",[roll,JSON.stringify(rows)]);
 await db.query('UPDATE public.momos_orders SET status=$1,log_id=$2 WHERE id=$3',[status,logged?id(301):null,order]);
 await db.exec("DELETE FROM public.momos_settings WHERE key LIKE 'olot.%'");
 if(booked)await db.query("INSERT INTO public.momos_settings(key,value) VALUES($1,$2::jsonb)",['olot.'+order,JSON.stringify({mid:roll,rows:[{lot:'A',qty:booked}]})]);
}
(async()=>{
 await db.exec(init);await db.exec(sql);
 const signature='public.link_existing_roll_lot_checked(uuid,numeric,jsonb,text,numeric,text,text)';
 assert.equal(await q("SELECT has_function_privilege('anon',$1,'EXECUTE')",[signature]),false);
 assert.equal(await q("SELECT has_function_privilege('authenticated',$1,'EXECUTE')",[signature]),true);
 for(const caps of ['ship','stock','plan','none']){
   await db.query("SELECT set_config('qa.caps',$1,false)",[caps]);await link({},false,/권한/);
 }
 await db.exec("SET qa.caps='stock,plan'");
 const first={lot:' A ',qty:43.2,key:'qa-replay-key'};
 const r=await link(first,true);
 assert.equal(r.replay,false);assert.equal((await link({...first,rows:[]},true)).replay,true);
 await link({...first,qty:2});await link({...first,worker:'other'});await link({...first,lot:'Q'});
 await db.exec("SET qa.caps='work'");
 await link({lot:' a '},false,/이미/);
 await link({rows:[]},false,/stale/);await link({expected:400},false,/stale/);
 await link({qty:436.801},false,/초과/);await link({qty:436.8},true);await link({qty:0.001});
 console.log('PASS authorization, permission grants, first assignment, retries, stale stock/rows, duplicate LOT, exact free, overflow');
 await fixture(0);await link({qty:480});await fixture(-3);await link({});await fixture(480);
 for(const bad of [{id:bag},{id:id(444)},{qty:0},{qty:-1},{qty:0.0001},{qty:null},{qty:'NaN'},{qty:'Infinity'},{worker:' '},{lot:'   '},{lot:'A·B'},{lot:'<script>'},{lot:'__proto__'},{key:'x'},{rows:{}}])await link(bad);
 await db.query('UPDATE public.momos_materials SET active=false WHERE id=$1',[roll]);await link({});
 await db.query('UPDATE public.momos_materials SET active=true,merged_into=$2 WHERE id=$1',[roll,bag]);await link({});
 console.log('PASS zero/negative, input validation, non-roll, inactive and merged');
 const bins=[{lot:'A',qty:100,hold:true},{lot:'B',qty:20}];
 for(const status of ['생산중','대기','폐기']){
   await fixture(150,bins,status,108);
   await link({qty:30.001},false,/초과/);await link({qty:30},true);
 }
 for(const status of ['생산완료','검수완료','출고완료','생산중']){
   await fixture(150,bins,status,108,status==='생산중');
   await link({qty:73.201},false,/초과/);await link({qty:73.2},true);
 }
 // Same LOT across two receipts, 43.2 m completed once. u0/m0 snapshots include prior usage.
 await fixture(150,[{lot:'A',qty:20},{lot:'A',qty:80},{lot:'B',qty:20}],'생산완료',108);
 await link({qty:73.201});await link({qty:73.2},true);
 await fixture(150,[{lot:'A',qty:100,u0:20,m0:10}],'생산완료',108);
 await link({qty:103.201});await link({qty:103.2},true);
 await fixture(100,[{lot:'A',qty:150}]);await link({qty:0.001});
 console.log('PASS held, reserved, withdrawn, completed/logged, split receipts, usage snapshots, consumed stock');
 await fixture(480);const prior=await snap(),bins0=await lotRows(),audit0=await auditCount();
 await db.exec("SET qa.fail_audit='yes'");
 await assert.rejects(link({},true),/QA audit unavailable/);
 assert.deepEqual(await snap(),prior);assert.deepEqual(await lotRows(),bins0);assert.equal(await auditCount(),audit0);
 await db.exec("SET qa.fail_audit='no'");await link({qty:480},true);await link({});
 console.log('PASS audit rollback + retry. '+calls+' calls, no inventory/receipt/order changes.');
})().catch(e=>{console.error(e.message,e.detail,e.where,e.stack?.slice(0,420));process.exitCode=1}).finally(()=>db.close());

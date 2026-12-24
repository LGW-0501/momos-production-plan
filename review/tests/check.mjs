// Run with the local PGlite bundle. A separate in-memory database is created and discarded every time.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
const files = ['fixture.sql', '../carry_undo.sql', 'cases.sql'];
const program = files.map(file => [file, readFileSync(new URL(file,import.meta.url),'utf8')]);
const db = new PGlite();
try {
  for(const [file,sql] of program){
    console.log(file,createHash('sha256').update(sql).digest('hex'));
    await db.exec(sql);
  }
  const rows = (await db.query('select test, passed, detail from qa_lab.results order by test')).rows;
  const left = (await db.query('select stock_kg::text as kg from public.momos_mms order by id')).rows;
  const counts = (await db.query('select (select count(*) from public.momos_adjust) as adjustments, (select count(*) from public.momos_stock_moves) as movements,(select count(*) from qa_lab.audit_log) as audits')).rows[0];
  const restored = left.length===2 && +left[0].kg===0 && +left[1].kg===20.5 && +counts.adjustments===2 && +counts.movements===2 && +counts.audits===0;
  const failed = rows.filter(row=>!row.passed);
  console.log('In-memory PGlite',rows.length-failed.length,'/',rows.length,'fixture restored',restored);
  if(failed.length || !rows.length || !restored) {
    console.log('Failures',failed);
    process.exitCode=1;
  } else {
    await db.exec("set qa_lab.uid='a0000000-0000-4000-8000-000000000001'; set role authenticated;");
    const retry=async()=> (await db.query("select public.admin_undo_carry('20000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','시험용 분리 확인',8.125,12.375,true) as value")).rows[0].value;
    const replies=await Promise.all(Array.from({length:10},retry));
    if(replies.filter(r=>r.ok===true&&r.replay===false).length!==1||replies.filter(r=>r.ok===true&&r.replay===true).length!==9)throw Error('unexpected repeat count');
    await db.exec('reset role');
    const ledger=(await db.query('select count(*) as moves,sum(qty) as delta from public.momos_stock_moves where reverses is not null')).rows[0];
    if(+ledger.moves!==2||+ledger.delta!==0)throw Error('ledger changed after replay');
    console.log('PASS one local session, one reversal and nine replay responses');
  }
} catch (err) {
  console.error(err.code,err.message,err.where,err.position);
  process.exitCode=1;
} finally {
  await db.close();
}

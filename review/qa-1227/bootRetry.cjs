// Test only the real table-fetch queue with an isolated in-memory fake client.
'use strict';
const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const src=fs.readFileSync(process.argv[2]||'index.html','utf8');
const part=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)+a.length));
const code=new vm.Script(part('async function loadTables(onProgress)', 'async function loadKeep('));
const wait=()=>new Promise(done=>setImmediate(done));
async function run(problem){
 const calls=[],all=Array.from({length:41},(_,i)=>i===0?problem:'T'+i);
 let failed=false;
 const load=async(t,whole=false)=>{
   calls.push([t,whole]);
   if(!failed&&t===problem){failed=true;throw Error('synthetic network error');}
   await wait();return [{id:t}];
 };
 const ctx={performance,TABLES:all,LOAD_SKIP:[],addDaysStr:()=>'',today:()=>'',LOAD_DAYS:90,AUDIT_DAYS:7,WIN_COL:{},WIN_TS:{},
   console:{info(){},warn(){}},isLoadNetErr:e=>/network/.test(e.message),netWait:wait,loadAllWanted:()=>false,
   fetchQ:t=>load(t),fetchTable:t=>load(t,true),loadKeep:async()=>{}};
 code.runInNewContext(ctx);
 const result=await ctx.loadTables();for(let k=0;k<10;k++)await wait();
 assert.equal(Object.keys(result).length,41);
 const fallback=calls.filter(([t,full])=>t==='audit'&&full).length;
 console.log({problem,calls:calls.length,fallback});return calls.length<=49 && !fallback;
}
(async()=>{
 const cases=await Promise.all(['T0','audit'].map(run));
 assert.ok(cases.every(Boolean),'failed workers continued issuing queries or fetched unrestricted audit history');
})().catch(e=>{console.error(e.message);process.exitCode=1;});

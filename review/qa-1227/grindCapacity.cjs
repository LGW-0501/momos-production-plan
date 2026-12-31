'use strict';
// Actual MES engine only. Synthetic capacities and orders.
const fs=require('node:fs'),vm=require('node:vm'),a=require('node:assert/strict');
const s=fs.readFileSync(process.argv[2]||'index.html','utf8');
const api=vm.runInNewContext(s.slice(s.indexOf('const AP_DEFAULTS = Object.freeze({'),s.indexOf('if (typeof module !== "undefined") module.exports = { AP, AP_DEFAULTS };'))+'\nAP',{},{timeout:2000,contextCodeGeneration:{strings:false,wasm:false}});
function run(p={},machines=null,grind,qty=60,target=0){
  const dT='2026-12-28',dN='2026-12-29';
  const product={id:'P',name:'가상',bean:'에스쇼콜라',spec_g:200,line:'블렌드',channel:'일반',grind:'홀빈',...p};
  const I={dT,dN,products:[product],closed:{[dT]:true,[dN]:true},
    tallies:[dT,dN].map(date=>({date,product_id:'P',qty,channel:'일반'})),
    machines:machines||[{id:'I',kind:'이카',name:'ICA',hours:8},{id:'R',kind:'리팩',name:'리팩',hours:8},{id:'M',kind:'수동',name:'수동',start:'06:00',end:'22:00',speed:{100:10,200:10,500:8}},{id:'T',name:'로터리',kind:'로터리',hours:8}],
    grind,lots:[{id:'B',bean:product.bean,roast_date:dT,useUntil:dN,kg:1000}],materials:[{id:'bag',name:'재료',stock:5000}],bom:[{product_id:'P',material_id:'bag',qty:1}],
    overrides:{[dT]:{P:target},[dN]:{P:0}}};
  const R=api.plan(I,{});return {job:R.days[0].jobs[0],today:R.days[0].lines[0],next:R.days[1].lines[0],R};
}
for(const [spec_g,spd] of [[1000,6],[500,8],[200,10]]){
  const {job}=run({spec_g});a.equal(job.segs[0].spd,spd);a.equal(job.segs[0].m,'R');
}
for(const [spec_g,spd] of [[1000,35],[250,40]]){
  const {job}=run({spec_g,biz_only:true,ica:true});a.equal(job.segs[0].spd,spd);a.equal(job.segs[0].m,'I');
}
for(const [spec_g,spd] of [[1000,10],[250,15]]){
  const {job}=run({bean:'가상',mach_kind:'로터리',spec_g});a.equal(job.segs[0].spd,spd);a.equal(job.segs[0].m,'T');
}
for(const b of ['에스쇼콜라','므쵸베리','부산','프루티봉봉']){
  for(const qty of [49,50,51]){
    const {job}=run({bean:b},null,null,qty);a.equal(job.segs[0].m,'R');a.equal(!!job.rule.ask,qty<=50);
  }
}
a.equal(run({bean:'하바나'}).job.segs[0].m,'M');
a.equal(run({spec_g:100,biz_only:true,ica:true}).job.segs[0].m,'M');
a.equal(run({spec_g:1000,biz_only:false,ica:true}).job.segs.length,0);
a.equal(run({bean:'가상',spec_g:1000,biz_only:true,ica:true}).job.segs.length,0);
a.equal(run({},[{id:'R',name:'리팩',cur_spec:500,hours:8}]).job.segs[0].chg,30);
const grind={stations:[{id:'G',name:'분쇄',rate:{200:60},start:'06:00',end:'22:00'}]};
const ground=run({grind:'분쇄'},null,grind);
a.ok(ground.job.segs[0].from>=540);a.ok(ground.job.segs[0].to<=1080);
console.log('PASS equipment rules, small blend exception, grinds, 30min setup and rates');
let tested=0, failed=0;
for(const minutes of [0,1,10,19,20,30,59])for(const machines of [
    [],[{id:'X',name:'리팩',hours:10}],[{id:'M',name:'수동',hours:10,active:false,speed:{200:10}}],
    [{id:'M',name:'수동',hours:10,speed:{200:10},can_grind:false}]]){
  const {job,today,next,R}=run({grind:'분쇄'},machines,
    {stations:[{id:'G',name:'분쇄',rate:{200:60},start:'09:00',end:'09:'+String(minutes).padStart(2,'0')}]},60,20);
  try{
    a.deepEqual([job.ea,job.un,job.segs.length,today.carryOut,next.pack,R.days[0].grind[0].runs.length],[80,80,0,0,60,0]);
    tested++;
  }catch(e){failed++;if(failed===1)console.error(e.message);}
}
const active=[{id:'M',name:'수동',start:'09:00',end:'18:00',speed:{200:10}}];
for(const rate of [1,5,7,8,10,300]){
  const {job,today,next}=run({grind:'분쇄'},active,{stations:[{id:'G',name:'분쇄',rate:{200:rate}}]},60,20);
  const total=job.segs.reduce((s,x)=>s+x.ea,0);
  a.equal(total+job.un,80);
  a.equal(today.carryOut,Math.max(0,total-60));a.equal(next.pack,60-today.carryOut);tested++;
}
console.log('ground-capacity cases',tested,'passed',failed,'failed');if(failed)process.exitCode=1;

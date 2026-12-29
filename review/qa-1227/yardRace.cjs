'use strict';
// Only two simulated, independently delayed pairs of reads, never connected.
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const s=fs.readFileSync(process.argv[2]||"index.html","utf8");
const cut=(a,b)=>s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a)));
const code=new vm.Script(cut("async function loadYard()", "const yardInQty ="));
async function race(olderFails,newerFails,oldFirst){
 const reads=[];
 const c={YARD_LOTS:[],YARD_OUTS:[],YARD_OK:null,tb:x=>x,ymdLocal:()=>"2026-12-28",sb:{from(t){return {select(){return this;},or(){return this;},gte(){return this;},order(){return this;},range(){return new Promise(r=>reads.push(r));}};}}};
 code.runInNewContext(c);
 let early=false;
 const older=c.loadYard().then(()=>{early=true;}), newer=c.loadYard();
 const reply=(i,fail)=>{reads[i](fail?{error:'failed'}:{data:[{id:"A",product_id:"P",left_qty:i===0?20:12}]});reads[i+1]({data:i===0?[]:[{id:"B",out_date:"2026-12-29",kind:"dispatch",product_id:"P",qty:8}]});};
 if(oldFirst){reply(0,olderFails);await new Promise(r=>setImmediate(r));assert.equal(early,false,"Earlier caller returned before the latest read");assert.equal(c.YARD_OK,null,"Earlier response overwrote state");reply(2,newerFails);}
 else {reply(2,newerFails);await newer;reply(0,olderFails);}
 await Promise.all([older,newer]);
 const current=vm.runInNewContext('[YARD_OK,yardQty("P"),yardOutQty("P","2026-12-29")]',c);
 console.log({olderFails,newerFails,oldFirst},[...current]);
 if(newerFails)assert.equal(current[0],"missing");else assert.deepEqual([...current],[true,12,8]);
}
(async()=>{let errors=0;for(const f of [false,true])for(const g of [false,true])for(const h of [false,true])try{await race(f,g,h)}catch(e){console.error(e.message);errors++}console.log({errors});if(errors)process.exitCode=1;})();

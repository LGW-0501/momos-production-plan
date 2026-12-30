'use strict';
// node ship16.cjs index.html — parse every generated input again after each real dialog redraw.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b){const i=src.indexOf(a),j=src.indexOf(b,i+1);assert(i>=0&&j>i);return src.slice(i,j);}
const code=new vm.Script(part('const numOf =','\n')+'\n'+part('const YARD_KIND =','async function yardLotAct('));
const day='2026-12-28',clone=x=>JSON.parse(JSON.stringify(x)),noop=()=>{};
async function fixture(phone,remote,mode='success'){
 const rows=['A','B'].map((id,i)=>({id,product_id:'P',serial:id,qty:i?11:20,left_qty:i?11:20,mfg_date:day,in_date:day}));
 const calls=[],notes=[],messages=[],outs=[];
 let el;
 const ov={style:{},remove:noop,querySelector:q=>q.startsWith('.ylQ')?el['.ylQ'].find(x=>x.dataset.id===q.split('"')[1]):{value:''},querySelectorAll:q=>el[q]||[],
   set innerHTML(s){
     el={'.ylQ':[],'.ylShip':[],'.ylUse':[]};
     for(const [,label,id,value] of s.matchAll(/class="[^"]*\b(ylQ|ylShip|ylUse)" data-id="([^"]+)"([^>]*)>/g))
       el['.'+label].push({dataset:{id},value:value.match(/value="([^"]*)"/)?.[1]});
   }};
 const c={window:{innerWidth:phone?360:1200},document:{getElementById:()=>null,createElement:()=>ov,body:{appendChild:noop}},
  YARD_OK:true,YARD_LOTS:clone(rows),YARD_OUTS:[],prodById:id=>({id,name:'QA'}),CURRENT_USER:'QA',sb:remote?{}:null,
  yardLotsOf:id=>c.YARD_LOTS.filter(l=>l.product_id===id&&l.left_qty>0),today:()=>day,nowISO:()=>day,uid:()=>String(calls.length),
  xh:String,fmt:String,yardShelfTag:()=>'',yardMadeDay:l=>l.in_date,dtFull:String,logAudit:noop,
  requireUser:async()=>true,toast:s=>notes.push(s),ask:async s=>{messages.push(s);return true;},renderYard:noop,renderCount:noop,errQuiet:noop,
  loadYard:async()=>{if(remote){c.YARD_LOTS=clone(rows);c.YARD_OUTS=clone(outs);}},
  rpc:async(name,p,local)=>{
    calls.push([p.p_lot_id,p.p_kind,p.p_qty]);
    if(!remote)return local();
    const l=rows.find(x=>x.id===p.p_lot_id);
    if(mode==='stale')l.left_qty-=2;
    if(l.left_qty!==p.p_expected_left)return {ok:false,code:'stale_lot'};
    if(mode==='reject')return {ok:false,message:'처리 불가'};
    l.left_qty-=p.p_qty;
    outs.push({id:calls.length,batch_id:'batch'+calls.length,out_date:day,product_id:'P',qty:p.p_qty,lot_id:l.id,kind:p.p_kind});
    if(mode==='lost')throw Error('network');
    return {ok:true,qty:p.p_qty,batch_id:'batch'+calls.length,left:l.left_qty};
  }};
 code.runInNewContext(c);
 await c.yardProdDlg('P');
 const field=id=>el['.ylQ'].find(x=>x.dataset.id===id);
 const set=(id,q)=>{const x=field(id);x.value=String(q);x.oninput();};
 const act=(kind,id)=>el[kind==='dispatch'?'.ylShip':'.ylUse'].find(b=>!id||b.dataset.id===id).onclick();
 return {c,notes,messages,calls,field,set,act,left:()=>c.YARD_LOTS.map(l=>l.left_qty)};
}
let pass=0,fail=0;
async function test(tag,f){try{await f();pass++;}catch(e){if(fail<4)console.log(tag,e.message.slice(0,130));fail++;}}
async function run(){
 for(const phone of [false,true])for(const remote of [false,true])for(const kind of ['dispatch','use']){
  const tag=[phone,remote,kind].join('/');
  for(const next of ['dispatch','use'])for(const q of [4,20])await test(tag+'/'+next+'/'+q,async()=>{
    const a=await fixture(phone,remote);assert.equal(a.field('A').value,'20');a.set('A',q);await a.act(kind);
    await a.act(next);assert.equal(a.calls.length,1,'unexpected movements '+JSON.stringify(a.calls));
    assert.deepEqual(a.left(),[20-q,11]);assert.equal(a.c.YARD_OUTS.length,1);
    const id=q===20?'B':'A';assert.equal(a.field(id).value,'');a.set(id,2);await a.act(next,id);
    assert.equal(a.calls.length,2);assert.deepEqual(a.left(),q===20?[0,9]:[14,11]);
  });
  await test(tag+'/concurrent',async()=>{
    const a=await fixture(phone,remote);a.set('A',4);await Promise.all([a.act(kind),a.act(kind)]);assert.equal(a.calls.length,1);assert.deepEqual(a.left(),[16,11]);
  });
  await test(tag+'/unrelated typed',async()=>{
    const a=await fixture(phone,remote);a.set('A',4);a.set('B',3);await a.act(kind);assert.equal(a.field('B').value,'3');await a.act(kind,'B');assert.deepEqual(a.left(),[16,8]);
  });
  for(const which of ['account','client','day','quantity','serial','mfg'])await test(tag+'/changed '+which,async()=>{
    const a=await fixture(phone,remote);a.set('A',4);
    a.c.requireUser=async()=>{
      if(which==='account')a.c.LOGIN_USER={id:'other'};
      if(which==='client')a.c.sb={};
      if(which==='day')a.c.today=()=>'2026-12-29';
      if(which==='quantity')a.set('A',3);
      if(which==='serial')a.c.YARD_LOTS[0].serial='NEW';
      if(which==='mfg')a.c.YARD_LOTS[0].mfg_date='2026-12-27';
      return true;
    };
    await a.act(kind);
    assert.equal(a.calls.length,0);assert.deepEqual(a.left(),[20,11]);assert.equal(a.c.YARD_OUTS.length,0);
  });
  if(remote)for(const mode of ['stale','lost','reject'])await test(tag+'/'+mode,async()=>{
    const a=await fixture(phone,remote,mode);a.set('A',4);await a.act(kind);await a.act(kind);assert.equal(a.calls.length,1);assert.deepEqual(a.left(),[mode==='stale'?18:mode==='lost'?16:20,11]);assert.equal(a.messages.length,1);
  });
 }
 console.log('ship16',{pass,fail});if(fail)process.exitCode=1;
}
run().catch(e=>{console.error(e);process.exitCode=1});

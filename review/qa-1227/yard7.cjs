'use strict';
// Exercise the real lot dialog, with virtual buttons and synthetic inventory only.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b){const i=src.indexOf(a),j=src.indexOf(b,i+1);assert(i>=0&&j>i);return src.slice(i,j)}
const code=new vm.Script(part('const YARD_KIND =','async function yardLotAct('));
async function dialog({phone=false,remote=false,qty=4,left=20,kind='dispatch'}={}){
 const lot={id:'L',product_id:'P',serial:'S',left_qty:left,qty:left,mfg_date:'2026-12-26',in_date:'2026-12-27'};
 const notes=[],calls=[],audits=[],messages=[],noop=()=>{},input={value:String(qty),dataset:{id:'L'}};
 function btn(){return{dataset:{id:'L',b:'BB'}}}
 const btns={'.ylShip':btn(),'.ylUse':btn(),'.ylQ':input,'.ylUndo':btn()};
 const ov={style:{},remove:noop,querySelector:q=>q.startsWith('.ylQ')?input:{value:''},querySelectorAll:q=>[btns[q]]};
 const c={window:{innerWidth:phone?380:900},document:{getElementById:()=>null,body:{appendChild:noop},createElement:()=>ov},
   YARD_OK:true,YARD_LOTS:[lot],YARD_OUTS:[],prodById:id=>({id,name:id==='P'?'품목A':'품목B'}),
   yardLotsOf:pid=>c.YARD_LOTS.filter(l=>l.product_id===pid&&l.left_qty>0),CURRENT_USER:'QA',
   requireUser:async()=>true,xh:String,fmt:String,numOf:Number,uid:()=>String(calls.length),nowISO:()=>'2026-12-28T01:00:00Z',today:()=>'2026-12-28',
   errQuiet:noop,renderYard:noop,renderCount:noop,yardShelfTag:()=>'',yardMadeDay:x=>x.in_date,dtFull:String,
   toast:s=>notes.push(s),logAudit:(...args)=>audits.push(args.join(' ')),ask:async(msg,opt)=>{messages.push([msg,opt]);return !c.decline},
   loadYard:async()=>{c.reloads++;if(c.failRefresh)c.YARD_OK='missing';else if(remote)c.YARD_LOTS=[{...c.actual}]},
   reloads:0,sb:null,tb:t=>t,actual:{...lot},rpc:async(name,p,fn,opts)=>{
     calls.push({name,p,quiet:opts?.quiet});if(c.throw)throw Error('interrupted');
     if(c.reply)return c.reply(name,p);
     if(!remote)return fn();
     if(name==='cfe_lot_out_reviewed'&&p.p_expected_left!==c.actual.left_qty)
       return {ok:false,code:'stale_lot',message:'묶음 잔량이 바뀌었습니다.'};
     const n=Math.min(c.actual.left_qty,p.p_qty);
     c.actual.left_qty-=n;
     return {ok:true,qty:n,batch_id:'BB',left:c.actual.left_qty};
   }
 };
 if(remote)c.sb={from:()=>({select:()=>({eq:async()=>c.failRead?{error:true}:{data:[{...c.actual}]}})})};
 code.runInNewContext(c);
 const open=()=>c.yardProdDlg('P');await open();
 const run=(k=kind)=>btns[k==='dispatch'?'.ylShip':k==='use'?'.ylUse':'.ylUndo'].onclick();
 return {c,open,run,lot,input,notes,calls,audits,messages};
}
let n=0,bad=0;
async function check(name,opt,f){
 try{const a=await dialog(opt);await f(a);n++;}catch(e){console.error('FAIL',name,e.message.slice(0,100));bad++}
}
(async()=>{
 for(const kind of ['dispatch','use'])for(const phone of [false,true]){
   const opt={kind,phone},tag=kind+' '+(phone?'phone':'pc');
   await check(tag+' local',opt,async a=>{await a.run();assert.equal(a.calls.length,1);assert.equal(a.lot.left_qty,16);assert.equal(a.c.YARD_OUTS[0].kind,kind);assert.equal(a.audits.length,1);});
   await check(tag+' duplicate',opt,async a=>{await Promise.all([a.run(),a.run()]);assert.equal(a.lot.left_qty,16);assert.equal(a.calls.length,1);});
   await check(tag+' mixed',opt,async a=>{await Promise.all([a.run(),a.run(kind==='use'?'dispatch':'use')]);assert.equal(a.calls.length,1);assert.equal(a.lot.left_qty,16);});
   await check(tag+' fresh confirmation',opt,async a=>{await a.run();await a.run();assert.equal(a.calls.length,2);assert.equal(a.lot.left_qty,12);});
   await check(tag+' double tap server',{...opt,remote:true},async a=>{await Promise.all([a.run(),a.run()]);assert.equal(a.c.actual.left_qty,16);assert.equal(a.calls.length,1);});
   await check(tag+' lost',{...opt,remote:true},async a=>{a.c.reply=()=>({ok:false,code:'network',message:'network'});await a.run();assert.equal(a.c.reloads,1);assert.match(a.messages[0][0],/확인/);assert.equal(a.audits.length,0);});
   await check(tag+' stale input',opt,async a=>{a.lot.left_qty=2;await a.run();assert.equal(a.calls.length,0);});
   await check(tag+' quantity changed by server',{...opt,remote:true},async a=>{a.c.reply=()=>({ok:true,qty:2,batch_id:'BB'});await a.run();assert(!a.audits.join(' ').includes('4개'));assert(!a.notes.join(' ').includes('4개'));assert.match(a.messages[0][0],/2개/);});
 }
 for(const kind of ['dispatch','use']){
   await check('server parameters '+kind,{kind,remote:true},async a=>{
     await a.run();assert.equal(a.calls.length,1);
     const x=a.calls[0];assert.equal(x.name,'cfe_lot_out_reviewed');assert.equal(x.p.p_expected_left,20);
     assert.equal(x.quiet,true);assert.equal(x.p.p_is_buf,false);assert.equal(x.p.p_shipment_id,null);
     assert.equal(x.p.p_lot_id,'L');assert.equal(x.p.p_qty,4);assert.equal(x.p.p_kind,kind);
     assert.equal(a.audits.length,0,'Server already audits the movement');
     await a.run();assert.equal(a.calls[1].p.p_expected_left,16);
   });
   for(const actual of [2,16,24])await check('server changed '+kind+actual,{kind,remote:true},async a=>{
     a.c.actual.left_qty=actual;await a.run();assert.equal(a.calls.length,1);assert.equal(a.c.actual.left_qty,actual);
     assert.equal(a.c.reloads,1);assert.equal(a.notes.length,0);assert.match(a.messages[0][0],/잔량/);
   });
   for(const answer of [null,{}, {ok:true,qty:4,batch_id:'x'}, {ok:true,qty:4,left:16}, {ok:false,message:'PGRST202'}])await check('incomplete result '+kind,{kind,remote:true},async a=>{
     a.c.reply=()=>answer;await a.run();assert.equal(a.calls.length,1);assert.equal(a.calls[0].name,'cfe_lot_out_reviewed');
     assert.equal(a.c.reloads,1);assert.equal(a.notes.length,0);assert.equal(a.messages.length,1);
   });
 }
 for(const q of [0,-1,21,2.1,''])await check('reject invalid '+q,{qty:q},async a=>{await a.run();assert.equal(a.calls.length,0);});
 console.log('yard7',{passed:n,failed:bad});if(bad)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});

// Isolated receipt / lot concurrency checks. No live connection or stock access.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b){
  const i=src.indexOf(a),j=src.indexOf(b,i);
  assert(i>=0 && j>i,a); return src.slice(i,j);
}
const code=new vm.Script(part("const MI_NEW =", "function renderMatIn(")+"\nthis.state=MI_NEW;");
function setup(opts={}){
  const day='2026-12-30',M={id:'m',name:'sample',kind:'봉투',stock:100,unit:'장'};
  const lots={m:Array.from({length:61},(_,i)=>({lot:'L'+(i+1),qty:1})),other:[{lot:'other',qty:20}]};
  const original=JSON.stringify(lots),moves=[],writes=[],messages=[],audits=[],errors=[];
  let server=M.stock,id=0;
  const c={
    matById:id=>id===M.id?M:null, canMatIn:()=>true, today:()=>day, nowISO:()=>day, CURRENT_USER:'QA',
    stockTitle:m=>m.name, stockUnit:m=>m.unit, stockPackSize:()=>1, matHasLot:()=>true, miIsMeter:()=>false,
    miFmt:(m,n)=>String(n), miReadQty:(m,val)=>Number(val), stockQty:(b,n,p)=>Number(n),fmt:String, xh:String,
    uid:()=>String(++id), $:()=>null, sb:null,settingSig:JSON.stringify, MAT_LOT_KEY:'mat_lots', matLots:()=>lots,
    lotLedger:()=>lots.m.map((r,i)=>({...r,i,used:0,mine:0,left:r.qty,st:'대기'})),
    requireUser:async()=>true,ask:async t=>{messages.push(t);return true},askText:async()=>'검사 중',
    mesRowsDialog:async opt=>{
      const rows=[['1','오염']];
      assert.equal(opt.maxRows,1);assert.equal(opt.columns.length,2);
      assert(!opt.validate(rows));assert(opt.validate([['2','']]));assert(opt.validate([['0.5','']]));
      return rows;
    },
    renderMatIn:()=>{},renderWork:()=>{}, renderLots:()=>{},logAudit:(...x)=>audits.push(x),
    toast:t=>messages.push(t),errQuiet:e=>errors.push(e),
    mesMoveMaterial:async a=>{
      moves.push(a);
      if(opts.stockConflict)server++;
      const before=server;
      server+=a.qty;M.stock=server;
      return {ok:true,before,after:server};
    },
    saveSetting:async (k,v,o)=>{
      writes.push({k,v,o});
      assert.equal(k,'mat_lots'); assert.equal(o.confirmFirst,true);
      assert.equal(o.lotCheck.mid,'m');assert.equal(o.lotCheck.stock,server);
      assert.equal(JSON.stringify(o.lotCheck.expected),JSON.stringify(lots.m));
      if(opts.fail)return {ok:false};lots.m=v.m;return {ok:true};
    }
  };
  code.runInNewContext(c);
  c.state.mid='m';
  c.state.rows=['N1','','N2'].map(lot=>({date:day,lot,qty:lot?'2':'',bund:''}));
  return {c,M,lots,original,moves,writes,messages,audits,errors};
}
(async()=>{
  assert.doesNotMatch(part('async function miNewSave(', 'function renderMatIn('), /slice\(-60\)|SETTINGS\[MAT_LOT_KEY\]\s*=/);
  assert.doesNotMatch(part('async function inLabel(', 'const MAT_LOT_KEY ='), /slice\(-60\)|SETTINGS\[MAT_LOT_KEY\]\s*=/);
  assert(src.includes("await miWriteLotRows(m.id,[],[first],mv.after)"));
  {
    const {c,lots,original,moves,writes,audits,errors}=setup();
    await Promise.all([c.miNewSave(),c.miNewSave()]);
    assert.deepEqual(errors,[]);assert.equal(moves.length,2);assert.equal(writes.length,2);assert.equal(audits.length,2);
    assert.equal(lots.m.length,63);assert.equal(lots.m[62].lot,'N2');
    assert.equal(JSON.stringify({m:lots.m.slice(0,61),other:lots.other}),original);
    assert.equal(await c.miWriteLotRows('m',[],[],104),false);assert.equal(writes.length,2);
  }
  for(const opts of [{fail:true},{stockConflict:true}]) {
    const {c,lots,original,moves,writes,audits,messages,errors}=setup(opts);
    await c.miNewSave();
    assert.deepEqual(errors,[]);assert.equal(moves.length,1);assert.equal(writes.length,opts.fail?1:0);
    assert.equal(JSON.stringify(lots),original);assert.equal(audits.length,0);assert(messages.at(-1).includes('중복 입고'));
    assert.equal(c.state.rows.length,1);assert.equal(c.state.rows[0].lot,'N2');assert(!c.state.busy);
  }
  for(const change of [x=>x.M.stock++,x=>x.lots.m[0].qty++,x=>x.c.CURRENT_USER='QA2',x=>x.c.state.rows[0].qty='3']){
    const x=setup();
    x.c.ask=async()=>{change(x);return true};await x.c.miNewSave();
    assert.equal(x.moves.length,0);assert.equal(x.writes.length,0);
  }
  {
    const {c,lots,moves,writes,audits,errors}=setup();
    await Promise.all([c.miLotAct('m',0,"hold"),c.miLotAct('m',0,"hold")]);
    assert.deepEqual(errors,[]);assert.equal(moves.length,0);assert.equal(writes.length,1);assert.equal(audits.length,1);
    assert.equal(lots.m[0].hold_why,'검사 중');assert.equal(lots.m.length,61);
    await c.miLotAct('m',0,'unhold');assert(!lots.m[0].hold);
    await c.miLotAct('m',0,'cur');assert(lots.m[0].cur);
    await c.miLotAct('m',0,'done');assert.equal(lots.m[0].u0,1);assert.equal(moves.length,0);
  }
  {
    const {c,lots,writes}=setup();
    c.askText=async()=>{lots.m[1].qty=4;return "why"};
    await c.miLotAct('m',0,"hold");assert.equal(writes.length,0);assert(!lots.m[0].hold);
    c.$=id=>id==='miLotDlg'?{miLotShown:"stale"}:null;
    await c.miLotAct('m',0,"cur");assert.equal(writes.length,0);
  }
  for(const fail of [true,false]){
    const {c,lots,original,moves,writes,messages,audits,errors}=setup({fail});
    await c.miLotAct('m',0,"loss");
    assert.deepEqual(errors,[]);assert.equal(moves.length,1);assert.equal(moves[0].qty,-1);
    assert(moves[0].note.includes('오염'));assert.equal(writes.length,1);assert.equal(writes[0].o.lotCheck.stock,99);
    if(fail){
      assert.equal(JSON.stringify(lots),original);assert.equal(audits.length,0);assert(messages.at(-1).includes('다시 차감'));
    }else{
      assert.equal(lots.m[0].loss,1);assert.equal(audits.length,1);
    }
  }
  console.log('PASS receipt guard · retained 61 LOTs, one submission, partial failures, checked holds and loss');
})().catch(e=>{console.error(e);process.exitCode=1;});

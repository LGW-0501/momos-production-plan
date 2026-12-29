'use strict';
// node review/qa-1227/materialDialog.cjs index.html
// Isolate only the dialog handlers. All objects, RPC results and movements are synthetic.
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const html = fs.readFileSync(process.argv[2] || 'index.html', 'utf8').replace(/\r\n/g, '\n');
function fn(name) {
  const i = html.search(new RegExp('^(?:async )?function '+name+'\\(', 'm'));
  assert(i >= 0, 'Missing function '+name);
  const e = html.indexOf('\n',i), one = html.slice(i,e).trimEnd();
  if (one.endsWith('}')) return one;
  const end = html.indexOf('\n}',e);
  assert(end > e, 'Missing end for '+name);
  return html.slice(i,end+2);
}
const script = new vm.Script([
  fn('ask'), 'const askText = (message,value,title) => ask(message,{prompt:true,value,title});',
  fn('stockMeterLedger'),fn('miReadQty'),fn('miQtyError'),fn('miFix'),fn('miLotDo'),fn('miLotView'),fn('fixLabel')
].join('\n'), {filename:'isolated-LOT-dialog.js'});

function fixture(mode='ok') {
  const M = {id:'m',kind:'풀패키지',active:true,code:'CFP0105',stock:480,unit:'m',name:'가상 자동롤'};
  const nodes = Object.create(null), keydown = new Set();
  const log = {views:0,lists:0,all:0,pulls:[],rpc:[],legacy:[],audits:[],notes:[],errors:[]};
  let server = M.stock, sequence=0;
  function element(id='') {
    const listeners = new Map(), children = new Map();
    return {id,style:{},dataset:{},value:'',parentElement:{querySelectorAll:()=>[]},
      addEventListener(k,f){ if(!listeners.has(k)) listeners.set(k,new Set()); listeners.get(k).add(f); },
      removeEventListener(k,f){ listeners.get(k)?.delete(f); },
      click(){const e={target:this}; this.onclick?.(e); for(const f of [...listeners.get('click')||[]]) f(e); },
      focus(){document.activeElement=this;},select(){},
      querySelector(sel){ if(!children.has(sel)) children.set(sel,element(sel.slice(1))); return children.get(sel); },
      remove(){if(nodes[this.id]===this) delete nodes[this.id];},
      get isConnected(){return nodes[this.id]===this;}
    };
  }
  const $ = id=>nodes[id] || null;
  for (const name of ['dlg','dlgInput','dlgArea','dlgTitle','dlgBody','dlgMsg','dlgYes','dlgNo','overlay']) nodes[name]=element(name);
  nodes.dlg.style.display=nodes.overlay.style.display='none';
  const document = {
    getElementById:$,createElement:()=>element(),activeElement:null,
    querySelector:s=>s==='.screen.on'?{id:'s-matin'}:s.startsWith('#')?$(s.slice(1)):null,
    body:{appendChild(el){nodes[el.id]=el;if(el.id==='miLotDlg')log.views++;}},
    addEventListener(k,f,opt){if(k==='keydown'){keydown.add(f);opt?.signal?.addEventListener('abort',()=>keydown.delete(f));}},
    removeEventListener(k,f){if(k==='keydown')keydown.delete(f);}
  };
  function escape(){
    const e={key:'Escape',target:document.activeElement,preventDefault(){this.defaultPrevented=true;},
      stopPropagation(){},stopImmediatePropagation(){this.done=true;}};
    for(const f of [...keydown]){if(keydown.has(f))f(e);if(e.done)break;}
  }
  const ctx = vm.createContext({
    $,document,AbortController,setTimeout:f=>{f();return 0;},clearTimeout:()=>{},
    numOf:v=>Number(String(v).replace(/,/g,'')),dbMode:'supabase',sb:{},sharedLoginReady:()=>true,sharedSettingsLoaded:true,
    LOGIN_USER:{id:'qa'},CURRENT_USER:'테스트',DB:{materials:[M],orders:[]},RT_PENDING:false,liveRender:()=>{log.live=(log.live||0)+1;},today:()=> '2026-12-29', uid:()=> 'fictional-key-'+(++sequence),
    canMatIn:()=>true,can:()=>true,requireUser:async()=>true,curScreen:()=> 'matin',
    matById:id=>id===M.id?M:null,stockTitle:m=>m.name,stockUnit:m=>m.unit,stockPackSize:()=>1,
    stockCodes:()=>M.code,stockName:m=>m.name,miFmt:(m,x)=>String(x),miIsMeter:m=>m.unit==='m',
    matHasLot:()=>true,stockPouch:()=>false,stockRoll:()=>true,stockVisible:()=>true,
    xh:String,floorSafe:String,MI_NEW:{},miInRows:()=>[],miNewRow:()=>({}),miNewDraw:()=>{},
    lotLedger:()=>[{i:0,lot:'SIM',left:M.stock,qty:480,used:480-M.stock,st:'사용 중'}],
    renderAll:()=>log.all++,renderMatIn:()=>log.lists++,logAudit:(...a)=>log.audits.push(a),
    toast:t=>log.notes.push(t),errQuiet:e=>log.errors.push(String(e)),
    mesMoveMaterial:async a=>{log.legacy.push(a);return {ok:false};},
    rpc:async (name,p)=>{
      log.rpc.push({name,p});
      if(mode==='bare') return null;
      if(mode==='reject') return {ok:false,code:'denied',message:'가상 거절'};
      if(mode==='stale') server=479.6;
      if(p.p_expected!==server) return {ok:false,code:'stale',message:'장부 변경'};
      const before=server;
      server=p.p_counted;
      return {ok:true,before,after:mode==='bad_reply'?479:server};
    },
    pullMatAfter:async id=>{log.pulls.push(id);if(mode==='bad_readback')return false;M.stock=server;return true;}
  });
  ctx.lotLedgerRows=ctx.lotLedger;
  script.runInContext(ctx,{timeout:1500});
  function open(){ctx.miLotView('m');assert($('miLotDlg'));return $('miLotDlg');}
  async function submit(value,change){
    const request=ctx.miLotDo('fix','m');
    await new Promise(setImmediate);
    assert.equal(nodes.dlg.style.display,'flex','inner count dialog was not shown: '+log.errors.join(','));
    assert.equal(nodes.dlgInput.value,'480');
    if(change){change(M);server=M.stock;}
    if(mode==='reenter'){
      await ctx.miLotDo('fix','m');
      assert.equal(keydown.size,2,'repeated entry must not open a second prompt');
    }
    if(value==='escape') escape();
    else if(value===null) nodes.dlgNo.click();
    else {nodes.dlgInput.value=value;nodes.dlgYes.click();}
    await request;
    assert.equal(nodes.dlg.style.display,'none');
    assert.deepEqual(log.errors,[]);
    assert.deepEqual(log.legacy,[],'must never submit an unguarded adjustment');
  }
  return {M,log,keydown,open,submit,escape,$,server:()=>server,ctx};
}
async function run() {
  const a=fixture(),initial=a.open();
  for(let i=0;i<100;i++)await a.submit(i%2===0?'480':null);
  for(const value of ['-2','480.0001','3장',''])await a.submit(value);
  assert.equal(a.log.lists,0,'no table redraw on cancel or same measurement');
  assert.equal(a.log.views,1,'LOT dialog must persist on no-op');
  assert.equal(a.log.all,0);
  assert.equal(a.log.rpc.length+a.log.pulls.length+a.log.audits.length,0);
  assert.equal(a.$('miLotDlg'),initial);
  await a.submit('escape');
  assert.equal(a.$('miLotDlg'),initial,'inner Escape must not close LOT dialog');
  a.escape();assert.equal(a.$('miLotDlg'),null,'outer Escape must close LOT dialog');
  for(let i=0;i<50;i++){
    a.open();const ov=a.open(); // Replace the window as a refresh would.
    assert(a.keydown.size<=1,'keyboard listeners leaked while replacing LOT dialog');
    if(i%2===0)ov.querySelector('#miLotX').click();else ov.click();
    assert.equal(a.$('miLotDlg'),null);
    assert.equal(a.keydown.size,0,'keyboard listeners leaked after closing');
  }
  a.open();a.ctx.RT_PENDING=true;a.open();
  assert.equal(a.log.live,undefined,'do not flush while replacing the LOT view');
  a.escape();assert.equal(a.log.live,1,'flush pending updates on close');
  assert.equal(a.server(),480);
  assert.equal(a.log.rpc.length+a.log.pulls.length+a.log.audits.length,0);
  console.log('PASS 100 no-op counts, 4 invalid inputs, nested Escape, 50 replacement and close cycles');
  for(const value of ['480','470.5']){
    const b=fixture();b.open();await b.submit(value,m=>{m.stock=479.6;});
    assert.equal(b.log.rpc.length+b.log.audits.length,0,'concurrent change must block submission');
    assert.equal(b.M.stock,479.6);
  }
  for(const kind of ['봉투','풀패키지','라벨']){
    for(const v of ['0','480','1,250','0.5','','-1','xyz']){
      const b=fixture();
      Object.assign(b.M,{kind,unit:'장',code:'MATERIAL'});
      b.ctx.stockRoll=()=>false;b.ctx.matHasLot=()=>kind!=='라벨';
      b.open();await b.submit(v);
      const posted=v==='0'||v==='1,250';
      assert.equal(b.log.rpc.length,posted?1:0);
      if(posted) assert.equal(b.log.rpc[0].name,'count_material_stock_checked');
      assert.equal(b.server(),posted?Number(v.replace(',','')):480);
      assert.equal(b.log.all,0);
    }
  }
  console.log('PASS 21 single-item packaging and label input tests');
  for(const mode of ['stale','reject','bare','bad_reply','bad_readback','reenter','ok']){
    const b=fixture(mode);b.open();await b.submit('470.125');
    assert.equal(b.log.rpc.length,1);
    const {name,p}=b.log.rpc[0];
    assert.equal(name,'count_ica_roll_m');
    assert.equal(p.p_material_id,'m');assert.equal(p.p_expected,480);assert.equal(p.p_counted,470.125);
    assert(p.p_idempotency);assert.equal(p.p_date,'2026-12-29');
    const success=['ok','reenter'].includes(mode),stored=success||mode.startsWith('bad_');
    assert.equal(b.server(),stored?470.125:mode==='stale'?479.6:480);
    assert.deepEqual(b.log.pulls,stored||mode==='stale'?['m']:[]);
    assert.equal(b.log.audits.length,success?1:0);
    assert.equal(b.log.lists,stored||mode==='stale'?1:0);
    assert.equal(b.M.stock,mode==='bad_readback'?480:b.server());
    assert.equal(b.ctx.miFix.busy,false);
    if(mode.startsWith('bad_'))assert.match(b.log.notes.at(-1),/확인.*수불/);
    assert.equal(b.log.all,0);
  }
  console.log('PASS concurrent changes, rejection/empty reply, failed readback, duplicate click, guarded single-item success');
}
const watchdog=setTimeout(()=>{console.error('FAIL unresolved dialog');process.exitCode=1;},4000);
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>clearTimeout(watchdog));

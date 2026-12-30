// Channel preview and replace, synthetic data only. No external calls.
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),a=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function take(start,stop){
  const i=html.indexOf(start),j=html.indexOf(stop,i);
  a.ok(i>=0 && j>i,start);return html.slice(i,j);
}
const code=[
  take('function parseTSV(text)','function lines()'),
  take('function mesTSV(', 'function mesImportOpt('),
  take('function mesChFields(', '\n}').concat('\n}'),
  take('const TALLY_ROUNDS =','let tallyDate ='),
  take('let CHIN = null;', 'async function delTally(')
].join('\n');
const clone=x=>JSON.parse(JSON.stringify(x));
const day='2026-12-30', ship='2026-12-31', note='컬리 발주 · 출고 12/31';
const DB={
  products:[{id:'a',code:'CFE001',name:'테스트'}, {id:'mk',channel:'컬리',code:'CFE001MK',name:'테스트 컬리'}, {id:'nv',channel:'네이버',code:'CFE001NV',name:'테스트 네이버'},{id:'off',off:true,name:'중지품목',code:'CFE999'}],
  tallies:[],materials:[{stock:480,lot:'TEST'}],mms:[{stock_kg:30}]
};
const inv=()=>JSON.stringify([DB.materials,DB.mms,DB.products]),before=inv();
let els={},btns={},paste,grid,drawn,selected,allow=true,fail=false,server=[],writes=0,seq=0;
const notices=[],questions=[];
const c={
  DB, document:{
    createElement:()=>({style:{},isConnected:true,remove(){this.isConnected=false;}, querySelector:s=>els[s.slice(1)]}),
    body:{appendChild(el){
      els={chInDlg:el,chInFields:{querySelector:()=>null},chInText:{},chReview:{},chInX:{},chInOk:{}};
      drawn=el.innerHTML;btns={};selected=null;
    }}
  }, $:k=>els[k],
  mesBtn:(_,label,fn)=>{btns[label]=fn;return {classList:{add(){}}};},
  mesPasteBar:(_,scope,fn)=>{paste=fn;return {};},
  mesImportOpt:()=>({heads:['품목코드','품목명','총 수량'],check:()=>''}),
  mesFieldGrid:(_,opts)=>{grid=opts;selected=opts.rows;return {filled:()=>selected,valid:()=>true};},
  setTimeout:()=>{}, today:()=>day, tallyDay:()=>day,tallyRound:'12차',addDaysStr:()=>day,
  productByCode:code=>DB.products.find(p=>p.code===code),prodById:pid=>DB.products.find(p=>p.id===pid), PRODS:()=>DB.products,
  xh:String,fmt:String,tallyChOf:r=>r.channel,can:()=>true,requireUser:async()=>true,
  roastDateValid:s=>/^\d{4}-\d\d-\d\d$/.test(s),errQuiet:e=>{throw e;},ask:async(text,opt)=>{questions.push([text,opt]);return allow;},prodChan:p=>p?.channel||'일반',
  logAudit:()=>{},renderAll:()=>{},planEA:{},toast:t=>notices.push(t),uid:()=>String(++seq),CURRENT_USER:'QA',LOGIN_USER:{name:'QA'},
  nowISO:()=>day+'T00:00:00Z',pSnap:p=>({product_name:p.name,product_code:p.code}),
  tb:k=>k,sb:{from(k){a.equal(k,'tallies');return {
    select(){return {eq(){return {eq:async()=>({data:clone(server)})};}};},
    upsert(rows){
      writes++;const data=clone(rows);
      return {select:async()=>{
        if(fail)return {error:{message:'QA'}};
        server=server.filter(t=>!data.some(r=>r.id===t.id)).concat(data);return {data};
      }};
    }
  };}}
};
vm.runInNewContext(code+'\nthis.read=()=>CHIN;',c);
const sheet='출고일자\t'+ship+'\n품목코드\t품목명\t대전\t총 수량\nCFE001\t"테스트\n원두"\t99\t8\nCFE001\t테스트\t65\t\n';
const make=(id,pid,qty,n=note)=>({id,date:day,round:'12차',channel:'컬리',product_id:pid,note:n,qty,at:c.nowISO()});
(async()=>{
  c.chInOpen();paste(sheet);
  a.equal(els.chInText.value,sheet);a.equal(c.read().skip,1);a.equal(c.read().rows.length,1);
  a.equal(c.read().rows[0].pid,'mk');a.equal(c.read().ship,ship);a.match(drawn,/selected[^>]*>12차/);
  c.chInQty(0,'6');c.chInQty(0,'3.6');a.equal(c.read().rows[0].qty,6);
  c.chInSet({ch:'네이버'});a.equal(c.read().rows[0].pid,'nv');
  c.chInPick(0,'a');c.chInSet({day});c.chInSet({ch:'컬리'});els.chReview.onclick();
  a.equal(c.read().rows[0].pid,'a');a.equal(c.read().rows[0].qty,6);
  paste('오류');a.equal(c.read().rows[0].qty,6);
  btns['입력한 표 수정']();a.deepEqual(clone(selected),[['CFE001','테스트','6']]);
  selected[0][2]='7';grid.onEdit(selected,selected);els.chReview.onclick();
  a.equal(c.read().rows[0].pid,'a');a.equal(c.read().rows[0].qty,7);
  a.ok(els.chInText.value.includes('7'));els.chInX.onclick();
  server=[make('saved','mk',4),make('other','mk',17,'컬리 발주 · 출고 12/30'),make('manual','mk',5,''),make('prev','a',9)];
  DB.tallies=clone(server);
  c.chInOpen();c.chInSet({ship});btns['기존 발주 불러오기 · 2건']();a.equal(c.read().rows.length,2);
  paste('품목코드\t품목명\t수량\nCFE001\t테스트\t2\nCFE001\t테스트\t6');
  a.equal(c.read().ship,ship);allow=false;await c.chInApply();a.equal(writes,0);
  allow=true;server[0].qty++;await c.chInApply();a.equal(writes,0);server[0].qty--;
  fail=true;await c.chInApply();a.equal(writes,1);a.deepEqual(DB.tallies,server);
  a.equal(els.chInDlg.inert,false);a.ok(c.read());
  fail=false;await Promise.all([c.chInApply(),c.chInApply()]);a.equal(writes,2);a.equal(c.read(),null);
  const q=id=>DB.tallies.find(t=>t.id===id).qty;
  a.equal(q('saved'),8);a.equal(q('prev'),0);a.equal(q('manual'),5);a.equal(q('other'),17);
  a.equal(DB.tallies.length,4);a.equal(inv(),before);
  c.chInOpen();c.chInSet({ship});btns['기존 발주 불러오기 · 1건']();
  const previousSource=els.chInText.value;
  c.chInSet({ch:'네이버'});
  a.equal(els.chInText.value,previousSource);a.equal(c.read().rows[0].qty,8);
  a.equal(c.read().rows[0].pid,'');a.equal(c.read().rows[0].rematch,true);
  c.chInPick(0,'mk');a.equal(c.read().rows[0].pid,'');
  await c.chInApply();a.equal(writes,2);c.chInPick(0,'nv');a.equal(c.read().rows[0].pid,'nv');
  await c.chInApply();a.equal(writes,3);a.equal(q('saved'),8);a.ok(server.some(t=>t.channel==='네이버' && t.product_id==='nv' && t.qty===8));
  c.chInOpen();const raw='품목코드\t품목명\t총 수량\nCFE001MK\t공급사 원문\t12';
  paste(raw);c.chInSet({ch:'네이버'});a.equal(els.chInText.value,raw);a.equal(c.read().rows[0].name,'공급사 원문');
  a.equal(c.read().rows[0].pid,'');els.chInX.onclick();
  const unscheduled='컬리 발주 · 출고 미정';
  server.push({...make('retired','off',5,unscheduled),product_name:'예전 이름',product_spec:125,product_code:'CFE999'});
  DB.tallies=clone(server);c.chInOpen();btns['기존 발주 불러오기 · 1건']();
  await c.chInApply();a.equal(writes,3);a.match(notices.at(-1),/사용 중지/);
  c.chInPick(0,'mk');allow=false;await c.chInApply();
  a.match(questions.at(-1)[1].yes,/미정 발주 전체 교체/);a.equal(writes,3);a.equal(q('retired'),5);
  allow=true;await c.chInApply();a.equal(writes,4);a.equal(q('retired'),0);
  a.equal(server.find(r=>r.id==='retired').product_name,'예전 이름');
  a.equal(server.find(r=>r.id==='retired').product_spec,125);
  a.equal(server.find(r=>r.note===unscheduled && r.product_id==='mk').qty,5);
  a.equal(q('saved'),8);a.equal(inv(),before);
  console.log('PASS channel forms: value retention, rematch, quantities, round, review, stale/failure/retry, dedup, stock isolation');
})().catch(e=>{console.error(e);process.exitCode=1;});

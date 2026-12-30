'use strict';
// Exercise the production receipt controls and LOT handlers using synthetic materials only.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=path.resolve(process.argv[2]||'index.html');
const ref=fs.existsSync(path.join(__dirname,'stockReceipt.cjs')) ? path.join(__dirname,'stockReceipt.cjs') : path.resolve('review/qa-1227/stockReceipt.cjs');
const src=fs.readFileSync(ref,'utf8').split('let pass=0')[0];
const {fixture,part}=new Function('require','process',src+'\nreturn {fixture,part}')(require,{argv:['','',html]});
const ext=new vm.Script([
 part('function miInRows(', 'function miLotView('),
 part('async function inLabel(id)','const MAT_LOT_KEY ='),
 part('async function scrapMat(id)','const BOM_BASE ='),
 part('async function miLot(id)', 'async function mesAddMaterialSimple('),
 part('function lotEditSnapshot(mid)','async function saveLots('),
 part('async function editLot(mid, i)','async function delLot(mid, i)'),
 part('function miGroups(list)','async function miMerge('),
 part('const lotSnap =','function renderMatIn(')
].join('\n'));
function make({code='CFP0105',unit='m',name='에스쇼콜라 1kg 자동롤',approve=true,kind='풀패키지'}={}){
 const a=fixture({kind,pack:25,approve}),{m,c}=a;
 Object.assign(m,{code,unit,name,spec:'1kg',stock:100.125});
 c.DB.material_moves=[];
 const answers=[];
 Object.assign(c,{askText:async()=>answers.shift(),
   mesRowsDialog:async opt=>{
     const next=answers.splice(0,opt.columns.length);
     if(next.some(v=>v==null))return null;
     assert.equal(opt.validate([next]),"");return [next];
   },mesTell:async()=>{},matSame:()=>true,matHistN:()=>0,
   renderLots:()=>{},renderAll:()=>{},settingSig:JSON.stringify,saveLots:async(mid,base,list)=>{assert.deepEqual(base.rows,a.lots[mid]);a.lots[mid]=list;return true;}});
 ext.runInContext(c,{timeout:2000});c.miNewDraw();
 return {...a,answers};
}
async function run(){
 const sample=make(),{m,c}=sample;
 assert.equal(c.miIsMeter(m),true,'CFP0105 must be mapped to the dedicated m material');
 assert.equal(c.stockUnit(m),'m');
 assert(!sample.field('Bund'));assert(sample.field('Lot'));
 assert.match(sample.box.innerHTML,/step="0\.001" inputmode="decimal"/);
 assert.equal(c.miFmt(m,1234.567),'1,234.567');
 const old={...m,unit:'EA',code:'CFE0004F',id:'old'};
 assert.equal(c.miGroups([old,m]).length,2,'old EA and new meter material must not share a row');
 for(const options of [{code:'CFE0004F',unit:'EA'},{code:'CFP0105',unit:'EA'},{code:'CFP0007',unit:'m'},{kind:'라벨',unit:'장'}]){
   const a=make(options);
   assert(!a.c.miIsMeter(a.m));
   a.input('Qty',0.4);await a.save();assert.equal(a.calls.length,0);
 }
 for(const bad of ['-0.1','1e3','0.0001','abc','1,5','3장',Number.MAX_SAFE_INTEGER,0,'']){
   const a=make();a.input('Qty',bad);assert(a.ids.miNewSave.disabled);await a.save();
   assert.deepEqual(a.calls,[]);assert.deepEqual(a.saved,[]);
 }
 const no=make({approve:false});no.input('Qty',1.2);await no.save();assert.equal(no.calls.length,0);
 sample.input('Qty','479.251');sample.input('Lot','A1');sample.ids.miNewAdd.click();
 sample.input('Qty','0.001',1);sample.input('Lot','A2',1);
 assert.match(sample.ids.miNewTot.textContent,/479\.252.*579\.377/);
 await sample.save();
 assert.deepEqual(sample.calls.map(x=>x.qty),[479.251,0.001]);
 assert(sample.calls.every(x=>x.kind==='입고' && x.material_id===m.id));
 assert.match(sample.dialogs[0],/479\.252.*579\.377/);
 assert.equal(sample.lots[m.id][1].qty,0.001);
 const a=make(),id=a.m.id;
 a.c.DB.material_moves.push({material_id:id,id:'a',kind:'입고',qty:0.499,date:a.c.today(),note:'발주 입고 0.499m · LOT B'});
 a.lots[id]=[{lot:'B',qty:0.401},{lot:'B',qty:0.499}];
 a.ids.miInWhy={value:'mock'};a.ids.miInD={value:a.c.today()};a.ids.miInQ={value:'0.498'};
 const reopen=()=>{a.ids.miInDlg={miReview:a.c.miInStamp('a'),remove:()=>delete a.ids.miInDlg};};
 a.c.mesMoveMaterial=async arg=>{
   a.calls.push(arg);
   const before=a.m.stock,after=Math.round((before+arg.qty)*1000)/1000;
   a.m.stock=after;return {ok:true,before,after};
 };
 a.c.miWriteLotRows=async(mid,expected,next,after)=>{
   assert.equal(mid,id);assert.equal(after,100.124);
   assert.deepEqual(JSON.parse(JSON.stringify(expected)),a.lots[id]);
   a.lots[id]=next;return true;
 };
 reopen();await a.c.miInSave('a',false);
 assert.equal(a.calls[0].qty,-0.001);assert.equal(a.lots[id][1].qty,0.498);assert.equal(a.lots[id][0].qty,0.401);
 reopen();a.ids.miInQ.value='0.0011';await a.c.miInSave('a',false);assert.equal(a.calls.length,1);
 const b=make();
 b.answers.push('0.001m','B');await b.c.inLabel(b.m.id);
 assert.equal(b.calls[0].qty,0.001);assert.equal(b.lots[b.m.id][0].qty,0.001);
 b.answers.push('100.124');await b.c.fixLabel(b.m.id);
 assert.equal(b.calls[1].qty,-0.001);assert.equal(b.calls[1].kind,'조정');
 b.answers.push('0.375','mock');await b.c.scrapMat(b.m.id);
 assert.equal(b.calls[2].qty,-0.375);assert.equal(b.calls[2].kind,'폐기');
 for(const value of ['-1','12.3456','3.5ea','abc','']){
   b.answers.push(value);await b.c.fixLabel(b.m.id);
 }
 assert.equal(b.calls.length,3);
 b.c.renderLots.seen=new Map([[b.m.id,{stock:b.m.stock,rows:b.lots[b.m.id]}]]);
 b.answers.push('B','1.234');await b.c.editLot(b.m.id,0);
 assert.equal(b.lots[b.m.id][0].qty,1.234);
 b.answers.push('C','0.432');await b.c.miLot(b.m.id);
 assert.equal(b.saved.at(-1)[1][b.m.id][1].qty,0.432);
 assert.equal(b.calls.length,3,'LOT-only editing must not post a material movement');
 assert.equal(b.m.stock,100.125);
 const t=make(),d=t.c;
 let rendered;
 d.DB.materials.push(old);
 Object.assign(t.ids,{tLots:{},lotKindBtn:{},lotSum:{}});
 Object.assign(d,{can:()=>true,lotKindFilter:'',MAT_KINDS:['풀패키지'],tbl:(id,head,rows,foot)=>{rendered={rows,foot};},
  lotLedger:item=>[{st:'사용 중',lot:'A',qty:item===old?80:1.235,used:item===old?30:0.4,left:item===old?50:0.835,plan:0,moves:[]}]});
 vm.runInContext(part('function renderLots(){','function lotRefLog('),d,{timeout:1500});
 d.renderLots();
 assert.equal(rendered.rows.length,2);
 assert(rendered.foot.includes('0.835 m'));assert(rendered.foot.includes('50 EA'));
 assert(!rendered.foot.includes('50.835'));
 console.log('PASS CFP0105 meter receipts, edits, controls, LOT, count, legacy isolation and 3-decimal precision');
}
run().catch(e=>{console.error(e);process.exitCode=1;});

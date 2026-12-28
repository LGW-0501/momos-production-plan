'use strict';
// node yard_report.cjs index.html — synthetic read-only lots, shipments and out records.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b){const i=html.indexOf(a),j=html.indexOf(b,i+1);assert(i>=0&&j>i,a);return html.slice(i,j);}
const code=new vm.Script('"use strict";\n'+part('const yardQty =','const yardLeftOf =')+part('function yardRows(','var YARD_EDIT =')+part('function shPlanRows(','function renderShipPlan(')+
 '\n({input:yardInQty("P",D),out:yardOutQty("P",D),yard:yardRows(D),rows:shPlanRows(D)})');
const D='2025-01-02',prev='2025-01-01';
function fixture(){
 const sh={id:'S',product_id:'P',order_id:'O',ship_date:D,qty:60,cancelled_at:null};
 const l={id:'L1',product_id:'P',order_id:'O',shipment_id:'S',qty:60,left_qty:0,in_date:D,src:'ship',is_buf:false};
 const m={...l,id:'L2',qty:17,is_buf:true};
 return {D,YARD_OK:true,DB:{orders:[{id:'O',product_id:'P',status:'출고완료',qty_done:60,done_at:D,qc_at:D,ship_at:D}],
   tallies:[{product_id:'P',date:D,qty:60}],shipments:[sh]},
   YARD_LOTS:[l,m],YARD_OUTS:[l,m].map((x,i)=>({id:'A'+i,kind:'dispatch',lot_id:x.id,out_date:D,product_id:'P',qty:i?17:43})),
   hasTally:()=>true,tallyQty:()=>60,fmt:String,prodById:id=>({id,name:'시험 '+id}),prodCmp:(a,b)=>a.id.localeCompare(b.id),today:()=>D,ymdLocal:s=>s, yardExpQty:()=>0};
}
function freeze(o){if(o&&typeof o==='object'){Object.values(o).forEach(freeze);Object.freeze(o);}}
let pass=0,fail=0;
function test(name,expected,change=()=>{},verify=()=>{}){
 const c=fixture(),[l,m]=c.YARD_LOTS,sh=c.DB.shipments[0];
 change(c,l,m,sh);const before=JSON.stringify(c);
 freeze(c.DB);freeze(c.YARD_LOTS);freeze(c.YARD_OUTS);
 try{
  const r=code.runInNewContext(c,{timeout:1000}),p=r.rows.find(x=>x.pid==='P');
  assert.equal(r.input,expected,'yardInQty');
  assert.equal(r.yard.find(x=>x.p.id==='P').inQ,expected,'yardRows');
  assert.equal(p.inQ,c.YARD_OK===true?expected:60,'shPlanRows');
  assert.equal(p.have,c.YARD_OK===true?c.YARD_LOTS.filter(v=>v.product_id==='P').reduce((n,x)=>n+Number(x.left_qty),0):null);
  assert.equal(r.out,60);assert.equal(p.out,c.YARD_OK===true?60:0);assert.equal(p.made,60);assert.equal(p.qcd,60);
  assert.equal(JSON.stringify(c),before);verify(r);pass++;
 }catch(e){fail++;console.error('FAIL',name,e.message.slice(0,110));}
}
test('historical split, all shipped',60);
test('historical split, reverse reading order',60,c=>c.YARD_LOTS.reverse());
test('quantity strings',60,(c,l,m,s)=>{s.qty='60';m.qty='17';l.qty='60';});
test('valid split',60,(c,l)=>l.qty=43);
test('uncapped below total',50,(c,l)=>l.qty=33);
test('unchanged balance',60,(c,l,m)=>{l.left_qty=10;m.left_qty=5;});
test('normal single',60,c=>c.YARD_LOTS.pop());
test('three pieces',60,(c,l,m)=>c.YARD_LOTS.push({...m,id:'L3',qty:6}));
test('separate unlinked receipt',75,(c,l)=>c.YARD_LOTS.push({...l,id:'L3',order_id:null,shipment_id:null,qty:15}));
test('manual adjustment excluded',60,(c,l)=>c.YARD_LOTS.push({...l,id:'L3',qty:19,src:'manual'}));
test('count excluded',60,(c,l)=>c.YARD_LOTS.push({...l,id:'L3',qty:19,src:'count'}));
test('other day excluded',60,(c,l)=>c.YARD_LOTS.push({...l,id:'L3',in_date:prev,qty:19}));
test('other product isolated',60,(c,l)=>c.YARD_LOTS.push({...l,id:'L3',product_id:'Q',shipment_id:'Y',qty:19}),r=>assert.equal(r.rows.find(x=>x.pid==='Q').inQ,19));
for(const [k,v] of [['order_id','X'],['product_id','Q'],['id','T'],['ship_date',prev],['cancelled_at',D]])test('mismatch '+k,77,(c,l,m,s)=>s[k]=v);
test('duplicate active id has no reliable cap',77,(c,l,m,s)=>c.DB.shipments.push({...s}));
test('order reference missing',77,(c,l,m,s)=>{s.order_id=l.order_id=m.order_id=null;});
test('missing quantity',77,(c,l,m,s)=>delete s.qty);
test('single overage not treated as split',77,(c,l)=>{c.YARD_LOTS.pop();l.qty=77;});
test('mismatched second lot',77,(c,l,m)=>m.order_id='X');
test('unlinked shipment table',77,c=>delete c.DB.shipments);
test('conflicting active quantities',77,(c,l,m,s)=>c.DB.shipments.push({...s,qty:51}));
test('empty total',77,(c,l,m,s)=>s.qty=null);
test('fractional receipt',77,(c,l,m,s)=>s.qty=59.5);
test('no shipment',77,c=>c.DB.shipments=[]);
test('no reference',77,(c,l,m)=>{l.shipment_id=null;m.shipment_id=null;});
test('two active receipts',98,(c,l,m,s)=>{
 c.DB.shipments.push({...s,id:'S2',order_id:'O2',qty:38});
 c.YARD_LOTS.push({...l,id:'A',order_id:'O2',shipment_id:'S2',qty:38},{...m,id:'B',order_id:'O2',shipment_id:'S2',qty:7});
});
test('second valid same day',98,(c,l,m,s)=>{
 c.DB.shipments.push({...s,id:'S2',order_id:'O2',qty:38});
 c.YARD_LOTS.push({...l,id:'A',order_id:'O2',shipment_id:'S2',qty:38});
});
test('shipping screen unavailable',60,c=>c.YARD_OK=false);
test('cancelled dispatch, other date and usage excluded',60,c=>{for(const patch of [{cancelled_at:D},{kind:'use'},{out_date:prev}])c.YARD_OUTS.push({...c.YARD_OUTS[0],...patch});});
console.log('yard_report',{pass,fail});if(fail)process.exitCode=1;

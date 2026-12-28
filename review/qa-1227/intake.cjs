'use strict';
// Run with node intake.cjs /path/to/index.html. Only local fixtures and the real
// preview/import code are used. Stop at the first outbound request, offline.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const html = fs.readFileSync(process.argv[2] || 'index.html', 'utf8');
function part(start, end = '\n') {
  const a = html.indexOf(start), b = html.indexOf(end, a + start.length);
  assert(a >= 0 && b > a, 'Cannot find ' + start);
  return html.slice(a, b);
}
const app = new vm.Script([
  part('const numOf ='), part('const beanNrm ='), part('const prodChan ='),
  part('const SHEET_MANUAL =', 'async function loadSheet('),
  part('function sheetFileKey(', 'async function mesSheetUpload('),
  part('let pRows = [];', 'async function renameBeansFromPaste('),
  part('const isAutoCode ='), part('const codeFillList ='), part('const SPEC_RE ='),
  part('const nameKey =', 'function matchProduct('),
  part('function pickSheet(name)', 'function onPasteModeChange('),
  part('function parseTSV(text)', 'const bmCell ='),
  part('function preview(){', 'const PASTE_MODES ='),
  part('const U1_PEND_KEY =', 'function u1SheetApply('),
  part('async function u1Send(', 'async function u1PullRound('),
  part('async function u1TallyApply(', 'async function u3SheetAttach(')
].join('\n'));
const cols = ['쇼핑몰','SKU코드','주문수량','SKU상품명','보조수량','메모'];
const item = (qty=10, channel='아임웹', code='CFE9991', extra=7) =>
  [channel,code,qty,'가상 원두 200g',extra,'가상\n메모 "세트"'];
async function run(opts) {
  const $fields = {pMode:{value:'tally'}, pSheet:{}, pText:{}, pHelp:{}, pPrev:{}, pApply:{style:{}}};
  const master = [cols,...(opts.rows || [item()])];
  const grid = opts.manual ? null : master;
  const requests = [], messages = [], sent = Symbol('sent');
  const ctx = {
    P_FILE:{name:opts.manual ? '' : '가상_2026(12-27)-10차.xlsx',grid}, pWB:{sheets:{마스터파일:opts.display || master, 다른시트:[cols,item(7)]}},
    $:id=>$fields[id], P_SHIP_ENTRY:false, HELP:{}, fmt:String, xh:String,
    DB:{tallies:[],beans:[],products:[{id:'A',code:'CFE9991',bean:'가상 원두',name:'가상 원두 200g',spec_g:200}]},
    tallyCh:'일반', u1Pend:()=> 'fake-op', sb:null,
    ask:async (msg,o)=>{messages.push([msg,o.title]);return 'go';},
    toast:msg=>messages.push([msg,'toast']),
    rpc:async (name,data)=>{requests.push({name,data});throw sent;}
  };
  app.runInNewContext(ctx, {timeout:1000,contextCodeGeneration:{strings:false,wasm:false}});
  if (opts.manual) {
    ctx.pWB = null;
    $fields.pText.value = 'SKU코드\t주문수량\nCFE9991\t10';
    ctx.preview();
  } else {
    ctx.pickSheet('마스터파일');
  }
  const original = $fields.pText.value;
  if (opts.edit) {
    $fields.pText.value = opts.edit(original);
    if (!opts.noPreview) ctx.preview();
  }
  if (opts.revert) {
    $fields.pText.value = original;
    if (opts.revert === 'preview') ctx.preview();
  }
  if (opts.switchSheet) ctx.pickSheet('다른시트');
  if (opts.qtyCol) {
    $fields.pQtyCol = {dataset:{sig:cols.join('|')},value:String(opts.qtyCol)};
    ctx.preview();
  }
  try { await ctx.u1TallyApply('2026-12-27', opts.round || '10차', {}); }
  catch (e) { if (e!==sent) throw e; }
  if (opts.block) {
    assert.equal(requests.length,0, 'inconsistent payload reached RPC ' + JSON.stringify(requests));
    assert.match(messages.at(-1)[0],/마스터파일/);
    assert.match(messages.at(-1)[0],/다시 올리/);
  } else {
    assert.equal(requests.length,1,JSON.stringify(messages));
    assert.equal(requests[0].name,'tally_import');
    const data = requests[0].data;
    const sum = list=>list.reduce((n,x)=>n+x.qty,0);
    assert.equal(sum(data.p_lines),opts.qty||10);
    if (opts.manual || opts.round === '추가') assert.equal(data.p_sheet,undefined);
    else {
      assert.equal(sum(data.p_sheet||[]),sum(data.p_lines),'channel '+sum(data.p_sheet||[])+' vs lines '+sum(data.p_lines));
      for(const row of data.p_sheet){
        assert.equal(row.qty, row.bean_qty); assert.equal(row.qty,row.kinds['원두']);assert.equal(row.kg,row.qty/5);
        assert.equal(Object.values(row.beans).reduce((n,b)=>n+b.s[200],0),row.qty);
        if(opts.totals)assert.equal(row.qty,opts.totals[row.platform]);
      }
    }
    if (opts.grind) assert.equal(sum(data.p_grind),opts.grind);
  }
}

const biz=(q)=>{const row=item(q,'아임웹','CFE9991F');row[3]='[B] 가상 원두 200g';return row};
const edit = t => t.replace('\t10\t','\t7\t');
const cases = [
 ['single',{rows:[item('1,200')],qty:1200}],
 ['mixed',{rows:[item('1,200'),item(8)],qty:1208}],
 ['grind',{rows:[item(3),item('1,200','컬리','CFE9991A')],qty:1203,grind:1200,totals:{'자사몰':3,'컬리':1200}}],
 ['biz',{rows:[biz('1,200')],qty:1200,totals:{B2B:1200}}],
 ['mixed biz',{rows:[biz('1,200'),item(8)],qty:1208,totals:{B2B:1200,'자사몰':8}}],
 ['edit',{rows:[item('1,200')],edit:t=>t.replace('1,200','7'),block:true}],
 ['numeric',{rows:[item(1200)],display:[cols,item('1,200')],qty:1200}],
 ['other channel',{rows:[item('  1,200  ','스마트스토어')],qty:1200,totals:{'네이버':1200}}],
 ['million',{rows:[item('1,200,000')],qty:1200000}],
 ['plain',{rows:[item('1200')],qty:1200}],
 ['non-CFE',{rows:[item(4),item('1,200','컬리','DRB9991')],qty:4}],
  ['10 → 7, 재검토 후 저장 차단',{edit,block:true}],
  ['10 → 7, 미리보기 누락 차단',{edit,noPreview:true,block:true}],
  ['7개 미리보기 이후 입력만 원복한 경우 차단',{edit,revert:'text',block:true}],
  ['원본 복원 후 재검토 허용',{edit,revert:'preview'}],
  ['수정한 7개 엑셀 재업로드 허용',{rows:[item(7)],qty:7}],
  ['원본 정상',{ }],
  ['다른 시트로 바꾼 뒤 잘못된 합산 차단',{switchSheet:true,block:true}],
  ['채널만 변경, 총량 동일해도 차단',{edit:t=>t.replace('아임웹','스마트스토어'),block:true}],
  ['수량 열 변경으로 10개가 7개가 되면 차단',{qtyCol:4,block:true}],
  ['수량이 일치하는 열 선택 허용',{qtyCol:4,rows:[item(10,'아임웹','CFE9991',10)]}],
  ['표시 서식, 줄바꿈, 따옴표 정상',{rows:[item(1000)],display:[cols,item('1,000')],qty:1000}],
  ['홀빈과 분쇄 혼합',{rows:[item(6),item(4,'컬리','CFE9991A')],grind:4}],
  ['수기 입력 보존',{manual:true,edit:t=>t.replace('10','7'),qty:7}],
  ['숫자 차수가 아닌 추가는 채널 통계를 전송하지 않음',{round:'추가',edit,qty:7}]
];
(async()=>{
  let passed=0;
  for (const [name,opts] of cases) {
    try {await run(opts);passed++;console.log('PASS',name);}
    catch(e){process.exitCode=1;console.error('FAIL',name,e.stack);}
  }
  console.log(passed+'/'+cases.length+' passed');
  const parseCtx={DB:{beans:[],products:[]}};
  app.runInNewContext(parseCtx);
  for(const raw of ['','1,20','1,,200','1,200개','1,200x','-1,200','0','1.2,000']){
    const parsed=parseCtx.sheetParse([cols,item(raw)]);
    assert.equal(parsed.rows.length,0,'invalid quantity '+raw);
  }
  const missing=item('1,200','아임웹','');missing[3]='원두 가상 200g';
  const unkeyed=parseCtx.sheetParse([cols,missing]);
  assert.equal(unkeyed.unkeyed,1200);assert.equal(unkeyed.unkeyedG,240000);assert.equal(unkeyed.rows.length,0);
  console.log('8 invalid inputs and missing SKU weight checked');
})().catch(e=>{console.error(e.message);process.exitCode=1;});

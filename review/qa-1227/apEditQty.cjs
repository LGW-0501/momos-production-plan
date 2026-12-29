// Run the deployed recommendation handler with browser prompts and temporary storage simulated.
'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const s=fs.readFileSync(process.argv[2]||'index.html','utf8');
function part(a,b){ const i=s.indexOf(a), j=s.indexOf(b,i);assert(i>=0&&j>i,a);return s.slice(i,j); }
const code=part('const AP_EDIT_KEY =','let AP_OPEN =')+part('async function apEdit(d, key){','function apEditClear(');
const d='2031-04-03', key='p|A', k=d+'|'+key;
const old={ea:508,why:'confirmed',base:500,by:'test'};
const seed={[k]:old,'other':{ea:23}};
let cases=0;
async function check(input,why=null,{acl=true,other=false,want,steps=1}={}){
 let storage=JSON.stringify(seed), writes=0, redraws=0;
 const prompts=[],toasts=[];
 const ctx=vm.createContext({
   AP_LAST:{days:[{d,lines:[{key,p:{name:'sample'},ch:'A',auto:500,pack:508}]}]},
   fsCanReview:()=>acl, CURRENT_USER:'qa', toast:v=>toasts.push(v),
   sessionStorage:{getItem:()=>storage,setItem:(name,v)=>{assert.equal(name,'momos.apEdits');storage=v;writes++;}},
   renderApPanel(v){assert.equal(v,true);redraws++;},
   prompt:(text,def)=>{prompts.push([text,def]);return prompts.length===1?input:why;}
 });
 vm.runInContext(code+'\nglobalThis.edits=AP_EDIT;',ctx);
 await ctx.apEdit(d,other?'unknown':key);
 const title=JSON.stringify({input,why,acl,other});
 const expect=want===undefined?seed:{...seed,[k]:{ea:want,why:why.trim().slice(0,120),base:500,by:'qa'}};
 assert.equal(prompts.length,steps,title);
 if(steps) assert.equal(prompts[0][1],'508',title);
 if(steps===2)assert.match(prompts[1][0],/사유/);
 assert.equal(writes,Number(want!==undefined),title);
 assert.equal(redraws,writes,title);
 assert.deepEqual(JSON.parse(storage),expect,title);
 assert.deepEqual(JSON.parse(JSON.stringify(ctx.edits)),expect,title);
 if(want===undefined&&input!==null&&!other)assert.ok(toasts.length,title);
 cases++;
}
(async()=>{
 for(const input of [null,'','   ','\t','-1','-0','-0.1','1.6','1.0','.5','0xFF','1e3','Infinity','NaN','12 00','1,2','10,00','1,000,','1,,000',',123','1234,000','1,200개','9007199254740992','9,007,199,254,740,992']){
   await check(input,'some reason');
 }
 for(const [v,n] of [['0',0],[' 0 ',0],['10',10],[' 1,200 ',1200],['1,200,300',1200300],['1200',1200],['500',500]]){
   await check(v,' verified ',{want:n,steps:2});
 }
 for(const why of [null,'','  '])await check('1,200',why,{steps:2});
 await check('2','a'.repeat(130),{want:2,steps:2});
 await check('0','ok',{acl:false,steps:0});
 await check('1','ok',{other:true,steps:0});
 console.log('PASS',cases,'recommendation quantity and reason cases, no shared writes');
})().catch(e=>{console.error(e);process.exitCode=1});

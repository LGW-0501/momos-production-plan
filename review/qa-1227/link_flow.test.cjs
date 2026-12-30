// Run the actual browser handler against a disposable PostgreSQL database; no external requests.
const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const code=fs.readFileSync(process.argv[2]||'index.html','utf8');
const part=(start,end)=>{const i=code.indexOf(start),j=code.indexOf(end,i+1);assert(i>=0&&j>i,start);return code.slice(i,j)};
const setup=fs.readFileSync(__dirname+'/link_sql.test.cjs','utf8').split('(async()=>')[0];
const {db,roll,q,snap,init,sql,lotRows}=new Function('require','__dirname','process',setup+'\nreturn {db,roll,q,snap,init,sql,lotRows}')(require,__dirname,{argv:[]});
(async()=>{
 await db.exec(init);await db.exec(sql);
 const original=await snap(),M={id:roll,code:'CFP0105',unit:'m',kind:'풀패키지',stock:480,active:true,name:'TEST'};
 let requests=0,approved=true,ans=[],n=0,changeOnConfirm=false,mode="";
 const messages=[],settings={mat_lots:{other:[{lot:'OTHER',qty:1}]}};
 const c={matById:id=>id===roll?M:null,canMatIn:()=>true,requireUser:async()=>true,
  CURRENT_USER:"QA",LOGIN_USER:{name:'QA'},dbMode:'online',sharedLoginReady:()=>true,sharedSettingsLoaded:true,
  miIsMeter:()=>true,uid:()=>'link_test_key_'+(++n),SETTINGS:settings,applySetting:(k,v)=>settings[k]=v,
  renderMatIn(){},renderWork(){},renderLots(){},renderCount(){},errQuiet(){},DB:{material_moves:[],orders:[]},
  tb:t=>'momos_'+t, toast:m=>messages.push(m),askText:async()=>ans.shift(),
  mesRowsDialog:async opt=>{
    const row=ans.splice(0,opt.columns.length);
    if(row.some(v=>v==null) || opt.validate([row]))return null;
    return [row];
  },
  ask:async(m,o)=>{messages.push(m);if(!o.only && changeOnConfirm)M.stock=479;return approved;},
  sb:{from(t){assert.equal(t,'momos_settings');return{select:()=>({eq:()=>({single:async()=>mode==='no-read'?{error:true}:{data:{value:await q("SELECT value FROM public.momos_settings WHERE key='mat_lots'")}}})})}}},
  rpc:async(name,a)=>{
    assert.equal(name,'link_existing_roll_lot_checked');requests++;
    if(mode==='fail')return {ok:false,message:'rejected'};
    const res=await q('SELECT public.link_existing_roll_lot_checked($1::uuid,$2::numeric,$3::jsonb,$4::text,$5::numeric,$6::text,$7::text)',[a.p_material_id,a.p_expected,JSON.stringify(a.p_rows),a.p_lot,a.p_meters,a.p_user_name,a.p_idempotency]);
    if(mode==='session')c.LOGIN_USER={name:'changed'};
    return res;
  }};
 vm.runInNewContext([part('function stockMeterLedger(M)','\n'),part('function miFmt(M,n)','function miQtyError('),
   part('const MAT_LOT_KEY =','function curLotOf('),part('function lotLedger(M)','let lotKindFilter'),
   part('function isMeterLot(M)','function ordLotLabel('),part('const settingSig =','async function savePlanSetting('),
   part('async function miLot(id)','async function mesAddMaterialSimple('),part('async function attachLot(mid)','function lotLedger(M)')].join('\n'),c);
 const attempt=async(lot,qty,alt=false)=>{ans=[lot,qty];await (alt?c.attachLot(roll):c.miLot(roll));assert.deepEqual(await snap(),original)};
 M.stock=0;await attempt("T","480");M.stock=480;
 for(const bad of ['-1','0','480.001','1.0001','1e3',null])await attempt("T",bad);
 await attempt('X·Y','3');approved=false;await attempt('T','30');approved=true;
 changeOnConfirm=true;await attempt("T","43.2");changeOnConfirm=false;M.stock=480;
 assert.equal(requests,0);assert.equal((await lotRows()).length,0);
 await attempt('TEST-1','43.2 m',true);assert.equal(requests,1);assert.equal(settings.mat_lots[roll][0].qty,43.2);
 assert.equal(c.matLotGap(M).free,436.8);assert.equal(settings.mat_lots.other[0].lot,'OTHER');
 await attempt('test-1','0.001');await attempt('T','436.801');assert.equal(requests,1);
 mode='fail';await attempt('T','3');assert.equal(settings.mat_lots[roll].length,1);
 mode='';ans=['SECOND','436.800'];await Promise.all([c.miLot(roll),c.miLot(roll)]);
 assert.equal(requests,3);assert.equal(c.matLotGap(M).free,0);assert.equal(M.stock,480);
 await attempt('THIRD','1');assert.equal(requests,3);assert.equal((await lotRows()).length,2);
 for(mode of ['no-read','session']){
  await db.exec("UPDATE public.momos_settings SET value=value-'"+roll+"' WHERE key='mat_lots'");
  settings.mat_lots[roll]=[];await attempt('T','3');assert.equal(settings.mat_lots[roll].length,0);
  assert.equal((await lotRows()).length,1);assert.match(messages.at(-1),/확인하지 못/);
 }
 console.log('PASS browser handler + SQL fixture: 480 m unchanged, partial + full + duplicate click, invalid/cancel/stale, server reject, failed readback and user change');
 await db.close();
})().catch(e=>{console.error(e.stack?.slice(0,600));process.exitCode=1})

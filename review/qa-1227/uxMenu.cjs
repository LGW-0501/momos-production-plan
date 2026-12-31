// Run the app's own navigation handlers offline, including a previously saved dual view.
const assert = require("node:assert/strict");
const vm = require("node:vm");
const html = require("node:fs").readFileSync(process.argv[2] || "index.html", "utf8");
function part(start, end) {
  const a = html.indexOf(start), b = html.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, start);
  return html.slice(a, b);
}
const fn = name => part("function " + name + "(", "\n}") + "\n}\n";
for (const mode of ["split", "float"]) {
  const saved = {on:true, mode, tabs:["stock","log"], cur:"stock", w:44, min:true};
  const c = {
    PANE:null, PANE_KEY:"", PANE_ADD:false, PANE_DEF:{mode:"full", tabs:[]},
    localStorage:{getItem:()=>JSON.stringify(saved)}, paneKey:()=>"test",
    paneSave(){}, paneApply(){}, mainScr:()=>"stock", paneOk:()=>true, EMBED:false, toast(){},
    closeFloatDlgs(){}, go(s){ c.dest=s; }
  };
  vm.runInNewContext(["paneInit","paneToggle","paneSet","paneGo"].map(fn).join(""), c);
  c.paneInit();
  assert.equal(c.PANE.mode,"full",mode+" must not restore an auxiliary pane");
  assert.equal(c.PANE.min,false);
  assert.equal(c.PANE.w,44);
  assert.deepEqual([...c.PANE.tabs],saved.tabs);
  c.paneGo("log");
  assert.equal(c.dest,"log");
  c.paneSet("mode",mode);
  c.paneInit();
  assert.equal(c.PANE.mode,mode,"keep explicit selection during use");
  c.paneToggle();
  c.paneToggle();
  assert.equal(c.PANE.mode,"full");
  assert.equal(c.PANE.on,true);
}
function classes(){
  const list=new Set();
  return {contains:k=>list.has(k),toggle(k,on=!list.has(k)){ if(on)list.add(k);else list.delete(k) }};
}
const classList=classes();
const element = {classList:classes(), style:{}, dataset:{}};
const menu = {addEventListener(type,cb){this[type]=cb;}};
const title={},stamp={},tabs={dataset:{},getAttribute(k){return this[k]},setAttribute(k,v){this[k]=v},querySelector(){return null}};
const head={querySelector:k=>({h1:title,small:stamp,nav:tabs})[k]};
const screen = {id:"s-dash",querySelector:k=>k===".uxTitle"?head:null};
const items=Object.fromEntries(["find","trace","loss","matuse","rplan","roast"].map(s=>{
  const label={textContent:s};
  return [s,{classList:classes(),style:{},dataset:{s},label,querySelector:()=>label}];
}));
const ctx = {
  document:{body:{classList}, querySelector:s=>s===".screen.on"?screen:items[s.match(/data-s="(\w+)"/)?.[1]]||element},
  window:{scrollTo(){}}, $:id=>id==="menu"?menu:element,
  EMBED:false, ROLE:"admin", uxCanBatch:()=>true,can:()=>true, today:()=>"2026-12-31",menuBtn:s=>items[s],fdTab:"bean",
  uxBatchRefresh(){}, roastTab:"in", closeNav(){}, go(s){screen.id="s-"+s;ctx.uxSync();}
};
vm.runInNewContext(part("const uxSections=", "function uxMenuAllowed") +
  fn("uxSync")+fn("uxMenuAllowed")+fn("uxNavItems")+part("function uxWide(", "(function(){ const m =")+
  part('$("menu").addEventListener("click",', 'document.addEventListener("keydown"'), ctx);
assert.doesNotMatch(html,/uxMenuToggle|uxMenuBack|uxMenuSwitch|uxRail|uxChooser/);
assert.match(html,/button\.uxMerged\{display:none!important/);
for(const role of ["admin","lead"]){
  ctx.ROLE=role;
  for (const w of [360,760,761,1099,1180,1280,1281,1460]){
    ctx.window.innerWidth=w;
    ctx.uxWide();
    assert.equal(classList.contains("uxw"), w>=761);
  }
  ctx.go("dash");ctx.go("log");
  assert.match(tabs.innerHTML,/aria-pressed="true" onclick="go\('log'\)"/);
  for(const s of ["plan","stock","rplan","log","find","trace"]){
    menu.click({target:{closest:()=>({dataset:{s}})}});
    assert.equal(screen.id,"s-"+s);
    assert.ok(classList.contains("uxw"),s);
    assert.equal(items.find.classList.contains("on"),s==="find"||s==="trace");
    if(s!=="find"&&s!=="trace")continue;
    assert.equal(title.textContent,"통합 조회·이력추적");
    assert.equal(items.find.label.textContent,title.textContent);
    assert.ok(items.trace.classList.contains("uxMerged"));
    assert.ok(!items.trace.classList.contains("on"));
    assert.equal(tabs.innerHTML.split("<button").length-1,2);
    assert.ok(tabs.innerHTML.includes('aria-pressed="true" onclick="go(\''+s+'\')"'));
  }
  ctx.go("matuse");
  assert.equal(title.textContent,"로스관리");
  assert.ok(items.loss.classList.contains("on")&&items.matuse.classList.contains("uxMerged"));
  assert.match(tabs.innerHTML,/원두 로스.*부자재 사용·로스/);
  assert.doesNotMatch(html,/<button data-s="(?:wboard|wseq|cal)"/);
  ctx.go("roast");assert.equal(title.textContent,"로스팅 입고");assert.doesNotMatch(tabs.innerHTML,/부자재/);
  classList.toggle("mobile",true);ctx.uxWide();assert.ok(!classList.contains("uxw"));
  classList.toggle("mobile",false);
}
for(const role of ["floor","qc","ship","admin"]){
  ctx.ROLE=role;
  ctx.EMBED=role==="admin";
  ctx.go("stock");
  assert.ok(!classList.contains("uxw"));
}
ctx.EMBED=false;
for(const blocked of ["trace","find"]){
  const allowed=blocked==="find"?"trace":"find";
  for(const via of ["style","uhide"]){
    if(via==="style")items[blocked].style.display="none";else items[blocked].classList.toggle("uhide",true);
    ctx.go(allowed);
    assert.ok(!items.trace.classList.contains("uxMerged"));
    assert.equal(items.find.label.textContent,"통합 조회");
    assert.ok(items[allowed].classList.contains("on"));
    assert.ok(!tabs.innerHTML.includes("go('"+blocked+"')"));
    assert.ok(tabs.innerHTML.includes("go('"+allowed+"')"));
    items[blocked].style.display="";items[blocked].classList.toggle("uhide",false);
    ctx.uxSync();
    assert.ok(items.trace.classList.contains("uxMerged"));
  }
}
console.log("PASS navigation, tabs, explicit split/float, full menu, merged lookup and trace, breakpoints and role/personal visibility");

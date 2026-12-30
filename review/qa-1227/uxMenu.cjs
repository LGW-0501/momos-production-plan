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
const classes = new Set();
const classList = {
  contains:k=>classes.has(k), remove:k=>classes.delete(k),
  toggle(k,on=!classes.has(k)){ if(on) classes.add(k); else classes.delete(k); }
};
const report = {dataset:{section:"report"}, setAttribute(k,v){this[k]=v;}};
const element = {classList, dataset:{}, focus(){}, setAttribute(){}, querySelectorAll:()=>[report]};
const menu = {addEventListener(type,cb){this[type]=cb;}};
const screen = {id:"s-dash",querySelector:()=>null};
const ctx = {
  document:{body:{classList}, querySelector:s=>s===".screen.on"?screen:element},
  window:{scrollTo(){}}, $:id=>id==="menu"?menu:element,
  EMBED:false, ROLE:"admin", uxMenuAllowed:()=>true, uxModeMark(){}, uxCanBatch:()=>true,
  uxBatchRefresh(){}, roastTab:"in", closeNav(){}, go(s){screen.id="s-"+s;ctx.uxSync();}
};
vm.runInNewContext(part("const uxSections=", "function uxMenuAllowed") +
  fn("uxSync")+fn("uxMenuToggle")+part("function uxWide(", "(function(){ const m =")+
  part('$("menu").addEventListener("click",', 'document.addEventListener("keydown"'), ctx);
for(const role of ["admin","lead"]){
  ctx.ROLE=role;
  for (const w of [1099,1180,1280,1281,1460]){
    ctx.window.innerWidth=w;
    ctx.uxWide();
    assert.equal(classes.has("uxw"), w>=1281);
  }
  ctx.go("dash");
  ctx.go("log");
  assert.equal(report["aria-current"],"page");
  ctx.go("plan");
  assert.ok(classes.has("uxStudio"));
  assert.ok(!classes.has("uxAll"));
  ctx.uxMenuToggle();
  for(const s of ["plan","stock","rplan","log"]){
    menu.click({target:{closest:()=>({dataset:{s}})}});
    assert.equal(screen.id,"s-"+s);
    assert.ok(classes.has("uxStudio") && classes.has("uxAll"),s);
  }
  ctx.uxMenuToggle();
  assert.ok(!classes.has("uxAll"));
}
ctx.uxMenuToggle();
for(const role of ["floor","qc","ship","admin"]){
  ctx.ROLE=role;
  ctx.EMBED=role==="admin";
  ctx.go("stock");
  assert.ok(!classes.has("uxStudio")&&!classes.has("uxAll"));
}
console.log("PASS navigation, tabs, explicit split/float, full menu, breakpoints and roles");

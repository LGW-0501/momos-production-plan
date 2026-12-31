'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
function simulate(file,after){
 const text=fs.readFileSync(file,'utf8');
 const part=text.slice(text.indexOf('const pasteDrawingPaused ='),text.indexOf('let RALL_JOB = '));
 let now=2500,draws=0;const listeners={};
 const c=vm.createContext({document:{addEventListener:(k,f,o)=>{assert(o.passive);listeners[k]=f}},$:()=>null,LAST_TYPE_AT:0,Date:{now:()=>now},errQuiet:e=>{throw e}});
 const pause=vm.runInContext(part+'\npauseHiddenDraw;',c);
 assert.equal(pause(),false);
 for(const event of ['wheel','touchmove','scroll']){
  for(let i=0;i<20;i++){now+=40;listeners[event]?.(); if(!pause())draws++}
  now+=185;assert.equal(pause(),false);
 }
 assert.equal(draws,after?0:60);
 console.log('available background draws during 60 scroll events',draws,'resumed after settling');
}
if(process.argv[3])simulate(process.argv[3],false);
simulate(process.argv[2]||'index.html',true);

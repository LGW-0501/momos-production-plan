'use strict';
// Test minute rounding in actual production-plan segment labels.
const fs=require('node:fs'),vm=require('node:vm'),a=require('node:assert/strict');
const s=fs.readFileSync(process.argv[2]||'index.html','utf8');
const api=vm.runInNewContext(s.slice(s.indexOf('const AP_DEFAULTS = Object.freeze({'),s.indexOf('if (typeof module !== "undefined") module.exports = { AP, AP_DEFAULTS };'))+'\nAP',{},{timeout:2000,contextCodeGeneration:{strings:false,wasm:false}});
a.equal(api.fmtHM(null),'—');
a.equal(api.fmtHM(0),'00:00');
a.equal(api.fmtHM(539.49),'08:59');
a.equal(api.fmtHM(539.5),'09:00');
a.equal(api.fmtHM(540),'09:00');
a.equal(api.fmtHM(1439.999),'24:00');
for(const rate of [6,8,10,15,35,36,40]){
  for(const count of [1,rate*60-1,rate*60,rate*60+1]){
    const result=api.fmtHM(480+count/rate);
    a.match(result,/^\d{2}:[0-5]\d$/);
  }
}
console.log('PASS AP minute rounding, full hours and missing estimate');

/** Native contract logs keep bounded failure locations without TAP titles or diagnostic bodies. */
import test from 'node:test';import assert from 'node:assert/strict';
import {appendFileSync,mkdtempSync,rmSync,truncateSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {summarizeNativeContractFailure,verifyNativeContractLog} from './candidate-release/native-contract-log.mjs';
test('Native failure evidence retains bounded test locations without TAP titles or diagnostic bodies',()=>{
 const directory=mkdtempSync(join(tmpdir(),'breditor-native-contract-log-'));
 try{
  const file=join(directory,'contracts.log'),testFile='generation-native-input-authentication.test.mjs';
  const failed=[
   'not ok 3 - private fixture title',
   "  location: '/private/fixture/bundled-"+testFile+":14:1'",
   '  error: private synthetic credential',
   '    not ok 4 - nested private diagnostic',
   'not ok 5 - unknown source',
   "  location: '/private/fixture/unregistered.test.mjs:6:2'",
   '# tests 2','# pass 0','# fail 2','# skipped 0','# cancelled 0',
  ].join('\n');
  writeFileSync(file,failed);
  assert.deepEqual(summarizeNativeContractFailure(file,[testFile]),{
   available:true,truncated:false,failures:[{test:3,file:testFile,line:14,column:1},{test:5}],omitted:0,
  });
  assert.throws(()=>verifyNativeContractLog(file,2),{
   message:/^Unexpected Native contract pass total/,actual:"0",expected:"2",
  });
  appendFileSync(file,'\n'+('private raw log\n').repeat(20_000));
  assert.deepEqual(summarizeNativeContractFailure(file,[testFile]),{
   available:true,truncated:false,failures:[{test:3,file:testFile,line:14,column:1},{test:5}],omitted:0,
  });
  truncateSync(file,16*1024*1024+1);
  appendFileSync(file,'\n'+Array.from({length:24},(_,i)=>`not ok ${i+1} - private`).join('\n'));
  const summary=summarizeNativeContractFailure(file,[testFile]);
  assert.equal(summary.truncated,true);
  assert.equal(summary.failures.length,20);
  assert.equal(summary.omitted,4);
  writeFileSync(file,'# tests 2\n# pass 2\n# fail 0\n# skipped 0\n# cancelled 0\n');
  verifyNativeContractLog(file,2);
 }finally{rmSync(directory,{recursive:true,force:true});}
});

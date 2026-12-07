/** Metadata reconciliation host receipts bind native executables to the candidate that built them. */
import test from 'node:test';import assert from 'node:assert/strict';
import {candidateReleasePlan} from './candidate-release/plan.mjs';
import {runCandidateChecks} from './verify-candidate.mjs';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,truncateSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileEvidence,sourceEvidence} from './candidate-release/evidence.mjs';
import {metadataReconciliationHosts,metadataReconciliationHostReceipt,retainMetadataReconciliationHosts,selectedDeliveryHostReceipt,selectedDeliveryHostStage,transferSelectedDeliveryHost,verifyMetadataReconciliationHosts} from './candidate-release/metadata-reconciliation-hosts.mjs';
import {nativeSuggestionTarget} from './candidate-release/native-suggestion-build-evidence.mjs';
test('the companion host receipt accepts a large native build and rejects oversized or changed executables',()=>{
 const root=mkdtempSync(join(realpathSync(tmpdir()),'breditor-metadata-host-receipt-'));
 try{
  execFileSync('git',['init','--quiet'],{cwd:root});
  writeFileSync(join(root,'.gitignore'),'target/\n');
  const source=sourceEvidence(root),directory=join(root,nativeSuggestionTarget,'release','examples');
  mkdirSync(directory,{recursive:true});
  const files=metadataReconciliationHosts.map(name=>join(directory,name+(process.platform==='win32'?'.exe':'')));
  for(const [index,file] of files.entries())writeFileSync(file,'example '+index,{mode:0o755});
  const large=files.at(-1),largeBytes=32*1024*1024+1;
  truncateSync(large,largeBytes);
  const receipt=retainMetadataReconciliationHosts(root,source,files);
  const largeEvidence=receipt.binaries.generation_complete_control_functional;
  assert.equal(largeEvidence.bytes,largeBytes);
  assert.throws(()=>fileEvidence(root,largeEvidence.path),/oversized evidence/);
  assert.deepEqual(verifyMetadataReconciliationHosts(root,source).binaries,receipt.binaries);
  assert.throws(()=>verifyMetadataReconciliationHosts(root,{...source,commit:'other candidate'}),/another candidate/);
  writeFileSync(files[0],'changed bytes');
  assert.throws(()=>verifyMetadataReconciliationHosts(root,source),/differ/);
  truncateSync(large,64*1024*1024+1);
  assert.throws(()=>retainMetadataReconciliationHosts(root,source,files),/oversized evidence/);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('installed metadata uses the selected delivery host built and retained by the candidate runner',async()=>{
 const root=mkdtempSync(join(realpathSync(tmpdir()),'breditor-selected-host-receipt-'));
 try{
  execFileSync('git',['init','--quiet'],{cwd:root});
  writeFileSync(join(root,'.gitignore'),'target/\n');
  const consumer=join(root,'target','consumer');
  const source=sourceEvidence(root),directory=join(root,nativeSuggestionTarget,'release','examples');
  mkdirSync(directory,{recursive:true});
  const path=join(nativeSuggestionTarget,'release','examples','selected_delivery_functional'+(process.platform==='win32'?'.exe':''));
  writeFileSync(join(root,path),'current candidate executable',{mode:0o755});
  const install=()=>transferSelectedDeliveryHost(root,consumer,source,{historical:false});
  assert.throws(install,/selected-delivery-host-build\.json/);
  assert.throws(()=>transferSelectedDeliveryHost(root,consumer,source,{historical:true}),/strictly equal/);
  const full=candidateReleasePlan({profile:'full'});
  const producer=full.checks.find(check=>check.id===selectedDeliveryHostStage);
  const result=await runCandidateChecks({...full,checks:[producer]},{root,report:()=>{},execute:async(_check,{logPath})=>{
   writeFileSync(logPath,'fixture compilation passed');
   return {status:'passed',exitCode:0,signal:null};
  }});
  assert.equal(result.exitCode,0,result.result.error);
  const proof=result.result.stages[0].artifacts.find(artifact=>artifact.path===selectedDeliveryHostReceipt);
  assert.equal(proof.retainedPath,`artifacts/${selectedDeliveryHostStage}/${selectedDeliveryHostReceipt}`);
  const receipt=JSON.parse(readFileSync(join(root,selectedDeliveryHostReceipt)));
  assert.throws(()=>transferSelectedDeliveryHost(root,consumer,{...source,commit:'another candidate'},{historical:false}),/another candidate/);
  const installed=install();
  assert.equal(installed.sha256,receipt.binaries.selected_delivery_functional.sha256);
  assert.equal(installed.receiptSha256,proof.sha256);
  assert.deepEqual(readFileSync(join(consumer,path)),readFileSync(join(root,path)));
  writeFileSync(join(consumer,path),'changed installed executable');
  assert.throws(installed.verify,/differs from the original/);
  writeFileSync(join(root,path),'changed candidate executable');
  assert.throws(install,/differ from their build/);
 }finally{rmSync(root,{recursive:true,force:true});}
});

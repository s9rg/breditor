/** Source-bound native relay executables for metadata qualification. */
import assert from "node:assert/strict";
import {copyFileSync,mkdirSync,readFileSync,realpathSync} from "node:fs";
import {dirname,join} from "node:path";
import {fileEvidence,nativeExecutableEvidence,saveEvidence,sourceEvidence} from "./evidence.mjs";
import {nativeSuggestionTarget} from "./native-suggestion-build-evidence.mjs";

export const metadataReconciliationHosts=Object.freeze([
 "selected_delivery_functional","segmented_relay_functional","generation_complete_control_functional",
]);
export const metadataReconciliationHostReceipt="target/metadata-reconciliation-host-build.json";
export const selectedDeliveryHostReceipt="target/selected-delivery-host-build.json";
export const selectedDeliveryHostStage="selected-delivery-native-host";
export const selectedDeliveryHostConsumers=Object.freeze([
 "installed-local-metadata-materialization","installed-recoverable-metadata","installed-metadata-server-bytes",
]);
const reconciliation={format:"breditor/metadata-reconciliation-host-build",path:metadataReconciliationHostReceipt,names:metadataReconciliationHosts};
const selectedDelivery={format:"breditor/selected-delivery-host-build",path:selectedDeliveryHostReceipt,names:["selected_delivery_functional"]};
const historicalSelectedDeliverySha256="c224c4d39d5f603dcb3815ebc58c1719b59b4d6db6fe554e675f91d4cab46ea7";
const host=()=>({platform:process.platform,arch:process.arch});
const pathFor=name=>`${nativeSuggestionTarget}/release/examples/${name}${process.platform==="win32"?".exe":""}`;

function binaryEvidence(root,path){
 const {bytes,sha256}=nativeExecutableEvidence(root,path);
 return {path,bytes,sha256};
}

function binaries(root,names){
 return Object.fromEntries(names.map(name=>{
  const path=pathFor(name);
  assert.equal(realpathSync(join(root,path)),join(root,path),"Use the owned native relay build path");
  return [name,binaryEvidence(root,path)];
 }));
}

function retainHostBuild(root,source,spec){
 const receipt={format:spec.format,version:1,source,host:host(),binaries:binaries(root,spec.names)};
 assert.deepEqual(sourceEvidence(root),source,"Source changed during the native relay build");
 saveEvidence(join(root,spec.path),receipt);
 return receipt;
}

function verifyHostBuild(root,source,spec){
 const {sha256}=fileEvidence(root,spec.path);
 const receipt=JSON.parse(readFileSync(join(root,spec.path)));
 assert.equal(receipt.format,spec.format);
 assert.equal(receipt.version,1);
 assert.deepEqual(receipt.source,source,"Native relay hosts belong to another candidate");
 assert.deepEqual(receipt.host,host(),"Native relay hosts were built for another host");
 assert.deepEqual(receipt.binaries,binaries(root,spec.names),"Native relay fixtures differ from their build");
 assert.equal(fileEvidence(root,spec.path).sha256,sha256);
 return {sha256,binaries:receipt.binaries};
}

export function retainMetadataReconciliationHosts(root,source,outputs){
 assert.deepEqual(outputs,metadataReconciliationHosts.map(name=>join(root,pathFor(name))));
 return retainHostBuild(root,source,reconciliation);
}
export function verifyMetadataReconciliationHosts(root,source){
 return verifyHostBuild(root,source,reconciliation);
}
export function retainSelectedDeliveryHost(root,source){
 return retainHostBuild(root,source,selectedDelivery);
}
export function verifySelectedDeliveryHost(root,source){
 return verifyHostBuild(root,source,selectedDelivery);
}

/** Copy the original companion executable for metadata consumers and recheck it after use. */
export function transferSelectedDeliveryHost(root,consumer,source,{historical}){
 const [name]=selectedDelivery.names;
 const path=pathFor(name);
 const receipt=historical?null:verifySelectedDeliveryHost(root,source);
 const expected=receipt?.binaries[name]??binaryEvidence(root,path);
 if(historical)assert.equal(expected.sha256,historicalSelectedDeliverySha256);
 const destination=join(consumer,path);
 mkdirSync(dirname(destination),{recursive:true});
 copyFileSync(join(root,path),destination);
 const verify=()=>{
  if(receipt)assert.equal(verifySelectedDeliveryHost(root,source).sha256,receipt.sha256,"Selected delivery host receipt changed");
  else assert.deepEqual(binaryEvidence(root,path),expected);
  assert.deepEqual(binaryEvidence(consumer,path),expected,"Installed selected delivery executable differs from the original");
 };
 verify();
 return {sha256:expected.sha256,receiptSha256:receipt?.sha256??null,verify};
}

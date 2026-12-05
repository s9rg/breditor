/** Actual raster decoders, Web Crypto, IndexedDB Blob persistence, native admission and reload. */
import init,* as wasm from "@breditor/collaboration/wasm";
import wasmUrl from "@breditor/collaboration/wasm-binary?url";
import {SharedRichEditor,captureSharedAssetReferences,captureSharedAssetBytes,exportSharedAssetBytesBackup,readSharedAssetBytesBackup} from "@breditor/collaboration";
import {inspectRichRaster} from "@breditor/editor";
import rootFixture from "./retained-asset-root.json";
await init({module_or_path:wasmUrl});
const equal=(a,b)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error("Selected byte acceptance mismatch");};
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
const profile=()=>wasm.SharedRichProfile.from_standard_configuration_json_v3(JSON.stringify({format:"breditor/shared-rich-profile",formatVersion:3,schema:{name:"example/browser-selected-bytes",version:1},extensions:[]}));
async function database(){return new Promise((resolve,reject)=>{const request=indexedDB.open("selected-byte-acceptance",1);request.onupgradeneeded=()=>request.result.createObjectStore("archives");request.onerror=()=>reject(request.error);request.onsuccess=()=>resolve(request.result);});}
async function store(rows){const db=await database();try{await new Promise((resolve,reject)=>{const transaction=db.transaction("archives","readwrite");for(const [index,row]of rows.entries())transaction.objectStore("archives").add(row,index);transaction.oncomplete=resolve;transaction.onabort=()=>reject(transaction.error);});}finally{db.close();}}
async function stored(){const db=await database();try{return await new Promise((resolve,reject)=>{const transaction=db.transaction("archives","readonly"),request=transaction.objectStore("archives").getAll();request.onerror=()=>reject(request.error);transaction.oncomplete=()=>resolve(request.result);transaction.onabort=()=>reject(transaction.error);});}finally{db.close();}}
async function rasterBlob(mime){
 if(mime==="image/webp"){
  // A lossless 7×5 solid image. Browsers may decode WebP without offering a canvas encoder.
  const bytes=Uint8Array.from(atob("UklGRh4AAABXRUJQVlA4TBEAAAAvBgABAAfQzY4Ur/+BiOh/AAA="),character=>character.charCodeAt(0));
  return new Blob([bytes],{type:mime});
 }
 const canvas=document.createElement("canvas");
 canvas.width=7;canvas.height=5;
 const context=canvas.getContext("2d");
 context.fillStyle="#239b78";
 context.fillRect(0,0,7,5);
 const blob=await new Promise(resolve=>canvas.toBlob(resolve,mime));
 if(blob?.type!==mime)throw Error(`Canvas returned ${blob?.type??"no image"} for ${mime}`);
 return blob;
}
async function read(row){const file=await readSharedAssetBytesBackup(row.file),p=profile();let core,source;try{equal(file.metadata(),row.metadata);equal(file.records()[0].json,row.checkpoint);core=new SharedRichEditor(p.restore("room",file.records()[0].json));source=captureSharedAssetReferences({core});file.verifySource(source);equal(core.checkpointJson(),row.checkpoint);let rendered=0;for(const binding of file.metadata().bindings){const image=new Image();image.src=file.resolve(binding.asset,binding.generation);await image.decode();equal([image.naturalWidth,image.naturalHeight],[7,5]);rendered++;}const url=file.resolve(file.metadata().bindings[0].asset,file.metadata().bindings[0].generation);file.dispose();let revoked=false;try{await fetch(url);}catch{revoked=true;}equal(revoked,true);return{rendered,sourceVerifications:1,urlRevocations:1};}finally{file.dispose();source?.dispose();core?.dispose();p.free();}}
globalThis.selectedByteExample={
 async run(){const rows=[];for(const mime of ["image/png","image/jpeg","image/webp"]){const blob=await rasterBlob(mime);const raster=await inspectRichRaster(blob);equal([raster.width,raster.height],[7,5]);const p=profile();let core,source,capture;try{const descriptor=JSON.parse(p.descriptor_json()),root=structuredClone(rootFixture);const visit=node=>{if(node.type==="breditor/image")node.properties["breditor/asset-id"]=raster.asset;for(const child of node.children??[])visit(child);};visit(root);core=new SharedRichEditor(p.create(JSON.stringify({format:"breditor/document",formatVersion:2,schema:descriptor.schema,schemaFingerprint:descriptor.schemaFingerprint,root:canonical(root)}),"101"));for(const generation of ["g1","g2"])core.dispatch({commands:[{kind:"replace_image",data:{block:"image-block",asset:"browser-opaque",generation}}]});core.undo();source=captureSharedAssetReferences({core});const outcome=await captureSharedAssetBytes({source,resolveAsset:async reference=>({...reference,identity:reference.asset===raster.asset?"content-addressed":"host-verified",blob,check(){}})});equal(outcome.kind,"ready");capture=outcome.capture;equal(capture.metadata().bindings.length,3);equal(capture.metadata().assets.length,1);const file=await exportSharedAssetBytesBackup(capture);rows.push({file,metadata:capture.metadata(),checkpoint:core.checkpointJson()});}finally{capture?.dispose();source?.dispose();core?.dispose();p.free();}}
  const results=[];for(const row of rows)results.push(await read(row));await store(rows);return{passed:true,files:rows.length,mimes:rows.map(row=>row.metadata.assets[0].mime),rendered:results.reduce((n,row)=>n+row.rendered,0),sourceVerifications:results.length,urlRevocations:results.length};
 },
 async reopen(){const rows=await stored();equal(rows.length,3);const results=[];for(const row of rows)results.push(await read(row));return{passed:true,files:rows.length,rendered:results.reduce((n,row)=>n+row.rendered,0),sourceVerifications:results.length,urlRevocations:results.length};}
};

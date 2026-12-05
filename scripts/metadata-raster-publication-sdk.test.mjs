import test from "node:test";
import assert from "node:assert/strict";
import {RelayChannel} from "../packages/breditor-collaboration/dist/relay/channel.js";
import {VersionCatalogHttp} from "../packages/breditor-collaboration/dist/versions/http.js";

const endpoint="ws://127.0.0.1:4187/ws";
const asset=n=>"sha256:"+n.toString(16).padStart(64,"0");
const rejection=assets=>({kind:"error",code:"group_rejected",reason:"asset_bytes_required",assets});

test("a suggestion raster refusal is request-scoped on the author socket",async t=>{
 const original=globalThis.WebSocket;
 t.after(()=>{globalThis.WebSocket=original;});
 globalThis.WebSocket=class extends EventTarget{
  bufferedAmount=0;
  constructor(){super();queueMicrotask(()=>this.dispatchEvent(new Event("open")));}
  send(raw){
   const envelope=JSON.parse(raw);
   const result=envelope.request.kind==="suggestionPublish"?rejection([asset(1)]):{kind:"catchup"};
   queueMicrotask(()=>this.dispatchEvent(new MessageEvent("message",{
    data:JSON.stringify({format:"breditor/relay",formatVersion:1,id:envelope.id,result}),
   })));
  }
  close(){}
 };
 let closed;
 const relay=await RelayChannel.openSuggestions(endpoint,1000,()=>{},error=>{closed=error;},"original");
 try{
  await assert.rejects(relay.request({kind:"suggestionPublish"}),error=>{
   assert.equal(error.code,"asset_bytes_required");
   assert.deepEqual(error.requiredAssets,[asset(1)]);
   assert.ok(Object.isFrozen(error.requiredAssets));
   return true;
  });
  assert.equal(closed,undefined);
  assert.deepEqual(await relay.request({kind:"sync"}),{kind:"catchup"});
 }finally{relay.close();}
});

test("version HTTP preserves the full bounded missing set and refuses duplicate IDs",async t=>{
 const original=globalThis.fetch;
 t.after(()=>{globalThis.fetch=original;});
 const expected=Array.from({length:1024},(_,i)=>asset(i+1));
 let assets=expected;
 globalThis.fetch=async()=>new Response(JSON.stringify(rejection(assets)),{status:409});
 const http=new VersionCatalogHttp({
  endpoint,principal:"owner",room:"room",binding:"c".repeat(64),getToken:()=>"a".repeat(64),
 });
 const signal=new AbortController().signal;
 try{
  await assert.rejects(http.publish("{}",signal),error=>{
   assert.equal(error.code,"asset_bytes_required");
   assert.deepEqual(error.requiredAssets,expected);
   return true;
  });
  assets=[asset(1),asset(1)];
  await assert.rejects(http.publish("{}",signal),{code:"protocol_error"});
 }finally{http.dispose();}
});

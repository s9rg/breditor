import {afterEach,describe,expect,it,vi} from "vitest";
import {SharedRootSetManifestClient,rootSetManifest} from "../../breditor-collaboration/src/root_set_manifest.js";
import {RelayChannel} from "../../breditor-collaboration/src/relay/channel.js";
import {SharedRelayError} from "../../breditor-collaboration/src/relay/validation.js";

type Value=Record<string,unknown>;
const descriptor={format:"breditor/relay-root-set-manifest",formatVersion:1,set:"report",binding:"b".repeat(64)};
const row=(root:string,added:string,extra:Value={})=>({root,added,attributes:{},...extra});
const manifest=(roots:Value[],detached:Value[]=[],revision="9")=>({descriptor,revision,roots,detached});
const options={endpoint:"ws://127.0.0.1:49786/rooms/set/ws",principal:"alice",getToken:()=>"b".repeat(64),autoConnect:false,reconnectMinimumMs:50,reconnectMaximumMs:50};

/** A fake relay holding one manifest, answering the client's requests as the relay does. */
function relay(initial:Value|null,canEdit=true){
 let state=initial,event:(value:Value)=>void=()=>{},close:(error:SharedRelayError)=>void=()=>{};
 const request=vi.fn(async(value:Value):Promise<Value>=>{
  if(value["kind"]==="authenticate")return{kind:"authenticated",capabilities:value["capabilities"],rootSetManifest:state&&{manifest:state,canEdit}};
  if(value["kind"]==="rootSetManifestRead")return{kind:"rootSetManifest",state:state&&{manifest:state,canEdit}};
  if(value["kind"]==="rootSetManifestApply"){if((value["operation"] as Value)["kind"]!=="add")return{kind:"rootSetManifestAdmission",admission:{applied:false,manifest:state}};const next=manifest([...(state!["roots"] as Value[]),row(String((value["operation"] as Value)["root"]),"10")],[],"10");state=next;return{kind:"rootSetManifestAdmission",admission:{applied:true,manifest:next}};}
  throw new SharedRelayError("invalid_request");
 });
 const open=vi.spyOn(RelayChannel,"openRootSetManifest").mockImplementation(async(_url,_timeout,onEvent,onClose)=>{event=onEvent;close=onClose;return{request,close:vi.fn()} as unknown as RelayChannel;});
 return{request,open,push:(value:unknown)=>event({kind:"rootSetManifestChanged",state:value}),close:(code:string)=>close(new SharedRelayError(code)),set:(value:Value)=>{state=value;}};
}
afterEach(()=>{vi.restoreAllMocks();vi.useRealTimers();});

describe("shared root-set manifest client",()=>{
 it("negotiates rootSetManifestV1, adopts the manifest and follows pushes",async()=>{
  const r=relay(manifest([row("header","3",{label:"Header"}),row("body","4")]));
  const client=new SharedRootSetManifestClient({...options,writerTransport:"atomic-v2"});const seen=vi.fn();client.subscribe(seen);
  try{
   await client.connect();
   expect(r.request.mock.calls[0]?.[0]["capabilities"]).toEqual(["writerTransportV2","rootSetManifestV1"]);
   expect(client.state()).toMatchObject({status:"ready",canEdit:true,error:null});
   expect(client.state().manifest?.roots.map(x=>x.root)).toEqual(["header","body"]);
   r.push({manifest:manifest([row("body","4")],[row("header","3")],"11"),canEdit:false});
   expect(client.state().manifest?.detached[0]?.root).toBe("header");expect(client.state().canEdit).toBe(false);
   await vi.waitFor(()=>expect(seen).toHaveBeenCalled());
  }finally{client.dispose();}
  expect(client.state().status).toBe("closed");
 });
 it("sends operations with the binding and the add it observed, and appends by default",async()=>{
  const r=relay(manifest([row("header","3"),row("body","4")]));const client=new SharedRootSetManifestClient(options);
  try{
   const admission=await client.add("footer",{label:"Footer"});
   expect(admission.applied).toBe(true);
   const sent=r.request.mock.calls.at(-1)?.[0];expect(sent).toEqual({kind:"rootSetManifestApply",binding:descriptor.binding,operation:{kind:"add",root:"footer",label:"Footer",after:"body"}});
   await client.remove("body");expect(r.request.mock.calls.at(-1)?.[0]["operation"]).toEqual({kind:"remove",root:"body",observed:"4"});
   await expect(client.remove("nobody")).rejects.toThrow("root_set_manifest_unknown_root");
   await client.move("header",null);expect(r.request.mock.calls.at(-1)?.[0]["operation"]).toEqual({kind:"move",root:"header",after:null});
   await client.setAttributes("header",{label:null,attributes:{tone:"warm",old:null}});
   expect(r.request.mock.calls.at(-1)?.[0]["operation"]).toEqual({kind:"setAttributes",root:"header",label:null,attributes:{tone:"warm",old:null}});
  }finally{client.dispose();}
 });
 it("reports a room without a manifest and lets the owner enable it",async()=>{
  const r=relay(null);const client=new SharedRootSetManifestClient(options);
  try{
   await client.connect();expect(client.state()).toMatchObject({status:"ready",manifest:null,canEdit:null});
   await expect(client.add("header")).rejects.toThrow("root_set_manifest_not_enabled");
   r.request.mockImplementationOnce(async()=>({kind:"rootSetManifest",state:{manifest:manifest([],[],"2"),canEdit:true}}));
   expect((await client.enable("report")).set).toBe("report");
   await expect(client.enable("bad id")).rejects.toThrow("protocol_error");
  }finally{client.dispose();}
 });
 it("refuses malformed, oversized or duplicated manifests as protocol errors",()=>{
  const good=manifest([row("a","1")]);expect(rootSetManifest(good).roots).toHaveLength(1);
  for(const bad of [
   {...good,descriptor:{...descriptor,formatVersion:2}},
   manifest([row("1a","1")]),
   manifest([row("a","01")]),
   manifest([row("a","1",{label:"x".repeat(257)})]),
   manifest([row("a","1",{label:"line\nbreak"})]),
   manifest([row("a","1",{attributes:Object.fromEntries(Array.from({length:33},(_,i)=>[`k${i}`,"v"]))})]),
   manifest([row("a","1",{attributes:{k:"v".repeat(1025)}})]),
   manifest([row("a","1")],[row("a","2")]),
   manifest(Array.from({length:65},(_,i)=>row(`r${i}`,"1"))),
   manifest([row("a","1",{writer:"forged"})]),
  ])expect(()=>rootSetManifest(bad)).toThrow("protocol_error");
 });
 it("retries transient losses but reports an older relay that closes the handshake as unsupported",async()=>{
  vi.useFakeTimers();const r=relay(manifest([]));const client=new SharedRootSetManifestClient(options);
  try{
   await client.connect();r.close("connection_lost");expect(client.state().status).toBe("offline");
   await vi.advanceTimersByTimeAsync(60);expect(client.state().status).toBe("ready");expect(r.open).toHaveBeenCalledTimes(2);
   // An older relay drops a handshake with an unknown capability without answering.
   r.request.mockImplementation(async(value:Value)=>{if(value["kind"]==="authenticate"){queueMicrotask(()=>r.close("connection_lost"));return new Promise<Value>(()=>{});}throw new SharedRelayError("invalid_request");});
   r.close("connection_lost");await vi.advanceTimersByTimeAsync(60);await vi.advanceTimersByTimeAsync(200);
   expect(client.state()).toMatchObject({status:"unsupported",error:"root_set_manifest_unsupported"});
   const opened=r.open.mock.calls.length;await vi.advanceTimersByTimeAsync(1000);expect(r.open.mock.calls.length).toBe(opened);
  }finally{client.dispose();}
 });
 it("stops on a permission refusal and on a capability the relay did not confirm",async()=>{
  const r=relay(manifest([]));r.request.mockImplementationOnce(async()=>{throw new SharedRelayError("permission_denied");});
  const client=new SharedRootSetManifestClient(options);
  try{await expect(client.connect()).rejects.toThrow("permission_denied");expect(client.state().status).toBe("denied");}finally{client.dispose();}
  r.request.mockImplementationOnce(async()=>({kind:"authenticated",capabilities:[]}));const other=new SharedRootSetManifestClient(options);
  try{await expect(other.connect()).rejects.toThrow("protocol_error");expect(other.state().status).toBe("failed");}finally{other.dispose();}
 });
 it("the manifest channel admits only its own push family",async()=>{
  const sockets:EventTarget[]=[];class Socket extends EventTarget{bufferedAmount=0;constructor(_url:string){super();sockets.push(this);queueMicrotask(()=>this.dispatchEvent(new Event("open")));}send(){}close(){}}
  vi.stubGlobal("WebSocket",Socket);
  try{
   for(const manifestChannel of [true,false]){
    const event=vi.fn(),closed=vi.fn(),channel=await(manifestChannel?RelayChannel.openRootSetManifest:RelayChannel.open)(options.endpoint,1000,event,closed),socket=sockets.at(-1)!;
    socket.dispatchEvent(new MessageEvent("message",{data:JSON.stringify({format:"breditor/relay",formatVersion:1,id:null,result:{kind:"rootSetManifestChanged",state:null}})}));
    try{if(manifestChannel){expect(event).toHaveBeenCalledOnce();expect(closed).not.toHaveBeenCalled();}else{expect(event).not.toHaveBeenCalled();expect(closed).toHaveBeenCalledWith(expect.objectContaining({code:"protocol_error"}));}}finally{channel.close();}
   }
  }finally{vi.unstubAllGlobals();}
 });
});

/** Client of the relay's root-set manifest (`rootSetManifestV1`, docs/ROOT_SET_MANIFEST.md).
 *
 * One room of a shared multi-root set hosts the manifest: live roots in order, detached roots,
 * labels and attributes. This client keeps a validated copy, applies operations through the
 * relay (which serializes them: add-wins membership, last-writer-wins order and metadata) and
 * follows pushes. It owns no document, writer or history; mounting each root's room is the host's. */
import {RelayChannel} from "./relay/channel.js";
import {accountToken} from "./relay/registration.js";
import {SharedRelayError,object,string,decimal,timeout,transportVersion} from "./relay/validation.js";

/** One root as the relay reports it. */
export interface SharedRootSetManifestRoot {
 readonly root:string;
 /** Log sequence of the add that made the root live; `remove` must name it. */
 readonly added:string;
 readonly label?:string;
 readonly attributes:Readonly<Record<string,string>>;
}
/** Whole manifest after the relay's latest change. */
export interface SharedRootSetManifest {
 readonly set:string;
 readonly binding:string;
 /** Log sequence of the last change. */
 readonly revision:string;
 /** Live roots in set order. */
 readonly roots:readonly SharedRootSetManifestRoot[];
 /** Removed roots, whose rooms are retained. */
 readonly detached:readonly SharedRootSetManifestRoot[];
}
/** One manifest change. `after` omitted or `null` places a root first; an anchor that is not live places it last. */
export type SharedRootSetManifestOperation=
 |{readonly kind:"add";readonly root:string;readonly label?:string;readonly attributes?:Readonly<Record<string,string>>;readonly after?:string|null}
 |{readonly kind:"remove";readonly root:string;readonly observed:string}
 |{readonly kind:"move";readonly root:string;readonly after?:string|null}
 |{readonly kind:"setAttributes";readonly root:string;readonly label?:string|null;readonly attributes?:Readonly<Record<string,string|null>>};
export type SharedRootSetManifestStatus="offline"|"connecting"|"ready"|"failed"|"denied"|"unsupported"|"closed";
export interface SharedRootSetManifestState {
 readonly status:SharedRootSetManifestStatus;
 /** `null` until connected, and while the room hosts no manifest. */
 readonly manifest:SharedRootSetManifest|null;
 /** Whether the current account may change it; `null` when unknown or there is no manifest. */
 readonly canEdit:boolean|null;
 readonly error:string|null;
}
export interface SharedRootSetManifestAdmission {
 /** `false` when the operation was a repeat or made moot by a concurrent change; nothing was recorded. */
 readonly applied:boolean;
 readonly manifest:SharedRootSetManifest;
}
export interface SharedRootSetManifestOptions {
 /** WebSocket endpoint of the room that hosts the manifest. */
 readonly endpoint:string;
 readonly principal:string;
 readonly getToken:(signal:AbortSignal)=>string|Promise<string>;
 /** Must match the hosting room's writer transport. */
 readonly writerTransport?:"atomic-v2";
 readonly requestTimeoutMs?:number;
 readonly reconnectMinimumMs?:number;
 readonly reconnectMaximumMs?:number;
 /** Connect on construction (default `true`). */
 readonly autoConnect?:boolean;
}

const ID=/^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const transient=new Set(["connection_lost","connection_timeout","request_timeout","storage_unavailable"]);
const bytes=(value:string)=>new TextEncoder().encode(value).length;
function id(value:unknown):string{const s=string(value,64);if(!ID.test(s))throw new SharedRelayError("protocol_error");return s;}
function text(value:unknown,max:number):string{const s=string(value,max);if(bytes(s)>max||/\p{Cc}/u.test(s))throw new SharedRelayError("protocol_error");return s;}
function root(value:unknown):SharedRootSetManifestRoot{
 const o=object(value),attributes=object(o["attributes"]),keys=Object.keys(attributes);
 if(Object.keys(o).some(k=>!["root","added","label","attributes"].includes(k))||keys.length>32)throw new SharedRelayError("protocol_error");
 const copy:Record<string,string>={};for(const key of keys)copy[id(key)]=text(attributes[key],1024);
 return Object.freeze({root:id(o["root"]),added:decimal(o["added"]),...(o["label"]===undefined?{}:{label:text(o["label"],256)}),attributes:Object.freeze(copy)});
}
/** Strict, bounded copy of a relay manifest. */
export function rootSetManifest(value:unknown):SharedRootSetManifest{
 const o=object(value),d=object(o["descriptor"]);
 if(d["format"]!=="breditor/relay-root-set-manifest"||d["formatVersion"]!==1||!Array.isArray(o["roots"])||!Array.isArray(o["detached"])||o["roots"].length>64||o["roots"].length+o["detached"].length>256)throw new SharedRelayError("protocol_error");
 const roots=o["roots"].map(root),detached=o["detached"].map(root),seen=new Set([...roots,...detached].map(r=>r.root));
 if(seen.size!==roots.length+detached.length)throw new SharedRelayError("protocol_error");
 return Object.freeze({set:id(d["set"]),binding:string(d["binding"],128),revision:decimal(o["revision"]),roots:Object.freeze(roots),detached:Object.freeze(detached)});
}
function manifestState(value:unknown):{manifest:SharedRootSetManifest|null;canEdit:boolean|null}{
 if(value===null)return{manifest:null,canEdit:null};const o=object(value);
 if(typeof o["canEdit"]!=="boolean")throw new SharedRelayError("protocol_error");
 return{manifest:rootSetManifest(o["manifest"]),canEdit:o["canEdit"]};
}

/** Follows and changes one hosted root-set manifest over its own negotiated socket. */
export class SharedRootSetManifestClient {
 readonly #options:SharedRootSetManifestOptions;readonly #milliseconds:number;readonly #minimum:number;readonly #maximum:number;
 #channel:RelayChannel|undefined;#abort:AbortController|undefined;#connecting:Promise<void>|undefined;#retry:ReturnType<typeof setTimeout>|undefined;
 #epoch=0;#attempts=0;#closedDuringHandshake=0;#wanted=false;#closed=false;#notifying=false;
 #status:SharedRootSetManifestStatus="offline";#manifest:SharedRootSetManifest|null=null;#canEdit:boolean|null=null;#error:string|null=null;
 #listeners=new Set<()=>void>();
 constructor(options:SharedRootSetManifestOptions){
  this.#options=options;transportVersion(options.writerTransport);this.#milliseconds=timeout(options.requestTimeoutMs);
  this.#minimum=options.reconnectMinimumMs??500;this.#maximum=options.reconnectMaximumMs??30000;
  if(!Number.isInteger(this.#minimum)||!Number.isInteger(this.#maximum)||this.#minimum<50||this.#minimum>this.#maximum||this.#maximum>30000)throw new SharedRelayError("reconnect_limits");
  this.#wanted=options.autoConnect!==false;if(this.#wanted)queueMicrotask(()=>{if(this.#wanted&&!this.#closed)void this.connect().catch(()=>{});});
 }
 state():SharedRootSetManifestState{return Object.freeze({status:this.#closed?"closed":this.#status,manifest:this.#manifest,canEdit:this.#canEdit,error:this.#error});}
 subscribe(listener:()=>void):()=>void{this.#listeners.add(listener);return()=>this.#listeners.delete(listener);}
 #notify():void{if(this.#notifying)return;this.#notifying=true;queueMicrotask(()=>{this.#notifying=false;for(const listener of [...this.#listeners])try{listener();}catch{/* Listeners do not own this client. */}});}
 #active(epoch:number):boolean{return !this.#closed&&this.#epoch===epoch;}
 #adopt(value:unknown):void{const next=manifestState(value);this.#manifest=next.manifest;this.#canEdit=next.canEdit;this.#notify();}
 #stop():void{this.#epoch++;this.#connecting=undefined;this.#abort?.abort();this.#abort=undefined;const channel=this.#channel;this.#channel=undefined;channel?.close();}
 #fail(error:SharedRelayError,epoch:number,handshake=false):void{
  if(!this.#active(epoch))return;this.#stop();
  // An older relay closes a handshake that offers an unknown capability without answering.
  // Twice in a row is treated as "unsupported"; membership is never guessed.
  const unsupported=handshake&&error.code==="connection_lost"&&++this.#closedDuringHandshake>=2;
  const retry=this.#wanted&&!unsupported&&transient.has(error.code);
  this.#error=unsupported?"root_set_manifest_unsupported":error.code;
  this.#status=unsupported?"unsupported":retry?"offline":error.code==="permission_denied"||error.code==="token_unavailable"?"denied":"failed";
  this.#wanted=retry;this.#notify();
  if(retry){const delay=Math.min(this.#maximum,this.#minimum*2**Math.min(this.#attempts++,10));this.#retry=setTimeout(()=>{this.#retry=undefined;if(this.#wanted&&!this.#closed)void this.connect().catch(()=>{});},delay);}
 }
 #event(value:Record<string,unknown>,epoch:number):void{
  if(!this.#active(epoch))return;
  try{if(value["kind"]==="error"){this.#fail(new SharedRelayError(string(value["code"],64)),epoch);return;}if(value["kind"]==="rootSetManifestChanged")this.#adopt(value["state"]);/* Document catchups for the hosting room are not this client's. */}
  catch{this.#fail(new SharedRelayError("protocol_error"),epoch);}
 }
 /** Open the socket, authenticate with `rootSetManifestV1` and adopt the current manifest. */
 async connect():Promise<void>{
  if(this.#closed)throw new SharedRelayError("closed");if(this.#status==="ready")return;if(this.#connecting)return this.#connecting;
  clearTimeout(this.#retry);this.#retry=undefined;this.#wanted=true;this.#error=null;this.#status="connecting";this.#notify();
  const epoch=++this.#epoch,abort=new AbortController();this.#abort=abort;let handshake=false;
  const work=(async()=>{
   const options=this.#options,token=await accountToken(options.getToken,abort.signal,this.#milliseconds);
   const channel=await RelayChannel.openRootSetManifest(options.endpoint,this.#milliseconds,value=>this.#event(value,epoch),error=>this.#fail(error,epoch,handshake),abort.signal);
   if(!this.#active(epoch)){channel.close();throw new SharedRelayError("disconnected");}this.#channel=channel;
   const capabilities=[...(transportVersion(options.writerTransport)===2?["writerTransportV2"]:[]),"rootSetManifestV1"];handshake=true;
   const auth=await channel.request({kind:"authenticate",principal:options.principal,token,capabilities});handshake=false;
   if(auth["kind"]!=="authenticated"||JSON.stringify(auth["capabilities"])!==JSON.stringify(capabilities)||!("rootSetManifest" in auth))throw new SharedRelayError("protocol_error");
   if(!this.#active(epoch))throw new SharedRelayError("disconnected");
   this.#adopt(auth["rootSetManifest"]);this.#status="ready";this.#attempts=0;this.#closedDuringHandshake=0;this.#notify();
  })().catch(error=>{const failure=error instanceof SharedRelayError?error:new SharedRelayError("protocol_error");this.#fail(failure,epoch,handshake);throw failure;});
  this.#connecting=work;try{await work;}finally{if(this.#connecting===work)this.#connecting=undefined;}
 }
 async #request(request:Record<string,unknown>,kind:string):Promise<Record<string,unknown>>{
  if(this.#closed)throw new SharedRelayError("closed");if(this.#status!=="ready")await this.connect();
  const channel=this.#channel;if(!channel)throw new SharedRelayError("disconnected");
  const response=await channel.request(request);if(response["kind"]!==kind)throw new SharedRelayError("protocol_error");return response;
 }
 /** Owner only: host the manifest of `set` in this room (once; repeating the same set is harmless). */
 async enable(set:string):Promise<SharedRootSetManifest>{
  id(set);const response=await this.#request({kind:"rootSetManifestEnable",set},"rootSetManifest");this.#adopt(response["state"]);
  if(!this.#manifest)throw new SharedRelayError("protocol_error");return this.#manifest;
 }
 /** Re-read the manifest (pushes normally keep it current). */
 async read():Promise<SharedRootSetManifest|null>{const response=await this.#request({kind:"rootSetManifestRead"},"rootSetManifest");this.#adopt(response["state"]);return this.#manifest;}
 /** Apply one operation against the current manifest's binding. */
 async apply(operation:SharedRootSetManifestOperation):Promise<SharedRootSetManifestAdmission>{
  if(this.#status!=="ready")await this.connect();const manifest=this.#manifest;if(!manifest)throw new SharedRelayError("root_set_manifest_not_enabled");
  const response=await this.#request({kind:"rootSetManifestApply",binding:manifest.binding,operation},"rootSetManifestAdmission");
  const admission=object(response["admission"]);if(typeof admission["applied"]!=="boolean")throw new SharedRelayError("protocol_error");
  const next=rootSetManifest(admission["manifest"]);this.#manifest=next;this.#notify();return Object.freeze({applied:admission["applied"],manifest:next});
 }
 /** Add (or re-attach) a root; with no `after` it is appended after the current last live root. */
 async add(root:string,options:{label?:string;attributes?:Readonly<Record<string,string>>;after?:string|null}={}):Promise<SharedRootSetManifestAdmission>{
  if(this.#status!=="ready")await this.connect();
  const after=options.after!==undefined?options.after:this.#manifest?.roots.at(-1)?.root??null;
  return await this.apply({kind:"add",root,...(options.label===undefined?{}:{label:options.label}),...(options.attributes?{attributes:options.attributes}:{}),after});
 }
 /** Remove the add of `root` this client currently sees; a newer concurrent add wins. */
 async remove(root:string):Promise<SharedRootSetManifestAdmission>{
  if(this.#status!=="ready")await this.connect();
  const row=this.#manifest?.roots.find(r=>r.root===root);if(!row)throw new SharedRelayError("root_set_manifest_unknown_root");
  return await this.apply({kind:"remove",root,observed:row.added});
 }
 move(root:string,after:string|null):Promise<SharedRootSetManifestAdmission>{return this.apply({kind:"move",root,after});}
 setAttributes(root:string,change:{label?:string|null;attributes?:Readonly<Record<string,string|null>>}):Promise<SharedRootSetManifestAdmission>{return this.apply({kind:"setAttributes",root,...change});}
 disconnect():void{if(this.#closed)return;this.#wanted=false;clearTimeout(this.#retry);this.#retry=undefined;this.#stop();this.#status="offline";this.#error=null;this.#notify();}
 dispose():void{if(this.#closed)return;this.disconnect();this.#closed=true;this.#notify();this.#listeners.clear();}
}

import {beforeEach,describe,expect,it,vi} from "vitest";
// A fake durable world for the shared watchdog. The persistent session follows SharedPersistentSession's
// contract: every publication stages an exact journal capture synchronously, writes commit asynchronously,
// one writer lease per (room, writer), and discardAndClose() releases the lease even when the native free
// of a trapped owner fails. A test-only fault hook (`world.armed`) makes the next native call trap with a
// Wasm RuntimeError and leaves the owner poisoned, like a Rust object whose borrow was cut short.
// The reference relay models the writer transport: on (re)connect it reads the server's acknowledged
// end for this writer and submits the journal's later groups after `persistLocal` (session flush).
interface Op {writer:string;counter:number;text:string}
type Listener=(event:{source:"local"|"remote";view:{revision:string;causalVersion:string;selection:null}})=>void;
function deferred<T=void>(){let resolve!:(value:T)=>void,reject!:(error:unknown)=>void;const promise=new Promise<T>((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};}
const {SharedEditorError}=vi.hoisted(()=>({SharedEditorError:class SharedEditorError extends Error {constructor(readonly code:string,message=code){super(message);this.name="SharedEditorError";}}}));
const world=vi.hoisted(()=>({
 journals:new Map<string,string>(),leases:new Set<string>(),armed:false,
 gate:undefined as undefined|{promise:Promise<void>},failWrites:0,
 sessions:[] as FakeSessionShape[],doms:[] as FakeDomShape[],runtime:undefined as undefined|(()=>Promise<unknown>),
 mountError:undefined as unknown,
 relays:[] as WatchdogRelayShape[],trace:[] as string[],
}));
interface WatchdogRelayShape {core:FakeCoreShape;options:Record<string,unknown>;disposed:boolean;sync():Promise<void>;dispose():void}
interface FakeSessionShape {core:FakeCoreShape;closed:boolean}
interface FakeCoreShape {ops:Op[];poisoned:boolean;retired:boolean;writer:string;type(text:string):void;ownOpsAfter(counter:number):Op[]}
interface FakeDomShape {surface:HTMLDivElement;core:FakeCoreShape;options:Record<string,unknown>;input(text:string):void;dispose:ReturnType<typeof vi.fn>}
const trapped="attempted to take ownership of Rust value while it was borrowed";
class FakeCore implements FakeCoreShape {
 poisoned=false;retired=false;#revision=0;#listeners=new Set<Listener>();
 constructor(readonly writer:string,public ops:Op[]){}
 #guard():void{
  if(this.poisoned)throw Error("recursive use of an object detected which would lead to unsafe aliasing in rust");
  if(world.armed){world.armed=false;this.poisoned=true;throw new WebAssembly.RuntimeError("unreachable");}
 }
 view(){return {revision:`r${this.#revision}`,causalVersion:String(this.ops.length),selection:null,rangeEditing:"original",historyGrouping:undefined};}
 checkpointJson():string{this.#guard();return JSON.stringify(this.ops);}
 subscribe(listener:Listener):()=>void{this.#listeners.add(listener);return()=>this.#listeners.delete(listener);}
 searchHistoryPolicy(){return null;}
 setReadOnly=vi.fn();
 #restrictedPolicy:{editable:readonly string[]}|null=null;
 restrictedEditingPolicy(){return this.#restrictedPolicy;}
 setRestrictedEditing=vi.fn((policy:{editable:readonly string[]}|null,_revision?:string)=>{
  this.#restrictedPolicy=policy===null?null:{editable:[...policy.editable]};
  return true;
 });
 retire():void{this.retired=true;world.trace.push("core retired");}
 type(text:string):void{
  this.#guard();if(this.retired)throw new SharedEditorError("retired");
  const counter=this.ops.filter(op=>op.writer===this.writer).length+1;this.ops.push({writer:this.writer,counter,text});this.#revision++;
  for(const listener of [...this.#listeners])listener({source:"local",view:this.view()});
 }
 ownOpsAfter(counter:number):Op[]{this.#guard();return this.ops.filter(op=>op.writer===this.writer&&op.counter>counter);}
 dispose():void{if(this.poisoned)throw Error(trapped);}
}
interface SessionOptions {database:string;room:string;writer:string;editor?:{initialRestrictedEditing?:{editable:readonly string[]}};create():unknown;restore():unknown;onState?:(state:unknown)=>void;onError?:(error:unknown)=>void}
class FakeSession implements FakeSessionShape {
 closed=false;recovered:boolean;#pending:{json:string;revision:string}|undefined;#running:Promise<void>|undefined;#failure:unknown;#savedRevision:string|null=null;#released:Promise<void>|undefined;
 #unsubscribe:()=>void;
 constructor(readonly core:FakeCore,readonly key:string,readonly lease:string,readonly options:SessionOptions,recovered:boolean){
  this.recovered=recovered;this.#unsubscribe=core.subscribe(()=>{try{this.save();}catch(error){this.#failure=error;this.#report(error);this.#notify();}});
 }
 static async open(options:SessionOptions):Promise<FakeSession>{
  const lease=`${options.room}|${options.writer}`,key=`${options.database}|${lease}`;
  if(world.leases.has(lease))throw new SharedEditorError("writer_in_use");
  world.leases.add(lease);
  try{
   const stored=world.journals.get(key);let core:FakeCore;
   if(stored!==undefined){options.restore();core=new FakeCore(options.writer,JSON.parse(stored) as Op[]);}
   else{options.create();core=new FakeCore(options.writer,[]);}
   if(options.editor?.initialRestrictedEditing)core.setRestrictedEditing(options.editor.initialRestrictedEditing);
   const session=new FakeSession(core,key,lease,options,stored!==undefined);world.sessions.push(session);
   session.save();await session.flush();return session;
  }catch(error){world.leases.delete(lease);throw error;}
 }
 #report(error:unknown):void{try{this.options.onError?.(error);}catch{/* reporting */}}
 #notify():void{try{this.options.onState?.(this.state());}catch{/* reporting */}}
 state(){return {status:this.closed?"closed":this.#failure?"failed":this.#pending||this.#running?"pending":"saved",revision:this.#savedRevision,error:this.#failure?"failure":null};}
 save():void{
  if(this.closed)throw new SharedEditorError("session_closed");
  const json=this.core.checkpointJson(),revision=this.core.view().revision;
  this.#pending={json,revision};this.#failure=undefined;this.#notify();this.#start();
 }
 #start():void{
  if(this.#running||this.closed||!this.#pending)return;
  this.#running=this.#drain().catch(error=>{this.#failure=error;this.#report(error);}).finally(()=>{this.#running=undefined;if(this.closed)return;this.#notify();if(!this.#failure)this.#start();});
 }
 async #drain():Promise<void>{
  while(this.#pending){
   const next=this.#pending;this.#pending=undefined;
   await Promise.resolve();if(world.gate)await world.gate.promise;
   if(world.failWrites>0){world.failWrites--;this.#pending??=next;throw new DOMException("Storage is full","QuotaExceededError");}
   world.journals.set(this.key,next.json);this.#savedRevision=next.revision;
  }
 }
 async flush():Promise<void>{while(this.#running){await this.#running;if(this.#failure)throw this.#failure;}if(this.#failure)throw this.#failure;}
 async retry():Promise<void>{this.save();await this.flush();}
 async close():Promise<void>{this.core.retire();this.save();await this.flush();await this.discardAndClose();}
 discardAndClose():Promise<void>{
  if(this.closed)return this.#released??Promise.resolve();this.closed=true;this.#unsubscribe();
  let freeFailure:{error:unknown}|undefined;try{this.core.dispose();}catch(error){freeFailure={error};}
  this.#pending=undefined;
  this.#released=(this.#running??Promise.resolve()).then(()=>{world.leases.delete(this.lease);});this.#notify();
  return freeFailure?this.#released.then(()=>{throw freeFailure.error;}):this.#released;
 }
}
class WatchdogRelay implements WatchdogRelayShape {
 disposed=false;
 constructor(readonly core:FakeCoreShape,readonly options:Record<string,unknown>){world.relays.push(this);}
 /** Reconnect reconciliation: persistLocal, read the room's acknowledged end, submit later journal groups. */
 async sync():Promise<void>{
  if(this.disposed)return;await (this.options["persistLocal"] as ()=>Promise<void>)();if(this.disposed)return;
  const server=this.options["server"] as {through(writer:string):number;submit(op:Op):void};
  for(const op of this.core.ownOpsAfter(server.through(this.core.writer)))server.submit(op);
 }
 dispose():void{this.disposed=true;world.trace.push("relay disposed");}
}
function mount(host:HTMLElement,options:Record<string,unknown>&{core:FakeCore}):unknown{
 const surface=document.createElement("div");surface.tabIndex=0;host.dataset["breditorShared"]="";host.replaceChildren(surface);
 const core=options.core,report=(error:unknown)=>(options["onError"] as ((e:unknown)=>void)|undefined)?.(error);
 const dom={surface,toolbar:document.createElement("div"),status:document.createElement("p"),core,options,
  // The controller's input path: a throw is reported through onError, never to the caller.
  input(text:string){try{core.type(text);}catch(error){report(error);}},
  execute(request:{text:string}){core.type(request.text);},
  focus:vi.fn(()=>surface.focus()),setReadOnly:vi.fn(()=>true),setRestrictedEditing:core.setRestrictedEditing,setPlaceholderLabel:vi.fn(),
  dispose:vi.fn(()=>{host.replaceChildren();delete host.dataset["breditorShared"];}),
 };
 world.doms.push(dom as never);
 if(world.mountError!==undefined){const error=world.mountError;world.mountError=undefined;report(error);}
 return dom;
}
vi.mock("../src/shared_profile.js",()=>({initializeSharedRuntime:()=>world.runtime?world.runtime():Promise.resolve({}),standardSharedProfileConfiguration:{},structuralSharedProfileConfigurationV2:{},layoutSharedProfileConfigurationV3:{},richSharedProfileConfigurationV4:{}}));
vi.mock("@breditor/collaboration",()=>{
 const raw={observe:()=>({free(){}}),set_selection(){},free(){}};
 const profile={descriptor_json:()=>JSON.stringify({schema:{name:"test/profile",version:1},schemaFingerprint:"native proof"}),inline_catalog_json:()=>"catalog",create:()=>raw,join_frame:()=>raw,restore:()=>raw,free(){}};
 return {SharedEditorError,compileStandardSharedProfileV1:()=>profile,compileStandardStructuralSharedProfileV2:()=>profile,compileStandardLayoutSharedProfileV3:()=>profile,compileStandardRichSharedProfileV4:()=>profile,
  SharedPersistentSession:{open:(o:SessionOptions)=>FakeSession.open(o),openDocument:(o:SessionOptions)=>FakeSession.open(o),openSearch:(o:SessionOptions)=>FakeSession.open(o)},
  mountSharedEditor:mount,mountSharedDocumentEditor:mount,createStandardSharedToolbarV1:()=>[],createStructuralSharedToolbarV2:()=>[],createLayoutSharedToolbarV3:()=>[],createRichSharedToolbarV4:()=>[],
  supportsSharedGeneralRanges:()=>true,supportsSharedDocumentSelection:()=>true,supportsSharedSearchHistory:()=>true,restoreSharedTypingEditor:()=>raw,restoreSharedGeneralEditor:()=>raw,restoreSharedDocumentEditor:()=>raw,restoreSharedSearchEditor:()=>raw,
  sharedAiToolsHost:()=>({}),sharedAgentToolsHost:()=>({}),sharedImageUrlControl:()=>undefined,insertSharedImageFromUrl:vi.fn(),
  // The watchdog-owned relay: the SharedRelaySync writer-transport model over the reference room in `options.server`.
  SharedRelaySync:function(core:FakeCoreShape,options:Record<string,unknown>){return new WatchdogRelay(core,options);},createSharedDocumentRelaySync:(core:FakeCoreShape,options:Record<string,unknown>)=>new WatchdogRelay(core,options)};
});
vi.mock("@breditor/experimental-rich-content",()=>({createStandardRichInlinePresentationV1:()=>({}),RichImageUrlError:class extends Error {}}));
import {openSharedEditor} from "../src/shared_session.js";
import {openSharedDocumentEditor} from "../src/shared_document_session.js";
import {CrashRecoveryError} from "../src/crash_watch.js";
import {classifySharedCrash,type SharedCrashDiagnostic,type SharedCrashFailedDiagnostic,type SharedCrashRestartedDiagnostic} from "../src/shared_crash_recovery.js";
import type {RecoverableSharedEditorSession} from "../src/shared_crash_recovery_owner.js";

/** Reference room: per-writer acknowledged prefix, exact-once admission, duplicate detection. */
class ReferenceRelayServer {
 readonly log:Op[]=[];readonly submissions:{text:string;duplicate:boolean}[]=[];
 through(writer:string):number{return this.log.filter(op=>op.writer===writer).length;}
 submit(op:Op):void{
  const through=this.through(op.writer);
  if(op.counter<=through){this.submissions.push({text:op.text,duplicate:true});return;}
  if(op.counter!==through+1)throw Error("history_fork");
  this.log.push({...op});this.submissions.push({text:op.text,duplicate:false});
 }
}
/** Writer-transport model over one borrowed core: resume reads the server's end, then submits later groups. */
class ReferenceRelaySync {
 disposed=false;offline=false;
 constructor(readonly core:FakeCoreShape,readonly server:ReferenceRelayServer,readonly persistLocal:()=>Promise<void>){}
 async sync():Promise<void>{
  if(this.disposed||this.offline)return;
  await this.persistLocal();if(this.disposed||this.offline)return;
  for(const op of this.core.ownOpsAfter(this.server.through(this.core.writer)))this.server.submit(op);
 }
 dispose():void{this.disposed=true;}
}
async function settle(){for(let i=0;i<30;i++)await new Promise(resolve=>setTimeout(resolve,0));}
function events(){
 const crash=vi.fn<(d:SharedCrashDiagnostic)=>void>(),restarted=vi.fn<(d:SharedCrashRestartedDiagnostic)=>void>(),failed=vi.fn<(d:SharedCrashFailedDiagnostic)=>void>();
 return {crash,restarted,failed,options:{onCrash:crash,onRestarted:restarted,onFailed:failed}};
}
const secret="SECRET-CONTENT";
const journal=()=>(JSON.parse(world.journals.get("store|room|101")??"[]") as Op[]).map(op=>op.text);
let host:HTMLElement;
const base=()=>({host,database:"store",room:"room",writer:"101"});
beforeEach(()=>{
 world.journals.clear();world.leases.clear();world.armed=false;world.gate=undefined;world.failWrites=0;world.sessions=[];world.doms=[];world.runtime=undefined;world.mountError=undefined;world.relays=[];world.trace=[];
 document.body.replaceChildren();host=document.createElement("main");document.body.append(host);
});
/** Open a watchdog editor with a host-owned reference relay that is stopped in onClosing and re-attached in onRestarted. */
async function openWithRelay(crashRecovery:Record<string,unknown>={},extra:Record<string,unknown>={}){
 const server=new ReferenceRelayServer(),e=events(),onClosing=vi.fn(()=>relay.dispose()),onError=vi.fn();
 let relay!:ReferenceRelaySync;const relays:ReferenceRelaySync[]=[];
 const attach=(editor:RecoverableSharedEditorSession)=>{relay=new ReferenceRelaySync(editor.core as unknown as FakeCoreShape,server,()=>editor.flush());relays.push(relay);};
 const editor:RecoverableSharedEditorSession=await openSharedEditor({...base(),...extra,onClosing,onError,crashRecovery:{...e.options,...crashRecovery,onRestarted:diagnostic=>{e.restarted(diagnostic);attach(editor);}}});
 attach(editor);
 return {editor,server,e,onClosing,onError,relays,relay:()=>relay,dom:()=>world.doms.at(-1)!};
}

describe("shared crash watchdog",()=>{
 it("reapplies an owned copy of live restricted editing when the watchdog restores its writer",async()=>{
  const editable=["initial-field"];
  const t=await openWithRelay({}, {restrictedEditing:{policy:{editable}}});
  const first=t.editor.core as unknown as FakeCore;
  expect(first.setRestrictedEditing).toHaveBeenCalledWith({editable:["initial-field"]});
  const revised=["new-field"];
  expect(t.editor.setRestrictedEditing({editable:revised},"r0")).toBe(true);
  revised.push("caller-mutation");
  first.setRestrictedEditing.mockImplementationOnce(()=>{throw Error("stale policy");});
  expect(()=>t.editor.setRestrictedEditing({editable:["refused"]},"old")).toThrow("stale policy");
  expect(first.restrictedEditingPolicy()).toEqual({editable:["new-field"]});
  first.setRestrictedEditing({editable:["core-field"]});
  world.armed=true;
  t.dom().input("trapped");
  await settle();
  expect(t.e.restarted).toHaveBeenCalledOnce();
  const restored=t.editor.core as unknown as FakeCore;
  expect(restored.setRestrictedEditing).toHaveBeenCalledExactlyOnceWith({editable:["core-field"]});
  expect(t.editor.setRestrictedEditing(null)).toBe(true);
  world.armed=true;
  t.dom().input("trapped again");
  await settle();
  expect(t.e.restarted).toHaveBeenCalledTimes(2);
  expect((t.editor.core as unknown as FakeCore).setRestrictedEditing).not.toHaveBeenCalled();
  await t.editor.close();
 });

 it("replays unacknowledged journaled edits exactly once after a trap mid-typing, from the durable journal",async()=>{
  const t=await openWithRelay();
  expect(t.editor.recovery()).toEqual({phase:"running",restarts:0,unconfirmedEdits:0});
  const first=t.dom(),firstCore=t.editor.core;
  first.input(secret);first.input("b");await settle();await t.relay().sync();
  expect(t.server.log.map(op=>op.text)).toEqual([secret,"b"]);
  // The relay goes offline: c and d are durable locally but unacknowledged by the room.
  t.relay().offline=true;first.input("c");first.input("d");await settle();
  expect(journal()).toEqual([secret,"b","c","d"]);
  // e is published and captured, but its journal write has not committed when the owner traps.
  const gate=deferred();world.gate=gate;first.input("e");
  expect(t.editor.recovery().unconfirmedEdits).toBe(1);
  first.surface.focus();
  world.armed=true;first.input("f");
  expect(host.hasAttribute("inert")).toBe(true);expect(host.getAttribute("aria-busy")).toBe("true");expect(host.dataset["breditorRecovery"]).toBe("restarting");
  expect(t.e.crash).toHaveBeenCalledWith({format:"breditor/shared-crash-diagnostic",formatVersion:1,reason:"wasm-trap",errorName:"RuntimeError",source:"input",restartsInWindow:0,unconfirmedEdits:1});
  expect(()=>t.editor.execute({text:"x"} as never)).toThrow(CrashRecoveryError);
  expect(t.editor.recovery().phase).toBe("restarting");
  await settle();
  // The borrowed relay is stopped first; the old writer still holds its lease while e settles.
  expect(t.onClosing).toHaveBeenCalledOnce();expect(t.onClosing.mock.calls[0]).toEqual([t.editor]);expect(t.relays[0]!.disposed).toBe(true);
  expect(world.leases.has("room|101")).toBe(true);expect(world.doms).toHaveLength(1);expect(t.e.restarted).not.toHaveBeenCalled();
  world.gate=undefined;gate.resolve();await settle();
  expect(t.e.restarted).toHaveBeenCalledOnce();
  const restarted=t.e.restarted.mock.calls[0]![0];
  expect(restarted).toMatchObject({reason:"wasm-trap",unconfirmedEdits:1,editsLost:0,restarts:1});
  expect(JSON.stringify([t.e.crash.mock.calls,t.e.restarted.mock.calls])).not.toContain(secret);
  expect(Object.isFrozen(restarted)).toBe(true);
  // Reopened through the durable opening: a new core, recovered from the journal, in the same host.
  expect(world.doms).toHaveLength(2);expect(t.editor.core).not.toBe(firstCore);expect(t.editor.recovered).toBe(true);
  expect(world.sessions[1]!.core.ops.map(op=>op.text)).toEqual([secret,"b","c","d","e"]);
  expect(world.sessions[0]!.closed).toBe(true);expect([...world.leases]).toEqual(["room|101"]);
  expect(host.hasAttribute("inert")).toBe(false);expect(host.hasAttribute("aria-busy")).toBe(false);expect(host.hasAttribute("data-breditor-recovery")).toBe(false);
  expect(host.contains(document.activeElement)).toBe(true);
  // Reconnect reconciliation against the reference room: c, d and e exactly once; the trapped f never.
  await t.relay().sync();
  expect(t.server.log.map(op=>op.text)).toEqual([secret,"b","c","d","e"]);
  expect(t.server.submissions.filter(s=>s.duplicate)).toEqual([]);
  expect(t.server.submissions.map(s=>s.text)).toEqual([secret,"b","c","d","e"]);
  // Editing continues on the restarted writer and reaches the room once.
  t.dom().input("g");await settle();await t.relay().sync();
  expect(t.server.log.map(op=>op.text)).toEqual([secret,"b","c","d","e","g"]);expect(journal()).toEqual([secret,"b","c","d","e","g"]);
  expect(t.editor.recovery()).toEqual({phase:"running",restarts:1,unconfirmedEdits:0});
  await t.editor.close();expect(world.leases.size).toBe(0);expect(journal()).toEqual([secret,"b","c","d","e","g"]);
 });
 it("reports a staged edit whose journal write fails as lost; the room never receives it",async()=>{
  const t=await openWithRelay();const first=t.dom();
  first.input("a");await settle();await t.relay().sync();t.relay().offline=true;
  first.input("b");await settle();
  // Only the staged write of c fails; the reopen's own durable write succeeds.
  world.failWrites=1;first.input("c");world.armed=true;first.input("d");await settle();
  expect(t.e.restarted.mock.calls[0]![0]).toMatchObject({unconfirmedEdits:1,editsLost:1});
  expect(journal()).toEqual(["a","b"]);
  await t.relay().sync();expect(t.server.log.map(op=>op.text)).toEqual(["a","b"]);
  // The storage failure itself was reported to the host, not treated as a crash.
  expect(t.onError.mock.calls.map(([error])=>(error as Error).name)).toEqual(["RuntimeError","QuotaExceededError"]);
  expect(t.e.crash).toHaveBeenCalledOnce();
  await t.editor.close();
 });
 it("a server acknowledgement lost at the trap is reconciled as a duplicate, never a second admission",async()=>{
  const t=await openWithRelay();const first=t.dom();
  first.input("a");first.input("b");await settle();
  // The relay submitted b, but its receipt never reached the crashed writer.
  t.server.submit({writer:"101",counter:1,text:"a"});t.server.submit({writer:"101",counter:2,text:"b"});
  world.armed=true;first.input("c");await settle();
  await t.relay().sync();
  expect(t.server.log.map(op=>op.text)).toEqual(["a","b"]);expect(t.server.submissions.filter(s=>!s.duplicate).map(s=>s.text)).toEqual(["a","b"]);
  t.dom().input("c2");await settle();await t.relay().sync();expect(t.server.log.map(op=>op.text)).toEqual(["a","b","c2"]);
  await t.editor.close();
 });
 it("ends in a frozen failed state when the budget is used up, releasing the writer but keeping its journal",async()=>{
  const t=await openWithRelay({maxRestarts:1,windowMs:60_000});
  t.dom().input("a");await settle();world.armed=true;t.dom().input("x");await settle();
  expect(t.e.restarted).toHaveBeenCalledOnce();
  const second=t.dom();second.input("b");await settle();world.armed=true;
  expect(()=>t.editor.execute({text:"y"} as never)).toThrow(WebAssembly.RuntimeError);
  await settle();
  expect(t.e.failed).toHaveBeenCalledOnce();
  expect(t.e.failed.mock.calls[0]![0]).toEqual({format:"breditor/shared-crash-diagnostic",formatVersion:1,reason:"wasm-trap",errorName:"RuntimeError",source:"api",restartsInWindow:1,unconfirmedEdits:0,editsLost:0,failure:"budget"});
  expect(t.editor.recovery()).toMatchObject({phase:"failed",restarts:1});
  expect(host.dataset["breditorRecovery"]).toBe("failed");expect(host.hasAttribute("inert")).toBe(true);
  // The frozen DOM stays; the writer lease is released so a reload can resume the kept journal.
  expect(host.contains(second.surface)).toBe(true);expect(world.leases.size).toBe(0);expect(journal()).toEqual(["a","b"]);
  expect(()=>t.editor.focus()).toThrow(expect.objectContaining({code:"failed"}));
  expect(t.e.restarted).toHaveBeenCalledOnce();expect(world.doms).toHaveLength(2);
  await t.editor.close();
  expect(host.childNodes).toHaveLength(0);expect(host.hasAttribute("inert")).toBe(false);expect(host.hasAttribute("data-breditor-recovery")).toBe(false);
  expect(()=>t.editor.focus()).toThrow(expect.objectContaining({code:"disposed"}));
 });
 it("maxRestarts 0 fails on the first crash",async()=>{
  const t=await openWithRelay({maxRestarts:0});world.armed=true;t.dom().input("x");await settle();
  expect(t.e.failed.mock.calls[0]![0]).toMatchObject({failure:"budget",restartsInWindow:0});expect(world.doms).toHaveLength(1);expect(world.leases.size).toBe(0);
  await t.editor.close();
 });
 it("typed refusals, permission, storage and network failures never restart",async()=>{
  const t=await openWithRelay();const report=t.dom().options["onError"] as (error:unknown)=>void;
  for(const error of [new SharedEditorError("stale_revision"),new SharedEditorError("read_only"),new SharedEditorError("permission_denied"),new SharedEditorError("writer_in_use"),new SharedEditorError("session_versionchange"),Object.assign(new Error("connection_lost"),{name:"SharedRelayError",code:"connection_lost"}),Object.assign(new Error("denied"),{name:"SharedRelayError",code:"permission_denied"}),new DOMException("Storage is full","QuotaExceededError"),new TypeError("Expected a request"),"not an error"])report(error);
  const refuse=vi.spyOn(t.dom().core,"type").mockImplementationOnce(()=>{throw new SharedEditorError("stale_revision");});
  expect(()=>t.editor.execute({text:"z"} as never)).toThrow(SharedEditorError);refuse.mockRestore();
  await settle();
  expect(t.onError).toHaveBeenCalledTimes(10);expect(t.e.crash).not.toHaveBeenCalled();
  expect(t.editor.recovery()).toEqual({phase:"running",restarts:0,unconfirmedEdits:0});expect(host.hasAttribute("inert")).toBe(false);
  t.editor.execute({text:"ok"} as never);await settle();expect(journal()).toEqual(["ok"]);
  await t.editor.close();
 });
 it("classifies only crash-class failures, including the shared native-result invariant",()=>{
  expect(classifySharedCrash(new WebAssembly.RuntimeError("unreachable"))).toBe("wasm-trap");
  expect(classifySharedCrash(Error(trapped))).toBe("poisoned-owner");
  expect(classifySharedCrash(new SharedEditorError("owner_abi"))).toBe("invariant");
  expect(classifySharedCrash(Object.assign(Error("x"),{code:"breditor_rich.boundary"}))).toBe("invariant");
  for(const value of [new SharedEditorError("stale_revision"),Object.assign(Error("x"),{code:"owner_abi"}),new TypeError("bad"),new DOMException("x","AbortError"),null,"owner_abi"])expect(classifySharedCrash(value)).toBeUndefined();
 });
 it("close() while the crashed writer settles cancels the reopen and emits nothing more",async()=>{
  const t=await openWithRelay();t.dom().input("a");await settle();
  const gate=deferred();world.gate=gate;t.dom().input("b");world.armed=true;t.dom().input("x");await settle();
  let closed=false;const closing=t.editor.close().then(()=>{closed=true;});await settle();
  expect(closed).toBe(false);expect(host.hasAttribute("inert")).toBe(false);
  world.gate=undefined;gate.resolve();await closing;await settle();
  expect(world.doms).toHaveLength(1);expect(t.e.restarted).not.toHaveBeenCalled();expect(t.e.failed).not.toHaveBeenCalled();
  expect(world.leases.size).toBe(0);expect(journal()).toEqual(["a","b"]);expect(host.childNodes).toHaveLength(0);
  expect(t.editor.recovery().phase).toBe("disposed");
 });
 it("close() during the reopen aborts the durable opening and leaves no writer behind",async()=>{
  const t=await openWithRelay();t.dom().input("a");await settle();
  const runtime=deferred<unknown>();world.runtime=()=>runtime.promise;
  world.armed=true;t.dom().input("x");await settle();
  expect(world.leases.size).toBe(0);expect(world.sessions).toHaveLength(1);
  const closing=t.editor.close();runtime.resolve({});await closing;await settle();
  expect(world.sessions).toHaveLength(1);expect(world.doms).toHaveLength(1);expect(world.leases.size).toBe(0);
  expect(t.e.restarted).not.toHaveBeenCalled();expect(t.e.failed).not.toHaveBeenCalled();
  expect(host.childNodes).toHaveLength(0);expect(host.hasAttribute("data-breditor-shared")).toBe(false);expect(host.hasAttribute("inert")).toBe(false);
 });
 it("closing from onCrash still settles the crashed writer and never reopens",async()=>{
  let editor!:RecoverableSharedEditorSession;const restarted=vi.fn();let closing:Promise<void>|undefined;
  editor=await openSharedEditor({...base(),crashRecovery:{onCrash:()=>{closing=editor.close();},onRestarted:restarted}});
  world.doms[0]!.input("a");await settle();world.armed=true;world.doms[0]!.input("x");
  await closing;await settle();
  expect(restarted).not.toHaveBeenCalled();expect(world.doms).toHaveLength(1);expect(world.leases.size).toBe(0);expect(journal()).toEqual(["a"]);
 });
 it("a reopen that finds no durable journal refuses instead of seeding a fresh writer",async()=>{
  const t=await openWithRelay({maxRestarts:3});t.dom().input("a");await settle();
  world.journals.clear();world.armed=true;t.dom().input("x");await settle();
  // `initial: {kind: "resume"}` makes the opening refuse; no empty writer could fork the room.
  expect(t.e.failed.mock.calls[0]![0]).toMatchObject({failure:"reopen",editsLost:0});expect(world.sessions).toHaveLength(1);
  expect(world.leases.size).toBe(0);expect(world.journals.size).toBe(0);expect(host.dataset["breditorRecovery"]).toBe("failed");
  await t.editor.close();expect(host.hasAttribute("inert")).toBe(false);
 });
 it("late failures from a replaced writer never restart its healthy successor",async()=>{
  const t=await openWithRelay();const first=t.dom();world.armed=true;first.input("x");await settle();
  expect(t.e.restarted).toHaveBeenCalledOnce();
  (first.options["onError"] as (error:unknown)=>void)(new WebAssembly.RuntimeError("late"));
  await settle();expect(t.e.crash).toHaveBeenCalledOnce();expect(t.editor.recovery()).toMatchObject({phase:"running",restarts:1});
  expect(t.onError).toHaveBeenCalledTimes(2);
  await t.editor.close();
 });
 it("rejects the opening when the first owner reports a crash while mounting, releasing its writer",async()=>{
  world.mountError=new WebAssembly.RuntimeError("unreachable");
  await expect(openSharedEditor({...base(),crashRecovery:{onRestarted(){}}})).rejects.toBeInstanceOf(WebAssembly.RuntimeError);
  expect(world.leases.size).toBe(0);expect(host.childNodes).toHaveLength(0);expect(host.hasAttribute("data-breditor-shared")).toBe(false);
 });
 it("reapplies live read-only policy and the placeholder label to the reopened writer",async()=>{
  const t=await openWithRelay();t.editor.setReadOnly(true);t.editor.setPlaceholderLabel("Write");
  world.armed=true;t.dom().input("x");await settle();
  expect((world.sessions[1]!.core as unknown as FakeCore).setReadOnly).toHaveBeenCalledWith(true);
  expect(t.dom().setPlaceholderLabel).toHaveBeenCalledWith("Write");
  await t.editor.close();
 });
 it("validates crashRecovery strictly before any runtime or host work",async()=>{
  const onRestarted=()=>{};
  for(const [value,message] of [[null,"options object"],[[],"options object"],[{onRestarted,maxRestarts:-1},"maxRestarts"],[{onRestarted,maxRestarts:1.5},"maxRestarts"],[{onRestarted,windowMs:0},"windowMs"],[{onRestarted,onCrash:"no"},"onCrash"],[{onRestarted,unknown:true},"Unknown"],
   // Neither a watchdog-owned relay nor a re-attachment listener: a restart would silently go local-only.
   [{},"requires relay \\(recommended\\) or onRestarted"],[{maxRestarts:2,onCrash(){}},"requires relay"],[{relay:"relay"},"relay options factory"],[{relay:{identity:{}}},"relay options factory"]] as const)
   await expect(openSharedEditor({...base(),crashRecovery:value as never})).rejects.toThrow(new RegExp(message));
  expect(world.sessions).toHaveLength(0);expect(host.hasAttribute("data-breditor-shared")).toBe(false);
 });
 it("refuses relay options that carry their own persistLocal, rolling back the opened writer",async()=>{
  for(const relay of [()=>({server:{},persistLocal:async()=>{}}),()=>({server:{},persistLocal:undefined}),()=>null,()=>"options"]){
   const before=world.sessions.length;
   await expect(openSharedEditor({...base(),crashRecovery:{relay} as never})).rejects.toBeInstanceOf(TypeError);
   expect(world.sessions).toHaveLength(before+1);expect(world.sessions.at(-1)!.closed).toBe(true);
   expect(world.leases.size).toBe(0);expect(host.childNodes).toHaveLength(0);expect(host.hasAttribute("data-breditor-shared")).toBe(false);expect(world.relays).toHaveLength(0);
  }
  // The journal created by the refused openings is kept, never deleted.
  expect(world.journals.has("store|room|101")).toBe(true);
 });
 it("owns the relay: built on open and after each restart with persistLocal, disposed before the crashed writer retires",async()=>{
  const server=new ReferenceRelayServer(),e=events(),onClosing=vi.fn(()=>world.trace.push("host onClosing"));
  const relay=vi.fn((core:unknown)=>({server,identity:{writer:"101"},core}));
  const editor=await openSharedEditor({...base(),onClosing,crashRecovery:{relay:relay as never,onCrash:e.crash,onRestarted:e.restarted}});
  expect(relay).toHaveBeenCalledOnce();expect(relay.mock.calls[0]![0]).toBe(editor.core);
  const first=world.relays[0]!;expect(editor.relay()).toBe(first);expect(first.core).toBe(editor.core);
  expect(first.options).toMatchObject({server,identity:{writer:"101"}});expect(typeof first.options["persistLocal"]).toBe("function");
  const dom=world.doms[0]!;dom.input("a");dom.input("b");await settle();await first.sync();
  expect(server.log.map(op=>op.text)).toEqual(["a","b"]);
  // c and d are journaled; e is staged; none reached the room when the writer traps.
  dom.input("c");dom.input("d");await settle();
  const gate=deferred();world.gate=gate;dom.input("e");
  // persistLocal is the watchdog's editor.flush(): a send waits for e's journal write.
  let sent=false;const sending=first.sync().then(()=>{sent=true;});await settle();expect(sent).toBe(false);
  world.armed=true;dom.input("f");
  // Disposed synchronously at the crash, before onClosing and the crashed writer's retirement.
  expect(first.disposed).toBe(true);expect(editor.relay()).toBeNull();
  world.gate=undefined;gate.resolve();await sending.catch(()=>{});await settle();
  expect(world.trace.slice(0,3)).toEqual(["relay disposed","host onClosing","core retired"]);
  expect(server.log.map(op=>op.text)).toEqual(["a","b"]);
  expect(e.restarted.mock.calls[0]![0]).toMatchObject({restarts:1,editsLost:0,unconfirmedEdits:1});
  // The factory runs again for the new core; the new relay replays c, d, e exactly once.
  expect(relay).toHaveBeenCalledTimes(2);expect(relay.mock.calls[1]![0]).toBe(editor.core);expect(relay.mock.calls[1]![0]).not.toBe(relay.mock.calls[0]![0]);
  const second=world.relays[1]!;expect(editor.relay()).toBe(second);expect(second.core).toBe(editor.core);expect(second.disposed).toBe(false);
  await second.sync();
  expect(server.log.map(op=>op.text)).toEqual(["a","b","c","d","e"]);
  expect(server.submissions.map(entry=>entry.text)).toEqual(["a","b","c","d","e"]);expect(server.submissions.some(entry=>entry.duplicate)).toBe(false);
  world.doms[1]!.input("g");await settle();await second.sync();expect(server.log.map(op=>op.text)).toEqual(["a","b","c","d","e","g"]);
  await editor.close();expect(second.disposed).toBe(true);expect(world.trace.at(-3)).toBe("relay disposed");expect(world.leases.size).toBe(0);
 });
 it("disposes the watchdog relay and never rebuilds it when the budget is used up or the editor closes during a restart",async()=>{
  const server=new ReferenceRelayServer(),relay=vi.fn(()=>({server})),failed=vi.fn();
  const editor=await openSharedEditor({...base(),crashRecovery:{relay,maxRestarts:0,onFailed:failed}});
  world.armed=true;world.doms[0]!.input("x");await settle();
  expect(failed).toHaveBeenCalledOnce();expect(relay).toHaveBeenCalledOnce();expect(world.relays[0]!.disposed).toBe(true);expect(editor.relay()).toBeNull();
  await editor.close();
  world.sessions=[];world.relays=[];
  const other=await openSharedEditor({...base(),crashRecovery:{relay:()=>({server})}});
  const gate=deferred();world.gate=gate;world.doms.at(-1)!.input("y");world.armed=true;world.doms.at(-1)!.input("z");
  const closing=other.close();world.gate=undefined;gate.resolve();await closing;await settle();
  expect(world.relays).toHaveLength(1);expect(world.relays[0]!.disposed).toBe(true);expect(world.leases.size).toBe(0);
 });
 it("a document editor builds its watchdog relay through the document relay factory",async()=>{
  const server=new ReferenceRelayServer(),relay=vi.fn(()=>({server,selectionEditing:"document-v1"}));
  const editor=await openSharedDocumentEditor({...base(),selectionEditing:"document-v1",crashRecovery:{relay:relay as never}});
  world.doms[0]!.input("a");await settle();world.armed=true;world.doms[0]!.input("x");await settle();
  expect(relay).toHaveBeenCalledTimes(2);expect(world.relays[0]!.disposed).toBe(true);expect(editor.relay()).toBe(world.relays[1]);
  await world.relays[1]!.sync();expect(server.log.map(op=>op.text)).toEqual(["a"]);
  await editor.close();
 });
 it("covers the shared document editor through the document durable opening",async()=>{
  const e=events();const editor=await openSharedDocumentEditor({...base(),selectionEditing:"document-v1",crashRecovery:e.options});
  world.doms[0]!.input("a");await settle();world.armed=true;world.doms[0]!.input("x");await settle();
  expect(e.restarted.mock.calls[0]![0]).toMatchObject({restarts:1,editsLost:0});expect(editor.selectionPolicy()).toBe("document-v1");
  expect(world.sessions[1]!.core.ops.map(op=>op.text)).toEqual(["a"]);
  await editor.close();expect(world.leases.size).toBe(0);
 });
 it("keeps the default opening unchanged without crashRecovery",async()=>{
  const editor=await openSharedEditor(base());
  expect(editor.constructor.name).toBe("SharedEditorSessionOwner");expect("recovery" in editor).toBe(false);
  world.armed=true;world.doms[0]!.input("x");await settle();
  expect(world.doms).toHaveLength(1);expect(host.hasAttribute("inert")).toBe(false);
  // Without the watchdog a trapped writer's close fails as before and is retained for retry/discard.
  await expect(editor.close()).rejects.toThrow();expect(world.leases.size).toBe(1);
  await expect(editor.discardAndClose()).rejects.toThrow(trapped);expect(world.leases.size).toBe(0);
 });
});

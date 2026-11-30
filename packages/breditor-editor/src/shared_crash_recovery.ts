/** Opt-in crash recovery for shared (collaboration) editors: restart a crashed native writer from its
 * durable shared journal, never from a local snapshot.
 *
 * The crashed writer is never read. Its already-captured journal writes are settled, its writer lease is
 * released without deleting the journal, and the editor reopens through the normal durable shared opening
 * with `initial: {kind: "resume"}`, so exact journal replay and the relay's reconnect reconciliation decide
 * what reaches the room. Detection, the restart budget, the host freeze and reporting are the local
 * watchdog's (`crash_watch.ts`). See docs/CRASH_RECOVERY.md. */
import {CrashRecoveryError,HostFreeze,RestartBudget,checkCrashRecoveryOptions,classifyCrash,crashErrorName,emitCrashEvent as emit,focusInside,type CrashReason,type ResolvedCrashRecoveryOptions} from "./crash_watch.js";
import type {CrashRecoveryPhase} from "./crash_recovery.js";
import type {SharedRichEditor,SharedRelayOptions,SharedDocumentRelayOptions} from "@breditor/collaboration";

/** Why the shared watchdog stopped restarting and stays in the read-only failed state. */
export type SharedCrashFailure="budget"|"reopen";
/** Content-free shared crash report. It never carries an error message, document text, IDs or journal data. */
export interface SharedCrashDiagnostic {
 readonly format:"breditor/shared-crash-diagnostic";readonly formatVersion:1;
 readonly reason:CrashReason;
 /** `name` of the thrown value (for example `RuntimeError`), never its message. */
 readonly errorName:string;
 /** `api` for a call on the editor object, `input` for the editor's own input, remote-admission and save path (`onError`). */
 readonly source:"api"|"input";
 /** Restarts already used in the current budget window, before handling this crash. */
 readonly restartsInWindow:number;
 /** Local content edits published but not yet confirmed in the durable journal when the crash was detected.
  * Staged journal writes still settle before the restart; `editsLost` is the final count. */
 readonly unconfirmedEdits:number;
}
/** Reported after the crashed writer's staged journal writes settled and its writer lease was released. */
export interface SharedCrashSettledDiagnostic extends SharedCrashDiagnostic {
 /** Local content edits that never reached the durable journal. They cannot be recovered: the restarted writer
  * does not have them and no relay can deliver them. The input that trapped never published and is not counted. */
 readonly editsLost:number;
}
export interface SharedCrashRestartedDiagnostic extends SharedCrashSettledDiagnostic {readonly restarts:number}
export interface SharedCrashFailedDiagnostic extends SharedCrashSettledDiagnostic {readonly failure:SharedCrashFailure}
/** Relay options the watchdog-owned relay is built from. `persistLocal` is the watchdog's own
 * (`() => editor.flush()`): the relay then submits only groups already in the durable journal. */
export type SharedWatchdogRelayOptions<O>=Omit<O,"persistLocal">&{readonly persistLocal?:never};
/** Called for the opened writer's core and again for every restarted writer's new core. */
export type SharedRelayFactory=(core:SharedRichEditor)=>SharedWatchdogRelayOptions<SharedRelayOptions>;
export type SharedDocumentRelayFactory=(core:SharedRichEditor<"document-v1">)=>SharedWatchdogRelayOptions<SharedDocumentRelayOptions>;
interface SharedCrashRecoveryBase {
 /** Restarts allowed per `windowMs` (integer 0..100, default 3). 0 fails on the first crash. */
 readonly maxRestarts?:number;
 /** Budget window in milliseconds (integer 1..86400000, default 60000). */
 readonly windowMs?:number;
 /** A crash was detected; input is frozen. The watchdog-owned relay is already disposed. */
 readonly onCrash?:(diagnostic:SharedCrashDiagnostic)=>void;
 /** The error event: no restart will happen. The editor stays frozen and read-only until closed; its writer
  * lease is already released and its durable journal is kept, so a reload resumes it. */
 readonly onFailed?:(diagnostic:SharedCrashFailedDiagnostic)=>void;
}
type RestartedListener=(diagnostic:SharedCrashRestartedDiagnostic)=>void;
/**
 * A shared watchdog must keep the restarted writer connected: pass `relay` (recommended) so the watchdog owns
 * the relay, or `onRestarted` to re-attach your own relay to the new `editor.core`. Omitting both is refused,
 * because a restart nobody reconnects silently turns a collaborative editor into a local-only one.
 */
export type SharedCrashRecoveryOptions<F=SharedRelayFactory>=SharedCrashRecoveryBase&(
 |{
   /** Recommended. Relay options for a core; the watchdog builds the relay with its own `persistLocal`
    * (`() => editor.flush()`) on open and after each restart, and disposes it before retiring a crashed writer. */
   readonly relay:F;
   /** A fresh writer reopened from the durable journal is mounted, and its watchdog-owned relay is attached. */
   readonly onRestarted?:RestartedListener;
  }
 |{
   readonly relay?:undefined;
   /** Advanced: a fresh writer reopened from the durable journal is mounted in the same host. `editor.core` is a
    * new core: attach your relay, presence and asset adapters to it here (stop them in `onClosing`), with
    * `persistLocal: () => editor.flush()`. No `onChange` is emitted for the revert. */
   readonly onRestarted:RestartedListener;
  });
export interface SharedCrashRecoveryState {
 readonly phase:CrashRecoveryPhase;
 /** Successful restarts over this editor's lifetime. */
 readonly restarts:number;
 /** Local content edits published but not yet confirmed durable; at risk if the writer crashes now. */
 readonly unconfirmedEdits:number;
}
/** Extra surface of a shared editor opened with `crashRecovery`. */
export interface SharedCrashRecoveryHost {recovery():SharedCrashRecoveryState}
export type ResolvedSharedCrashOptions=ResolvedCrashRecoveryOptions<SharedCrashDiagnostic,SharedCrashRestartedDiagnostic,SharedCrashFailedDiagnostic>&{relay:((core:never)=>unknown)|undefined};
export function checkSharedCrashRecoveryOptions(value:unknown):ResolvedSharedCrashOptions{
 const resolved=checkCrashRecoveryOptions<SharedCrashDiagnostic,SharedCrashRestartedDiagnostic,SharedCrashFailedDiagnostic>(value,["relay"]);
 const relay=(value as {relay?:unknown}).relay;
 if(relay!==undefined&&typeof relay!=="function")throw new TypeError("crashRecovery.relay must be a relay options factory");
 if(relay===undefined&&resolved.onRestarted===undefined)throw new TypeError("Shared crashRecovery requires relay (recommended) or onRestarted to reconnect the restarted writer");
 return {...resolved,relay:relay as ResolvedSharedCrashOptions["relay"]};
}
/** Relay options returned by the host factory: an object without its own `persistLocal`. */
export function checkWatchdogRelayOptions(value:unknown):Record<string,unknown>{
 if(typeof value!=="object"||value===null||Array.isArray(value))throw new TypeError("crashRecovery.relay must return relay options");
 if(Object.hasOwn(value,"persistLocal"))throw new TypeError("crashRecovery.relay options cannot set persistLocal; the watchdog supplies () => editor.flush()");
 return value as Record<string,unknown>;
}
/** The local classes plus the shared core's own native-result invariant (`owner_abi`). Typed refusals
 * (stale, read-only, permission), storage failures and relay/network errors never classify. */
export function classifySharedCrash(error:unknown):CrashReason|undefined{
 const local=classifyCrash(error);if(local)return local;
 return error instanceof Error&&error.name==="SharedEditorError"&&(error as {code?:unknown}).code==="owner_abi"?"invariant":undefined;
}

export interface SaveState {readonly status:string;readonly revision:string|null}
type Publication={readonly source:"local"|"remote";readonly view:{readonly revision:string;readonly causalVersion?:string}};
/** The minimum the supervisor needs from a shared session owner. */
export interface SharedSupervisedOwner {
 readonly surface:HTMLElement;
 readonly core:{subscribe(listener:(event:Publication)=>void):()=>void;view():{readonly revision:string;readonly causalVersion?:string}};
 state():SaveState;focus():void;setPlaceholderLabel(label:string|null):void;
 close():Promise<void>;discardAndClose():Promise<void>;
}
export interface SharedSupervisorHooks<O extends SharedSupervisedOwner> {
 readonly host:HTMLElement;readonly options:ResolvedSharedCrashOptions;
 /** Open one owner through the durable shared opening. `restart` is undefined only for the first opening;
  * a restart opens with `initial: {kind: "resume"}` so a missing journal refuses instead of seeding. */
 open(callbacks:{onError:(error:unknown)=>void;onSaveState:(state:SaveState)=>void},restart:{signal:AbortSignal}|undefined):Promise<O>;
 /** Retire a crashed owner without reading it: stop borrowed adapters (`onClosing`), settle staged journal
  * writes, release the writer lease without deleting the journal. Never rejects; returns the settled save state. */
 retire(owner:O,keepDom:boolean):Promise<SaveState>;
 /** Release a retired owner's DOM and host claim (idempotent). */
 releaseDom(owner:O):void;
 /** Live policy the reopen cannot carry in its options; a throw fails the restart. */
 reapply?(owner:O):void;
 /** Attach the watchdog-owned relay to an opened owner; a throw fails that opening. */
 attach?(owner:O):{dispose():void};
 readonly onError:((error:unknown)=>void)|undefined;
 readonly onSaveState:((state:never)=>void)|undefined;
}
interface Slot<O> {owner:O|undefined;crashed:unknown}
type Orphan={close():Promise<void>;discardAndClose():Promise<void>};
/** Local publications not yet confirmed durable, in publication order. */
class DurableLedger {
 #entries:{revision:string;edit:boolean}[]=[];#causal:string|undefined;#unsubscribe:(()=>void)|undefined;
 track(owner:SharedSupervisedOwner):void{
  this.untrack();this.#causal=owner.core.view().causalVersion;
  this.#unsubscribe=owner.core.subscribe(event=>{
   const causal=event.view.causalVersion,edit=event.source==="local"&&causal!==this.#causal;this.#causal=causal;
   this.#entries.push({revision:event.view.revision,edit});
  });
 }
 untrack():void{const unsubscribe=this.#unsubscribe;this.#unsubscribe=undefined;try{unsubscribe?.();}catch{/* JS-only listener removal. */}}
 /** The journal saved through `revision` holds every publication up to and including it. */
 confirm(state:SaveState|undefined):void{
  if(!state||state.revision===null)return;
  let index=-1;for(let i=this.#entries.length-1;i>=0;i--)if(this.#entries[i]!.revision===state.revision){index=i;break;}
  if(index>=0)this.#entries.splice(0,index+1);
 }
 edits():number{let count=0;for(const entry of this.#entries)if(entry.edit)count++;return count;}
 reset():void{this.#entries=[];}
}
/** Owns the current shared owner and the restart budget for one host. */
export class SharedCrashSupervisor<O extends SharedSupervisedOwner> {
 #hooks:SharedSupervisorHooks<O>;#owner:O|undefined;#last!:O;#kept:O|undefined;
 #phase:CrashRecoveryPhase="running";#restarts=0;#budget:RestartBudget;#frozen:HostFreeze;#ledger=new DurableLedger();
 #abort:AbortController|undefined;#task:Promise<void>|undefined;#closeTarget:O|undefined;
 #orphan:Orphan|undefined;
 #placeholder:{label:string|null}|undefined;#attached:{dispose():void}|undefined;
 private constructor(hooks:SharedSupervisorHooks<O>){this.#hooks=hooks;this.#budget=new RestartBudget(hooks.options);this.#frozen=new HostFreeze(hooks.host);}
 /** A crash-class report while the first owner is opening rejects the opening; its writer is retired first. */
 static async open<O extends SharedSupervisedOwner>(hooks:SharedSupervisorHooks<O>):Promise<SharedCrashSupervisor<O>>{
  const supervisor=new SharedCrashSupervisor(hooks),slot:Slot<O>={owner:undefined,crashed:undefined};
  const owner=await hooks.open(supervisor.#callbacks(slot),undefined);
  try{if(slot.crashed!==undefined)throw slot.crashed;supervisor.#ledger.track(owner);supervisor.#attached=hooks.attach?.(owner);}
  catch(error){supervisor.#ledger.untrack();await hooks.retire(owner,false);throw error;}
  slot.owner=owner;supervisor.#owner=owner;supervisor.#last=owner;return supervisor;
 }
 get last():O{return this.#last;}
 /** The watchdog-owned relay of the current writer, if any. */
 get attached():unknown{return this.#attached;}
 #detach():void{const attached=this.#attached;this.#attached=undefined;try{attached?.dispose();}catch{/* Networking stops; disposal cannot block retirement. */}}
 state():SharedCrashRecoveryState{
  if(this.#phase==="running"&&this.#owner)try{this.#ledger.confirm(this.#owner.state());}catch{/* JS-only read. */}
  return {phase:this.#phase,restarts:this.#restarts,unconfirmedEdits:this.#ledger.edits()};
 }
 call<T>(work:(owner:O)=>T):T{
  const owner=this.#live();
  // A late failure from a replaced owner never restarts its healthy successor.
  try{return work(owner);}catch(error){if(this.#owner===owner)this.#crash(error,"api");throw error;}
 }
 async callAsync<T>(work:(owner:O)=>Promise<T>):Promise<T>{
  const owner=this.#live();
  try{return await work(owner);}catch(error){if(this.#owner===owner)this.#crash(error,"api");throw error;}
 }
 setPlaceholderLabel(label:string|null):void{this.call(owner=>owner.setPlaceholderLabel(label));this.#placeholder={label};}
 /** Close the editor. While running this is the owner's ordinary durable close (retryable on failure). During
  * a restart it cancels the reopen after the crashed writer's staged journal writes settle. */
 close():Promise<void>{return this.#finish(false);}
 /** While running, the owner's explicit discard of unsaved memory. Otherwise the same as `close()`: a crashed
  * writer has no readable memory, and its durable journal is never deleted. */
 discardAndClose():Promise<void>{return this.#finish(true);}
 async #finish(discard:boolean):Promise<void>{
  if(this.#phase==="running"&&this.#owner){
   const owner=this.#owner;this.#phase="disposed";this.#owner=undefined;this.#closeTarget=owner;this.#ledger.untrack();this.#detach();
  }else if(this.#phase!=="disposed"){
   this.#phase="disposed";this.#abort?.abort();this.#thaw();
   await this.#task;this.#task=undefined;
   const kept=this.#kept;this.#kept=undefined;if(kept)this.#hooks.releaseDom(kept);
  }
  const target=this.#closeTarget;if(target)await(discard?target.discardAndClose():target.close());
  const orphan=this.#orphan;if(orphan){await(discard?orphan.discardAndClose():orphan.close());if(this.#orphan===orphan)this.#orphan=undefined;}
 }
 #live():O{
  if(this.#phase==="running"&&this.#owner)return this.#owner;
  throw new CrashRecoveryError(this.#phase==="running"?"restarting":this.#phase);
 }
 /** Callbacks bound to the owner they are opened for; reports from any other owner never count. */
 #callbacks(slot:Slot<O>):{onError:(error:unknown)=>void;onSaveState:(state:SaveState)=>void}{
  return {
   onSaveState:state=>{
    if(slot.owner!==undefined&&slot.owner===this.#owner)this.#ledger.confirm(state);
    try{this.#hooks.onSaveState?.(state as never);}catch{/* Host reporting cannot change a committed write. */}
   },
   onError:error=>{
    try{this.#hooks.onError?.(error);}finally{
     if(slot.owner===undefined){if(slot.crashed===undefined&&classifySharedCrash(error))slot.crashed=error;}
     else if(slot.owner===this.#owner)this.#crash(error,"input");
    }
   },
  };
 }
 #crash(error:unknown,source:"api"|"input"):void{
  if(this.#phase!=="running")return;
  const reason=classifySharedCrash(error);if(!reason)return;
  const broken=this.#owner!;this.#phase="restarting";this.#owner=undefined;this.#freeze();
  // Stop the watchdog-owned relay at once: nothing may read or deliver from the crashed writer.
  this.#detach();
  try{this.#ledger.confirm(broken.state());}catch{/* JS-only read. */}
  const now=Date.now(),focused=focusInside(this.#hooks.host);
  const diagnostic:SharedCrashDiagnostic={format:"breditor/shared-crash-diagnostic",formatVersion:1,reason,errorName:crashErrorName(error),source,restartsInWindow:this.#budget.used(now),unconfirmedEdits:this.#ledger.edits()};
  const allowed=this.#budget.take(now);
  // The crashed writer is always retired, even when the host closes from onCrash: its staged journal writes
  // must settle and its lease must be released before anything else can open this writer.
  this.#task=this.#recover(broken,diagnostic,focused,allowed);
  emit(this.#hooks.options.onCrash,diagnostic);
 }
 async #recover(broken:O,diagnostic:SharedCrashDiagnostic,focused:boolean,allowed:boolean):Promise<void>{
  // Leave the failing call stack before touching the owner.
  await Promise.resolve();
  this.#ledger.untrack();
  // Budget exhaustion keeps the frozen DOM on screen, like the local watchdog; the writer is still released.
  const keepDom=!allowed&&this.#phase==="restarting";if(keepDom)this.#kept=broken;
  const settledState=await this.#hooks.retire(broken,keepDom);
  this.#ledger.confirm(settledState);const settled:SharedCrashSettledDiagnostic={...diagnostic,editsLost:this.#ledger.edits()};this.#ledger.reset();
  if(this.#phase!=="restarting")return;
  if(!allowed){this.#fail(settled,"budget");return;}
  this.#hooks.releaseDom(broken);
  // A disposal that failed part-way must not leave a stale shared marker that refuses the reopen.
  if(this.#hooks.host.hasAttribute("data-breditor-shared")){this.#hooks.host.replaceChildren();delete this.#hooks.host.dataset["breditorShared"];}
  const abort=new AbortController();this.#abort=abort;
  let next:O;const slot:Slot<O>={owner:undefined,crashed:undefined};
  try{next=await this.#hooks.open(this.#callbacks(slot),{signal:abort.signal});}
  catch(error){
   // A failed opening whose durable cleanup also failed hands its writer to close()/discardAndClose().
   const recovery=(error as {recovery?:unknown}|null)?.recovery;
   if(typeof recovery==="object"&&recovery!==null&&typeof (recovery as {close?:unknown}).close==="function")this.#orphan=recovery as Orphan;
   if(this.#phase==="restarting")this.#fail(settled,"reopen");return;
  }finally{if(this.#abort===abort)this.#abort=undefined;}
  if(this.#phase!=="restarting"){await next.close().catch(()=>{this.#closeTarget=next;});return;}
  try{
   if(slot.crashed!==undefined)throw slot.crashed;
   this.#hooks.reapply?.(next);
   if(this.#placeholder)next.setPlaceholderLabel(this.#placeholder.label);
   this.#ledger.track(next);
   this.#attached=this.#hooks.attach?.(next);
  }catch{
   this.#ledger.untrack();this.#detach();
   // The reopened writer is healthy unless it crashed too; retire it the same careful way either way.
   await this.#hooks.retire(next,false);
   if(this.#phase==="restarting")this.#fail(settled,"reopen");return;
  }
  slot.owner=next;this.#owner=next;this.#last=next;this.#restarts++;
  this.#phase="running";this.#thaw();
  if(focused)try{next.focus();}catch{/* Focus is cosmetic. */}
  emit(this.#hooks.options.onRestarted,{...settled,restarts:this.#restarts});
 }
 #fail(diagnostic:SharedCrashSettledDiagnostic,failure:SharedCrashFailure):void{
  this.#phase="failed";this.#frozen.markFailed();
  emit(this.#hooks.options.onFailed,{...diagnostic,failure});
 }
 #freeze():void{this.#frozen.freeze();}
 #thaw():void{this.#frozen.thaw();}
}

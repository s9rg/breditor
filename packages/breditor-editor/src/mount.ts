import {openLocalEditor,type LocalEditor,type LocalEditorOptions} from "./local.js";
/**
 * `mountLocalEditor`: the stable lifecycle of one local owner in one host element (see
 * "Lifecycle API decision" in the package README). It owns the abort controller, the late-owner
 * check, the per-host serial lane, live options and idempotent synchronous teardown that every
 * adapter otherwise repeats around `openLocalEditor`.
 */
export type LocalEditorMountPhase="starting"|"ready"|"failed"|"destroyed";
/** Everything `openLocalEditor` accepts except the host (an argument), the signal (owned by the mount)
 * and `crashRecovery` (a supervisor with its own restart lifecycle; crash-recovery hosts use `openLocalEditor`). */
export type MountLocalEditorOptions=Omit<LocalEditorOptions,"host"|"signal"|"crashRecovery">;
/** The options a mount can change without replacing its owner. `undefined` or an omitted key keeps
 * the current value; `null` clears a callback. */
export interface LocalEditorLiveOptions {
 readonly readOnly?:boolean;
 /** Replaces (or with `null` clears) the change callback; the newest value is called for every later change. */
 readonly onChange?:LocalEditorOptions["onChange"]|null;
 /** Replaces (or with `null` clears) the callback for faults after readiness and teardown failures. */
 readonly onError?:LocalEditorOptions["onError"]|null;
}
export interface LocalEditorMount {
 /** `starting` until the owner is mounted, then `ready`; `failed` after a startup error; `destroyed` is terminal. */
 readonly phase:LocalEditorMountPhase;
 /** The live owner while `ready`; `null` in every other phase. */
 readonly editor:LocalEditor|null;
 /** Resolves once with the mounted owner. Rejects with the startup error, or with an `AbortError`
  * (`isLocalEditorMountAbort`) when `destroy()` runs first. It never stays pending after `destroy()`.
  * The handle marks its own abort rejection handled, but every chain a caller derives from `ready`
  * must handle rejection itself and filter cancellation with `isLocalEditorMountAbort`. */
 readonly ready:Promise<LocalEditor>;
 /** Change live options. Before readiness the values are kept and applied when the owner is ready;
  * after `destroy()` or a failure the values are ignored. Invalid shapes, keys or values throw
  * `TypeError` synchronously in every phase, because they are programming errors. */
 update(options:LocalEditorLiveOptions):void;
 /** Synchronous and idempotent. Aborts a pending opening or disposes the live owner, drops later
  * callbacks and never throws. A live owner releases the host before `destroy()` returns; a cancelled
  * opening releases it once it settles (a later `mountLocalEditor` on the host waits for that).
  * It saves nothing: read `editor.checkpointJson()` first to keep content. */
 destroy():void;
}
const abortName="AbortError",mountAbort=Symbol("breditor.mountAbort");
/** Whether `ready` rejected only because the mount was destroyed first (cancellation, not a failure). */
export function isLocalEditorMountAbort(error:unknown):boolean{
 return typeof error==="object"&&error!==null&&(error as {name?:unknown}).name===abortName&&(error as {[mountAbort]?:true})[mountAbort]===true;
}
function abortError():DOMException{
 const error=new DOMException("The editor mount was destroyed before it was ready",abortName);
 Object.defineProperty(error,mountAbort,{value:true});return error;
}
/** Per host: the newest mount that has not been destroyed, and when the previous opening settled. */
const hosts=new WeakMap<HTMLElement,{active:LocalEditorMount|null;settled:Promise<void>}>();
const liveKeys=new Set(["readOnly","onChange","onError"]);
function checkLive(options:LocalEditorLiveOptions):void{
 if(typeof options!=="object"||options===null)throw new TypeError("Expected live editor options");
 for(const key of Object.keys(options))if(!liveKeys.has(key))throw new TypeError(`${key} is not a live editor option; destroy and mount again to change it`);
 if(options.readOnly!==undefined&&typeof options.readOnly!=="boolean")throw new TypeError("readOnly must be Boolean");
 for(const key of ["onChange","onError"] as const)if(options[key]!==undefined&&options[key]!==null&&typeof options[key]!=="function")throw new TypeError(`${key} must be a function or null`);
}
/**
 * Create one local owner and mount it into `host`, with its toolbar and options, and return a handle
 * whose lifecycle does not depend on the framework around it. A mount on a host whose earlier mount
 * was destroyed waits for that opening to settle (React StrictMode, HMR, key flips); a mount on a host
 * whose earlier mount is still active fails. Every failure, including invalid options, rejects `ready`.
 */
export function mountLocalEditor(host:HTMLElement,options:MountLocalEditorOptions):LocalEditorMount{
 const controller=new AbortController();
 let phase:LocalEditorMountPhase="starting",editor:LocalEditor|null=null;
 // Optional chaining: a missing options object rejects `ready` below instead of throwing here.
 let readOnly=options?.readOnly,onChange=options?.onChange,onError=options?.onError;
 // Owner faults are reported only while ready: a startup failure is delivered once, through `ready`.
 const report=(error:unknown):void=>{if(phase!=="ready")return;try{onError?.(error);}catch{/* A reporter cannot rewind teardown. */}};
 let settle!:()=>void;const settled=new Promise<void>(resolve=>{settle=resolve;});
 const handle:LocalEditorMount={
  get phase(){return phase;},
  get editor(){return phase==="ready"?editor:null;},
  ready:undefined as unknown as Promise<LocalEditor>,
  update(next){
   checkLive(next);
   if(phase==="destroyed"||phase==="failed")return;
   if(next.onChange!==undefined)onChange=next.onChange??undefined;
   if(next.onError!==undefined)onError=next.onError??undefined;
   if(next.readOnly!==undefined&&next.readOnly!==readOnly){
    readOnly=next.readOnly;
    if(phase==="ready")editor!.setReadOnly(next.readOnly);// A pending opening re-reads it when it resolves.
   }
  },
  destroy(){
   if(phase==="destroyed")return;
   const owned=phase==="ready"?editor:null;
   // Mark an abort rejection as handled: cancellation must never surface as an unhandled rejection.
   if(phase==="starting")handle.ready.catch(()=>{});
   phase="destroyed";editor=null;controller.abort(abortError());
   const record=hosts.get(host);if(record?.active===handle)record.active=null;
   if(owned)try{owned.dispose();}catch(error){try{onError?.(error);}catch{/* Teardown still completes. */}}
  },
 };
 const opening=async():Promise<LocalEditor>=>{
  if(typeof host!=="object"||host===null||host.nodeType!==1)throw new TypeError("mountLocalEditor requires a host element");
  if(typeof options!=="object"||options===null)throw new TypeError("mountLocalEditor requires options");
  if(!host.isConnected)throw new Error("mountLocalEditor requires a connected host element");
  for(const key of ["host","signal"])if(key in options)throw new TypeError(`mountLocalEditor owns ${key}; pass the host as the first argument and call destroy() to cancel`);
  if("crashRecovery" in options)throw new TypeError("mountLocalEditor does not take crashRecovery; open a crash-recovery owner with openLocalEditor");
  const record=hosts.get(host);
  if(record?.active)throw new Error("This host already has an active editor mount; destroy it first");
  const previous=record?.settled??Promise.resolve();
  hosts.set(host,{active:handle,settled});
  await previous;// Wait for an earlier, destroyed opening to release the host.
  controller.signal.throwIfAborted();
  const policy=readOnly;
  const next=await openLocalEditor({...options,host,signal:controller.signal,...(policy!==undefined?{readOnly:policy}:{}),
   onChange:(view,outcome)=>{if(phase==="ready")onChange?.(view,outcome);},
   onError:report});
  // The opening raced destroy(): the owner exists but this mount no longer wants it.
  if(controller.signal.aborted){next.dispose();controller.signal.throwIfAborted();}
  // Read-only changed while the opening was pending.
  if(readOnly!==undefined&&readOnly!==policy){try{next.setReadOnly(readOnly);}catch(error){next.dispose();throw error;}}
  editor=next;phase="ready";return next;
 };
 const ready=opening().catch((error:unknown)=>{
  if(controller.signal.aborted)throw controller.signal.reason;// Always the mount's own AbortError.
  phase="failed";
  const record=hosts.get(host);if(record?.active===handle)record.active=null;
  throw error;
 }).finally(settle);
 (handle as {ready:Promise<LocalEditor>}).ready=ready;
 return handle;
}

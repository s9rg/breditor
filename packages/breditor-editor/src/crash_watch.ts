/** Crash detection, restart budget, host freeze and content-free reporting shared by the local and shared
 * crash watchdogs. Neither watchdog forks these rules; see docs/CRASH_RECOVERY.md. */

/** Why an owner is considered crashed. Ordinary typed refusals (stale revision, read-only, policy) never are. */
export type CrashReason="wasm-trap"|"poisoned-owner"|"invariant";
export class CrashRecoveryError extends Error {
 readonly code:"restarting"|"failed"|"disposed";
 constructor(code:"restarting"|"failed"|"disposed"){super(code==="restarting"?"The editor is restarting after a crash":code==="failed"?"The editor crashed and could not be restarted":"The editor is disposed");this.name="CrashRecoveryError";this.code=code;}
}
/** Validated budget and listeners. Listener payload types belong to the watchdog that uses them. */
export interface ResolvedCrashRecoveryOptions<C,R,F> {maxRestarts:number;windowMs:number;onCrash:((diagnostic:C)=>void)|undefined;onRestarted:((diagnostic:R)=>void)|undefined;onFailed:((diagnostic:F)=>void)|undefined}
/** Strict validation before any runtime work. */
export function checkCrashRecoveryOptions<C,R,F>(value:unknown,extraKeys:readonly string[]=[]):ResolvedCrashRecoveryOptions<C,R,F>{
 if(typeof value!=="object"||value===null||Array.isArray(value))throw new TypeError("crashRecovery must be an options object");
 const options=value as Record<string,unknown>,known=new Set(["maxRestarts","windowMs","onCrash","onRestarted","onFailed",...extraKeys]);
 for(const key of Object.keys(options))if(!known.has(key))throw new TypeError(`Unknown crashRecovery option ${key}`);
 const maxRestarts=options["maxRestarts"]??3,windowMs=options["windowMs"]??60_000;
 if(!Number.isInteger(maxRestarts)||(maxRestarts as number)<0||(maxRestarts as number)>100)throw new TypeError("crashRecovery.maxRestarts must be an integer from 0 to 100");
 if(!Number.isInteger(windowMs)||(windowMs as number)<1||(windowMs as number)>86_400_000)throw new TypeError("crashRecovery.windowMs must be an integer from 1 to 86400000");
 for(const key of ["onCrash","onRestarted","onFailed"] as const)if(options[key]!==undefined&&typeof options[key]!=="function")throw new TypeError(`crashRecovery.${key} must be a function`);
 return {maxRestarts:maxRestarts as number,windowMs:windowMs as number,onCrash:options["onCrash"] as never,onRestarted:options["onRestarted"] as never,onFailed:options["onFailed"] as never};
}
// wasm-bindgen reports a Rust object left borrowed or freed by an aborted call with these messages.
const poisoned=/recursive use of an object detected|null pointer passed to rust|attempted to take ownership of Rust value while it was borrowed/i;
/** Classify a thrown value. Only crash-class failures restart; every other error is an ordinary refusal. */
export function classifyCrash(error:unknown):CrashReason|undefined{
 if(typeof WebAssembly!=="undefined"&&error instanceof WebAssembly.RuntimeError)return "wasm-trap";
 if(!(error instanceof Error))return undefined;
 if(poisoned.test(error.message))return "poisoned-owner";
 // The SDK's own boundary invariant: the native result was absent or malformed.
 if((error as {code?:unknown}).code==="breditor_rich.boundary")return "invariant";
 return undefined;
}
/** `name` of the thrown value, never its message. */
export function crashErrorName(error:unknown):string{
 const name=error instanceof Error?error.name:typeof error;
 return /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name)?name:"Error";
}
/** Frozen payload; a host listener cannot change recovery. */
export function emitCrashEvent<T>(listener:((value:T)=>void)|undefined,value:T):void{
 try{listener?.(Object.freeze(value));}catch{/* A host listener cannot change recovery. */}
}
/** At most `maxRestarts` restarts may start in any sliding window of `windowMs`. */
export class RestartBudget {
 readonly #max:number;readonly #windowMs:number;#starts:number[]=[];
 constructor(options:{maxRestarts:number;windowMs:number}){this.#max=options.maxRestarts;this.#windowMs=options.windowMs;}
 /** Forget starts outside the window and return how many remain (restarts already used in it). */
 used(now:number):number{this.#starts=this.#starts.filter(time=>now-time<this.#windowMs);return this.#starts.length;}
 /** Record a start when budget remains; false when it is used up. Call `used(now)` first. */
 take(now:number):boolean{if(this.#starts.length>=this.#max)return false;this.#starts.push(now);return true;}
}
const frozenAttribute="data-breditor-recovery";
/** `inert`, `aria-busy` and `data-breditor-recovery` on the host, restored exactly on thaw. */
export class HostFreeze {
 readonly #host:HTMLElement;#saved:{had:boolean;busy:string|null}|undefined;
 constructor(host:HTMLElement){this.#host=host;}
 freeze():void{
  const host=this.#host;
  if(!this.#saved)this.#saved={had:host.hasAttribute("inert"),busy:host.getAttribute("aria-busy")};
  host.setAttribute("inert","");host.setAttribute("aria-busy","true");host.setAttribute(frozenAttribute,"restarting");
 }
 markFailed():void{this.#host.setAttribute(frozenAttribute,"failed");}
 thaw():void{
  const host=this.#host,saved=this.#saved;this.#saved=undefined;host.removeAttribute(frozenAttribute);
  if(!saved)return;
  if(!saved.had)host.removeAttribute("inert");
  if(saved.busy===null)host.removeAttribute("aria-busy");else host.setAttribute("aria-busy",saved.busy);
 }
}
/** Whether focus is inside the host, read before the crashed owner's nodes are released. */
export function focusInside(host:HTMLElement):boolean{
 const root=host.getRootNode() as Document|ShadowRoot,active=root.activeElement??null;
 return active!==null&&host.contains(active);
}

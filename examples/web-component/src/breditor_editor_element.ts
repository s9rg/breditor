import {isLocalEditorMountAbort,type LocalEditor,type LocalEditorMount,type LocalEditorOptions,type MountLocalEditorOptions,type RichView} from "@breditor/editor";
/** The outcome type `onChange` receives (not re-exported by the package root). */
type RichCommandOutcome=Parameters<NonNullable<LocalEditorOptions["onChange"]>>[1];

/**
 * Framework-neutral `<breditor-editor>` wrapper around `mountLocalEditor`.
 *
 * This is example code, not a stable SDK export. The mount handle owns cancellation, the
 * late-owner check, serialized reopening on one host and idempotent teardown (see
 * "Lifecycle API decision" in `packages/breditor-editor/README.md`). The element maps DOM
 * connection, attributes and events onto that handle.
 *
 * Attributes and properties:
 * - `initial-document` / `initialDocument`: canonical document JSON used as the seed when
 *   the element opens an editor. Like an input's `defaultValue`, changing it never replaces
 *   a live owner. The element keeps its exact checkpoint across a reconnect; set
 *   `initialDocument` while disconnected to discard that checkpoint and reseed.
 * - `read-only` / `readOnly`: live policy. Applied through the mount's `update`, never a re-mount.
 * - `label`: accessible label, read when an editor opens.
 *
 * Events (`CustomEvent`, not bubbling or composed):
 * - `breditor-ready` (`detail.editor`), once per opened owner.
 * - `breditor-change` (`detail.view`, `detail.outcome`) after native Rust published a change.
 * - `breditor-error` (`detail.error`) for startup failures and owner-reported errors.
 *   Cancellation by disconnect is not an error and is never reported.
 *
 * The prefixed names avoid the native `change` event that bubbles from toolbar fields.
 * The element owns its light-DOM children: frameworks must render it empty.
 */
export type BreditorEditorPhase="idle"|"starting"|"ready"|"failed";
export interface BreditorReadyDetail {readonly editor:LocalEditor}
export interface BreditorChangeDetail {readonly view:RichView;readonly outcome:RichCommandOutcome}
export interface BreditorErrorDetail {readonly error:unknown}
/** `mountLocalEditor` from `@breditor/editor`; tests may pass the same helper over a fake opener. */
export type MountLocalEditor=(host:HTMLElement,options:MountLocalEditorOptions)=>LocalEditorMount;
export interface BreditorEditorElementOptions {
 /** Usually `mountLocalEditor` from `@breditor/editor`. */
 mount:MountLocalEditor;
 /** Extra initial options for every owner, for example `richLanguage` or `history`. */
 defaults?:Omit<MountLocalEditorOptions,"initial"|"readOnly"|"label"|"onChange"|"onError">;
}
export interface BreditorEditorElement extends HTMLElement {
 initialDocument:string|null;readOnly:boolean;label:string|null;
 readonly phase:BreditorEditorPhase;
 /** The live owner, or `null` before readiness, after failure and while disconnected. */
 readonly editor:LocalEditor|null;
 checkpointJson():string|null;
 /** Restart a failed opening. It never resets a live owner. */
 retry():void;
}

const observed=["initial-document","read-only","label"] as const;

/** Create the element class. Register it with `customElements.define(name, ...)` once. */
export function createBreditorEditorElement(options:BreditorEditorElementOptions):{new():BreditorEditorElement;readonly observedAttributes:readonly string[]} {
 const {mount,defaults}=options;
 return class BreditorEditorElementImpl extends HTMLElement implements BreditorEditorElement {
  static get observedAttributes():readonly string[]{return observed;}
  #initialDocument:string|null=null;#label:string|null=null;
  #host:HTMLDivElement|null=null;#mount:LocalEditorMount|null=null;#phase:BreditorEditorPhase="idle";
  /** Exact checkpoint captured on teardown, so a reconnected element keeps content and Undo/Redo. */
  #checkpoint:string|null=null;
  #teardownPending=false;

  get initialDocument():string|null{return this.#initialDocument;}
  set initialDocument(value:string|null){
   if(value!==null&&typeof value!=="string")throw new TypeError("initialDocument must be a string or null");
   this.#initialDocument=value;
   // An explicit new seed replaces the retained checkpoint for the next opening only.
   if(this.#phase==="idle"||this.#phase==="failed")this.#checkpoint=null;
  }
  get readOnly():boolean{return this.hasAttribute("read-only");}
  set readOnly(value:boolean){this.toggleAttribute("read-only",Boolean(value));}
  get label():string|null{return this.#label;}
  set label(value:string|null){if(value===null)this.removeAttribute("label");else this.setAttribute("label",String(value));}
  get phase():BreditorEditorPhase{return this.#phase;}
  get editor():LocalEditor|null{return this.#mount?.editor??null;}
  checkpointJson():string|null{return this.editor?.checkpointJson()??this.#checkpoint;}
  override focus(options?:FocusOptions):void{const editor=this.editor;if(editor)editor.focus();else super.focus(options);}
  retry():void{if(this.#phase==="failed"&&this.isConnected)this.#start();}

  attributeChangedCallback(name:string,_old:string|null,value:string|null):void{
   if(name==="initial-document")this.initialDocument=value;
   else if(name==="label")this.#label=value;
   else if(name==="read-only"){
    // Live while starting or ready: a pending opening applies it once the owner is ready.
    try{this.#mount?.update({readOnly:value!==null});}catch(error){this.#report(error);}
   }
  }
  connectedCallback():void{
   // Properties assigned before the element was upgraded shadow the accessors; replay them.
   for(const key of ["initialDocument","readOnly","label"] as const){
    if(Object.prototype.hasOwnProperty.call(this,key)){const own=this as unknown as Record<string,unknown>,value=own[key];delete own[key];own[key]=value;}
   }
   if(this.#teardownPending){this.#teardownPending=false;return;}// A synchronous move keeps the live owner.
   if(this.#phase==="idle")this.#start();
  }
  disconnectedCallback():void{
   // Defer teardown by one microtask: insertBefore/append moves disconnect and reconnect
   // synchronously, and the editor's DOM and listeners survive a same-document move.
   this.#teardownPending=true;
   queueMicrotask(()=>{if(this.#teardownPending&&!this.isConnected){this.#teardownPending=false;this.#stop();}});
  }
  adoptedCallback():void{
   // A new document needs new document-level listeners: always restart after adoption.
   if(this.#teardownPending){this.#teardownPending=false;this.#stop();}
  }

  #setPhase(phase:BreditorEditorPhase):void{
   this.#phase=phase;this.dataset["breditorPhase"]=phase;
   if(phase==="starting")this.setAttribute("aria-busy","true");else this.removeAttribute("aria-busy");
  }
  #emit<T>(type:string,detail:T):void{this.dispatchEvent(new CustomEvent<T>(type,{detail}));}
  #report(error:unknown):void{this.#emit<BreditorErrorDetail>("breditor-error",{error});}
  #ensureHost():HTMLDivElement{
   if(this.#host?.parentNode===this)return this.#host;
   // Children are created on connection, never in the constructor (custom element rules).
   const host=this.ownerDocument.createElement("div");host.className="breditor-editor-host";
   this.replaceChildren(host);this.#host=host;return host;
  }
  #start():void{
   this.#mount?.destroy();// Only a failed handle can remain here; destroying it is a no-op.
   const checkpoint=this.#checkpoint,seed=this.#initialDocument;
   // A mount on a host whose cancelled opening has not settled yet waits for it, so a
   // reconnect never fails with "This host already has an editor or pending opening".
   const current=mount(this.#ensureHost(),{...defaults,
    initial:checkpoint!==null?{kind:"checkpoint",checkpointJson:checkpoint}:seed!==null?{kind:"document",documentJson:seed}:{kind:"empty"},
    ...(this.readOnly?{readOnly:true}:{}),...(this.#label!==null?{label:this.#label}:{}),
    // The mount drops both callbacks before readiness and after destroy().
    onChange:(view,outcome)=>this.#emit<BreditorChangeDetail>("breditor-change",{view,outcome}),
    onError:error=>this.#report(error)});
   this.#mount=current;this.#setPhase("starting");
   current.ready.then(editor=>{
    if(this.#mount!==current)return;
    this.#checkpoint=null;this.#setPhase("ready");
    this.#emit<BreditorReadyDetail>("breditor-ready",{editor});
   },(error:unknown)=>{
    // A chain derived from ready must handle rejection; filter cancellation by destroy() out.
    if(isLocalEditorMountAbort(error)||this.#mount!==current)return;
    this.#setPhase("failed");this.#report(error);
   });
  }
  #stop():void{
   const current=this.#mount,editor=current?.editor??null;this.#mount=null;
   if(editor){try{this.#checkpoint=editor.checkpointJson();}catch(error){this.#report(error);}}
   current?.destroy();// Idempotent; releases the host for the next opening.
   this.#setPhase("idle");
  }
 };
}

/** Register `<breditor-editor>` (or another name) unless that name is already defined. */
export function defineBreditorEditorElement(options:BreditorEditorElementOptions,name="breditor-editor"):void{
 if(!customElements.get(name))customElements.define(name,createBreditorEditorElement(options));
}

declare global {
 interface HTMLElementEventMap {
  "breditor-ready":CustomEvent<BreditorReadyDetail>;
  "breditor-change":CustomEvent<BreditorChangeDetail>;
  "breditor-error":CustomEvent<BreditorErrorDetail>;
 }
}

import {randomUuid} from "@breditor/experimental-rich-content/rendering";
import {validatePlaceholderOption,resolveRichUi,checkRichToolbarContainer} from "@breditor/experimental-rich-content/rendering";
import {
 compileStandardSharedProfileV1,compileStandardStructuralSharedProfileV2,compileStandardLayoutSharedProfileV3,compileStandardRichSharedProfileV4,compileStandardRichSharedProfileV5,compileStandardRichSharedProfileV6,restoreSharedTypingEditor,restoreSharedGeneralEditor,supportsSharedGeneralRanges,SharedPersistentSession,SharedEditorError,mountSharedEditor,createStandardSharedToolbarV1,createStructuralSharedToolbarV2,createLayoutSharedToolbarV3,createRichSharedToolbarV4,createRichSharedToolbarV5,createRichSharedToolbarV6,
 type SharedRustProfile,type SharedProfileConfiguration,type SharedProfileConfigurationV2,type SharedProfileConfigurationV3,type SharedProfileConfigurationV4,type SharedProfileConfigurationV5,type SharedProfileConfigurationV6,type SharedProfileDescriptor,
 type SharedDomEditor,type SharedDomOptions,type SharedRichEditor,type SharedToolbarControl,
 type SharedDispatch,type SharedSaveState,type SharedRustOwner,type SharedRangePolicy,type SharedEditorOptions as SharedCoreOptions
} from "@breditor/collaboration";
import {createStartupPresentation,checkStartupRecoveryListener,type RichStartupRecoveryListener} from "./startup_presentation.js";
import type {RichSearchHost} from "@breditor/experimental-rich-content";
import type {SharedSearchResults} from "@breditor/collaboration";
import {supportsSharedSearchHistory,restoreSharedSearchEditor,sharedAiToolsHost,sharedAgentToolsHost} from "@breditor/collaboration";
import {initializeSharedRuntime,standardSharedProfileConfiguration,structuralSharedProfileConfigurationV2,layoutSharedProfileConfigurationV3,richSharedProfileConfigurationV4,richSharedProfileConfigurationV5,richSharedProfileConfigurationV6} from "./shared_profile.js";
import {checkSharedRestrictedEditing,type SharedRestrictedEditingOptions} from "./shared_restricted_editing.js";
import {checkSharedRichLanguage} from "./shared_language.js";
import {claimHost,awaitInitialization} from "./host.js";
import {emptyDocumentJson} from "./empty_document.js";
import {clipboardInterchangeOptions,type ClipboardInterchangeFactory} from "./clipboard_interchange.js";
import {validateMarkdownInputPolicy} from "@breditor/experimental-rich-content/rendering";
import type {RuntimeInput} from "./runtime_loader.js";
import {SharedEditorOpenError,type SharedEditorRecovery} from "./shared_open_error.js";
import {checkImageUrlOptions,type ImageUrlOptions} from "./image_url_options.js";
import {insertSharedImageFromUrl,insertSharedImageReference,sharedImageUrlControl} from "@breditor/collaboration";
import {RichImageUrlError,type RichImageReferenceRequest,type RichImageUrlRequest,type RichCheckedImageUrlPolicy,type RichImageUrlAssetStore} from "@breditor/experimental-rich-content";
export {SharedEditorOpenError,type SharedEditorRecovery} from "./shared_open_error.js";
import {SharedCrashSupervisor,checkSharedCrashRecoveryOptions,checkWatchdogRelayOptions,type SharedCrashRecoveryOptions} from "./shared_crash_recovery.js";
import {SharedRelaySync,type SharedRelayOptions} from "@breditor/collaboration";
import {RecoverableSharedSessionOwner,type RecoverableSharedEditorSession,type SharedRecoveryPolicy} from "./shared_crash_recovery_owner.js";

/** A durable journal, if present, always takes precedence over this first-opening seed. */
export type SharedInitial=
 |{kind:"resume"}
 |{kind:"empty";blockId?:string}
 |{kind:"document";documentJson:string}
 |{kind:"frame";frame:string}
 |{kind:"checkpoint";checkpointJson:string}
 |{kind:"typingCheckpoint";checkpointJson:string}
 |{kind:"generalCheckpoint";checkpointJson:string}
 |{kind:"generalTypingCheckpoint";checkpointJson:string};
/** Explicit new first-opening checkpoint tag. Existing durable keys are never inferred or migrated. */
export type SharedSearchInitial=Extract<SharedInitial,{kind:"resume"|"empty"|"document"|"frame"}>|{kind:"searchCheckpoint";checkpointJson:string};

export interface SharedEditorSessionOptions extends Omit<SharedDomOptions,"core"|"coreOwnership"|"toolbar"|"inlinePresentation"|"inlineTag"|"clipboardInterchange"> {
 host:HTMLElement;database:string;room:string;writer:string;initial?:SharedInitial;
 configuration?:SharedProfileConfiguration|SharedProfileConfigurationV2|SharedProfileConfigurationV3|SharedProfileConfigurationV4|SharedProfileConfigurationV5|SharedProfileConfigurationV6;additionalInlinePresentation?:unknown;
 /** Explicit native language. Omitted/1 retains original model11; 2 selects structural model12,
  * 3 layout model13, 4 the released frozen rich V4 (model14, journal15) and 5 rich V5: V4 with the
  * safeLinkV2 link policy (model15, journal16; links may also be mailto:, tel: or sms:) and 6 rich V6: V5 plus
  * the V1 parity grammar slices (model16, journal17; docs/RICH_LANGUAGE_V6.md). Never a default. */
 richLanguage?:1|2|3|4|5|6;
 readOnly?:boolean;
 /** Enforce the host’s editable blocks on a fresh or restored writer before opening its UI. */
 restrictedEditing?:SharedRestrictedEditingOptions;
 /** Immutable native history policy; omitted/explicit preserves existing defaults. */
 history?:"explicit"|"typing-v1";
 /** Explicit general replay/routing policy; never inferred from opaque checkpoint JSON. */
 rangeEditing?:SharedRangePolicy;
 runtimeInput?:RuntimeInput;signal?:AbortSignal;coreOptions?:Omit<SharedCoreOptions,"onError"|"searchHistory"|"initialRestrictedEditing">;
 onSaveState?:(state:SharedSaveState)=>void;
 /** Stop borrowed relay/presence/asset adapters before the native writer retires. Reporting errors cannot cancel close. */
 onClosing?:(editor:SharedEditorSession)=>void;
 /** Configuration only: do not publish edits from a toolbar factory. */
 toolbar?:(core:SharedRichEditor,standard:readonly SharedToolbarControl[],presentation:import("@breditor/experimental-rich-content").RichInlinePresentation)=>readonly SharedToolbarControl[];
 /** Configuration only, against this durable native owner before mounting. */
 clipboardInterchange?:ClipboardInterchangeFactory<SharedRichEditor>;
 /**
  * Opt-in "Image from URL" (docs/IMAGE_URL_INSERTION.md): the host fetch policy and the room's asset store.
  * Adds the `image-url` form control to the standard toolbar. Without it, URL insertion is refused.
  */
 imageUrl?:ImageUrlOptions;
 /**
  * Opt-in crash watchdog (docs/CRASH_RECOVERY.md): a crashed native writer is retired without reading it and
  * reopened in the same host from its durable journal (`initial: {kind: "resume"}`), never from a local snapshot.
  * The opening then returns a `RecoverableSharedEditorSession`. Omitted, the opening is unchanged.
  */
 crashRecovery?:SharedCrashRecoveryOptions;
 /**
  * Called once when startup validation rejected the native inline catalog and an independent second
  * validation passed (docs/WEBKIT_FAULT_RECOVERY.md). Record it as browser-engine fault evidence; the
  * opened editor is fully valid.
  */
 onStartupRecovery?:RichStartupRecoveryListener;
}
export interface SharedSearchEditorSessionOptions extends Omit<SharedEditorSessionOptions,"initial"|"history"|"rangeEditing"|"richLanguage"> {
 initial?:SharedSearchInitial;history:"explicit"|"typing-v1";rangeEditing:SharedRangePolicy;richLanguage:1|2|3|4|5|6;
}

/** Owns UI, exact local durability and the exclusive causal writer; transport remains optional. */
export interface SharedEditorSession extends SharedEditorRecovery {
 readonly surface:HTMLDivElement;readonly toolbar:HTMLDivElement;readonly status:HTMLParagraphElement;readonly recovered:boolean;
 /** Borrow for relay/presence integration. Do not dispose it or mutate it after close begins. */
 readonly core:SharedRichEditor;
 execute(request:SharedDispatch,focus?:boolean,revision?:string):void;
 select(...args:Parameters<SharedDomEditor["select"]>):void;
 focus():void;refreshAssets():void;
 /** Whether the shared owner uses the opt-in V6 cross-reference profile. */
 supportsCrossReferences():boolean;
 supportsCrossReferenceTargets():boolean;
 /** Stale or missing cross-reference fields in the current published document. */
 crossReferenceIssues():readonly import("@breditor/experimental-rich-content").RichCrossReferenceIssue[];
 setReadOnly(value:boolean,revision?:string):boolean;
 setRestrictedEditing(...args:Parameters<SharedDomEditor["setRestrictedEditing"]>):boolean;
 closeTypingGroup(revision?:string):boolean;
 search():RichSearchHost<SharedSearchResults>;
 /**
  * Borrowed port for the opt-in HTML source view (docs/HTML_SOURCE_VIEW.md): pass it to `mountSourceView`, or use
  * `createSharedSourceViewControl<"original">` in the toolbar. Needs `clipboardInterchange`. Export leaves the
  * selection alone; Apply is one guarded whole-document replacement (one writer-local Undo step).
  */
 source():import("@breditor/experimental-rich-content").RichDocumentSourceHost;
 writing():import("@breditor/experimental-rich-content").RichWritingToolsHost;
 fullscreen():import("@breditor/experimental-rich-content").RichFullscreenHost;
 /** Borrowed port for the opt-in selection toolbar and context menu; it never publishes. */
 contextUi():import("@breditor/experimental-rich-content").RichContextUiHost;
 /** Borrowed port for the opt-in AI rewrite and language-check tools (`mountSharedAiTools`); it never publishes by itself. */
 aiTools():import("@breditor/experimental-rich-content").RichAiToolsHost;
 /** Agent tool port (docs/AI_AGENT_TOOLS.md): applied plans are one guarded shared dispatch; pass a suggestion queue to file proposals. */
 agentTools(options?:import("@breditor/collaboration").SharedAgentToolsHostOptions):import("@breditor/experimental-rich-content").RichAgentToolsHost;
 setPlaceholderLabel(label:string|null):void;
 /** The validated chrome catalog from the `ui` option (English, direction-neutral by default). */
 uiLocale():import("@breditor/experimental-rich-content").RichUiLocale;
 /** The toolbar controls this session mounted (after the `toolbar` option). Read-only configuration, e.g. for `createSharedSlashCommands`. */
 toolbarControls():readonly SharedToolbarControl[];
 rangePolicy():SharedRangePolicy;
 /**
  * Load one image URL through the configured `imageUrl` policy and publish it at `position` (retained block ids,
  * read at `revision`, default the current one) as one guarded batch (one Undo step). Edits during the load,
  * local or remote, do not refuse it. Refused with a typed `RichImageUrlError` when no policy is configured, or
  * as `stale` when `position`'s anchor blocks were deleted or moved out before the image was ready.
  */
 insertImageFromUrl(request:RichImageUrlRequest,position:{parent:string|null;before:string|null},revision?:string):Promise<{readonly asset:string;readonly width:number;readonly height:number;readonly url:string}>;
 /**
  * Rich V6 reference image (docs/RICH_LANGUAGE_V6.md slice 6b): insert one image that stores a canonical public
  * `https:` URL instead of a host asset, as one guarded batch (one Undo step). Nothing is fetched; editors load it
  * only from origins in their `imageReferencePolicy`. Throws TypeError on a non-V6 owner, a URL that is not a
  * public `https:` URL, or blank alternative text. Returns the stored URL.
  */
 insertImageReference(request:RichImageReferenceRequest,position:{parent:string|null;before:string|null},revision?:string):string;
 /** Open the "Image from URL" form (for example from a slash-command item); a no-op when it is not configured. */
 openImageUrlForm():void;
 view():ReturnType<SharedRichEditor["view"]>;checkpointJson():string;state():SharedSaveState;
 flush():Promise<void>;retrySave():Promise<void>;
 /** Stops UI immediately. Failed saves retain the owner/lease for retry, never implicit discard. */
 close():Promise<void>;
 /** Explicitly abandon unsaved memory without deleting the last durable journal. */
 discardAndClose():Promise<void>;
}
/** Crash retirement of a shared owner: never reads the crashed native writer. Not part of the session API. */
let retireCrashedSharedEditor:(editor:SharedEditorSession,keepDom:boolean)=>Promise<SharedSaveState>;
let releaseCrashedSharedEditorDom:(editor:SharedEditorSession)=>void;
class SharedEditorSessionOwner implements SharedEditorSession {
 readonly surface:HTMLDivElement;readonly toolbar:HTMLDivElement;readonly status:HTMLParagraphElement;
 readonly recovered:boolean;readonly core:SharedRichEditor;
 #session:SharedPersistentSession;#dom:SharedDomEditor;#release:()=>void;#controls:readonly SharedToolbarControl[];#source:import("@breditor/experimental-rich-content").RichDocumentSourceHost|undefined;
 #phase:"active"|"closing"|"closed"="active";#closing:Promise<void>|undefined;
 #onClosing:SharedEditorSessionOptions["onClosing"];#onError:SharedEditorSessionOptions["onError"];#imageUrl:SharedImageUrl|undefined;
 #uiReleased=false;
 static{
  retireCrashedSharedEditor=(editor,keepDom)=>{if(!(editor instanceof SharedEditorSessionOwner))throw new TypeError("Expected a shared editor session");return editor.#retireCrashed(keepDom);};
  releaseCrashedSharedEditorDom=editor=>{if(editor instanceof SharedEditorSessionOwner)editor.#releaseUi();};
 }
 constructor(session:SharedPersistentSession,dom:SharedDomEditor,release:()=>void,options:Pick<SharedEditorSessionOptions,"onClosing"|"onError">,controls:readonly SharedToolbarControl[]=[],imageUrl?:SharedImageUrl){
  this.#session=session;this.#dom=dom;this.#release=release;this.#controls=Object.freeze([...controls]);this.#imageUrl=imageUrl;this.core=session.core;this.recovered=session.recovered;
  this.surface=dom.surface;this.toolbar=dom.toolbar;this.status=dom.status;
  this.#onClosing=options.onClosing;this.#onError=options.onError;
 }
 #active():void{if(this.#phase!=="active")throw Error("The shared editor is closing or closed");}
 execute(request:SharedDispatch,focus=true,revision?:string):void{this.#active();this.#dom.execute(request,focus,revision);}
 select(...args:Parameters<SharedDomEditor["select"]>):void{this.#active();this.#dom.select(...args);}
 focus():void{this.#active();this.#dom.focus();}
 refreshAssets():void{this.#active();this.#dom.refreshAssets();}
 supportsCrossReferences():boolean{this.#active();return this.#dom.supportsCrossReferences();}
 supportsCrossReferenceTargets():boolean{this.#active();return this.#dom.supportsCrossReferenceTargets();}
 crossReferenceIssues():ReturnType<SharedEditorSession["crossReferenceIssues"]>{this.#active();return this.#dom.crossReferenceIssues();}
 setReadOnly(value:boolean,revision?:string):boolean{this.#active();return this.#dom.setReadOnly(value,revision);}
 setRestrictedEditing(...args:Parameters<SharedEditorSession["setRestrictedEditing"]>):boolean{this.#active();return this.#dom.setRestrictedEditing(...args);}
 closeTypingGroup(revision?:string):boolean{this.#active();return this.#dom.closeTypingGroup(revision);}
 search():RichSearchHost<SharedSearchResults>{this.#active();return this.#dom;}
 source():import("@breditor/experimental-rich-content").RichDocumentSourceHost{this.#active();return this.#source??=this.#dom.documentSource();}
 writing():import("@breditor/experimental-rich-content").RichWritingToolsHost{this.#active();return this.#dom;}
 fullscreen():import("@breditor/experimental-rich-content").RichFullscreenHost{this.#active();return this.#dom;}
 contextUi():import("@breditor/experimental-rich-content").RichContextUiHost{this.#active();return this.#dom;}
 aiTools():import("@breditor/experimental-rich-content").RichAiToolsHost{this.#active();return sharedAiToolsHost(this.#dom);}
 agentTools(options?:import("@breditor/collaboration").SharedAgentToolsHostOptions):import("@breditor/experimental-rich-content").RichAgentToolsHost{this.#active();return sharedAgentToolsHost(this.#dom,options);}
 setPlaceholderLabel(label:string|null):void{this.#active();this.#dom.setPlaceholderLabel(label);}
 uiLocale():import("@breditor/experimental-rich-content").RichUiLocale{this.#active();return this.#dom.uiLocale();}
 toolbarControls():readonly SharedToolbarControl[]{return this.#controls;}
 historyPolicy():"explicit"|"typing-v1"{return this.core.view().historyGrouping==="typing-v1"?"typing-v1":"explicit";}
 rangePolicy():SharedRangePolicy{return this.core.view().rangeEditing??"original";}
 async insertImageFromUrl(request:RichImageUrlRequest,position:{parent:string|null;before:string|null},revision?:string):Promise<{readonly asset:string;readonly width:number;readonly height:number;readonly url:string}>{
  this.#active();const configured=this.#imageUrl;
  if(!configured)throw new RichImageUrlError("policy","No image URL policy is configured");
  return insertSharedImageFromUrl(this.core,configured.store,configured.policy,request,position,revision);
 }
 insertImageReference(request:RichImageReferenceRequest,position:{parent:string|null;before:string|null},revision?:string):string{
  this.#active();return insertSharedImageReference(this.core,request,position,revision);
 }
 openImageUrlForm():void{this.#active();this.#imageUrl?.open();}
 searchHistoryPolicy():"search-v1"|null{return this.core.searchHistoryPolicy();}
 view():ReturnType<SharedRichEditor["view"]>{return this.core.view();}
 checkpointJson():string{return this.core.checkpointJson();}
 state():SharedSaveState{return this.#session.state();}
 flush():Promise<void>{return this.#session.flush();}
 retrySave():Promise<void>{return this.#session.retry();}
 #retireUi():void{
  if(this.#phase!=="active")return;this.#phase="closing";
  this.surface.contentEditable="false";
  try{this.#onClosing?.(this);}catch(error){try{this.#onError?.(error);}catch{/* Reporting cannot prevent durable retirement. */}}
  this.#uiReleased=true;try{this.#dom.dispose();}finally{this.#release();}
 }
 #releaseUi():void{if(this.#uiReleased)return;this.#uiReleased=true;try{this.#dom.dispose();}catch{/* A crashed owner's DOM release is best effort. */}finally{this.#release();}}
 /** Retire a crashed writer without reading its native state: stop borrowed adapters, settle the journal
  * writes it already staged, then release its lease without deleting the durable journal. Never rejects. */
 async #retireCrashed(keepDom:boolean):Promise<SharedSaveState>{
  if(this.#phase==="active"){
   this.#phase="closing";
   try{this.surface.contentEditable="false";}catch{/* Cosmetic. */}
   try{this.#onClosing?.(this);}catch(error){try{this.#onError?.(error);}catch{/* Reporting cannot prevent durable retirement. */}}
  }
  try{this.core.retire();}catch{/* JavaScript-only retirement of queued remote frames. */}
  if(!keepDom)this.#releaseUi();
  try{await this.#session.flush();}catch{/* A staged write that fails is reported as a lost edit. */}
  const state=this.#session.state();
  try{await this.#session.discardAndClose();}catch{/* A trapped native writer can fail to free; its lease is still released. */}
  this.#phase="closed";return state;
 }
 /** Stop UI immediately, then save and release. A failed close keeps the native owner/lease for retry. */
 close():Promise<void>{
  if(this.#closing)return this.#closing;
  if(this.#phase==="closed")return Promise.resolve();
  this.#retireUi();
  this.#closing=this.#session.close().then(()=>{this.#phase="closed";}).finally(()=>{this.#closing=undefined;});
  return this.#closing;
 }
 /** Explicit loss of unsaved memory only; the last durable journal is never deleted. */
 async discardAndClose():Promise<void>{this.#retireUi();await this.#session.discardAndClose();this.#phase="closed";}
}

type SharedImageUrl={readonly policy:RichCheckedImageUrlPolicy;readonly store:RichImageUrlAssetStore;open():void};
/** Open one exact persistent writer. Cancelling initialization does not cancel another consumer's Wasm. */
export function openSharedEditor(options:SharedEditorSessionOptions&{crashRecovery:SharedCrashRecoveryOptions}):Promise<RecoverableSharedEditorSession>;
export function openSharedEditor(options:SharedEditorSessionOptions):Promise<SharedEditorSession>;
export async function openSharedEditor(options:SharedEditorSessionOptions):Promise<SharedEditorSession>{
 if(options.crashRecovery!==undefined)return openRecoverableSharedEditor(options,false);
 return openSharedEditorFamily(options,false);
}
/** Separate exact search replay family. The host explicitly chooses language, ranges and grouping. */
export function openSharedSearchEditor(options:SharedSearchEditorSessionOptions&{crashRecovery:SharedCrashRecoveryOptions}):Promise<RecoverableSharedEditorSession>;
export function openSharedSearchEditor(options:SharedSearchEditorSessionOptions):Promise<SharedEditorSession>;
export async function openSharedSearchEditor(options:SharedSearchEditorSessionOptions):Promise<SharedEditorSession>{
 if(options.history===undefined||options.rangeEditing===undefined||options.richLanguage===undefined)throw new TypeError("Search startup requires explicit language, range and history policies");
 if(options.crashRecovery!==undefined)return openRecoverableSharedEditor(options,true);
 return openSharedEditorFamily(options,true);
}
/** The watchdog reopens only through the durable opening with `resume`: a missing journal refuses, never seeds. */
async function openRecoverableSharedEditor(options:SharedEditorSessionOptions|SharedSearchEditorSessionOptions,search:boolean):Promise<RecoverableSharedEditorSession>{
 const recovery=checkSharedCrashRecoveryOptions(options.crashRecovery);
 const {crashRecovery:_crashRecovery,signal,initial,readOnly:_readOnly,restrictedEditing:_restrictedEditing,coreOptions,onError,onSaveState,onClosing,...rest}=options;
 const openingCoreOptions=coreOptions?{...coreOptions}:undefined;
 const policy:SharedRecoveryPolicy={readOnly:options.readOnly,restricted:checkSharedRestrictedEditing(options.restrictedEditing)};let facade:RecoverableSharedSessionOwner|undefined;
 const supervisor=await SharedCrashSupervisor.open<SharedEditorSessionOwner>({
  host:options.host,options:recovery,onError,onSaveState,
  open:(callbacks,restart)=>openSharedEditorFamily({...rest,...callbacks,
   ...(openingCoreOptions?{coreOptions:openingCoreOptions}:{}),
   onClosing:()=>{if(facade)onClosing?.(facade);},
   ...(policy.readOnly!==undefined?{readOnly:policy.readOnly}:{}),
   ...(policy.restricted?{restrictedEditing:policy.restricted}:{}),
   ...(restart?{initial:{kind:"resume"},signal:restart.signal}:{...(initial!==undefined?{initial}:{}),...(signal?{signal}:{})})
  } as unknown as SharedEditorSessionOptions,search) as Promise<SharedEditorSessionOwner>,
  retire:(owner,keepDom)=>{
   const restricted=owner.core.restrictedEditingPolicy();
   policy.restricted=restricted?{policy:restricted}:undefined;
   return retireCrashedSharedEditor(owner,keepDom);
  },
  releaseDom:owner=>releaseCrashedSharedEditorDom(owner),
  ...(recovery.relay?{attach:(owner:SharedEditorSessionOwner)=>{
   const relayOptions=checkWatchdogRelayOptions((recovery.relay as (core:SharedEditorSessionOwner["core"])=>unknown)(owner.core));
   // Submit only journaled groups, so the room never holds groups a restarted writer lacks.
   return new SharedRelaySync(owner.core,{...relayOptions,persistLocal:()=>facade?facade.flush():owner.flush()} as SharedRelayOptions);
  }}:{}),
 });
 facade=new RecoverableSharedSessionOwner(supervisor as never,policy);return facade;
}
async function openSharedEditorFamily(options:SharedEditorSessionOptions|SharedSearchEditorSessionOptions,search:boolean):Promise<SharedEditorSession>{
 options={...options};
 const restricted=checkSharedRestrictedEditing(options.restrictedEditing);
 const coreOptions={...options.coreOptions};
 if("initialRestrictedEditing" in coreOptions)throw new TypeError("Use the top-level restrictedEditing option");
 validateMarkdownInputPolicy(options.inputRules);
 validatePlaceholderOption(options.placeholder);resolveRichUi(options.ui);if(options.toolbarContainer!==undefined&&options.host?.nodeType===1)checkRichToolbarContainer(options.toolbarContainer,options.host);
 if("searchHistory" in coreOptions&&coreOptions.searchHistory!==undefined)throw new TypeError("Use the separately named search startup factory");
 checkSharedRichLanguage(options.richLanguage);checkStartupRecoveryListener(options.onStartupRecovery);
 const imageUrl=checkImageUrlOptions(options.imageUrl);
 if(options.readOnly!==undefined&&typeof options.readOnly!=="boolean")throw new TypeError("readOnly must be Boolean");
 if(options.history!==undefined&&options.history!=="explicit"&&options.history!=="typing-v1")throw new TypeError("Expected history explicit or typing-v1");
 if(options.rangeEditing!==undefined&&options.rangeEditing!=="original"&&options.rangeEditing!=="general-v1")throw new TypeError("Expected rangeEditing original or general-v1");
 if((options.initial?.kind==="typingCheckpoint"||options.initial?.kind==="generalTypingCheckpoint")&&options.history==="explicit")throw new TypeError("A typing checkpoint requires its declared natural history policy");
 if((options.initial?.kind==="generalCheckpoint"||options.initial?.kind==="generalTypingCheckpoint")&&options.rangeEditing==="original")throw new TypeError("A general checkpoint requires its declared general-v1 range policy");
 const language=options.richLanguage??1;
 const initial=structuredClone(options.initial??{kind:"empty"}) as SharedInitial|SharedSearchInitial;
 if(!(search?["resume","empty","document","frame","searchCheckpoint"]:["resume","empty","document","frame","checkpoint","typingCheckpoint","generalCheckpoint","generalTypingCheckpoint"]).includes(initial.kind))throw new TypeError("Use the matching explicitly selected shared checkpoint discriminator");
 const history=options.history??(initial.kind==="typingCheckpoint"||initial.kind==="generalTypingCheckpoint"?"typing-v1":"explicit");
 const ranges=options.rangeEditing??(initial.kind==="generalCheckpoint"||initial.kind==="generalTypingCheckpoint"?"general-v1":"original");
 const configuration=structuredClone(options.configuration??(language===6?richSharedProfileConfigurationV6:language===5?richSharedProfileConfigurationV5:language===4?richSharedProfileConfigurationV4:language===3?layoutSharedProfileConfigurationV3:language===2?structuralSharedProfileConfigurationV2:standardSharedProfileConfiguration));
 const claim=claimHost(options.host,options.signal);
 let profile:SharedRustProfile|undefined,session:SharedPersistentSession|undefined,dom:SharedDomEditor|undefined;
 try{
  const runtime=await awaitInitialization(initializeSharedRuntime(options.runtimeInput),options.signal);claim.assert();
  profile=language===6?compileStandardRichSharedProfileV6(runtime,configuration as SharedProfileConfigurationV6):language===5?compileStandardRichSharedProfileV5(runtime,configuration as SharedProfileConfigurationV5):language===4?compileStandardRichSharedProfileV4(runtime,configuration as SharedProfileConfigurationV4):language===3?compileStandardLayoutSharedProfileV3(runtime,configuration as SharedProfileConfigurationV3):language===2?compileStandardStructuralSharedProfileV2(runtime,configuration as SharedProfileConfigurationV2):compileStandardSharedProfileV1(runtime,configuration as SharedProfileConfiguration);
  const factory=profile,binding=JSON.parse(factory.descriptor_json()) as SharedProfileDescriptor;
  if(options.placeholder!==undefined&&factory.placeholder_version?.()!=="1")throw new SharedEditorError("placeholder_unavailable","Use a matching native placeholder profile before opening durable storage");
  if(ranges==="general-v1"&&!supportsSharedGeneralRanges(factory))throw new SharedEditorError("general_range_unavailable","Use matching native general-range recovery before opening a durable general session");
  if(search&&!supportsSharedSearchHistory(factory))throw new SharedEditorError("search_history_unavailable","Use matching native search recovery before opening a search session");
  const presentation=createStartupPresentation(factory.inline_catalog_json(),options.additionalInlinePresentation,language,options.onStartupRecovery);
  const create=()=>{
    claim.assert();
    if(initial.kind==="resume")throw new SharedEditorError("session_missing","An exact durable shared journal is required to resume this writer");
    if(initial.kind==="frame")return factory.join_frame(options.room,options.writer,initial.frame);
    if(initial.kind==="searchCheckpoint")return restoreSharedSearchEditor(factory,options.room,initial.checkpointJson);
    if(initial.kind==="checkpoint")return factory.restore(options.room,initial.checkpointJson);
    if(initial.kind==="typingCheckpoint")return restoreSharedTypingEditor(factory,options.room,initial.checkpointJson);
    if(initial.kind==="generalCheckpoint"||initial.kind==="generalTypingCheckpoint")return restoreSharedGeneralEditor(factory,options.room,initial.checkpointJson,initial.kind==="generalTypingCheckpoint"?"typing-v1":"explicit");
    const block=initial.kind==="empty"?initial.blockId??randomUuid():undefined;
    const raw=factory.create(initial.kind==="document"?initial.documentJson:emptyDocumentJson(binding,options.room,block!),options.writer);
    if(block)selectInitialCaret(raw,block);
    return raw;
   };
  const persistence={database:options.database,room:options.room,writer:options.writer,richLanguage:language,history,create,
   editor:{...coreOptions,...(restricted?{initialRestrictedEditing:restricted.policy}:{}),...(options.onError?{onError:options.onError}:{})},
   ...(options.onSaveState?{onState:options.onSaveState}:{}),...(options.onError?{onError:options.onError}:{})
  };
  session=search?await SharedPersistentSession.openSearch({...persistence,rangeEditing:ranges,selectionEditing:"original",restoreSearch:checkpoint=>{claim.assert();return restoreSharedSearchEditor(factory,options.room,checkpoint);}}):await SharedPersistentSession.open({...persistence,...(ranges==="general-v1"?{rangeEditing:ranges}:{}),restore:(checkpoint,storedHistory,storedRanges="original")=>{claim.assert();return storedRanges==="general-v1"?restoreSharedGeneralEditor(factory,options.room,checkpoint,storedHistory):storedHistory==="typing-v1"?restoreSharedTypingEditor(factory,options.room,checkpoint):factory.restore(options.room,checkpoint);}});
  claim.assert();
  if(options.readOnly!==undefined)session.core.setReadOnly(options.readOnly);
  let mounted:SharedDomEditor|undefined;
  const imageUrlStatus=imageUrl?options.host.ownerDocument.createElement("span"):undefined;
  const core=session.core,urlControl=imageUrl&&imageUrlStatus?sharedImageUrlControl({...imageUrl,chrome:()=>{
   const editor=mounted;
   return editor?{status:imageUrlStatus,uiLocale:()=>editor.uiLocale()}:undefined;
  },onError:error=>options.onError?.(error)}):undefined;
  const languageToolbar=language===6?createRichSharedToolbarV6(core,presentation,options.embeds?{embeds:options.embeds}:{}):language===5?createRichSharedToolbarV5(core,presentation):language===4?createRichSharedToolbarV4(core,presentation):language===3?createLayoutSharedToolbarV3(core,presentation):language===2?createStructuralSharedToolbarV2(core,presentation):createStandardSharedToolbarV1(core,presentation);
  const standard=urlControl?Object.freeze([...languageToolbar,urlControl.control]):languageToolbar,toolbar=options.toolbar?.(core,standard,presentation)??standard;
  const {clipboardInterchange:interchangeFactory,imageUrl:_imageUrl,onStartupRecovery:_onStartupRecovery,...domOptions}=options,interchange=clipboardInterchangeOptions(interchangeFactory,core);
  claim.assert();dom=mountSharedEditor(options.host,{...domOptions,typeAround:options.typeAround??true,gapCursor:options.gapCursor??true,...interchange,core,coreOwnership:"borrow",inlinePresentation:presentation,toolbar});mounted=dom;claim.assert();
  // A live peer publication refreshes the editor revision status during an image load.
  if(imageUrlStatus&&urlControl&&toolbar.some(control=>control.id===urlControl.control.id)){
   imageUrlStatus.setAttribute("role","status");
   imageUrlStatus.dataset["sharedImageUrlStatus"]="";
   dom.uiLocale().applyChrome(imageUrlStatus);
   dom.status.after(imageUrlStatus);
  }
  return new SharedEditorSessionOwner(session,dom,claim.release,options,toolbar,imageUrl&&urlControl?{...imageUrl,open:()=>urlControl.spec.open()}:undefined);
 }catch(error){
  try{dom?.dispose();if(session)await session.close();}
  catch(closeError){throw new SharedEditorOpenError(new AggregateError([error,closeError],"Opening and durable cleanup failed"),session!);}
  finally{claim.rollback();}
  throw error;
 }finally{profile?.free();}
}

/** Prepare a fresh empty writer before its first exact save, using the native opaque observation. */
function selectInitialCaret(raw:SharedRustOwner,block:string):void{
 try{
  const observation=raw.observe();
  try{const point={block,offset:"0",affinity:"after"};raw.set_selection(observation,JSON.stringify({kind:"text",anchor:point,focus:point}));}
  finally{observation.free();}
 }catch(error){raw.free();throw error;}
}

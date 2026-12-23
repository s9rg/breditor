import {randomUuid} from "@breditor/experimental-rich-content/rendering";
/** Explicit top-level document session; ordinary/general startup and durable discriminators remain closed. */
import {validatePlaceholderOption,resolveRichUi,checkRichToolbarContainer} from "@breditor/experimental-rich-content/rendering";
import {compileStandardSharedProfileV1,compileStandardStructuralSharedProfileV2,compileStandardLayoutSharedProfileV3,compileStandardRichSharedProfileV4,compileStandardRichSharedProfileV5,compileStandardRichSharedProfileV6,supportsSharedDocumentSelection,restoreSharedDocumentEditor,restoreSharedGeneralEditor,restoreSharedTypingEditor,SharedPersistentSession,SharedEditorError,mountSharedDocumentEditor,createStandardSharedToolbarV1,createStructuralSharedToolbarV2,createLayoutSharedToolbarV3,createRichSharedToolbarV4,createRichSharedToolbarV5,createRichSharedToolbarV6,type SharedRustProfile,type SharedProfileConfiguration,type SharedProfileConfigurationV2,type SharedProfileConfigurationV3,type SharedProfileConfigurationV4,type SharedProfileConfigurationV5,type SharedProfileConfigurationV6,type SharedProfileDescriptor,type SharedRustOwner,type SharedRichEditor,type SharedDomEditor,type SharedDocumentDomOptions,type SharedToolbarControl,type SharedEditorOptions,type SharedSaveState,type SharedDocumentView,type SharedDispatch} from "@breditor/collaboration";
import {createStartupPresentation,checkStartupRecoveryListener} from "./startup_presentation.js";
import type {RichSearchHost} from "@breditor/experimental-rich-content";
import type {SharedSearchResults} from "@breditor/collaboration";
import {supportsSharedSearchHistory,restoreSharedSearchEditor,sharedAiToolsHost,sharedAgentToolsHost} from "@breditor/collaboration";
import {initializeSharedRuntime,standardSharedProfileConfiguration,structuralSharedProfileConfigurationV2,layoutSharedProfileConfigurationV3,richSharedProfileConfigurationV4,richSharedProfileConfigurationV5,richSharedProfileConfigurationV6} from "./shared_profile.js";
import {checkSharedRestrictedEditing} from "./shared_restricted_editing.js";
import {checkSharedRichLanguage} from "./shared_language.js";
import {claimHost,awaitInitialization} from "./host.js";
import {emptyDocumentJson} from "./empty_document.js";
import {clipboardInterchangeOptions,type ClipboardInterchangeFactory} from "./clipboard_interchange.js";
import {validateMarkdownInputPolicy} from "@breditor/experimental-rich-content/rendering";
import type {SharedInitial,SharedSearchInitial,SharedEditorSessionOptions} from "./shared_session.js";
import {SharedDocumentEditorOpenError,type SharedDocumentEditorRecovery} from "./shared_document_open_error.js";
export {SharedDocumentEditorOpenError,type SharedDocumentEditorRecovery} from "./shared_document_open_error.js";
import {SharedCrashSupervisor,checkSharedCrashRecoveryOptions,checkWatchdogRelayOptions,type SharedCrashRecoveryOptions,type SharedDocumentRelayFactory} from "./shared_crash_recovery.js";
import {createSharedDocumentRelaySync,type SharedDocumentRelayOptions} from "@breditor/collaboration";
import {RecoverableSharedDocumentSessionOwner,type RecoverableSharedDocumentEditorSession,type SharedRecoveryPolicy} from "./shared_crash_recovery_owner.js";

export type SharedDocumentInitial=Extract<SharedInitial,{kind:"resume"|"empty"|"document"|"frame"}>
 |{kind:"documentCheckpoint";checkpointJson:string}
 |{kind:"documentTypingCheckpoint";checkpointJson:string};
export interface SharedDocumentEditorSessionOptions extends Omit<SharedDocumentDomOptions,"core"|"coreOwnership"|"toolbar"|"inlinePresentation"|"inlineTag"|"clipboardInterchange">,Pick<SharedEditorSessionOptions,"host"|"database"|"room"|"writer"|"configuration"|"additionalInlinePresentation"|"richLanguage"|"readOnly"|"restrictedEditing"|"history"|"runtimeInput"|"signal"|"onSaveState"|"onStartupRecovery"> {
 /** Opt-in crash watchdog (docs/CRASH_RECOVERY.md#shared-editors); `relay` returns document relay options. */
 crashRecovery?:SharedCrashRecoveryOptions<SharedDocumentRelayFactory>;
 initial?:SharedDocumentInitial;rangeEditing?:"general-v1";
 coreOptions?:Omit<SharedEditorOptions<"document-v1">,"selectionEditing"|"onError"|"searchHistory"|"initialRestrictedEditing">;
 onClosing?:(editor:SharedDocumentEditorSession)=>void;
 toolbar?:(core:SharedRichEditor<"document-v1">,standard:readonly SharedToolbarControl<"document-v1">[],presentation:import("@breditor/experimental-rich-content").RichInlinePresentation)=>readonly SharedToolbarControl<"document-v1">[];
 clipboardInterchange?:ClipboardInterchangeFactory<SharedRichEditor<"document-v1">>;
}
export interface SharedDocumentSearchEditorSessionOptions extends Omit<SharedDocumentEditorSessionOptions,"initial"|"history"|"richLanguage"> {
 initial?:SharedSearchInitial;history:"explicit"|"typing-v1";richLanguage:1|2|3|4|5|6;
}
/** Borrow the actual document owner; relay/presence adapters require their own explicit compatible policy. */
export interface SharedDocumentEditorSession extends SharedDocumentEditorRecovery {
 readonly surface:HTMLDivElement;readonly toolbar:HTMLDivElement;readonly status:HTMLParagraphElement;readonly recovered:boolean;
 readonly core:SharedRichEditor<"document-v1">;
 execute(request:SharedDispatch,focus?:boolean,revision?:string):void;
 select(...args:Parameters<SharedDomEditor<"document-v1">["select"]>):void;
 selectDocument(...args:Parameters<SharedDomEditor<"document-v1">["selectDocument"]>):void;
 replaceDocumentPlainText(...args:Parameters<SharedDomEditor<"document-v1">["replaceDocumentPlainText"]>):void;
 pasteDocumentClipboard(...args:Parameters<SharedDomEditor<"document-v1">["pasteDocumentClipboard"]>):void;
 collapseDocumentSelection(...args:Parameters<SharedDomEditor<"document-v1">["collapseDocumentSelection"]>):void;
 focus():void;refreshAssets():void;
 /** Whether the shared owner uses the opt-in V6 cross-reference profile. */
 supportsCrossReferences():boolean;
 supportsCrossReferenceTargets():boolean;
 /** Stale or missing cross-reference fields in the current published document. */
 crossReferenceIssues():readonly import("@breditor/experimental-rich-content").RichCrossReferenceIssue[];
 setReadOnly(value:boolean,revision?:string):boolean;
 setRestrictedEditing(...args:Parameters<SharedDomEditor<"document-v1">["setRestrictedEditing"]>):boolean;
 closeTypingGroup(revision?:string):boolean;
 search():RichSearchHost<SharedSearchResults>;
 writing():import("@breditor/experimental-rich-content").RichWritingToolsHost;
 fullscreen():import("@breditor/experimental-rich-content").RichFullscreenHost;
 /**
  * Borrowed port for the opt-in HTML source view (docs/HTML_SOURCE_VIEW.md): pass it to `mountSourceView`, or use
  * `createSharedSourceViewControl` in the toolbar. Needs `clipboardInterchange`; Apply is one guarded whole-document paste.
  */
 source():import("@breditor/experimental-rich-content").RichDocumentSourceHost;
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
 toolbarControls():readonly SharedToolbarControl<"document-v1">[];
 view():SharedDocumentView;state():SharedSaveState;flush():Promise<void>;retrySave():Promise<void>;
}
/** Crash retirement of a document owner: never reads the crashed native writer. Not part of the session API. */
let retireCrashedDocumentEditor:(editor:SharedDocumentEditorSession,keepDom:boolean)=>Promise<SharedSaveState>;
let releaseCrashedDocumentEditorDom:(editor:SharedDocumentEditorSession)=>void;
class DocumentSessionOwner implements SharedDocumentEditorSession {
 readonly surface:HTMLDivElement;readonly toolbar:HTMLDivElement;readonly status:HTMLParagraphElement;readonly recovered:boolean;readonly core:SharedRichEditor<"document-v1">;
 #session:SharedPersistentSession<"document-v1">;#dom:SharedDomEditor<"document-v1">;#release:()=>void;#options:Omit<SharedDocumentEditorSessionOptions,"initial">;#controls:readonly SharedToolbarControl<"document-v1">[];
 #phase:"active"|"closing"|"closed"="active";#closing:Promise<void>|undefined;#uiReleased=false;
 static{
  retireCrashedDocumentEditor=(editor,keepDom)=>{if(!(editor instanceof DocumentSessionOwner))throw new TypeError("Expected a shared document editor session");return editor.#retireCrashed(keepDom);};
  releaseCrashedDocumentEditorDom=editor=>{if(editor instanceof DocumentSessionOwner)editor.#releaseUi();};
 }
 constructor(session:SharedPersistentSession<"document-v1">,dom:SharedDomEditor<"document-v1">,release:()=>void,options:Omit<SharedDocumentEditorSessionOptions,"initial">,controls:readonly SharedToolbarControl<"document-v1">[]=[]){this.#controls=Object.freeze([...controls]);this.#session=session;this.#dom=dom;this.#release=release;this.#options=options;this.core=session.core;this.recovered=session.recovered;this.surface=dom.surface;this.toolbar=dom.toolbar;this.status=dom.status;}
 #active():void{if(this.#phase!=="active")throw Error("The shared document editor is closing or closed");}
 toolbarControls():readonly SharedToolbarControl<"document-v1">[]{return this.#controls;}
 selectionPolicy():"document-v1"{return "document-v1";}rangePolicy():"general-v1"{return "general-v1";}
 historyPolicy():"explicit"|"typing-v1"{return this.core.view().historyGrouping==="typing-v1"?"typing-v1":"explicit";}
 searchHistoryPolicy():"search-v1"|null{return this.core.searchHistoryPolicy();}
 execute(...args:Parameters<SharedDocumentEditorSession["execute"]>):void{this.#active();this.#dom.execute(...args);}
 select(...args:Parameters<SharedDocumentEditorSession["select"]>):void{this.#active();this.#dom.select(...args);}
 selectDocument(...args:Parameters<SharedDocumentEditorSession["selectDocument"]>):void{this.#active();this.#dom.selectDocument(...args);}
 replaceDocumentPlainText(...args:Parameters<SharedDocumentEditorSession["replaceDocumentPlainText"]>):void{this.#active();this.#dom.replaceDocumentPlainText(...args);}
 pasteDocumentClipboard(...args:Parameters<SharedDocumentEditorSession["pasteDocumentClipboard"]>):void{this.#active();this.#dom.pasteDocumentClipboard(...args);}
 collapseDocumentSelection(...args:Parameters<SharedDocumentEditorSession["collapseDocumentSelection"]>):void{this.#active();this.#dom.collapseDocumentSelection(...args);}
 focus():void{this.#active();this.#dom.focus();}refreshAssets():void{this.#active();this.#dom.refreshAssets();}
 supportsCrossReferences():boolean{this.#active();return this.#dom.supportsCrossReferences();}
 supportsCrossReferenceTargets():boolean{this.#active();return this.#dom.supportsCrossReferenceTargets();}
 crossReferenceIssues():ReturnType<SharedDocumentEditorSession["crossReferenceIssues"]>{this.#active();return this.#dom.crossReferenceIssues();}
 setReadOnly(...args:Parameters<SharedDocumentEditorSession["setReadOnly"]>):boolean{this.#active();return this.#dom.setReadOnly(...args);}
 setRestrictedEditing(...args:Parameters<SharedDocumentEditorSession["setRestrictedEditing"]>):boolean{this.#active();return this.#dom.setRestrictedEditing(...args);}
 closeTypingGroup(...args:Parameters<SharedDocumentEditorSession["closeTypingGroup"]>):boolean{this.#active();return this.#dom.closeTypingGroup(...args);}
 search():RichSearchHost<SharedSearchResults>{this.#active();return this.#dom;}
 writing():import("@breditor/experimental-rich-content").RichWritingToolsHost{this.#active();return this.#dom;}
 fullscreen():import("@breditor/experimental-rich-content").RichFullscreenHost{this.#active();return this.#dom;}
 #source:import("@breditor/experimental-rich-content").RichDocumentSourceHost|undefined;
 source():import("@breditor/experimental-rich-content").RichDocumentSourceHost{this.#active();return this.#source??=this.#dom.documentSource();}
 contextUi():import("@breditor/experimental-rich-content").RichContextUiHost{this.#active();return this.#dom;}
 aiTools():import("@breditor/experimental-rich-content").RichAiToolsHost{this.#active();return sharedAiToolsHost(this.#dom);}
 agentTools(options?:import("@breditor/collaboration").SharedAgentToolsHostOptions):import("@breditor/experimental-rich-content").RichAgentToolsHost{this.#active();return sharedAgentToolsHost(this.#dom,options);}
 setPlaceholderLabel(label:string|null):void{this.#active();this.#dom.setPlaceholderLabel(label);}
 uiLocale():import("@breditor/experimental-rich-content").RichUiLocale{this.#active();return this.#dom.uiLocale();}
 view():SharedDocumentView{return this.core.view();}checkpointJson():string{return this.core.checkpointJson();}
 state():SharedSaveState{return this.#session.state();}flush():Promise<void>{return this.#session.flush();}retrySave():Promise<void>{return this.#session.retry();}
 #retireUi():void{
  if(this.#phase!=="active")return;this.#phase="closing";this.surface.contentEditable="false";
  try{this.#options.onClosing?.(this);}catch(error){try{this.#options.onError?.(error);}catch{/* Reporting cannot cancel durable retirement. */}}
  this.#uiReleased=true;try{this.#dom.dispose();}finally{this.#release();}
 }
 #releaseUi():void{if(this.#uiReleased)return;this.#uiReleased=true;try{this.#dom.dispose();}catch{/* A crashed owner's DOM release is best effort. */}finally{this.#release();}}
 /** Same contract as the original-family crash retirement: settle staged journal writes, keep the journal. */
 async #retireCrashed(keepDom:boolean):Promise<SharedSaveState>{
  if(this.#phase==="active"){
   this.#phase="closing";try{this.surface.contentEditable="false";}catch{/* Cosmetic. */}
   try{this.#options.onClosing?.(this);}catch(error){try{this.#options.onError?.(error);}catch{/* Reporting cannot cancel durable retirement. */}}
  }
  try{this.core.retire();}catch{/* JavaScript-only retirement of queued remote frames. */}
  if(!keepDom)this.#releaseUi();
  try{await this.#session.flush();}catch{/* A staged write that fails is reported as a lost edit. */}
  const state=this.#session.state();
  try{await this.#session.discardAndClose();}catch{/* A trapped native writer can fail to free; its lease is still released. */}
  this.#phase="closed";return state;
 }
 close():Promise<void>{if(this.#closing)return this.#closing;if(this.#phase==="closed")return Promise.resolve();this.#retireUi();this.#closing=this.#session.close().then(()=>{this.#phase="closed";}).finally(()=>{this.#closing=undefined;});return this.#closing;}
 async discardAndClose():Promise<void>{this.#retireUi();await this.#session.discardAndClose();this.#phase="closed";}
}
/** Separate explicit durable family; a stored journal takes precedence over the first-opening seed. */
export function openSharedDocumentEditor(options:SharedDocumentEditorSessionOptions&{crashRecovery:SharedCrashRecoveryOptions<SharedDocumentRelayFactory>}):Promise<RecoverableSharedDocumentEditorSession>;
export function openSharedDocumentEditor(options:SharedDocumentEditorSessionOptions):Promise<SharedDocumentEditorSession>;
export async function openSharedDocumentEditor(options:SharedDocumentEditorSessionOptions):Promise<SharedDocumentEditorSession>{
 if(options.crashRecovery!==undefined)return openRecoverableDocumentEditor(options,false);
 return openDocumentEditorFamily(options,false);
}
/** Explicit search checkpoint/storage selection, retaining the same typed document UI and writer closure. */
export function openSharedDocumentSearchEditor(options:SharedDocumentSearchEditorSessionOptions&{crashRecovery:SharedCrashRecoveryOptions<SharedDocumentRelayFactory>}):Promise<RecoverableSharedDocumentEditorSession>;
export function openSharedDocumentSearchEditor(options:SharedDocumentSearchEditorSessionOptions):Promise<SharedDocumentEditorSession>;
export async function openSharedDocumentSearchEditor(options:SharedDocumentSearchEditorSessionOptions):Promise<SharedDocumentEditorSession>{
 if(options.history===undefined||options.richLanguage===undefined)throw new TypeError("Search startup requires explicit language and history policies");
 if(options.crashRecovery!==undefined)return openRecoverableDocumentEditor(options,true);
 return openDocumentEditorFamily(options,true);
}
/** The watchdog reopens only through the durable document opening with `resume`; it never seeds a writer. */
async function openRecoverableDocumentEditor(options:SharedDocumentEditorSessionOptions|SharedDocumentSearchEditorSessionOptions,search:boolean):Promise<RecoverableSharedDocumentEditorSession>{
 const recovery=checkSharedCrashRecoveryOptions(options.crashRecovery);
 const {crashRecovery:_crashRecovery,signal,initial,readOnly:_readOnly,restrictedEditing:_restrictedEditing,coreOptions,onError,onSaveState,onClosing,...rest}=options;
 const openingCoreOptions=coreOptions?{...coreOptions}:undefined;
 const policy:SharedRecoveryPolicy={readOnly:options.readOnly,restricted:checkSharedRestrictedEditing(options.restrictedEditing)};let facade:RecoverableSharedDocumentSessionOwner|undefined;
 const supervisor=await SharedCrashSupervisor.open<DocumentSessionOwner>({
  host:options.host,options:recovery,onError,onSaveState,
  open:(callbacks,restart)=>openDocumentEditorFamily({...rest,...callbacks,
   ...(openingCoreOptions?{coreOptions:openingCoreOptions}:{}),
   onClosing:()=>{if(facade)onClosing?.(facade);},
   ...(policy.readOnly!==undefined?{readOnly:policy.readOnly}:{}),
   ...(policy.restricted?{restrictedEditing:policy.restricted}:{}),
   ...(restart?{initial:{kind:"resume"},signal:restart.signal}:{...(initial!==undefined?{initial}:{}),...(signal?{signal}:{})})
  } as unknown as SharedDocumentEditorSessionOptions,search) as Promise<DocumentSessionOwner>,
  retire:(owner,keepDom)=>{
   const restricted=owner.core.restrictedEditingPolicy();
   policy.restricted=restricted?{policy:restricted}:undefined;
   return retireCrashedDocumentEditor(owner,keepDom);
  },
  releaseDom:owner=>releaseCrashedDocumentEditorDom(owner),
  ...(recovery.relay?{attach:(owner:DocumentSessionOwner)=>{
   const relayOptions=checkWatchdogRelayOptions((recovery.relay as (core:DocumentSessionOwner["core"])=>unknown)(owner.core));
   return createSharedDocumentRelaySync(owner.core,{...relayOptions,persistLocal:()=>facade?facade.flush():owner.flush()} as SharedDocumentRelayOptions);
  }}:{}),
 });
 facade=new RecoverableSharedDocumentSessionOwner(supervisor as never,policy);return facade;
}
async function openDocumentEditorFamily(options:SharedDocumentEditorSessionOptions|SharedDocumentSearchEditorSessionOptions,search:boolean):Promise<SharedDocumentEditorSession>{
 options={...options};
 const restricted=checkSharedRestrictedEditing(options.restrictedEditing);
 const coreOptions={...options.coreOptions};
 if("initialRestrictedEditing" in coreOptions)throw new TypeError("Use the top-level restrictedEditing option");
 validateMarkdownInputPolicy(options.inputRules);
 validatePlaceholderOption(options.placeholder);resolveRichUi(options.ui);if(options.toolbarContainer!==undefined&&options.host?.nodeType===1)checkRichToolbarContainer(options.toolbarContainer,options.host);
 if("searchHistory" in coreOptions&&coreOptions.searchHistory!==undefined)throw new TypeError("Use the separately named search startup factory");
 if(options.selectionEditing!=="document-v1")throw new TypeError("Expected explicit selectionEditing document-v1");
 if(options.rangeEditing!==undefined&&options.rangeEditing!=="general-v1")throw new TypeError("Document editing requires general-v1 ranges");
 checkSharedRichLanguage(options.richLanguage);checkStartupRecoveryListener(options.onStartupRecovery);
 if(options.readOnly!==undefined&&typeof options.readOnly!=="boolean")throw new TypeError("readOnly must be Boolean");
 if(options.history!==undefined&&options.history!=="explicit"&&options.history!=="typing-v1")throw new TypeError("Expected history explicit or typing-v1");
 const initial=structuredClone(options.initial??{kind:"empty"}) as SharedDocumentInitial|SharedSearchInitial;
 if(!(search?["resume","empty","document","frame","searchCheckpoint"]:["resume","empty","document","frame","documentCheckpoint","documentTypingCheckpoint"]).includes(initial.kind))throw new TypeError("Use an explicit matching document checkpoint discriminator");
 if(initial.kind==="documentTypingCheckpoint"&&options.history==="explicit")throw new TypeError("A document typing checkpoint requires natural history");
 const language=options.richLanguage??1,history=options.history??(initial.kind==="documentTypingCheckpoint"?"typing-v1":"explicit"),configuration=structuredClone(options.configuration??(language===6?richSharedProfileConfigurationV6:language===5?richSharedProfileConfigurationV5:language===4?richSharedProfileConfigurationV4:language===3?layoutSharedProfileConfigurationV3:language===2?structuralSharedProfileConfigurationV2:standardSharedProfileConfiguration));
 const claim=claimHost(options.host,options.signal);let profile:SharedRustProfile|undefined,session:SharedPersistentSession<"document-v1">|undefined,dom:SharedDomEditor<"document-v1">|undefined;
 try{
  const runtime=await awaitInitialization(initializeSharedRuntime(options.runtimeInput),options.signal);claim.assert();
  profile=language===6?compileStandardRichSharedProfileV6(runtime,configuration as SharedProfileConfigurationV6):language===5?compileStandardRichSharedProfileV5(runtime,configuration as SharedProfileConfigurationV5):language===4?compileStandardRichSharedProfileV4(runtime,configuration as SharedProfileConfigurationV4):language===3?compileStandardLayoutSharedProfileV3(runtime,configuration as SharedProfileConfigurationV3):language===2?compileStandardStructuralSharedProfileV2(runtime,configuration as SharedProfileConfigurationV2):compileStandardSharedProfileV1(runtime,configuration as SharedProfileConfiguration);
  const factory=profile,binding=JSON.parse(factory.descriptor_json()) as SharedProfileDescriptor;
  if(options.placeholder!==undefined&&factory.placeholder_version?.()!=="1")throw new SharedEditorError("placeholder_unavailable","Use a matching native placeholder profile before opening durable storage");
  if(!supportsSharedDocumentSelection(factory))throw new SharedEditorError("document_selection_unavailable","Use matching native document-family recovery before opening a durable document editor");
  if(search&&!supportsSharedSearchHistory(factory))throw new SharedEditorError("search_history_unavailable","Use matching native search recovery before opening a document search session");
  const presentation=createStartupPresentation(factory.inline_catalog_json(),options.additionalInlinePresentation,language,options.onStartupRecovery);
  const create=()=>{
    claim.assert();
    if(initial.kind==="resume")throw new SharedEditorError("session_missing","An exact durable document journal is required to resume this writer");
    if(initial.kind==="frame")return factory.join_frame(options.room,options.writer,initial.frame);
    if(initial.kind==="searchCheckpoint")return restoreSharedSearchEditor(factory,options.room,initial.checkpointJson);
    if(initial.kind==="documentCheckpoint"||initial.kind==="documentTypingCheckpoint")return restoreSharedDocumentEditor(factory,options.room,initial.checkpointJson,initial.kind==="documentTypingCheckpoint"?"typing-v1":"explicit");
    const block=initial.kind==="empty"?initial.blockId??randomUuid():undefined,raw=factory.create(initial.kind==="document"?initial.documentJson:emptyDocumentJson(binding,options.room,block!),options.writer);
    if(block)selectInitialCaret(raw,block);return raw;
   };
  const persistence={database:options.database,room:options.room,writer:options.writer,richLanguage:language,history,create,
   editor:{...coreOptions,...(restricted?{initialRestrictedEditing:restricted.policy}:{}),...(options.onError?{onError:options.onError}:{})},...(options.onSaveState?{onState:options.onSaveState}:{}),...(options.onError?{onError:options.onError}:{})
  };
  session=search?await SharedPersistentSession.openSearch({...persistence,rangeEditing:"general-v1",selectionEditing:"document-v1",restoreSearch:checkpoint=>{claim.assert();return restoreSharedSearchEditor(factory,options.room,checkpoint);}}):await SharedPersistentSession.openDocument({...persistence,restore:(checkpoint,storedHistory,storedRanges="original")=>{claim.assert();return storedRanges==="general-v1"?restoreSharedGeneralEditor(factory,options.room,checkpoint,storedHistory):storedHistory==="typing-v1"?restoreSharedTypingEditor(factory,options.room,checkpoint):factory.restore(options.room,checkpoint);},restoreDocument:(checkpoint,storedHistory)=>{claim.assert();return restoreSharedDocumentEditor(factory,options.room,checkpoint,storedHistory);}});
  claim.assert();if(options.readOnly!==undefined)session.core.setReadOnly(options.readOnly);
  const core=session.core,standard=language===6?createRichSharedToolbarV6(core,presentation,options.embeds?{embeds:options.embeds}:{}):language===5?createRichSharedToolbarV5(core,presentation):language===4?createRichSharedToolbarV4(core,presentation):language===3?createLayoutSharedToolbarV3(core,presentation):language===2?createStructuralSharedToolbarV2(core,presentation):createStandardSharedToolbarV1(core,presentation),toolbar=options.toolbar?.(core,standard,presentation)??standard;
  const {clipboardInterchange:interchangeFactory,onStartupRecovery:_onStartupRecovery,...domOptions}=options,interchange=clipboardInterchangeOptions(interchangeFactory,core);
  claim.assert();dom=mountSharedDocumentEditor(options.host,{...domOptions,typeAround:options.typeAround??true,gapCursor:options.gapCursor??true,...interchange,core,coreOwnership:"borrow",inlinePresentation:presentation,toolbar});claim.assert();return new DocumentSessionOwner(session,dom,claim.release,options,toolbar);
 }catch(error){try{dom?.dispose();if(session)await session.close();}catch(closeError){throw new SharedDocumentEditorOpenError(new AggregateError([error,closeError],"Document opening and durable cleanup failed"),session!);}finally{claim.rollback();}throw error;}
 finally{profile?.free();}
}
function selectInitialCaret(raw:SharedRustOwner,block:string):void{try{const observation=raw.observe();try{const point={block,offset:"0",affinity:"after"};raw.set_selection(observation,JSON.stringify({kind:"text",anchor:point,focus:point}));}finally{observation.free();}}catch(error){raw.free();throw error;}}

import {randomUuid} from "@breditor/experimental-rich-content/rendering";
import {compileStandardRichProfileV1,compileStandardStructuralRichProfileV2,compileStandardLayoutRichProfileV3,compileStandardRichProfileV4,compileStandardRichProfileV5,compileStandardRichProfileV6,createStandardRichToolbarV1,createStructuralRichToolbarV2,createLayoutRichToolbarV3,createRichToolbarV4,createRichToolbarV5,createRichToolbarV6,mountRichEditor,insertImageFiles,insertImageFromUrl,richLocalImageUrlControl,RichImageUrlError,type RichImageUrlRequest,type RichImageUrlAssetStore,type RichCheckedImageUrlPolicy,type RichCoreEditor,type RichCoreProfile,type RichDomEditor,type RichEditorOptions,type RichCommand,type RichView,type RichCommandOutcome,type RichAssetStore,type AssetInfo,type FlowPosition,type ToolbarControl,type RenderOptions} from "@breditor/experimental-rich-content";
import {validatePlaceholderOption,resolveRichUi,checkRichToolbarContainer} from "@breditor/experimental-rich-content/rendering";
import {refreshAssets,validateMarkdownInputPolicy} from "@breditor/experimental-rich-content/rendering";
import type {RichSearchHost} from "@breditor/experimental-rich-content";
import {withRichRubyBootstrapV1,withRichFootnoteBootstrapV1} from "@breditor/experimental-rich-content/rendering";
import {initializeLocalRuntime,type RuntimeInput} from "./runtime.js";
import {createStartupPresentation,checkStartupRecoveryListener,type RichStartupRecoveryListener} from "./startup_presentation.js";
import {checkImageUrlOptions,type ImageUrlOptions} from "./image_url_options.js";
import {claimHost,awaitInitialization,awaitOpeningOwner} from "./host.js";
import {emptyDocumentJson} from "./empty_document.js";
import {clipboardInterchangeOptions,type ClipboardInterchangeFactory} from "./clipboard_interchange.js";
import {checkCrashRecoveryOptions,CrashSupervisor,type CrashRecoveryOptions} from "./crash_recovery.js";
import {RecoverableLocalOwner,type RecoverableLocalEditor,type RecoveryPolicy} from "./crash_recovery_owner.js";
export const standardProfileBootstrapJson=JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:6,schema:{name:"breditor-editor/standard",version:1},extensions:[]});
/** Explicit bootstrap V7; neither old schema selectors nor saved checkpoints migrate. */
export const structuralProfileBootstrapJsonV2=JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:7,schema:{name:"breditor-editor/standard",version:2},extensions:[]});
export const layoutProfileBootstrapJsonV3=JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:8,schema:{name:"breditor-editor/standard",version:3},extensions:[]});
/** Explicit bootstrap V9 for the released, frozen rich V4 (V3 plus its eight slices).
 * V4's grammar and fingerprint are frozen, so V4 documents, checkpoints and histories may be
 * persisted locally, bound to the exact fingerprint (see `standardSchemaFingerprintV4`). */
export const profileBootstrapJsonV4=JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:9,schema:{name:"breditor-editor/standard",version:4},extensions:[]});
/** Frozen fingerprint of the stock V4 profile (`profileBootstrapJsonV4`, standard inline preset).
 * Saved stock V4 records bind it, e.g. `RichDocumentSessionStore.open(name,{richLanguage:4,
 * schemaFingerprint:standardSchemaFingerprintV4})`; a custom bootstrap binds its own
 * `profile.descriptor().schemaFingerprint`. It never changes: a grammar change is a new language. */
export const standardSchemaFingerprintV4="sha256:7ac98189f850119abd83956f49b82fdbdcc91a77033781fbde090ba931fccc77";
/** Opt-in ruby (furigana): the stock V4 bootstrap plus the `breditor-ruby/ruby` typed inline extension
 * (docs/RUBY_ANNOTATIONS.md). Not a grammar change: it compiles to its own fingerprint (`rubySchemaFingerprintV4`),
 * and the frozen stock V4 profile is unchanged. Pass it as `profileBootstrapJson` with `richLanguage: 4`. */
export const rubyProfileBootstrapJsonV4=withRichRubyBootstrapV1(profileBootstrapJsonV4);
/** Fingerprint of `rubyProfileBootstrapJsonV4`; saved ruby V4 records bind it. */
export const rubySchemaFingerprintV4="sha256:59b7d3c1fcbe2e85e23e526198312400e5732579d957a244d622c60a61194833";
/** Opt-in footnotes: the stock V4 bootstrap plus the `breditor-footnote/footnote` typed inline extension
 * (docs/FOOTNOTES.md). Not a grammar change: it compiles to its own fingerprint (`footnoteSchemaFingerprintV4`),
 * and the frozen stock V4 profile is unchanged. Pass it as `profileBootstrapJson` with `richLanguage: 4`. */
export const footnoteProfileBootstrapJsonV4=withRichFootnoteBootstrapV1(profileBootstrapJsonV4);
/** Fingerprint of `footnoteProfileBootstrapJsonV4`; saved footnote V4 records bind it. */
export const footnoteSchemaFingerprintV4="sha256:c960e68bdbbe4dde5ada640a2f6c35497223489a873b09b0b531b86e60d75523";
/** Explicit bootstrap V10 for rich V5: exactly V4's grammar, slices and rules with the
 * `safeLinkV2` link URL policy (links may also be canonical `mailto:`, `tel:` or `sms:`).
 * V5 has its own fingerprint; V5 records bind it like V4 records bind theirs. */
export const profileBootstrapJsonV5=JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:10,schema:{name:"breditor-editor/standard",version:5},extensions:[]});
/** Explicit bootstrap V11 for rich V6 (docs/RICH_LANGUAGE_V6.md): V5 plus the V1 parity grammar slices.
 * V6 is not frozen while its slices land, so its fingerprint may still change; V6 records bind the exact
 * fingerprint the matching native V6 profile reports and are refused, not misread, after a change. */
export const profileBootstrapJsonV6=JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:11,schema:{name:"breditor-editor/standard",version:6},extensions:[]});
/** Explicit local V6 profile with heading cross-references and its own checkpoint fingerprint. */
export const headingCrossReferenceProfileBootstrapJsonV6=JSON.stringify({...JSON.parse(profileBootstrapJsonV6),crossReferences:"headings-v1"});
/** Opt-in local V6 cross-references to bookmarks, headings, notes and captions, with text, number, page and
 * above/below displays (`crossReferences: "targets-v1"`), under their own schema fingerprint. */
export const crossReferenceProfileBootstrapJsonV6=JSON.stringify({...JSON.parse(profileBootstrapJsonV6),crossReferences:"targets-v1"});
/** Select the exact standard profile for one explicit local rich language. */
export function compileLocalLanguageProfile(runtime:Parameters<typeof compileStandardRichProfileV1>[0],language:1|2|3|4|5|6,bootstrapJson?:string):RichCoreProfile{
 return language===6?compileStandardRichProfileV6(runtime,bootstrapJson??profileBootstrapJsonV6):language===5?compileStandardRichProfileV5(runtime,bootstrapJson??profileBootstrapJsonV5):language===4?compileStandardRichProfileV4(runtime,bootstrapJson??profileBootstrapJsonV4):language===3?compileStandardLayoutRichProfileV3(runtime,bootstrapJson??layoutProfileBootstrapJsonV3):language===2?compileStandardStructuralRichProfileV2(runtime,bootstrapJson??structuralProfileBootstrapJsonV2):compileStandardRichProfileV1(runtime,bootstrapJson??standardProfileBootstrapJson);
}
/** The owner-bound stock toolbar of one explicit local rich language. */
export function localLanguageToolbar<P extends "original"|"document-v1">(core:RichCoreEditor<P>,presentation:Parameters<typeof createStandardRichToolbarV1>[1],language:1|2|3|4|5|6,embeds?:RenderOptions["embeds"]):readonly ToolbarControl<P>[]{
 return language===6?createRichToolbarV6(core,presentation,embeds?{embeds}:{}):language===5?createRichToolbarV5(core,presentation):language===4?createRichToolbarV4(core,presentation):language===3?createLayoutRichToolbarV3(core,presentation):language===2?createStructuralRichToolbarV2(core,presentation):createStandardRichToolbarV1(core,presentation);
}
/** Strict closed choice; an unknown future revision is never mapped to an older language. */
export function checkLocalRichLanguage(value:unknown):asserts value is 1|2|3|4|5|6|undefined{
 if(value!==undefined&&value!==1&&value!==2&&value!==3&&value!==4&&value!==5&&value!==6)throw new TypeError("Expected richLanguage 1, 2, 3, 4, 5 or 6");
}
export type LocalInitial={kind:"empty";documentId?:string;blockId?:string}|{kind:"document";documentJson:string}|{kind:"checkpoint";checkpointJson:string}|{kind:"typingCheckpoint";checkpointJson:string};
export interface LocalEditorOptions extends Omit<RichEditorOptions,"core"|"toolbar"|"inlinePresentation"|"inlineTag"|"clipboardInterchange"> {
 host:HTMLElement;initial?:LocalInitial;profileBootstrapJson?:string;additionalInlinePresentation?:unknown;
 /** Explicit native grammar; omitted/1 preserves V1, 2 selects structure, 3 adds layout and 4
  * selects the released, frozen rich V4 (layout plus its eight slices; persistable). 5 selects rich V5:
  * exactly V4 with the safeLinkV2 link policy (links may also be canonical mailto:, tel: or sms:). 6 selects rich
  * V6: V5 plus the V1 parity grammar slices (docs/RICH_LANGUAGE_V6.md; not frozen yet). Never a default. */
 richLanguage?:1|2|3|4|5|6;
 /** Initial live host policy, reapplied after checkpoint restore; not serialized permission. */
 readOnly?:boolean;
 /** Opt-in restricted mode: only the named block subtrees are editable (native admission); Tab moves between them. Live host policy, never saved. */
 restrictedEditing?:{readonly policy:import("@breditor/experimental-rich-content").RichRestrictedPolicy};
 /** Immutable native history policy; omitted/explicit preserves existing defaults. */
 history?:"explicit"|"typing-v1";
 runtimeInput?:RuntimeInput;signal?:AbortSignal;
 /** Created for this exact owner, after native compilation and before host mutation. */
 toolbar?:(core:RichCoreEditor,standard:readonly ToolbarControl[],presentation:import("@breditor/experimental-rich-content").RichInlinePresentation)=>readonly ToolbarControl[];
 /** Explicit opt-in, configured for this owner before mount. Do not publish edits in the factory. */
 clipboardInterchange?:ClipboardInterchangeFactory<RichCoreEditor>;
 /** Opt-in watchdog: restart a crashed owner in this host from its last exact checkpoint (docs/CRASH_RECOVERY.md). */
 crashRecovery?:CrashRecoveryOptions;
 /**
  * Opt-in "Image from URL" (docs/IMAGE_URL_INSERTION.md): the host fetch policy and the asset store that ingests the
  * verified bytes. Adds the `image-url` form control to the standard toolbar. Without it, URL insertion is refused.
  */
 imageUrl?:ImageUrlOptions;
 /**
  * Called once when startup validation rejected the native inline catalog and an independent second
  * validation passed (docs/WEBKIT_FAULT_RECOVERY.md). Record it as browser-engine fault evidence; the
  * opened editor is fully valid.
  */
 onStartupRecovery?:RichStartupRecoveryListener;
}
export interface LocalEditor {
 /** Whether the local owner uses the opt-in V6 heading cross-reference profile. */
 supportsCrossReferences():boolean;
 supportsCrossReferenceTargets():boolean;
 /** Stale or missing heading references in the current document. */
 crossReferenceIssues():readonly import("@breditor/experimental-rich-content").RichCrossReferenceIssue[];
 supportsRetainedAssetReferences():boolean;
 retainedAssetReferences(revision?:string):import("@breditor/experimental-rich-content").RichRetainedAssetReferencesRead;
 checkRetainedAssetReferences(read:import("@breditor/experimental-rich-content").RichRetainedAssetReferencesRead,revision?:string):void;
 /** Borrow optional native counts/outline controls without transferring this owner. */
 writing():import("@breditor/experimental-rich-content").RichWritingToolsHost;
 fullscreen():import("@breditor/experimental-rich-content").RichFullscreenHost;
 /** Borrowed port for the opt-in selection toolbar and context menu; it never publishes. */
 contextUi():import("@breditor/experimental-rich-content").RichContextUiHost;
 setPlaceholderLabel(label:string|null):void;
 /** The validated chrome catalog from the `ui` option (English, direction-neutral by default). */
 uiLocale():import("@breditor/experimental-rich-content").RichUiLocale;
 readonly surface:HTMLDivElement;readonly toolbar:HTMLDivElement;readonly status:HTMLParagraphElement;
 execute(command:RichCommand,focus?:boolean,revision?:string):RichCommandOutcome|"queued";
 /** Whether the native owner runs `replaceTriggerThen` (slash commands as one Undo step). */
 supportsTriggerComposite():boolean;
 /** Whether the native owner runs `commandGroup` (several commands as one Undo step; agent tools). */
 supportsCommandGroup():boolean;
 view():RichView;checkpointJson():string;focus():void;refreshAssets():void;
 checkpointJsonAsync?(signal?:AbortSignal):Promise<string>;
 setReadOnly(value:boolean,revision?:string):boolean;
 /** Install, replace or clear (`null`) the live restricted-editing policy. */
 setRestrictedEditing(policy:import("@breditor/experimental-rich-content").RichRestrictedPolicy|null,revision?:string):boolean;
 /** Select the next/previous editable region (Tab/Shift+Tab in restricted mode). */
 navigateRestrictedRegion(direction:"next"|"previous",revision?:string):RichCommandOutcome|"queued";
 closeTypingGroup(revision?:string):boolean;
 /** Borrow queued search/navigation UI; disposing its panel never disposes this owner. */
 search():RichSearchHost;
 /** Opt-in HTML source port (docs/HTML_SOURCE_VIEW.md); usable only when a clipboard interchange factory was supplied.
  * Export leaves the selection alone, and Apply is one native whole-document replacement (one Undo step). */
 source():import("@breditor/experimental-rich-content").RichDocumentSourceHost;
 insertImageFiles(store:RichAssetStore,files:readonly File[],position:FlowPosition):Promise<readonly AssetInfo[]>;
 /**
  * Load one image URL through the configured `imageUrl` policy and insert it at `position` as one Undo step.
  * Refused with a typed `RichImageUrlError` (`breditor_rich.image_url.policy`) when no policy is configured.
  */
 insertImageFromUrl(request:RichImageUrlRequest,position:FlowPosition):Promise<{readonly asset:string;readonly width:number;readonly height:number;readonly url:string}>;
 /** Open the "Image from URL" form (for example from a slash-command item); a no-op when it is not configured. */
 openImageUrlForm():void;
 dispose():void;
}
/** Headless native factory using the same original schema as the standard shared preset. */
export async function createLocalProfile(bootstrapJson=standardProfileBootstrapJson,runtimeInput?:RuntimeInput):Promise<RichCoreProfile>{
 return compileStandardRichProfileV1(await initializeLocalRuntime(runtimeInput),bootstrapJson);
}
/** Headless structural V2 factory; uses bootstrap V7 and a distinct native fingerprint. */
export async function createStructuralLocalProfileV2(bootstrapJson=structuralProfileBootstrapJsonV2,runtimeInput?:RuntimeInput):Promise<RichCoreProfile>{
 return compileStandardStructuralRichProfileV2(await initializeLocalRuntime(runtimeInput),bootstrapJson);
}
/** Explicit native layout V3 factory, also used by the matching visual V3 integration. */
export async function createLayoutLocalProfileV3(bootstrapJson=layoutProfileBootstrapJsonV3,runtimeInput?:RuntimeInput):Promise<RichCoreProfile>{
 return compileStandardLayoutRichProfileV3(await initializeLocalRuntime(runtimeInput),bootstrapJson);
}
/** Explicit headless rich V4 local profile factory (bootstrap V9); shared rooms use `createRichSharedProfileV4`. */
export async function createLocalProfileV4(bootstrapJson=profileBootstrapJsonV4,runtimeInput?:RuntimeInput):Promise<RichCoreProfile>{
 return compileStandardRichProfileV4(await initializeLocalRuntime(runtimeInput),bootstrapJson);
}
/** Explicit headless rich V5 local profile factory (bootstrap V10); shared rooms use `createRichSharedProfileV5`. */
export async function createLocalProfileV5(bootstrapJson=profileBootstrapJsonV5,runtimeInput?:RuntimeInput):Promise<RichCoreProfile>{
 return compileStandardRichProfileV5(await initializeLocalRuntime(runtimeInput),bootstrapJson);
}
/** Explicit headless rich V6 local profile factory (bootstrap V11). */
export async function createLocalProfileV6(bootstrapJson=profileBootstrapJsonV6,runtimeInput?:RuntimeInput):Promise<RichCoreProfile>{
 return compileStandardRichProfileV6(await initializeLocalRuntime(runtimeInput),bootstrapJson);
}
class LocalEditorOwner implements LocalEditor {
 readonly surface:HTMLDivElement;readonly toolbar:HTMLDivElement;readonly status:HTMLParagraphElement;
 #dom:RichDomEditor;#release:()=>void;#render:RenderOptions;#disposed=false;#imageUrl:LocalImageUrl|undefined;#source:import("@breditor/experimental-rich-content").RichDocumentSourceHost|undefined;
 constructor(dom:RichDomEditor,release:()=>void,render:RenderOptions,imageUrl?:LocalImageUrl){this.#dom=dom;this.#release=release;this.#render=render;this.#imageUrl=imageUrl;this.surface=dom.surface;this.toolbar=dom.toolbar;this.status=dom.status;}
 execute(command:RichCommand,focus=true,revision?:string):RichCommandOutcome|"queued"{return this.#dom.execute(command,focus,revision);}
 supportsCrossReferences():boolean{return this.#dom.supportsCrossReferences();}
 supportsCrossReferenceTargets():boolean{return this.#dom.supportsCrossReferenceTargets();}
 crossReferenceIssues():ReturnType<RichDomEditor["crossReferenceIssues"]>{return this.#dom.crossReferenceIssues();}
 supportsTriggerComposite():boolean{return this.#dom.supportsTriggerComposite();}
 supportsCommandGroup():boolean{return this.#dom.supportsCommandGroup();}
 supportsRetainedAssetReferences():boolean{return this.#dom.supportsRetainedAssetReferences();}
 retainedAssetReferences(revision?:string):import("@breditor/experimental-rich-content").RichRetainedAssetReferencesRead{return this.#dom.retainedAssetReferences(revision);}
 checkRetainedAssetReferences(read:import("@breditor/experimental-rich-content").RichRetainedAssetReferencesRead,revision?:string):void{this.#dom.checkRetainedAssetReferences(read,revision);}
 view():RichView{return this.#dom.view();}checkpointJson():string{return this.#dom.checkpointJson();}focus():void{this.#dom.focus();}
 checkpointJsonAsync(signal?:AbortSignal):Promise<string>{return this.#dom.checkpointJsonAsync(signal);}
 refreshAssets():void{this.#dom.view();refreshAssets(this.surface,this.#render);}
 setReadOnly(value:boolean,revision?:string):boolean{return this.#dom.setReadOnly(value,revision);}
 setRestrictedEditing(policy:import("@breditor/experimental-rich-content").RichRestrictedPolicy|null,revision?:string):boolean{return this.#dom.setRestrictedEditing(policy,revision);}
 navigateRestrictedRegion(direction:"next"|"previous",revision?:string):RichCommandOutcome|"queued"{return this.#dom.navigateRestrictedRegion(direction,revision);}
 closeTypingGroup(revision?:string):boolean{return this.#dom.closeTypingGroup(revision);}
 search():RichSearchHost{this.#dom.view();return this.#dom;}
 source():import("@breditor/experimental-rich-content").RichDocumentSourceHost{this.#dom.view();return this.#source??=this.#dom.documentSource();}
 writing():import("@breditor/experimental-rich-content").RichWritingToolsHost{this.#dom.view();return this.#dom;}
 fullscreen():import("@breditor/experimental-rich-content").RichFullscreenHost{this.#dom.view();return this.#dom;}
 contextUi():import("@breditor/experimental-rich-content").RichContextUiHost{this.#dom.view();return this.#dom;}
 setPlaceholderLabel(label:string|null):void{this.#dom.setPlaceholderLabel(label);}
 uiLocale():import("@breditor/experimental-rich-content").RichUiLocale{this.#dom.view();return this.#dom.uiLocale();}
 insertImageFiles(store:RichAssetStore,files:readonly File[],position:FlowPosition):Promise<readonly AssetInfo[]>{return insertImageFiles(this.#dom,store,files,position);}
 async insertImageFromUrl(request:RichImageUrlRequest,position:FlowPosition):Promise<{readonly asset:string;readonly width:number;readonly height:number;readonly url:string}>{
  this.#dom.view();const configured=this.#imageUrl;
  if(!configured)throw new RichImageUrlError("policy","No image URL policy is configured");
  return insertImageFromUrl(this.#dom,configured.store,configured.policy,request,position);
 }
 openImageUrlForm():void{this.#dom.view();this.#imageUrl?.open();}
 dispose():void{if(this.#disposed)return;this.#disposed=true;try{this.#dom.dispose();}finally{this.#release();}}
}
type LocalImageUrl={readonly policy:RichCheckedImageUrlPolicy;readonly store:RichImageUrlAssetStore;open():void};
/** One native local owner per host. Failed/cancelled openings retain the original host contents. */
export function openLocalEditor(options:LocalEditorOptions&{crashRecovery:CrashRecoveryOptions}):Promise<RecoverableLocalEditor>;
export function openLocalEditor(options:LocalEditorOptions):Promise<LocalEditor>;
export async function openLocalEditor(options:LocalEditorOptions):Promise<LocalEditor>{
 if(options.crashRecovery!==undefined)return openRecoverableLocalEditor(options,checkCrashRecoveryOptions(options.crashRecovery));
 options={...options};
 validateMarkdownInputPolicy(options.inputRules);
 validatePlaceholderOption(options.placeholder);resolveRichUi(options.ui);if(options.toolbarContainer!==undefined&&options.host?.nodeType===1)checkRichToolbarContainer(options.toolbarContainer,options.host);
 checkLocalRichLanguage(options.richLanguage);checkStartupRecoveryListener(options.onStartupRecovery);
 const imageUrl=checkImageUrlOptions(options.imageUrl);
 if(options.readOnly!==undefined&&typeof options.readOnly!=="boolean")throw new TypeError("readOnly must be Boolean");
 const restricted=options.restrictedEditing;
 if(restricted!==undefined&&(typeof restricted!=="object"||restricted===null||typeof restricted.policy!=="object"||restricted.policy===null||!Array.isArray(restricted.policy.editable)||!restricted.policy.editable.every(id=>typeof id==="string")))throw new TypeError("restrictedEditing must be {policy:{editable:string[]}}");
 if(options.history!==undefined&&options.history!=="explicit"&&options.history!=="typing-v1")throw new TypeError("Expected history explicit or typing-v1");
 if(options.rangeEditing!==undefined&&options.rangeEditing!=="original"&&options.rangeEditing!=="general-v1")throw new TypeError("Expected rangeEditing original or general-v1");
 if(options.initial?.kind==="typingCheckpoint"&&options.history==="explicit")throw new TypeError("A typing checkpoint requires its declared natural history policy");
 const initial:LocalInitial=structuredClone(options.initial??{kind:"empty"}),claim=claimHost(options.host,options.signal);
 let profile:RichCoreProfile|undefined,core:RichCoreEditor|undefined,dom:RichDomEditor|undefined;
 try{
  const runtime=await awaitInitialization(initializeLocalRuntime(options.runtimeInput),options.signal);claim.assert();
  const language=options.richLanguage??1;
  profile=compileLocalLanguageProfile(runtime,language,options.profileBootstrapJson);
  if(options.placeholder!==undefined&&profile.supportsPlaceholder?.()!==true)throw Error("Use a matching native placeholder profile before creating an editor");
  const presentation=createStartupPresentation(profile.inlineCatalogJson(),options.additionalInlinePresentation,language,options.onStartupRecovery);
  const blockId=initial.kind==="empty"?initial.blockId??randomUuid():undefined;
  if(initial.kind==="typingCheckpoint"){
   if(profile.supportsTypingHistory?.()!==true||!profile.restoreTypingEditor)throw Error("Use matching native typing-history recovery");
   core=profile.restoreTypingEditorAsync
    ?await awaitOpeningOwner(profile.restoreTypingEditorAsync(initial.checkpointJson,options.signal),options.signal)
    :profile.restoreTypingEditor(initial.checkpointJson);
   claim.assert();
  }else core=initial.kind==="checkpoint"?profile.restoreEditor(initial.checkpointJson):profile.createEditor(initial.kind==="document"?initial.documentJson:emptyDocumentJson(profile.descriptor(),initial.documentId??randomUuid(),blockId!));
  if(options.rangeEditing==="general-v1"&&core.supportsGeneralRanges?.()!==true)throw Error("Use a matching native general-range owner");
  if(blockId){const point={block:blockId,offset:"0",affinity:"after" as const};core.execute({kind:"setSelection",selection:{kind:"text",anchor:point,focus:point}});}
  if(options.history==="typing-v1"||initial.kind==="typingCheckpoint"){
   if(core.supportsTypingHistory?.()!==true||!core.enableTypingHistory)throw Error("Use matching native typing history");
   core.enableTypingHistory();
  }
  if(options.readOnly!==undefined){if(core.supportsReadOnly?.()!==true||!core.setReadOnly)throw Error("Use a matching native owner with read-only enforcement");core.setReadOnly(options.readOnly);}
  if(restricted!==undefined){if(core.supportsRestrictedEditing?.()!==true||!core.setRestrictedEditing)throw Error("Use a matching native owner with restricted editing");core.setRestrictedEditing({editable:[...restricted.policy.editable]});}
  let mounted:RichDomEditor|undefined;
  const urlControl=imageUrl?richLocalImageUrlControl({...imageUrl,editor:()=>mounted,onError:error=>options.onError?.(error)}):undefined;
  const standard=urlControl?Object.freeze([...localLanguageToolbar(core,presentation,language,options.embeds),urlControl.control]):localLanguageToolbar(core,presentation,language,options.embeds);
  const toolbar=options.toolbar?.(core,standard,presentation)??standard;
  const render:RenderOptions={inlinePresentation:presentation,...(options.resolveAsset?{resolveAsset:options.resolveAsset}:{}),...(options.embeds?{embeds:options.embeds}:{})};
  const {clipboardInterchange:factory,imageUrl:_imageUrl,onStartupRecovery:_onStartupRecovery,...domOptions}=options,interchange=clipboardInterchangeOptions(factory,core);
  claim.assert();dom=mountRichEditor(options.host,{...domOptions,typeAround:options.typeAround??true,gapCursor:options.gapCursor??true,...interchange,core,...render,toolbar});mounted=dom;claim.assert();
  return new LocalEditorOwner(dom,claim.release,render,imageUrl&&urlControl?{...imageUrl,open:()=>urlControl.spec.open()}:undefined);
 }catch(error){try{if(dom)dom.dispose();else core?.dispose();}finally{claim.rollback();}throw error;}
 finally{profile?.dispose();}
}
/** The checkpoint family this opening exports: natural typing history or explicit history. */
function typingFamily(options:LocalEditorOptions):boolean{return options.history==="typing-v1"||options.initial?.kind==="typingCheckpoint";}
/** Restore in a fresh headless owner of the same profile and require a byte-exact re-export. */
async function verifyLocalCheckpoint(options:LocalEditorOptions,typing:boolean,checkpointJson:string):Promise<boolean>{
 const profile=compileLocalLanguageProfile(await initializeLocalRuntime(options.runtimeInput),options.richLanguage??1,options.profileBootstrapJson);
 let core:RichCoreEditor|undefined;
 try{
  if(typing){
   if(profile.supportsTypingHistory?.()!==true||!profile.restoreTypingEditor)return false;
   core=profile.restoreTypingEditorAsync?await profile.restoreTypingEditorAsync(checkpointJson):profile.restoreTypingEditor(checkpointJson);
  }
  else core=profile.restoreEditor(checkpointJson);
  return core.checkpointJson()===checkpointJson;
 }finally{try{core?.dispose();}finally{profile.dispose();}}
}
async function openRecoverableLocalEditor(options:LocalEditorOptions,recovery:ReturnType<typeof checkCrashRecoveryOptions>):Promise<RecoverableLocalEditor>{
 const {crashRecovery:_crashRecovery,signal,onChange,onError,...rest}=options,typing=typingFamily(options);
 const policy:RecoveryPolicy={readOnly:options.readOnly,restricted:options.restrictedEditing};
 const supervisor=await CrashSupervisor.open<LocalEditor>({
  host:options.host,options:recovery,onChange:onChange as never,onError,
  verify:checkpointJson=>verifyLocalCheckpoint(options,typing,checkpointJson),
  reapply:owner=>{if(policy.readOnly!==undefined)owner.setReadOnly(policy.readOnly);},
  open:(callbacks,restart)=>{
   if(!restart)return openLocalEditor({...rest,...callbacks,...(signal?{signal}:{})});
   const {readOnly:_readOnly,restrictedEditing:_restricted,...stable}=rest;
   return openLocalEditor({...stable,...callbacks,signal:restart.signal,
    initial:typing?{kind:"typingCheckpoint",checkpointJson:restart.checkpointJson}:{kind:"checkpoint",checkpointJson:restart.checkpointJson},
    ...(policy.readOnly!==undefined?{readOnly:policy.readOnly}:{}),...(policy.restricted?{restrictedEditing:policy.restricted}:{})});
  },
 });
 return new RecoverableLocalOwner(supervisor,policy);
}

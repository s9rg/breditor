import {registerNativeRecoveryWork} from './native_recovery/work_admission.js';
import {nativeRecoverySuggestionAdoption} from './native_recovery/suggestion_adoption.js';
import {reserveRelayRecoveryWork} from './relay/work_custody.js';
import type {SharedRustOwner,SharedView,SharedDispatch,SharedPublication,SharedEditorOptions,SharedRemoteOptions,SharedOwnerDescriptor,SharedPresenceResolution,SharedWriterClock,SharedWriterGroups,RichSelection,FormatLiteral,ClipboardContent,PasteTarget,Navigation,NavigationResult,RichPoint} from "./types.js";
import type {RichInlineFormatStateRead,SharedHistoryProbe} from "./types.js";
import type {SharedWriterGroupsV2} from "./types.js";
import type {RichClipboardTextProjection} from "./types.js";
import type {SharedSelectionPolicy,SharedEditorView} from "./types.js";
import {SHARED_WHITEBOARD_PRESENCE_OBJECTS,type SharedWhiteboardSelection,type SharedWhiteboardPresenceResolution} from "./types.js";
import type {RichClipboardTransfer,RichGeneralHtmlPolicy,RichRestrictedPolicy,RichCustomBlockManifest} from "@breditor/experimental-rich-content";
import {parseCustomBlockManifest} from "@breditor/experimental-rich-content/rendering";
import type {RichWritingToolsRead} from "@breditor/experimental-rich-content";
import type {RichRetainedAssetReferencesRead} from "@breditor/experimental-rich-content";
import {RichRetainedAssetReferenceRegistry} from "@breditor/experimental-rich-content/rendering";
import {SharedPacketAssetReferenceRegistry,type SharedPacketAssetReferencesRead} from "./packet_asset_references.js";
import {parseRichWritingTools} from "@breditor/experimental-rich-content/rendering";
import type {SharedReviewAccess,SharedReviewAction,SharedReviewGuard,SharedReviewImportOutcome,SharedReviewOutcome,SharedReviewPolicy,SharedReviewResolution,SharedReviewSnapshot,SharedReviewTarget,SharedReviewView,SharedReviewWriterClock,SharedReviewBatchReceipt,SharedReviewQuote,SharedReviewClipboard,SharedReviewId,SharedReviewThreadHistoryEntry,SharedReviewThreadHistoryPage,SharedReviewThreadTranscript} from "./review_types.js";
import type {SharedDocumentVersionInfo,SharedVersionComparison,SharedDocumentVersionSource} from "./version_types.js";
import {SharedDocumentVersionRestorePlan,nativeVersionPlan} from "./version_plan.js";
import type {SharedDocumentSuggestionDraft,SharedDocumentSuggestionInfo,SharedDocumentSuggestionPreparation,SharedDocumentSuggestionSource,SharedSuggestionPreparationSummary,SharedWriterReceiptV2,SharedWriterReceiptRetention,SharedSuggestionRevisionInfo,SharedSuggestionRevisionSource,SharedSuggestionFormatRebase,SharedSuggestionTextRebase,SharedSuggestionTextRebasePolicy,SharedSuggestionClipboardPlan} from "./suggestion_types.js";
import {SharedDocumentSuggestionPreview,nativeSuggestionPreview} from "./suggestion_preview.js";
import {SharedDocumentSuggestionEffectProof,nativeSuggestionEffectProof} from "./suggestion_effect_proof.js";
import {reviewedHistoryIdentity,sameReviewedHistory} from "./reviewed_history_validation.js";
import type {SharedReviewedHistoryIdentity,SharedOwnedSuggestionAcceptance,SharedDocumentSuggestionEffect,SharedSuggestionEffectSummary,SharedSuggestionEffectVerification} from "./reviewed_history_types.js";
import {sharedProtocolLanguage} from "./protocol.js";
import {sharedTextLanguageInput,sharedMentionInput,sharedImageLinkInput,type SharedImageLinkIntent} from "./inline_v4_input.js";
import {encodeBlockLayoutPatch} from "@breditor/experimental-rich-content/rendering";
import {isRichHtmlCommentText,isRichNoteId} from "@breditor/experimental-rich-content/rendering";
import {isRichRubyDeclaration,isRichFootnoteDeclaration} from "@breditor/experimental-rich-content/rendering";
import {encodeCaseChangeIntent} from "@breditor/experimental-rich-content/rendering";
import {encodeImageLayoutIntent,type RichImageLayoutIntent} from "@breditor/experimental-rich-content/rendering";
import {encodePageRunningIntent,type RichPageRunningIntent} from "@breditor/experimental-rich-content/rendering";
import {encodeTableRoleIntent,parseTableRoleState,type RichTableRole,type RichTableRoleIntent} from "@breditor/experimental-rich-content/rendering";
import {encodeCellPresentationIntent,encodeTablePresentationIntent,parseTablePresentationState,type RichCellPresentationIntent,type RichTablePresentationIntent,type RichTablePresentationState} from "@breditor/experimental-rich-content/rendering";
import {sharedStructureRequestV4} from "./structure_v4.js";
import type {RichSearchQuery,RichSearchReplacement,RichInputRuleOutcome,RichInputRuleId,RichTypographyOptions} from "@breditor/experimental-rich-content";
import {SharedSearchResults,nativeSearchResults} from "./search_results.js";
import {parseDocumentHistoryCapacity,parseSegmentedHistoryInfo,type SharedDocumentHistoryCapacity,type SharedSegmentedHistoryInfo} from "./segmented_history.js";
import {registerManagedCore} from "./managed_custody.js";
import {registerCoreReadStamp} from './core_read_stamp.js';
import {registerCoreReadState,type CoreReadState} from './core_read_state.js';
import type {SharedReviewHistoryPolicy} from "./review_generations.js";
import {SharedEditorError} from './shared_editor_error.js';
import {sharedNativeError} from './shared_native_error.js';
/** Run a native read outside `#run`; a thrown native refusal string becomes a coded SharedEditorError. */
const coded=<T>(work:()=>T):T=>{try{return work();}catch(error){throw sharedNativeError(error);}};
import {claimSharedRustOwner} from './raw_owner_lifetime.js';
import type {NativeRecoveryReservation} from './native_recovery/contract.js';
import {nativeRecoveryFailure} from './native_recovery/policy.js';
import {nativeRecoveryMembers} from './native_recovery/members.js';
import {nativeRecoveryFrame,nativeRecoverySource} from './native_recovery/input.js';
import{nativeBranchAuthorizations}from'./native_recovery/branch_authorizations.js';
import{reviewCounterInput}from'./review_counter_input.js';
import type{SharedNativeBranchUnionAuthorization,SharedNativeBranchUnionOutcome}from'./native_branch_union_types.js';
import {sharedListNumberingCommands,encodeSharedSetBookmark,encodeSharedRenameBookmark,encodeSharedBulletStyle,encodeSharedListItemValue,parseSharedBookmarkIndex,type SharedListNumberingIntent,type SharedSetBookmarkIntent,type SharedRenameBookmarkIntent,type SharedBookmarkIndex,type SharedBulletStyleIntent,type SharedListItemValueIntent} from './v4_block_fields.js';
export {SharedEditorError} from './shared_editor_error.js';
const actualNativeReservations=new WeakMap<object,(members:readonly unknown[])=>void>();
/** SDK-private exact whole-cohort check. A copied interface or replaced public
 * method cannot supply a reservation; all checks use its captured real state. */
export function checkNativeRecoveryReservation<P extends SharedSelectionPolicy>(reservation:NativeRecoveryReservation,cores:readonly SharedRichEditor<P>[]):void{
 const current=reservation&&typeof reservation==='object'?actualNativeReservations.get(reservation):undefined;
 if(!current)throw nativeRecoveryFailure();const selected=nativeRecoveryMembers(cores);current(selected);
}
let reserveNativeRecoveryImpl:(input:unknown)=>NativeRecoveryReservation;
/** SDK-private actual-facade exclusion. This grants no root/store custody,
 * authenticated source, durable ACK or permission to activate a room. */
export function reserveNativeRecovery<P extends SharedSelectionPolicy>(cores:readonly SharedRichEditor<P>[]):NativeRecoveryReservation{return reserveNativeRecoveryImpl(cores);}
interface Pending {frame:string;bytes:number;resolve:(changed:boolean)=>void;reject:(reason:unknown)=>void;cleanup:()=>void}
/** Explicit typed entry point. Original constructors and durable sessions do not infer this policy. */
export function createSharedDocumentEditor(raw:SharedRustOwner,options:Omit<SharedEditorOptions<"document-v1">,"selectionEditing">={}):SharedRichEditor<"document-v1">{
 return new SharedRichEditor<"document-v1">(raw,{...options,selectionEditing:"document-v1"});
}
/** Owns the exact Rust observation and bounded remote queue; no replicated JS document exists. */
const sharedV4SliceMethods=Object.freeze(["list_numbering_version","text_language_version","image_link_version","details_version","mention_version","table_caption_version","page_break_version","bookmark_version"] as const);
/** A shared cross-reference display: `page` and `relative` need the `targets-v1` profile. */
export type SharedCrossReferenceDisplay="text"|"ordinal"|"page"|"relative";
const crossReferenceDisplayCodes:ReadonlyMap<unknown,1|2|3|4>=new Map([["text",1],["ordinal",2],["page",3],["relative",4]]);
export class SharedRichEditor<P extends SharedSelectionPolicy="original"> {
 readonly #assetReferences=new RichRetainedAssetReferenceRegistry();
 readonly #packetAssetReferences=new SharedPacketAssetReferenceRegistry();
 #raw:SharedRustOwner|undefined;#observation:ReturnType<SharedRustOwner["observe"]>|undefined;#view="";#descriptor="";
 #readState:CoreReadState|undefined;
 #restrictedEditingPolicy:RichRestrictedPolicy|null=null;
 #customBlockManifest:RichCustomBlockManifest=Object.freeze([]);
 #ruby:boolean|undefined;
 #footnotes:boolean|undefined;
 #disposedRevisions:{documentRevision:string;reviewRevision:string}|undefined;
 #documentReadStamp:object=Object.freeze({});#reviewReadStamp:object=Object.freeze({});
 #listeners=new Set<(event:SharedPublication<P>)=>void>();#queue:Pending[]=[];#bytes=0;#holds=0;#publishing=false;#draining=false;#retired=false;
 #nativeRecovery:object|undefined;
 #options:SharedEditorOptions<P>;#maxFrames:number;#maxBytes:number;#fixedHistory:"explicit"|"typing-v1"|undefined;
 readonly #selectionPolicy:SharedSelectionPolicy;
 #fixedRanges:"original"|"general-v1"|undefined;
 #reviewEnabled=false;#reviewRevision=0n;#reviewListeners=new Set<(snapshot:SharedReviewSnapshot)=>void>();
 #reviewHistory:SharedReviewHistoryPolicy|undefined;
 readonly #reviewOwner=Object.freeze({});
 #versionPlans=new Set<SharedDocumentVersionRestorePlan>();
 #suggestionPreviews=new Set<SharedDocumentSuggestionPreview>();
 #suggestionEffects=new Set<SharedDocumentSuggestionEffectProof>();
 #searches=new Set<SharedSearchResults>();
 readonly #searchHistory:boolean;
 #segmented=false;
 #continuedHistory=false;
 static{reserveNativeRecoveryImpl=input=>{
  let members=nativeRecoveryMembers(input).map(value=>{if(!value||typeof value!=='object'||!(#raw in value))throw nativeRecoveryFailure();return value as SharedRichEditor<SharedSelectionPolicy>;});
  // Inspect EVERY member before the first flag. No public methods, native calls,
  // permission callbacks, application getters or await occur inside this barrier.
  for(const core of members){if(!core.#raw||core.#retired)throw nativeRecoveryFailure('native_recovery_closed');if(core.#nativeRecovery||core.#publishing||core.#draining||core.#holds||core.#queue.length||core.#bytes)throw nativeRecoveryFailure('native_recovery_busy');}
  const relayWork=reserveRelayRecoveryWork(members,()=>nativeRecoveryFailure('native_recovery_busy'));
  const token=Object.freeze({}),chosen=new Set<object>(members);let closed=false,applying=false;
  const current=()=>{if(closed)throw nativeRecoveryFailure('native_recovery_closed');for(const core of members){if(core.#nativeRecovery!==token||!core.#raw||core.#retired)throw nativeRecoveryFailure('native_recovery_closed');if(core.#holds||core.#queue.length||core.#bytes||core.#draining||core.#publishing)throw nativeRecoveryFailure('native_recovery_busy');}};
  const check=()=>{if(applying)throw nativeRecoveryFailure('native_recovery_busy');current();relayWork.check();};
  const apply=<T>(core:object,work:()=>T):T=>{check();if(!chosen.has(core))throw nativeRecoveryFailure('native_recovery_member');applying=true;try{const result=work();current();return result;}finally{applying=false;}};
  const reservation:NativeRecoveryReservation=Object.freeze({check,
   receiveDocument<Q extends SharedSelectionPolicy>(core:SharedRichEditor<Q>,frame:string){return apply(core,()=>{const input=nativeRecoveryFrame(frame);if(input.bytes>core.#maxBytes)throw new SharedEditorError('remote_queue_full','Pending remote updates exceed their bounded queue');let before='';core.#run('remote',raw=>{before=core.#view;raw.receive_frame(input.value);},undefined,false,token);return before!==core.#view;});},
   reconcileDocumentBranch<Q extends SharedSelectionPolicy,R extends SharedSelectionPolicy>(core:SharedRichEditor<Q>,source:SharedRichEditor<R>){return apply(core,()=>{
    if(!source||typeof source!=='object'||!(#raw in source))throw nativeRecoveryFailure('native_recovery_member');source.#check();core.#check();
    if(source.#publishing||source.#draining||source.#holds||source.#queue.length||source.#bytes||source.#nativeRecovery!==undefined&&source.#nativeRecovery!==token)throw nativeRecoveryFailure('native_recovery_busy');
    if(!core.#supportsRetainedDocumentBranch()||!source.#supportsRetainedDocumentBranch())throw new SharedEditorError('retained_document_branch_unavailable','Use matching native document-only branch capabilities');
    if((core as object)===(source as object))return false;
    // A temporary readonly native source is not a cohort member. Hold its
    // actual facade across publication callbacks too; no copied source DTO or
    // public method can provide or release this flag.
    const borrowed=source.#nativeRecovery===undefined,observed=source.#observation,sourceWork=borrowed?reserveRelayRecoveryWork([source],()=>nativeRecoveryFailure('native_recovery_busy')):undefined;if(borrowed)source.#nativeRecovery=token;
    try{const bytes=core.#live().retained_document_branch_input_bytes!(core.#observation,source.#live(),observed);if(!Number.isSafeInteger(bytes)||bytes<0)throw new SharedEditorError('retained_document_branch_data','Invalid native branch byte accounting');if(bytes>core.#maxBytes)throw new SharedEditorError('remote_queue_full','Native branch inputs exceed the selected incoming byte ceiling');const result=core.#run('remote',(raw,current)=>raw.reconcile_retained_document_branch!(current,source.#live(),observed,core.#maxBytes),undefined,false,token);source.#check();if(source.#observation!==observed)throw nativeRecoveryFailure('native_recovery_closed');return result;}
    finally{if(borrowed&&source.#nativeRecovery===token)source.#nativeRecovery=undefined;sourceWork?.close();}
   });},
   reconcileNativeBranch<Q extends SharedSelectionPolicy,R extends SharedSelectionPolicy>(core:SharedRichEditor<Q>,source:SharedRichEditor<R>,authorizations:readonly SharedNativeBranchUnionAuthorization[]):SharedNativeBranchUnionOutcome{return apply(core,()=>{
    if(!source||typeof source!=='object'||!(#raw in source))throw nativeRecoveryFailure('native_recovery_member');source.#check();core.#check();
    if(source.#publishing||source.#draining||source.#holds||source.#queue.length||source.#bytes||source.#nativeRecovery!==undefined&&source.#nativeRecovery!==token)throw nativeRecoveryFailure('native_recovery_busy');
    if(!core.#supportsNativeBranchUnion()||!source.#supportsNativeBranchUnion())throw new SharedEditorError('native_branch_union_unavailable','Use matching complete native document/comment union capabilities');
    const borrowed=source.#nativeRecovery===undefined,observed=source.#observation,sourceWork=borrowed?reserveRelayRecoveryWork([source],()=>nativeRecoveryFailure('native_recovery_busy')):undefined;if(borrowed)source.#nativeRecovery=token;
    try{const input=nativeBranchAuthorizations(authorizations);if((core as object)===(source as object))return Object.freeze({documentChanged:false,reviewChanged:false});const bytes=core.#live().native_branch_union_input_bytes!(core.#observation,source.#live(),observed);if(!Number.isSafeInteger(bytes)||bytes<0)throw new SharedEditorError('native_branch_union_data','Invalid native union byte accounting');if(bytes>core.#maxBytes)throw new SharedEditorError('remote_queue_full','Combined native branch inputs exceed the selected incoming byte ceiling');const result=core.#run('remote',(raw,current)=>{const flags=raw.reconcile_native_branch_union!(current,source.#live(),observed,input,core.#maxBytes);if(!Number.isInteger(flags)||flags<0||flags>3)throw new SharedEditorError('owner_abi','Invalid native union outcome');if(flags&2)core.#reviewRevision++;return Object.freeze({documentChanged:Boolean(flags&1),reviewChanged:Boolean(flags&2)});},undefined,false,token);source.#check();if(source.#observation!==observed)throw nativeRecoveryFailure('native_recovery_closed');return result;}
    finally{if(borrowed&&source.#nativeRecovery===token)source.#nativeRecovery=undefined;sourceWork?.close();}
   });},
   receiveReview<Q extends SharedSelectionPolicy>(core:SharedRichEditor<Q>,frame:string,verified:SharedReviewPolicy){return apply(core,()=>{const value=nativeRecoveryFrame(frame).value,policy=nativeRecoverySource(verified);return core.#run('remote',(raw,o)=>{core.#requireReview();const result=JSON.parse(raw.receive_review!(o,JSON.stringify(policy),value)) as SharedReviewImportOutcome;if(result.kind==='applied')core.#reviewRevision++;return result;},undefined,false,token);});},
   close(){if(closed)return;if(applying)throw nativeRecoveryFailure('native_recovery_busy');relayWork.close();for(const core of members)if(core.#nativeRecovery===token)core.#nativeRecovery=undefined;closed=true;members=[];chosen.clear();},
  });
  actualNativeReservations.set(reservation,selected=>{check();if(selected.length!==chosen.size||selected.some(core=>!chosen.has(core as object)))throw nativeRecoveryFailure('native_recovery_member');});
  registerNativeRecoveryWork(reservation,relayWork,(member,access)=>apply(member,()=>{const core=member as SharedRichEditor<SharedSelectionPolicy>;core.#checkReview();return core.#run('local',(raw,o)=>{const changed=raw.set_review_access!(o,access);if(changed)core.#reviewRevision++;return changed;},undefined,false,token);}),
   (member,proof,packet,acceptance)=>apply(member,()=>{const core=member as SharedRichEditor<SharedSelectionPolicy>,input=nativeRecoverySuggestionAdoption(packet,acceptance),verified=nativeSuggestionEffectProof(core,proof);return core.#run('local',()=>core.#reviewedOwner().adopt_suggestion_history!(verified,input.packet,input.acceptanceJson),undefined,false,token);}));
  // All closures and detached inputs exist before the common flag-only commit.
  for(const core of members)core.#nativeRecovery=token;
  return reservation;
 };}
 constructor(raw:SharedRustOwner,...args:P extends "document-v1"?[options:SharedEditorOptions<P>&{selectionEditing:"document-v1"}]:[options?:SharedEditorOptions<P>]){
  const options=(args[0]??{}) as SharedEditorOptions<P>;
  claimSharedRustOwner(raw);this.#raw=raw;
  try{
   this.#options=options;this.#maxFrames=options.maxPendingFrames??64;this.#maxBytes=options.maxPendingBytes??8*1024*1024;
   this.#selectionPolicy=options.selectionEditing??"original";this.#searchHistory=options.searchHistory==="search-v1";
   if(this.#selectionPolicy!=="original"&&this.#selectionPolicy!=="document-v1")throw new SharedEditorError("selection_policy","Expected selectionEditing original or document-v1");
   if(!Number.isSafeInteger(this.#maxFrames)||this.#maxFrames<1||this.#maxFrames>64||!Number.isSafeInteger(this.#maxBytes)||this.#maxBytes<1||this.#maxBytes>8*1024*1024)throw new SharedEditorError("queue_limits","Remote limits can only tighten defaults");
   if(typeof raw.descriptor_json!=="function")throw new SharedEditorError("owner_abi","Use the matching shared Rust owner");
   this.#descriptor=raw.descriptor_json();const descriptor=JSON.parse(this.#descriptor) as SharedOwnerDescriptor;
   if(raw.review_enabled?.()===true)throw new SharedEditorError("review_adoption","Transfer a document owner without an attached review lane, then explicitly enable/restore review through this facade");
   if(descriptor.format!=="breditor/shared-rich-owner"||sharedProtocolLanguage(descriptor)===undefined)throw new SharedEditorError("owner_abi","Unsupported shared Rust ABI/model/history revision");
   if((this.richLanguageVersion()===3||this.richLanguageVersion()===4||this.richLanguageVersion()===5||this.richLanguageVersion()===6)&&!this.supportsBlockLayout())throw new SharedEditorError("layout_unavailable","Use matching native layout V3 commands and reads");
   if((this.richLanguageVersion()===4||this.richLanguageVersion()===5||this.richLanguageVersion()===6)&&!this.supportsRichLanguageV4())throw new SharedEditorError("language_unavailable","Use a matching native shared V4 owner that reports every frozen V4 slice");
   if(this.#selectionPolicy==="document-v1"){
    if(!this.supportsDocumentSelection())throw new SharedEditorError("document_selection_unavailable","Use complete matching native document-selection capabilities");
    if(!raw.document_selection_enabled!()){const initial=raw.observe();try{raw.enable_document_selection!(initial);}finally{initial.free();}}
   }else if(raw.document_selection_enabled?.()===true)throw new SharedEditorError("selection_policy","Document-family recovery requires explicit selectionEditing document-v1");
   if(options.reviewedHistory!==undefined){
    const identity=reviewedHistoryIdentity(options.reviewedHistory);
    if(!this.supportsReviewedHistory())throw new SharedEditorError("reviewed_history_unavailable","Use complete matching native history/proof capabilities");
    if(!raw.reviewed_history_enabled!()){const initial=this.#observe(raw);try{raw.enable_reviewed_history!(initial,JSON.stringify(identity));}finally{initial.free();}}
    const actual=JSON.parse(raw.reviewed_history_identity_json!()) as SharedReviewedHistoryIdentity|null;
    if(!actual||!sameReviewedHistory(identity,reviewedHistoryIdentity(actual)))throw new SharedEditorError("reviewed_history_identity","Recovered native history has another identity");
   }else if(raw.reviewed_history_enabled?.()===true)throw new SharedEditorError("reviewed_history_policy","Reviewed recovery requires explicitly pinned reviewedHistory");
   if(options.searchHistory!==undefined&&options.searchHistory!=="search-v1")throw new SharedEditorError("search_history_policy","Expected explicit search-v1 history");
   if(this.#searchHistory){
    if(!this.supportsSearch())throw new SharedEditorError("search_unavailable","Use complete matching native search capabilities");
    if(!raw.search_history_enabled!()){const initial=this.#observe(raw);try{raw.enable_search_history!(initial);}finally{initial.free();}}
    if(!raw.search_history_enabled!())throw new SharedEditorError("search_history_policy","Native search history was not enabled");
   }else if(raw.search_history_enabled?.()===true)throw new SharedEditorError("search_history_policy","Search recovery requires explicitly selected search-v1 history");
   if(options.segmentedHistory!==undefined&&options.segmentedHistory!=="segmented-v1"&&options.segmentedHistory!=="continued-v2")throw new SharedEditorError("segmented_history_policy","Select an explicit native history format");
   this.#segmented=raw.segmented_history_enabled?.()===true;
   this.#continuedHistory=raw.continued_history_enabled?.()===true;
   const history=this.#continuedHistory?"continued-v2":this.#segmented?"segmented-v1":undefined;
   if(history!==options.segmentedHistory)throw new SharedEditorError("segmented_history_policy","Select matching native history recovery explicitly");
   if(this.#continuedHistory&&(!this.#segmented||typeof raw.continued_history_checkpoint!=="function"))throw new SharedEditorError("continued_history_unavailable","Use the complete continued history contract");
   if(this.#segmented&&!this.supportsSegmentedHistory())throw new SharedEditorError("segmented_history_unavailable","Use the complete matching native generation contract");
   this.#observation=this.#observe(raw);this.#view=this.#observation.view_json();const view=this.view();
   if(options.reviewedHistory!==undefined?view.historyPolicy!=="reviewed-v1":view.historyPolicy!==undefined)throw new SharedEditorError("reviewed_history_policy","Native view must match explicitly selected reviewed history");
   if(view.format!==(this.#selectionPolicy==="document-v1"?"breditor/shared-document-view":"breditor/shared-rich-view")||view.formatVersion!==1)throw new SharedEditorError("owner_abi","Use the matching explicitly selected shared view family");
   if(this.#selectionPolicy==="document-v1"&&(!("selectionEditing" in view)||view.selectionEditing!=="document-v1"))throw new SharedEditorError("selection_policy","Native document view did not declare the selected scope policy");
   if(view.rangeEditing!==undefined&&(view.rangeEditing!=="general-v1"||!this.supportsGeneralRanges()))throw new SharedEditorError("general_range_unavailable","Use a complete matching native general-range owner");
   if(options.initialRestrictedEditing!==undefined)this.setRestrictedEditing(options.initialRestrictedEditing);
   registerManagedCore(this,()=>{this.#live();if(this.#retired)throw new SharedEditorError("retired","The shared writer no longer has live managed custody");},()=>this.#retainedRevisions());
   registerCoreReadStamp(this,()=>{this.#live();return{document:this.#documentReadStamp,review:this.#reviewReadStamp};});
   registerCoreReadState(this,()=>{this.#live();return this.#publicationState();});
  }
  catch(error){try{this.#observation?.free();}finally{this.#raw=undefined;raw.free();}throw error;}
 }
 #live():SharedRustOwner{if(!this.#raw)throw new SharedEditorError("disposed","The shared editor is disposed");return this.#raw;}
 #nativeRecoveryAccess(token?:object):void{if(token!==undefined&&this.#nativeRecovery!==token)throw nativeRecoveryFailure('native_recovery_closed');if(this.#nativeRecovery!==undefined&&this.#nativeRecovery!==token)throw nativeRecoveryFailure('native_recovery_busy');}
 /** Cache only immutable scalars from our own exact native view string. Each
  * changed publication invalidates this cache before any subscriber can run. */
 #publicationState():CoreReadState{if(!this.#readState){const view=JSON.parse(this.#view) as SharedEditorView<P>;this.#readState=Object.freeze({documentRevision:view.revision,readOnly:view.readOnly===true});}return this.#readState;}
 #retainedRevisions():{documentRevision:string;reviewRevision:string}{return this.#disposedRevisions??{documentRevision:this.#publicationState().documentRevision,reviewRevision:this.#reviewRevision.toString()};}
 #observe(raw:SharedRustOwner):ReturnType<SharedRustOwner["observe"]>{return this.#selectionPolicy==="document-v1"?raw.observe_document!():raw.observe();}
 #check(revision?:string):void{this.#live();if(revision!==undefined&&revision!==this.#publicationState().documentRevision)throw new SharedEditorError("stale_observation","The request was prepared from an older shared publication");}
 /** Native pure reads remain available in read-only mode and never publish to subscribers. */
 supportsPlaceholder():boolean{const raw=this.#live();return raw.placeholder_version?.()==="1"&&typeof raw.placeholder_empty==="function";}
 supportsRetainedAssetReferences():boolean{const raw=this.#live();return raw.retained_asset_references_version?.()==="1"&&typeof raw.retained_asset_references_json==="function";}
 /** Original checkpoints/actors are not permissions; both actual native owners are checked. */
 supportsRecoveryOrigin():boolean{const raw=this.#live();return !this.#segmented&&raw.recovery_origin_version?.()==="1"&&typeof raw.verify_recovery_origin==="function";}
 /** All calls are required. Old runtimes must never approximate a generation through AST import. */
 supportsSegmentedHistory():boolean{const r=this.#live();return r.segmented_history_version?.()==="1"&&[r.segmented_history_enabled,r.segmented_history_info_json,r.enable_segmented_history,r.seal_history_segment,r.segmented_checkpoint,r.verify_segmented_recovery_origin].every(f=>typeof f==="function");}
 segmentedHistoryPolicy():"segmented-v1"|"continued-v2"|null{this.#live();return this.#continuedHistory?"continued-v2":this.#segmented?"segmented-v1":null;}
 segmentedHistoryInfo():Readonly<SharedSegmentedHistoryInfo>|null{if(!this.supportsSegmentedHistory())throw new SharedEditorError("segmented_history_unavailable","Use matching native generation reads");const info=parseSegmentedHistoryInfo(this.#live().segmented_history_info_json!(),this.#continuedHistory);if((info!==null)!==this.#segmented)throw new SharedEditorError("segmented_history_policy","Native generation mode differs from the selected facade");return info;}
 /** Measure this owner's canonical history sizes. Earlier paired runtimes return null. */
 documentHistoryCapacity():Readonly<SharedDocumentHistoryCapacity>|null{
  const raw=this.#live();
  return typeof raw.document_history_capacity_json==="function"
   ?parseDocumentHistoryCapacity(raw.document_history_capacity_json(),this.#segmented):null;
 }
 /** Select after configuring original capabilities, and before attaching any old durable store. */
 enableSegmentedHistory(root:string,active:string,revision?:string):void{
  this.#check(revision);if(!this.supportsSegmentedHistory())throw new SharedEditorError("segmented_history_unavailable","Use complete native generation capabilities");
  if(this.#fixedHistory!==undefined||this.#fixedRanges!==undefined)throw new SharedEditorError("segmented_storage_required","Old durable storage cannot change its history family");
  this.#run("local",(raw,o)=>{raw.enable_segmented_history!(o,root,active);this.#segmented=true;},revision);
 }
 /** Complete separate native capability; old runtimes cannot imitate passive archival by unlocking. */
 supportsReadOnlyHistoryLifecycle():boolean{const r=this.#live();return this.supportsSegmentedHistory()&&r.read_only_history_lifecycle_version?.()==="1"&&[r.enable_read_only_segmented_history,r.seal_read_only_history_segment].every(f=>typeof f==="function");}
 /** Archive a current read-only former author without unlocking it or changing an old durable family. */
 enableReadOnlySegmentedHistory(root:string,active:string,revision?:string):void{
  this.#check(revision);if(!this.supportsReadOnlyHistoryLifecycle())throw new SharedEditorError("read_only_history_unavailable","Use the complete native read-only archive capability");
  if(this.#fixedHistory!==undefined||this.#fixedRanges!==undefined)throw new SharedEditorError("segmented_storage_required","Old durable storage cannot change its history family");
  this.#run("local",(raw,o)=>{raw.enable_read_only_segmented_history!(o,root,active);this.#segmented=true;},revision,false);
 }
 /** Same native generation family, no new authoring or current-policy grant. Persistence stays explicit. */
 sealReadOnlyHistoryGeneration(next:string,revision?:string):void{
  if(!this.#segmented)throw new SharedEditorError("segmented_history_required","Select segmented history first");
  if(!this.supportsReadOnlyHistoryLifecycle())throw new SharedEditorError("read_only_history_unavailable","Use the complete native read-only archive capability");
  this.#run("local",(raw,o)=>raw.seal_read_only_history_segment!(o,next),revision,false);
 }
 /** Native publication only; the explicit generation session must durably commit the new cut. */
 sealHistoryGeneration(next:string,revision?:string):void{if(!this.#segmented)throw new SharedEditorError("segmented_history_required","Select segmented history first");this.#run("local",(raw,o)=>raw.seal_history_segment!(o,next),revision);}
 /** Separate native gate: read-only AND zero authored atoms, never a temporary unlock. */
 supportsObserverHistorySealing():boolean{const r=this.#live();return this.supportsSegmentedHistory()&&r.observer_history_sealing_version?.()==="1"&&typeof r.seal_observer_history_segment==="function";}
 sealObserverHistoryGeneration(next:string,revision?:string):void{if(!this.#segmented)throw new SharedEditorError("segmented_history_required","Select segmented history first");if(!this.supportsObserverHistorySealing())throw new SharedEditorError("observer_history_sealing_unavailable","Use the explicit native observer sealing capability");this.#run("local",(raw,o)=>raw.seal_observer_history_segment!(o,next),revision,false);}
 /** Pure actual native document-generation and paired-review continuity; not activation. */
 verifySegmentedRecoveryOrigin<Q extends SharedSelectionPolicy>(origin:SharedRichEditor<Q>):void{
  this.#check();origin.#check();if(!this.#segmented||!this.supportsSegmentedHistory()||!origin.supportsSegmentedHistory())throw new SharedEditorError("segmented_history_unavailable","Use matching native generation continuity");
  this.#live().verify_segmented_recovery_origin!(this.#observation,origin.#live(),origin.#observation);
 }
 /** New storage family only; freeze base policies without admitting an old autosave adapter. */
 sealSegmentedPolicies(history:"explicit"|"typing-v1",ranges:"original"|"general-v1"):void{
  this.#nativeRecoveryAccess();
  if(this.#continuedHistory)throw new SharedEditorError("continued_history_storage_required","Use continued document storage");
  this.#sealGenerationPolicies(history,ranges);
 }
 /** Pin the base policies of an explicitly restored continued document. */
 sealContinuedHistoryPolicies(history:"explicit"|"typing-v1",ranges:"original"|"general-v1"):void{
  this.#nativeRecoveryAccess();
  if(!this.#continuedHistory)throw new SharedEditorError("continued_history_storage_required","Select continued document history");
  this.#sealGenerationPolicies(history,ranges);
 }
 #sealGenerationPolicies(history:"explicit"|"typing-v1",ranges:"original"|"general-v1"):void{
  if(this.#reviewHistory!==undefined&&this.#reviewHistory!=="original")throw new SharedEditorError("review_generation_storage_required","Original paired comments cannot store independent review generations");
  this.#live();if(!this.#segmented||(history!=="explicit"&&history!=="typing-v1")||(this.view().historyGrouping==="typing-v1"?"typing-v1":"explicit")!==history||(this.#fixedHistory!==undefined&&this.#fixedHistory!==history))throw new SharedEditorError("segmented_history_policy","Generation storage must match the native history policy");
  this.sealRangePolicy(ranges);this.#fixedHistory=history;
 }
 /** Explicit new paired family only. This is a policy pin, never a lease or stored-role proof. */
 sealIndependentHistoryPolicies(document:"original"|"segmented-v1",review:"original"|"segmented-v1",history:"explicit"|"typing-v1",ranges:"original"|"general-v1"):void{
  this.#nativeRecoveryAccess();
  this.#requireReview();if((review!=="original"&&review!=="segmented-v1")||(document!=="original"&&document!=="segmented-v1")||this.segmentedHistoryPolicy()!==(document==="segmented-v1"?document:null)||this.reviewHistoryPolicy()!==review||(history!=="explicit"&&history!=="typing-v1")||(this.view().historyGrouping==="typing-v1"?"typing-v1":"explicit")!==history||(this.#fixedHistory!==undefined&&this.#fixedHistory!==history))throw new SharedEditorError("independent_history_policy","Both explicit native history families and base policies must match before durable adoption");
  this.sealRangePolicy(ranges);this.#fixedHistory=history;
 }
 /** Pin the exact native lanes before adopting a version-two paired store. */
 sealContinuedPairPolicies(document:SharedReviewHistoryPolicy,review:SharedReviewHistoryPolicy,history:"explicit"|"typing-v1",ranges:"original"|"general-v1"):void{
  this.#nativeRecoveryAccess();
  this.#requireReview();
  if(document!=="continued-v2"&&review!=="continued-v2"||
     (this.segmentedHistoryPolicy()??"original")!==document||this.reviewHistoryPolicy()!==review||
     history!=="explicit"&&history!=="typing-v1"||
     (this.view().historyGrouping??"explicit")!==history||
     this.#fixedHistory!==undefined&&this.#fixedHistory!==history)
   throw new SharedEditorError("continued_pair_policy","The continued store requires both exact native families and policies");
  this.sealRangePolicy(ranges);
  this.#fixedHistory=history;
 }
 /** Pure native document and paired-review continuity. Final AST equality is never a fallback. */
 verifyRecoveryOrigin<Q extends SharedSelectionPolicy>(origin:SharedRichEditor<Q>):void {
  this.#check();origin.#check();if(!this.supportsRecoveryOrigin()||!origin.supportsRecoveryOrigin())throw new SharedEditorError("recovery_origin_unavailable","Use matching native recovery-origin checks");
  try{this.#live().verify_recovery_origin!(this.#observation,origin.#live(),origin.#observation);}catch{throw new SharedEditorError("recovery_origin","Native recovery origin continuity did not match");}
 }
 /** Pure document-only coverage. Neither optional comments nor source storage
  * are covered, and the old exact-entry/paired origin contract is unchanged. */
 #supportsRetainedDocumentBranch():boolean{const raw=this.#live();return raw.retained_document_branch_version?.()==='2'&&typeof raw.retained_document_branch_input_bytes==='function'&&typeof raw.verify_retained_document_branch==='function'&&typeof raw.reconcile_retained_document_branch==='function';}
 supportsRetainedDocumentBranch():boolean{return this.#supportsRetainedDocumentBranch();}
 verifyRetainedDocumentBranch<Q extends SharedSelectionPolicy>(source:SharedRichEditor<Q>):void{this.#check();if(!source||typeof source!=='object'||!(#raw in source))throw nativeRecoveryFailure('native_recovery_member');source.#check();if(!this.#supportsRetainedDocumentBranch()||!source.#supportsRetainedDocumentBranch())throw new SharedEditorError('retained_document_branch_unavailable','Use matching native document-only branch capabilities');try{this.#live().verify_retained_document_branch!(this.#observation,source.#live(),source.#observation);}catch{throw new SharedEditorError('retained_document_branch','Native document branch coverage did not match');}}
 /** Pure two-lane coverage. Comment origin is checked independently in Rust;
  * document-only coverage cannot discard or silently affiliate local comments. */
 #supportsRetainedNativeBranch():boolean{const raw=this.#live();return this.#supportsRetainedDocumentBranch()&&raw.retained_native_branch_version?.()==='1'&&typeof raw.verify_retained_native_branch==='function';}
 supportsRetainedNativeBranch():boolean{return this.#supportsRetainedNativeBranch();}
 verifyRetainedNativeBranch<Q extends SharedSelectionPolicy>(source:SharedRichEditor<Q>):void{this.#check();if(!source||typeof source!=='object'||!(#raw in source))throw nativeRecoveryFailure('native_recovery_member');source.#check();if(!this.#supportsRetainedNativeBranch()||!source.#supportsRetainedNativeBranch())throw new SharedEditorError('retained_native_branch_unavailable','Use matching native two-lane branch coverage');try{this.#live().verify_retained_native_branch!(this.#observation,source.#live(),source.#observation);}catch{throw new SharedEditorError('retained_native_branch','Native document and independent comment coverage did not match');}}
 /** Pure native coverage after union; unlike exact paired origin it admits a
  * compatible comment event branch without rewriting immutable retained files. */
 #supportsNativeBranchUnion():boolean{const raw=this.#live();return this.#supportsRetainedDocumentBranch()&&raw.native_branch_union_version?.()==='1'&&typeof raw.native_branch_union_input_bytes==='function'&&typeof raw.verify_native_branch_union==='function'&&typeof raw.reconcile_native_branch_union==='function';}
 supportsNativeBranchUnion():boolean{return this.#supportsNativeBranchUnion();}
 verifyNativeBranchUnion<Q extends SharedSelectionPolicy>(source:SharedRichEditor<Q>):void{this.#check();if(!source||typeof source!=='object'||!(#raw in source))throw nativeRecoveryFailure('native_recovery_member');source.#check();if(!this.#supportsNativeBranchUnion()||!source.#supportsNativeBranchUnion())throw new SharedEditorError('native_branch_union_unavailable','Use matching native union coverage');try{this.#live().verify_native_branch_union!(this.#observation,source.#live(),source.#observation);}catch{throw new SharedEditorError('native_branch_union','Native document/comment union coverage did not match');}}
 retainedAssetReferences(revision?:string):RichRetainedAssetReferencesRead{this.#check(revision);if(!this.supportsRetainedAssetReferences())throw new SharedEditorError("asset_references_unavailable","Use complete matching native retained asset reads");return this.#assetReferences.retain(this.#live().retained_asset_references_json!(this.#observation),this.view().revision,"shared-causal",this.documentJson());}
 checkRetainedAssetReferences(value:RichRetainedAssetReferencesRead,revision?:string):void{this.#check(revision);this.#assetReferences.check(value,this.view().revision);}
 supportsPacketAssetReferences():boolean{const r=this.#live();return r.packet_asset_references_version?.()==="1"&&[r.document_version_asset_references_json,r.document_suggestion_asset_references_json,r.document_suggestion_revision_asset_references_json].every(f=>typeof f==="function");}
 versionAssetReferences(packet:string,revision?:string):SharedPacketAssetReferencesRead{this.#check(revision);if(!this.supportsPacketAssetReferences())throw new SharedEditorError("packet_assets_unavailable","Use complete matching native packet dependency reads");return this.#packetAssetReferences.retain(this.#live().document_version_asset_references_json!(this.#observation,packet),this.view().revision,"version",this.documentJson());}
 suggestionAssetReferences(packet:string,revision?:string):SharedPacketAssetReferencesRead{this.#check(revision);if(!this.supportsPacketAssetReferences())throw new SharedEditorError("packet_assets_unavailable","Use complete matching native packet dependency reads");return this.#packetAssetReferences.retain(this.#live().document_suggestion_asset_references_json!(this.#observation,packet),this.view().revision,"suggestion",this.documentJson());}
 suggestionRevisionAssetReferences(previous:string,packet:string,revision?:string):SharedPacketAssetReferencesRead{this.#check(revision);if(!this.supportsPacketAssetReferences())throw new SharedEditorError("packet_assets_unavailable","Use complete matching native packet dependency reads");return this.#packetAssetReferences.retain(this.#live().document_suggestion_revision_asset_references_json!(this.#observation,previous,packet),this.view().revision,"suggestion_revision",this.documentJson());}
 checkPacketAssetReferences(value:SharedPacketAssetReferencesRead,revision?:string):void{this.#check(revision);this.#packetAssetReferences.check(value,this.view().revision);}
 placeholderEmpty(revision?:string):boolean{this.#check(revision);if(!this.supportsPlaceholder())throw new SharedEditorError("placeholder_unavailable","Use complete matching native placeholder reads");const value=this.#live().placeholder_empty!(this.#observation);if(typeof value!=="boolean")throw new SharedEditorError("placeholder_read","Invalid native placeholder eligibility");return value;}
 supportsWritingTools():boolean{const raw=this.#live();return raw.writing_tools_version?.()==="1"&&typeof raw.writing_tools_json==="function";}
 writingTools(revision?:string):RichWritingToolsRead{this.#check(revision);if(!this.supportsWritingTools())throw new SharedEditorError("writing_tools_unavailable","Use complete matching native writing reads");const current=this.view().revision,raw=this.#live(),document=raw.writing_tools_json!(this.#observation),selection=raw.writing_selection_counts_json?.(this.#observation),value=parseRichWritingTools(document,selection);if(value.revision!==current)throw new SharedEditorError("writing_tools_source","The native writing read has a different source publication");return value;}
 #report(error:unknown):void{try{this.#options.onError?.(error);}catch{/* A callback cannot rewind committed content. */}}
 #notify(source:"local"|"remote"):void{for(const listener of [...this.#listeners]){if(!this.#raw)break;try{listener({source,view:this.view()});}catch(error){this.#report(error);}}this.#notifyReview();}
 #notifyReview():void{if(!this.#raw||!this.#reviewEnabled||!this.#reviewListeners.size)return;for(const listener of [...this.#reviewListeners]){if(!this.#raw)break;try{listener(this.reviewSnapshot());}catch(error){this.#report(error);}}}
 #run<T>(source:"local"|"remote",work:(raw:SharedRustOwner,observation:unknown)=>T,revision?:string,write=true,recovery?:object):T{
  this.#nativeRecoveryAccess(recovery);
  this.#check(revision);if(this.#retired)throw new SharedEditorError("retired","The shared writer is retired for durable closure");if(this.#publishing)throw new SharedEditorError("reentrant_publication","Publication callbacks cannot publish reentrantly");
  if(write&&this.#publicationState().readOnly===true)throw new SharedEditorError("read_only","The shared editor is read-only");
  const raw=this.#live(),before=this.#view,reviewBefore=this.#reviewRevision;this.#publishing=true;
  try{let result:T;try{result=work(raw,this.#observation);}catch(error){throw sharedNativeError(error);}const next=this.#observe(raw),view=next.view_json();this.#observation?.free();this.#observation=next;this.#view=view;if(before!==view){this.#readState=undefined;this.#documentReadStamp=Object.freeze({});}if(reviewBefore!==this.#reviewRevision)this.#reviewReadStamp=Object.freeze({});if(before!==view)this.#notify(source);else if(reviewBefore!==this.#reviewRevision)this.#notifyReview();return result;}
  finally{this.#publishing=false;if(!this.#draining)this.#flush();}
 }
 view():SharedEditorView<P>{this.#live();return JSON.parse(this.#view) as SharedEditorView<P>;}
 /** Both exclusive calls and version1 are required; old runtimes never match in JavaScript. */
 supportsMarkdownInputRules():boolean{const r=this.#live();return r.markdown_input_rules_version?.()==="1"&&[r.insert_plain_text_with_markdown_rules,r.insert_typing_text_with_markdown_rules].every(f=>typeof f==="function");}
 /** Separate browser minimum; older programmatic shortcuts are not silently upgraded. */
 supportsMarkdownInputRouting():boolean{return this.supportsMarkdownInputRules()&&this.#live().markdown_input_routing_version?.()==="1";}
 #markdownInput(method:"insert_plain_text_with_markdown_rules"|"insert_typing_text_with_markdown_rules"|"insert_plain_text_with_input_rules"|"insert_typing_text_with_input_rules"|"split_with_autolink",data:object,revision?:string):RichInputRuleOutcome{
  const input=JSON.stringify(data);this.#check(revision);
  if(!this.supportsMarkdownInputRules())throw new SharedEditorError("input_rules_unavailable","Use complete matching native Markdown input rules");
  return this.#run("local",(raw,o)=>{const value=raw[method]!(o,input);if(value!=="unchanged"&&value!=="inserted"&&value!=="applied"&&value!=="refused")throw new SharedEditorError("owner_abi","Invalid native input-rule outcome");return value;},revision);
 }
 /** Refused is accepted input with a separate conversion refusal; never retry it. */
 insertPlainTextWithMarkdownRules(text:string,namespace:string,revision?:string):RichInputRuleOutcome{return this.#markdownInput("insert_plain_text_with_markdown_rules",{text,namespace},revision);}
 /** One SDK publication follows both native commits; callbacks cannot retarget the rule. */
 insertTypingTextWithMarkdownRules(text:string,clockMs:string,namespace:string,revision?:string):RichInputRuleOutcome{return this.#markdownInput("insert_typing_text_with_markdown_rules",{text,clockMs,namespace},revision);}
 /** Version1 rule-set calls and the Enter autolink split; older runtimes never match. */
 supportsInputRuleSets():boolean{const r=this.#live();return this.supportsMarkdownInputRules()&&r.input_rule_sets_version?.()==="1"&&[r.insert_plain_text_with_input_rules,r.insert_typing_text_with_input_rules,r.split_with_autolink].every(f=>typeof f==="function");}
 #ruleSetInput(method:"insert_plain_text_with_input_rules"|"insert_typing_text_with_input_rules"|"split_with_autolink",data:object,revision?:string):RichInputRuleOutcome{
  this.#check(revision);if(!this.supportsInputRuleSets())throw new SharedEditorError("input_rules_unavailable","Use complete matching native input rule sets");
  return this.#markdownInput(method,data,revision);
 }
 /** `rules` is a nonempty duplicate-free list of `markdown-v1`/`autolink-v1`; refused retains the typed text. */
 insertPlainTextWithInputRules(text:string,rules:readonly RichInputRuleId[],namespace:string,revision?:string,typography?:RichTypographyOptions):RichInputRuleOutcome{return this.#ruleSetInput("insert_plain_text_with_input_rules",{text,namespace,rules:[...rules],...(typography!==undefined?{typography}:{})},revision);}
 insertTypingTextWithInputRules(text:string,clockMs:string,rules:readonly RichInputRuleId[],namespace:string,revision?:string,typography?:RichTypographyOptions):RichInputRuleOutcome{return this.#ruleSetInput("insert_typing_text_with_input_rules",{text,clockMs,namespace,rules:[...rules],...(typography!==undefined?{typography}:{})},revision);}
 /** Version1 `typography-v1` acceptance in the rule-set calls; older runtimes reject the selection at mount. */
 supportsTypographyInputRules():boolean{return this.supportsInputRuleSets()&&this.#live().typography_input_rules_version?.()==="1";}
 /** One caret split, then `autolink-v1` on its retained left block; one SDK publication after both. */
 splitWithAutolink(request:SharedDispatch,revision?:string):RichInputRuleOutcome{return this.#ruleSetInput("split_with_autolink",request,revision);}
 /** Pure matching/navigation remains available without upgrading history or leaving read-only. */
 supportsSearch():boolean{const r=this.#live();return r.search_version?.()==="1"&&[r.find_text,r.check_search_results,r.select_search_match,r.replace_search_one,r.replace_search_all,r.search_history_enabled,r.enable_search_history,r.search_checkpoint].every(f=>typeof f==="function");}
 searchHistoryPolicy():"search-v1"|null{this.#live();return this.#searchHistory?"search-v1":null;}
 #searchOwner(revision?:string):SharedRustOwner{this.#check(revision);if(!this.supportsSearch())throw new SharedEditorError("search_unavailable","Use complete matching native search capabilities");return this.#live();}
 /** No query/template/matched text is copied into metadata or recovery records. */
 findText(query:RichSearchQuery,revision?:string):SharedSearchResults{const input=JSON.stringify(query),raw=this.#searchOwner(revision),native=raw.find_text!(this.#observation,input);let result:SharedSearchResults;result=new SharedSearchResults(this,native,()=>this.#searches.delete(result));this.#searches.add(result);return result;}
 checkSearchResults(result:SharedSearchResults,revision?:string):void{this.#searchOwner(revision).check_search_results!(this.#observation,nativeSearchResults(this,result));}
 selectSearchMatch(result:SharedSearchResults,index:string,revision?:string):boolean{this.#searchOwner(revision);return this.#run("local",(raw,o)=>raw.select_search_match!(o,nativeSearchResults(this,result),index),revision,false);}
 replaceSearchOne(result:SharedSearchResults,index:string,replacement:RichSearchReplacement,revision?:string):boolean{const input=JSON.stringify(replacement);this.#searchOwner(revision);this.#requireSearchHistory();return this.#run("local",(raw,o)=>raw.replace_search_one!(o,nativeSearchResults(this,result),index,input),revision);}
 replaceSearchAll(result:SharedSearchResults,replacement:RichSearchReplacement,revision?:string):boolean{const input=JSON.stringify(replacement);this.#searchOwner(revision);this.#requireSearchHistory();return this.#run("local",(raw,o)=>raw.replace_search_all!(o,nativeSearchResults(this,result),input),revision);}
 #requireSearchHistory():void{if(!this.#searchHistory)throw new SharedEditorError("search_history_required","Replacement requires explicit search-v1 history and its matching recovery factory");}
 /** Complete opt-in native pairing; old binaries must not fall back to JavaScript review state. */
 supportsReview():boolean{const r=this.#live();return r.review_version?.()==="1"&&[r.review_enabled,r.enable_review,r.capture_review_anchor,r.resolve_review_anchor,r.review_view_json,r.dispatch_review,r.undo_review,r.redo_review,r.set_review_access,r.receive_review,r.export_review,r.review_checkpoint].every(f=>typeof f==="function");}
 #requireReview():SharedRustOwner{const raw=this.#live();if(!this.#reviewEnabled||!this.supportsReview())throw new SharedEditorError("review_unavailable","Enable the complete matching native review lane first");return raw;}
 #checkReview(guard?:SharedReviewGuard):void{this.#requireReview();if(guard&&(guard.owner!==this.#reviewOwner||guard.reviewRevision!==this.#reviewRevision.toString()||guard.documentRevision!==this.view().revision))throw new SharedEditorError("stale_review","The request was prepared from an older document or review publication, or a foreign owner");}
 /** Host must hold a separate durable review-writer lease and authenticate this policy. No saved roles are trusted. */
 enableReview(policy:SharedReviewPolicy,checkpoint?:string,documentRevision?:string):void{if(!this.supportsReview())throw new SharedEditorError("review_unavailable","Use a complete matching native review runtime");if(this.#reviewEnabled)throw new SharedEditorError("review_enabled","This owner already has a review lane");if(this.#fixedHistory!==undefined)throw new SharedEditorError("review_persistence_unavailable","This sealed durable session stores document history only; use review-aware paired storage before enabling comments");this.#run("local",(raw,o)=>{raw.enable_review!(o,JSON.stringify(policy),checkpoint);this.#reviewEnabled=true;this.#reviewHistory="original";this.#reviewRevision++;},documentRevision,false);}
 /** Discovery requires every native family/read/restore/author/observer method, not just a marker. */
 supportsReviewHistoryGenerations():boolean{const r=this.#live();return this.supportsReview()&&r.review_history_generation_version?.()==="1"&&[r.review_history_family,r.enable_review_history_generations,r.seal_review_history_generation,r.enable_observer_review_history_generations,r.seal_observer_review_history_generation,r.enable_segmented_review,r.review_segmented_checkpoint].every(f=>typeof f==="function");}
 /** Explicit facade state, checked against the genuine native family when that read is available. */
 reviewHistoryPolicy():SharedReviewHistoryPolicy|null{const raw=this.#live(),selected=this.#reviewHistory??null;if(typeof raw.review_history_family==="function"&&raw.review_history_family()!==(selected??"none"))throw new SharedEditorError("review_history_policy","Native comments differ from the explicitly selected facade family");return selected;}
 #reviewGenerationStorageAvailable():void{if(this.#fixedHistory!==undefined||this.#fixedRanges!==undefined)throw new SharedEditorError("review_generation_storage_required","A pinned durable family cannot switch its comment history");}
 #requireReviewGenerations():SharedRustOwner{const raw=this.#requireReview();if(!this.supportsReviewHistoryGenerations())throw new SharedEditorError("review_generations_unavailable","Use the complete matching native comment-generation capability");return raw;}
 /** Cold attach uses exact native files and fresh host policy, never a projection or stored grant. */
 enableSegmentedReview(policy:SharedReviewPolicy,checkpoint:string,documentRevision?:string):void{
  this.#check(documentRevision);if(!this.supportsReviewHistoryGenerations())throw new SharedEditorError("review_generations_unavailable","Use complete native comment-generation recovery");if(this.#reviewEnabled)throw new SharedEditorError("review_enabled","This owner already has a review lane");this.#reviewGenerationStorageAvailable();
  this.#run("local",(raw,o)=>{raw.enable_segmented_review!(o,JSON.stringify(policy),checkpoint);this.#reviewEnabled=true;this.#reviewHistory="segmented-v1";this.#reviewRevision++;},documentRevision,false);
 }
 /** No event or Undo item is authored; a boundary still invalidates queued composite review guards. */
 #reviewGenerationBoundary(method:"enable_review_history_generations"|"enable_observer_review_history_generations"|"enable_read_only_review_history_generations",root:string,active:string,guard?:SharedReviewGuard):void{
  this.#checkReview(guard);this.#requireReviewGenerations();this.#reviewGenerationStorageAvailable();if(this.#reviewHistory!=="original")throw new SharedEditorError("review_history_policy","Select the original review root exactly once");
  this.#run("local",(raw,o)=>{raw[method]!(o,root,active);this.#reviewHistory="segmented-v1";this.#reviewRevision++;},guard?.documentRevision,false);
 }
 enableReviewHistoryGenerations(root:string,active:string,guard?:SharedReviewGuard):void{this.#reviewGenerationBoundary("enable_review_history_generations",root,active,guard);}
 /** Native observer policy still requires current read-only and a zero authored prefix. */
 enableObserverReviewHistoryGenerations(root:string,active:string,guard?:SharedReviewGuard):void{this.#reviewGenerationBoundary("enable_observer_review_history_generations",root,active,guard);}
 /** Separate complete capability; a former author is never relabeled as an original observer. */
 supportsReadOnlyReviewHistoryLifecycle():boolean{const r=this.#live();return this.supportsReviewHistoryGenerations()&&r.read_only_review_history_lifecycle_version?.()==="1"&&[r.enable_read_only_review_history_generations,r.seal_read_only_review_history_generation].every(f=>typeof f==="function");}
 enableReadOnlyReviewHistoryGenerations(root:string,active:string,guard?:SharedReviewGuard):void{if(!this.supportsReadOnlyReviewHistoryLifecycle())throw new SharedEditorError("read_only_review_history_unavailable","Use complete native read-only comment archival");this.#reviewGenerationBoundary("enable_read_only_review_history_generations",root,active,guard);}
 #sealReviewGeneration(method:"seal_review_history_generation"|"seal_observer_review_history_generation"|"seal_read_only_review_history_generation",next:string,guard?:SharedReviewGuard):void{
  this.#checkReview(guard);this.#requireReviewGenerations();if(this.#reviewHistory!=="segmented-v1"&&this.#reviewHistory!=="continued-v2")throw new SharedEditorError("review_history_policy","Select independent comment generations first");
  this.#run("local",(raw,o)=>{raw[method]!(o,next);this.#reviewRevision++;},guard?.documentRevision,false);
 }
 sealReviewHistoryGeneration(next:string,guard?:SharedReviewGuard):void{this.#sealReviewGeneration("seal_review_history_generation",next,guard);}
 sealObserverReviewHistoryGeneration(next:string,guard?:SharedReviewGuard):void{this.#sealReviewGeneration("seal_observer_review_history_generation",next,guard);}
 sealReadOnlyReviewHistoryGeneration(next:string,guard?:SharedReviewGuard):void{if(!this.supportsReadOnlyReviewHistoryLifecycle())throw new SharedEditorError("read_only_review_history_unavailable","Use complete native read-only comment archival");this.#sealReviewGeneration("seal_read_only_review_history_generation",next,guard);}
 /** New-family getter only. The original reviewCheckpoint continues to refuse this native owner. */
 reviewSegmentedCheckpoint(guard?:SharedReviewGuard):string{this.#checkReview(guard);const raw=this.#requireReviewGenerations();if(this.#reviewHistory!=="segmented-v1")throw new SharedEditorError("review_history_policy","Select the independent comment family");return raw.review_segmented_checkpoint!(this.#observation);}

 /** Discover only the explicit native continued comment family. */
 supportsContinuedReviewHistory():boolean{
  const raw=this.#live();
  return this.supportsReviewHistoryGenerations()&&raw.continued_review_history_version?.()==="1"&&
   [raw.continue_review_history,raw.continue_read_only_review_history,raw.enable_continued_review,raw.review_continued_checkpoint].every(method=>typeof method==="function");
 }
 #requireContinuedReviewCapability():SharedRustOwner{
  if(!this.supportsContinuedReviewHistory())throw new SharedEditorError("continued_review_history_unavailable","Use the complete native continued comment capability");
  return this.#live();
 }
 #continueReviewHistory(method:"continue_review_history"|"continue_read_only_review_history",next:string,guard?:SharedReviewGuard):void{
  this.#checkReview(guard);
  this.#requireContinuedReviewCapability();
  this.#reviewGenerationStorageAvailable();
  if(this.#reviewHistory!=="segmented-v1")throw new SharedEditorError("review_history_policy","Continue an existing V1 comment archive");
  this.#run("local",(raw,observed)=>{
   raw[method]!(observed,next);
   this.#reviewHistory="continued-v2";
   this.#reviewRevision++;
  },guard?.documentRevision,false);
 }
 /** Continue an authored comment archive without publishing a new event. */
 continueReviewHistory(next:string,guard?:SharedReviewGuard):void{
  this.#continueReviewHistory("continue_review_history",next,guard);
 }
 /** Continue a retained comment archive under its current read-only policy. */
 continueReadOnlyReviewHistory(next:string,guard?:SharedReviewGuard):void{
  this.#continueReviewHistory("continue_read_only_review_history",next,guard);
 }
 /** Restore an exact continued archive using freshly supplied host policy. */
 enableContinuedReview(policy:SharedReviewPolicy,checkpoint:string,documentRevision?:string):void{
  this.#check(documentRevision);
  this.#requireContinuedReviewCapability();
  if(this.#reviewEnabled)throw new SharedEditorError("review_enabled","This owner already has a review lane");
  this.#reviewGenerationStorageAvailable();
  this.#run("local",(raw,observed)=>{
   raw.enable_continued_review!(observed,JSON.stringify(policy),checkpoint);
   this.#reviewEnabled=true;
   this.#reviewHistory="continued-v2";
   this.#reviewRevision++;
  },documentRevision,false);
 }
 /** Read the explicit continued comment archive under the current publication guard. */
 reviewContinuedCheckpoint(guard?:SharedReviewGuard):string{
  this.#checkReview(guard);
  const raw=this.#requireContinuedReviewCapability();
  if(this.#reviewHistory!=="continued-v2")throw new SharedEditorError("review_history_policy","Select continued comment history");
  return raw.review_continued_checkpoint!(this.#observation);
 }
 reviewSnapshot():SharedReviewSnapshot{const r=this.#requireReview();return {owner:this.#reviewOwner,documentRevision:this.view().revision,reviewRevision:this.#reviewRevision.toString(),view:JSON.parse(r.review_view_json!(this.#observation)) as SharedReviewView};}
 subscribeReview(listener:(snapshot:SharedReviewSnapshot)=>void):()=>void{this.#requireReview();this.#reviewListeners.add(listener);return()=>this.#reviewListeners.delete(listener);}
 captureReviewAnchor(target:SharedReviewTarget,documentRevision?:string):string{this.#check(documentRevision);const r=this.#live();if(!this.supportsReview())throw new SharedEditorError("review_unavailable","Use matching native review anchors");return r.capture_review_anchor!(this.#observation,JSON.stringify(target));}
 resolveReviewAnchor(packet:string):SharedReviewResolution{const r=this.#live();if(!this.supportsReview())throw new SharedEditorError("review_unavailable","Use matching native review anchors");return JSON.parse(r.resolve_review_anchor!(packet)) as SharedReviewResolution;}
 /** Optional lazy read: older comment runtimes remain supported without fabricating historical text. */
 supportsReviewQuotes():boolean{const r=this.#live();return this.supportsReview()&&r.review_quote_version?.()==="1"&&typeof r.read_review_quote==="function";}
 readReviewQuote(packet:string):SharedReviewQuote{if(!this.supportsReviewQuotes())throw new SharedEditorError("review_quotes_unavailable","Use matching native historical review quotes");return JSON.parse(this.#live().read_review_quote!(packet)) as SharedReviewQuote;}
 /** Read the complete semantic clipboard at an original native review anchor. */
 readReviewClipboard(packet:string):SharedReviewClipboard{
  const raw=this.#live();
  if(raw.review_clipboard_version?.()!=="1"||typeof raw.read_review_clipboard!=="function")throw new SharedEditorError("review_clipboard_unavailable","Use a matching native historical clipboard runtime");
  return JSON.parse(raw.read_review_clipboard(packet)) as SharedReviewClipboard;
 }
 /** Read attributed comment events, including visibility changes, at this exact publication. */
 readReviewThreadHistory(thread:SharedReviewId,offset=0,guard?:SharedReviewGuard):SharedReviewThreadHistoryPage{
  this.#checkReview(guard);
  const raw=this.#requireReview();
  if(raw.review_thread_history_version?.()!=="1"||typeof raw.read_review_thread_history!=="function")throw new SharedEditorError("review_thread_history_unavailable","Use a matching native review history runtime");
  return JSON.parse(raw.read_review_thread_history(this.#observation,JSON.stringify({thread,offset}))) as SharedReviewThreadHistoryPage;
 }
 /** Read the exact original birth, falling back to the first page on older native owners. */
 readReviewThreadBirth(thread: SharedReviewId, guard?: SharedReviewGuard): SharedReviewThreadHistoryEntry {
  this.#checkReview(guard);
  const raw = this.#requireReview();
  if (raw.review_thread_transcript_version?.() === "1" && typeof raw.read_review_thread_birth === "function") {
   return JSON.parse(raw.read_review_thread_birth(this.#observation, JSON.stringify(thread))) as SharedReviewThreadHistoryEntry;
  }
  const [birth] = this.readReviewThreadHistory(thread, 0, guard).events;
  if (!birth) throw new SharedEditorError("review_thread_history_unavailable", "The original review thread birth is unavailable");
  return birth;
 }
 /** Return the bounded native transcript when this owner exposes the one-pass reader. */
 readReviewThreadTranscript(thread: SharedReviewId, guard?: SharedReviewGuard): SharedReviewThreadTranscript | null {
  this.#checkReview(guard);
  const raw = this.#requireReview();
  if (raw.review_thread_transcript_version?.() !== "1" || typeof raw.read_review_thread_transcript !== "function") return null;
  return JSON.parse(raw.read_review_thread_transcript(this.#observation, JSON.stringify(thread))) as SharedReviewThreadTranscript;
 }
 #requireReviewActionClock():SharedRustOwner{
  const raw=this.#requireReview();
  if(raw.review_action_clock_version?.()!=="1"||typeof raw.preview_review_action_clock!=="function"||typeof raw.dispatch_review_with_clock!=="function")throw new SharedEditorError("review_action_clock_unavailable","Use a matching native review intent runtime");
  return raw;
 }
 /** Return the exact proposed original event's prefix, without changing either owner. */
 previewReviewActionClock(action:SharedReviewAction,guard:SharedReviewGuard):SharedReviewWriterClock|null{
  this.#checkReview(guard);
  const raw=this.#requireReviewActionClock();
  return JSON.parse(raw.preview_review_action_clock!(this.#observation,JSON.stringify(action))) as SharedReviewWriterClock|null;
 }
 /** The staged native event must match the expected prefix before its publication. */
 dispatchReviewWithClock(action:SharedReviewAction,expected:SharedReviewWriterClock,guard:SharedReviewGuard):SharedReviewOutcome{
  this.#checkReview(guard);
  this.#requireReviewActionClock();
  return this.#run("local",(raw,o)=>{
   const result=JSON.parse(raw.dispatch_review_with_clock!(o,JSON.stringify({action,expected}))) as SharedReviewOutcome;
   if(result.kind==="committed")this.#reviewRevision++;
   return result;
  },guard.documentRevision,false);
 }
 dispatchReview(action:SharedReviewAction,guard?:SharedReviewGuard):SharedReviewOutcome{this.#checkReview(guard);return this.#run("local",(raw,o)=>{const result=JSON.parse(raw.dispatch_review!(o,JSON.stringify(action))) as SharedReviewOutcome;if(result.kind==="committed")this.#reviewRevision++;return result;},guard?.documentRevision,false);}
 undoReview(guard?:SharedReviewGuard):SharedReviewOutcome{return this.#performReviewHistory(false,guard);}
 redoReview(guard?:SharedReviewGuard):SharedReviewOutcome{return this.#performReviewHistory(true,guard);}
 #performReviewHistory(redo:boolean,guard?:SharedReviewGuard):SharedReviewOutcome{this.#checkReview(guard);return this.#run("local",(raw,o)=>{const result=JSON.parse(redo?raw.redo_review!(o):raw.undo_review!(o)) as SharedReviewOutcome;if(result.kind==="committed")this.#reviewRevision++;return result;},guard?.documentRevision,false);}
 setReviewAccess(access:SharedReviewAccess,guard?:SharedReviewGuard):boolean{this.#checkReview(guard);return this.#run("local",(raw,o)=>{const changed=raw.set_review_access!(o,access);if(changed)this.#reviewRevision++;return changed;},guard?.documentRevision,false);}
 /** Host-authenticated policy is separate from event bytes; historical catchup needs its verified original grant. Pending is not an ack: retain/retry it. */
 receiveReview(frame:string,verified:SharedReviewPolicy,guard?:SharedReviewGuard):SharedReviewImportOutcome{this.#checkReview(guard);return this.#run("remote",(raw,o)=>{const result=JSON.parse(raw.receive_review!(o,JSON.stringify(verified),frame)) as SharedReviewImportOutcome;if(result.kind==="applied")this.#reviewRevision++;return result;},guard?.documentRevision,false);}
 exportReview(after="0"):string{return this.#requireReview().export_review!(this.#observation,reviewCounterInput(after));}
 /** Additive capability; old comment-only runtimes never synthesize transport proofs in JS. */
 supportsReviewTransport():boolean{const r=this.#live();return this.supportsReview()&&r.review_transport_version?.()==="1"&&[r.local_review_clock,r.review_writer_clock,r.retained_review_receipt,r.export_review_through].every(f=>typeof f==="function");}
 #reviewTransportOwner():SharedRustOwner{const r=this.#requireReview();if(!this.supportsReviewTransport())throw new SharedEditorError("review_transport_unavailable","Use matching native review lineage proofs");return r;}
 localReviewClock():SharedReviewWriterClock{return JSON.parse(this.#reviewTransportOwner().local_review_clock!(this.#observation)) as SharedReviewWriterClock;}
 exportReviewThrough(after:string,through:string):string{return this.#reviewTransportOwner().export_review_through!(this.#observation,reviewCounterInput(after),reviewCounterInput(through));}
 reviewWriterClock(actor:string,principal:string,through?:string):SharedReviewWriterClock{return JSON.parse(this.#reviewTransportOwner().review_writer_clock!(this.#observation,JSON.stringify({actor,principal,...(through===undefined?{}:{through})}))) as SharedReviewWriterClock;}
 /** Proves only already-retained events. It never imports unknown input or acknowledges durability. */
 retainedReviewReceipt(frame:string,verified:SharedReviewPolicy):SharedReviewBatchReceipt{return JSON.parse(this.#reviewTransportOwner().retained_review_receipt!(this.#observation,JSON.stringify(verified),frame)) as SharedReviewBatchReceipt;}
 reviewCheckpoint(guard?:SharedReviewGuard):string{this.#checkReview(guard);return this.#requireReview().review_checkpoint!(this.#observation);}
 supportsDocumentVersions():boolean{const raw=this.#live();return raw.document_versions_version?.()==="1"&&[raw.capture_document_version,raw.read_document_version,raw.compare_document_version,raw.prepare_document_version_restore,raw.apply_document_version_restore].every(f=>typeof f==="function");}
 #versionOwner():SharedRustOwner{if(!this.supportsDocumentVersions())throw new SharedEditorError("versions_unavailable","Use complete matching native document versions");return this.#live();}
 /** Persist the immutable returned packet separately. Host author/time claims are not authentication. */
 captureVersion(name:string,author:string,createdAtMs:string,revision?:string):string{this.#check(revision);const owner=this.#versionOwner();return coded(()=>owner.capture_document_version!(this.#observation,JSON.stringify({name,author,createdAtMs})));}
 readVersion(packet:string):SharedDocumentVersionInfo{const owner=this.#versionOwner();return JSON.parse(coded(()=>owner.read_document_version!(packet))) as SharedDocumentVersionInfo;}
 supportsVersionSourceProofs():boolean{const r=this.#live();return this.supportsDocumentVersions()&&r.document_version_source_version?.()==="1"&&typeof r.verify_document_version_source==="function";}
 /** Prove source content without granting author rights or treating this read as server acceptance. */
 verifyVersionSource(packet:string):SharedDocumentVersionSource{if(!this.supportsVersionSourceProofs())throw new SharedEditorError("version_source_unavailable","Use matching native historical version proofs");const owner=this.#live();return JSON.parse(coded(()=>owner.verify_document_version_source!(packet))) as SharedDocumentVersionSource;}
 compareVersion(packet:string,revision?:string):SharedVersionComparison{this.#check(revision);return JSON.parse(this.#versionOwner().compare_document_version!(this.#observation,packet)) as SharedVersionComparison;}
 /** Prefix is consumed even if preparation fails or its preview is never applied. No accepted state changes. */
 prepareVersionRestore(packet:string,prefix:string,revision?:string):SharedDocumentVersionRestorePlan{this.#check(revision);if(this.#retired||this.#publishing)throw new SharedEditorError("version_preview_unavailable","Cannot prepare a restore while retired or publishing");const raw=this.#versionOwner().prepare_document_version_restore!(this.#observation,packet,prefix);let plan:SharedDocumentVersionRestorePlan;plan=new SharedDocumentVersionRestorePlan(this,raw,()=>this.#versionPlans.delete(plan));this.#versionPlans.add(plan);return plan;}
 /** Rust rejects a stale/foreign proof before publication. Current comment history is not restored. */
 applyVersionRestore(plan:SharedDocumentVersionRestorePlan):boolean{return this.#run("local",()=>this.#versionOwner().apply_document_version_restore!(nativeVersionPlan(this,plan)));}
 /** Proposals always use Rust source witnesses and semantic previews, never a JavaScript AST diff. */
 supportsDocumentSuggestions():boolean{const r=this.#live();return r.document_suggestions_version?.()==="1"&&[r.capture_document_suggestion,r.read_document_suggestion,r.verify_document_suggestion_source,r.prepare_document_suggestion,r.check_document_suggestion_preview,r.retained_writer_receipt_v2].every(f=>typeof f==="function");}
 #suggestionOwner():SharedRustOwner{if(!this.supportsDocumentSuggestions())throw new SharedEditorError("suggestions_unavailable","Use complete matching native suggestion capture, preview and receipt reads");return this.#live();}
 /** Pure capture, including read-only documents. Returned attribution still requires host authentication. */
 captureSuggestion(title:string,author:string,createdAtMs:string,draft:SharedDocumentSuggestionDraft,revision?:string):string{this.#check(revision);return this.#suggestionOwner().capture_document_suggestion!(this.#observation,JSON.stringify({title,author,createdAtMs,draft}));}
 /** Separate pure capability. No JS floor counting, accepted edits or fallback on older binaries. */
 supportsSuggestionGeneralText():boolean{const r=this.#live();return this.supportsDocumentSuggestions()&&r.suggestion_general_text_version?.()==="1"&&typeof r.plan_suggestion_general_text==="function";}
 /** Native protected-range draft with exact host-reserved floors, including read-only sources.
  * Prefixes stay consumed on refusal/discard; capture this result against the same revision. */
 planSuggestionGeneralText(selection:Extract<RichSelection,{kind:"text"}>,runs:readonly {text:string;formatsJson:string}[],prefix:string,revision?:string):SharedDocumentSuggestionDraft{this.#check(revision);if(!this.supportsSuggestionGeneralText())throw new SharedEditorError("suggestion_general_text_unavailable","Use matching native pure protected-range proposal planning");return JSON.parse(this.#live().plan_suggestion_general_text!(this.#observation,JSON.stringify({selection,runs,prefix}))) as SharedDocumentSuggestionDraft;}
 /** Pure native planning with fresh namespace IDs and exact image generation relocations. */
 planSuggestionClipboard(selection:Extract<RichSelection,{kind:"text"}>,clipboard:string,prefix:string,revision?:string):SharedSuggestionClipboardPlan{
  this.#check(revision);
  const raw=this.#suggestionOwner();
  if(raw.suggestion_clipboard_version?.()!=="1"||typeof raw.plan_suggestion_clipboard!=="function")throw new SharedEditorError("suggestion_clipboard_unavailable","Use a matching native rich suggestion runtime");
  return JSON.parse(raw.plan_suggestion_clipboard(this.#observation,JSON.stringify(selection),clipboard,prefix)) as SharedSuggestionClipboardPlan;
 }
 readSuggestion(packet:string):SharedDocumentSuggestionInfo{return JSON.parse(this.#suggestionOwner().read_document_suggestion!(packet)) as SharedDocumentSuggestionInfo;}
 verifySuggestionSource(packet:string):SharedDocumentSuggestionSource{return JSON.parse(this.#suggestionOwner().verify_document_suggestion_source!(packet)) as SharedDocumentSuggestionSource;}
 /** Optional immutable revisions never change the old complete proposal capability. */
 supportsSuggestionRevisions():boolean{const r=this.#live();return this.supportsDocumentSuggestions()&&r.document_suggestion_revisions_version?.()==="1"&&[r.capture_document_suggestion_revision,r.read_document_suggestion_revision,r.verify_document_suggestion_revision,r.document_suggestion_revision_packet].every(f=>typeof f==="function");}
 #revisionOwner():SharedRustOwner{if(!this.supportsSuggestionRevisions())throw new SharedEditorError("suggestion_revisions_unavailable","Use complete matching native immutable revision proofs");return this.#live();}
 /** Full replacement intent at the accepted source, not a delta against a proposed document.
  * The predecessor fixes attribution. No publication, accepted mutation or Accept occurs here. */
 captureSuggestionRevision(previousPacketJson:string,title:string,createdAtMs:string,draft:SharedDocumentSuggestionDraft,revision?:string):string{this.#check(revision);return this.#revisionOwner().capture_document_suggestion_revision!(this.#observation,JSON.stringify({previousPacketJson,title,createdAtMs,draft}));}
 readSuggestionRevision(previousPacket:string,packet:string):SharedSuggestionRevisionInfo{return JSON.parse(this.#revisionOwner().read_document_suggestion_revision!(previousPacket,packet)) as SharedSuggestionRevisionInfo;}
 verifySuggestionRevision(previousPacket:string,packet:string):SharedSuggestionRevisionSource{return JSON.parse(this.#revisionOwner().verify_document_suggestion_revision!(previousPacket,packet)) as SharedSuggestionRevisionSource;}
 /** Exact unchanged V1 child bytes. Never independently publish these instead of the revision. */
 revisionSuggestionPacket(previousPacket:string,packet:string):string{return this.#revisionOwner().document_suggestion_revision_packet!(previousPacket,packet);}
 /** Separate pure marker; older complete revision runtimes keep their existing behavior. */
 supportsSuggestionFormatRebase():boolean{const r=this.#live();return this.supportsSuggestionRevisions()&&r.suggestion_format_rebase_version?.()==="1"&&typeof r.rebase_document_suggestion_format==="function";}
 /** Capture an original-character formatting revision, never an accepted edit or JS range diff. */
 rebaseSuggestionFormat(previousPacketJson:string,title:string,createdAtMs:string,revision?:string):SharedSuggestionFormatRebase{this.#check(revision);if(!this.supportsSuggestionFormatRebase())throw new SharedEditorError("suggestion_format_rebase_unavailable","Use matching native formatting rebase proofs");return JSON.parse(this.#live().rebase_document_suggestion_format!(this.#observation,JSON.stringify({previousPacketJson,title,createdAtMs}))) as SharedSuggestionFormatRebase;}
 /** Separate pure pair; text policy, scalar identity and structural consequences stay native. */
 supportsSuggestionTextRebase():boolean{const r=this.#live();return this.supportsSuggestionRevisions()&&r.suggestion_text_rebase_version?.()==="1"&&typeof r.rebase_document_suggestion_text==="function";}
 /** Prefixes must be durably reserved by the host, including on refusal/discard. No accepted
  * edits or history-family enablement occur; the predecessor fixes scope and attribution. */
 rebaseSuggestionText(previousPacketJson:string,title:string,createdAtMs:string,prefix:string,policy:SharedSuggestionTextRebasePolicy,revision?:string):SharedSuggestionTextRebase{this.#check(revision);if(!this.supportsSuggestionTextRebase())throw new SharedEditorError("suggestion_text_rebase_unavailable","Use matching native complete-text rebase proofs");return JSON.parse(this.#live().rebase_document_suggestion_text!(this.#observation,JSON.stringify({previousPacketJson,title,createdAtMs,prefix,policy}))) as SharedSuggestionTextRebase;}
 /** A ready handle is source-bound, not an Accept command. Pending/conflicting native handles are released immediately. */
 prepareSuggestion(packet:string,revision?:string):SharedDocumentSuggestionPreparation{
  this.#check(revision);if(this.#retired||this.#publishing)throw new SharedEditorError("suggestion_preview_unavailable","Cannot prepare while retired or publishing");
  const raw=this.#suggestionOwner().prepare_document_suggestion!(this.#observation,packet);let summary:SharedSuggestionPreparationSummary;
  try{summary=JSON.parse(raw.summary_json()) as SharedSuggestionPreparationSummary;if(summary.kind!=="ready"&&summary.kind!=="pending"&&summary.kind!=="conflict")throw new SharedEditorError("suggestion_preview_invalid","Native preparation did not declare a result");}catch(error){raw.free();throw error;}
  if(summary.kind!=="ready"){raw.free();return summary;}
  let preview:SharedDocumentSuggestionPreview;preview=new SharedDocumentSuggestionPreview(this,raw,summary,()=>this.#suggestionPreviews.delete(preview));this.#suggestionPreviews.add(preview);return {kind:"ready",preview};
 }
 checkSuggestionPreview(preview:SharedDocumentSuggestionPreview,suggestionId?:string):void{const prepared=nativeSuggestionPreview(this,preview);this.#suggestionOwner().check_document_suggestion_preview!(prepared.raw,suggestionId??prepared.id);}
 /** Checks native retained operations only; the caller must authenticate the server decision separately. */
 retainedWriterReceiptV2(receipt:SharedWriterReceiptV2):SharedWriterReceiptRetention{return JSON.parse(this.#suggestionOwner().retained_writer_receipt_v2!(JSON.stringify(receipt))) as SharedWriterReceiptRetention;}
 /** Complete native pairing only. No JS operation/AST fallback is permitted. */
 supportsReviewedHistory():boolean{const r=this.#live();return r.reviewed_history_version?.()==="1"&&[r.reviewed_history_enabled,r.reviewed_history_identity_json,r.adopted_suggestion_json,r.enable_reviewed_history,r.reviewed_checkpoint,r.verify_document_suggestion_effect,r.check_document_suggestion_effect_proof,r.adopt_suggestion_history].every(f=>typeof f==="function");}
 #reviewedOwner():SharedRustOwner{if(!this.supportsReviewedHistory())throw new SharedEditorError("reviewed_history_unavailable","Use matching native reviewed history");return this.#live();}
 reviewedHistoryIdentity():SharedReviewedHistoryIdentity|null{const r=this.#live();return r.reviewed_history_enabled?.()===true?reviewedHistoryIdentity(JSON.parse(this.#reviewedOwner().reviewed_history_identity_json!()) as SharedReviewedHistoryIdentity):null;}
 adoptedSuggestion(id:string):SharedOwnedSuggestionAcceptance|null{return JSON.parse(this.#reviewedOwner().adopted_suggestion_json!(id)) as SharedOwnedSuggestionAcceptance|null;}
 /** Pure semantic verification, including read-only. Final server authority remains separate. */
 verifySuggestionEffect(packet:string,effect:SharedDocumentSuggestionEffect,revision?:string):SharedSuggestionEffectVerification{
  this.#check(revision);if(this.#retired||this.#publishing)throw new SharedEditorError("suggestion_effect_unavailable","Cannot verify while retired or publishing");
  const raw=this.#reviewedOwner().verify_document_suggestion_effect!(this.#observation,packet,JSON.stringify(effect));let summary:SharedSuggestionEffectSummary;
  try{summary=JSON.parse(raw.summary_json()) as SharedSuggestionEffectSummary;if(summary.kind!=="verified"&&summary.kind!=="pending")throw new SharedEditorError("suggestion_effect_invalid","Native proof did not declare a result");}catch(error){raw.free();throw error;}
  if(summary.kind==="pending"){raw.free();return summary;}
  let proof:SharedDocumentSuggestionEffectProof;proof=new SharedDocumentSuggestionEffectProof(this,raw,summary,()=>this.#suggestionEffects.delete(proof));this.#suggestionEffects.add(proof);return {kind:"verified",proof};
 }
 checkSuggestionEffect(proof:SharedDocumentSuggestionEffectProof):void{this.#reviewedOwner().check_document_suggestion_effect_proof!(nativeSuggestionEffectProof(this,proof));}
 /** Caller authenticates the ORIGINAL owned server decision first. No accepted command is rerun. */
 adoptSuggestionHistory(proof:SharedDocumentSuggestionEffectProof,packet:string,acceptance:SharedOwnedSuggestionAcceptance):boolean{return this.#run("local",()=>this.#reviewedOwner().adopt_suggestion_history!(nativeSuggestionEffectProof(this,proof),packet,JSON.stringify(acceptance)),undefined,false);}
 /** Immutable for this facade's lifetime; recovery must select the same family explicitly. */
 selectionPolicy():P{this.#live();return this.#selectionPolicy as P;}
 supportsDocumentSelection():boolean{const raw=this.#live();return raw.document_selection_version?.()==="1"&&raw.document_typing_version?.()==="1"&&[raw.document_selection_enabled,raw.enable_document_selection,raw.observe_document,raw.document_view_json,raw.select_document,raw.copy_document_clipboard,raw.replace_document_plain_text,raw.replace_document_typing_text,raw.document_checkpoint,raw.document_typing_checkpoint].every(method=>typeof method==="function");}
 #documentOwner():SharedRustOwner{if(this.#selectionPolicy!=="document-v1"||!this.supportsDocumentSelection())throw new SharedEditorError("selection_policy","Use explicit selectionEditing document-v1 with matching native capabilities");return this.#live();}
 /** Local scope publication, not shared content; read-only selection remains allowed. */
 selectDocument(this:SharedRichEditor<"document-v1">,revision?:string):boolean{return this.#run("local",(_raw,o)=>this.#documentOwner().select_document!(o),revision,false);}
 supportsDocumentNavigation():boolean{const raw=this.#live();return this.supportsDocumentSelection()&&raw.document_navigation_version?.()==="1"&&typeof raw.collapse_document_selection==="function";}
 /** Separate paired capability; older document owners remain usable for their existing commands. */
 supportsDocumentTools():boolean{const raw=this.#live();return this.supportsDocumentSelection()&&raw.document_tools_version?.()==="1"&&[raw.document_selection_coverage_json,raw.document_selection_format_state_json,raw.document_block_layout_state_json,raw.change_document_selection_formats,raw.change_document_selection_layout].every(method=>typeof method==="function");}
 collapseDocumentSelection(this:SharedRichEditor<"document-v1">,side:"before"|"after",revision?:string):boolean{return this.#run("local",(_raw,o)=>{const raw=this.#documentOwner();if(!this.supportsDocumentNavigation())throw new SharedEditorError("document_navigation_unavailable","Use matching native document edge navigation");return raw.collapse_document_selection!(o,side);},revision,false);}
 replaceDocumentPlainText(this:SharedRichEditor<"document-v1">,paragraph:string,text:string,revision?:string):boolean{return this.#run("local",(_raw,o)=>this.#documentOwner().replace_document_plain_text!(o,JSON.stringify({paragraph,text})),revision);}
 replaceDocumentTypingText(this:SharedRichEditor<"document-v1">,paragraph:string,text:string,clockMs:string,revision?:string):boolean{return this.#run("local",(_raw,o)=>this.#documentOwner().replace_document_typing_text!(o,JSON.stringify({paragraph,text,clockMs})),revision);}
 copyDocument(this:SharedRichEditor<"document-v1">):ClipboardContent|null{return JSON.parse(this.#documentOwner().copy_document_clipboard!(this.#observation)) as ClipboardContent|null;}
 /** Rich paste is separately negotiated; earlier document-selection runtimes still work. */
 supportsDocumentClipboard():boolean{const raw=this.#live();return this.supportsDocumentSelection()&&raw.document_clipboard_version?.()==="1"&&typeof raw.paste_document_clipboard==="function";}
 /** Prefix must be permanently reserved on success, refusal and Undo. No plain-text fallback. */
 pasteDocumentClipboard(this:SharedRichEditor<"document-v1">,clipboardJson:string,prefix:string,revision?:string):boolean{return this.#run("local",(_raw,o)=>{const raw=this.#documentOwner();if(!this.supportsDocumentClipboard())throw new SharedEditorError("document_clipboard_unavailable","Use matching native whole-document rich paste");return raw.paste_document_clipboard!(o,JSON.stringify({clipboardJson,prefix}));},revision);}
 /** Whole-document Copy and replacement that need no document selection (any selection family); an older runtime may lack it. */
 supportsDocumentReplace():boolean{const raw=this.#live();return raw.document_replace_version?.()==="1"&&typeof raw.copy_whole_document_clipboard==="function"&&typeof raw.replace_document_clipboard==="function";}
 /** The whole document as a semantic clipboard, whatever the selection; `null` when empty. A pure read. */
 copyWholeDocument():ClipboardContent|null{const raw=this.#live();if(!this.supportsDocumentReplace())throw new SharedEditorError("document_replace_unavailable","Use matching native whole-document replacement");return JSON.parse(raw.copy_whole_document_clipboard!(this.#observation)) as ClipboardContent|null;}
 /**
  * Replace the whole document with native clipboard JSON as one writer-local Undo step ending in a caret, lowered to
  * ordinary flow paste and block deletions peers converge on; Undo restores the previous content and selection.
  * Prefix must be permanently reserved on success, refusal and Undo. Refused when the group would exceed 64 steps
  * (observed root blocks plus one per 64 pasted root blocks).
  */
 replaceDocumentClipboard(clipboardJson:string,prefix:string,revision?:string):boolean{return this.#run("local",(raw,o)=>{if(!this.supportsDocumentReplace())throw new SharedEditorError("document_replace_unavailable","Use matching native whole-document replacement");return raw.replace_document_clipboard!(o,JSON.stringify({clipboardJson,prefix}));},revision);}
 descriptor():SharedOwnerDescriptor{this.#live();return JSON.parse(this.#descriptor) as SharedOwnerDescriptor;}
 richLanguageVersion():1|2|3|4|5|6{const language=sharedProtocolLanguage(this.descriptor());if(language===undefined)throw new SharedEditorError("owner_abi","Unsupported shared native language");return language;}
 /** Link URL policy: 2 (safeLinkV2: http/https plus canonical mailto/tel/sms) for a shared V5 owner, else 1. */
 linkPolicyVersion():1|2{const language=this.richLanguageVersion();return (language===5||language===6)&&this.#live().link_policy_version?.()==="2"?2:1;}
 documentJson():string{return this.view().documentJson;}
 /** Read the same core property-state contract under the current opaque observation. */
 supportsInlineFormatState():boolean{return typeof this.#live().inline_format_state_json==="function";}
 supportsStandardInlineControls():boolean{return this.supportsInlineFormatState()&&typeof this.#live().caret_formats_json==="function";}
 supportsInlinePropertyPatches():boolean{return typeof this.#live().patch_inline_format_properties==="function";}
 supportsReadOnly():boolean{const raw=this.#live();return typeof raw.read_only_version==="function"&&raw.read_only_version()==="1"&&typeof raw.set_read_only==="function";}
 supportsCodeExit():boolean{const raw=this.#live();return typeof raw.code_exit_version==="function"&&raw.code_exit_version()==="1"&&typeof raw.exit_code_block==="function";}
 supportsFlowNavigation():boolean{const raw=this.#live();return typeof raw.flow_navigation_version==="function"&&raw.flow_navigation_version()==="1"&&typeof raw.navigate_flow==="function"&&typeof raw.insert_paragraph_adjacent==="function";}
 supportsAtomEditing():boolean{const raw=this.#live();return typeof raw.atom_edit_version==="function"&&raw.atom_edit_version()==="1"&&typeof raw.delete_atom==="function"&&typeof raw.replace_atom_plain_text==="function"&&typeof raw.replace_atom_typing_text==="function";}
 supportsGeneralRanges():boolean{const raw=this.#live();return typeof raw.general_range_version==="function"&&raw.general_range_version()==="1"&&[raw.enable_general_ranges,raw.replace_general_range_text,raw.replace_general_range_plain_text,raw.replace_general_range_typing_text,raw.general_checkpoint,raw.general_typing_checkpoint].every(method=>typeof method==="function");}
 /** Separate exact capability; older general-range runtimes must not reinterpret an opaque clipboard. */
 supportsGeneralInlinePaste():boolean{const raw=this.#live();return this.supportsGeneralRanges()&&typeof raw.general_inline_paste_version==="function"&&raw.general_inline_paste_version()==="1"&&typeof raw.paste_general_inline_clipboard==="function";}
 pasteGeneralInlineClipboard(selection:Extract<RichSelection,{kind:"text"}>,clipboardJson:string,prefix:string,revision?:string):boolean{return this.#run("local",(raw,o)=>{if(!this.supportsGeneralInlinePaste())throw new SharedEditorError("general_inline_paste_unavailable","Use matching native general inline clipboard paste");return raw.paste_general_inline_clipboard!(o,JSON.stringify({selection,clipboardJson,prefix}));},revision);}
 supportsGeneralFlowPaste():boolean{const raw=this.#live();return this.supportsGeneralRanges()&&typeof raw.general_flow_paste_version==="function"&&raw.general_flow_paste_version()==="1"&&typeof raw.paste_general_flow_clipboard==="function";}
 supportsGeneralParagraph():boolean{const raw=this.#live();return this.supportsGeneralRanges()&&typeof raw.general_paragraph_version==="function"&&raw.general_paragraph_version()==="1"&&typeof raw.insert_general_paragraph==="function";}
 insertGeneralParagraph(selection:Extract<RichSelection,{kind:"text"}>,prefix:string,revision?:string):boolean{return this.#run("local",(raw,o)=>{if(!this.supportsGeneralParagraph())throw new SharedEditorError("general_paragraph_unavailable","Use matching native general paragraph editing");return raw.insert_general_paragraph!(o,JSON.stringify({selection,prefix}));},revision);}
 pasteGeneralFlowClipboard(selection:Extract<RichSelection,{kind:"text"}>,clipboardJson:string,right:string,prefix:string,revision?:string):boolean{return this.#run("local",(raw,o)=>{if(!this.supportsGeneralFlowPaste())throw new SharedEditorError("general_flow_paste_unavailable","Use matching native general rich-flow clipboard paste");return raw.paste_general_flow_clipboard!(o,JSON.stringify({selection,clipboardJson,right,prefix}));},revision);}
 /** Multi-block inline drag-and-drop: one guarded native batch and one Undo step (`drop_general_text` version 1 or 2). */
 supportsGeneralTextDrop():boolean{const raw=this.#live(),version=typeof raw.general_text_drop_version==="function"?raw.general_text_drop_version():"";return (version==="1"||version==="2")&&typeof raw.drop_general_text==="function";}
 /** Version 2 also moves multi-block ranges across containers (boundaries trimmed in place); version 1 copies them only. */
 supportsCrossContainerTextMove():boolean{const raw=this.#live();return this.supportsGeneralTextDrop()&&raw.general_text_drop_version!()==="2";}
 /** Move or copy a multi-block text range to a caret; `false` when a move lands on its own edge. */
 /** A text range dragged onto a gap: moved (or copied) into fresh blocks there, one Undo step. */
 dropTextAtGap(source:Extract<RichSelection,{kind:"text"}>,gap:Extract<RichSelection,{kind:"gap"}>,effect:"move"|"copy",prefix:string,revision?:string):boolean{return this.#run("local",(raw,o)=>{if(!this.supportsGapCursor())throw new SharedEditorError("gap_cursor_unavailable","Use a matching native gap-cursor owner");return raw.drop_text_at_gap!(o,JSON.stringify({source,parent:gap.parent,before:gap.before,effect,prefix}));},revision);}
 dropGeneralText(source:Extract<RichSelection,{kind:"text"}>,target:RichPoint,effect:"move"|"copy",prefix:string,right:string,revision?:string):boolean{return this.#run("local",(raw,o)=>{if(!this.supportsGeneralTextDrop())throw new SharedEditorError("general_text_drop_unavailable","Use a native owner with multi-block text drop");return raw.drop_general_text!(o,JSON.stringify({source,target,effect,prefix,right}));},revision);}
 #generalOwner():SharedRustOwner{if(!this.supportsGeneralRanges())throw new SharedEditorError("general_range_unavailable","Use a matching native general-range owner");return this.#live();}
 /** Explicit one-way native admission. Durable hosts must bind the matching save family first. */
 enableGeneralRanges(revision?:string):boolean{return this.#run("local",(_raw,o)=>{if(this.#fixedRanges==="original")throw new SharedEditorError("range_policy","This durable session's range policy is immutable");return this.#generalOwner().enable_general_ranges!(o);},revision,false);}
 /** Durable storage binds this independently from natural/explicit history. */
 sealRangePolicy(policy:"original"|"general-v1"):void{this.#nativeRecoveryAccess();this.#live();if((policy!=="original"&&policy!=="general-v1")||(this.#fixedRanges!==undefined&&this.#fixedRanges!==policy)||(this.view().rangeEditing??"original")!==policy)throw new SharedEditorError("range_policy","Range policy does not match the native owner");this.#fixedRanges=policy;}
 replaceGeneralRangeText(selection:Extract<RichSelection,{kind:"text"}>,runs:readonly {text:string;formatsJson:string}[],prefix:string,revision?:string):boolean{return this.#run("local",(_raw,o)=>this.#generalOwner().replace_general_range_text!(o,JSON.stringify({selection,runs,prefix})),revision);}
 replaceGeneralRangePlainText(selection:Extract<RichSelection,{kind:"text"}>,text:string,prefix:string,revision?:string):boolean{return this.#run("local",(_raw,o)=>this.#generalOwner().replace_general_range_plain_text!(o,JSON.stringify({selection,text,prefix})),revision);}
 replaceGeneralRangeTypingText(selection:Extract<RichSelection,{kind:"text"}>,text:string,prefix:string,clockMs:string,revision?:string):boolean{return this.#run("local",(_raw,o)=>this.#generalOwner().replace_general_range_typing_text!(o,JSON.stringify({selection,text,prefix,clockMs})),revision);}
 supportsSelectionFormatting():boolean{const raw=this.#live();return typeof raw.selection_formatting_version==="function"&&raw.selection_formatting_version()==="1"&&typeof raw.selection_coverage_json==="function"&&typeof raw.selection_format_state_json==="function"&&typeof raw.change_selection_formats==="function";}
 /** Exact frozen V4 capability: model 14 plus every slice version "1" on the Rust owner. */
 supportsRichLanguageV4():boolean{const raw=this.#live(),language=this.richLanguageVersion();return (language===4||language===5||language===6)&&typeof raw.rich_language_version==="function"&&raw.rich_language_version()===String(language)&&(language===4||raw.link_policy_version?.()==="2")&&sharedV4SliceMethods.every(name=>typeof raw[name]==="function"&&raw[name]!()==="1");}
 /** Shared V4 block-field commands (list numbering, bookmarks with link-preserving rename, section open state). */
 #supportsV4BlockFields():boolean{const raw=this.#live();return this.supportsRichLanguageV4()&&raw.v4_block_fields_version?.()==="1"&&typeof raw.set_details_open==="function"&&typeof raw.bookmark_index_json==="function";}
 supportsListNumbering():boolean{return this.#supportsV4BlockFields();}
 supportsBookmarks():boolean{return this.#supportsV4BlockFields();}
 supportsDetails():boolean{return this.#supportsV4BlockFields();}
 #requireV4BlockFields():void{if(!this.#supportsV4BlockFields())throw new SharedEditorError("language_unavailable","Use a matching native shared V4 owner with block-field commands");}
 setListNumbering(intent:SharedListNumberingIntent,revision?:string):boolean{this.#requireV4BlockFields();return this.dispatch({commands:sharedListNumberingCommands(intent)},revision);}
 /** Shared V5 list markers (`setBulletStyle`, `setListItemValue`, `decimal-leading-zero`); false for V1–V4 owners. */
 supportsListMarkers():boolean{return this.richLanguageVersion()===6&&this.#supportsV4BlockFields()&&this.#live().list_marker_version?.()==="1";}
 #requireListMarkers():void{if(!this.supportsListMarkers())throw new SharedEditorError("language_unavailable","Use a matching native shared V6 owner with list-marker commands");}
 setBulletStyle(intent:SharedBulletStyleIntent,revision?:string):boolean{this.#requireListMarkers();return this.dispatch({commands:[encodeSharedBulletStyle(intent)]},revision);}
 setListItemValue(intent:SharedListItemValueIntent,revision?:string):boolean{this.#requireListMarkers();return this.dispatch({commands:[encodeSharedListItemValue(intent)]},revision);}
 setBookmark(intent:SharedSetBookmarkIntent,revision?:string):boolean{this.#requireV4BlockFields();return this.dispatch({commands:[encodeSharedSetBookmark(intent)]},revision);}
 renameBookmark(intent:SharedRenameBookmarkIntent,revision?:string):boolean{this.#requireV4BlockFields();return this.dispatch({commands:[encodeSharedRenameBookmark(intent)]},revision);}
 setDetailsOpen(block:string,open:boolean,revision?:string):boolean{if(typeof block!=="string"||typeof open!=="boolean")throw new TypeError("Section open intent needs a block string and a Boolean");return this.#run("local",(raw,o)=>{this.#requireV4BlockFields();return raw.set_details_open!(o,block,open);},revision);}
 bookmarkIndex():SharedBookmarkIndex{this.#requireV4BlockFields();return parseSharedBookmarkIndex(this.#live().bookmark_index_json!(this.#observation));}
 /** Explicit shared V4 structure commands (sections, page breaks, table captions): each is one guarded dispatch and one Undo step. */
 supportsSharedStructureV4():boolean{const raw=this.#live();return this.supportsRichLanguageV4()&&raw.structure_commands_v4_version?.()==="1";}
 /** Interchange capabilities of the structure slices, reported exactly like a local V4 owner: `@breditor/interchange`
  * then maps `<caption>` and forced page-break CSS (and Word/Google Docs page breaks) to native V4 content. */
 supportsTableCaptions():boolean{return this.supportsSharedStructureV4();}
 supportsPageBreaks():boolean{return this.supportsSharedStructureV4();}
 wrapDetails(first:string,last:string,wrapper:string,summary:string,revision?:string):boolean{return this.dispatch(sharedStructureRequestV4(this,{kind:"wrap_details",data:{first,last,wrapper,summary,open:true}}),revision);}
 unwrapDetails(wrapper:string,revision?:string):boolean{return this.dispatch(sharedStructureRequestV4(this,{kind:"unwrap_details",data:{wrapper}}),revision);}
 /** Rich V6 slice 16: block HTML comments (`insert_html_comment` / `set_html_comment_text` / `delete_html_comment`) and inline ones (`set_format`). */
 supportsHtmlComments():boolean{return this.richLanguageVersion()===6&&this.#live().html_comment_version?.()==="1";}
 /** Insert one block comment into `parent`'s flow (the document when null) before `before` (append when null). */
 insertHtmlComment(block:string,parent:string|null,before:string|null,text:string,revision?:string):boolean{
  if(!this.supportsHtmlComments())throw new SharedEditorError("html_comment_unavailable","Use an explicitly selected native shared V6 owner");
  if(!isRichHtmlCommentText(text))throw new SharedEditorError("html_comment_text","Comment text cannot contain -->, <!-- or control characters");
  return this.dispatch({commands:[{kind:"insert_html_comment",data:{block,parent,before,text}}]},revision);
 }
 /** Replace one block comment's data as one writer-local Undo step. */
 setHtmlCommentText(block:string,text:string,revision?:string):boolean{
  if(!this.supportsHtmlComments())throw new SharedEditorError("html_comment_unavailable","Use an explicitly selected native shared V6 owner");
  if(!isRichHtmlCommentText(text))throw new SharedEditorError("html_comment_text","Comment text cannot contain -->, <!-- or control characters");
  return this.dispatch({commands:[{kind:"set_html_comment_text",data:{block,text}}]},revision);
 }
 /** Rich V6 slice 11: the root-level contents block (`insert_table_of_contents` / `delete_table_of_contents`). */
 supportsTableOfContents():boolean{return this.richLanguageVersion()===6&&this.#live().table_of_contents_version?.()==="1";}
 /** Insert one contents block before `before` (append when null), listing headings up to `maxLevel` (all when omitted). */
 insertTableOfContents(block:string,before:string|null,maxLevel?:number,revision?:string):boolean{
  if(!this.supportsTableOfContents())throw new SharedEditorError("table_of_contents_unavailable","Use an explicitly selected native shared V6 owner");
  if(maxLevel!==undefined&&!(Number.isInteger(maxLevel)&&maxLevel>=1&&maxLevel<=6))throw new SharedEditorError("table_of_contents_level","Contents level must be 1 to 6");
  return this.dispatch({commands:[{kind:"insert_table_of_contents",data:{block,before,...(maxLevel===undefined?{}:{max_level:maxLevel})}}]},revision);
 }
 /** Rich V6 slice 17: General HTML (`wrap_html_block` / `unwrap_html_block` / `set_html_attributes`; inline stacks via selection formats). */
 supportsGeneralHtml():boolean{return this.richLanguageVersion()===6&&this.#live().general_html_version?.()==="1";}
 /** Wrap the direct sibling range `first`..`last` in one fresh HTML block `wrapper` named `name` (a sealed block element). */
 wrapHtmlBlock(first:string,last:string,wrapper:string,name:string,attributes:string|null,revision?:string):boolean{
  if(!this.supportsGeneralHtml())throw new SharedEditorError("general_html_unavailable","Use an explicitly selected native shared V6 owner");
  return this.dispatch({commands:[{kind:"wrap_html_block",data:{first,last,wrapper,name,attributes}}]},revision);
 }
 /** Remove one HTML block layer; its body keeps its identities. */
 unwrapHtmlBlock(wrapper:string,revision?:string):boolean{
  if(!this.supportsGeneralHtml())throw new SharedEditorError("general_html_unavailable","Use an explicitly selected native shared V6 owner");
  return this.dispatch({commands:[{kind:"unwrap_html_block",data:{wrapper}}]},revision);
 }
 /** Replace (`string`) or remove (`null`) a carrier's canonical attribute list as one writer-local Undo step. */
 setHtmlAttributes(block:string,attributes:string|null,revision?:string):boolean{
  if(!this.supportsGeneralHtml())throw new SharedEditorError("general_html_unavailable","Use an explicitly selected native shared V6 owner");
  return this.dispatch({commands:[{kind:"set_html_attributes",data:{block,attributes}}]},revision);
 }
 /** The live host General HTML allowlist, or `null` while it is empty (the default: no General HTML). */
 generalHtmlPolicy():RichGeneralHtmlPolicy|null{
  if(!this.supportsGeneralHtml())return null;
  const parsed=JSON.parse(this.#live().general_html_policy_json?.()??"null") as RichGeneralHtmlPolicy|null;
  return parsed&&(parsed.elements.length||parsed.attributes.length)?Object.freeze({elements:Object.freeze([...parsed.elements]),attributes:Object.freeze([...parsed.attributes])}):null;
 }
 /** Replace this writer's host allowlist (`null` empties it); returns whether it changed. Content and history
  * are kept; later local changes that add refused markup fail with `breditor_shared.general_html_policy`.
  * Peer changes are never filtered: the allowlist is a host input of this owner, not room authority. */
 setGeneralHtmlPolicy(policy:RichGeneralHtmlPolicy|null,revision?:string):boolean{
  if(!this.supportsGeneralHtml())throw new SharedEditorError("general_html_unavailable","Use an explicitly selected native shared V6 owner");
  const names=(value:unknown):string[]=>{if(!Array.isArray(value)||value.some(item=>typeof item!=="string"))throw new TypeError("A General HTML policy lists element and attribute names");return [...value as string[]];};
  const input=policy===null?"null":JSON.stringify({elements:names(policy?.elements),attributes:names(policy?.attributes)});
  return this.#run("local",(raw,observation)=>{
   if(typeof raw.set_general_html_policy!=="function")throw new SharedEditorError("general_html_unavailable","Use a matching native shared V6 owner");
   return raw.set_general_html_policy(observation,input);
  },revision,false);
 }
 /** Set (`string`, a canonical stack) or clear (`null`) the selection's inline HTML element stack. */
 setHtmlInline(stack:string|null,revision?:string):boolean{
  if(!this.supportsGeneralHtml())throw new SharedEditorError("general_html_unavailable","Use an explicitly selected native shared V6 owner");
  const literal=JSON.stringify([{type:"breditor/html-inline",properties:{"breditor/html-stack":stack??"<span>"}}]);
  return this.changeSelectionFormats([{kind:stack===null?"remove":"set",formatsJson:literal}],revision);
 }
 /** Rich V6 slice 18: footnotes and endnotes (`insert_note` / `remove_note` / `convert_note`). */
 supportsNotes():boolean{return this.richLanguageVersion()===6&&this.#live().note_version?.()==="1";}
 /** Create note `id` of `kind` (1 footnote, 2 endnote) in fresh block `note` with the fresh flow `body`, referenced from
  * `length` UTF-16 units at `offset` of text block `block`; one writer-local Undo step. */
 insertNote(block:string,offset:number,length:number,kind:1|2,id:string,note:string,body:readonly unknown[],revision?:string):boolean{
  if(!this.supportsNotes())throw new SharedEditorError("notes_unavailable","Use an explicitly selected native shared V6 owner");
  if(!isRichNoteId(id))throw new SharedEditorError("note_id","A note id is 1-64 characters of [a-z0-9-] starting with a letter or digit");
  return this.dispatch({commands:[{kind:"insert_note",data:{block,offset,length,kind,id,note,body}}]},revision);
 }
 /** Remove note `id` and every reference to it. */
 removeNote(id:string,revision?:string):boolean{
  if(!this.supportsNotes())throw new SharedEditorError("notes_unavailable","Use an explicitly selected native shared V6 owner");
  return this.dispatch({commands:[{kind:"remove_note",data:{id}}]},revision);
 }
 /** Switch note `id` (and its references) to `kind`. */
 convertNote(id:string,kind:1|2,revision?:string):boolean{
  if(!this.supportsNotes())throw new SharedEditorError("notes_unavailable","Use an explicitly selected native shared V6 owner");
  return this.dispatch({commands:[{kind:"convert_note",data:{id,kind}}]},revision);
 }
 /** Rich V6 slice 20: the opt-in cross-reference profile (`insert_cross_reference`, `set_cross_reference`,
  * `update_cross_references`). */
 supportsCrossReferences():boolean{return this.crossReferenceVersion()!==0;}
 /** 1 for `headings-v1` (heading text and number), 2 for `targets-v1` (every target and display), 0 without. */
 crossReferenceVersion():0|1|2{
  if(this.richLanguageVersion()!==6)return 0;
  const version=this.#live().cross_reference_version?.();
  return version==="1"?1:version==="2"?2:0;
 }
 /** Replace a prose range by one cross-reference unit: one writer-local Undo step. `heading` is a heading block,
  * or `{target}` a stored `bookmark:`, `heading:`, `note:` or `caption:` target (`targets-v1`). */
 insertCrossReference(selection:Extract<RichSelection,{kind:"text"}>,heading:string|{readonly target:string},display:SharedCrossReferenceDisplay,revision?:string):boolean{
  return this.#crossReference("insert_cross_reference",selection,heading,display,revision);
 }
 /** Replace one whole selected cross-reference unit (new target or display): one writer-local Undo step. */
 setCrossReference(selection:Extract<RichSelection,{kind:"text"}>,heading:string|{readonly target:string},display:SharedCrossReferenceDisplay,revision?:string):boolean{
  return this.#crossReference("set_cross_reference",selection,heading,display,revision);
 }
 /** Refresh every stale cross-reference cache in one writer group; missing targets keep their caches. */
 updateCrossReferences(revision?:string):boolean{
  if(!this.supportsCrossReferences())throw new SharedEditorError("cross_references_unavailable","Use an explicitly selected native shared V6 cross-reference owner");
  return this.dispatch({commands:[{kind:"update_cross_references",data:{}}]},revision);
 }
 #crossReference(kind:"insert_cross_reference"|"set_cross_reference",selection:Extract<RichSelection,{kind:"text"}>,heading:string|{readonly target:string},display:SharedCrossReferenceDisplay,revision?:string):boolean{
  if(!this.supportsCrossReferences())throw new SharedEditorError("cross_references_unavailable","Use an explicitly selected native shared V6 cross-reference owner");
  const code=crossReferenceDisplayCodes.get(display);
  const target=typeof heading==="string"?`heading:${heading}`:typeof heading?.target==="string"?heading.target:undefined;
  if(selection?.kind!=="text"||target===undefined||code===undefined)throw new TypeError("A cross-reference replaces a text range with a target and a display");
  const data={anchor:selection.anchor,focus:selection.focus,target,display:code};
  return this.dispatch({commands:[kind==="insert_cross_reference"?{kind,data}:{kind,data}]},revision);
 }
 /** Rich V6 slice 19: merge fields and template slots (`insert_merge_field`, `set_merge_field`, `wrap_template_slot`,
  * `set_template_slot`, `unwrap_template_slot`). */
 supportsTemplates():boolean{return this.richLanguageVersion()===6&&this.#live().template_version?.()==="1";}
 /** Replace a text range by one merge field unit whose text is `label`: one writer-local Undo step. */
 insertMergeField(selection:Extract<RichSelection,{kind:"text"}>,name:string,label:string,fallback:string|null,revision?:string):boolean{
  return this.#mergeField("insert_merge_field",selection,name,label,fallback,revision);
 }
 /** Replace the merge field unit(s) a text range covers by one field: one writer-local Undo step. */
 setMergeField(selection:Extract<RichSelection,{kind:"text"}>,name:string,label:string,fallback:string|null,revision?:string):boolean{
  return this.#mergeField("set_merge_field",selection,name,label,fallback,revision);
 }
 #mergeField(kind:"insert_merge_field"|"set_merge_field",selection:Extract<RichSelection,{kind:"text"}>,name:string,label:string,fallback:string|null,revision?:string):boolean{
  if(!this.supportsTemplates())throw new SharedEditorError("templates_unavailable","Use an explicitly selected native shared V6 owner");
  if(selection?.kind!=="text"||typeof name!=="string"||typeof label!=="string"||fallback!==null&&typeof fallback!=="string")throw new TypeError("A merge field replaces a text range with a name, a label and an optional default");
  const data={anchor:selection.anchor,focus:selection.focus,name,label,default:fallback};
  return this.dispatch({commands:[kind==="insert_merge_field"?{kind,data}:{kind,data}]},revision);
 }
 /** Wrap the direct siblings `first..last` in fresh slot `wrapper`. */
 wrapTemplateSlot(first:string,last:string,wrapper:string,name:string,label:string,required:boolean,revision?:string):boolean{
  if(!this.supportsTemplates())throw new SharedEditorError("templates_unavailable","Use an explicitly selected native shared V6 owner");
  return this.dispatch({commands:[{kind:"wrap_template_slot",data:{first,last,wrapper,name,label,required}}]},revision);
 }
 /** Change slot `slot`'s name, label and required flag. */
 setTemplateSlot(slot:string,name:string,label:string,required:boolean,revision?:string):boolean{
  if(!this.supportsTemplates())throw new SharedEditorError("templates_unavailable","Use an explicitly selected native shared V6 owner");
  return this.dispatch({commands:[{kind:"set_template_slot",data:{slot,name,label,required}}]},revision);
 }
 /** Remove slot `slot`, keeping its flow. */
 unwrapTemplateSlot(slot:string,revision?:string):boolean{
  if(!this.supportsTemplates())throw new SharedEditorError("templates_unavailable","Use an explicitly selected native shared V6 owner");
  return this.dispatch({commands:[{kind:"unwrap_template_slot",data:{slot}}]},revision);
 }
 /** Rich V6 slice 12: embeds (`insert_embed` / `set_embed` / `delete_embed`). */
 supportsEmbeds():boolean{return this.richLanguageVersion()===6&&this.#live().embed_version?.()==="1";}
 /** Whether this explicit V6 owner accepts guarded whiteboard commands. */
 supportsWhiteboards():boolean{return this.richLanguageVersion()===6&&this.#live().whiteboard_version?.()==="1";}
 /** Rich V6 slice 12c: inline math authoring (`insert_inline_math`). */
 supportsInlineMath():boolean{return this.richLanguageVersion()===6&&this.#live().inline_math_version?.()==="1";}
 /** Replace a text range (or a selected formula, whole) by one inline formula: one writer-local Undo step. */
 insertInlineMath(selection:Extract<RichSelection,{kind:"text"}>,source:string,revision?:string):boolean{
  if(!this.supportsInlineMath())throw new SharedEditorError("embed_unavailable","Use an explicitly selected native shared V6 owner");
  if(selection?.kind!=="text"||typeof source!=="string")throw new TypeError("Inline math replaces a text range with a string source");
  return this.dispatch({commands:[{kind:"insert_inline_math",data:{anchor:selection.anchor,focus:selection.focus,source}}]},revision);
 }
 /** Insert one embed with checked `fields` in `parent`'s flow (the root when null) before `before` (append when null). */
 insertEmbed(block:string,parent:string|null,before:string|null,fields:Readonly<Record<string,string|number|boolean>>,revision?:string):boolean{
  if(!this.supportsEmbeds())throw new SharedEditorError("embed_unavailable","Use an explicitly selected native shared V6 owner");
  return this.dispatch({commands:[{kind:"insert_embed",data:{block,parent,before,fields}}]},revision);
 }
 /** Replace every stored field of embed `block`. */
 setEmbed(block:string,fields:Readonly<Record<string,string|number|boolean>>,revision?:string):boolean{
  if(!this.supportsEmbeds())throw new SharedEditorError("embed_unavailable","Use an explicitly selected native shared V6 owner");
  return this.dispatch({commands:[{kind:"set_embed",data:{block,fields}}]},revision);
 }
 /** Rich V6 slice 15: custom blocks (`insert_custom_block` / `set_custom_block` / `delete_custom_block`). */
 supportsCustomBlocks():boolean{return this.richLanguageVersion()===6&&this.#live().custom_block_version?.()==="1";}
 /** Install (`registryJson`) or clear (`null`) this owner's host custom block registry and return its resolved
  * manifest. Local host policy: never replicated; peers without it keep every block and may delete it. */
 setCustomBlockRegistry(registryJson:string|null):RichCustomBlockManifest{
  const raw=this.#live();
  if(!this.supportsCustomBlocks()||typeof raw.set_custom_block_registry!=="function")throw new SharedEditorError("custom_block_unavailable","Use an explicitly selected native shared V6 owner");
  if(registryJson!==null&&typeof registryJson!=="string")throw new TypeError("registryJson must be a string or null");
  let manifest:string;
  try{manifest=raw.set_custom_block_registry(registryJson??undefined);}catch{throw new SharedEditorError("custom_block_registry","The custom block registry is invalid");}
  this.#customBlockManifest=parseCustomBlockManifest(manifest);return this.#customBlockManifest;
 }
 /** The manifest of the installed registry (empty when none). */
 customBlockManifest():RichCustomBlockManifest{this.#live();return this.#customBlockManifest;}
 /** Insert one registered custom block of `kind` in `parent`'s flow (the root when null) before `before` (append
  * when null), at the kind's registered revision. */
 insertCustomBlock(block:string,parent:string|null,before:string|null,kind:string,attributes:Readonly<Record<string,unknown>>,fallback?:string,revision?:string):boolean{
  if(!this.supportsCustomBlocks())throw new SharedEditorError("custom_block_unavailable","Use an explicitly selected native shared V6 owner");
  const entry=this.#customBlockManifest.find(item=>item.kind===kind);
  if(!entry)throw new SharedEditorError("custom_block_unregistered","Install a registry that registers this kind");
  return this.dispatch({commands:[{kind:"insert_custom_block",data:{block,parent,before,kind,revision:entry.revision,attributes,...(fallback!==undefined?{fallback}:{})}}]},revision);
 }
 /** Replace the attributes and fallback of custom block `block` (its kind and revision stay). */
 setCustomBlock(block:string,attributes:Readonly<Record<string,unknown>>,fallback?:string,revision?:string):boolean{
  if(!this.supportsCustomBlocks())throw new SharedEditorError("custom_block_unavailable","Use an explicitly selected native shared V6 owner");
  return this.dispatch({commands:[{kind:"set_custom_block",data:{block,attributes,...(fallback!==undefined?{fallback}:{})}}]},revision);
 }
 /** Delete custom block `block` of any kind; `paragraph` is the fresh floor when its flow would be empty. */
 deleteCustomBlock(block:string,paragraph:string|null,revision?:string):boolean{
  if(!this.supportsCustomBlocks())throw new SharedEditorError("custom_block_unavailable","Use an explicitly selected native shared V6 owner");
  return this.dispatch({commands:[{kind:"delete_custom_block",data:{block,paragraph}}]},revision);
 }
 insertPageBreak(block:string,before:string|null,revision?:string):boolean{return this.dispatch(sharedStructureRequestV4(this,{kind:"insert_page_break",data:{block,before}}),revision);}
 deletePageBreak(block:string,paragraph:string|null,revision?:string):boolean{return this.dispatch(sharedStructureRequestV4(this,{kind:"delete_page_break",data:{block,paragraph}}),revision);}
 addTableCaption(table:string,caption:string,revision?:string):boolean{return this.dispatch(sharedStructureRequestV4(this,{kind:"add_table_caption",data:{block:table,caption}}),revision);}
 removeTableCaption(table:string,revision?:string):boolean{return this.dispatch(sharedStructureRequestV4(this,{kind:"remove_table_caption",data:{block:table}}),revision);}
 supportsBlockLayout():boolean{const raw=this.#live();const language=this.richLanguageVersion();return (language===3||language===4||language===5||language===6)&&typeof raw.block_layout_version==="function"&&raw.block_layout_version()==="1"&&typeof raw.block_layout_state_json==="function"&&typeof raw.change_selection_layout==="function";}
 blockLayoutState():import("@breditor/experimental-rich-content").RichBlockLayoutStateRead{if(!this.supportsBlockLayout())throw new SharedEditorError("layout_unavailable","Use an explicitly selected matching native layout V3 owner");const raw=this.#live();return JSON.parse(this.#selectionPolicy==="document-v1"&&this.supportsDocumentTools()?raw.document_block_layout_state_json!(this.#observation):raw.block_layout_state_json!(this.#observation)) as import("@breditor/experimental-rich-content").RichBlockLayoutStateRead;}
 changeSelectionLayout(patch:import("@breditor/experimental-rich-content").RichBlockLayoutPatch,revision?:string):boolean{return this.#run("local",(raw,o)=>{if(!this.supportsBlockLayout())throw new SharedEditorError("layout_unavailable","Use matching native layout V3 commands and reads");const input=encodeBlockLayoutPatch(patch);return this.#selectionPolicy==="document-v1"&&this.supportsDocumentTools()?raw.change_document_selection_layout!(o,input):raw.change_selection_layout!(o,input);},revision);}
 selectionCoverage(scope:"selection"|"document"="selection"):import("@breditor/experimental-rich-content").RichSelectionCoverageRead{if(!this.supportsSelectionFormatting())throw new SharedEditorError("selection_formatting_unavailable","Use a matching native selection-formatting owner");const raw=this.#live();return JSON.parse(this.#selectionPolicy==="document-v1"&&this.supportsDocumentTools()?raw.document_selection_coverage_json!(this.#observation,scope):raw.selection_coverage_json!(this.#observation,scope)) as import("@breditor/experimental-rich-content").RichSelectionCoverageRead;}
 /** Combined native subscript/superscript read (selection-format applicability); an older module lacks it. */
 supportsStandardScriptState():boolean{return this.supportsSelectionFormatting()&&typeof this.#live().standard_script_state_json==="function";}
 standardScriptState():import("@breditor/experimental-rich-content").RichStandardScriptStateRead{if(!this.supportsStandardScriptState())throw new SharedEditorError("standard_script_state_unavailable","Use a matching Rust owner with the combined script read");const raw=this.#live();return JSON.parse(raw.standard_script_state_json!(this.#observation)) as import("@breditor/experimental-rich-content").RichStandardScriptStateRead;}
 selectionFormatState(kind:string):import("@breditor/experimental-rich-content").RichSelectionFormatStateRead{if(!this.supportsSelectionFormatting())throw new SharedEditorError("selection_formatting_unavailable","Use a matching native selection-formatting owner");const raw=this.#live();return JSON.parse(this.#selectionPolicy==="document-v1"&&this.supportsDocumentTools()?raw.document_selection_format_state_json!(this.#observation,kind):raw.selection_format_state_json!(this.#observation,kind)) as import("@breditor/experimental-rich-content").RichSelectionFormatStateRead;}
 changeSelectionFormats(changes:readonly import("@breditor/experimental-rich-content").RichSelectionFormatChange[],revision?:string):boolean{return this.#run("local",(raw,o)=>{if(!this.supportsSelectionFormatting())throw new SharedEditorError("selection_formatting_unavailable","Use a matching native selection-formatting owner");const input=JSON.stringify({changes});return this.#selectionPolicy==="document-v1"&&this.supportsDocumentTools()?raw.change_document_selection_formats!(o,input):raw.change_selection_formats!(o,input);},revision);}
 deleteAtom(paragraph:string,movement:"before"|"after",revision?:string):boolean{return this.#run("local",(raw,o)=>{if(!this.supportsAtomEditing())throw new SharedEditorError("atom_edit_unavailable","Use a matching native atom-edit owner");return raw.delete_atom!(o,paragraph,movement);},revision);}
 replaceAtomPlainText(paragraph:string,text:string,revision?:string):boolean{return this.#run("local",(raw,o)=>{if(!this.supportsAtomEditing())throw new SharedEditorError("atom_edit_unavailable","Use a matching native atom-edit owner");return raw.replace_atom_plain_text!(o,paragraph,text);},revision);}
 replaceAtomTypingText(paragraph:string,text:string,clockMs:string,revision?:string):boolean{return this.#run("local",(raw,o)=>{if(!this.supportsAtomEditing())throw new SharedEditorError("atom_edit_unavailable","Use a matching native atom-edit owner");return raw.replace_atom_typing_text!(o,paragraph,text,clockMs);},revision);}
 /** Shared V4 inline commands (text language, mentions, image links): one native command and Undo step each. */
 supportsInlineCommandsV4():boolean{const raw=this.#live();return this.supportsRichLanguageV4()&&raw.inline_commands_v4_version?.()==="1"&&typeof raw.set_text_language==="function"&&typeof raw.insert_mention==="function"&&typeof raw.set_image_link==="function";}
 /** Native `change_selection_case` (UPPER, lower, Title Case, cycle); every shared rich language. */
 supportsCaseChange():boolean{const raw=this.#live();return typeof raw.case_change_version==="function"&&raw.case_change_version()==="1"&&typeof raw.change_selection_case==="function";}
 /** Change the letter case of the selection (a caret changes its whole block) in one Undo step. False when nothing changes. */
 changeSelectionCase(intent:import("@breditor/experimental-rich-content/rendering").RichCaseChangeIntent,revision?:string):boolean{const input=JSON.stringify(encodeCaseChangeIntent(intent));return this.#run("local",(raw,o)=>{if(!this.supportsCaseChange())throw new SharedEditorError("case_change_unavailable","Use a matching native shared owner with case change");return raw.change_selection_case!(o,input);},revision);}
 supportsTextLanguage():boolean{return this.supportsInlineCommandsV4()&&this.supportsSelectionFormatting();}
 supportsMentions():boolean{return this.supportsInlineCommandsV4();}
 /** Rich V6 mention kinds and stored prefixes (`insert_mention` with `prefix`). */
 supportsMentionKinds():boolean{return this.richLanguageVersion()===6&&this.supportsMentions()&&this.#live().mention_kind_version?.()==="1";}
 /** Rich V6 document title (`set_document_title`; typing through `insert_text` / `delete_text`). */
 /** Rich V6 inline editable exceptions (`breditor/editable-range`, restricted policy `ranges`). */
 /** Rich V6 inline bookmarks (`breditor/bookmark-anchor`; rename rewrites every stretch). */
 supportsInlineBookmarks():boolean{return this.richLanguageVersion()===6&&this.#live().inline_bookmark_version?.()==="1";}
 /** Rich V6 slice 10: running header, footer and page fields (`setPageRunningContent`). */
 supportsPageRunning():boolean{const raw=this.#live();return this.richLanguageVersion()===6&&raw.page_running_version?.()==="1"&&typeof raw.set_page_running_content==="function";}
 /** Replace the document's running header, footer and first-page texts in one Undo step; absent texts clear. */
 setPageRunningContent(data:RichPageRunningIntent,revision?:string):boolean{const input=JSON.stringify(encodePageRunningIntent(data));return this.#run("local",(raw,o)=>{if(!this.supportsPageRunning())throw new SharedEditorError("page_running_unavailable","Use an explicitly selected native shared V6 owner");return raw.set_page_running_content!(o,input);},revision);}
 /** Rich V6 slice 6: image layout (`setImageLayout`). */
 supportsImageLayout():boolean{const raw=this.#live();return this.richLanguageVersion()===6&&raw.image_layout_version?.()==="1"&&typeof raw.set_image_layout==="function";}
 /** Rich V6 reference images (`image-src` instead of an asset binding): admitted by every shared V6 owner. */
 supportsImageReferences():boolean{const raw=this.#live();return this.richLanguageVersion()===6&&raw.image_layout_version?.()==="1";}
 /** Set one image's layout (block, wrap-start, wrap-end, inline) in one Undo step. */
 setImageLayout(data:RichImageLayoutIntent,revision?:string):boolean{const input=JSON.stringify(encodeImageLayoutIntent(data));return this.#run("local",(raw,o)=>{if(!this.supportsImageLayout())throw new SharedEditorError("image_layout_unavailable","Use an explicitly selected native shared V6 owner");return raw.set_image_layout!(o,input);},revision);}
 /** Rich V6 slice 4: table and cell presentation (`setTableCellPresentation`, `setTablePresentation`). */
 supportsTablePresentation():boolean{const raw=this.#live();return this.richLanguageVersion()===6&&raw.table_presentation_version?.()==="1"&&typeof raw.set_table_cell_presentation==="function"&&typeof raw.set_table_presentation==="function"&&typeof raw.table_presentation_state_json==="function";}
 /** Native presentation state under the selection: each value a token, `null` or `"mixed"`; a `null` group is not covered. */
 tablePresentationState():RichTablePresentationState{if(!this.supportsTablePresentation())throw new SharedEditorError("table_presentation_unavailable","Use an explicitly selected native shared V6 owner");return parseTablePresentationState(this.#live().table_presentation_state_json!(this.#observation));}
 /** Set (token) or clear (`null`) the presentation of the covered cells in one Undo step; absent keys are kept. */
 setTableCellPresentation(data:RichCellPresentationIntent,revision?:string):boolean{const input=JSON.stringify(encodeCellPresentationIntent(data));return this.#run("local",(raw,o)=>{if(!this.supportsTablePresentation())throw new SharedEditorError("table_presentation_unavailable","Use an explicitly selected native shared V6 owner");return raw.set_table_cell_presentation!(o,input);},revision);}
 /** Set (token) or clear (`null`) the covered table's presentation in one Undo step; absent keys are kept. */
 setTablePresentation(data:RichTablePresentationIntent,revision?:string):boolean{const input=JSON.stringify(encodeTablePresentationIntent(data));return this.#run("local",(raw,o)=>{if(!this.supportsTablePresentation())throw new SharedEditorError("table_presentation_unavailable","Use an explicitly selected native shared V6 owner");return raw.set_table_presentation!(o,input);},revision);}
 /** Rich V6 slice 5: layout and nested tables (`setTableRole`, a table inside a table cell). */
 supportsLayoutTables():boolean{const raw=this.#live();return this.richLanguageVersion()===6&&raw.layout_tables_version?.()==="1"&&typeof raw.set_table_role==="function"&&typeof raw.table_role_state==="function";}
 /** The native role of the covered table, or `null` when no table is covered. */
 tableRoleState():RichTableRole|null{if(!this.supportsLayoutTables())throw new SharedEditorError("layout_tables_unavailable","Use an explicitly selected native shared V6 owner");return parseTableRoleState(this.#live().table_role_state!(this.#observation));}
 /** Mark the covered table as a data or layout table in one Undo step; layout turns header cells into data cells. */
 setTableRole(data:RichTableRoleIntent,revision?:string):boolean{const input=JSON.stringify(encodeTableRoleIntent(data));return this.#run("local",(raw,o)=>{if(!this.supportsLayoutTables())throw new SharedEditorError("layout_tables_unavailable","Use an explicitly selected native shared V6 owner");return raw.set_table_role!(o,input);},revision);}
 /** Mark (`name`) or unmark (`null`) the selection as a rich V6 inline bookmark in one Undo step; a block bookmark's name is refused. */
 setBookmarkAnchor(name:string|null,revision?:string):boolean{if(name!==null&&typeof name!=="string")throw new SharedEditorError("bookmark_anchor_input","Bookmark anchor name must be a string or null");const input=JSON.stringify({name});return this.#run("local",(raw,o)=>{if(!this.supportsInlineBookmarks()||typeof raw.set_bookmark_anchor!=="function"||!this.supportsSelectionFormatting())throw new SharedEditorError("bookmark_anchor_unavailable","Use an explicitly selected native shared V6 owner");return raw.set_bookmark_anchor!(o,input);},revision);}
 supportsEditableRanges():boolean{return this.richLanguageVersion()===6&&this.#live().editable_range_version?.()==="1";}
 /** Rich V6 skip-level list items (`indent_list_items` with `skip_item`). */
 supportsSkipItems():boolean{return this.richLanguageVersion()===6&&this.#live().skip_item_version?.()==="1";}
 supportsDocumentTitle():boolean{return this.richLanguageVersion()===6&&this.#live().document_title_version?.()==="1";}
 /** The V6 document title text, or `null` when the document has none (always `null` before V6). */
 documentTitle():string|null{
  if(!this.supportsDocumentTitle())return null;
  const root=(JSON.parse(this.documentJson()) as {root:{children:{type?:string;children?:{text?:string}[]}[]}}).root,first=root.children[0];
  return first?.type==="breditor/document-title"?(first.children??[]).map(run=>run.text??"").join(""):null;
 }
 /** The owner schema's typed inline catalog (`breditor/inline-format-catalog`), e.g. for interchange `extensionMarks`. */
 inlineCatalogJson():string{const raw=this.#live();if(typeof raw.inline_catalog_json!=="function")throw new SharedEditorError("inline_catalog_unavailable","Use a native owner that reports its inline catalog");return raw.inline_catalog_json();}
 /** The owner's schema includes the opt-in ruby V1 extension (`breditor-ruby/ruby`), the same rule as local owners;
  * interchange then maps `<ruby>`. Owners without the additive catalog read report false. */
 supportsRubyAnnotations():boolean{const raw=this.#live();if(this.#ruby===undefined){try{this.#ruby=typeof raw.inline_catalog_json==="function"&&((JSON.parse(raw.inline_catalog_json()) as {formats?:unknown[]}).formats??[]).some(format=>isRichRubyDeclaration(format as never));}catch{this.#ruby=false;}}return this.#ruby;}
 /** The owner schema admits the exact opt-in footnote V1 extension (`breditor-footnote/footnote`). */
 supportsFootnotes():boolean{const raw=this.#live();if(this.#footnotes===undefined){try{this.#footnotes=typeof raw.inline_catalog_json==="function"&&((JSON.parse(raw.inline_catalog_json()) as {formats?:unknown[]}).formats??[]).some(format=>isRichFootnoteDeclaration(format as never));}catch{this.#footnotes=false;}}return this.#footnotes;}
 supportsImageLinks():boolean{return this.supportsInlineCommandsV4();}
 /** Set (any letter case) or clear (`null`) the selection's language; a caret changes pending formats only. */
 /** Rich V6 slice 7: the native explicit per-run text direction (`set_text_direction`). */
 supportsTextDirection():boolean{const raw=this.#live();return this.richLanguageVersion()===6&&raw.text_direction_version?.()==="1"&&typeof raw.set_text_direction==="function"&&this.supportsSelectionFormatting();}
 /** Set (`"ltr"`/`"rtl"`) or clear (`null`) the explicit run direction of the selection; a caret changes pending formats only. */
 setTextDirection(direction:"ltr"|"rtl"|null,revision?:string):boolean{if(direction!==null&&direction!=="ltr"&&direction!=="rtl")throw new SharedEditorError("text_direction_input","Text direction must be \"ltr\", \"rtl\" or null");const input=JSON.stringify({direction});return this.#run("local",(raw,o)=>{if(!this.supportsTextDirection())throw new SharedEditorError("text_direction_unavailable","Use an explicitly selected native shared V6 owner");return raw.set_text_direction!(o,input);},revision);}
 setTextLanguage(language:string|null,revision?:string):boolean{const input=sharedTextLanguageInput(language);return this.#run("local",(raw,o)=>{if(!this.supportsTextLanguage())throw new SharedEditorError("text_language_unavailable","Use an explicitly selected native shared V4 owner");return raw.set_text_language!(o,input);},revision);}
 /** Replace one text range (normally the typed `@query`) by `@label` and one plain space. */
 insertMention(selection:Extract<RichSelection,{kind:"text"}>,mention:{kind:string;id:string;label:string;prefix?:string},revision?:string):boolean{const input=sharedMentionInput(selection,mention);return this.#run("local",(raw,o)=>{if(!this.supportsMentions())throw new SharedEditorError("mention_unavailable","Use an explicitly selected native shared V4 owner");return raw.insert_mention!(o,input);},revision);}
 /** Set, replace or clear one image's link (`image` is its `breditor/image-id`); a decorative image is refused. */
 setImageLink(intent:SharedImageLinkIntent,revision?:string):boolean{const input=sharedImageLinkInput(intent);return this.#run("local",(raw,o)=>{if(!this.supportsImageLinks())throw new SharedEditorError("image_link_unavailable","Use an explicitly selected native shared V4 owner");return raw.set_image_link!(o,input);},revision);}
 /** Logical before/after is not visual/bidi arrow layout; this publication never authors content. */
 navigateFlow(movement:"before"|"after",revision?:string):boolean{return this.#run("local",(raw,o)=>{if(!this.supportsFlowNavigation())throw new SharedEditorError("flow_navigation_unavailable","Use a matching native flow-navigation owner");return raw.navigate_flow!(o,movement);},revision,false);}
 /** Gap selections and the gap commands (docs/RICH_GAP_CURSOR.md). */
 supportsGapCursor():boolean{const raw=this.#live();return this.supportsFlowNavigation()&&typeof raw.gap_cursor_version==="function"&&raw.gap_cursor_version()==="1"&&typeof raw.navigate_flow_with_gaps==="function"&&typeof raw.select_gap_neighbour==="function"&&typeof raw.insert_text_at_gap==="function";}
 /** Flow movement with gap stops; selection only, allowed when read-only. */
 navigateFlowWithGaps(movement:"before"|"after",revision?:string):boolean{return this.#run("local",(raw,o)=>{if(!this.supportsGapCursor())throw new SharedEditorError("gap_cursor_unavailable","Use a matching native gap-cursor owner");return raw.navigate_flow_with_gaps!(o,movement);},revision,false);}
 /** Backspace (`before`) / Delete (`after`) at a gap: select that side's atom; nothing is deleted. */
 selectGapNeighbour(movement:"before"|"after",revision?:string):boolean{return this.#run("local",(raw,o)=>{if(!this.supportsGapCursor())throw new SharedEditorError("gap_cursor_unavailable","Use a matching native gap-cursor owner");return raw.select_gap_neighbour!(o,movement);},revision,false);}
 /** One fresh plain paragraph holding one line of `text` at the selected gap; one history group. */
 /** Typing at a gap under typing-v1 history: as `insertTextAtGap`, and later caret typing joins the same Undo step. */
 insertTypingTextAtGap(paragraph:string,text:string,clockMs:string,revision?:string):boolean{return this.#run("local",(raw,o)=>{if(!this.supportsGapCursor())throw new SharedEditorError("gap_cursor_unavailable","Use a matching native gap-cursor owner");return raw.insert_typing_text_at_gap!(o,paragraph,text,clockMs);},revision);}
 /** Plain text at a gap: one fresh paragraph per line (`paragraphs`, one ID per line), one Undo step. */
 insertLinesAtGap(paragraphs:readonly string[],text:string,revision?:string):boolean{return this.#run("local",(raw,o)=>{if(!this.supportsGapCursor())throw new SharedEditorError("gap_cursor_unavailable","Use a matching native gap-cursor owner");return raw.insert_lines_at_gap!(o,JSON.stringify(paragraphs),text);},revision);}
 insertTextAtGap(paragraph:string,text:string,revision?:string):boolean{return this.#run("local",(raw,o)=>{if(!this.supportsGapCursor())throw new SharedEditorError("gap_cursor_unavailable","Use a matching native gap-cursor owner");return raw.insert_text_at_gap!(o,paragraph,text);},revision);}
 insertParagraphAdjacent(paragraph:string,side:"before"|"after",revision?:string):boolean{return this.#run("local",(raw,o)=>{if(!this.supportsFlowNavigation())throw new SharedEditorError("flow_navigation_unavailable","Use a matching native flow-navigation owner");return raw.insert_paragraph_adjacent!(o,paragraph,side);},revision);}
 /** Double-Enter code exit: native removal of the trailing LF plus the code-exit paragraph, one history group. */
 supportsCodeExitFromBlankLine():boolean{return this.supportsCodeExit()&&typeof this.#live().exit_code_block_from_blank_line==="function";}
 exitCodeBlockFromBlankLine(paragraph:string,revision?:string):boolean{return this.#run("local",(raw,o)=>{if(!this.supportsCodeExitFromBlankLine())throw new SharedEditorError("code_exit_unavailable","Use a matching native code-exit owner");return raw.exit_code_block_from_blank_line!(o,paragraph);},revision);}
 /** Named native planning only: no fallback to a JavaScript flow transaction. */
 exitCodeBlock(paragraph:string,revision?:string):boolean{return this.#run("local",(raw,o)=>{if(!this.supportsCodeExit())throw new SharedEditorError("code_exit_unavailable","Use a matching native code-exit owner");return raw.exit_code_block!(o,paragraph);},revision);}
 /** Read the last accepted host policy without observing the native owner. */
 restrictedEditingPolicy():RichRestrictedPolicy|null{return this.#restrictedEditingPolicy;}
 /** Install, replace or clear the live native host policy. */
 setRestrictedEditing(policy:RichRestrictedPolicy|null,revision?:string):boolean {
  const editable=policy===null?null:Array.isArray(policy?.editable)?Array.from(policy.editable):undefined;
  if(editable===undefined||editable?.some(block=>typeof block!=="string"))throw new TypeError("Restricted editing requires editable block ids");
  // Rich V6 inline exceptions: `ranges` names editable spans by their range id (written only when present).
  const ranges=policy?.ranges===undefined?[]:Array.isArray(policy.ranges)?Array.from(policy.ranges):undefined;
  if(ranges===undefined||ranges.some(id=>typeof id!=="string"))throw new TypeError("Restricted editing ranges must be range ids");
  if(ranges.length&&!this.supportsEditableRanges())throw new SharedEditorError("editable_range_unavailable","Use an explicit shared rich V6 owner for editable ranges");
  const input=JSON.stringify(editable===null?null:{format:"breditor/rich-restricted-policy",formatVersion:1,editable,...(ranges.length?{ranges}:{})});
  return this.#run("local",(raw,observation)=>{
   if(raw.restricted_editing_version?.()!=="1"||typeof raw.set_restricted_editing!=="function")throw new SharedEditorError("restricted_editing_unavailable","Use a matching native owner with restricted editing");
   const changed=raw.set_restricted_editing(observation,input);
   this.#restrictedEditingPolicy=editable===null?null:Object.freeze({editable:Object.freeze(editable),...(ranges.length?{ranges:Object.freeze(ranges)}:{})});
   return changed;
  },revision,false);
 }
 supportsRestrictedRegionNavigation():boolean {
  const raw=this.#live();
  return raw.restricted_editing_version?.()==="1"&&typeof raw.navigate_restricted_region==="function";
 }
 /** Move only the local selection; return false at a boundary or while read-only. */
 navigateRestrictedRegion(forward:boolean,revision?:string):boolean {
  if(typeof forward!=="boolean")throw new TypeError("forward must be Boolean");
  return this.#run("local",(raw,observation)=>{
   if(!this.supportsRestrictedRegionNavigation())throw new SharedEditorError("restricted_navigation_unavailable","Use a matching native owner with restricted-region navigation");
   return raw.navigate_restricted_region!(observation,forward);
  },revision,false);
 }
 setReadOnly(value:boolean,revision?:string):boolean{if(typeof value!=="boolean")throw new TypeError("readOnly must be Boolean");return this.#run("local",(raw,o)=>{if(!this.supportsReadOnly())throw new SharedEditorError("read_only_unavailable","Use a matching native owner with read-only enforcement");return raw.set_read_only!(o,value);},revision,false);}
 /** Field-only intent is planned and admitted in Rust, never lowered from a mutable JS AST. */
 patchInlineFormatProperties(request:{format:FormatLiteral;properties:readonly string[];targets:readonly {block:string;offset:number;length:number}[]},revision?:string):boolean{return this.#run("local",(raw,o)=>{if(!raw.patch_inline_format_properties)throw new SharedEditorError("property_patch_unavailable","Use a matching Rust owner with inline property-patch support");return raw.patch_inline_format_properties(o,JSON.stringify({formatsJson:JSON.stringify([request.format]),properties:request.properties,targets:request.targets}));},revision);}
 caretFormats():readonly FormatLiteral[]{const raw=this.#live();if(!raw.caret_formats_json)throw new SharedEditorError("caret_formats_unavailable","Use a matching Rust owner with caret-format reads");return JSON.parse(raw.caret_formats_json(this.#observation)) as FormatLiteral[];}
 inlineFormatState(kind:string):RichInlineFormatStateRead{const raw=this.#live();if(!raw.inline_format_state_json)throw new SharedEditorError("inline_state_unavailable","Use a matching Rust owner with formatting-state support");if(typeof kind!=="string"||kind.length>128)throw new SharedEditorError("inline_state_kind","Expected a bounded declared format kind");return JSON.parse(raw.inline_format_state_json(this.#observation,kind)) as RichInlineFormatStateRead;}
 supportsTypingHistory():boolean{const raw=this.#live();return typeof raw.typing_history_version==="function"&&raw.typing_history_version()==="1"&&[raw.enable_typing_history,raw.close_typing_group,raw.insert_typing_text,raw.delete_typing_range,raw.typing_checkpoint].every(method=>typeof method==="function");}
 #typingOwner():SharedRustOwner{if(!this.supportsTypingHistory())throw new SharedEditorError("typing_history_unavailable","Use a matching native shared typing-history owner");return this.#live();}
 enableTypingHistory(revision?:string):boolean{return this.#run("local",(_raw,o)=>{if(this.#fixedHistory==="explicit")throw new SharedEditorError("history_policy","This durable session's history policy is immutable");return this.#typingOwner().enable_typing_history!(o);},revision,false);}
 /** An owning durable session seals its selected policy after native admission, not its content. */
 sealHistoryPolicy(policy:"explicit"|"typing-v1"):void{this.#nativeRecoveryAccess();this.#live();if(this.#segmented)throw new SharedEditorError("segmented_storage_required","Use generation-aware storage");if(this.#reviewEnabled)throw new SharedEditorError("review_persistence_unavailable","Review requires separately declared paired durable storage");if((policy!=="explicit"&&policy!=="typing-v1")||(this.#fixedHistory!==undefined&&this.#fixedHistory!==policy)||(this.view().historyGrouping==="typing-v1"?"typing-v1":"explicit")!==policy)throw new SharedEditorError("history_policy","History policy does not match the native owner");this.#fixedHistory=policy;}
 /** Explicit paired-record lifecycle only. The old document-only sealing path continues to refuse review. */
 sealReviewPolicies(history:"explicit"|"typing-v1",ranges:"original"|"general-v1"):void{this.#nativeRecoveryAccess();this.#requireReview();if(this.#reviewHistory!==undefined&&this.#reviewHistory!=="original")throw new SharedEditorError("review_generation_storage_required","Use explicitly independent paired storage");if(this.#segmented)throw new SharedEditorError("segmented_storage_required","Use generation-aware paired storage");if((history!=="explicit"&&history!=="typing-v1")||(this.#fixedHistory!==undefined&&this.#fixedHistory!==history)||(this.view().historyGrouping==="typing-v1"?"typing-v1":"explicit")!==history)throw new SharedEditorError("history_policy","Review history policy does not match the native owner");this.sealRangePolicy(ranges);this.#fixedHistory=history;}
 closeTypingGroup(revision?:string):boolean{return this.#run("local",(_raw,o)=>this.#typingOwner().close_typing_group!(o),revision,false);}
 /** Named user input only; programmatic type/paste/composition remain explicit. */
 typeUser(text:string,clockMs:string,revision?:string):boolean{return this.#run("local",(_raw,o)=>this.#typingOwner().insert_typing_text!(o,JSON.stringify({text,clockMs})),revision);}
 deleteUserRange(selection:Extract<RichSelection,{kind:"text"}>,direction:"backward"|"forward",clockMs:string,revision?:string):boolean{return this.#run("local",(_raw,o)=>this.#typingOwner().delete_typing_range!(o,JSON.stringify({selection,direction,clockMs})),revision);}
 checkpointJson():string{const view=this.view();if(this.#continuedHistory)return this.#live().continued_history_checkpoint!();if(this.#segmented)return this.#live().segmented_checkpoint!();if(this.#searchHistory)return this.#live().search_checkpoint!();if(view.historyPolicy==="reviewed-v1")return this.#reviewedOwner().reviewed_checkpoint!();if(this.#selectionPolicy==="document-v1")return view.historyGrouping==="typing-v1"?this.#documentOwner().document_typing_checkpoint!():this.#documentOwner().document_checkpoint!();if(view.rangeEditing==="general-v1")return view.historyGrouping==="typing-v1"?this.#generalOwner().general_typing_checkpoint!():this.#generalOwner().general_checkpoint!();return view.historyGrouping==="typing-v1"?this.#typingOwner().typing_checkpoint!():this.#live().checkpoint();}
 updateFrame():string{return this.#live().update_frame();}
 /** Separate read capability; neither method publishes, imports content or changes local UI. */
 supportsDocumentPresence():boolean{const raw=this.#live();return this.supportsDocumentSelection()&&raw.document_presence_version?.()==="1"&&typeof raw.document_presence_frame==="function"&&typeof raw.resolve_document_presence==="function";}
 supportsPresence():boolean{const raw=this.#live();return this.#selectionPolicy==="document-v1"?this.supportsDocumentPresence():typeof raw.presence_frame==="function"&&typeof raw.resolve_presence==="function";}
 presenceFrame():string{const raw=this.#live();if(!this.supportsPresence())throw new SharedEditorError("presence_unavailable","Use a Rust owner with the explicitly selected causal presence capability");return this.#selectionPolicy==="document-v1"?raw.document_presence_frame!(this.#observation):raw.presence_frame!(this.#observation);}
 resolvePresence(frame:string):SharedPresenceResolution<P>{const raw=this.#live();if(!this.supportsPresence())throw new SharedEditorError("presence_unavailable","Use a Rust owner with the explicitly selected causal presence capability");return JSON.parse(this.#selectionPolicy==="document-v1"?raw.resolve_document_presence!(frame):raw.resolve_presence!(frame)) as SharedPresenceResolution<P>;}
 #whiteboardHeld:SharedWhiteboardSelection|null=null;#whiteboardListeners=new Set<()=>void>();
 /** Additive V6 capability: the whiteboard object-selection presence sidecar beside the ordinary frame. */
 supportsWhiteboardPresence():boolean{const raw=this.#live();return raw.whiteboard_presence_version?.()==="1"&&typeof raw.whiteboard_presence_frame==="function"&&typeof raw.resolve_whiteboard_presence==="function";}
 /** The board objects this writer holds, for presence only: never a lock, never history or the checkpoint. */
 whiteboardSelection():SharedWhiteboardSelection|null{this.#live();return this.#whiteboardHeld;}
 /** Record (or clear with `null` or no objects) the objects this writer holds on one board. At most
  * {@link SHARED_WHITEBOARD_PRESENCE_OBJECTS} of the most recently selected ids are kept. Pure UI state. */
 setWhiteboardSelection(block:string|null,objects:readonly string[]=[]):boolean{
  this.#live();if(block!==null&&(typeof block!=="string"||block.length>256||!Array.isArray(objects)||objects.some(id=>typeof id!=="string"||id.length>32)))throw new SharedEditorError("whiteboard_presence","Expected a board identity and board-local object identities");
  const ids=[...new Set([...objects].reverse())].reverse().slice(-SHARED_WHITEBOARD_PRESENCE_OBJECTS);
  const next=block===null||!ids.length?null:Object.freeze({block,objects:Object.freeze(ids)});
  if(JSON.stringify(next)===JSON.stringify(this.#whiteboardHeld))return false;
  this.#whiteboardHeld=next;for(const listener of [...this.#whiteboardListeners])try{listener();}catch{/* A presence pump cannot rewind a UI selection. */}
  return true;
 }
 subscribeWhiteboardSelection(listener:()=>void):()=>void{this.#live();this.#whiteboardListeners.add(listener);return()=>this.#whiteboardListeners.delete(listener);}
 /** Sidecar for the held objects, or `null` when nothing is held, the board is gone or the owner lacks the capability. */
 whiteboardPresenceFrame():string|null{
  const raw=this.#live(),held=this.#whiteboardHeld;if(!held||!this.supportsWhiteboardPresence())return null;
  try{return raw.whiteboard_presence_frame!(this.#observation,held.block,JSON.stringify(held.objects));}catch{return null;}
 }
 /** Resolve another writer's sidecar. Unknown, deleted and out-of-bounds ids are dropped by Rust. */
 resolveWhiteboardPresence(frame:string):SharedWhiteboardPresenceResolution{
  const raw=this.#live();if(!this.supportsWhiteboardPresence())throw new SharedEditorError("presence_unavailable","Use a shared V6 owner with whiteboard presence");
  return JSON.parse(raw.resolve_whiteboard_presence!(frame)) as SharedWhiteboardPresenceResolution;
 }
 supportsWriterTransport():boolean{const raw=this.#live();return typeof raw.writer_groups==="function"&&typeof raw.writer_clock==="function";}
 /** Explicit V2 reads never fall back to packing-dependent original digests. */
 /** Read image asset IDs written in one complete local action. */
 authoredGroupAssetIds(from:string, through:string):readonly string[]{
  this.#check();
  const raw=this.#live();
  if(typeof raw.authored_group_asset_ids!=="function")throw new SharedEditorError("asset_publication_unavailable","Use matching native authored image reads");
  if(!/^(0|[1-9][0-9]{0,9})$/.test(from)||!/^[1-9][0-9]{0,9}$/.test(through))throw new SharedEditorError("writer_counter","Expected bounded decimal author counters");
  return JSON.parse(raw.authored_group_asset_ids(this.#observation,from,through)) as string[];
 }
 supportsWriterTransportV2():boolean{const raw=this.#live();return typeof raw.writer_transport_v2_version==="function"&&raw.writer_transport_v2_version()==="2"&&typeof raw.writer_groups_v2==="function"&&typeof raw.writer_clock_v2==="function";}
 writerGroupsV2(after:string,revision?:string):SharedWriterGroupsV2{this.#check(revision);const raw=this.#live();if(!this.supportsWriterTransportV2())throw new SharedEditorError("writer_transport_v2_unavailable","Use matching native packing-independent writer transport");if(typeof after!=="string"||after.length>10)throw new SharedEditorError("writer_counter","Expected a bounded decimal author counter");return JSON.parse(raw.writer_groups_v2!(this.#observation,after)) as SharedWriterGroupsV2;}
 writerClockV2(writer:string):SharedWriterClock{const raw=this.#live();if(!this.supportsWriterTransportV2())throw new SharedEditorError("writer_transport_v2_unavailable","Use matching native packing-independent writer transport");if(typeof writer!=="string"||writer.length>20)throw new SharedEditorError("writer_identity","Expected a bounded decimal writer identity");return JSON.parse(raw.writer_clock_v2!(writer)) as SharedWriterClock;}
 /** Pure prefix reads need the complete native capability, never a rewritten checkpoint or local-author group approximation. */
 supportsWriterPrefixRead():boolean{const raw=this.#live();return raw.writer_prefix_read_version?.()==="1"&&typeof raw.writer_clock_at==="function"&&typeof raw.writer_clock_at_v2==="function";}
 /** Exact applied prefix of any author, including old peer/server cuts. This changes no native state or Undo ownership and proves no server acknowledgement or semantic boundary. */
 writerClockAt(writer:string,through:string,version:1|2=1):SharedWriterClock{const raw=this.#live();if(!this.supportsWriterPrefixRead())throw new SharedEditorError("writer_prefix_unavailable","Use complete matching native arbitrary-author prefix reads");if(typeof writer!=="string"||writer.length>20)throw new SharedEditorError("writer_identity","Expected a bounded decimal writer identity");if(typeof through!=="string"||through.length>10)throw new SharedEditorError("writer_counter","Expected a bounded canonical native counter");if(version!==1&&version!==2)throw new SharedEditorError("writer_transport_invalid","Select original or atomic-v2 digests explicitly");return JSON.parse((version===1?raw.writer_clock_at!:raw.writer_clock_at_v2!).call(raw,writer,through)) as SharedWriterClock;}
 writerGroups(after:string,revision?:string):SharedWriterGroups{this.#check(revision);const raw=this.#live();if(!raw.writer_groups)throw new SharedEditorError("writer_transport_unavailable","Use a Rust owner with single-writer transport support");if(typeof after!=="string"||after.length>10)throw new SharedEditorError("writer_counter","Expected a bounded decimal author counter");return JSON.parse(raw.writer_groups(this.#observation,after)) as SharedWriterGroups;}
 writerClock(writer:string):SharedWriterClock{const raw=this.#live();if(!raw.writer_clock)throw new SharedEditorError("writer_transport_unavailable","Use a Rust owner with single-writer transport support");if(typeof writer!=="string"||writer.length>20)throw new SharedEditorError("writer_identity","Expected a bounded decimal writer identity");return JSON.parse(raw.writer_clock(writer)) as SharedWriterClock;}
 subscribe(listener:(event:SharedPublication<P>)=>void):()=>void{this.#live();this.#listeners.add(listener);return()=>this.#listeners.delete(listener);}
 /** Hold remote publication across input/composition/callback queues. Release is idempotent. */
 holdRemotes():()=>void{this.#nativeRecoveryAccess();this.#live();if(this.#retired)throw new SharedEditorError("retired","The shared writer is retired for durable closure");if(this.#holds>=128)throw new SharedEditorError("hold_limit","Too many nested remote holds");this.#holds++;let held=true;return()=>{if(!held)return;held=false;this.#holds--;this.#flush();};}
 dispatch(request:SharedDispatch,revision?:string):boolean{return this.#run("local",(raw,o)=>raw.dispatch(o,JSON.stringify(request)),revision);}
 select(selection:RichSelection|null,revision?:string):boolean{return this.#run("local",(raw,o)=>raw.set_selection(o,JSON.stringify(selection)),revision,false);}
 setPendingFormats(formats:readonly FormatLiteral[]|null,revision?:string):boolean{return this.#run("local",(raw,o)=>raw.set_pending_formats(o,JSON.stringify(formats)),revision);}
 type(text:string,revision?:string):boolean{return this.#run("local",(raw,o)=>raw.insert_plain_text(o,text),revision);}
 /** One LF in the current text selection; old ABI owners retain their identical plain-input path. */
 hardBreak(revision?:string):boolean{return this.#run("local",(raw,o)=>raw.insert_hard_break?raw.insert_hard_break(o):raw.insert_plain_text(o,"\n"),revision);}
 replace(selection:Extract<RichSelection,{kind:"text"}>,text:string,revision?:string):boolean{return this.#run("local",(raw,o)=>raw.replace_plain_text(o,JSON.stringify(selection),text),revision);}
 paste(fragment:string,target:PasteTarget,prefix:string,revision?:string):boolean{return this.#run("local",(raw,o)=>raw.paste_clipboard_namespace(o,fragment,JSON.stringify(target),prefix),revision);}
 pasteAtText(fragment:string,right:string,prefix:string,revision?:string):boolean{return this.#run("local",(raw,o)=>raw.paste_flow_at_text_namespace(o,fragment,right,prefix),revision);}
 navigate(movement:Navigation,extend=false,revision?:string):NavigationResult{return this.#run("local",(raw,o)=>JSON.parse(raw.navigate_grid(o,movement,extend)) as NavigationResult,revision,false);}
 copy():ClipboardContent|null{const raw=this.#live();return JSON.parse(raw.copy_clipboard(this.#observation)) as ClipboardContent|null;}
 /** Explicit read capability, independent of range authoring policy and read-only state. */
 supportsGeneralCopy():boolean{const raw=this.#live();return typeof raw.general_copy_version==="function"&&raw.general_copy_version()==="1"&&typeof raw.copy_general_clipboard==="function";}
 copyGeneral():ClipboardContent|null{const raw=this.#live();if(!this.supportsGeneralCopy())throw new SharedEditorError("general_copy_unavailable","Use matching native general clipboard copy");return JSON.parse(raw.copy_general_clipboard!(this.#observation)) as ClipboardContent|null;}
 supportsClipboardInterchange():boolean{const raw=this.#live();return raw.clipboard_interchange_version?.()==="1"&&typeof raw.admit_clipboard_root==="function"&&typeof raw.validate_clipboard==="function";}
 admitClipboardRoot(kind:"text"|"flow"|"grid",rootJson:string):RichClipboardTransfer{const raw=this.#live();if(!this.supportsClipboardInterchange())throw new SharedEditorError("clipboard_interchange_unavailable","Use matching native clipboard interchange");return JSON.parse(raw.admit_clipboard_root!(kind,rootJson)) as RichClipboardTransfer;}
 validateClipboard(clipboardJson:string):RichClipboardTransfer{const raw=this.#live();if(!this.supportsClipboardInterchange())throw new SharedEditorError("clipboard_interchange_unavailable","Use matching native clipboard interchange");return JSON.parse(raw.validate_clipboard!(clipboardJson)) as RichClipboardTransfer;}
 supportsClipboardTextPolicy():boolean{const raw=this.#live();return typeof raw.clipboard_text_policy_version==="function"&&raw.clipboard_text_policy_version()==="1"&&typeof raw.project_clipboard_text==="function";}
 /** Pure native policy read; callers still submit its text with the same revision guard. */
 projectClipboardText(selection:Extract<RichSelection,{kind:"text"}>,clipboardJson:string,revision?:string):RichClipboardTextProjection|null{this.#check(revision);const raw=this.#live();if(!this.supportsClipboardTextPolicy())throw new SharedEditorError("clipboard_text_policy_unavailable","Use matching native clipboard text policy");return JSON.parse(raw.project_clipboard_text!(this.#observation,JSON.stringify({selection,clipboardJson}))) as RichClipboardTextProjection|null;}
 /** Commit/join probe for host history journals (multi-root): newest own Undo/Redo group keys and depths. */
 supportsHistoryProbe():boolean{const raw=this.#live();return raw.history_probe_version?.()==="1"&&typeof raw.history_probe_json==="function";}
 historyProbe():SharedHistoryProbe{
  if(!this.supportsHistoryProbe())throw new SharedEditorError("history_probe_unavailable","Use a matching native owner with the history probe");
  const value=JSON.parse(this.#live().history_probe_json!()) as Record<string,unknown>;
  const key=(v:unknown)=>v===null||typeof v==="string"&&v.length>0&&v.length<=256?v as string|null:(()=>{throw new SharedEditorError("history_probe_invalid","Native history probe was invalid");})();
  const depth=(v:unknown)=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0?v:(()=>{throw new SharedEditorError("history_probe_invalid","Native history probe was invalid");})();
  return Object.freeze({undoTop:key(value["undoTop"]),redoTop:key(value["redoTop"]),undoDepth:depth(value["undoDepth"]),redoDepth:depth(value["redoDepth"])});
 }
 undo(revision?:string):boolean{return this.#run("local",(raw,o)=>raw.undo_observed(o),revision);}
 redo(revision?:string):boolean{return this.#run("local",(raw,o)=>raw.redo_observed(o),revision);}
 /** Resolves only after Rust admission. A hold queues bytes, not a guessed document mutation. */
 receiveFrame(frame:string,options:SharedRemoteOptions={}):Promise<boolean>{
  this.#live();if(this.#retired)return Promise.reject(new SharedEditorError("retired","The shared writer is retired before remote admission"));if(this.#nativeRecovery)return Promise.reject(nativeRecoveryFailure('native_recovery_busy'));if(typeof frame!=="string")return Promise.reject(new SharedEditorError("remote_type","A remote frame must be an exact JSON string"));const bytes=new TextEncoder().encode(frame).byteLength;
  if(options.signal?.aborted)return Promise.reject(new SharedEditorError("remote_cancelled","Queued remote publication was cancelled"));
  if(bytes>5*1024*1024||this.#queue.length>=this.#maxFrames||this.#bytes+bytes>this.#maxBytes)return Promise.reject(new SharedEditorError("remote_queue_full","Pending remote updates exceed their bounded queue"));
  return new Promise((resolve,reject)=>{
   const signal=options.signal,entry:Pending={frame,bytes,resolve,reject,cleanup:()=>signal?.removeEventListener("abort",cancel)};
   const cancel=()=>{const index=this.#queue.indexOf(entry);if(index<0)return;this.#queue.splice(index,1);this.#bytes-=bytes;entry.cleanup();reject(new SharedEditorError("remote_cancelled","Queued remote publication was cancelled"));};
   this.#queue.push(entry);this.#bytes+=bytes;signal?.addEventListener("abort",cancel,{once:true});if(signal?.aborted)cancel();this.#flush();
  });
 }
 pendingRemote():Readonly<{frames:number;bytes:number}>{this.#live();return {frames:this.#queue.length,bytes:this.#bytes};}
 #flush():void{
  if(!this.#raw||this.#retired||this.#nativeRecovery||this.#holds||this.#publishing||this.#draining)return;this.#draining=true;
   try{while(this.#raw&&!this.#retired&&!this.#holds&&this.#queue.length){const next=this.#queue.shift()!;this.#bytes-=next.bytes;next.cleanup();try{const before=this.#view;this.#run("remote",raw=>raw.receive_frame(next.frame),undefined,false);next.resolve(before!==this.#view);}catch(error){next.reject(error);this.#report(error);}}}
  finally{this.#draining=false;}
 }
 /** Permanent UI/transport retirement, not document read-only mode. Reads survive
  * until explicit disposal. Repeating retirement after disposal is a terminal no-op. */
 retire():void{
  if(!this.#raw||this.#retired)return;this.#retired=true;
  const pending=this.#queue;this.#queue=[];this.#bytes=0;
  const error=new SharedEditorError("retired","The shared writer retired before queued remote admission");
  for(const entry of pending){entry.cleanup();entry.reject(error);}
 }
 dispose():void{if(!this.#raw)return;this.#disposedRevisions=this.#retainedRevisions();const raw=this.#raw;this.#raw=undefined;this.#listeners.clear();this.#whiteboardListeners.clear();this.#whiteboardHeld=null;this.#reviewListeners.clear();for(const result of [...this.#searches])result.dispose();for(const plan of [...this.#versionPlans])plan.dispose();for(const preview of [...this.#suggestionPreviews])preview.dispose();for(const proof of [...this.#suggestionEffects])proof.dispose();const error=new SharedEditorError("disposed","The shared editor was disposed before remote admission");for(const entry of this.#queue){entry.cleanup();entry.reject(error);}this.#queue=[];this.#bytes=0;this.#observation?.free();this.#observation=undefined;raw.free();}
}

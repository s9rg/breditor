import {randomUuid} from "@breditor/experimental-rich-content/rendering";
import {sharedPasteDocumentTitle} from "./structure_v4.js";
import {inWhiteboardEditor,WhiteboardEditors,whiteboardEditorStyles,type WhiteboardUiCommand} from "@breditor/experimental-rich-content/rendering";
import {createRichStyleElement,isStructuralRichLanguage,richMentionScopedDisplayStyles,createDocumentSourceHost} from "@breditor/experimental-rich-content/rendering";
import type {RichDocumentSourceHost} from "@breditor/experimental-rich-content";
import {id,text,sourceCell,render,requireRenderOptions,paintSelection,refreshAssets,readNative,readTarget,restoreDocumentNative,nativeSelectsDocument,gapInputAttribute,leavesKeyToKeyboard,standardInlineStylesV1,structuralBlockStylesV2,richTableScrollStyles,releaseRichTableScroll,richPageBreakStyles,richTableOfContentsStyles,richHtmlCommentStyles,richGeneralHtmlStyles,richEmbedStyles,richCustomBlockStyles,contentsTarget,contentsKey,richLegalListStyles,richTablePresentationStyles,richImageLayoutStylesFor,richLayoutTableStyles,type RichModel,type RenderOptions} from "@breditor/experimental-rich-content/rendering";
import {SharedRichEditor,SharedEditorError} from "./core.js";
import {admitStandardInlineClipboard,applyStandardInlineValuePolicyToSharedDispatch,createStandardInlineValuePolicyV1,standardInlineCarriedValues,type StandardInlineValueNotice,type StandardInlineValuePolicyV1} from "@breditor/experimental-rich-content";
import {bold,boundaryDelete,caret,cellBlock,enter,paragraph,positionAfter,removeSelection,type ActionContext,type SharedToolbarControl} from "./actions.js";
import {defaultSharedToolbarFor,moveSharedToolbarFor,sharedListTab,sharedListTabApplies} from "./toolbar.js";
import type {SharedDispatch,SharedPublication,RichSelection,Navigation,SharedSelectionPolicy,SharedEditorView,SharedDocumentSelection} from "./types.js";
import {sharedPresentationModel} from "./document_presentation.js";
import {requireSharedDocumentBrowserCore} from "./document_core.js";
import {sharedDocumentSelectionStyles} from "./document_selection_styles.js";
import type {RichClipboardTextProjection} from "./types.js";
import {sharedTaskTab} from "./task_actions_v2.js";
import {flowEdgeEligible,selectedFlowAtom,hiddenOnlyDocument,isHiddenTable,mountRichTypeAround,type RichTypeAround} from "@breditor/experimental-rich-content/rendering";
import {gapAnnouncement,gapInputIntent,gapKeyPlan,isGapSelection,mountRichGapCursor,proposeGapAt,type RichGapCursorPainter,type RichGapIntent,type RichGapSelection} from "@breditor/experimental-rich-content/rendering";
import {atomArrowPlan,atomKeyCommands,atomShiftVerticalPlan,shouldApplyDeferred,atomEditEntry,atomEditExit,caretProbe,captionArrowCommands,selectedAtomAnnouncement,type AtomArrowPlan} from "@breditor/experimental-rich-content/rendering";
import {mountToolbarControl,toolbarControlStyles,isCurrentCaretTarget,mergeFieldShiftCommand,crossReferenceShiftCommand,crossReferenceStyles,crossReferenceIssues,revealCaretAfterInput,revealCaretAfterKeyboard,mountRichPick,type RichControlView} from "@breditor/experimental-rich-content/rendering";
import {planRichCoordinatorToolbar,arrangeRichToolbar,wireFlatRichToolbar,richToolbarLayoutStyles,type RichToolbarLayout,type RichCompactToolbarOptions,type RichToolbarLayoutState,type RichToolbarLayoutView} from "@breditor/experimental-rich-content/rendering";
import {resolveRichUi,type RichUiLocale,type RichUiOptions} from "@breditor/experimental-rich-content/rendering";
import {standardSelectionInlineControls,selectionFormatChanges} from "@breditor/experimental-rich-content/rendering";
import {richRubyStyles,richInlinePresentationHasRuby,richFootnoteStyles,richInlinePresentationHasFootnotes,footnoteDeletionGuard,footnoteRemovalMessage,htmlCommentRemovalMessage,noteDeletionGuard,noteUnreferencedMessage,richNoteStyles} from "@breditor/experimental-rich-content/rendering";
import {blockLayoutShortcut} from "@breditor/experimental-rich-content/rendering";
import {requireClipboardInterchange,readClipboardInput,readClipboardText,exportClipboard,writeClipboard,clipboardInterchangeReport,clipboardInterchangeStatus,clipboardProjectionText,type ClipboardInput,type RichTextPasteIntent,type RichClipboardInterchange,type RichClipboardInterchangeReport,type RichInterchangeFormatReport} from "@breditor/experimental-rich-content/rendering";
import {canInsertStarterTemplate,prepareRichStarterTemplates,type RichStarterTemplate} from "@breditor/experimental-rich-content/rendering";
import {requireMarkdownPaste,MarkdownPasteSession,type RichMarkdownPasteEvent,type RichMarkdownPasteOption} from "@breditor/experimental-rich-content/rendering";
import {RichSearchEvents,type RichSearchHostState,type RichSearchCompletion} from "@breditor/experimental-rich-content/rendering";
import type {RichSearchQuery,RichSearchReplacement} from "@breditor/experimental-rich-content";
import type {SharedSearchResults} from "./search_results.js";
import {requireInputRules,inputRuleTypography,needsInputRuleSets,isPlainInputScalar,captureMarkdownInputSource,checkMarkdownInputSource,publishMarkdownInput,type MarkdownInputSource,type RichInputRulesOption} from "@breditor/experimental-rich-content/rendering";
import type {RichInputRuleId,RichInputRuleOutcome,RichTypographyOptions} from "@breditor/experimental-rich-content";
import type {RichWritingToolsRead} from "@breditor/experimental-rich-content";
import {RichWritingEvents,RichWritingReadRegistry,type RichWritingToolsHostState} from "@breditor/experimental-rich-content/rendering";
import {prepareRichPlaceholder,RichPlaceholderPresentation,richPlaceholderStyles} from "@breditor/experimental-rich-content/rendering";
import {admitRichControlShortcuts,richCoordinatorShortcuts,type RichShortcutEntry} from "@breditor/experimental-rich-content/rendering";
import {attachRichExternalToolbar,checkRichToolbarContainer,richExternalToolbarStyles,type RichExternalToolbar} from "@breditor/experimental-rich-content/rendering";
import {richImageReferenceStyles} from "@breditor/experimental-rich-content/rendering";
import {mountSharedV4BlockFieldDom,sharedV4RenderOptions} from "./v4_block_fields_dom.js";
import {isRichMultiBlockTextDrop,mountRichTextDragPort} from "@breditor/experimental-rich-content/rendering";
import {sharedTextDrop} from "./text_drop.js";
export interface SharedDomOptions<P extends SharedSelectionPolicy="original"> extends RenderOptions {
 core:SharedRichEditor<P>;toolbar?:readonly SharedToolbarControl<P>[];label?:string;image?:{asset:string;alt:string};
 /** Opt-in rows, separators, dropdown groups and "group when full" overflow for the admitted `toolbar` (docs/TOOLBAR_LAYOUT.md). */
 toolbarLayout?:RichToolbarLayout;
 /** Compact phone toolbar, on by default: below a toolbar width (default 600 CSS px) a scrollable primary row plus
  * grouped "Show more items" menu (docs/TOOLBAR_LAYOUT.md#compact-phone-toolbar), only while the flat controls do not
  * fit on one row (`{fit:false}` compacts whenever narrower). `false` opts out. A host
  * `toolbarLayout` implicitly opts out; setting both explicitly throws `TypeError`. */
 compactToolbar?:boolean|RichCompactToolbarOptions;
 /** Opt-in chrome catalog and chrome `dir`/`lang`. Never changes the editing surface or content direction. */
 ui?:RichUiOptions;
 /** Rich V6 image layout: below this viewport width (CSS px, default 480; 0 never) wrapped and inline images show as blocks. */
 imageLayoutBreakpoint?:number;
 /** Initial native-prompt label; mode is admitted at startup, never a saved setting. */
 placeholder?:string;
 /** Immutable explicit view family; omission keeps the original contract. */
 selectionEditing?:P;
 /** Existing default transfers the owner. Borrow only when a persistent session owns its closure. */
 coreOwnership?:"transfer"|"borrow";
 /** Immutable explicit native shortcut policy (`markdown-v1`, `autolink-v1`, `typography-v1` or a configured typography entry, alone or listed); omitted preserves ordinary input. */
 inputRules?:RichInputRulesOption;
 /** Input committed but conversion refused; this is not a failed or repeatable keystroke. */
 onInputRuleRefused?:()=>void;
 onChange?:(event:SharedPublication<P>)=>void|Promise<void>;onError?:(error:unknown)=>void;
 /** Explicit caption/code text conversion, reported only after successful guarded publication. */
 onPasteLoss?:(report:RichClipboardTextProjection)=>void;
 /** Explicit parser-free port; omission preserves private/plain clipboard behavior. */
 clipboardInterchange?:RichClipboardInterchange;
 /** Host catalog of schema-matched rich flow clipboard records for the Insert template toolbar control. */
 starterTemplates?:readonly RichStarterTemplate[];
 /** Delivered only after retained Copy or accepted native Cut/Paste. */
 onInterchange?:(report:RichClipboardInterchangeReport)=>void;
 /** Immutable. `detect` converts a text/plain-only paste that `markdown-paste-detect-v1` accepts; needs `clipboardInterchange`. */
 markdownPaste?:RichMarkdownPasteOption;
 /** Show the built-in "Undo to plain text" notice after an automatic conversion. */
 markdownPasteNotice?:boolean;
 /** Delivered once per accepted automatic conversion, after `onInterchange`. */
 onMarkdownPaste?:(event:RichMarkdownPasteEvent)=>void;
 onFiles?:(files:readonly File[],position:{parent:string|null;before:string|null},revision:string)=>void|Promise<void>;
 /** One OS image file while a whole image is selected: replace that image's asset (`replaceSharedImageFile`); absent, it is inserted after it through `onFiles`. */
 onImageFile?:(file:File,block:string,revision:string)=>void|Promise<void>;
 /**
  * "Insert paragraph before/after" buttons on the selected or hovered atom, reachable by Tab while it is selected.
  * Each runs `insertParagraphAdjacent`. Off by default here; `@breditor/editor` turns it on for structural languages.
  */
 typeAround?:boolean;
 /**
  * A gap cursor beside atoms (docs/RICH_GAP_CURSOR.md): arrows on an atom stop between it and a neighbouring atom or
  * the flow's edge, a click there selects the gap, and typing or Enter there creates a paragraph. Peers see a gap as
  * its nearest atom's selection. Off by default here; `@breditor/editor` turns it on.
  */
 gapCursor?:boolean;
 /** Document-aware asset replacement retains this guard and submits one native rich paste. */
 onDocumentFiles?:(files:readonly File[],revision:string)=>void|Promise<void>;
 /**
  * Opt-in host value policy (`breditor/standard-inline-value-policy` version 1) for font families, sizes and
  * colors. It narrows `execute` literals and every paste fragment like `RichEditorOptions.valuePolicy`: adjusted
  * values are rewritten, refused `execute` literals throw `StandardInlineValueRejectedError`, refused paste formats
  * are dropped. Pass the same policy to the toolbar controls. Notices go to `onValuePolicy` after the edit.
  */
 valuePolicy?:StandardInlineValuePolicyV1;
 onValuePolicy?:(notices:readonly StandardInlineValueNotice[])=>void;
 /**
  * Opt-in decoupled layout: the standard toolbar is mounted into this host element instead of the editor root
  * (see `mountToolbar`). Validated before the root changes; docs/EDITOR_SHELL.md.
  */
 toolbarContainer?:HTMLElement;
}
export type SharedDocumentDomOptions=Omit<SharedDomOptions<"document-v1">,"selectionEditing">&{selectionEditing:"document-v1"};
interface Work<P extends SharedSelectionPolicy> {run:(context:ActionContext<P>)=>void;revision:string;focus:boolean;boundary:boolean;accepted?:((display:boolean)=>void)|undefined;completion?:RichSearchCompletion|undefined}
type Composition=({block:string;original:string;revision:string;release:()=>void;target?:Extract<RichSelection,{kind:"text"}>}|{document:true;revision:string;release:()=>void}|{atom:true;revision:string;release:()=>void}|{gap:true;revision:string;release:()=>void})&{lastComposingKeyWasEscape?:boolean};
/** The text an input event inserts. WebKit (iOS autocorrect, macOS spelling) sends insertReplacementText
 * with `data` null and the replacement in `dataTransfer`; reading `data` alone deletes the word. */
function inputText(event:InputEvent):string|null{
 if(event.data!==null||event.inputType!=="insertReplacementText")return event.data;
 return event.dataTransfer?.getData("text/plain")||null;
}
function sameSelection(a:SharedDocumentSelection|null,b:SharedDocumentSelection|null):boolean{
 if(a?.kind!==b?.kind)return false;if(!a||!b)return a===b;
 if(a.kind==="node"&&b.kind==="node")return a.block===b.block;
 if(a.kind==="document"&&b.kind==="document")return true;
 if(a.kind==="text"&&b.kind==="text")return a.anchor.block===b.anchor.block&&a.anchor.offset===b.anchor.offset&&a.anchor.affinity===b.anchor.affinity&&a.focus.block===b.focus.block&&a.focus.offset===b.focus.offset&&a.focus.affinity===b.focus.affinity;
 if(a.kind==="grid"&&b.kind==="grid")return a.anchor.table===b.anchor.table&&a.anchor.row===b.anchor.row&&a.anchor.column===b.anchor.column&&a.focus.table===b.focus.table&&a.focus.row===b.focus.row&&a.focus.column===b.focus.column;return false;
}
/** DOM coordinator only. Native Rust observations authorize every mutation and history operation. */
export class SharedDomEditor<P extends SharedSelectionPolicy="original"> {
 readonly surface:HTMLDivElement;readonly toolbar:HTMLDivElement;readonly status:HTMLParagraphElement;
 #root:HTMLElement;#options:SharedDomOptions<P>;#model:RichModel<P>;#abort=new AbortController();#unsubscribe:()=>void;
 #footnotes=false;#htmlComments=false;#notes=false;#footnoteNotice:string|undefined;#disposed=false;#busy=false;#refreshing=false;#logical=false;#vertical:{plan:AtomArrowPlan;revision:string;timer:number;release:()=>void}|undefined;#queue:Work<P>[]=[];#composition:Composition|undefined;#reportedError:{error:unknown}|undefined;#ui:RichUiLocale;
 readonly #searchEvents=new RichSearchEvents();
 readonly #writingEvents=new RichWritingEvents();readonly #writingReads=new RichWritingReadRegistry();
 /** One native read per publication, shared by every writing consumer (panels, status bars, contents). */
 #writingMemo:RichWritingToolsRead|undefined;
 readonly #placeholder:RichPlaceholderPresentation|undefined;
 readonly #whiteboards:WhiteboardEditors|undefined;
 #typeAround:RichTypeAround|undefined;
 #gap:RichGapCursorPainter|undefined;#gapAnnounced="";#gapText:((gap:RichGapSelection)=>string)|undefined;
 #layout:RichToolbarLayoutView|undefined;
 #flatToolbar:ReturnType<typeof wireFlatRichToolbar>|undefined;
 #external:RichExternalToolbar|undefined;
 #prefix=`shared:${randomUuid()}`;#counter=0n;#controls:{control:SharedToolbarControl<P>;view:RichControlView<ActionContext<P>>}[]=[];
 readonly #borrowed=new Set<{control:SharedToolbarControl<P>;view:RichControlView<ActionContext<P>>}>();
 readonly #selectionPolicy:P;readonly #document:SharedRichEditor<"document-v1">|undefined;
 readonly #interchange:RichClipboardInterchange|undefined;readonly #markdownPaste:MarkdownPasteSession;
 readonly #valuePolicy:StandardInlineValuePolicyV1|null;
 readonly #starterTemplate:{control:SharedToolbarControl<P>;input:(id:string|undefined)=>ClipboardInput|undefined}|undefined;
 readonly #inputRules:boolean;readonly #inputRuleIds:readonly RichInputRuleId[]|null;readonly #typography:RichTypographyOptions|null;
 constructor(root:HTMLElement,options:SharedDomOptions<P>&(P extends "document-v1"?SharedDocumentDomOptions:unknown)){
  const policy=options.selectionEditing??"original";
  if(policy!=="original"&&policy!=="document-v1")throw new TypeError("Expected selectionEditing original or document-v1");
  if((options.core.selectionPolicy?.()??"original")!==policy)throw Error("The original shared DOM owner does not admit document-selection facades without an explicit matching policy");
  this.#valuePolicy=options.valuePolicy===undefined?null:createStandardInlineValuePolicyV1(options.valuePolicy);
  if(options.onValuePolicy!==undefined&&typeof options.onValuePolicy!=="function")throw new TypeError("onValuePolicy must be a function");
  this.#selectionPolicy=policy as P;this.#document=policy==="document-v1"?requireSharedDocumentBrowserCore(options.core):undefined;
  this.#interchange=requireClipboardInterchange(options.clipboardInterchange,options.core);
  const markdownPaste=requireMarkdownPaste(options.markdownPaste,this.#interchange,options.markdownPasteNotice);
  this.#inputRuleIds=requireInputRules(options.inputRules,options.core);this.#typography=inputRuleTypography(options.inputRules);this.#inputRules=this.#inputRuleIds!==null;
  const placeholder=prepareRichPlaceholder(options.placeholder,options.core);
  this.#root=root;this.#options=options;this.#model=this.#read();this.#logical=this.#isLogical();
  requireRenderOptions(this.#model,options);
  if(this.#model.view.historyGrouping==="typing-v1"&&!options.core.supportsTypingHistory())throw Error("Use matching native shared typing history");
  const starter=prepareRichStarterTemplates(options.starterTemplates,options.core),toolbar=options.toolbar??[...defaultSharedToolbarFor<P>(),...moveSharedToolbarFor<P>()];
  this.#starterTemplate=starter&&{control:{...starter.control,owner:options.core,run:()=>{}},input:starter.input};
  const admitted=this.#starterTemplate?[...toolbar,this.#starterTemplate.control]:toolbar,seen=new Set<string>();
  for(const control of admitted)if(control.owner!==undefined&&control.owner!==options.core)throw Error("Toolbar control belongs to a different Rust owner");
  const ui=resolveRichUi(options.ui);ui.checkControls(admitted);this.#footnotes=options.inlinePresentation!==undefined&&richInlinePresentationHasFootnotes(options.inlinePresentation);this.#htmlComments=options.core.supportsHtmlComments();this.#notes=(options.core as {supportsNotes?():boolean}).supportsNotes?.()===true;this.#ui=ui;
  for(const control of admitted){if(seen.has(control.id))throw Error(`Duplicate shared toolbar control ${JSON.stringify(control.id)}`);seen.add(control.id);}
  admitRichControlShortcuts(admitted);
  const layout=planRichCoordinatorToolbar(options.toolbarLayout,options.compactToolbar,[...seen]);
  if(options.toolbarContainer!==undefined)checkRichToolbarContainer(options.toolbarContainer,root);
  const d=root.ownerDocument;
  this.#whiteboards=options.core.supportsWhiteboards?.()===true?
   new WhiteboardEditors(d,randomUuid().slice(0,8),()=>this.#allocate("whiteboard-object"),
    command=>this.#whiteboardCommand(command),error=>this.#report(error),
    (block,objects)=>this.#whiteboardSelection(block,objects)):undefined;
  const boardStyles=this.#whiteboards?whiteboardEditorStyles.replaceAll("[data-breditor-rich]","[data-breditor-shared]"):"";
  const style=createRichStyleElement(d,styles+standardInlineStylesV1+toolbarControlStyles+(structuralBlockStylesV2+richTableOfContentsStyles+richHtmlCommentStyles+richGeneralHtmlStyles+richNoteStyles+richEmbedStyles+richCustomBlockStyles+richPageBreakStyles+richLegalListStyles+richTablePresentationStyles+richImageLayoutStylesFor(options.imageLayoutBreakpoint)+richImageReferenceStyles+richLayoutTableStyles).replaceAll("[data-breditor-rich]","[data-breditor-shared]")+boardStyles+(options.scrollableTables?richTableScrollStyles:"")+(this.#document?sharedDocumentSelectionStyles:"")+(placeholder?richPlaceholderStyles:"")+(options.inlinePresentation&&richInlinePresentationHasRuby(options.inlinePresentation)?richRubyStyles:"")+(options.inlinePresentation&&richInlinePresentationHasFootnotes(options.inlinePresentation)?richFootnoteStyles:"")+(options.mentionPresentation?richMentionScopedDisplayStyles:"")+(options.core.supportsCrossReferences()?crossReferenceStyles:"")+(layout?richToolbarLayoutStyles:""));root.dataset["breditorShared"]="";
  this.surface=d.createElement("div");this.surface.contentEditable="true";this.surface.className="breditor-shared-surface";this.surface.setAttribute("role","textbox");this.surface.setAttribute("aria-multiline","true");this.surface.setAttribute("aria-label",options.label??ui.text("sharedEditorLabel"));
  this.toolbar=d.createElement("div");this.toolbar.className="breditor-shared-toolbar";this.toolbar.setAttribute("role","toolbar");this.toolbar.setAttribute("aria-label",ui.text("sharedToolbarLabel"));
  // A host that supplies no controls gets no toolbar: an empty labelled toolbar is announced but has nothing to reach.
  if(admitted.length===0){this.toolbar.removeAttribute("role");this.toolbar.removeAttribute("aria-label");this.toolbar.hidden=true;}ui.applyChrome(this.toolbar);
  this.status=d.createElement("p");this.status.className="breditor-shared-status";this.status.setAttribute("role","status");ui.applyChrome(this.status);
  this.#markdownPaste=new MarkdownPasteSession(markdownPaste,{ui,anchor:this.status,notice:options.markdownPasteNotice===true,onEvent:event=>this.#options.onMarkdownPaste?.(event),report:error=>this.#report(error),signal:this.#abort.signal});
  if(layout){
   const byId=new Map(admitted.map(control=>[control.id,control] as const));
   this.#layout=arrangeRichToolbar({toolbar:this.toolbar,plan:layout,ui,signal:this.#abort.signal,focusEditor:()=>this.focus(),mount:(container,id,hook)=>{const control=byId.get(id)!,view=this.#mountControl(container,control,this.#abort.signal,hook);this.#controls.push({control,view});return view;}});
   const order=[...seen];this.#controls.sort((a,b)=>order.indexOf(a.control.id)-order.indexOf(b.control.id));
  }else if(admitted.length){
   for(const control of admitted){const view=this.#mountControl(this.toolbar,control,this.#abort.signal);this.#controls.push({control,view});}
   this.#flatToolbar=wireFlatRichToolbar(this.toolbar,this.#abort.signal);
  }
  this.#placeholder=placeholder?new RichPlaceholderPresentation(this.surface,placeholder.label):undefined;
  root.replaceChildren(style,this.toolbar,this.#placeholder?.container??this.surface,this.status);
  if(options.gapCursor===true&&isStructuralRichLanguage(options.core.richLanguageVersion())&&options.core.supportsGapCursor()){
   this.#gap=mountRichGapCursor(this.surface);this.#gapText=gap=>gapAnnouncement(this.#model,gap,ui);
   // A primary click in the band between an atom and its neighbour (or the flow's edge) selects that gap.
   this.surface.addEventListener("mousedown",event=>{
    if(this.#disposed||event.button!==0||event.shiftKey||event.detail>1||this.#composition)return;
    const gap=proposeGapAt(this.surface,this.#model,event.clientX,event.clientY);if(!gap)return;
    event.preventDefault();this.surface.focus({preventScroll:true});this.#attempt(()=>this.#perform(c=>{c.core.select(gap,c.revision);}));
   },{signal:this.#abort.signal});
  }
  if(options.typeAround===true&&isStructuralRichLanguage(options.core.richLanguageVersion())&&options.core.supportsFlowNavigation())this.#typeAround=mountRichTypeAround({surface:this.surface,ui,model:()=>this.#disposed?null:this.#model,writable:()=>!this.#disposed&&!this.#busy&&!this.#composition&&this.#model.view.readOnly!==true,insert:(block,side)=>this.#insertAround(block,side)});
  this.#markdownPaste.mount();this.#render();this.#refreshControls();this.#layout?.arrange();
  if(this.#placeholder){this.#placeholder.update(placeholder!.empty&&this.#model.view.readOnly!==true);this.#writingEvents.subscribe(()=>this.#refreshPlaceholder());}
  if(this.#model.view.readOnly===true)this.status.textContent=ui.text("sharedStatusReadOnly",{revision:this.#model.view.revision});
  this.#unsubscribe=options.core.subscribe(event=>{const policy=event.view.readOnlyRevision!==this.#model.view.readOnlyRevision||event.view.readOnly!==this.#model.view.readOnly;if(policy){const composition=this.#composition;this.#composition=undefined;this.#cancelQueue(Error("Editing policy cancelled queued search work"));composition?.release();this.#refresh(false);}else if(!this.#busy&&!this.#composition)this.#refresh(false);try{void Promise.resolve(options.onChange?.(event)).catch(error=>this.#report(error));}catch(error){this.#report(error);}});
  const signal=this.#abort.signal;
  this.surface.addEventListener("beforeinput",event=>{this.#input(event as InputEvent);if(!this.#composition&&!(event as InputEvent).isComposing)revealCaretAfterInput(this.surface,this.toolbar);},{signal});
  this.surface.addEventListener("input",()=>{if(!this.#composition)this.#refresh(false,true);},{signal});
  // V6 contents block: Enter on a selected block reaches its entries; arrows, Enter and Escape work inside them.
  this.surface.addEventListener("keydown",event=>{const s=this.#model.view.selection;if(contentsKey(this.surface,event,s?.kind==="node"?s.block:undefined))event.stopImmediatePropagation();},{capture:true,signal});
  this.surface.addEventListener("keydown",event=>this.#key(event),{signal});
  if(this.#markdownPaste.enabled){this.surface.addEventListener("keyup",event=>this.#markdownPaste.keyup(event),{signal});this.surface.addEventListener("blur",()=>this.#markdownPaste.blur(),{signal});}
  mountRichPick(this.surface,event=>this.#pick(event),signal);
  revealCaretAfterKeyboard(this.surface,this.toolbar,()=>!this.#disposed&&!this.#busy&&!this.#composition,signal);
  this.surface.addEventListener("click",event=>{
   if(event.detail===0&&(event.target as Element).closest("button[data-select-cell],button[data-select-node]"))this.#pick(event);
  },{signal});
  this.surface.addEventListener("blur",()=>this.#boundary(),{capture:true,signal});
  this.toolbar.addEventListener("pointerdown",()=>this.#boundary(),{capture:true,signal});
  this.toolbar.addEventListener("focusin",()=>this.#boundary(),{capture:true,signal});
  this.surface.addEventListener("click",event=>this.#taskCheck(event),{signal});
  // V6 contents block: an entry scrolls to its heading and puts the caret there (no authoring).
  this.surface.addEventListener("click",event=>{const block=contentsTarget(this.surface,event);if(block===undefined)return;event.preventDefault();event.stopPropagation();
   this.surface.querySelector<HTMLElement>(`[data-rich-text="${CSS.escape(block)}"]`)?.scrollIntoView({block:"start"});
   if(this.#model.nodes.has(block))this.#attempt(()=>this.#perform(c=>{c.core.select({kind:"text",anchor:{block,offset:"0",affinity:"after"},focus:{block,offset:"0",affinity:"after"}},c.revision);},true));},{capture:true,signal});
  mountSharedV4BlockFieldDom(this.surface,options.core,()=>this.#model,signal);
  this.surface.addEventListener("copy",event=>this.#copy(event,false),{signal});this.surface.addEventListener("cut",event=>this.#copy(event,true),{signal});this.surface.addEventListener("paste",event=>this.#paste(event),{signal});
  // Native inline drag-and-drop; file drops keep the file path, foreign drops use the paste path.
  mountRichTextDragPort({surface:this.surface,anchor:this.status,signal,
   model:()=>this.#model,state:()=>({busy:this.#busy,composing:!!this.#composition}),
   copy:data=>{this.#sync();return this.#transfer(data)!==null;},
   closeTypingGroup:()=>this.#boundary(),
   crossContainerMoves:()=>this.#options.core.supportsCrossContainerTextMove?.()===true,
   drop:(drop,revision)=>this.#attempt(()=>{
    if(isRichMultiBlockTextDrop(drop)){const prefix=this.#allocate("drag"),right=this.#allocate("p");this.#perform(c=>{c.core.dropGeneralText(drop.source,drop.target,drop.effect,prefix,right,c.revision);},true,revision);return;}
    const dispatch=sharedTextDrop(this.#model,drop);this.#perform(c=>{c.core.dispatch(dispatch,c.revision);},true,revision);}),
   paste:(data,target)=>{this.#boundary();let changed=false;this.#attempt(()=>{this.#perform(c=>{c.core.select("kind" in target?target:{kind:"text",anchor:target,focus:target},c.revision);},true);const before=this.#options.core.view().documentJson;this.#pasteTransfer(data);changed=this.#options.core.view().documentJson!==before;});return changed;},
   removeDragSource:(source,documentJson)=>{let removed=false;this.#boundary();this.#attempt(()=>{
    // Another editor on the page accepted this drag as a move. Remove exactly the dragged range, and only when
    // nothing has changed this replica's document since the drag began (otherwise the drop stays a copy).
    if(this.#options.core.view().documentJson!==documentJson||this.#model.view.readOnly===true)return;
    this.#perform(c=>{c.core.select(source,c.revision);},false);
    this.#perform(c=>{const selection=c.model.view.selection;if(selection?.kind!=="text")return;
     if(c.model.view.rangeEditing==="general-v1")c.core.replaceGeneralRangePlainText(selection,"",c.allocate("range"),c.revision);else removeSelection(c);},false);
    removed=this.#options.core.view().documentJson!==documentJson;});return removed;},
   gapAt:(x,y)=>this.#gap?proposeGapAt(this.surface,this.#model,x,y):null,
   showGap:gap=>this.#gap?.preview(this.#model,gap),
   dropAtGap:(source,gap,effect,revision)=>{const prefix=this.#allocate("drag");this.#perform(c=>{c.core.dropTextAtGap(source,gap,effect,prefix,c.revision);},true,revision);},
   files:(files,gap)=>{if(gap)this.#attempt(()=>this.#perform(c=>{c.core.select(gap,c.revision);}));this.#files(files);}});
  this.surface.addEventListener("compositionstart",()=>this.#startComposition(),{signal});this.surface.addEventListener("compositionend",event=>this.#endComposition(event.data),{signal});
  d.addEventListener("selectionchange",()=>{if(!this.#busy&&!this.#composition)this.#attempt(()=>this.#sync());},{signal});
  this.#placeholder?.activate();
  if(options.toolbarContainer!==undefined)this.mountToolbar(options.toolbarContainer);
 }
 /**
  * Decoupled layout: move this editor's standard toolbar (the same admitted widgets) into a host container outside
  * the editor root. Alt+F10 in the editor focuses it and Escape returns to the text. One external mount at a time;
  * its `dispose()` (or editor disposal) puts the toolbar back. See docs/EDITOR_SHELL.md.
  */
 mountToolbar(container:HTMLElement):RichExternalToolbar{
  this.#live();if(this.#external)throw Error("This editor's toolbar is already mounted in an external container");
  const mounted:RichExternalToolbar=attachRichExternalToolbar({root:this.#root,surface:this.surface,toolbar:this.toolbar,attribute:"breditorShared",ui:this.#ui,editor:this.#abort.signal,container,anchor:()=>this.#placeholder?.container??this.surface,focusEditor:()=>{if(!this.#disposed)this.focus();},onDispose:()=>{if(this.#external===mounted)this.#external=undefined;this.#layout?.arrange();},layoutStop:()=>this.#layout?.stop()??this.#flatToolbar?.stop()});
  const style=this.#root.querySelector<HTMLStyleElement>(":scope>style");if(style&&!style.textContent?.includes(richExternalToolbarStyles))style.textContent+=richExternalToolbarStyles;
  // A new container has a new width: re-split the overflow now rather than waiting for a ResizeObserver frame.
  this.#external=mounted;this.#layout?.arrange();return mounted;
 }
 /** The current external toolbar mount (including one made by the `toolbarContainer` option), or null. */
 externalToolbar():RichExternalToolbar|null{return this.#external??null;}
 #read():RichModel<P>{return sharedPresentationModel<P>(this.#options.core.view(),this.#selectionPolicy);}
 #isLogical():boolean{return ["grid","node","document"].includes(this.#model.view.selection?.kind??"");}
 #live():void{if(this.#disposed)throw new SharedEditorError("disposed","The shared DOM editor is disposed");}
 #allocate=(kind:string):string=>`${this.#prefix}:${kind}:${this.#counter++}`;
 #context():ActionContext<P>{const value:ActionContext<P>={core:this.#options.core,model:this.#model,revision:this.#model.view.revision,allocate:this.#allocate};if(this.#options.image)value.image=this.#options.image;return value;}
 #report(error:unknown):void{if(this.#disposed)return;this.#reportedError={error};this.status.textContent=this.#ui.describe(error,String(error));try{this.#options.onError?.(error);}catch{/* A callback cannot rewind committed state. */}}
 #alreadyReported(error:unknown):boolean{return this.#reportedError!==undefined&&this.#reportedError.error===error;}
 #attempt(run:()=>void):void{this.#reportedError=undefined;try{run();}catch(error){if(!this.#alreadyReported(error)){this.#refresh(false);this.#report(error);}}}
 #mountControl(container:HTMLElement,control:SharedToolbarControl<P>,signal:AbortSignal,layout?:{reveal():void}):RichControlView<ActionContext<P>>{
  return mountToolbarControl(container,control,{prefix:"shared",...(layout?{layout}:{}),ui:this.#ui,surface:this.surface,signal,sync:()=>this.#sync(),stamp:()=>JSON.stringify(this.#options.core.view()),attempt:work=>this.#attempt(work),focus:()=>this.focus(),run:(value,fields)=>{
   const starter=this.#starterTemplate;
   if(starter&&control===starter.control){const input=starter.input(fields?.["template"]);if(input)this.#pasteInput(()=>input,true);return;}
   this.#perform(c=>control.run(c,value,fields));
  }});
 }
 /** Context UI port (see RichContextUiHost): the same admitted control, widget, gating and command path in another presentation. */
 contextUiState():{readonly revision:string;readonly closed:boolean;readonly busy:boolean;readonly composing:boolean;readonly readOnly:boolean;readonly selection:"none"|"caret"|"text"|"node"|"grid"|"document";readonly emptyParagraph:boolean}{
  const view=this.#model.view,s=view.selection,selection=!s?"none" as const:s.kind==="text"?(s.anchor.block===s.focus.block&&s.anchor.offset===s.focus.offset?"caret" as const:"text" as const):s.kind==="gap"?"none" as const:s.kind;
  const node=selection==="caret"&&s?.kind==="text"?this.#model.nodes.get(s.focus.block):undefined,emptyParagraph=node?.type==="breditor/paragraph"&&node.children.every(child=>child.kind==="text"&&!child.text);
  return Object.freeze({revision:view.revision,closed:this.#disposed,busy:this.#busy,composing:!!this.#composition,readOnly:view.readOnly===true,selection,emptyParagraph});
 }
 /** Editor shell port: the chords this coordinator's keydown routing owns, from the same controls and capabilities. */
 contextShortcuts():readonly RichShortcutEntry[]{
  const core=this.#options.core,structural=isStructuralRichLanguage(core.richLanguageVersion());
  return richCoordinatorShortcuts({ui:this.#ui,controls:this.#controls.map(entry=>entry.control),structural,selectionFormatting:core.supportsSelectionFormatting()&&!!this.#options.inlinePresentation,flowNavigation:core.supportsFlowNavigation(),blockLayout:core.supportsBlockLayout(),pastePlain:this.#markdownPaste.enabled});
 }
 subscribeContextUi(listener:()=>void):()=>void{this.#live();return this.#writingEvents.subscribe(listener);}
 /** The validated chrome catalog; opt-in tools read their strings and chrome direction from it. */
 uiLocale():RichUiLocale{return this.#ui;}
 contextControlIds():readonly string[]{return Object.freeze(this.#controls.map(entry=>entry.control.id));}
 mountContextControl(container:HTMLElement,id:string,signal:AbortSignal):{readonly id:string;readonly element:HTMLElement;readonly button:HTMLButtonElement;activate():void}{
  this.#live();const found=this.#controls.find(item=>item.control.id===id);if(!found)throw Error(`Toolbar control ${id} is not admitted by this editor`);
  if(signal.aborted||this.#abort.signal.aborted)throw Error("Context control lease is already closed");
  if(container.ownerDocument!==this.surface.ownerDocument||container===this.surface||this.surface.contains(container)||container.contains(this.surface))throw Error("Context controls need a host outside editable content in the editor document");
  const abort=new AbortController(),stop=()=>abort.abort();this.#abort.signal.addEventListener("abort",stop,{signal:abort.signal});signal.addEventListener("abort",stop,{signal:abort.signal});
  const view=this.#mountControl(container,found.control,abort.signal),element=view.button.parentElement as HTMLElement,entry={control:found.control,view},boundary=()=>this.#boundary();
  element.addEventListener("pointerdown",boundary,{capture:true,signal:abort.signal});element.addEventListener("focusin",boundary,{capture:true,signal:abort.signal});
  this.#borrowed.add(entry);abort.signal.addEventListener("abort",()=>{this.#borrowed.delete(entry);element.remove();},{once:true});this.#refreshControls(entry);
  return Object.freeze({id,element,button:view.button,activate:()=>{if(!abort.signal.aborted)view.activate();}});
 }
 #refreshControls(only?:{control:SharedToolbarControl<P>;view:RichControlView<ActionContext<P>>}):void{
  const context=this.#context();
  // Undo the presentation-only format change for comparison with the live shared view on submit.
  const stamp=JSON.stringify({...context.model.view,format:this.#document?"breditor/shared-document-view":"breditor/shared-rich-view"});
  for(const {control,view}of only?[only]:[...this.#controls,...this.#borrowed])view.refresh(context,control.enabled(context)&&(this.#model.view.readOnly!==true&&this.#model.view.restricted?.selectionEditable!==false||control.readOnlySafe===true),stamp);
  this.#layout?.update();this.#flatToolbar?.update();this.#typeAround?.refresh();
  if(this.#gap){
   this.#gap.paint(this.#model);const s=this.#model.view.selection,key=isGapSelection(s)?JSON.stringify(s):"";
   if(key&&key!==this.#gapAnnounced&&isGapSelection(s)&&this.#gapText)this.status.textContent=this.#gapText(s);
   this.#gapAnnounced=key;
  }
 }
 /** Run a gap intent (gap_routing.ts) through the shared core. */
 #runGap(c:ActionContext<P>,intent:RichGapIntent):void{
  if(intent.kind==="navigate")c.core.navigateFlowWithGaps(intent.movement,c.revision);
  else if(intent.kind==="select")c.core.selectGapNeighbour(intent.movement,c.revision);
  // Typing-v1: the paragraph and the typed run are one Undo step with the typing that follows (as ordinary typing).
  else if(intent.text&&c.model.view.historyGrouping==="typing-v1")c.core.insertTypingTextAtGap(c.allocate("p"),intent.text,this.#clock(),c.revision);
  else c.core.insertTextAtGap(c.allocate("p"),intent.text,c.revision);
 }
 /** A type-around button: select its atom if needed, then insert the paragraph beside it with the caret in it. */
 #insertAround(block:string,side:"before"|"after"):void{
  this.#attempt(()=>{
   this.#sync();const s=this.#model.view.selection;
   if(s?.kind!=="node"||s.block!==block)this.select({kind:"node",block},true);
   if(selectedFlowAtom(this.#model))this.#perform(c=>{c.core.insertParagraphAdjacent(c.allocate("p"),side,c.revision);});
  });
 }
 /** Toolbar layout presentation state (open popup, overflowed items, aggregated group state, compact); null when the toolbar is flat (`compactToolbar: false` without `toolbarLayout`, or no controls). */
 toolbarLayoutState():RichToolbarLayoutState|null{return this.#layout?.state()??null;}
 /** Publish held board objects as presence. The latest board with a selection wins; clearing another board does not
  * erase it. Presence never locks: commands from every writer stay admitted. */
 #whiteboardSelection(block:string,objects:readonly string[]):void{
  const core=this.#options.core as {whiteboardSelection?():{block:string}|null;setWhiteboardSelection?(block:string|null,objects?:readonly string[]):boolean};
  if(typeof core.setWhiteboardSelection!=="function")return;
  try{if(objects.length)core.setWhiteboardSelection(block,objects);else if(core.whiteboardSelection?.()?.block===block)core.setWhiteboardSelection(null);}
  catch(error){this.#report(error);}
 }
 #whiteboardCommand(command:WhiteboardUiCommand):void{
  this.#perform(c=>{
   switch(command.kind){
    case "undo":c.core.undo(c.revision);break;
    case "redo":c.core.redo(c.revision);break;
    case "addWhiteboardObjects":c.core.dispatch({commands:[{kind:"add_whiteboard_objects",data:command.data}]},c.revision);break;
    case "updateWhiteboardObjects":c.core.dispatch({commands:[{kind:"update_whiteboard_objects",data:command.data}]},c.revision);break;
    case "deleteWhiteboardObjects":c.core.dispatch({commands:[{kind:"delete_whiteboard_objects",data:command.data}]},c.revision);break;
    case "setWhiteboardObjectText":c.core.dispatch({commands:[{kind:"set_whiteboard_object_text",data:command.data}]},c.revision);break;
   }
  },false);
 }
 #render():void{
  const options=sharedV4RenderOptions(this.#options.core,this.#options),crossReferences=this.#options.core.supportsCrossReferences();
  if(this.#whiteboards&&this.#model.view.readOnly!==true){
   this.#whiteboards.render(board=>render(this.surface,this.#model,options,board,crossReferences));
  }else{
   this.#whiteboards?.clear();
   render(this.surface,this.#model,options,undefined,crossReferences);
  }
 }
 #refresh(focus:boolean,force=false):void{
  if(this.#disposed||this.#composition)return;this.#refreshing=true;try{const previous=this.#model.view.documentJson,policy=this.#model.view.readOnlyRevision,active=this.surface.ownerDocument.activeElement,ownedFocus=active===this.surface||!!active&&this.surface.contains(active)&&!inWhiteboardEditor(active);
  this.#model=this.#read();this.#logical=this.#isLogical();this.#markdownPaste.sync(this.#model.view.revision);
  if(force||previous!==this.#model.view.documentJson||policy!==this.#model.view.readOnlyRevision)this.#render();else paintSelection(this.surface,this.#model);
  if(focus||ownedFocus){this.surface.focus({preventScroll:true});restoreDocumentNative(this.surface,this.#model.view.selection,this.#model);}this.#refreshControls();
  this.status.textContent=this.#ui.text(this.#model.view.readOnly===true?"sharedStatusReadOnlyLive":"sharedStatus",{revision:this.#model.view.revision,undo:this.#model.view.undoDepth,pending:this.#options.core.pendingRemote().frames});
  }finally{this.#refreshing=false;this.#notifySearch();}
 }
 #sync():void{if(this.#busy||this.#composition||this.#logical||this.#vertical)return;const active=this.surface.ownerDocument.activeElement;if(inWhiteboardEditor(active)||active!==this.surface&&(!active||!this.surface.contains(active)))return;if(this.#document&&nativeSelectsDocument(this.surface)){this.#perform(c=>{this.#document!.selectDocument(c.revision);},false);return;}const selection=readNative(this.surface,this.#model);if(selection&&!sameSelection(selection,this.#model.view.selection))this.#perform(c=>{c.core.select(selection,c.revision);},false);}
 #captureMarkdownInput(event:InputEvent):MarkdownInputSource|null {
  if(!this.#inputRules||event.inputType!=="insertText"||!isPlainInputScalar(event.data??"")||this.#logical)return null;
  const ranges=event.getTargetRanges?.()??[];if(ranges.length>1)return null;
  const target=ranges[0]?readTarget(this.surface,ranges[0]):null;if(ranges.length&&!target)return null;
  const active=this.surface.ownerDocument.activeElement,owned=active===this.surface||!!active&&this.surface.contains(active);
  if(this.#document&&owned&&nativeSelectsDocument(this.surface))return null;
  const native=readNative(this.surface,this.#model),selection=native??this.#model.view.selection;
  if(selection?.kind!=="text"||target&&!isCurrentCaretTarget(selection,target))return null;
  const willSync=!this.#busy&&owned&&native!==null&&!sameSelection(native,this.#model.view.selection);
  return captureMarkdownInputSource(this.#model.view.revision,selection,willSync);
 }
 #typeMarkdown(source:MarkdownInputSource,text:string):void {
  const view=this.#options.core.view();checkMarkdownInputSource(view,source);
  const inputRule=Object.freeze({text,namespace:this.#allocate("rule"),...(view.historyGrouping==="typing-v1"?{clockMs:this.#clock()}:{} ),...(needsInputRuleSets(this.#inputRuleIds)?{rules:this.#inputRuleIds!,...(this.#typography?{typography:this.#typography}:{})}:{})});
  let outcome:RichInputRuleOutcome|undefined;
  this.#perform(c=>{outcome=publishMarkdownInput(c.core,inputRule,c.revision);},true,source.revision,false,()=>{if(outcome==="refused")this.#inputRuleRefused();});
 }
 /** `markdown-v1` code Enter: only a collapsed code caret takes the exclusive call; Rust decides the exit. */
 #codeEnter(c:ActionContext<P>):boolean{const s=c.model.view.selection;return !!this.#inputRuleIds?.includes("markdown-v1")&&!this.#logical&&s?.kind==="text"&&s.anchor.block===s.focus.block&&s.anchor.offset===s.focus.offset&&c.model.nodes.get(s.focus.block)?.type==="breditor/code-block";}
 #inputRuleRefused():void{if(this.#disposed)return;this.status.textContent=this.#ui.text("inputRuleRefused");try{this.#options.onInputRuleRefused?.();}catch(error){this.#report(error);}}
 #perform(run:(context:ActionContext<P>)=>void,focus=true,revision=this.#model.view.revision,boundary=false,accepted?:((display:boolean)=>void),completion?:RichSearchCompletion):void{
  this.#live();if((this.#searchEvents.notifying||this.#writingEvents.notifying))throw Error("Read notifications cannot publish reentrantly");if(this.#queue.length>=128)throw Error("Shared editor command queue is full");this.#queue.push({run,focus,revision,boundary,accepted,completion});if(this.#busy||this.#composition)return;
  const release=this.#options.core.holdRemotes();this.#busy=true;let error:unknown,drained=0;
  try{while(!this.#disposed&&this.#queue.length){if(++drained>128){const failure=Error("Shared editor callback command loop exceeded its bound");this.#cancelQueue(failure);throw failure;}const next=this.#queue.shift()!;
   let published=false,display=true;
   try{if(next.revision!==this.#options.core.view().revision)throw new SharedEditorError("stale_observation","Queued work was prepared from an older publication");const before=this.#model.root;next.run(this.#context());published=true;if(next.boundary){this.#model=this.#read();this.#refreshControls();}else this.#refresh(next.focus);
    // Opt-in footnotes: a local publication (remotes are held here) that removed references says so; remote edits never do.
    if(this.#footnotes){const message=footnoteRemovalMessage(before,this.#model.root,this.#ui);this.#footnoteNotice=message;if(message)this.status.textContent=message;}
    if(this.#htmlComments){const message=htmlCommentRemovalMessage(before,this.#model.root,this.#ui);if(message)this.status.textContent=this.#footnoteNotice&&this.#footnotes?`${this.#footnoteNotice} ${message}`:message;}
    // Rich V6 notes: a local publication that left a note unreferenced says so (the note is kept).
    if(this.#notes){const message=noteUnreferencedMessage(before,this.#model.root,this.#ui);if(message)this.status.textContent=message;}}catch(e){display=false;if(!published)next.completion?.reject(e);error??=e;this.#refresh(false);this.#report(e);}
   finally{if(published){next.completion?.resolve();next.accepted?.(display);}}
  }}finally{this.#busy=false;release();this.#notifySearch();}if(error!==undefined)throw error;
 }
 #notifySearch():void{this.#writingMemo=undefined;this.#searchEvents.emit(error=>this.#report(error));this.#writingEvents.emit(error=>this.#report(error));}
 #refreshPlaceholder():void{if(!this.#placeholder)return;this.#placeholder.update(false);if(this.#disposed||this.#busy||this.#composition||this.#model.view.readOnly===true)return;try{this.#placeholder.update(this.#options.core.placeholderEmpty(this.#model.view.revision));}catch(error){this.#report(error);}}
 /** Pure presentation change, including readonly/composition; never a writer command. */
 setPlaceholderLabel(label:string|null):void{this.#live();if(!this.#placeholder)throw Error("Admit a native placeholder at startup before changing its label");this.#placeholder.setLabel(label);}
 /** Whether the shared owner uses the opt-in V6 cross-reference profile. */
 supportsCrossReferences():boolean{this.#live();return this.#options.core.supportsCrossReferences();}
 /** The `targets-v1` grammar: bookmark, note and caption targets and page and relative displays. */
 supportsCrossReferenceTargets():boolean{this.#live();return this.#options.core.crossReferenceVersion()===2;}
 /** Stale or missing cross-reference fields of the current published document. */
 crossReferenceIssues():readonly import("@breditor/experimental-rich-content").RichCrossReferenceIssue[]{this.#live();return this.supportsCrossReferences()?crossReferenceIssues(this.#model):[];}
 supportsRetainedAssetReferences():boolean{this.#live();return this.#options.core.supportsRetainedAssetReferences();}
 retainedAssetReferences(revision=this.#model.view.revision):import("@breditor/experimental-rich-content").RichRetainedAssetReferencesRead{this.#live();if(this.#busy||this.#composition)throw Error("Asset reference reads wait for the current operation or composition");return this.#options.core.retainedAssetReferences(revision);}
 checkRetainedAssetReferences(read:import("@breditor/experimental-rich-content").RichRetainedAssetReferencesRead,revision=this.#model.view.revision):void{this.#live();if(this.#busy||this.#composition)throw Error("Asset reference checks wait for the current operation or composition");this.#options.core.checkRetainedAssetReferences(read,revision);}
 writingState():RichWritingToolsHostState{const view=this.#model.view,closed=this.#disposed,core=this.#options.core;return Object.freeze({revision:view.revision,closed,busy:this.#busy,composing:!!this.#composition,available:!closed&&core.supportsWritingTools()&&typeof core.writingTools==="function",readOnly:view.readOnly===true});}
 subscribeWriting(listener:()=>void):()=>void{this.#live();return this.#writingEvents.subscribe(listener);}
 get fullscreenRoot():HTMLElement{return this.#root;}
 fullscreenState():import("@breditor/experimental-rich-content/rendering").RichFullscreenHostState{return Object.freeze({revision:this.#model.view.revision,closed:this.#disposed,busy:this.#busy,composing:!!this.#composition});}
 subscribeFullscreen(listener:()=>void):()=>void{this.#live();return this.#writingEvents.subscribe(listener);}
 focusFullscreen(revision:string):void{this.#live();const state=this.fullscreenState();if(state.busy||state.composing||state.revision!==revision||this.#searchEvents.notifying||this.#writingEvents.notifying)throw Error("Fullscreen focus requires the exact idle publication outside composition or notifications");this.surface.focus({preventScroll:true});restoreDocumentNative(this.surface,this.#model.view.selection,this.#model);}
 readWritingTools(revision=this.#model.view.revision):RichWritingToolsRead{this.#live();const state=this.writingState();if(state.busy||state.composing)throw Error("Writing reads wait for the current operation or composition");if(!state.available)throw Error("Use complete matching native writing reads");const memo=this.#writingMemo;if(memo&&memo.revision===revision&&revision===this.#model.view.revision)return memo;const read=this.#writingReads.retain(this.#options.core.writingTools(revision),revision);if(revision===this.#model.view.revision)this.#writingMemo=read;return read;}
 selectWritingHeading(read:RichWritingToolsRead,index:number,revision=read.revision):Promise<void>{return new Promise((resolve,reject)=>{try{this.#live();const state=this.writingState();if(state.busy||state.composing||this.#searchEvents.notifying||this.#writingEvents.notifying)throw Error("Writing navigation waits for the current operation, composition or read notification");const entry=this.#writingReads.heading(read,index,revision),point={block:entry.block,offset:"0",affinity:"after" as const};this.#perform(c=>{c.core.select({kind:"text",anchor:point,focus:point},c.revision);},true,revision,false,undefined,{resolve,reject});}catch(error){reject(error);}});}
 #cancelQueue(error:unknown):void{const pending=this.#queue;this.#queue=[];for(const work of pending)work.completion?.reject(error);}
 #searchAction(run:(context:ActionContext<P>)=>void,revision:string):Promise<void>{return new Promise((resolve,reject)=>{try{this.#perform(run,false,revision,false,undefined,{resolve,reject});}catch(error){reject(error);}});}
 searchState():RichSearchHostState{const view=this.#model.view,closed=this.#disposed,available=!closed&&this.#options.core.supportsSearch();return Object.freeze({revision:view.revision,closed,busy:this.#busy,composing:!!this.#composition,available,readOnly:view.readOnly===true,canReplace:available&&view.readOnly!==true&&this.#options.core.searchHistoryPolicy()==="search-v1"});}
 subscribeSearch(listener:()=>void):()=>void{this.#live();return this.#searchEvents.subscribe(listener);}
 findText(query:RichSearchQuery,revision=this.#model.view.revision):SharedSearchResults{this.#live();return this.#options.core.findText(query,revision);}
 checkSearchResults(results:SharedSearchResults,revision=this.#model.view.revision):void{this.#live();this.#options.core.checkSearchResults(results,revision);}
 selectSearchMatch(results:SharedSearchResults,index:string,revision=this.#model.view.revision):Promise<void>{return this.#searchAction(c=>{c.core.selectSearchMatch(results,index,c.revision);},revision);}
 replaceSearchOne(results:SharedSearchResults,index:string,replacement:RichSearchReplacement,revision=this.#model.view.revision):Promise<void>{const frozen=JSON.parse(JSON.stringify(replacement)) as RichSearchReplacement;return this.#searchAction(c=>{c.core.replaceSearchOne(results,index,frozen,c.revision);},revision);}
 replaceSearchAll(results:SharedSearchResults,replacement:RichSearchReplacement,revision=this.#model.view.revision):Promise<void>{const frozen=JSON.parse(JSON.stringify(replacement)) as RichSearchReplacement;return this.#searchAction(c=>{c.core.replaceSearchAll(results,frozen,c.revision);},revision);}
 execute(request:SharedDispatch,focus=true,revision=this.#model.view.revision):void{
  let frozen=JSON.parse(JSON.stringify(request)) as SharedDispatch,notices:readonly StandardInlineValueNotice[]=[];
  // Admission runs on the decoded request; existing values are read only if a literal needs them.
  if(this.#valuePolicy){const core=this.#options.core,guarded=applyStandardInlineValuePolicyToSharedDispatch(this.#valuePolicy,frozen,standardInlineCarriedValues(this.#model,()=>core.caretFormats()));frozen=guarded.dispatch;notices=guarded.notices;}
  this.#perform(c=>{c.core.dispatch(frozen,c.revision);},focus,revision,false,notices.length?()=>this.#valuePolicyNotices(notices):undefined);
 }
 #valuePolicyNotices(notices:readonly StandardInlineValueNotice[]):void{if(!notices.length||this.#disposed)return;try{this.#options.onValuePolicy?.(notices);}catch(error){this.#report(error);}}
 /**
  * One guarded native plain-text replacement of an explicit text range (the AI/language tools' Accept path): native
  * `replace_plain_text` (logical-start style, one explicit history group, never joined with typing) or, for a
  * general-v1 owner, native general range plain input. Remote frames are held while it runs.
  */
 replacePlainTextRange(selection:Extract<RichSelection,{kind:"text"}>,text:string,focus=true,revision=this.#model.view.revision):void{
  if(selection?.kind!=="text"||typeof text!=="string")throw new TypeError("Expected a text range and plain text");
  const frozen=structuredClone(selection);this.#perform(c=>{if(c.model.view.rangeEditing==="general-v1")c.core.replaceGeneralRangePlainText(frozen,text,c.allocate("range"),c.revision);else c.core.replace(frozen,text,c.revision);},focus,revision);
 }
 /** Asynchronous hosts can retain the publication that supplied their selection intent. */
 select(selection:RichSelection|null,focus=true,revision=this.#model.view.revision):void{const frozen=structuredClone(selection);this.#perform(c=>{c.core.select(frozen,c.revision);},focus,revision);}
 #documentOwner():SharedRichEditor<"document-v1">{this.#live();if(!this.#document)throw new SharedEditorError("selection_policy","Use an explicitly selected shared document DOM owner");return this.#document;}
 selectDocument(this:SharedDomEditor<"document-v1">,revision=this.#options.core.view().revision):void{const core=this.#documentOwner();this.#perform(c=>{core.selectDocument(c.revision);},true,revision);}
 collapseDocumentSelection(this:SharedDomEditor<"document-v1">,side:"before"|"after",revision=this.#options.core.view().revision):void{const core=this.#documentOwner();this.#perform(c=>{core.collapseDocumentSelection(side,c.revision);},true,revision);}
 replaceDocumentPlainText(this:SharedDomEditor<"document-v1">,text:string,revision=this.#options.core.view().revision):void{const core=this.#documentOwner(),paragraph=this.#allocate("p");this.#perform(c=>{core.replaceDocumentPlainText(paragraph,text,c.revision);},true,revision);}
 /** Apply host-supplied text with a literal default, through the native paste transaction. */
 pasteText(source:string,intent:RichTextPasteIntent="literal"):void {
  this.#live();if(this.#model.view.readOnly===true||this.#composition||this.#busy)return;
  this.#boundary();this.#attempt(()=>this.#pasteInput(grid=>readClipboardText(source,this.#interchange,grid,intent)));
 }
 /**
  * Opt-in HTML source view host (docs/HTML_SOURCE_VIEW.md): the same export, bounded import preview and guarded
  * apply as local editors. Apply is one native whole-document paste (document-selection editors) or replacement
  * (ordinary editors), one writer-local Undo step that peers receive as ordinary writer groups. Needs
  * `clipboardInterchange`; a read-only view refuses preview and apply.
  */
 documentSource():RichDocumentSourceHost{
  this.#live();const base={surface:this.surface,interchange:this.#interchange,state:()=>this.contextUiState(),subscribe:(listener:()=>void)=>this.subscribeContextUi(listener)};
  if(this.#document){
   const core=this.#document,editor=this as unknown as SharedDomEditor<"document-v1">;
   return createDocumentSourceHost({...base,
    core:{view:()=>core.view(),copyDocument:()=>{const content=core.copyDocument();return content?{structuredJson:content.richJson}:null;}},
    selectDocument:revision=>{editor.selectDocument(revision);return "selection";},
    paste:(clipboardJson,revision)=>{const before=core.view().revision;editor.pasteDocumentClipboard(clipboardJson,revision);return core.view().revision===before?"unchanged":"content";}});
  }
  // Original selection family: export without touching the selection; apply as one native whole-document
  // replacement (one writer-local Undo step restoring the previous selection), never a document selection.
  const core=this.#options.core;
  if(!core.supportsDocumentReplace())throw new SharedEditorError("document_replace_unavailable","The source view requires a native owner with whole-document replacement");
  return createDocumentSourceHost({...base,
   core:{view:()=>core.view(),copyDocument:()=>{const content=core.copyWholeDocument();return content?{structuredJson:content.richJson}:null;}},
   paste:(clipboardJson,revision)=>{const before=core.view().revision,prefix=this.#allocate("paste");this.#perform(c=>{c.core.replaceDocumentClipboard(clipboardJson,prefix,c.revision);},true,revision);return core.view().revision===before?"unchanged":"content";}});
 }
 pasteDocumentClipboard(this:SharedDomEditor<"document-v1">,clipboardJson:string,revision=this.#options.core.view().revision):void{const core=this.#documentOwner(),prefix=this.#allocate("paste");this.#perform(c=>{core.pasteDocumentClipboard(clipboardJson,prefix,c.revision);},true,revision);}
 view():SharedEditorView<P>{this.#live();return this.#options.core.view();}
 checkpointJson():string{this.#live();return this.#options.core.checkpointJson();}
 focus():void{this.#live();this.surface.focus();restoreDocumentNative(this.surface,this.#model.view.selection,this.#model);}
 /** Read-only retry after independently transferred image bytes become available. */
 refreshAssets():void{this.#live();refreshAssets(this.surface,this.#options);}
 /** Install, replace or clear the current owner’s restricted-editing policy. */
 setRestrictedEditing(policy:Parameters<SharedRichEditor<P>["setRestrictedEditing"]>[0],revision=this.#options.core.view().revision):boolean {
  this.#live();if(this.#busy||this.#searchEvents.notifying||this.#writingEvents.notifying)throw Error("Editing policy cannot publish reentrantly");
  return this.#options.core.setRestrictedEditing(policy,revision);
 }
 setReadOnly(value:boolean,revision=this.#options.core.view().revision):boolean{this.#live();if(this.#busy||(this.#searchEvents.notifying||this.#writingEvents.notifying))throw Error("Editing policy cannot publish reentrantly");return this.#options.core.setReadOnly(value,revision);}
 /** Native intent fence: update cached publication/controls, never replace children or move focus. */
 closeTypingGroup(revision=this.#options.core.view().revision):boolean{this.#live();if(this.#busy||this.#composition||(this.#searchEvents.notifying||this.#writingEvents.notifying))throw Error("History boundaries cannot publish during a command, composition or read notification");if(this.#model.view.historyGrouping!=="typing-v1")return false;let changed=false;this.#perform(c=>{changed=c.core.closeTypingGroup(c.revision);},false,revision,true);return changed;}
 #boundary():void{if(this.#model.view.historyGrouping==="typing-v1"&&!this.#busy&&!this.#refreshing&&!this.#composition)this.#attempt(()=>{this.closeTypingGroup();});}
 #clock():string{const value=Math.floor(this.surface.ownerDocument.defaultView!.performance.now());if(!Number.isSafeInteger(value)||value<0)throw Error("Expected a finite monotonic typing clock");return String(value);}
 #deleteInput(c:ActionContext<P>,selection:Extract<RichSelection,{kind:"text"}>,backward:boolean,inputType:string):void{
  const current=c.model.view.selection;
  if(c.model.view.historyGrouping==="typing-v1"&&/^delete(?:Content|Word|SoftLine|HardLine)(?:Backward|Forward)$/.test(inputType)&&current?.kind==="text"&&current.anchor.block===current.focus.block&&current.anchor.offset===current.focus.offset&&selection.anchor.block===current.focus.block&&selection.focus.block===current.focus.block){
   const a=BigInt(selection.anchor.offset),b=BigInt(selection.focus.offset),start=a<b?a:b,end=a>b?a:b,at=BigInt(current.focus.offset);
   if(start<end&&(backward?end===at:start===at)){c.core.deleteUserRange(selection,backward?"backward":"forward",this.#clock(),c.revision);return;}
  }
  if(c.model.view.rangeEditing==="general-v1")c.core.replaceGeneralRangePlainText(selection,"",c.allocate("range"),c.revision);else c.core.replace(selection,"",c.revision);
 }
 /** A document of hidden tables only, while writable and not composing: see `hiddenOnlyDocument`. */
 #hiddenOnly():boolean{return !this.#composition&&this.#options.core.view().readOnly!==true&&this.#model.view.selection?.kind!=="document"&&hiddenOnlyDocument(this.#model);}
 /** Insert one recovery paragraph (holding `value`) at the document end and put the caret at its end (one Undo step). */
 #recoverHiddenOnly(value=""):void{this.#attempt(()=>{this.#sync();if(!hiddenOnlyDocument(this.#model))return;this.#perform(c=>{
  const block=c.allocate("p");c.core.dispatch({commands:[{kind:"insert_blocks",data:{parent:null,before:null,nodes:[paragraph(block,value)]}}]},c.revision);
  const caret={block,offset:String(value.length),affinity:"before" as const};c.core.select({kind:"text",anchor:caret,focus:caret},c.core.view().revision);});});}
 #pick(event:MouseEvent):void{const target=event.target as Element,cell=target.closest<HTMLElement>("[data-select-cell]"),node=target.closest<HTMLElement>("[data-select-node]"),figure=target.closest<HTMLElement>("[data-rich-image]");
  this.#boundary();
  if(target.closest("input[data-task-check]"))return;
  if(cell){event.preventDefault();const focus=JSON.parse(cell.dataset["selectCell"]!) as Extract<RichSelection,{kind:"grid"}>["focus"],prior=this.#model.view.selection,anchor=event.shiftKey&&prior?.kind==="grid"&&prior.anchor.table===focus.table?prior.anchor:focus;this.#attempt(()=>this.select({kind:"grid",anchor,focus}));}
  else if(node&&this.#hiddenOnly()){event.preventDefault();this.#recoverHiddenOnly();}
  // Rust never selects a hidden table; its placeholder is inert while other text remains reachable.
  else if(node&&isHiddenTable(this.#model,node.dataset["selectNode"]??"")){event.preventDefault();}
  else if(node||(figure&&!target.closest("[data-rich-text]"))){event.preventDefault();const block=node?.dataset["selectNode"]??figure?.dataset["richBlock"];if(block)this.#attempt(()=>this.select({kind:"node",block}));}else this.#logical=false;
 }
 #taskCheck(event:MouseEvent):void{
  const check=(event.target as Element).closest<HTMLInputElement>("input[data-task-check]");if(!check||!this.surface.contains(check))return;
  event.preventDefault();if(this.#composition||this.#model.view.readOnly===true||!isStructuralRichLanguage(this.#options.core.richLanguageVersion()))return;
  const item=check.dataset["taskCheck"],node=item?this.#model.nodes.get(item):undefined;if(!node||node.type!=="breditor/task-item")return;
  this.#attempt(()=>{this.#perform(c=>{c.core.dispatch({commands:[{kind:"set_task_checked",data:{block:id(node),checked:node.properties["breditor/checked"]!==true}}]},c.revision);});[...this.surface.querySelectorAll<HTMLInputElement>("input[data-task-check]")].find(input=>input.dataset["taskCheck"]===item)?.focus({preventScroll:true});});
 }
 /** A custom V2 toolbar must not remove Rust-owned selection-format keyboard semantics. */
 #selectionFormat(action:string|undefined):boolean {
  const {core,inlinePresentation}=this.#options;
  if(!action||!isStructuralRichLanguage(core.richLanguageVersion())||!core.supportsSelectionFormatting()||!inlinePresentation)return false;
  const control=standardSelectionInlineControls(core,inlinePresentation).find(c=>c.id===action);
  if(!control||control.fields)return false;
  if(control.read().kind!=="unavailable"){const changes=selectionFormatChanges(control.changes({}));if(changes.length)this.#perform(c=>{c.core.changeSelectionFormats(changes,c.revision);});}
  return true;
 }
 /** Opt-in footnotes (docs/FOOTNOTES.md): a collapsed Backspace after / Delete before a reference first
  * selects its anchor and announces it; the next key deletes it as ordinary text. */
 #footnoteKey(event:KeyboardEvent):boolean{
  if(!this.#footnotes||this.#composition||event.isComposing||event.metaKey||event.ctrlKey||event.altKey||event.shiftKey||this.#model.view.readOnly===true)return false;
  const guard=footnoteDeletionGuard(this.#model as never,event.key);if(!guard)return false;
  event.preventDefault();
  this.#attempt(()=>{this.select(guard.selection);this.status.textContent=this.#ui.text("footnoteSelected",{number:String(guard.reference.number)});});
  return true;
 }
 /** Rich V6 notes: the same guarded deletion as the plain-text footnote extension. */
 #noteKey(event:KeyboardEvent):boolean{
  if(!this.#notes||this.#composition||event.isComposing||event.metaKey||event.ctrlKey||event.altKey||event.shiftKey||this.#model.view.readOnly===true)return false;
  const guard=noteDeletionGuard(this.#model as never,event.key);if(!guard)return false;
  event.preventDefault();
  this.#attempt(()=>{this.select(guard.selection);this.status.textContent=this.#ui.text("noteSelected",{number:guard.number===undefined?"?":String(guard.number)});});
  return true;
 }
 /** Run a routed arrow plan (docs/RICH_FLOW_NAVIGATION.md, "Arrow keys and atoms") as one native publication. */
 #applyArrowPlan(plan:Pick<AtomArrowPlan,"commands">):void{
  this.#perform(c=>{for(const command of plan.commands){const revision=c.core.view().revision;
   if(command.kind==="setSelection")c.core.select(command.selection as RichSelection,revision);
   else if(command.kind==="navigateFlow")c.core.navigateFlow(command.data.movement,revision);
   else throw Error("Unexpected arrow command");}});
  const announcement=selectedAtomAnnouncement(this.#model as never,this.#ui);if(announcement)this.status.textContent=announcement;
 }
 /**
  * Let the native Up/Down run; apply `plan` afterwards only if the caret left its text block or stayed put.
  * Remote frames are held until the move settles: a remote publication in between would re-render the surface
  * and restore the pre-move caret (losing the key) and make the plan stale. They are applied right after it.
  */
 #deferVertical(plan:AtomArrowPlan):void{
  const release=this.#options.core.holdRemotes(),view=this.surface.ownerDocument.defaultView!,timer=view.setTimeout(()=>this.#settleVertical(),0);
  this.#vertical={plan,revision:this.#model.view.revision,timer,release};
 }
 #settleVertical():void{
  const pending=this.#vertical;if(!pending)return;this.#vertical=undefined;
  this.surface.ownerDocument.defaultView?.clearTimeout(pending.timer);
  try{
   if(this.#disposed||this.#busy||this.#composition)return;
   this.#attempt(()=>{if(pending.revision===this.#model.view.revision&&shouldApplyDeferred(pending.plan))this.#applyArrowPlan(pending.plan);else this.#sync();});
  }finally{pending.release();}
 }
 /** Reveal the admitted destination after rendering, in its own scroll container. */
 #showRestrictedSelection():void{
  const selection=this.#model.view.selection;
  if(selection?.kind!=="text"&&selection?.kind!=="node")return;
  const block=selection.kind==="text"?selection.focus.block:selection.block;
  const attribute=selection.kind==="text"?"data-rich-text":"data-rich-block";
  [...this.surface.querySelectorAll<HTMLElement>(`[${attribute}]`)]
   .find(element=>element.getAttribute(attribute)===block)?.scrollIntoView?.({block:"nearest",inline:"nearest"});
 }
 #key(event:KeyboardEvent):void{this.#settleVertical();if(this.#footnoteKey(event)||this.#noteKey(event))return;if(![...this.#controls,...this.#borrowed].some(item=>item.control.shortcut==="shift+v")){const revision=this.#options.core.view().revision;this.#markdownPaste.keydown(event,text=>{if(!this.#disposed&&this.#options.core.view().revision===revision)this.pasteText(text,"literal");});}if(this.#composition||event.isComposing){
  if(this.#composition&&event.isComposing)this.#composition.lastComposingKeyWasEscape=event.key==="Escape";
  return;
 }const mod=event.metaKey||event.ctrlKey,key=event.key.toLowerCase();
  const widget=(event.target as Element).closest("input,button,select,textarea");
  if(event.key==="Tab"&&!mod&&!event.altKey&&this.#model.view.restricted){
   const {core}=this.#options;
   if(!widget&&!this.#busy&&this.#model.view.readOnly!==true&&core.supportsRestrictedRegionNavigation()){
    this.#attempt(()=>{
     this.#sync();
     let moved=false;
     this.#perform(c=>{
      moved=c.core.navigateRestrictedRegion(!event.shiftKey,c.revision);
      if(moved)event.preventDefault();
     },false);
     if(moved)this.#showRestrictedSelection();
    });
   }
   return;
  }
  if(mod&&!["Backspace","Delete"].includes(event.key)||["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home","End","PageUp","PageDown","Tab","Enter","Escape"].includes(event.key))this.#boundary();
  if(widget&&!(mod&&!event.altKey&&["z","y"].includes(key))){
   if(["Backspace","Delete"].includes(event.key)&&widget.matches("button,input[type=checkbox],input[type=radio]"))event.preventDefault();
   return;
  }
  if(this.#model.view.readOnly===true&&event.key==="Enter"&&event.target instanceof Element&&event.target.matches("a[data-rich-embed-link][href],sup[data-rich-footnote-ref]>a[href]"))return;
  if(this.#model.view.readOnly===true&&(["Backspace","Delete","Enter"].includes(event.key)||!mod&&!event.altKey&&[...event.key].length===1||mod&&!event.altKey&&["z","y","b","i","u","k"].includes(key))){event.preventDefault();return;}
  // On iOS the typed letter must reach the keyboard: #input inserts it at an atom, gap or whole-document selection.
  if((["document","gap"].includes(this.#model.view.selection?.kind??"")||this.#atomEditing())&&leavesKeyToKeyboard(this.surface,event))return;
  if(this.#model.view.selection?.kind==="document"&&this.#document){
   const side=({ArrowLeft:"before",ArrowUp:"before",Home:"before",PageUp:"before",ArrowRight:"after",ArrowDown:"after",End:"after",PageDown:"after",Escape:"before"} as const)[event.key as "ArrowLeft"];
   if(side&&!event.altKey&&!event.shiftKey){event.preventDefault();this.#attempt(()=>this.#perform(c=>{this.#document!.collapseDocumentSelection(side,c.revision);}));return;}
   if(!mod&&!event.altKey&&["Backspace","Delete","Enter"].includes(event.key)){event.preventDefault();this.#attempt(()=>this.#perform(c=>this.#replaceDocumentInput(c,event.key==="Enter"&&event.shiftKey?"\n":"",false)));return;}
   if(!mod&&!event.altKey&&[...event.key].length===1){event.preventDefault();this.#attempt(()=>this.#perform(c=>this.#replaceDocumentInput(c,event.key,true)));return;}
   if(side&&event.shiftKey)this.#logical=false;
  }
  // Gap cursor: arrows on a selected atom or at a gap, and Enter, Backspace, Delete and typing at a gap.
  if(this.#gap){
   const plan=gapKeyPlan(this.surface,this.#model,event);
   if(plan){if(!plan.keepDefault)event.preventDefault();this.#attempt(()=>{this.#sync();this.#perform(c=>this.#runGap(c,plan.intent));});return;}
  }
  // V4 table captions: <caption> is first in the DOM but laid out after the rows, so the arrow keys at the four
  // caption boundaries are routed exactly as in the local coordinator (table_caption_navigation.ts).
  if(!mod&&!event.altKey&&!event.shiftKey&&["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(event.key)&&this.#options.core.supportsTableCaptions()&&this.#options.core.supportsFlowNavigation()){
   let deferred=false;
   this.#attempt(()=>{this.#sync();const commands=captionArrowCommands(this.surface,this.#model as never,event.key as "ArrowUp");if(!commands)return;
    const probe=event.key==="ArrowUp"||event.key==="ArrowDown"?caretProbe(this.surface,this.#model as never):null;
    if(probe){this.#deferVertical({commands,probe});deferred=true;return;}
    event.preventDefault();this.#applyArrowPlan({commands});});
   if(deferred||event.defaultPrevented)return;
  }
  // Atom blocks: the same routing as the local coordinator; Rust plans every destination.
  // Home/End/PageUp/PageDown on a selected atom and Shift+Left/Right across one (atomKeyCommands).
  if(!mod&&!event.altKey&&(event.shiftKey?["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(event.key):["Home","End","PageUp","PageDown"].includes(event.key))&&isStructuralRichLanguage(this.#options.core.richLanguageVersion())&&this.#options.core.supportsFlowNavigation()){
   this.#attempt(()=>{this.#sync();
    const reference=event.shiftKey&&this.#options.core.supportsCrossReferences()?crossReferenceShiftCommand(this.surface,this.#model,event.key):null;
    const field=reference??(event.shiftKey&&this.#options.core.supportsTemplates()?mergeFieldShiftCommand(this.surface,this.#model,event.key):null);
    const commands=field?[field]:atomKeyCommands(this.surface,this.#model as never,event.key,event.shiftKey);
    if(!commands)return;event.preventDefault();this.#applyArrowPlan({commands});});
   if(event.defaultPrevented)return;
  }
  // F2 enters a selected image's caption or table's cells; Escape there selects the image or table again.
  if(!mod&&!event.altKey&&!event.shiftKey&&(event.key==="F2"||event.key==="Escape")&&!event.defaultPrevented&&isStructuralRichLanguage(this.#options.core.richLanguageVersion())&&this.#options.core.supportsFlowNavigation()){
   this.#attempt(()=>{this.#sync();
    const entry=event.key==="F2"?atomEditEntry(this.#model as never):null,commands=entry?entry.commands:event.key==="Escape"?atomEditExit(this.#model as never):null;if(!commands)return;
    event.preventDefault();this.#applyArrowPlan({commands});
    if(entry)this.status.textContent=this.#ui.text(entry.kind==="caption"?"atomEditCaption":"atomEditCell");});
   if(event.defaultPrevented)return;
  }
  // Shift+Up/Down across an adjacent image/rule/page break in a general-range editor (atomShiftVerticalPlan).
  if(!mod&&!event.altKey&&event.shiftKey&&(event.key==="ArrowUp"||event.key==="ArrowDown")&&isStructuralRichLanguage(this.#options.core.richLanguageVersion())&&this.#options.core.supportsFlowNavigation()){
   this.#attempt(()=>{this.#sync();const plan=atomShiftVerticalPlan(this.surface,this.#model as never,event.key);if(plan)this.#deferVertical(plan);});
  }
  if(!mod&&!event.altKey&&!event.shiftKey&&["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(event.key)&&isStructuralRichLanguage(this.#options.core.richLanguageVersion())&&this.#options.core.supportsFlowNavigation()){
   let deferred=false;
   this.#attempt(()=>{this.#sync();const plan=atomArrowPlan(this.surface,this.#model as never,event.key as "ArrowUp");if(!plan)return;
    if(plan.probe){this.#deferVertical(plan);deferred=true;return;}
    event.preventDefault();this.#applyArrowPlan(plan);});
   if(deferred||event.defaultPrevented)return;
  }
  const alignment=blockLayoutShortcut(event);
  if(alignment&&this.#options.core.supportsBlockLayout()){
   event.preventDefault();if(this.#model.view.readOnly===true)return;
   this.#attempt(()=>{this.#sync();if(this.#options.core.blockLayoutState().blocks!=="0")this.#perform(c=>{c.core.changeSelectionLayout({alignment},c.revision);});});return;
  }
  // No DOM range exists for a logical atom; a first printable key may have no
  // beforeinput. Cancel its default and send only the native replacement intent.
  if(!mod&&!event.altKey&&[...event.key].length===1&&isStructuralRichLanguage(this.#options.core.richLanguageVersion())&&this.#options.core.supportsAtomEditing()&&selectedFlowAtom(this.#model)){
   event.preventDefault();this.#attempt(()=>{this.#sync();this.#perform(c=>{const paragraph=c.allocate("p");if(c.model.view.historyGrouping==="typing-v1")c.core.replaceAtomTypingText(paragraph,event.key,this.#clock(),c.revision);else c.core.replaceAtomPlainText(paragraph,event.key,c.revision);});});return;
  }
  if(isStructuralRichLanguage(this.#options.core.richLanguageVersion())&&this.#options.core.supportsFlowNavigation()){
   if(event.altKey&&!mod&&!event.shiftKey&&(event.key==="PageUp"||event.key==="PageDown")){
    // Refused ranges/boundaries still belong to this reserved logical shortcut.
    // Letting the browser PageDown default run would move/collapse the range.
    event.preventDefault();this.#attempt(()=>{this.#sync();const movement=event.key==="PageUp"?"before":"after";if(flowEdgeEligible(this.#model,movement))this.#perform(c=>{c.core.navigateFlow(movement,c.revision);});});return;
   }
   if(!mod&&!event.altKey&&(event.key==="Enter"||[...event.key].length===1)&&this.#hiddenOnly()){event.preventDefault();this.#recoverHiddenOnly(event.key==="Enter"?"":event.key);return;}
   if(event.key==="Enter"&&!mod&&!event.altKey){this.#attempt(()=>{this.#sync();if(selectedFlowAtom(this.#model)){event.preventDefault();this.#perform(c=>{c.core.insertParagraphAdjacent(c.allocate("p"),event.shiftKey?"before":"after",c.revision);});}});if(event.defaultPrevented)return;}
  }
  // Independent of toolbar composition; never turn a selected range into code loss.
  if(mod&&event.key==="Enter"&&!event.shiftKey&&!event.altKey&&isStructuralRichLanguage(this.#options.core.richLanguageVersion())){
   event.preventDefault();this.#attempt(()=>{this.#sync();const s=this.#model.view.selection;
    if(s?.kind!=="text"||s.anchor.block!==s.focus.block||s.anchor.offset!==s.focus.offset||this.#model.nodes.get(s.focus.block)?.type!=="breditor/code-block")return;
    this.#perform(c=>{c.core.exitCodeBlock(c.allocate("p"),c.revision);});
   });return;
  }
  if(mod&&!event.altKey&&key==="a"){if(this.#document){event.preventDefault();this.#attempt(()=>this.#perform(c=>{this.#document!.selectDocument(c.revision);}));return;}this.#logical=false;}
  if(mod&&!event.altKey){const shortcut=`${event.shiftKey?"shift+":""}${key}`,control=this.#controls.find(item=>item.control.shortcut===shortcut);if(control){event.preventDefault();this.#attempt(()=>{this.#sync();control.view.activate();});return;}}
  const nativeShortcut=({b:"bold",i:"italic",u:"underline","shift+x":"strike","\\":"clear-inline"} as Record<string,string>)[`${event.shiftKey?"shift+":""}${key}`];
  if(mod&&!event.altKey&&nativeShortcut&&isStructuralRichLanguage(this.#options.core.richLanguageVersion())&&this.#options.core.supportsSelectionFormatting()&&this.#options.inlinePresentation){event.preventDefault();this.#attempt(()=>{this.#sync();this.#selectionFormat(nativeShortcut);});return;}
  if(mod&&!event.altKey&&["z","y","b"].includes(key)){event.preventDefault();this.#attempt(()=>{this.#sync();this.#perform(c=>{if(key==="b")bold(c);else if(key==="y"||event.shiftKey)c.core.redo(c.revision);else c.core.undo(c.revision);});});return;}
  // WebKit can report insertParagraph for Shift+Enter. Resolve the keyboard
  // contract here without changing composition, grid Enter or beforeinput targets.
  if(event.key==="Enter"&&event.shiftKey&&!mod&&!event.altKey){this.#attempt(()=>{this.#sync();if(this.#model.view.selection?.kind==="text"){event.preventDefault();this.#perform(c=>{const s=c.model.view.selection;if(c.model.view.rangeEditing==="general-v1"&&s?.kind==="text")c.core.replaceGeneralRangePlainText(s,"\n",c.allocate("range"),c.revision);else c.core.hardBreak(c.revision);});}});if(event.defaultPrevented)return;}
  if(this.#model.view.readOnly!==true&&event.key==="Tab"&&!mod&&!event.altKey){this.#attempt(()=>{this.#sync();const command=sharedTaskTab(this.#context(),event.shiftKey);if(command){event.preventDefault();this.#perform(c=>{c.core.dispatch({commands:[command]},c.revision);});}else if(sharedListTabApplies(this.#context(),event.shiftKey)){event.preventDefault();const backward=event.shiftKey;this.#perform(c=>sharedListTab(c,backward));}});if(event.defaultPrevented)return;}
  const s=this.#model.view.selection;if(s?.kind==="grid"){
   const moves:Record<string,Navigation>={ArrowLeft:"left",ArrowRight:"right",ArrowUp:"up",ArrowDown:"down",Tab:event.shiftKey?"previous":"next",Home:mod?"tableStart":"rowStart",End:mod?"tableEnd":"rowEnd"},move=moves[event.key];
   if(move){this.#attempt(()=>this.#perform(c=>{const result=c.core.navigate(move,event.key!=="Tab"&&event.shiftKey,c.revision);if(event.key!=="Tab"||result.kind!=="boundary")event.preventDefault();}));return;}
   if(event.key==="Enter"||event.key==="Escape"){event.preventDefault();const block=this.#model.textBlocks.find(n=>{const cell=sourceCell(this.#model,id(n));return cell?.table===s.focus.table&&cell.row===s.focus.row&&cell.column===s.focus.column;});if(block)this.select(caret(id(block)));return;}
  }
  if((s?.kind==="node"||s?.kind==="grid")&&(event.key==="Backspace"||event.key==="Delete")){event.preventDefault();this.#attempt(()=>this.#perform(c=>removeSelection(c,event.key==="Backspace"?"before":"after")));}
 }
 #input(event:InputEvent):void{if(this.#model.view.readOnly===true){event.preventDefault();return;}
  // Chromium can commit a composition on a selected atom or a gap as a plain insertText with no compositionend.
  const atom=this.#composition;if(atom&&("atom" in atom||"gap" in atom)&&!event.isComposing&&event.inputType==="insertText"){this.#composition=undefined;const pending=this.#queue;this.#queue=[];queueMicrotask(()=>this.#finishComposition(atom,pending,true));}
  if(this.#composition||event.isComposing)return;event.preventDefault();this.#attempt(()=>{const markdown=this.#captureMarkdownInput(event);this.#sync();if(markdown){this.#typeMarkdown(markdown,event.data!);return;}const kind=event.inputType,inputData=inputText(event);
  if(kind!=="insertText"&&!kind.startsWith("delete"))this.#boundary();
  const action=({formatBold:"bold",formatItalic:"italic",formatUnderline:"underline",formatStrikeThrough:"strike",formatSubscript:"subscript",formatSuperscript:"superscript",formatRemove:"clear-inline"} as Record<string,string>)[kind],control=this.#controls.find(item=>item.control.id===action);if(control){control.view.activate();return;}
  if(this.#selectionFormat(action))return;
  let paragraph:RichInputRuleOutcome|undefined;
  this.#perform(c=>{if(kind==="historyUndo"){c.core.undo(c.revision);return;}if(kind==="historyRedo"){c.core.redo(c.revision);return;}if(kind==="formatBold"){bold(c);return;}
   if(c.model.view.selection?.kind==="document"&&this.#document){
    if(kind.startsWith("delete")){this.#replaceDocumentInput(c,"",false);return;}
    if(kind==="insertParagraph"||kind==="insertLineBreak"){this.#replaceDocumentInput(c,kind==="insertLineBreak"?"\n":"",false);return;}
    if((kind==="insertText"||kind==="insertReplacementText")&&inputData)this.#replaceDocumentInput(c,inputData,kind==="insertText");return;
   }
   const gapIntent=this.#gap?gapInputIntent(c.model,kind,inputData):null;
   if(gapIntent){this.#runGap(c,gapIntent);return;}
   if((kind==="insertParagraph"||kind==="insertLineBreak")&&isStructuralRichLanguage(c.core.richLanguageVersion())&&c.core.supportsFlowNavigation()&&selectedFlowAtom(c.model)){c.core.insertParagraphAdjacent(c.allocate("p"),kind==="insertLineBreak"?"before":"after",c.revision);return;}
   if(kind==="insertParagraph"&&this.#codeEnter(c)){paragraph=publishMarkdownInput(c.core,{text:"\n",namespace:this.#allocate("rule"),...(needsInputRuleSets(this.#inputRuleIds)?{rules:this.#inputRuleIds!,...(this.#typography?{typography:this.#typography}:{})}:{})},c.revision);return;}
   if(kind==="insertParagraph"){const range=event.getTargetRanges?.()[0],target=c.model.view.rangeEditing==="general-v1"&&range?readTarget(this.surface,range):null;paragraph=enter(c,target&&target.anchor.block!==target.focus.block?target:undefined,!!this.#inputRuleIds?.includes("autolink-v1")&&!this.#logical);return;}
   if(isStructuralRichLanguage(c.core.richLanguageVersion())&&c.core.supportsAtomEditing()&&selectedFlowAtom(c.model)){
    if(kind.startsWith("delete")){c.core.deleteAtom(c.allocate("p"),kind.includes("Backward")?"before":"after",c.revision);return;}
    if(kind==="insertText"||kind==="insertReplacementText"){const value=inputData??"";if(value){const paragraph=c.allocate("p");if(kind==="insertText"&&c.model.view.historyGrouping==="typing-v1")c.core.replaceAtomTypingText(paragraph,value,this.#clock(),c.revision);else c.core.replaceAtomPlainText(paragraph,value,c.revision);}return;}
   }
   const s=c.model.view.selection;if(s?.kind!=="text")return;const range=event.getTargetRanges?.()[0],target=range?readTarget(this.surface,range):null;
   if(c.model.view.rangeEditing==="general-v1"&&(kind==="insertText"||kind==="insertReplacementText"||kind==="insertLineBreak")){const value=kind==="insertLineBreak"?"\n":inputData??"",selection=target&&!isCurrentCaretTarget(s,target)?target:s,prefix=c.allocate("range");if(kind==="insertText"&&c.model.view.historyGrouping==="typing-v1")c.core.replaceGeneralRangeTypingText(selection,value,prefix,this.#clock(),c.revision);else c.core.replaceGeneralRangePlainText(selection,value,prefix,c.revision);return;}
   if(kind==="insertText"||kind==="insertReplacementText"||kind==="insertLineBreak"){const value=kind==="insertLineBreak"?"\n":inputData??"";if(target&&!isCurrentCaretTarget(s,target))c.core.replace(target,value,c.revision);else if(kind==="insertLineBreak")c.core.hardBreak(c.revision);else if(kind==="insertText"&&c.model.view.historyGrouping==="typing-v1"&&s.anchor.block===s.focus.block&&s.anchor.offset===s.focus.offset)c.core.typeUser(value,this.#clock(),c.revision);else c.core.type(value,c.revision);return;}
   if(kind.startsWith("delete")){const backward=kind.includes("Backward");if(boundaryDelete(c,backward))return;if(s.anchor.block!==s.focus.block||s.anchor.offset!==s.focus.offset){if(c.model.view.rangeEditing==="general-v1")c.core.replaceGeneralRangePlainText(s,"",c.allocate("range"),c.revision);else c.core.replace(s,"",c.revision);return;}if(target&&(target.anchor.block!==target.focus.block||target.anchor.offset!==target.focus.offset)){this.#deleteInput(c,target,backward,kind);return;}
    const n=c.model.nodes.get(s.focus.block);if(!n)return;const content=text(n),offset=Number(s.focus.offset),segments=[...new Intl.Segmenter(undefined,{granularity:kind.includes("Word")?"word":"grapheme"}).segment(content)],start=backward?segments.filter(v=>v.index<offset).at(-1)?.index??0:offset,end=backward?offset:segments.find(v=>v.index>offset)?.index??content.length;
    this.#deleteInput(c,{kind:"text",anchor:{...s.focus,offset:String(start)},focus:{...s.focus,offset:String(end)}},backward,kind);
   }
  },true,this.#model.view.revision,false,()=>{if(paragraph==="refused")this.#inputRuleRefused();});
 });}
 #copy(event:ClipboardEvent,cut:boolean):void{
  if(!event.clipboardData)return;if(this.#composition||this.#busy){event.preventDefault();return;}if(this.#model.view.rangeEditing==="general-v1")event.preventDefault();this.#boundary();
  this.#attempt(()=>{this.#sync();const revision=this.#model.view.revision;let formats:readonly RichInterchangeFormatReport[]=[],operation:RichClipboardInterchangeReport["operation"]|undefined;this.#perform(c=>{
   const whole=c.model.view.selection?.kind==="document",general=c.model.view.rangeEditing==="general-v1",written=this.#transfer(event.clipboardData!,c,()=>event.preventDefault());if(!written)return;formats=written;
   if(cut&&c.model.view.readOnly!==true){const selection=c.model.view.selection;if(whole)this.#replaceDocumentInput(c,"",false);else if(general&&selection?.kind==="text")c.core.replaceGeneralRangePlainText(selection,"",c.allocate("range"),c.revision);else removeSelection(c);operation="cut";}else operation="copy";
  },false,revision,false,display=>{if(operation)this.#clipboardComplete(operation,revision,formats,undefined,display);});});
 }
 #paste(event:ClipboardEvent):void{const mode=this.#markdownPaste.mode();if(this.#model.view.readOnly===true){event.preventDefault();return;}if(!event.clipboardData)return;event.preventDefault();if(this.#composition||this.#busy)return;
  this.#boundary();
  this.#attempt(()=>this.#pasteTransfer(event.clipboardData!,mode));
 }
 /** The ordinary paste path for clipboard data and drops from outside this editor. */
 #pasteTransfer(transfer:DataTransfer,mode:Parameters<typeof readClipboardInput>[3]="default"):void{
  const foreign=mode!=="literal"&&this.#interchange&&transfer.types.some(t=>["application/x-breditor-rich+json","text/html","text/markdown"].includes(t)),files=[...transfer.files];
  // The literal escape pastes text whenever text/plain exists; only a text-free clipboard may carry files.
  // A single OS image over a selected image replaces it even when the clipboard also carries HTML (a browser's
  // "Copy image" writes both); the HTML would only describe the same picture by URL.
  if(files.length===1&&files[0]!.type.startsWith("image/")&&mode!=="literal"&&this.#options.onImageFile&&this.#imageSelected()){this.#files(files,true);return;}
  if(files.length&&!foreign&&!(mode==="literal"&&transfer.types.includes("text/plain"))){this.#files(files,true);return;}
  this.#pasteInput(grid=>readClipboardInput(transfer,this.#interchange,grid,mode));
 }
 /** Write the exact Copy flavors of the current selection (Copy, Cut and native drags); null when it has none. */
 #transfer(data:DataTransfer,c:ActionContext<P>=this.#context(),claim:()=>void=()=>{}):readonly RichInterchangeFormatReport[]|null{
  const whole=c.model.view.selection?.kind==="document",general=c.model.view.rangeEditing==="general-v1",content=whole?this.#documentOwner().copyDocument():general?c.core.copyGeneral():c.core.copy();if(!content)return null;
  claim();const extra=exportClipboard(content.richJson,this.#interchange);writeClipboard(data,content.plainText,content.richJson,extra,whole);return extra?.formats??[];
 }
 #pasteInput(read:(grid:boolean)=>ClipboardInput,starterTemplate=false):void {
  if(starterTemplate&&(this.#busy||this.#composition))return;
  this.#sync();const revision=this.#model.view.revision,selection=this.#model.view.selection;
  if(starterTemplate&&!canInsertStarterTemplate(this.#model))return;
  let input=read(selection?.kind==="grid");
  // An automatic conversion never flattens into code or a caption: there the literal text is what was copied.
  if(input.markdownPaste&&selection?.kind==="text"&&(this.#model.nodes.get(selection.focus.block)?.type==="breditor/code-block"||(JSON.parse(input.fragment) as {kind:string}).kind==="flow"&&this.#options.core.supportsClipboardTextPolicy()&&this.#options.core.projectClipboardText(selection,input.fragment,revision)!==null))input={fragment:"",plain:input.markdownPaste.plain,formats:[]};
  const detected=input,plain=input.plain;let fragment=input.fragment,policyNotices:readonly StandardInlineValueNotice[]=[];if(!fragment&&!plain)return;
  // Every pasted standard value is admitted like a local paste: adjusted values rewritten, refused ones dropped.
  if(this.#valuePolicy&&fragment){const admitted=admitStandardInlineClipboard(this.#valuePolicy,fragment);fragment=admitted.clipboardJson;policyNotices=admitted.notices;}
  let projection:RichClipboardTextProjection|undefined;
  this.#perform(c=>{
   const s=c.model.view.selection,general=c.model.view.rangeEditing==="general-v1";
   // V6 document title: plain text only; the first line stays there, the rest go to the body start.
   if(plain&&sharedPasteDocumentTitle(c,plain))return;
   // Paste at a gap inserts at the gap (docs/RICH_GAP_CURSOR.md): inline content as one fresh paragraph keeping its
   // formats, flow content at the gap's position, plain text as one paragraph per line. One Undo step each.
   if(s?.kind==="gap"){
    const kind=fragment?(JSON.parse(fragment) as {kind:string}).kind:null;
    if(kind==="text")c.core.paste(fragment,{kind:"gap",paragraph:c.allocate("p")},c.allocate("paste"),c.revision);
    else if(kind)c.core.paste(fragment,{kind:"flow",...positionAfter(c)},c.allocate("paste"),c.revision);
    else c.core.insertLinesAtGap(plain.split(/\r\n|\n|\r/u).map(()=>c.allocate("p")),plain,c.revision);
    return;
   }
   if(s?.kind==="document"&&this.#document){if(fragment)this.#document.pasteDocumentClipboard(fragment,c.allocate("paste"),c.revision);else this.#replaceDocumentInput(c,plain,false);return;}
   if(!fragment){if(general&&s?.kind==="text")c.core.replaceGeneralRangePlainText(s,plain,c.allocate("range"),c.revision);else if(isStructuralRichLanguage(c.core.richLanguageVersion())&&c.core.supportsAtomEditing()&&selectedFlowAtom(c.model))c.core.replaceAtomPlainText(c.allocate("p"),plain,c.revision);else c.core.type(plain,c.revision);return;}
   const kind=(JSON.parse(fragment) as {kind:string}).kind,prefix=c.allocate("paste");
   if(kind==="text"){if(general&&s?.kind==="text")c.core.pasteGeneralInlineClipboard(s,fragment,prefix,c.revision);else c.core.paste(fragment,{kind:"text"},prefix,c.revision);}
   else if(kind==="grid"&&s?.kind==="grid")c.core.paste(fragment,{kind:"grid"},prefix,c.revision);
   else if(s?.kind==="text"){
    const converted=c.core.supportsClipboardTextPolicy()?c.core.projectClipboardText(s,fragment,c.revision):null;
    if(converted){if(general)c.core.replaceGeneralRangePlainText(s,converted.text,prefix,c.revision);else c.core.replace(s,converted.text,c.revision);projection=converted;}
    else if(general)c.core.pasteGeneralFlowClipboard(s,fragment,c.allocate("right"),prefix,c.revision);else c.core.pasteAtText(fragment,c.allocate("right"),prefix,c.revision);
   }
   else c.core.paste(fragment,{kind:"flow",...positionAfter(c)},prefix,c.revision);
  },true,revision,false,display=>{this.#valuePolicyNotices(policyNotices);this.#clipboardComplete("paste",revision,detected.formats,projection,display);this.#markdownPaste.accepted(detected,revision,this.#options.core.view().revision,display,(after,text)=>this.#undoMarkdownPaste(after,text));});
 }
 /** One native Undo of the accepted conversion, then one literal paste at the restored selection. */
 #undoMarkdownPaste(revision:string,plain:string):boolean{
  if(this.#disposed||this.#busy||this.#composition||this.#model.view.readOnly===true||this.#options.core.view().revision!==revision)return false;
  let undone=false;this.#perform(c=>{undone=c.core.undo(c.revision);},true,revision);
  if(undone)this.pasteText(plain,"literal");return undone;
 }
 #clipboardComplete(operation:RichClipboardInterchangeReport["operation"],revision:string,formats:readonly RichInterchangeFormatReport[],destination?:RichClipboardTextProjection,display=true):void {
  if(this.#disposed)return;
  if(this.#interchange&&(formats.length||destination)){const report=clipboardInterchangeReport(operation,revision,formats,destination),message=clipboardInterchangeStatus(report,this.#ui);if(display&&message)this.status.textContent=this.#footnoteNotice?`${message} ${this.#footnoteNotice}`:message;try{this.#options.onInterchange?.(report);}catch(error){this.#report(error);}}
  if(destination){if(display&&!this.#interchange)this.#pasteLoss(destination);else try{this.#options.onPasteLoss?.(destination);}catch(error){this.#report(error);}}
 }
 #pasteLoss(report:RichClipboardTextProjection):void{this.status.textContent=this.#ui.text("pasteLoss",clipboardProjectionText(report,this.#ui));try{this.#options.onPasteLoss?.(report);}catch(error){this.#report(error);}}
 #imageSelected():boolean{const selection=this.#model.view.selection;return selection?.kind==="node"&&this.#model.nodes.get(selection.block)?.type==="breditor/image";}
 #files(files:readonly File[],paste=false):void{if(this.#options.core.view().readOnly===true)return;this.#boundary();this.#attempt(()=>{this.#sync();if(this.#model.view.selection?.kind==="document"){if(!this.#options.onDocumentFiles)throw Error("Whole-document image replacement requires a document-aware asset host");void Promise.resolve(this.#options.onDocumentFiles(files,this.#model.view.revision)).catch(error=>this.#report(error));return;}const selection=this.#model.view.selection,image=paste&&files.length===1&&files[0]!.type.startsWith("image/")&&selection?.kind==="node"&&this.#model.nodes.get(selection.block)?.type==="breditor/image"?selection.block:undefined;if(image&&this.#options.onImageFile){void Promise.resolve(this.#options.onImageFile(files[0]!,image,this.#model.view.revision)).catch(error=>this.#report(error));return;}if(!this.#options.onFiles)throw Error("Image files require an asset host");const position=positionAfter(this.#context()),revision=this.#model.view.revision;void Promise.resolve(this.#options.onFiles(files,position,revision)).catch(error=>this.#report(error));});}
 #replaceDocumentInput(c:ActionContext<P>,text:string,typing:boolean):void{const core=this.#documentOwner(),paragraph=c.allocate("p");if(typing&&c.model.view.historyGrouping==="typing-v1")core.replaceDocumentTypingText(paragraph,text,this.#clock(),c.revision);else core.replaceDocumentPlainText(paragraph,text,c.revision);}
 /** A selected flow atom in a structural language whose owner supports atom editing. */
 #atomEditing():boolean{return isStructuralRichLanguage(this.#options.core.richLanguageVersion())&&this.#options.core.supportsAtomEditing()&&selectedFlowAtom(this.#model);}
 #replaceAtomText(c:ActionContext<P>,value:string):void{const paragraph=c.allocate("p");if(c.model.view.historyGrouping==="typing-v1")c.core.replaceAtomTypingText(paragraph,value,this.#clock(),c.revision);else c.core.replaceAtomPlainText(paragraph,value,c.revision);}
 #startComposition():void{if(this.#composition||this.#model.view.readOnly===true)return;this.#boundary();this.#attempt(()=>{if(this.#model.view.readOnly===true)return;this.#sync();const s=this.#model.view.selection;if(s?.kind==="document"&&this.#document){this.#composition={document:true,revision:this.#model.view.revision,release:this.#options.core.holdRemotes()};return;}
   // An IME, dictation or soft-keyboard composition on a selected atom: its committed text replaces the atom.
   if(s?.kind==="node"&&this.#atomEditing()){this.surface.querySelector<HTMLElement>(`[${gapInputAttribute}]`)?.setAttribute("data-composing","");this.#composition={atom:true,revision:this.#model.view.revision,release:this.#options.core.holdRemotes()};return;}
   // At a gap the IME composes in the provisional input (selection.ts); only the committed text is inserted.
   if(s?.kind==="gap"){this.surface.querySelector<HTMLElement>(`[${gapInputAttribute}]`)?.setAttribute("data-composing","");this.#composition={gap:true,revision:this.#model.view.revision,release:this.#options.core.holdRemotes()};return;}
   if(s?.kind!=="text")return;const cross=s.anchor.block!==s.focus.block;if(cross&&this.#model.view.rangeEditing!=="general-v1")return;const n=this.#model.nodes.get(s.focus.block);if(n)this.#composition={block:id(n),original:text(n),revision:this.#model.view.revision,release:this.#options.core.holdRemotes(),...(cross?{target:structuredClone(s)}:{})};});this.#notifySearch();}
 #finishComposition(composition:Composition,pending:Work<P>[],force:boolean):void{try{for(const work of pending)this.#attempt(()=>{try{this.#perform(work.run,work.focus,work.revision,work.boundary,work.accepted,work.completion);}catch(error){work.completion?.reject(error);throw error;}});this.#refresh(false,force);}finally{composition.release();this.#notifySearch();}}
 #endComposition(committedText:string):void{const composition=this.#composition;if(!composition)return;this.surface.ownerDocument.defaultView?.requestAnimationFrame(()=>{
  if(this.#disposed||this.#composition!==composition)return;
  if("gap" in composition){
   // A cancelled composition commits "": nothing is inserted and the next render drops the provisional input.
   this.#composition=undefined;const pending=this.#queue;this.#queue=[];
   try{if(committedText)this.#perform(c=>{if(c.model.view.selection?.kind==="gap")this.#runGap(c,{kind:"insert",text:committedText.replace(/\r\n|[\r\n]/gu," ")});},true,composition.revision);}
   catch(error){this.#report(error);}
   finally{this.#finishComposition(composition,pending,true);}
   return;
  }
  if("atom" in composition){
   this.#composition=undefined;const pending=this.#queue;this.#queue=[];
   try{if(committedText)this.#perform(c=>{this.#replaceAtomText(c,committedText);},true,composition.revision);}
   catch(error){this.#report(error);}
   finally{this.#finishComposition(composition,pending,true);}
   return;
  }
  if("document" in composition){
   this.#composition=undefined;const pending=this.#queue;this.#queue=[];
   try{if(committedText)this.#perform(c=>{this.#documentOwner().replaceDocumentPlainText(c.allocate("p"),committedText,c.revision);},true,composition.revision);}
   catch(error){this.#report(error);}
   finally{this.#finishComposition(composition,pending,true);}
   return;
  }
  if(composition.target){
   this.#composition=undefined;const pending=this.#queue;this.#queue=[];
   try{if(committedText)this.#perform(c=>{c.core.replaceGeneralRangePlainText(composition.target!,committedText,c.allocate("range"),c.revision);},true,composition.revision);}
   catch(error){this.#report(error);}
   finally{this.#finishComposition(composition,pending,true);}
   return;
  }
  if(this.#disposed||this.#composition!==composition)return;const node=[...this.surface.querySelectorAll<HTMLElement>("[data-rich-text]")].find(n=>n.dataset["richText"]===composition.block),final=node?.textContent??composition.original;let start=0;while(start<composition.original.length&&start<final.length&&composition.original[start]===final[start])start++;if(start>0&&/[\uDC00-\uDFFF]/.test(composition.original[start]??final[start]??""))start--;
  let oldEnd=composition.original.length,newEnd=final.length;while(oldEnd>start&&newEnd>start&&composition.original[oldEnd-1]===final[newEnd-1]){oldEnd--;newEnd--;}if(oldEnd<composition.original.length&&/[\uDC00-\uDFFF]/.test(composition.original[oldEnd]??"")){oldEnd++;newEnd++;}
  this.#composition=undefined;const pending=this.#queue;this.#queue=[];
  // WebKit can erase the selected text when Escape ends the native composition.
  // Empty terminal data with a remaining replacement still commits, including on blur.
  const cancelledDeletion=committedText===""&&composition.lastComposingKeyWasEscape&&newEnd===start;
  try{if(composition.original!==final&&!cancelledDeletion){const point={block:composition.block,affinity:"after" as const};this.#perform(c=>{c.core.replace({kind:"text",anchor:{...point,offset:String(start)},focus:{...point,offset:String(oldEnd)}},final.slice(start,newEnd),c.revision);},true,composition.revision);}}
  catch(error){this.#report(error);}finally{this.#finishComposition(composition,pending,true);}
 });}
 dispose():void{if(this.#disposed)return;this.#disposed=true;this.#typeAround?.dispose();this.#gap?.dispose();this.#whiteboards?.clear();const vertical=this.#vertical;this.#vertical=undefined;if(vertical)this.surface.ownerDocument.defaultView?.clearTimeout(vertical.timer);this.#placeholder?.dispose();this.#unsubscribe();vertical?.release();this.#abort.abort();this.#cancelQueue(Error("The shared DOM editor is disposed"));this.#notifySearch();this.#searchEvents.clear();this.#writingEvents.clear();if(this.#options.coreOwnership!=="borrow")this.#options.core.dispose();this.#composition?.release();this.#composition=undefined;releaseRichTableScroll(this.surface);this.#root.replaceChildren();delete this.#root.dataset["breditorShared"];}
}
export const mountSharedEditor=(root:HTMLElement,options:SharedDomOptions):SharedDomEditor=>new SharedDomEditor(root,options);
/** Explicit extended coordinator; the default mount/execute/selection DTOs remain closed. */
export const mountSharedDocumentEditor=(root:HTMLElement,options:SharedDocumentDomOptions):SharedDomEditor<"document-v1">=>new SharedDomEditor<"document-v1">(root,options);
const styles=`[data-breditor-shared]{color:#173d37;font:15px system-ui,sans-serif}[data-breditor-shared] .breditor-shared-toolbar[hidden]{display:none}[data-breditor-shared] .breditor-shared-toolbar{display:flex;gap:5px;flex-wrap:wrap;align-items:end;background:#edf2ef;padding:10px;border:1px solid #b6c7bf}[data-breditor-shared] button{padding:5px 8px;background:white;border:1px solid #a5b9af;border-radius:4px;color:inherit}[data-breditor-shared] button:disabled{opacity:.4}[data-breditor-shared] label{display:grid;font-size:11px;gap:3px}[data-breditor-shared] input{width:100px;padding:5px}[data-breditor-shared] .breditor-shared-surface{min-height:220px;padding:18px;border:1px solid #b6c7bf;background:white;outline:none;white-space:pre-wrap}[data-breditor-shared] .breditor-shared-surface:focus{box-shadow:inset 0 0 0 2px #378a77}[data-breditor-shared] p{min-height:1em}[data-breditor-shared] table{border-collapse:collapse;margin:10px 0;table-layout:fixed}[data-breditor-shared] td,[data-breditor-shared] th{border:1px solid #819e90;min-width:90px;padding:8px;vertical-align:top}[data-breditor-shared] [data-selected]{background:#e0f4e9}[data-breditor-shared] [data-node-selected]{outline:2px solid #378a77}[data-node-selected]::selection,[data-node-selected] *::selection{background:transparent}[data-breditor-shared] figure{margin:10px 0;border:1px solid #a5b9af;padding:10px}[data-breditor-shared] img{max-width:100%;display:block}[data-breditor-shared] [data-source-cell]+[data-source-cell]{border-top:1px dashed #a5b9af}`;

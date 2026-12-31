import {randomUuid} from "./random_uuid.js";
import {mountRichTypeAround,type RichTypeAround} from "./type_around.js";
import {gapAnnouncement,isGapSelection,mountRichGapCursor,proposeGapAt,type RichGapCursorPainter} from "./gap_cursor.js";
import {gapInputIntent,gapKeyPlan,gapPlainTextBlocks,type RichGapIntent} from "./gap_routing.js";
import {createRichStyleElement} from "./style_element.js";
import {isStructuralRichLanguage} from "./rich_language.js";
// One DOM coordinator around the exclusive Rust owner. Rendering and callbacks cannot publish reentrantly.
import {richMentionScopedDisplayStyles} from "./mention_presentation.js";
import type {FlowPosition,RichCommand,RichCommandOutcome,RichCoreEditor,RichSelection,RichDocumentSelection,RichSelectionPolicy,RichEditorView,RichDocumentCoreEditor,RichRestrictedPolicy} from "./core.js";
import {bold,boundaryDelete,defaultToolbarFor,deleteSelection,enter,hiddenOnlyParagraph,listTab,positionAfter,type ActionContext,type ToolbarControl} from "./actions.js";
import {id,presentationModel,property,selectedImage,sourceCell,text,type RichModel} from "./model.js";
import {paintSelection,render,renderTextRun,requireRenderOptions,structuralBlockStylesV2,richTableScrollStyles,releaseRichTableScroll,type RenderOptions} from "./render.js";
import {PlainTextRender} from "./plain_text_render.js";
import {richPageBreakStyles} from "./page_break.js";
import {contentsKey,contentsTarget,richTableOfContentsStyles} from "./table_of_contents.js";
import {htmlCommentRemovalMessage,richHtmlCommentStyles} from "./html_comment.js";
import {richGeneralHtmlStyles,type RichGeneralHtmlPolicy} from "./general_html.js";
import {noteDeletionGuard,noteUnreferencedMessage,richNoteStyles} from "./notes.js";
import {crossReferenceIssues,crossReferenceStyles,type RichCrossReferenceIssue} from "./cross_references.js";
import {richEmbedStyles} from "./embed.js";
import {richCustomBlockStyles} from "./custom_block.js";
import {bookmarkNames,richBookmarkStyles} from "./bookmark.js";
import {richLegalListStyles} from "./list_structure.js";
import {richTablePresentationStyles} from "./table_presentation.js";
import {richImageLayoutStylesFor} from "./image_layout.js";
import {pageRunningContentOf,type RichPageRunningContent} from "./page_running.js";
import {richImageReferenceStyles} from "./image_reference.js";
import {richLayoutTableStyles} from "./layout_table.js";
import {readNative,readTarget,restoreDocumentNative,nativeSelectsDocument,isCurrentCaretTarget,gapInputAttribute,leavesKeyToKeyboard,crossReferenceShiftCommand,mergeFieldShiftCommand} from "./selection.js";
import {documentSelectionStyles} from "./document_selection_presentation.js";
import {requireDocumentBrowserCore} from "./document_core.js";
import {isDocumentIntent,publishDocumentIntent,publishDocumentReplace,type DocumentIntent} from "./document_intent.js";
import {standardInlineStylesV1} from "./standard_inline_v1.js";
import {richRubyStyles} from "./ruby.js";
import {richInlinePresentationHasFootnotes,richInlinePresentationHasRuby} from "./inline_presentation.js";
import {footnoteDeletionGuard,footnoteRemovalMessage,richFootnoteStyles} from "./footnote.js";
import {mountToolbarControlWithSnapshot,snapshotToolbarView,toolbarControlStyles,type LocalRichControlView} from "./toolbar_control_view.js";
import {planRichCoordinatorToolbar,type RichCompactToolbarOptions,type RichToolbarLayout} from "./toolbar_layout.js";
import {arrangeRichToolbar,wireFlatRichToolbar,richToolbarLayoutStyles,type RichToolbarLayoutState,type RichToolbarLayoutView} from "./toolbar_layout_view.js";
import {resolveRichUi,type RichUiLocale,type RichUiOptions} from "./ui_locale.js";
import {taskTab} from "./task_actions_v2.js";
import {captionArrowCommands} from "./table_caption_navigation.js";
import {atomArrowPlan,atomKeyCommands,atomShiftVerticalPlan,shouldApplyDeferred,atomEditEntry,atomEditExit,caretProbe,selectedAtomAnnouncement,type AtomArrowPlan} from "./atom_arrow_navigation.js";
import {flowEdgeEligible,selectedFlowAtom,hiddenOnlyDocument,isHiddenTable} from "./flow_controls.js";
import {standardSelectionInlineControls,selectionFormatChanges} from "./standard_inline_controls.js";
import {blockLayoutShortcut} from "./block_layout_controls.js";
import {isRichMultiBlockTextDrop,mountRichTextDragPort} from "./text_drag.js";
import {encodeBlockLayoutPatch} from "./block_layout_serialization.js";
import {encodeBulletStylePatch,encodeListItemValuePatch,encodeListNumberingPatch} from "./list_numbering_serialization.js";
import type {RichClipboardTextProjection} from "./core.js";
import {requireClipboardInterchange,readClipboardInput,readClipboardText,exportClipboard,writeClipboard,clipboardInterchangeReport,clipboardInterchangeStatus,clipboardProjectionText,type ClipboardInput,type ClipboardPlainTextMode,type RichTextPasteIntent,type RichClipboardInterchange,type RichClipboardInterchangeReport,type RichInterchangeFormatReport} from "./clipboard_interchange.js";
import {canInsertStarterTemplate,prepareRichStarterTemplates,type RichStarterTemplate} from "./starter_templates.js";
import {requireMarkdownPaste,MarkdownPasteSession,type RichMarkdownPasteEvent,type RichMarkdownPasteOption} from "./markdown_paste.js";
import type {RichSearchQuery,RichSearchReplacement,RichSearchResults} from "./core.js";
import {RichSearchEvents,type RichSearchHostState,type RichSearchCompletion} from "./search_host.js";
import {publishRichSearchIntent,type RichSearchIntent} from "./search_intent.js";
import {requireInputRules,inputRuleTypography,needsInputRuleSets,isPlainInputScalar,captureMarkdownInputSource,checkMarkdownInputSource,publishMarkdownInput,type MarkdownInputIntent,type MarkdownInputSource,type RichInputRulesOption} from "./input_rule_intent.js";
import type {RichInputRuleId,RichInputRuleOutcome,RichTypographyOptions} from "./core.js";
import type {RichWritingToolsRead} from "./writing_tools_types.js";
import {RichWritingEvents,RichWritingReadRegistry,type RichWritingToolsHostState} from "./writing_tools_host.js";
import {prepareRichPlaceholder,RichPlaceholderPresentation,richPlaceholderStyles} from "./placeholder.js";
import {borrowContextControl,contextSelectionKind,type BorrowedControl} from "./context_ui_host.js";
import type {RichContextControlView,RichContextUiHostState} from "./context_ui_types.js";
import {createDocumentSourceHost} from "./source_view_host.js";
import {admitRichControlShortcuts,richCoordinatorShortcuts,type RichShortcutEntry} from "./shortcut_registry.js";
import {attachRichExternalToolbar,checkRichToolbarContainer,richExternalToolbarStyles,type RichExternalToolbar} from "./external_toolbar.js";
import type {RichDocumentSourceHost} from "./source_view_types.js";
import type {FormatLiteral} from "./commands.js";
import {admitStandardInlineClipboard,applyStandardInlineValuePolicyToCommand,standardInlineCarriedValues,standardInlineValueCommandMaxDepth,type StandardInlineValueCarried,type StandardInlineValueSelection,createStandardInlineValuePolicyV1,standardInlineValueKey,type StandardInlineValueNotice,type StandardInlineValuePolicyV1} from "./standard_inline_value_policy.js";
import {revealCaretAfterInput,revealCaretAfterKeyboard} from "./fullscreen_scroll.js";
import {mountRichPick} from "./touch_pick.js";
import {inWhiteboardEditor,WhiteboardEditors,whiteboardEditorStyles} from "./whiteboard_editors.js";

export interface RichEditorOptions<P extends RichSelectionPolicy="original"> extends RenderOptions {
 core:RichCoreEditor<P>;
 /** Explicit and immutable. Original mount/factory defaults never adopt extended views. */
 selectionEditing?:P;
 /** Immutable explicit native general-range routing; default keeps original input contracts. */
 rangeEditing?:"original"|"general-v1";
 /** Immutable explicit browser policy (`markdown-v1`, `autolink-v1`, `typography-v1` or a configured typography entry, alone or listed); omitted keeps literal ordinary input. */
 inputRules?:RichInputRulesOption;
 /** Literal input committed, but native shortcut conversion was refused; never retry input. */
 onInputRuleRefused?:()=>void;
 toolbar?:readonly ToolbarControl<P>[];
 /** Opt-in rows, separators, dropdown groups and "group when full" overflow for the admitted `toolbar` (docs/TOOLBAR_LAYOUT.md). */
 toolbarLayout?:RichToolbarLayout;
 /** Compact phone toolbar, on by default: below a toolbar width (default 600 CSS px) a scrollable primary row plus
  * grouped "Show more items" menu (docs/TOOLBAR_LAYOUT.md#compact-phone-toolbar), only while the flat controls do not
  * fit on one row (`{fit:false}` compacts whenever narrower). `false` opts out. A host
  * `toolbarLayout` implicitly opts out; setting both explicitly throws `TypeError`. */
 compactToolbar?:boolean|RichCompactToolbarOptions;
 label?:string;
 /** Opt-in chrome catalog and chrome `dir`/`lang`. Never changes the editing surface or content direction. */
 ui?:RichUiOptions;
 /** Initial label for admitted native prompt mode; omission preserves existing DOM/defaults. */
 placeholder?:string;
 onChange?:(view:RichEditorView<P>,outcome:RichCommandOutcome)=>void;
 onError?:(error:unknown)=>void;
 /** Called only after an explicitly selected caption/code text paste successfully publishes. */
 onPasteLoss?:(report:RichClipboardTextProjection)=>void;
 /** Explicit parser port. Omission preserves existing private-rich/plain clipboard behavior. */
 clipboardInterchange?:RichClipboardInterchange;
 /** Host catalog of schema-matched rich flow clipboard records for the Insert template toolbar control. */
 starterTemplates?:readonly RichStarterTemplate[];
 /** Delivered only after retained Copy or accepted native Cut/Paste, including queued work. */
 onInterchange?:(report:RichClipboardInterchangeReport)=>void;
 /** Immutable. `detect` converts a text/plain-only paste that `markdown-paste-detect-v1` accepts; needs `clipboardInterchange`. */
 markdownPaste?:RichMarkdownPasteOption;
 /** Show the built-in "Undo to plain text" notice after an automatic conversion. */
 markdownPasteNotice?:boolean;
 /** Rich V6 image layout: below this viewport width (CSS px, default 480; 0 never) wrapped and inline images show as blocks. */
 imageLayoutBreakpoint?:number;
 /** Delivered once per accepted automatic conversion, after `onInterchange`. */
 onMarkdownPaste?:(event:RichMarkdownPasteEvent)=>void;
 onFiles?:(files:readonly File[],position:FlowPosition)=>void|Promise<void>;
 /**
  * Opt-in decoupled layout: the standard toolbar is mounted into this host element instead of the editor root
  * (see `mountToolbar`). Validated before the root changes; docs/EDITOR_SHELL.md.
  */
 toolbarContainer?:HTMLElement;
 /** A document-aware asset host must retain this guard and submit one whole-document rich paste. */
 onDocumentFiles?:(files:readonly File[],revision:string)=>void|Promise<void>;
 /**
  * One OS image (a pasted or dropped file, including a bare image/png clipboard item) while a whole image is selected:
  * the host admits it through its asset policy and replaces that image's asset (`replaceImageFile`), keeping its alt
  * text, size and caption. Absent, such a file is inserted after the image through `onFiles`, as before.
  */
 onImageFile?:(file:File,image:string,revision:string)=>void|Promise<void>;
 /**
  * "Insert paragraph before/after" buttons on the selected or hovered atom (image, table, rule, page break, table of
  * contents, HTML comment, embed, custom block), reachable by Tab while the atom is selected. Each runs
  * `insertParagraphAdjacent`. Off by default here; `@breditor/editor` turns it on for structural rich languages.
  */
 typeAround?:boolean;
 /**
  * A gap cursor beside atoms (docs/RICH_GAP_CURSOR.md): arrows on an atom stop between it and a neighbouring atom or
  * the flow's edge, a click there selects the gap, and typing or Enter there creates a paragraph. Off by default
  * here; `@breditor/editor` turns it on. Needs a structural rich language and `supportsGapCursor()`.
  */
 gapCursor?:boolean;
 /**
  * Opt-in font/size/color policy (docs/FONT_AND_COLOR_POLICY.md), validated strictly at mount.
  * - `execute`: every standard value a command **introduces** (not already present in the document or at the
  *   caret) is admitted before queueing. An adjusted value (clamped, snapped, nearest palette colour, default
  *   family) is rewritten; a rejected one throws `StandardInlineValueRejectedError` and nothing is applied.
  * - Paste and drop: every native rich fragment, including fragments converted by `clipboardInterchange` from
  *   HTML or Markdown and the `application/x-breditor-rich+json` type any page can write, is admitted run by run;
  *   adjusted values are rewritten and rejected formats dropped.
  * Notices go to `onValuePolicy` after the edit is applied.
  */
 valuePolicy?:StandardInlineValuePolicyV1;
 /**
  * Rich V6 slice 17: the General HTML host allowlist (a subset of the sealed element and attribute names), installed
  * on the owner at mount before any control reads it. Omitted keeps the owner's current policy (none by default, so
  * General HTML commands and pastes carrying General HTML are refused); stored documents always load.
  */
 generalHtml?:RichGeneralHtmlPolicy;
 /** Per-value `style-approximation`/`unsupported-style` notices (kind, source value, admitted value) for an applied edit. */
 onValuePolicy?:(notices:readonly StandardInlineValueNotice[])=>void;
}
export type RichDocumentEditorOptions=Omit<RichEditorOptions<"document-v1">,"core"|"selectionEditing"|"rangeEditing">&{core:RichDocumentCoreEditor;selectionEditing:"document-v1";rangeEditing?:"general-v1"};
/** The text an input event inserts. WebKit (iOS autocorrect, macOS spelling) sends insertReplacementText
 * with `data` null and the replacement in `dataTransfer`; reading `data` alone deletes the word. */
function inputText(event:InputEvent):string|null {
 if(event.data!==null||event.inputType!=="insertReplacementText")return event.data;
 return event.dataTransfer?.getData("text/plain")||null;
}
function sameSelection(a:RichDocumentSelection|null,b:RichDocumentSelection|null):boolean {
 if(a?.kind!==b?.kind)return false;if(!a||!b)return a===b;
 if(a.kind==="node"&&b.kind==="node")return a.block===b.block;
 if(a.kind==="document"&&b.kind==="document")return true;
 if(a.kind==="grid"&&b.kind==="grid")return a.anchor.table===b.anchor.table&&a.anchor.row===b.anchor.row&&a.anchor.column===b.anchor.column&&a.focus.table===b.focus.table&&a.focus.row===b.focus.row&&a.focus.column===b.focus.column;
 if(a.kind==="text"&&b.kind==="text")return a.anchor.block===b.anchor.block&&a.anchor.offset===b.anchor.offset&&a.anchor.affinity===b.anchor.affinity&&a.focus.block===b.focus.block&&a.focus.offset===b.focus.offset&&a.focus.affinity===b.focus.affinity;
 return false;
}
type Work={revision:string;focus:boolean;accepted?:((display:boolean)=>void)|undefined;completion?:RichSearchCompletion}&({command:RichCommand|DocumentIntent;search?:never;inputRule?:never;paragraph?:never;region?:never}|{command?:never;search:RichSearchIntent;inputRule?:never;paragraph?:never;region?:never}|{command?:never;search?:never;inputRule:MarkdownInputIntent;paragraph?:never;region?:never}|{command?:never;search?:never;inputRule?:never;paragraph:{right:string;newItem:string|null};region?:never}|{command?:never;search?:never;inputRule?:never;paragraph?:never;region:"next"|"previous"});
/** A paragraph with no text and no inline atoms: where the empty-line block menu may appear. */
const emptyParagraph=(node:{type:string;children:readonly {kind:string;text?:string}[]}|undefined):boolean=>node?.type==="breditor/paragraph"&&node.children.every(child=>child.kind==="text"&&!child.text);
type Composition=({block:string;original:string;revision:string;finishing:boolean;target?:Extract<RichSelection,{kind:"text"}>}|{document:true;revision:string;finishing:boolean}|{atom:true;revision:string;finishing:boolean}|{gap:true;revision:string;finishing:boolean})&{lastComposingKeyWasEscape?:boolean};
type LocalControl<P extends RichSelectionPolicy>=BorrowedControl<ToolbarControl<P>,LocalRichControlView<ActionContext<P>>>;
export class RichDomEditor<P extends RichSelectionPolicy="original"> {
 readonly surface:HTMLDivElement;
 readonly toolbar:HTMLDivElement;
 readonly status:HTMLParagraphElement;
 #root:HTMLElement;#options:RichEditorOptions<P>;#bookmarks=false;#ui:RichUiLocale;#model:RichModel<P>;#abort=new AbortController();#queue:Work[]=[];#busy=false;#disposed=false;#composition:Composition|undefined;
 readonly #plainText:PlainTextRender;
 readonly #whiteboards:WhiteboardEditors|undefined;
 #namespace:string;#footnotes=false;#htmlComments=false;#notes=false;#footnoteNotice:string|undefined;#counter=0n;#logicalSelection=false;#vertical:{plan:AtomArrowPlan;revision:string;timer:number}|undefined;#controls:LocalControl<P>[]=[];
 readonly #borrowed=new Set<LocalControl<P>>();
 readonly #selectionPolicy:P;readonly #document:RichDocumentCoreEditor|undefined;
 #general=false;
 readonly #interchange:RichClipboardInterchange|undefined;readonly #markdownPaste:MarkdownPasteSession;
 readonly #inputRules:boolean;readonly #inputRuleIds:readonly RichInputRuleId[]|null;readonly #typography:RichTypographyOptions|null;
 readonly #searchEvents=new RichSearchEvents();
 readonly #writingEvents=new RichWritingEvents();readonly #writingReads=new RichWritingReadRegistry();
 /** One native read per publication, shared by every writing consumer (panels, status bars, contents). */
 #writingMemo:RichWritingToolsRead|undefined;
 readonly #placeholder:RichPlaceholderPresentation|undefined;
 #typeAround:RichTypeAround|undefined;
 #gap:RichGapCursorPainter|undefined;
 #gapAnnounced="";
 #layout:RichToolbarLayoutView|undefined;
 #flatToolbar:ReturnType<typeof wireFlatRichToolbar>|undefined;
 #external:RichExternalToolbar|undefined;
 readonly #valuePolicy:StandardInlineValuePolicyV1|null;
 readonly #starterTemplate:{control:ToolbarControl<P>;input:(id:string|undefined)=>ClipboardInput|undefined}|undefined;
 constructor(root:HTMLElement,options:RichEditorOptions<P>&(P extends "document-v1"?RichDocumentEditorOptions:unknown)){
  const policy=options.selectionEditing??"original";
  if(policy!=="original"&&policy!=="document-v1")throw new TypeError("Expected selectionEditing original or document-v1");
  if((options.core.selectionPolicy?.()??"original")!==policy)throw Error("DOM selection policy must match its explicitly selected native owner");
  this.#selectionPolicy=policy as P;this.#document=policy==="document-v1"?requireDocumentBrowserCore(options.core):undefined;
  this.#valuePolicy=options.valuePolicy===undefined?null:createStandardInlineValuePolicyV1(options.valuePolicy);
  if(options.onValuePolicy!==undefined&&typeof options.onValuePolicy!=="function")throw new TypeError("onValuePolicy must be a function");
  this.#interchange=requireClipboardInterchange(options.clipboardInterchange,options.core);
  const markdownPaste=requireMarkdownPaste(options.markdownPaste,this.#interchange,options.markdownPasteNotice);
  this.#inputRuleIds=requireInputRules(options.inputRules,options.core);this.#typography=inputRuleTypography(options.inputRules);this.#inputRules=this.#inputRuleIds!==null;
  const placeholder=prepareRichPlaceholder(options.placeholder,options.core);
  if(options.rangeEditing!==undefined&&options.rangeEditing!=="original"&&options.rangeEditing!=="general-v1")throw new TypeError("Expected rangeEditing original or general-v1");
  if(this.#document&&options.rangeEditing==="original")throw Error("Document selection requires native general-range browser routing");
  this.#general=!!this.#document||options.rangeEditing==="general-v1";
  if(this.#general&&options.core.supportsGeneralRanges?.()!==true)throw Error("Use a matching native general-range owner");
  this.#root=root;this.#options=options;if(options.generalHtml!==undefined){if(options.core.supportsGeneralHtml?.()!==true||!options.core.setGeneralHtmlPolicy)throw Error("generalHtml requires a matching rich V6 owner with General HTML Support");options.core.setGeneralHtmlPolicy(options.generalHtml);}this.#model=this.#read();this.#namespace=`br:${randomUuid()}`;this.#footnotes=options.inlinePresentation!==undefined&&richInlinePresentationHasFootnotes(options.inlinePresentation);this.#htmlComments=(options.core as {supportsHtmlComments?():boolean}).supportsHtmlComments?.()===true;this.#notes=options.core.supportsNotes?.()===true;this.#logicalSelection=this.#logical();
  requireRenderOptions(this.#model,options);
  if(this.#model.view.historyGrouping==="typing-v1"&&(options.core.supportsTypingHistory?.()!==true||!options.core.closeTypingGroup))throw Error("Use matching native natural typing history");
  const starter=prepareRichStarterTemplates(options.starterTemplates,options.core),toolbar=options.toolbar??defaultToolbarFor<P>();
  this.#starterTemplate=starter&&{control:{...starter.control,owner:options.core,command:()=>null},input:starter.input};
  const admitted=this.#starterTemplate?[...toolbar,this.#starterTemplate.control]:toolbar,seen=new Set<string>();
  for(const control of admitted)if(control.owner!==undefined&&control.owner!==options.core)throw Error("Toolbar control belongs to a different Rust owner");
  const ui=resolveRichUi(options.ui);ui.checkControls(admitted);this.#ui=ui;
  for(const control of admitted){if(seen.has(control.id))throw Error(`Duplicate rich toolbar control identity ${JSON.stringify(control.id)}`);seen.add(control.id);}
  admitRichControlShortcuts(admitted);
  const layout=planRichCoordinatorToolbar(options.toolbarLayout,options.compactToolbar,[...seen]);
  if(options.toolbarContainer!==undefined)checkRichToolbarContainer(options.toolbarContainer,root);
  const document=root.ownerDocument;this.surface=document.createElement("div");this.surface.className="breditor-rich-surface";this.surface.contentEditable="true";this.surface.setAttribute("role","textbox");this.surface.setAttribute("aria-multiline","true");this.surface.setAttribute("aria-label",options.label??ui.text("richEditorLabel"));
  this.#plainText=new PlainTextRender(this.surface);
  this.#whiteboards=options.core.supportsWhiteboards?.()===true?
   new WhiteboardEditors(document,randomUuid().slice(0,8),()=>this.#allocate("whiteboard-object"),
    command=>{this.execute(command,false);},error=>this.#report(error)):undefined;
  this.toolbar=document.createElement("div");this.toolbar.className="breditor-rich-toolbar";this.toolbar.setAttribute("role","toolbar");this.toolbar.setAttribute("aria-label",ui.text("richToolbarLabel"));ui.applyChrome(this.toolbar);
  // A host that supplies no controls gets no toolbar: an empty labelled toolbar is announced but has nothing to reach.
  if(admitted.length===0){this.toolbar.removeAttribute("role");this.toolbar.removeAttribute("aria-label");this.toolbar.hidden=true;}
  this.status=document.createElement("p");this.status.className="breditor-rich-status";this.status.setAttribute("role","status");ui.applyChrome(this.status);
  this.#markdownPaste=new MarkdownPasteSession(markdownPaste,{ui,anchor:this.status,notice:options.markdownPasteNotice===true,onEvent:event=>this.#options.onMarkdownPaste?.(event),report:error=>this.#report(error),signal:this.#abort.signal});
  this.#placeholder=placeholder?new RichPlaceholderPresentation(this.surface,placeholder.label):undefined;
  const style=createRichStyleElement(document,styles+standardInlineStylesV1+toolbarControlStyles+structuralBlockStylesV2+(options.scrollableTables?richTableScrollStyles:"")+richPageBreakStyles+richTableOfContentsStyles+richHtmlCommentStyles+richGeneralHtmlStyles+richNoteStyles+richEmbedStyles+(options.core.supportsCrossReferences?.()===true?crossReferenceStyles:"")+richCustomBlockStyles+(this.#whiteboards?whiteboardEditorStyles:"")+richBookmarkStyles+richLegalListStyles+richTablePresentationStyles+richImageLayoutStylesFor(options.imageLayoutBreakpoint)+richImageReferenceStyles+richLayoutTableStyles+(this.#document?documentSelectionStyles:"")+(placeholder?richPlaceholderStyles:"")+(options.inlinePresentation&&richInlinePresentationHasRuby(options.inlinePresentation)?richRubyStyles:"")+(options.inlinePresentation&&richInlinePresentationHasFootnotes(options.inlinePresentation)?richFootnoteStyles:"")+(options.mentionPresentation?richMentionScopedDisplayStyles:"")+(layout?richToolbarLayoutStyles:""));root.dataset["breditorRich"]="";root.replaceChildren(style,this.toolbar,this.#placeholder?.container??this.surface,this.status);this.#markdownPaste.mount();
  if(options.typeAround===true&&isStructuralRichLanguage(options.core.richLanguageVersion?.())&&options.core.supportsFlowNavigation?.()===true)this.#typeAround=mountRichTypeAround({surface:this.surface,ui,model:()=>this.#disposed?null:this.#model,writable:()=>!this.#disposed&&!this.#busy&&!this.#composition&&this.#model.view.readOnly!==true,insert:(block,side)=>this.#insertAround(block,side)});this.#markdownPaste.mount();
  if(options.gapCursor===true&&isStructuralRichLanguage(options.core.richLanguageVersion?.())&&options.core.supportsGapCursor?.()===true){
   this.#gap=mountRichGapCursor(this.surface);
   // A primary click in the band between an atom and its neighbour (or the flow's edge) selects that gap.
   this.surface.addEventListener("mousedown",event=>{
    if(this.#disposed||event.button!==0||event.shiftKey||event.detail>1||this.#composition)return;
    const gap=proposeGapAt(this.surface,this.#model,event.clientX,event.clientY);if(!gap)return;
    event.preventDefault();this.surface.focus({preventScroll:true});this.#attempt(()=>{this.execute({kind:"setSelection",selection:gap},false);});
   },{signal:this.#abort.signal});
  }
  if(layout){
   const byId=new Map(admitted.map(control=>[control.id,control] as const));
   this.#layout=arrangeRichToolbar({toolbar:this.toolbar,plan:layout,ui,signal:this.#abort.signal,focusEditor:()=>this.focus(),mount:(container,id,hook)=>{const control=byId.get(id)!,view=this.#mountControl(container,control,this.#abort.signal,hook);this.#controls.push({control,view});return view;}});
   const order=[...seen];this.#controls.sort((a,b)=>order.indexOf(a.control.id)-order.indexOf(b.control.id));
  }else if(admitted.length){
   for(const control of admitted){const view=this.#mountControl(this.toolbar,control,this.#abort.signal);this.#controls.push({control,view});}
   this.#flatToolbar=wireFlatRichToolbar(this.toolbar,this.#abort.signal);
  }
  this.#bookmarks=options.core.supportsBookmarks?.()===true;
  this.#render();this.#refreshControls();this.#layout?.arrange();
  if(this.#placeholder){this.#placeholder.update(placeholder!.empty&&this.#model.view.readOnly!==true);this.#writingEvents.subscribe(()=>this.#refreshPlaceholder());}
  if(this.#model.view.readOnly===true)this.status.textContent=ui.text("richStatusReadOnly",{revision:this.#model.view.revision});
  this.surface.addEventListener("beforeinput",event=>{this.#input(event as InputEvent);if(!this.#composition&&!(event as InputEvent).isComposing)revealCaretAfterInput(this.surface,this.toolbar);},{signal:this.#abort.signal});
  this.surface.addEventListener("input",()=>{if(!this.#composition)this.#reconcile();},{signal:this.#abort.signal});
  // V6 contents block: Enter on a selected block reaches its entries; arrows, Enter and Escape work inside them.
  this.surface.addEventListener("keydown",event=>{const s=this.#model.view.selection;if(contentsKey(this.surface,event,s?.kind==="node"?s.block:undefined))event.stopImmediatePropagation();},{capture:true,signal:this.#abort.signal});
  this.surface.addEventListener("keydown",event=>this.#key(event),{signal:this.#abort.signal});
  if(this.#markdownPaste.enabled){this.surface.addEventListener("keyup",event=>this.#markdownPaste.keyup(event),{signal:this.#abort.signal});this.surface.addEventListener("blur",()=>this.#markdownPaste.blur(),{signal:this.#abort.signal});}
  mountRichPick(this.surface,event=>this.#pick(event),this.#abort.signal);
  revealCaretAfterKeyboard(this.surface,this.toolbar,()=>!this.#disposed&&!this.#busy&&!this.#composition,this.#abort.signal);
  this.surface.addEventListener("click",event=>{
   if(event.detail===0&&(event.target as Element).closest("button[data-select-cell],button[data-select-node]"))this.#pick(event);
  },{signal:this.#abort.signal});
  this.surface.addEventListener("blur",()=>this.#boundary(),{capture:true,signal:this.#abort.signal});
  this.toolbar.addEventListener("pointerdown",()=>this.#boundary(),{capture:true,signal:this.#abort.signal});
  this.toolbar.addEventListener("focusin",()=>this.#boundary(),{capture:true,signal:this.#abort.signal});
  this.surface.addEventListener("click",event=>this.#taskCheck(event),{signal:this.#abort.signal});
  // V4 image links are inert while editing: activation never navigates the editable surface.
  for(const type of ["click","auxclick"])this.surface.addEventListener(type,event=>this.#inertImageLink(event),{capture:true,signal:this.#abort.signal});
  // V6 contents block: an entry scrolls to its heading and puts the caret there (no authoring).
  this.surface.addEventListener("click",event=>{const block=contentsTarget(this.surface,event);if(block===undefined)return;event.preventDefault();event.stopPropagation();
   this.surface.querySelector<HTMLElement>(`[data-rich-text="${CSS.escape(block)}"]`)?.scrollIntoView({block:"start"});
   if(this.#model.nodes.has(block))this.#attempt(()=>this.execute({kind:"setSelection",selection:{kind:"text",anchor:{block,offset:"0",affinity:"after"},focus:{block,offset:"0",affinity:"after"}}}));},{capture:true,signal:this.#abort.signal});
  if(this.#bookmarks)for(const type of ["click","auxclick"])this.surface.addEventListener(type,event=>this.#internalLink(event),{capture:true,signal:this.#abort.signal});
  // V4 sections never toggle natively while editing: a summary click only places the caret,
  // and any browser-initiated toggle (find-in-page, fragment reveal) is reverted to document state.
  this.surface.addEventListener("click",event=>this.#inertSummary(event),{capture:true,signal:this.#abort.signal});
  this.surface.addEventListener("toggle",event=>this.#restoreDetails(event),{capture:true,signal:this.#abort.signal});
  this.surface.addEventListener("copy",event=>this.#copy(event,false),{signal:this.#abort.signal});
  this.surface.addEventListener("cut",event=>this.#copy(event,true),{signal:this.#abort.signal});
  this.surface.addEventListener("paste",event=>this.#paste(event),{signal:this.#abort.signal});
  // Native inline drag-and-drop; file drops keep the file path, foreign drops use the paste path.
  mountRichTextDragPort({surface:this.surface,anchor:this.status,signal:this.#abort.signal,
   model:()=>this.#model,state:()=>({busy:this.#busy,composing:!!this.#composition}),
   copy:data=>{this.#sync();return this.#transfer(data)!==null;},
   closeTypingGroup:()=>this.#boundary(),
   crossContainerMoves:()=>this.#options.core.generalTextDropVersion?.()==="2",
   drop:(drop,revision)=>this.#attempt(()=>{this.execute(isRichMultiBlockTextDrop(drop)
    ?{kind:"dropGeneralText",data:{source:drop.source,target:drop.target,effect:drop.effect,allocation:{prefix:this.#allocate("drag"),replica:"1",counter:String(this.#counter++),lamport:revision},right:this.#allocate("p")}}
    :{kind:"dropText",data:{source:drop.source,target:drop.target,effect:drop.effect}},true,revision);}),
   paste:(data,target)=>{this.#boundary();let changed=false;this.#attempt(()=>{this.execute({kind:"setSelection",selection:"kind" in target?target:{kind:"text",anchor:target,focus:target}});const before=this.#options.core.view().documentJson;this.#pasteTransfer(data);changed=this.#options.core.view().documentJson!==before;});return changed;},
   removeDragSource:(source,documentJson)=>{let removed=false;this.#boundary();this.#attempt(()=>{
    // Another editor on the page accepted this drag as a move. Remove exactly the dragged range, and only when
    // nothing has changed this document since the drag began (otherwise the drop stays a copy).
    if(this.#options.core.view().documentJson!==documentJson||this.#model.view.readOnly===true)return;
    // Keep focus in the target the user dropped into; a queued selection would leave a stale model, so stay a copy.
    if(this.execute({kind:"setSelection",selection:source},false)==="queued")return;
    const model=this.#model,context={...this.#context(),model},multi=source.anchor.block!==source.focus.block;
    const command:RichCommand|DocumentIntent|null=this.#general&&multi?{kind:"replaceGeneralRangePlainText",data:{selection:source,text:"",prefix:this.#allocate("range")}}:deleteSelection(context);
    if(!command)return;
    this.#executeIntent(command,false,model.view.revision);removed=this.#options.core.view().documentJson!==documentJson;});return removed;},
   gapAt:(x,y)=>this.#gap?proposeGapAt(this.surface,this.#model,x,y):null,
   showGap:gap=>this.#gap?.preview(this.#model,gap),
   dropAtGap:(source,gap,effect,revision)=>this.#attempt(()=>{this.execute({kind:"dropTextAtGap",data:{source,position:{parent:gap.parent,before:gap.before},effect,allocation:{prefix:this.#allocate("drag"),replica:"1",counter:String(this.#counter++),lamport:revision}}},true,revision);}),
   files:(files,gap)=>{if(gap){let selected=false;this.#attempt(()=>{this.execute({kind:"setSelection",selection:gap},false);selected=this.#model.view.selection?.kind==="gap";});if(!selected)return;}this.#files(files);}});
  this.surface.addEventListener("compositionstart",()=>this.#startComposition(),{signal:this.#abort.signal});
  this.surface.addEventListener("compositionend",event=>this.#endComposition(event.data),{signal:this.#abort.signal});
  document.addEventListener("selectionchange",()=>{if(!this.#busy&&!this.#composition)this.#attempt(()=>this.#sync());},{signal:this.#abort.signal});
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
  const mounted:RichExternalToolbar=attachRichExternalToolbar({root:this.#root,surface:this.surface,toolbar:this.toolbar,attribute:"breditorRich",ui:this.#ui,editor:this.#abort.signal,container,anchor:()=>this.#placeholder?.container??this.surface,focusEditor:()=>{if(!this.#disposed)this.focus();},onDispose:()=>{if(this.#external===mounted)this.#external=undefined;this.#layout?.arrange();},layoutStop:()=>this.#layout?.stop()??this.#flatToolbar?.stop()});
  const style=this.#root.querySelector<HTMLStyleElement>(":scope>style");if(style&&!style.textContent?.includes(richExternalToolbarStyles))style.textContent+=richExternalToolbarStyles;
  // A new container has a new width: re-split the overflow now rather than waiting for a ResizeObserver frame.
  this.#external=mounted;this.#layout?.arrange();return mounted;
 }
 /** The current external toolbar mount (including one made by the `toolbarContainer` option), or null. */
 externalToolbar():RichExternalToolbar|null{return this.#external??null;}
 #live():void {if(this.#disposed)throw Error("The rich DOM editor is disposed");}
 #allocate=(kind:string):string=>`${this.#namespace}:${kind}:${this.#counter++}`;
 #read():RichModel<P>{return presentationModel<P>(this.#options.core.view(),this.#selectionPolicy,this.#model);}
 #logical():boolean {return ["grid","node","document"].includes(this.#model.view.selection?.kind??"");}
 #context():ActionContext<P>{return {core:this.#options.core,model:this.#model,...(this.#general?{rangeEditing:"general-v1"}:{}),allocate:this.#allocate,stamp:()=>({replica:"1",counter:String(this.#counter++),lamport:this.#model.view.revision})};}
 #attempt(work:()=>void):void {try{work();}catch(error){this.#report(error);this.#reconcile();}}
 #report(error:unknown):void {this.status.textContent=this.#ui.describe(error,this.#ui.text("richOperationFailed"));try{this.#options.onError?.(error);}catch{/* A host callback cannot rewind committed content. */}}
 #mountControl(container:HTMLElement,control:ToolbarControl<P>,signal:AbortSignal,layout?:{reveal():void}):LocalRichControlView<ActionContext<P>>{
  return mountToolbarControlWithSnapshot(container,control,{prefix:"rich",...(layout?{layout}:{}),ui:this.#ui,surface:this.surface,signal,sync:()=>this.#sync(),stamp:()=>snapshotToolbarView(this.#options.core.view()),attempt:work=>this.#attempt(work),focus:()=>this.focus(),run:(value,fields)=>{
   const starter=this.#starterTemplate;
   if(starter&&control===starter.control){const input=starter.input(fields?.["template"]);if(input)this.#pasteInput(()=>input,true);return;}
   const command=control.command(this.#context(),value,fields);if(command)this.execute(command);
  }});
 }
 /** Context UI port: the same admitted control, widget, gating and command path, in another presentation. */
 contextUiState():RichContextUiHostState{const view=this.#model.view,selection=contextSelectionKind(view.selection);return Object.freeze({revision:view.revision,closed:this.#disposed,busy:this.#busy,composing:!!this.#composition,readOnly:view.readOnly===true,selection,emptyParagraph:selection==="caret"&&emptyParagraph(this.#model.nodes.get((view.selection as Extract<RichSelection,{kind:"text"}>).focus.block))});}
 /** Editor shell port: the chords this coordinator's keydown routing owns, from the same controls and capabilities. */
 contextShortcuts():readonly RichShortcutEntry[]{
  const core=this.#options.core,structural=isStructuralRichLanguage(core.richLanguageVersion?.());
  return richCoordinatorShortcuts({ui:this.#ui,controls:this.#controls.map(entry=>entry.control),structural,selectionFormatting:core.supportsSelectionFormatting?.()===true&&!!this.#options.inlinePresentation,flowNavigation:core.supportsFlowNavigation?.()===true,blockLayout:core.supportsBlockLayout?.()===true,pastePlain:this.#markdownPaste.enabled});
 }
 subscribeContextUi(listener:()=>void):()=>void{this.#live();return this.#writingEvents.subscribe(listener);}
 /** The validated chrome catalog; opt-in tools read their strings and chrome direction from it. */
 uiLocale():RichUiLocale{return this.#ui;}
 contextControlIds():readonly string[]{return Object.freeze(this.#controls.map(entry=>entry.control.id));}
 mountContextControl(container:HTMLElement,id:string,signal:AbortSignal):RichContextControlView{
  this.#live();const entry=this.#controls.find(item=>item.control.id===id);if(!entry)throw Error(`Toolbar control ${id} is not admitted by this editor`);
  return borrowContextControl({surface:this.surface,editor:this.#abort.signal,container,signal,mount:abort=>this.#mountControl(container,entry.control,abort),boundary:()=>this.#boundary(),borrowed:this.#borrowed,control:entry.control,refresh:item=>this.#refreshControls(item)});
 }
 #refreshControls(only?:LocalControl<P>):void {
  // Bind drafts to the admitted view that populated the controls.
  const context=this.#context(),stamp=snapshotToolbarView(context.model.view);for(const {control,view} of only?[only]:[...this.#controls,...this.#borrowed])view.refresh(context,control.enabled(context)&&(this.#model.view.readOnly!==true&&this.#model.view.restricted?.selectionEditable!==false||control.readOnlySafe===true),stamp);
  this.#layout?.update();this.#flatToolbar?.update();this.#typeAround?.refresh();
  if(this.#gap){
   this.#gap.paint(this.#model);const s=this.#model.view.selection,key=isGapSelection(s)?JSON.stringify(s):"";
   if(key&&key!==this.#gapAnnounced&&isGapSelection(s))this.status.textContent=gapAnnouncement(this.#model,s,this.#ui);
   this.#gapAnnounced=key;
  }
 }
 /** Run a gap intent (gap_routing.ts) as its native command. */
 #runGap(intent:RichGapIntent):void {
  if(intent.kind==="navigate")this.execute({kind:"navigateFlowWithGaps",data:{movement:intent.movement}});
  else if(intent.kind==="select")this.execute({kind:"selectGapNeighbour",data:{movement:intent.movement}});
  else{const paragraph=this.#allocate("p");
   // Typing-v1: the paragraph and the typed run are one Undo step with the typing that follows (as ordinary typing).
   this.execute(intent.text&&this.#model.view.historyGrouping==="typing-v1"?{kind:"insertTypingTextAtGap",data:{paragraph,text:intent.text,clockMs:this.#clock()}}:{kind:"insertTextAtGap",data:{paragraph,text:intent.text}});}
 }
 /** A type-around button: select its atom if needed, then insert the paragraph beside it with the caret in it. */
 #insertAround(block:string,side:"before"|"after"):void {
  this.#attempt(()=>{
   this.#sync();const s=this.#model.view.selection;
   if(s?.kind!=="node"||s.block!==block)this.execute({kind:"setSelection",selection:{kind:"node",block}},true);
   if(selectedFlowAtom(this.#model))this.execute({kind:"insertParagraphAdjacent",data:{paragraph:this.#context().allocate("p"),side}},true);
  });
 }
 /** Toolbar layout presentation state (open popup, overflowed items, aggregated group state, compact); null when the toolbar is flat (`compactToolbar: false` without `toolbarLayout`, or no controls). */
 toolbarLayoutState():RichToolbarLayoutState|null{return this.#layout?.state()??null;}
 #render(previous?:RichModel<P>):void {
  const options=this.#renderOptions(),model=this.#model,document=this.surface.ownerDocument;
  if(previous&&this.#plainText.update(previous,model,(run,links)=>renderTextRun(document,run,options,links&&options.bookmarks===true?new Set(bookmarkNames(model.root)):undefined,new Set())))return;
  const crossReferences=this.supportsCrossReferences();
  if(this.#whiteboards&&this.#model.view.readOnly!==true){
   this.#whiteboards.render(board=>render(this.surface,this.#model,options,board,crossReferences));
  }else{
   this.#whiteboards?.clear();
   render(this.surface,this.#model,options,undefined,crossReferences);
  }
  this.#plainText.observe(this.#model,options);
 }
 #reconcile():void {if(this.#disposed||this.#composition)return;this.#model=this.#read();this.#logicalSelection=this.#logical();this.#render();restoreDocumentNative(this.surface,this.#model.view.selection,this.#model);this.#refreshControls();}
 #sync():void {
  if(this.#composition||this.#busy||this.#logicalSelection||this.#vertical)return;
  // Rendering while a host control owns focus can leave a collapsed browser
  // range in this surface. It is not an intentional editor selection change.
  const active=this.surface.ownerDocument.activeElement;
  if(inWhiteboardEditor(active)||active!==this.surface&&(!active||!this.surface.contains(active)))return;
  if(this.#document&&nativeSelectsDocument(this.surface)){this.#executeIntent({kind:"selectDocument"},false);return;}
  const selection=readNative(this.surface,this.#model,this.#general?"general-v1":"original");
  if(selection&&!sameSelection(selection,this.#model.view.selection))this.execute({kind:"setSelection",selection},false);
 }
 #captureMarkdownInput(event:InputEvent):MarkdownInputSource|null {
  if(!this.#inputRules||event.inputType!=="insertText"||!isPlainInputScalar(event.data??"")||this.#logicalSelection)return null;
  const ranges=event.getTargetRanges?.()??[];if(ranges.length>1)return null;
  const target=ranges[0]?readTarget(this.surface,ranges[0]):null;if(ranges.length&&!target)return null;
  const active=this.surface.ownerDocument.activeElement,owned=active===this.surface||!!active&&this.surface.contains(active);
  if(this.#document&&owned&&nativeSelectsDocument(this.surface))return null;
  const native=readNative(this.surface,this.#model,this.#general?"general-v1":"original"),selection=native??this.#model.view.selection;
  if(selection?.kind!=="text"||target&&!isCurrentCaretTarget(selection,target))return null;
  const willSync=!this.#busy&&owned&&native!==null&&!sameSelection(native,this.#model.view.selection);
  return captureMarkdownInputSource(this.#model.view.revision,selection,willSync);
 }
 #typeMarkdown(source:MarkdownInputSource,text:string):void {
  this.#live();if((this.#searchEvents.notifying||this.#writingEvents.notifying))throw Error("Read notifications cannot publish reentrantly");
  const view=this.#options.core.view();checkMarkdownInputSource(view,source);
  if(this.#queue.length>=128)throw Error("Rich editor command queue is full");
  const inputRule=Object.freeze({text,namespace:this.#allocate("rule"),...(view.historyGrouping==="typing-v1"?{clockMs:this.#clock()}:{} ),...(needsInputRuleSets(this.#inputRuleIds)?{rules:this.#inputRuleIds!,...(this.#typography?{typography:this.#typography}:{})}:{})});
  this.#queue.push({inputRule,revision:source.revision,focus:true});this.#drain();
 }
 /** `autolink-v1` Enter: only a plain caret split takes the exclusive native split-and-link call. */
 #autolinkParagraph(command:RichCommand,target:Extract<RichSelection,{kind:"text"}>|null):boolean {
  if(!this.#inputRuleIds?.includes("autolink-v1")||command.kind!=="insertParagraph"||this.#logicalSelection)return false;
  const selection=this.#model.view.selection;
  if(selection?.kind!=="text"||selection.anchor.block!==selection.focus.block||selection.anchor.offset!==selection.focus.offset||target&&!isCurrentCaretTarget(selection,target))return false;
  this.#live();if((this.#searchEvents.notifying||this.#writingEvents.notifying))throw Error("Read notifications cannot publish reentrantly");
  if(this.#queue.length>=128)throw Error("Rich editor command queue is full");
  this.#queue.push({paragraph:{right:command.data.right,newItem:command.data.newItem},revision:this.#model.view.revision,focus:true});this.#drain();
  return true;
 }
 /**
  * `markdown-v1` code Enter: a collapsed code caret retains one line feed through the exclusive
  * native call, which alone decides the conventional exit. Shift+Enter and ranges stay ordinary.
  */
 #codeEnter(command:RichCommand,target:Extract<RichSelection,{kind:"text"}>|null):boolean {
  if(!this.#inputRuleIds?.includes("markdown-v1")||command.kind!=="insertHardBreak"||this.#logicalSelection)return false;
  const selection=this.#model.view.selection;
  if(selection?.kind!=="text"||selection.anchor.block!==selection.focus.block||selection.anchor.offset!==selection.focus.offset||this.#model.nodes.get(selection.focus.block)?.type!=="breditor/code-block"||target&&!isCurrentCaretTarget(selection,target))return false;
  this.#live();if((this.#searchEvents.notifying||this.#writingEvents.notifying))throw Error("Read notifications cannot publish reentrantly");
  if(this.#queue.length>=128)throw Error("Rich editor command queue is full");
  const inputRule=Object.freeze({text:"\n",namespace:this.#allocate("rule"),...(needsInputRuleSets(this.#inputRuleIds)?{rules:this.#inputRuleIds!,...(this.#typography?{typography:this.#typography}:{})}:{})});
  this.#queue.push({inputRule,revision:this.#model.view.revision,focus:true});this.#drain();
  return true;
 }
 #inputRuleRefused():void {
  if(this.#disposed)return;this.status.textContent=this.#ui.text("inputRuleRefused");
  try{this.#options.onInputRuleRefused?.();}catch(error){this.#report(error);}
 }
 /** Commands prepared by asynchronous hosts should pass their observed revision. */
 execute(command:RichCommand,focus=true,expectedRevision=this.#model.view.revision):RichCommandOutcome|"queued" {
  if(isDocumentIntent(command))throw Error("Use the named document-selection DOM methods, not the original execute protocol");
  // V6: inserting a document title needs a fresh identity; allocate one when the host omits it.
  if(command.kind==="setDocumentTitle"&&command.data.block===undefined&&command.data.text!==null)command={kind:"setDocumentTitle",data:{text:command.data.text,block:this.#allocate("title")}};
  if(!this.#valuePolicy)return this.#executeIntent(command,focus,expectedRevision);
  // Admission always runs on the decoded command; existing values are read only if a literal needs them.
  const guarded=applyStandardInlineValuePolicyToCommand(this.#valuePolicy,command,this.#carriedValues());
  return this.#executeIntent(guarded.command,focus,expectedRevision,guarded.notices.length?()=>this.#valuePolicyNotices(guarded.notices):undefined);
 }
 /**
  * Lazy exemption test for one execute. A `kind:value` is carried over without admission only when the change
  * that carries it acts on text that already has it everywhere it acts:
  * - with explicit `targets`, every target range must contain a run with that value;
  * - with the command's own `data.selection` (`replaceGeneralRangeText`), every run of that selection must have it
  *   (the editor's current selection and caret formats do not count);
  * - without targets, the caret formats or the current selection (the whole document under a document
  *   selection) must contain it.
  * Values copied from elsewhere (format painting another range, or adding an unrelated target) are admitted
  * like new ones. Nothing is read unless a literal would otherwise be adjusted or refused.
  */
 #carriedValues():StandardInlineValueCarried{
  const core=this.#options.core;
  return standardInlineCarriedValues(this.#model,core.caretFormats?()=>core.caretFormats!():undefined);
 }
 #valuePolicyNotices(notices:readonly StandardInlineValueNotice[]):void{if(!notices.length||this.#disposed)return;try{this.#options.onValuePolicy?.(notices);}catch(error){this.#report(error);}}
 /** Explicit extended scope entry point; original execute remains closed. */
 selectDocument(this:RichDomEditor<"document-v1">,expectedRevision=this.#model.view.revision):RichCommandOutcome|"queued" {
  return this.#executeIntent({kind:"selectDocument"},true,expectedRevision);
 }
 /** Apply host-supplied text with a literal default, through the native paste transaction. */
 pasteText(source:string,intent:RichTextPasteIntent="literal"):void {
  this.#live();if(this.#model.view.readOnly===true||this.#composition)return;
  this.#boundary();this.#attempt(()=>this.#pasteInput(grid=>readClipboardText(source,this.#interchange,grid,intent)));
 }
 pasteDocumentClipboard(this:RichDomEditor<"document-v1">,clipboardJson:string,expectedRevision=this.#model.view.revision):RichCommandOutcome|"queued" {
  // The source view applies through here: its fragment is admitted like any other paste.
  let notices:readonly StandardInlineValueNotice[]=[];
  if(this.#valuePolicy){const admitted=admitStandardInlineClipboard(this.#valuePolicy,clipboardJson);clipboardJson=admitted.clipboardJson;notices=admitted.notices;}
  return this.#executeIntent({kind:"pasteDocumentClipboard",clipboardJson,prefix:this.#allocate("paste")},true,expectedRevision,notices.length?()=>this.#valuePolicyNotices(notices):undefined);
 }
 replaceDocumentPlainText(this:RichDomEditor<"document-v1">,text:string,expectedRevision=this.#model.view.revision):RichCommandOutcome|"queued" {
  return this.#executeIntent({kind:"replaceDocumentPlainText",paragraph:this.#allocate("p"),text},true,expectedRevision);
 }
 collapseDocumentSelection(this:RichDomEditor<"document-v1">,side:"before"|"after",expectedRevision=this.#model.view.revision):RichCommandOutcome|"queued" {
  return this.#executeIntent({kind:"collapseDocumentSelection",side},true,expectedRevision);
 }
 /** Opt-in HTML source port: the explicit interchange adapter plus one guarded whole-document rich paste. */
 documentSource():RichDocumentSourceHost{
  this.#live();const base={surface:this.surface,interchange:this.#interchange,state:()=>this.contextUiState(),subscribe:(listener:()=>void)=>this.subscribeContextUi(listener)};
  if(this.#document){const editor=this as unknown as RichDomEditor<"document-v1">;return createDocumentSourceHost({...base,core:this.#document,selectDocument:revision=>editor.selectDocument(revision),paste:(clipboardJson,revision)=>editor.pasteDocumentClipboard(clipboardJson,revision)});}
  // Original selection family: export the whole document without touching the selection, and apply
  // as one native whole-document replacement whose Undo restores the previous text/node/grid selection.
  const core=this.#options.core as RichCoreEditor<RichSelectionPolicy>;
  if(core.supportsDocumentReplace?.()!==true||typeof core.copyWholeDocument!=="function")throw Error("The source view requires a native owner with whole-document replacement");
  return createDocumentSourceHost({...base,core:{view:()=>core.view(),copyDocument:()=>core.copyWholeDocument!()},paste:(clipboardJson,revision)=>this.#replaceDocumentClipboard(clipboardJson,revision)});
 }
 #replaceDocumentClipboard(clipboardJson:string,expectedRevision:string):RichCommandOutcome|"queued" {
  let notices:readonly StandardInlineValueNotice[]=[];
  if(this.#valuePolicy){const admitted=admitStandardInlineClipboard(this.#valuePolicy,clipboardJson);clipboardJson=admitted.clipboardJson;notices=admitted.notices;}
  return this.#executeIntent({kind:"replaceDocumentClipboard",clipboardJson,prefix:this.#allocate("paste")},true,expectedRevision,notices.length?()=>this.#valuePolicyNotices(notices):undefined);
 }
 #executeIntent(command:RichCommand|DocumentIntent,focus=true,expectedRevision=this.#model.view.revision,accepted?:((display:boolean)=>void)):RichCommandOutcome|"queued" {
  this.#live();
  if((this.#searchEvents.notifying||this.#writingEvents.notifying))throw Error("Read notifications cannot publish reentrantly");
  if(this.#queue.length>=128)throw Error("Rich editor command queue is full");
  // Validate layout before the queue's detached JSON snapshot can turn nonfinite values into Clear.
  const intent=command.kind==="changeSelectionLayout"?{...command,data:JSON.parse(encodeBlockLayoutPatch(command.data))}:command.kind==="setListNumbering"?{...command,data:encodeListNumberingPatch(command.data)}:command.kind==="setBulletStyle"?{...command,data:encodeBulletStylePatch(command.data)}:command.kind==="setListItemValue"?{...command,data:encodeListItemValuePatch(command.data)}:command;
  this.#queue.push({command:JSON.parse(JSON.stringify(intent)) as RichCommand|DocumentIntent,revision:expectedRevision,focus,accepted});
  return this.#drain();
 }
 #drain():RichCommandOutcome|"queued" {
  if(this.#busy||this.#composition)return "queued";
  this.#busy=true;let first:RichCommandOutcome|undefined,drained=0;
  try {while(this.#queue.length){
   if(++drained>128){const error=Error("Rich editor callback command loop exceeded its bound");this.#cancelQueue(error);throw error;}
   const work=this.#queue.shift()!;
   let published=false,display=true,inputRuleOutcome:RichInputRuleOutcome|undefined;
   try {
    const active=this.surface.ownerDocument.activeElement;
    const ownedFocus=active===this.surface||!!active&&this.surface.contains(active)&&!inWhiteboardEditor(active);
    let outcome:RichCommandOutcome;const before=this.#model;
    if(work.inputRule){inputRuleOutcome=publishMarkdownInput(this.#options.core,work.inputRule,work.revision);outcome=inputRuleOutcome==="unchanged"?"unchanged":"content";}
    else if(work.paragraph){inputRuleOutcome=this.#options.core.insertParagraphWithAutolink!(work.paragraph,work.revision);outcome=inputRuleOutcome==="unchanged"?"unchanged":"content";}
    else if(work.region)outcome=this.#options.core.navigateRestrictedRegion!(work.region==="next",work.revision);
    else if(work.search)outcome=publishRichSearchIntent(this.#options.core,work.search,work.revision);
    else if(work.command!.kind==="replaceDocumentClipboard")outcome=publishDocumentReplace(this.#options.core as RichCoreEditor<RichSelectionPolicy>,work.command as Extract<DocumentIntent,{kind:"replaceDocumentClipboard"}>,work.revision);
    else if(isDocumentIntent(work.command)){if(!this.#document)throw Error("Use the explicit document-selection DOM owner");outcome=publishDocumentIntent(this.#document,work.command,work.revision);}else outcome=this.#options.core.execute(work.command,work.revision);
    published=true;first??=outcome;this.#model=this.#read();this.#logicalSelection=this.#logical();this.#markdownPaste.sync(this.#model.view.revision);
    if(outcome==="content"||outcome==="undo"||outcome==="redo")this.#render(before);else paintSelection(this.surface,this.#model);
    // An asynchronous focus:false edit must retain an already-owned caret after
    // replacing children, but must not steal focus from an outside host control.
    if(work.focus||ownedFocus){this.surface.focus({preventScroll:true});restoreDocumentNative(this.surface,this.#model.view.selection,this.#model);}
    this.#refreshControls();this.status.textContent=this.#ui.text(this.#model.view.readOnly===true?"richStatusReadOnlyOutcome":"richStatusOutcome",{outcome,revision:this.#model.view.revision});
    // Opt-in footnotes: a local edit that removed references says so (never blocks the edit).
    if(this.#footnotes&&outcome==="content"){const message=footnoteRemovalMessage(before.root,this.#model.root,this.#ui);this.#footnoteNotice=message;if(message)this.status.textContent=message;}
    // Rich V6 inline HTML comments: deleting an anchor deletes its comment, which is said too.
    if(this.#htmlComments&&outcome==="content"){const message=htmlCommentRemovalMessage(before.root,this.#model.root,this.#ui);if(message)this.status.textContent=this.#footnoteNotice?`${this.#footnoteNotice} ${message}`:message;}
    // Rich V6 notes: deleting a reference's anchor keeps its note, unreferenced; that is said.
    if(this.#notes&&outcome==="content"){const message=noteUnreferencedMessage(before.root,this.#model.root,this.#ui);if(message)this.status.textContent=message;}
    if(outcome!=="unchanged")this.#options.onChange?.(this.#options.core.view(),outcome);
   }catch(error){display=false;if(!published)work.completion?.reject(error);if(first===undefined)throw error;this.#report(error);}
   finally{if(published){work.completion?.resolve();work.accepted?.(display);if(inputRuleOutcome==="refused")this.#inputRuleRefused();}}
  }}finally{this.#busy=false;this.#notifySearch();}
  return first??"unchanged";
 }
 #notifySearch():void{this.#writingMemo=undefined;this.#searchEvents.emit(error=>this.#report(error));this.#writingEvents.emit(error=>this.#report(error));}
 #refreshPlaceholder():void {if(!this.#placeholder)return;this.#placeholder.update(false);if(this.#disposed||this.#busy||this.#composition||this.#model.view.readOnly===true)return;try{this.#placeholder.update(this.#options.core.placeholderEmpty!(this.#model.view.revision));}catch(error){this.#report(error);}}
 /** Live UI label only. The native prompt mode must have been admitted at startup. */
 setPlaceholderLabel(label:string|null):void{this.#live();if(!this.#placeholder)throw Error("Admit a native placeholder at startup before changing its label");this.#placeholder.setLabel(label);}
 supportsRetainedAssetReferences():boolean{this.#live();return this.#options.core.supportsRetainedAssetReferences?.()===true&&typeof this.#options.core.retainedAssetReferences==="function"&&typeof this.#options.core.checkRetainedAssetReferences==="function";}
 retainedAssetReferences(revision=this.#model.view.revision):import("./retained_asset_references_types.js").RichRetainedAssetReferencesRead{this.#live();if(this.#busy||this.#composition)throw Error("Asset reference reads wait for the current operation or composition");if(!this.supportsRetainedAssetReferences())throw Error("Use complete matching native retained asset reads");return this.#options.core.retainedAssetReferences!(revision);}
 checkRetainedAssetReferences(read:import("./retained_asset_references_types.js").RichRetainedAssetReferencesRead,revision=this.#model.view.revision):void{this.#live();if(this.#busy||this.#composition)throw Error("Asset reference checks wait for the current operation or composition");if(!this.supportsRetainedAssetReferences())throw Error("Use complete matching native retained asset reads");this.#options.core.checkRetainedAssetReferences!(read,revision);}
 writingState():RichWritingToolsHostState{const view=this.#model.view,closed=this.#disposed,core=this.#options.core;return Object.freeze({revision:view.revision,closed,busy:this.#busy,composing:!!this.#composition,available:!closed&&core.supportsWritingTools?.()===true&&typeof core.writingTools==="function",readOnly:view.readOnly===true});}
 subscribeWriting(listener:()=>void):()=>void{this.#live();return this.#writingEvents.subscribe(listener);}
 get fullscreenRoot():HTMLElement{return this.#root;}
 fullscreenState():import("./fullscreen_types.js").RichFullscreenHostState{return Object.freeze({revision:this.#model.view.revision,closed:this.#disposed,busy:this.#busy,composing:!!this.#composition});}
 subscribeFullscreen(listener:()=>void):()=>void{this.#live();return this.#writingEvents.subscribe(listener);}
 focusFullscreen(revision:string):void{this.#live();const state=this.fullscreenState();if(state.busy||state.composing||state.revision!==revision||this.#searchEvents.notifying||this.#writingEvents.notifying)throw Error("Fullscreen focus requires the exact idle publication outside composition or notifications");this.surface.focus({preventScroll:true});restoreDocumentNative(this.surface,this.#model.view.selection,this.#model);}
 readWritingTools(revision=this.#model.view.revision):RichWritingToolsRead{this.#live();const state=this.writingState();if(state.busy||state.composing)throw Error("Writing reads wait for the current operation or composition");if(!state.available)throw Error("Use complete matching native writing reads");const memo=this.#writingMemo;if(memo&&memo.revision===revision&&revision===this.#model.view.revision)return memo;const read=this.#writingReads.retain(this.#options.core.writingTools!(revision),revision);if(revision===this.#model.view.revision)this.#writingMemo=read;return read;}
 selectWritingHeading(read:RichWritingToolsRead,index:number,revision=read.revision):Promise<void>{return new Promise((resolve,reject)=>{try{this.#live();const state=this.writingState();if(state.busy||state.composing||this.#searchEvents.notifying||this.#writingEvents.notifying)throw Error("Writing navigation waits for the current operation, composition or read notification");const entry=this.#writingReads.heading(read,index,revision),point={block:entry.block,offset:"0",affinity:"after" as const};if(this.#queue.length>=128)throw Error("Rich editor command queue is full");this.#queue.push({command:{kind:"setSelection",selection:{kind:"text",anchor:point,focus:point}},revision,focus:true,completion:{resolve,reject}});this.#drain();}catch(error){reject(error);}});}
 #cancelQueue(error:unknown):void{const pending=this.#queue;this.#queue=[];for(const work of pending)work.completion?.reject(error);}
 #repeatWork(work:Work):void{if(this.#disposed){work.completion?.reject(Error("The rich DOM editor is disposed"));return;}if(this.#queue.length>=128){work.completion?.reject(Error("Rich editor command queue is full"));throw Error("Rich editor command queue is full");}this.#queue.push(work);this.#drain();}
 #searchAction(search:RichSearchIntent,revision:string):Promise<void>{return new Promise((resolve,reject)=>{try{this.#live();if((this.#searchEvents.notifying||this.#writingEvents.notifying))throw Error("Read notifications cannot publish reentrantly");if(this.#queue.length>=128)throw Error("Rich editor command queue is full");this.#queue.push({search,revision,focus:false,completion:{resolve,reject}});this.#drain();}catch(error){reject(error);}});}
 searchState():RichSearchHostState{const view=this.#model.view,closed=this.#disposed,available=!closed&&this.#options.core.supportsSearch?.()===true;return Object.freeze({revision:view.revision,closed,busy:this.#busy,composing:!!this.#composition,available,readOnly:view.readOnly===true,canReplace:available&&view.readOnly!==true});}
 subscribeSearch(listener:()=>void):()=>void{this.#live();return this.#searchEvents.subscribe(listener);}
 findText(query:RichSearchQuery,revision=this.#model.view.revision):RichSearchResults{this.#live();const core=this.#options.core;if(core.supportsSearch?.()!==true||!core.findText)throw Error("Use matching native search");return core.findText(query,revision);}
 checkSearchResults(results:RichSearchResults,revision=this.#model.view.revision):void{this.#live();const core=this.#options.core;if(!core.checkSearchResults)throw Error("Use matching native search");core.checkSearchResults(results,revision);}
 selectSearchMatch(results:RichSearchResults,index:string,revision=this.#model.view.revision):Promise<void>{return this.#searchAction({kind:"select",results,index},revision);}
 replaceSearchOne(results:RichSearchResults,index:string,replacement:RichSearchReplacement,revision=this.#model.view.revision):Promise<void>{const frozen=JSON.parse(JSON.stringify(replacement)) as RichSearchReplacement;return this.#searchAction({kind:"replaceOne",results,index,replacement:frozen},revision);}
 replaceSearchAll(results:RichSearchResults,replacement:RichSearchReplacement,revision=this.#model.view.revision):Promise<void>{const frozen=JSON.parse(JSON.stringify(replacement)) as RichSearchReplacement;return this.#searchAction({kind:"replaceAll",results,replacement:frozen},revision);}
 view():RichEditorView<P> {this.#live();return this.#options.core.view();}
 /** Whether the native owner runs `replaceTriggerThen` (a slash command as one Undo step). */
 supportsTriggerComposite():boolean{this.#live();return this.#options.core.supportsTriggerComposite?.()===true;}
 /** Whether the native owner is rich V6 with mention kinds and stored prefixes (mention feeds are then prefixed). */
 crossReferenceIssues():readonly RichCrossReferenceIssue[]{return this.supportsCrossReferences()?crossReferenceIssues(this.#model):[];}
 supportsCrossReferences():boolean{this.#live();return this.#options.core.supportsCrossReferences?.()===true;}
 /** The `targets-v1` grammar: bookmark, note and caption targets and page and relative displays. */
 supportsCrossReferenceTargets():boolean{this.#live();return this.#options.core.crossReferenceVersion?.()===2;}
 supportsMentionKinds():boolean{this.#live();return this.#options.core.supportsMentionKinds?.()===true;}
 /** Rich V6 inline editable exceptions (`breditor/editable-range`, policy `ranges`). */
 /** Rich V6 inline bookmarks (`breditor/bookmark-anchor`, `setBookmarkAnchor`). */
 supportsInlineBookmarks():boolean{this.#live();return this.#options.core.supportsInlineBookmarks?.()===true;}
 /** Rich V6 table and cell presentation (`setTableCellPresentation`, `setTablePresentation`). */
 supportsTablePresentation():boolean{this.#live();return this.#options.core.supportsTablePresentation?.()===true;}
 /** Rich V6 image layout (`setImageLayout`). */
 supportsImageLayout():boolean{this.#live();return this.#options.core.supportsImageLayout?.()===true;}
 /** Rich V6 running header, footer and page fields (`setPageRunningContent`). */
 supportsPageRunning():boolean{this.#live();return this.#options.core.supportsPageRunning?.()===true;}
 /** Rich V6 running content stored on the document root (empty when none). */
 pageRunningContent():RichPageRunningContent{this.#live();return pageRunningContentOf(this.#model.root);}
 /** Rich V6 reference images (`insertImageReference`). */
 supportsImageReferences():boolean{this.#live();return this.#options.core.supportsImageReferences?.()===true;}
 /** Rich V6 layout and nested tables (`setTableRole`, a table inside a table cell). */
 supportsLayoutTables():boolean{this.#live();return this.#options.core.supportsLayoutTables?.()===true;}
 supportsEditableRanges():boolean{this.#live();return this.#options.core.supportsEditableRanges?.()===true;}
 /** Rich V6 skip-level list items (`indentListItems` with `skipItem`). */
 supportsSkipItems():boolean{this.#live();return this.#options.core.supportsSkipItems?.()===true;}
 /** Rich V6 document title (`setDocumentTitle`, `enterDocumentBody`, `pasteDocumentTitle`). */
 supportsDocumentTitle():boolean{this.#live();return this.#options.core.supportsDocumentTitle?.()===true;}
 /** The V6 document title text, or `null` when the document has none (always `null` before V6). */
 documentTitle():string|null{this.#live();return this.#options.core.documentTitle?.()??null;}
 /** Whether the native owner runs `commandGroup` (several commands as one Undo step). */
 supportsCommandGroup():boolean{this.#live();return this.#options.core.supportsCommandGroup?.()===true;}
 checkpointJson():string {this.#live();return this.#options.core.checkpointJson();}
 async checkpointJsonAsync(signal?:AbortSignal):Promise<string>{
  this.#live();signal?.throwIfAborted();
  const core=this.#options.core;
  return core.checkpointJsonAsync?core.checkpointJsonAsync(signal):core.checkpointJson();
 }
 /** Close native continuation without rendering, moving focus, or inventing a content outcome. */
 closeTypingGroup(revision=this.#options.core.view().revision):boolean {
  this.#live();if(this.#busy||this.#composition||(this.#searchEvents.notifying||this.#writingEvents.notifying))throw Error("History boundaries cannot publish during a command, composition or read notification");
  const core=this.#options.core;
  if(core.supportsTypingHistory?.()!==true||!core.closeTypingGroup){if(this.#model.view.historyGrouping==="typing-v1")throw Error("Use matching native typing history");return false;}
  const changed=core.closeTypingGroup(revision);if(changed){this.#model=this.#read();this.#refreshControls();this.#notifySearch();}return changed;
 }
 #boundary():void {if(this.#model.view.historyGrouping==="typing-v1"&&!this.#busy&&!this.#composition)this.#attempt(()=>{this.closeTypingGroup();});}
 #clock():string {const clock=Math.floor(this.surface.ownerDocument.defaultView!.performance.now());if(!Number.isSafeInteger(clock)||clock<0)throw Error("Expected a finite monotonic typing clock");return String(clock);}
 #deleteInput(selection:Extract<RichSelection,{kind:"text"}>,backward:boolean,inputType:string):void {
  const current=this.#model.view.selection;
  const natural=this.#model.view.historyGrouping==="typing-v1"&&/^delete(?:Content|Word|SoftLine|HardLine)(?:Backward|Forward)$/.test(inputType)&&current?.kind==="text"&&current.anchor.block===current.focus.block&&current.anchor.offset===current.focus.offset;
  if(natural&&selection.anchor.block===current.focus.block&&selection.focus.block===current.focus.block){
   const a=BigInt(selection.anchor.offset),b=BigInt(selection.focus.offset),start=a<b?a:b,end=a>b?a:b,at=BigInt(current.focus.offset);
   if(start<end&&(backward?end===at:start===at)){this.execute({kind:"deleteTypingRange",data:{selection,direction:backward?"backward":"forward",clockMs:this.#clock()}});return;}
  }
  this.execute(this.#general?{kind:"replaceGeneralRangePlainText",data:{selection,text:"",prefix:this.#allocate("range")}}:{kind:"replaceTextRange",data:{selection,text:""}});
 }
 /** Move the selection to the next/previous editable region of the live restricted-editing policy. */
 navigateRestrictedRegion(direction:"next"|"previous",expectedRevision=this.#model.view.revision):RichCommandOutcome|"queued" {
  this.#live();if(this.#options.core.supportsRestrictedEditing?.()!==true)throw Error("Use a matching native owner with restricted editing");
  return this.#navigateRegion(direction,expectedRevision);
 }
 #navigateRegion(direction:"next"|"previous",expectedRevision=this.#model.view.revision):RichCommandOutcome|"queued" {
  if((this.#searchEvents.notifying||this.#writingEvents.notifying))throw Error("Read notifications cannot publish reentrantly");
  if(this.#queue.length>=128)throw Error("Rich editor command queue is full");
  this.#queue.push({region:direction,revision:expectedRevision,focus:true});return this.#drain();
 }
 /** Rich V6 slice 17: install, replace or clear (`null`) the General HTML host allowlist; it gates later commands and pastes. */
 setGeneralHtmlPolicy(policy:RichGeneralHtmlPolicy|null):boolean {
  this.#live();if(this.#busy||(this.#searchEvents.notifying||this.#writingEvents.notifying))throw Error("Editing policy cannot publish reentrantly");
  const core=this.#options.core;if(!core.setGeneralHtmlPolicy||core.supportsGeneralHtml?.()!==true)throw Error("Use a matching rich V6 owner with General HTML Support");
  const changed=core.setGeneralHtmlPolicy(policy);if(changed)this.#reconcile();return changed;
 }
 /** Install, replace or clear (`null`) the live restricted-editing policy; queued edits are cancelled. */
 setRestrictedEditing(policy:RichRestrictedPolicy|null,revision=this.#options.core.view().revision):boolean {
  this.#live();if(this.#busy||(this.#searchEvents.notifying||this.#writingEvents.notifying))throw Error("Editing policy cannot publish reentrantly");
  const core=this.#options.core;if(!core.setRestrictedEditing||core.supportsRestrictedEditing?.()!==true)throw Error("Use a matching native owner with restricted editing");
  const changed=core.setRestrictedEditing(policy,revision);if(changed){this.#composition=undefined;this.#cancelQueue(Error("Editing policy cancelled queued search work"));this.#reconcile();this.#notifySearch();}return changed;
 }
 /** Change native host policy immediately, cancelling provisional composition and queued edits. */
 setReadOnly(value:boolean,revision=this.#options.core.view().revision):boolean {
  this.#live();if(this.#busy||(this.#searchEvents.notifying||this.#writingEvents.notifying))throw Error("Editing policy cannot publish reentrantly");
  const core=this.#options.core;if(!core.setReadOnly||core.supportsReadOnly?.()!==true)throw Error("Use a matching native owner with read-only enforcement");
  const changed=core.setReadOnly(value,revision);if(changed){this.#composition=undefined;this.#cancelQueue(Error("Editing policy cancelled queued search work"));this.#reconcile();this.status.textContent=this.#ui.text(value?"richStatusReadOnly":"richStatusEditable",{revision:this.#model.view.revision});this.#notifySearch();}return changed;
 }
 focus():void {this.#live();this.surface.focus();restoreDocumentNative(this.surface,this.#model.view.selection,this.#model);}
 /** Re-read native state and refresh controls only (no re-render), e.g. after a multi-root set changed shared history. */
 refreshControls():void {this.#live();if(this.#busy||this.#composition)return;this.#model=this.#read();this.#logicalSelection=this.#logical();this.#refreshControls();}
 /** A document of hidden tables only, while writable and not composing: see `hiddenOnlyDocument`. */
 #hiddenOnly():boolean{return !this.#composition&&this.#model.view.readOnly!==true&&this.#model.view.selection?.kind!=="document"&&hiddenOnlyDocument(this.#model);}
 /** Insert the recovery paragraph (holding `value`) and put the caret in it. */
 #recoverHiddenOnly(value=""):void{this.#attempt(()=>{this.#sync();if(!hiddenOnlyDocument(this.#model))return;for(const command of hiddenOnlyParagraph(this.#context(),value))this.execute(command);this.focus();});}
 #pick(event:MouseEvent):void {
  this.#boundary();
  const target=event.target as Element,button=target.closest<HTMLElement>("[data-select-cell]"),figure=target.closest<HTMLElement>("[data-rich-image]"),node=target.closest<HTMLElement>("[data-select-node]");
  if(button){event.preventDefault();const cell=JSON.parse(button.dataset["selectCell"]!) as Extract<RichSelection,{kind:"grid"}>["focus"],prior=this.#model.view.selection;const anchor=event.shiftKey&&prior?.kind==="grid"&&prior.anchor.table===cell.table?prior.anchor:cell;this.#attempt(()=>this.execute({kind:"setSelection",selection:{kind:"grid",anchor,focus:cell}}));}
  else if(node&&this.#hiddenOnly()){event.preventDefault();this.#recoverHiddenOnly();}
  // Rust never selects a hidden table; its placeholder is inert while other text remains reachable.
  else if(node&&isHiddenTable(this.#model,node.dataset["selectNode"]??"")){event.preventDefault();}
  else if(node||(figure&&!target.closest("[data-rich-text]"))){event.preventDefault();const block=node?.dataset["selectNode"]??figure?.dataset["richBlock"];if(block)this.#attempt(()=>this.execute({kind:"setSelection",selection:{kind:"node",block}}));}
  else this.#logicalSelection=false;
 }
 #inertSummary(event:Event):void {
  const target=event.target;
  if(this.#model.view.readOnly!==true&&target instanceof Element&&target.closest("details[data-rich-details]>summary[data-rich-text]"))event.preventDefault();
 }
 #restoreDetails(event:Event):void {
  const details=event.target;
  if(this.#model.view.readOnly===true||!(details instanceof HTMLDetailsElement)||details.dataset["richDetails"]===undefined)return;
  const open=this.#model.nodes.get(details.dataset["richDetails"])?.properties["breditor/details-open"]===true;
  if(details.open!==open)details.open=open;
 }
 /** V4 owners render bookmarks and internal links; other owners keep their exact output. */
 #renderOptions():RichEditorOptions<P>{return this.#bookmarks?{...this.#options,bookmarks:true}:this.#options;}
 /** V4 internal links never navigate the host page: while editing they are inert, and in a
  * read-only surface activation scrolls this surface's bookmarked block into view (two editors on
  * one page never jump into each other). A dangling link does nothing. */
 #internalLink(event:Event):void {
  const target=event.target,link=target instanceof Element?target.closest<HTMLElement>("a[data-rich-internal-link]"):null;
  if(!link||!this.surface.contains(link))return;
  event.preventDefault();
  if(this.#model.view.readOnly!==true||event.type!=="click")return;
  const name=link.dataset["richInternalLink"]??"";
  for(const block of this.surface.querySelectorAll<HTMLElement>("[data-rich-bookmark]"))if(block.dataset["richBookmark"]===name){block.scrollIntoView({block:"start"});return;}
 }
 #inertImageLink(event:Event):void {
  const target=event.target;
  if(this.#model.view.readOnly!==true&&target instanceof Element&&target.closest("a[data-rich-image-link]"))event.preventDefault();
 }
 #taskCheck(event:MouseEvent):void {
  const target=event.target as Element,check=target.closest<HTMLInputElement>("input[data-task-check]");if(!check||!this.surface.contains(check))return;
  event.preventDefault();if(this.#composition||this.#model.view.readOnly===true)return;
  const item=check.dataset["taskCheck"],node=item?this.#model.nodes.get(item):undefined;if(!node||node.type!=="breditor/task-item")return;
  this.#attempt(()=>{this.execute({kind:"setTaskChecked",data:{item:id(node),checked:node.properties["breditor/checked"]!==true}});[...this.surface.querySelectorAll<HTMLInputElement>("input[data-task-check]")].find(input=>input.dataset["taskCheck"]===item)?.focus({preventScroll:true});});
 }
 /** Bare/custom V2 toolbars retain native formatting without a JS interval fallback. */
 #selectionFormat(action:string|undefined):boolean {
  const {core,inlinePresentation}=this.#options;
  if(!action||!isStructuralRichLanguage(core.richLanguageVersion?.())||core.supportsSelectionFormatting?.()!==true||!inlinePresentation)return false;
  const control=standardSelectionInlineControls(core,inlinePresentation).find(c=>c.id===action);
  if(!control||control.fields)return false;
  if(control.read().kind!=="unavailable"){const changes=selectionFormatChanges(control.changes({}));if(changes.length)this.execute({kind:"changeSelectionFormats",data:{changes}});}
  return true;
 }
 /** Opt-in footnotes (docs/FOOTNOTES.md): a collapsed Backspace after / Delete before a reference first
  * selects its anchor and announces it; the next key deletes it as ordinary text. */
 #footnoteKey(event:KeyboardEvent):boolean {
  if(!this.#footnotes||event.metaKey||event.ctrlKey||event.altKey||event.shiftKey||this.#model.view.readOnly===true)return false;
  const guard=footnoteDeletionGuard(this.#model,event.key);if(!guard)return false;
  event.preventDefault();
  this.#attempt(()=>{this.execute({kind:"setSelection",selection:guard.selection});this.status.textContent=this.#ui.text("footnoteSelected",{number:String(guard.reference.number)});});
  return true;
 }
 /** Rich V6 notes: the same guarded deletion as the plain-text footnote extension. */
 #noteKey(event:KeyboardEvent):boolean {
  if(!this.#notes||event.metaKey||event.ctrlKey||event.altKey||event.shiftKey||this.#model.view.readOnly===true)return false;
  const guard=noteDeletionGuard(this.#model,event.key);if(!guard)return false;
  event.preventDefault();
  this.#attempt(()=>{this.execute({kind:"setSelection",selection:guard.selection});this.status.textContent=this.#ui.text("noteSelected",{number:guard.number===undefined?"?":String(guard.number)});});
  return true;
 }
 /** Run a routed arrow plan now and announce a newly selected atom. */
 #applyArrowPlan(plan:Pick<AtomArrowPlan,"commands">):void{
  for(const command of plan.commands)this.execute(command);
  const announcement=selectedAtomAnnouncement(this.#model,this.#ui);if(announcement)this.status.textContent=announcement;
 }
 /** Let the native Up/Down run; apply `plan` afterwards only if the caret left its text block or stayed put. */
 #deferVertical(plan:AtomArrowPlan):void{
  if(!plan.probe)return;
  const view=this.surface.ownerDocument.defaultView!,timer=view.setTimeout(()=>this.#settleVertical(),0);
  this.#vertical={plan,revision:this.#model.view.revision,timer};
 }
 #settleVertical():void{
  const pending=this.#vertical;if(!pending)return;this.#vertical=undefined;
  this.surface.ownerDocument.defaultView?.clearTimeout(pending.timer);
  if(this.#disposed||this.#busy||this.#composition)return;
  this.#attempt(()=>{
   if(pending.revision===this.#model.view.revision&&shouldApplyDeferred(pending.plan))this.#applyArrowPlan(pending.plan);
   else this.#sync();
  });
 }
 #key(event:KeyboardEvent):void {
  // A later key first settles a vertical move that is still waiting for its native default.
  this.#settleVertical();
  if(!this.#composition&&!event.isComposing&&(this.#footnoteKey(event)||this.#noteKey(event)))return;
  // A toolbar control that claims Shift+V keeps it; otherwise the chord arms the one-shot plain-text escape.
  if(![...this.#controls,...this.#borrowed].some(item=>item.control.shortcut==="shift+v")){const revision=this.#model.view.revision;this.#markdownPaste.keydown(event,text=>{if(!this.#disposed&&this.#model.view.revision===revision)this.pasteText(text,"literal");});}
  if(this.#composition||event.isComposing){
   if(this.#composition&&event.isComposing)this.#composition.lastComposingKeyWasEscape=event.key==="Escape";
   return;
  }
  const mod=event.metaKey||event.ctrlKey;
  if(mod&&!["Backspace","Delete"].includes(event.key)||["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home","End","PageUp","PageDown","Tab","Enter","Escape"].includes(event.key))this.#boundary();
  // A focused native widget owns navigation/deletion even if the logical editor
  // selection is still a table grid or node. Keep editor Undo/Redo available so
  // a checkbox activation remains an ordinary undoable document action.
  const widget=(event.target as Element).closest("input,button,select,textarea");
  if(widget&&!(mod&&!event.altKey&&["z","y"].includes(event.key.toLowerCase()))){
   // A checkbox/button cannot delete text. Do not let an unhandled Backspace
   // turn into browser-history navigation (observed in WebKit), nor a grid edit.
   if(["Backspace","Delete"].includes(event.key)&&widget.matches("button,input[type=checkbox],input[type=radio]"))event.preventDefault();
   return;
  }
  if(this.#model.view.readOnly===true&&event.key==="Enter"&&event.target instanceof Element&&event.target.matches("a[data-rich-embed-link][href],sup[data-rich-footnote-ref]>a[href],sup[data-rich-note-ref]>a[href],section[data-rich-notes] a[role=doc-backlink]"))return;
  if(this.#model.view.readOnly===true&&(["Backspace","Delete","Enter"].includes(event.key)||!mod&&!event.altKey&&[...event.key].length===1||mod&&!event.altKey&&["z","y","b","i","u","k"].includes(event.key.toLowerCase()))){event.preventDefault();return;}
  // On iOS the typed letter must reach the keyboard: #input inserts it at an atom, gap or whole-document selection.
  if((["document","gap"].includes(this.#model.view.selection?.kind??"")||this.#atomEditing())&&leavesKeyToKeyboard(this.surface,event))return;
  if(this.#model.view.selection?.kind==="document"&&this.#document){
   const side=({ArrowLeft:"before",ArrowUp:"before",Home:"before",PageUp:"before",ArrowRight:"after",ArrowDown:"after",End:"after",PageDown:"after",Escape:"before"} as const)[event.key as "ArrowLeft"];
   if(side&&!event.altKey&&!event.shiftKey){event.preventDefault();this.#attempt(()=>this.#executeIntent({kind:"collapseDocumentSelection",side}));return;}
   if(!mod&&!event.altKey&&["Backspace","Delete","Enter"].includes(event.key)){
    event.preventDefault();this.#attempt(()=>this.#executeIntent({kind:"replaceDocumentPlainText",paragraph:this.#allocate("p"),text:event.key==="Enter"&&event.shiftKey?"\n":""}));return;
   }
   if(!mod&&!event.altKey&&[...event.key].length===1){event.preventDefault();this.#attempt(()=>this.#replaceDocumentInput(event.key,true));return;}
   if(side&&event.shiftKey)this.#logicalSelection=false;
  }
  // Gap cursor: arrows on a selected atom or at a gap, and Enter, Backspace, Delete and typing at a gap.
  if(this.#gap){
   const plan=gapKeyPlan(this.surface,this.#model,event);
   if(plan){if(!plan.keepDefault)event.preventDefault();this.#attempt(()=>{this.#sync();this.#runGap(plan.intent);});return;}
  }
  // V4 table captions: <caption> is first in the DOM but laid out after the rows, so the
  // editor owns the arrow keys at the four caption boundaries (see table_caption_navigation.ts).
  if(!mod&&!event.altKey&&!event.shiftKey&&["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(event.key)&&this.#options.core.supportsTableCaptions?.()===true){
   let deferred=false;
   this.#attempt(()=>{this.#sync();const commands=captionArrowCommands(this.surface,this.#model,event.key as "ArrowUp");if(!commands)return;
    const probe=event.key==="ArrowUp"||event.key==="ArrowDown"?caretProbe(this.surface,this.#model):null;
    if(probe){this.#deferVertical({commands,probe});deferred=true;return;}
    event.preventDefault();for(const command of commands)this.execute(command);});
   if(deferred||event.defaultPrevented)return;
  }
  // Atom blocks: a selected atom leaves through native flow navigation, and a text edge next to
  // an image/rule/page break (or entering/leaving a table) is routed instead of the native caret,
  // which skips non-editable atoms and has no range to move from a node selection.
  // Home/End/PageUp/PageDown on a selected atom and Shift+Left/Right across one (atomKeyCommands).
  if(!mod&&!event.altKey&&(event.shiftKey?["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(event.key):["Home","End","PageUp","PageDown"].includes(event.key))&&isStructuralRichLanguage(this.#options.core.richLanguageVersion?.())&&this.#options.core.supportsFlowNavigation?.()===true){
   this.#attempt(()=>{this.#sync();
    const reference=event.shiftKey&&this.supportsCrossReferences()?crossReferenceShiftCommand(this.surface,this.#model,event.key):null;
    const field=reference??(event.shiftKey&&this.#options.core.supportsTemplates?.()===true?mergeFieldShiftCommand(this.surface,this.#model,event.key):null);
    const commands=field?[field]:atomKeyCommands(this.surface,this.#model,event.key,event.shiftKey,this.#general);
    if(!commands)return;event.preventDefault();this.#applyArrowPlan({commands});});
   if(event.defaultPrevented)return;
  }
  // F2 enters a selected image's caption or table's cells; Escape there selects the image or table again.
  if(!mod&&!event.altKey&&!event.shiftKey&&(event.key==="F2"||event.key==="Escape")&&!event.defaultPrevented&&isStructuralRichLanguage(this.#options.core.richLanguageVersion?.())&&this.#options.core.supportsFlowNavigation?.()===true){
   this.#attempt(()=>{this.#sync();
    const entry=event.key==="F2"?atomEditEntry(this.#model):null,commands=entry?entry.commands:event.key==="Escape"?atomEditExit(this.#model):null;if(!commands)return;
    event.preventDefault();this.#applyArrowPlan({commands});
    if(entry)this.status.textContent=this.#ui.text(entry.kind==="caption"?"atomEditCaption":"atomEditCell");});
   if(event.defaultPrevented)return;
  }
  // Shift+Up/Down across an adjacent image/rule/page break in a general-range editor (atomShiftVerticalPlan).
  if(!mod&&!event.altKey&&event.shiftKey&&(event.key==="ArrowUp"||event.key==="ArrowDown")&&isStructuralRichLanguage(this.#options.core.richLanguageVersion?.())&&this.#options.core.supportsFlowNavigation?.()===true){
   this.#attempt(()=>{this.#sync();const plan=atomShiftVerticalPlan(this.surface,this.#model,event.key,this.#general);if(plan)this.#deferVertical(plan);});
  }
  if(!mod&&!event.altKey&&!event.shiftKey&&["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(event.key)&&isStructuralRichLanguage(this.#options.core.richLanguageVersion?.())&&this.#options.core.supportsFlowNavigation?.()===true){
   let deferred=false;
   this.#attempt(()=>{this.#sync();const plan=atomArrowPlan(this.surface,this.#model,event.key as "ArrowUp");if(!plan)return;
    if(plan.probe){this.#deferVertical(plan);deferred=true;return;}
    event.preventDefault();this.#applyArrowPlan(plan);});
   if(deferred||event.defaultPrevented)return;
  }
  const alignment=blockLayoutShortcut(event);
  if(alignment&&this.#options.core.supportsBlockLayout?.()===true){
   event.preventDefault();if(this.#model.view.readOnly===true)return;
   this.#attempt(()=>{this.#sync();const state=this.#options.core.blockLayoutState?.();if(state&&state.blocks!=="0")this.execute({kind:"changeSelectionLayout",data:{alignment}});});return;
  }
  // Logical node selections deliberately have no DOM range. Firefox/WebKit
  // (and Chromium images) may therefore emit no beforeinput for a printable key.
  // Own this first key only; cancelling its default prevents duplicate insertion.
  if(!mod&&!event.altKey&&[...event.key].length===1&&isStructuralRichLanguage(this.#options.core.richLanguageVersion?.())&&this.#options.core.supportsAtomEditing?.()===true&&selectedFlowAtom(this.#model)){
   event.preventDefault();this.#attempt(()=>{this.#sync();const paragraph=this.#allocate("p");this.execute(this.#model.view.historyGrouping==="typing-v1"?{kind:"replaceAtomTypingText",data:{paragraph,text:event.key,clockMs:this.#clock()}}:{kind:"replaceAtomPlainText",data:{paragraph,text:event.key}});});return;
  }
  if(isStructuralRichLanguage(this.#options.core.richLanguageVersion?.())&&this.#options.core.supportsFlowNavigation?.()===true){
   if(event.altKey&&!mod&&!event.shiftKey&&(event.key==="PageUp"||event.key==="PageDown")){
    // This reserved logical shortcut owns the default even at a boundary/range:
    // otherwise native PageDown can collapse/move a range after Rust refuses it.
    event.preventDefault();this.#attempt(()=>{this.#sync();const movement=event.key==="PageUp"?"before":"after";if(flowEdgeEligible(this.#model,movement))this.execute({kind:"navigateFlow",data:{movement}});});return;
   }
   if(!mod&&!event.altKey&&(event.key==="Enter"||[...event.key].length===1)&&this.#hiddenOnly()){event.preventDefault();this.#recoverHiddenOnly(event.key==="Enter"?"":event.key);return;}
   if(event.key==="Enter"&&!mod&&!event.altKey){this.#attempt(()=>{this.#sync();if(selectedFlowAtom(this.#model)){event.preventDefault();this.execute({kind:"insertParagraphAdjacent",data:{paragraph:this.#context().allocate("p"),side:event.shiftKey?"before":"after"}});}});if(event.defaultPrevented)return;}
  }
  // Native code exit also works with an empty/custom toolbar. A range is not
  // replaced, and focused native widgets/composition retain their own keys.
  if(mod&&event.key==="Enter"&&!event.shiftKey&&!event.altKey&&isStructuralRichLanguage(this.#options.core.richLanguageVersion?.())){
   event.preventDefault();this.#attempt(()=>{this.#sync();const s=this.#model.view.selection;
    if(s?.kind!=="text"||s.anchor.block!==s.focus.block||s.anchor.offset!==s.focus.offset||this.#model.nodes.get(s.focus.block)?.type!=="breditor/code-block")return;
    if(this.#options.core.supportsCodeExit?.()!==true)throw Error("Use a matching native code-exit owner");
    this.execute({kind:"exitCodeBlock",data:{paragraph:this.#context().allocate("p")}});
   });return;
  }
  if(mod&&!event.altKey&&event.key.toLowerCase()==="a"){
   if(this.#document){event.preventDefault();this.#attempt(()=>this.#executeIntent({kind:"selectDocument"}));return;}
   this.#logicalSelection=false;
  }
  if(mod&&!event.altKey){const key=`${event.shiftKey?"shift+":""}${event.key.toLowerCase()}`,control=this.#controls.find(item=>item.control.shortcut===key);if(control){event.preventDefault();this.#attempt(()=>{this.#sync();control.view.activate();});return;}}
  const nativeShortcut=({b:"bold",i:"italic",u:"underline","shift+x":"strike","\\":"clear-inline"} as Record<string,string>)[`${event.shiftKey?"shift+":""}${event.key.toLowerCase()}`];
  if(mod&&!event.altKey&&nativeShortcut&&isStructuralRichLanguage(this.#options.core.richLanguageVersion?.())&&this.#options.core.supportsSelectionFormatting?.()===true&&this.#options.inlinePresentation){event.preventDefault();this.#attempt(()=>{this.#sync();this.#selectionFormat(nativeShortcut);});return;}
  if(mod&&!event.altKey&&["z","y","b"].includes(event.key.toLowerCase())){event.preventDefault();this.#attempt(()=>{this.#sync();const key=event.key.toLowerCase(),command=key==="b"?bold(this.#context()):{kind:key==="y"||event.shiftKey?"redo":"undo"} as RichCommand;if(command)this.execute(command);});return;}
  // Own the keyboard meaning before a browser can translate Shift+Enter into
  // insertParagraph (observed in WebKit). Composition and grid navigation stay separate.
  if(event.key==="Enter"&&event.shiftKey&&!mod&&!event.altKey){
   this.#attempt(()=>{this.#sync();const selection=this.#model.view.selection;if(selection?.kind==="text"){event.preventDefault();this.execute(this.#general?{kind:"replaceGeneralRangePlainText",data:{selection,text:"\n",prefix:this.#allocate("range")}}:{kind:"insertHardBreak"});}});
   if(event.defaultPrevented)return;
  }
  const selection=this.#model.view.selection;
  // Restricted mode: Tab/Shift+Tab move between editable regions; at either end focus may leave.
  if(this.#model.view.restricted&&this.#model.view.readOnly!==true&&event.key==="Tab"&&!mod&&!event.altKey){
   this.#attempt(()=>{this.#sync();if(this.#navigateRegion(event.shiftKey?"previous":"next")!=="unchanged")event.preventDefault();});
   return;
  }
  if(this.#model.view.readOnly!==true&&event.key==="Tab"&&!mod&&!event.altKey){
   this.#attempt(()=>{this.#sync();const command=taskTab(this.#context(),event.shiftKey)??listTab(this.#context(),event.shiftKey);if(command){event.preventDefault();this.execute(command);}});
   if(event.defaultPrevented)return;
  }
  if(selection?.kind==="grid"){
   const moves:Record<string,string>={ArrowLeft:"left",ArrowRight:"right",ArrowUp:"up",ArrowDown:"down",Tab:event.shiftKey?"previous":"next",Home:mod?"tableStart":"rowStart",End:mod?"tableEnd":"rowEnd"};
   const movement=moves[event.key];
   if(movement){const outcome=this.execute({kind:"navigateGrid",data:{movement:movement as "next",extend:event.key!=="Tab"&&event.shiftKey}});if(outcome!=="unchanged"||event.key!=="Tab")event.preventDefault();return;}
   if(event.key==="Enter"||event.key==="Escape"){event.preventDefault();const cell=selection.focus,node=this.#model.textBlocks.find(node=>{const source=sourceCell(this.#model,id(node));return source?.table===cell.table&&source.row===cell.row&&source.column===cell.column;});if(node)this.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:id(node),offset:"0",affinity:"after"},focus:{block:id(node),offset:"0",affinity:"after"}}});return;}
  }
  if((selection?.kind==="grid"||selection?.kind==="node")&&(event.key==="Backspace"||event.key==="Delete")){event.preventDefault();this.#attempt(()=>{const command=deleteSelection(this.#context(),event.key==="Backspace"?"before":"after");if(command)this.execute(command);});}
 }
 #input(event:InputEvent):void {
  if(this.#model.view.readOnly===true){event.preventDefault();return;}
  // Chromium can commit a composition on a selected atom or a gap as a plain insertText with no compositionend.
  if(this.#composition&&("atom" in this.#composition||"gap" in this.#composition)&&!this.#composition.finishing&&!event.isComposing&&event.inputType==="insertText"){this.#composition=undefined;const pending=this.#queue;this.#queue=[];queueMicrotask(()=>{for(const work of pending){try{this.#repeatWork(work);}catch(error){this.#report(error);}}this.#reconcile();});}
  if(this.#composition||event.isComposing)return;
  event.preventDefault();this.#attempt(()=>{
   const markdown=this.#captureMarkdownInput(event);this.#sync();
   if(markdown){this.#typeMarkdown(markdown,event.data!);return;}
   const type=event.inputType,inputData=inputText(event);
   if(type!=="insertText"&&!type.startsWith("delete"))this.#boundary();
   const action=({formatBold:"bold",formatItalic:"italic",formatUnderline:"underline",formatStrikeThrough:"strike",formatSubscript:"subscript",formatSuperscript:"superscript",formatRemove:"clear-inline"} as Record<string,string>)[type],control=this.#controls.find(item=>item.control.id===action);if(control){control.view.activate();return;}
   if(this.#selectionFormat(action))return;
   if(type==="historyUndo"||type==="historyRedo"){this.execute({kind:type==="historyUndo"?"undo":"redo"});return;}
   if(type==="formatBold"){const command=bold(this.#context());if(command)this.execute(command);return;}
   if(this.#model.view.selection?.kind==="document"&&this.#document){
    if(type.startsWith("delete")){this.#replaceDocumentInput("",false);return;}
    if(type==="insertParagraph"||type==="insertLineBreak"){this.#replaceDocumentInput(type==="insertLineBreak"?"\n":"",false);return;}
    if((type==="insertText"||type==="insertReplacementText")&&inputData)this.#replaceDocumentInput(inputData,type==="insertText");
    return;
   }
   const gapIntent=this.#gap?gapInputIntent(this.#model,type,inputData):null;
   if(gapIntent){this.#runGap(gapIntent);return;}
   if((type==="insertParagraph"||type==="insertLineBreak")&&isStructuralRichLanguage(this.#options.core.richLanguageVersion?.())&&this.#options.core.supportsFlowNavigation?.()===true&&selectedFlowAtom(this.#model)){this.execute({kind:"insertParagraphAdjacent",data:{paragraph:this.#context().allocate("p"),side:type==="insertLineBreak"?"before":"after"}});return;}
   if(type==="insertParagraph"){const range=event.getTargetRanges?.()[0],target=this.#general&&range?readTarget(this.surface,range):null;const command=enter(this.#context(),this.#general,target&&target.anchor.block!==target.focus.block?target:undefined);if(command&&!this.#autolinkParagraph(command,target)&&!this.#codeEnter(command,target))this.execute(command);return;}
   const selection=this.#model.view.selection;
   if(isStructuralRichLanguage(this.#options.core.richLanguageVersion?.())&&this.#options.core.supportsAtomEditing?.()===true&&selectedFlowAtom(this.#model)){
    if(type.startsWith("delete")){this.execute({kind:"deleteAtom",data:{paragraph:this.#allocate("p"),movement:type.includes("Backward")?"before":"after"}});return;}
    if(type==="insertText"||type==="insertReplacementText"){const input=inputData??"";if(input)this.execute(type==="insertText"&&this.#model.view.historyGrouping==="typing-v1"?{kind:"replaceAtomTypingText",data:{paragraph:this.#allocate("p"),text:input,clockMs:this.#clock()}}:{kind:"replaceAtomPlainText",data:{paragraph:this.#allocate("p"),text:input}});return;}
   }
   if(selection?.kind!=="text")return;
   const ranges=event.getTargetRanges?.()??[],target=ranges[0]?readTarget(this.surface,ranges[0]):null;
   if(this.#general&&(type==="insertText"||type==="insertReplacementText"||type==="insertLineBreak")){
    const text=type==="insertLineBreak"?"\n":inputData??"",data={selection:target&&!isCurrentCaretTarget(selection,target)?target:selection,text,prefix:this.#allocate("range")};
    this.execute(type==="insertText"&&this.#model.view.historyGrouping==="typing-v1"?{kind:"replaceGeneralRangeTypingText",data:{...data,clockMs:this.#clock()}}:{kind:"replaceGeneralRangePlainText",data});return;
   }
   if(type==="insertLineBreak"){this.execute(target&&!isCurrentCaretTarget(selection,target)?{kind:"replaceTextRange",data:{selection:target,text:"\n"}}:{kind:"insertHardBreak"});return;}
   if(type==="insertText"||type==="insertReplacementText"){
    const input=inputData??"",caret=selection.anchor.block===selection.focus.block&&selection.anchor.offset===selection.focus.offset;
    if(type==="insertText"&&caret&&this.#model.view.historyGrouping==="typing-v1"&&(!target||isCurrentCaretTarget(selection,target)))this.execute({kind:"insertTypingText",data:{text:input,clockMs:this.#clock()}});
    else this.execute(target&&!isCurrentCaretTarget(selection,target)?{kind:"replaceTextRange",data:{selection:target,text:input}}:{kind:"insertPlainText",text:input});return;
   }
   if(type.startsWith("delete")){
    const backward=type.includes("Backward"),boundary=boundaryDelete(this.#context(),backward);
    if(boundary){this.execute(boundary);return;}
    if(selection.anchor.block!==selection.focus.block||selection.anchor.offset!==selection.focus.offset){this.execute(this.#general?{kind:"replaceGeneralRangePlainText",data:{selection,text:"",prefix:this.#allocate("range")}}:{kind:"deleteSelection"});return;}
    if(target&&(target.anchor.block!==target.focus.block||target.anchor.offset!==target.focus.offset)){this.#deleteInput(target,backward,type);return;}
    const node=this.#model.nodes.get(selection.focus.block);if(!node)return;const content=text(node),offset=Number(selection.focus.offset),segments=[...new Intl.Segmenter(undefined,{granularity:type.includes("Word")?"word":"grapheme"}).segment(content)];
    const start=backward?(segments.filter(value=>value.index<offset).at(-1)?.index??0):offset,end=backward?offset:(segments.find(value=>value.index>=offset)?.index??content.length);
    const next=!backward&&end===offset?(segments.find(value=>value.index>offset)?.index??content.length):end;
    this.#deleteInput({kind:"text",anchor:{...selection.focus,offset:String(start)},focus:{...selection.focus,offset:String(backward?end:next)}},backward,type);
   }
  });
 }
 #copy(event:ClipboardEvent,cut:boolean):void {
  if(this.#composition||!event.clipboardData)return;
  if(this.#interchange&&this.#busy){event.preventDefault();return;}
  if(this.#general)event.preventDefault();
  this.#boundary();
  this.#attempt(()=>{this.#sync();const model=this.#model,revision=model.view.revision,whole=model.view.selection?.kind==="document",formats=this.#transfer(event.clipboardData!,()=>event.preventDefault());if(!formats)return;
   if(cut&&model.view.readOnly!==true){const selection=model.view.selection,context={...this.#context(),model},command:RichCommand|DocumentIntent|null=whole?{kind:"replaceDocumentPlainText",paragraph:this.#allocate("p"),text:""}:this.#general&&selection?.kind==="text"?{kind:"replaceGeneralRangePlainText",data:{selection,text:"",prefix:this.#allocate("range")}}:deleteSelection(context);
    if(command){this.#executeIntent(command,true,revision,display=>this.#clipboardComplete("cut",revision,formats,undefined,display));return;}
   }
   this.#clipboardComplete("copy",revision,formats);
  });
 }
 /** Write the exact Copy flavors of the current selection; null when it has nothing to copy. */
 #transfer(data:DataTransfer,claim:()=>void=()=>{}):readonly RichInterchangeFormatReport[]|null {
  const whole=this.#model.view.selection?.kind==="document",core=this.#options.core;
  if(this.#general&&(core.supportsGeneralCopy?.()!==true||typeof core.generalClipboard!=="function"))throw Error("Use matching native general clipboard copy");
  const transfer=whole?this.#document!.copyDocument():this.#general?core.generalClipboard!():core.clipboard();if(!transfer)return null;
  claim();const extra=exportClipboard(transfer.structuredJson,this.#interchange);
  writeClipboard(data,transfer.plainText,transfer.structuredJson,extra,whole);return extra?.formats??[];
 }
 #paste(event:ClipboardEvent):void {
  const mode=this.#markdownPaste.mode();
  if(this.#model.view.readOnly===true){event.preventDefault();return;}
  if(this.#composition||!event.clipboardData){if(this.#interchange)event.preventDefault();return;}event.preventDefault();
  this.#boundary();
  this.#attempt(()=>this.#pasteTransfer(event.clipboardData!,mode));
 }
 /** The ordinary paste path for clipboard data and drops from outside this editor. */
 #pasteTransfer(data:DataTransfer,mode:ClipboardPlainTextMode="default"):void {
  const foreign=mode!=="literal"&&this.#interchange&&data.types.some(t=>["application/x-breditor-rich+json","text/html","text/markdown"].includes(t)),files=[...data.files];
  // The literal escape pastes text whenever text/plain exists; only a text-free clipboard may carry files.
  // A single OS image over a selected image replaces it even when the clipboard also carries HTML (a browser's
  // "Copy image" writes both); the HTML would only describe the same picture by URL.
  if(files.length===1&&files[0]!.type.startsWith("image/")&&mode!=="literal"&&this.#options.onImageFile&&this.#imageSelected()){this.#files(files,true);return;}
  if(files.length&&!foreign&&!(mode==="literal"&&data.types.includes("text/plain"))){this.#files(files,true);return;}
  this.#pasteInput(grid=>readClipboardInput(data,this.#interchange,grid,mode));
 }
 #pasteInput(read:(grid:boolean)=>ClipboardInput,starterTemplate=false):void {
  if(starterTemplate&&(this.#busy||this.#composition))return;
  this.#sync();const model=this.#model,revision=model.view.revision,selection=model.view.selection,context={...this.#context(),model};
  if(starterTemplate&&!canInsertStarterTemplate(model))return;
  let input=read(selection?.kind==="grid");
  // The host value policy admits every native fragment, whatever produced it (native MIME type, HTML, Markdown).
  let policyNotices:readonly StandardInlineValueNotice[]=[];
  if(this.#valuePolicy&&input.fragment){const admitted=admitStandardInlineClipboard(this.#valuePolicy,input.fragment);input={...input,fragment:admitted.clipboardJson};policyNotices=admitted.notices;}
  // An automatic conversion never flattens into code or a caption: there the literal text is what was copied.
  if(input.markdownPaste&&selection?.kind==="text"&&(model.nodes.get(selection.focus.block)?.type==="breditor/code-block"||(JSON.parse(input.fragment) as {kind:string}).kind==="flow"&&this.#options.core.supportsClipboardTextPolicy?.()===true&&this.#options.core.projectClipboardText!(selection,input.fragment,revision)!==null))input={fragment:"",plain:input.markdownPaste.plain,formats:[]};
  const clipboard=input.fragment;
  let projection:RichClipboardTextProjection|undefined,command:RichCommand|DocumentIntent,caretAfter:RichCommand|undefined;
  // V6 document title: plain text only; the first line stays in the title and each further
  // line becomes a paragraph at the body start (one history step).
  const title=selection?.kind==="text"&&selection.anchor.block===selection.focus.block?model.nodes.get(selection.anchor.block):undefined;
  if(title?.type==="breditor/document-title"&&selection?.kind==="text"){
   // A fragment-only clipboard (no text/plain) still pastes its text blocks as lines.
   const plain=input.plain||fragmentLines(input.fragment);if(!plain)return;
   const [first="",...rest]=plain.split(/\r\n|\n|\r/u);
   // The first line is cut on a character boundary to the title's remaining 1024-byte budget.
   const value=text(title),a=Number(selection.anchor.offset),f=Number(selection.focus.offset);
   const budget=1024-utf8Length(value.slice(0,Math.min(a,f)))-utf8Length(value.slice(Math.max(a,f)));
   const kept=cutUtf8(first,Math.max(budget,0));
   command={kind:"pasteDocumentTitle",data:{text:[kept,...rest].join("\n"),paragraphs:rest.map(()=>this.#allocate("p"))}};
  }
  else if(selection?.kind==="gap"){
   // Paste at a gap inserts at the gap (docs/RICH_GAP_CURSOR.md): inline content as one fresh paragraph keeping its
   // formats, flow content at the gap's position, plain text as one paragraph per line. One Undo step each.
   const kind=clipboard?(JSON.parse(clipboard) as {kind:string}).kind:null;
   if(kind==="text")command={kind:"pasteTextClipboardAtGap",data:{paragraph:this.#allocate("p"),clipboardJson:clipboard}};
   else if(kind)command={kind:"pasteFlowClipboard",data:{clipboardJson:clipboard,allocation:{prefix:this.#allocate("paste"),replica:"1",counter:String(this.#counter++),lamport:revision},position:{parent:selection.parent,before:selection.before}}};
   else{const plain=input.plain;if(!plain)return;const planned=gapPlainTextBlocks(selection,plain,()=>this.#allocate("p"));command=planned.insert;caretAfter=planned.caret;}
  }
  else if(selection?.kind==="document"&&this.#document){if(clipboard)command={kind:"pasteDocumentClipboard",clipboardJson:clipboard,prefix:this.#allocate("paste")};else{if(!input.plain)return;command={kind:"replaceDocumentPlainText",paragraph:this.#allocate("p"),text:input.plain};}}
  else if(clipboard){const kind=(JSON.parse(clipboard) as {kind:string}).kind,allocation={prefix:this.#allocate("paste"),replica:"1",counter:String(this.#counter++),lamport:revision};
   if(kind==="text"){if(this.#general&&selection?.kind==="text"){if(this.#options.core.supportsGeneralInlinePaste?.()!==true)throw Error("Use matching native general inline clipboard paste");command={kind:"pasteGeneralInlineClipboard",data:{selection,clipboardJson:clipboard,prefix:allocation.prefix}};}else command={kind:"pasteInlineClipboard",data:{clipboardJson:clipboard}};}
   else if(kind==="grid"&&selection?.kind==="grid")command={kind:"pasteGridClipboard",data:{clipboardJson:clipboard,allocation}};
   else if(selection?.kind==="text"){
    const core=this.#options.core,converted=core.supportsClipboardTextPolicy?.()===true?core.projectClipboardText!(selection,clipboard,revision):null;
    if(converted){projection=converted;command=this.#general?{kind:"replaceGeneralRangePlainText",data:{selection,text:converted.text,prefix:allocation.prefix}}:{kind:"insertPlainText",text:converted.text};}
    else {const right=this.#allocate("p");if(this.#general){if(core.supportsGeneralFlowPaste?.()!==true)throw Error("Use matching native general rich-flow clipboard paste");command={kind:"pasteGeneralFlowClipboard",data:{selection,clipboardJson:clipboard,allocation,prefix:allocation.prefix,right}};}else command={kind:"pasteFlowAtText",data:{clipboardJson:clipboard,allocation,right}};}
   }else command={kind:"pasteFlowClipboard",data:{clipboardJson:clipboard,allocation,position:positionAfter(context)}};
  }else {const plain=input.plain;if(!plain)return;command=this.#general&&selection?.kind==="text"?{kind:"replaceGeneralRangePlainText",data:{selection,text:plain,prefix:this.#allocate("range")}}:isStructuralRichLanguage(this.#options.core.richLanguageVersion?.())&&this.#options.core.supportsAtomEditing?.()===true&&selectedFlowAtom(model)?{kind:"replaceAtomPlainText",data:{paragraph:this.#allocate("p"),text:plain}}:{kind:"insertPlainText",text:plain};}
  const detected=input;
  this.#executeIntent(command,true,revision,display=>{if(caretAfter)this.execute(caretAfter,false);this.#valuePolicyNotices(policyNotices);this.#clipboardComplete("paste",revision,detected.formats,projection,display);this.#markdownPaste.accepted(detected,revision,this.#model.view.revision,display,(after,plain)=>this.#undoMarkdownPaste(after,plain));});
 }
 /** One native Undo of the accepted conversion, then one literal paste at the restored selection. */
 #undoMarkdownPaste(revision:string,plain:string):boolean {
  if(this.#disposed||this.#busy||this.#composition||this.#model.view.readOnly===true||this.#model.view.revision!==revision)return false;
  if(this.execute({kind:"undo"},true,revision)!=="undo")return false;
  this.pasteText(plain,"literal");return true;
 }
 #clipboardComplete(operation:RichClipboardInterchangeReport["operation"],revision:string,formats:readonly RichInterchangeFormatReport[],destination?:RichClipboardTextProjection,display=true):void {
  if(this.#disposed)return;
  if(this.#interchange&&(formats.length||destination)){const report=clipboardInterchangeReport(operation,revision,formats,destination),message=clipboardInterchangeStatus(report,this.#ui);if(display&&message)this.status.textContent=this.#footnoteNotice?`${message} ${this.#footnoteNotice}`:message;try{this.#options.onInterchange?.(report);}catch(error){this.#report(error);}}
  if(destination){if(display&&!this.#interchange)this.#pasteLoss(destination);else try{this.#options.onPasteLoss?.(destination);}catch(error){this.#report(error);}}
 }
 #imageSelected():boolean{return this.#model.view.selection?.kind==="node"&&selectedImage(this.#model)!==undefined;}
 #files(files:readonly File[],paste=false):void {if(this.#options.core.view().readOnly===true)return;this.#boundary();this.#attempt(()=>{this.#sync();if(this.#model.view.selection?.kind==="document"){if(!this.#options.onDocumentFiles)throw Error("Whole-document image replacement requires a document-aware asset host");void Promise.resolve(this.#options.onDocumentFiles(files,this.#model.view.revision)).catch(error=>this.#report(error));return;}const image=paste&&files.length===1&&files[0]!.type.startsWith("image/")&&this.#model.view.selection?.kind==="node"?selectedImage(this.#model):undefined;
  if(image&&this.#options.onImageFile){void Promise.resolve(this.#options.onImageFile(files[0]!,String(property(image,"image-id")),this.#model.view.revision)).catch(error=>this.#report(error));return;}
  if(!this.#options.onFiles)throw Error("Image file insertion requires an asset host");void Promise.resolve(this.#options.onFiles(files,positionAfter(this.#context()))).catch(error=>this.#report(error));});}
 #replaceDocumentInput(text:string,typing:boolean):RichCommandOutcome|"queued" {const paragraph=this.#allocate("p");return this.#executeIntent(typing&&this.#model.view.historyGrouping==="typing-v1"?{kind:"replaceDocumentTypingText",paragraph,text,clockMs:this.#clock()}:{kind:"replaceDocumentPlainText",paragraph,text});}
 #pasteLoss(report:RichClipboardTextProjection):void{this.status.textContent=this.#ui.text("pasteLoss",clipboardProjectionText(report,this.#ui));try{this.#options.onPasteLoss?.(report);}catch(error){this.#report(error);}}
 /** A selected flow atom in a structural language whose owner supports atom editing. */
 #atomEditing():boolean{return isStructuralRichLanguage(this.#options.core.richLanguageVersion?.())&&this.#options.core.supportsAtomEditing?.()===true&&selectedFlowAtom(this.#model);}
 /** Replace the selected atom with a paragraph holding `value` (typing-v1 groups it as typing). */
 #replaceAtomText(value:string):void{const paragraph=this.#allocate("p");this.execute(this.#model.view.historyGrouping==="typing-v1"?{kind:"replaceAtomTypingText",data:{paragraph,text:value,clockMs:this.#clock()}}:{kind:"replaceAtomPlainText",data:{paragraph,text:value}});}
 #startComposition():void {if(this.#composition||this.#model.view.readOnly===true)return;this.#boundary();this.#attempt(()=>{if(this.#model.view.readOnly===true)return;this.#sync();const selection=this.#model.view.selection;if(selection?.kind==="document"&&this.#document){this.#composition={document:true,revision:this.#model.view.revision,finishing:false};return;}
   // An IME, dictation or soft-keyboard composition on a selected atom: its committed text replaces the atom (as a first key does).
   if(selection?.kind==="node"&&this.#atomEditing()){this.surface.querySelector<HTMLElement>(`[${gapInputAttribute}]`)?.setAttribute("data-composing","");this.#composition={atom:true,revision:this.#model.view.revision,finishing:false};return;}
   // At a gap the IME composes in the provisional input (selection.ts); only the committed text is inserted.
   if(selection?.kind==="gap"){this.surface.querySelector<HTMLElement>(`[${gapInputAttribute}]`)?.setAttribute("data-composing","");this.#composition={gap:true,revision:this.#model.view.revision,finishing:false};return;}
   if(selection?.kind!=="text")return;const cross=selection.anchor.block!==selection.focus.block;if(cross&&!this.#general)return;const node=this.#model.nodes.get(selection.focus.block);if(node)this.#composition={block:id(node),original:text(node),revision:this.#model.view.revision,finishing:false,...(cross?{target:structuredClone(selection)}:{})};});this.#notifySearch();}
 #endComposition(committedText:string):void {
  const composition=this.#composition;if(!composition)return;composition.finishing=true;
  this.surface.ownerDocument.defaultView?.requestAnimationFrame(()=>{
   if(this.#disposed||this.#composition!==composition)return;
   if("atom" in composition){
    this.#composition=undefined;const pending=this.#queue;this.#queue=[];
    try{if(committedText&&this.#model.view.revision===composition.revision&&this.#atomEditing())this.#replaceAtomText(committedText);}
    catch(error){this.#report(error);}
    finally{for(const work of pending){try{this.#repeatWork(work);}catch(error){this.#report(error);}}this.#reconcile();this.#notifySearch();}
    return;
   }
   if("gap" in composition){
    // A cancelled composition commits "": nothing is inserted and reconcile drops the provisional input.
    this.#composition=undefined;const pending=this.#queue;this.#queue=[];
    try{if(committedText&&this.#model.view.revision===composition.revision&&this.#model.view.selection?.kind==="gap")this.#runGap({kind:"insert",text:committedText.replace(/\r\n|[\r\n]/gu," ")});}
    catch(error){this.#report(error);}
    finally{for(const work of pending){try{this.#repeatWork(work);}catch(error){this.#report(error);}}this.#reconcile();this.#notifySearch();}
    return;
   }
   if("document" in composition){
    this.#composition=undefined;const pending=this.#queue;this.#queue=[];
    try{if(committedText)this.#executeIntent({kind:"replaceDocumentPlainText",paragraph:this.#allocate("p"),text:committedText},true,composition.revision);}
    catch(error){this.#report(error);}
    finally{for(const work of pending){try{this.#repeatWork(work);}catch(error){this.#report(error);}}this.#reconcile();this.#notifySearch();}
    return;
   }
   // The browser may provisionally rewrite several containers. Only its final committed
   // composition text crosses the native general target; never reverse-engineer that DOM.
   if(composition.target){
    this.#composition=undefined;const pending=this.#queue;this.#queue=[];
    try{if(committedText)this.execute({kind:"replaceGeneralRangePlainText",data:{selection:composition.target,text:committedText,prefix:this.#allocate("range")}},true,composition.revision);}
    catch(error){this.#report(error);}
    finally{for(const work of pending){try{this.#repeatWork(work);}catch(error){this.#report(error);}}this.#reconcile();this.#notifySearch();}
    return;
   }
   const block=[...this.surface.querySelectorAll<HTMLElement>("[data-rich-text]")].find(node=>node.dataset["richText"]===composition.block),final=block?.textContent??composition.original;
   let prefix=0;while(prefix<composition.original.length&&prefix<final.length&&composition.original[prefix]===final[prefix])prefix++;
   if(prefix>0&&/[\uDC00-\uDFFF]/.test(composition.original[prefix]??final[prefix]??""))prefix--;
   let oldEnd=composition.original.length,newEnd=final.length;
   while(oldEnd>prefix&&newEnd>prefix&&composition.original[oldEnd-1]===final[newEnd-1]){oldEnd--;newEnd--;}
   if(oldEnd<composition.original.length&&/[\uDC00-\uDFFF]/.test(composition.original[oldEnd]??"")){oldEnd++;newEnd++;}
   this.#composition=undefined;
   const pending=this.#queue;this.#queue=[];
   // WebKit can erase the selected text when Escape ends the native composition.
   // Empty terminal data with a remaining replacement still commits, including on blur.
   const cancelledDeletion=committedText===""&&composition.lastComposingKeyWasEscape&&newEnd===prefix;
   try {if(composition.original!==final&&!cancelledDeletion){const point={block:composition.block,affinity:"after" as const};this.execute({kind:"replaceTextRange",data:{selection:{kind:"text",anchor:{...point,offset:String(prefix)},focus:{...point,offset:String(oldEnd)}},text:final.slice(prefix,newEnd)}},true,composition.revision);}}
   catch(error){this.#report(error);}
   finally {for(const work of pending){try{this.#repeatWork(work);}catch(error){this.#report(error);}}this.#reconcile();this.#notifySearch();}
  });
 }
 /** Unmount the surface and release its transferred exclusive core owner. */
 dispose():void {if(this.#disposed)return;this.#disposed=true;this.#typeAround?.dispose();this.#gap?.dispose();this.#whiteboards?.clear();if(this.#vertical)this.surface.ownerDocument.defaultView?.clearTimeout(this.#vertical.timer);this.#vertical=undefined;this.#placeholder?.dispose();this.#abort.abort();this.#cancelQueue(Error("The rich DOM editor is disposed"));this.#notifySearch();this.#searchEvents.clear();this.#writingEvents.clear();this.#plainText.reset();releaseRichTableScroll(this.surface);this.#root.replaceChildren();delete this.#root.dataset["breditorRich"];this.#options.core.dispose();}
}
export function mountRichEditor(root:HTMLElement,options:RichEditorOptions):RichDomEditor{return new RichDomEditor(root,options);}
/** Opt-in extended coordinator; ordinary mounts and original execute/selection DTOs stay closed. */
export function mountDocumentRichEditor(root:HTMLElement,options:RichDocumentEditorOptions):RichDomEditor<"document-v1"> {return new RichDomEditor<"document-v1">(root,options);}
const styles=`[data-breditor-rich]{color:#173d37;font:16px system-ui,sans-serif;max-width:1100px;margin:auto}[data-breditor-rich] .breditor-rich-toolbar[hidden]{display:none}[data-breditor-rich] .breditor-rich-toolbar{display:flex;flex-wrap:wrap;align-items:end;gap:6px;padding:12px;background:#eef3ef;border:1px solid #bdcdc5;border-radius:10px 10px 0 0}[data-breditor-rich] button{padding:6px 9px;border:1px solid #aabbb3;border-radius:5px;background:white;color:inherit;cursor:pointer}[data-breditor-rich] button:disabled{opacity:.45;cursor:default}[data-breditor-rich] label{display:grid;font-size:12px;gap:3px}[data-breditor-rich] input{width:110px;padding:6px}[data-breditor-rich] .breditor-rich-surface{padding:20px;border:1px solid #bdcdc5;min-height:280px;outline:none;background:white}[data-breditor-rich] .breditor-rich-surface:focus{box-shadow:inset 0 0 0 2px #398a79}[data-breditor-rich] p,[data-breditor-rich] h1,[data-breditor-rich] h2,[data-breditor-rich] h3{white-space:pre-wrap}[data-breditor-rich] table{border-collapse:collapse;table-layout:fixed;margin:16px 0;max-width:100%}[data-breditor-rich] td,[data-breditor-rich] th{border:1px solid #91aaa0;padding:8px;vertical-align:top;min-width:80px}[data-breditor-rich] th{background:#eaf1ee}[data-breditor-rich] [data-select-cell]{font-size:10px;color:#527269;padding:2px 5px}[data-breditor-rich] [data-source-cell]+[data-source-cell]{border-top:1px dashed #b6c8c0}[data-breditor-rich] [data-selected]{box-shadow:inset 0 0 0 3px #398a79;background:#edf8f3}[data-breditor-rich] [data-node-selected]{outline:3px solid #398a79}[data-breditor-rich] [data-node-selected]::selection,[data-breditor-rich] [data-node-selected] *::selection{background:transparent}[data-breditor-rich] figure{padding:12px;background:#f5f8f6;border:1px solid #d8e3dc;margin:16px 0}[data-breditor-rich] img{max-width:100%;object-fit:contain;display:block;min-width:40px;min-height:30px}[data-breditor-rich] figcaption{margin-top:8px;color:#527269}[data-breditor-rich] caption[data-rich-table-caption]{padding-top:8px;color:#527269;text-align:start}[data-breditor-rich] .breditor-rich-status{font-size:12px;color:#527269}`;

const utf8Length=(value:string):number=>new TextEncoder().encode(value).length;
/** The longest prefix of `value` (whole code points) that fits in `bytes` UTF-8 bytes. */
function cutUtf8(value:string,bytes:number):string{let out="",used=0;for(const char of value){const size=utf8Length(char);if(used+size>bytes)break;out+=char;used+=size;}return out;}
/** Plain lines of a native clipboard fragment: its text blocks in document order. */
function fragmentLines(fragment:string):string{
 if(!fragment)return "";
 try{
  const record=JSON.parse(fragment) as {document?:{root?:unknown}},lines:string[]=[];
  const walk=(node:unknown):void=>{if(!node||typeof node!=="object")return;const n=node as {kind?:string;type?:string;children?:unknown[]};if(n.kind!=="element")return;
   if(["breditor/paragraph","breditor/heading","breditor/code-block","breditor/details-summary","breditor/document-title"].includes(n.type??""))lines.push((n.children??[]).map(c=>(c as {text?:string}).text??"").join(""));
   else for(const child of n.children??[])walk(child);};
  walk(record.document?.root);return lines.join("\n");
 }catch{return "";}
}

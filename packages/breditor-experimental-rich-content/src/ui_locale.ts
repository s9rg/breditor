/**
 * Opt-in editor chrome localization. A catalog only changes presentation strings and the `dir`/`lang` of
 * chrome elements (toolbars, status lines, menus, popups and announcements). It never touches the editing
 * surface or document content: content direction stays with each block's own layout direction (or the
 * host page), and nothing here is serialized, published or sent to the Rust owner.
 */
import {richUiPanelStringsEn,richUiPanelParameters,richUiNoticeCodes,type RichUiPanelStrings,type RichUiNoticeCode} from "./ui_locale_panels.js";
export {richUiPanelStringsEn,richUiNoticeCodes,type RichUiPanelStrings,type RichUiNoticeCode} from "./ui_locale_panels.js";
// AI and language-tool chrome strings live in a separate block (ui_locale_ai.ts) merged below.
import {richAiUiStringsEn,richAiUiParameters,type RichAiUiStrings} from "./ui_locale_ai.js";
export type {RichAiUiStrings} from "./ui_locale_ai.js";
// Editing-aid chrome strings (show blocks, invisible characters) live in ui_locale_editing_aids.ts.
import {richEditingAidsUiStringsEn,richEditingAidsUiParameters,type RichEditingAidsUiStrings} from "./ui_locale_editing_aids.js";
export type {RichEditingAidsUiStrings} from "./ui_locale_editing_aids.js";
// Editor shell chrome (menu bar, shortcut help, empty-line block menu) lives in ui_locale_shell.ts.
import {richShellUiStringsEn,richShellUiParameters,type RichShellUiStrings} from "./ui_locale_shell.js";
export type {RichShellUiStrings} from "./ui_locale_shell.js";
// Formatting-productivity chrome (special characters, format painter) lives in ui_locale_productivity.ts.
import {richProductivityUiStringsEn,richProductivityUiParameters,type RichProductivityUiStrings} from "./ui_locale_productivity.js";
export type {RichProductivityUiStrings} from "./ui_locale_productivity.js";
// Opt-in automatic Markdown paste chrome (post-paste notice, plain-text escape) lives in ui_locale_paste.ts.
import {richPasteUiStringsEn,type RichPasteUiStrings} from "./ui_locale_paste.js";
export type {RichPasteUiStrings} from "./ui_locale_paste.js";
// Opt-in "Image from URL" chrome (form status lines and typed refusals) lives in ui_locale_image_url.ts.
import {richImageUrlUiStringsEn,type RichImageUrlUiStrings} from "./ui_locale_image_url.js";
export type {RichImageUrlUiStrings} from "./ui_locale_image_url.js";
// Typed image-file ingest refusals (paste, drop, file selection) live in ui_locale_image_ingest.ts.
import {richImageIngestUiStringsEn,type RichImageIngestUiStrings} from "./ui_locale_image_ingest.js";
export type {RichImageIngestUiStrings} from "./ui_locale_image_ingest.js";
// Opt-in accessible peer-presence roster (participant list, join/leave announcements) lives in ui_locale_presence.ts.
import {richPresenceUiStringsEn,richPresenceUiParameters,type RichPresenceUiStrings} from "./ui_locale_presence.js";
export type {RichPresenceUiStrings} from "./ui_locale_presence.js";
// Opt-in emoji autocomplete and picker chrome lives in ui_locale_emoji.ts.
import {richEmojiUiStringsEn,richEmojiUiParameters,type RichEmojiUiStrings} from "./ui_locale_emoji.js";
export type {RichEmojiUiStrings} from "./ui_locale_emoji.js";
/** Every built-in chrome string. Templates use `{name}` placeholders only; there are no plural or select forms. */
export interface RichUiStrings extends RichUiPanelStrings, RichAiUiStrings, RichEditingAidsUiStrings, RichShellUiStrings, RichProductivityUiStrings, RichPasteUiStrings, RichPresenceUiStrings, RichImageUrlUiStrings, RichImageIngestUiStrings, RichEmojiUiStrings {
 readonly richEditorLabel:string;readonly richToolbarLabel:string;
 readonly richStatusReadOnly:string;readonly richStatusEditable:string;readonly richStatusOutcome:string;readonly richStatusReadOnlyOutcome:string;
 readonly richOperationFailed:string;
 /** Status line for a native refusal code without a `refusals` entry, used only by catalogs that supply `refusals`. */
 readonly refusalUnknown:string;
 readonly sharedEditorLabel:string;readonly sharedToolbarLabel:string;
 readonly sharedStatusReadOnly:string;readonly sharedStatus:string;readonly sharedStatusReadOnlyLive:string;
 readonly inputRuleRefused:string;readonly pasteLoss:string;
 readonly controlApply:string;readonly controlPanel:string;readonly controlMixedHint:string;readonly controlPreview:string;
 /** Handwritten math panel (Equation control with a host recognizer). */
 readonly inkArea:string;readonly inkRecognize:string;readonly inkClear:string;readonly inkUndo:string;readonly inkCandidates:string;readonly inkWorking:string;readonly inkNone:string;readonly inkFailed:string;readonly inkEmpty:string;
 readonly fieldChoose:string;readonly fieldMixed:string;readonly fieldMixedChoose:string;
 readonly selectionToolbarLabel:string;readonly contextMenuLabel:string;
 readonly slashLabel:string;readonly slashLoading:string;readonly slashCountOne:string;readonly slashCount:string;readonly slashEmpty:string;
 readonly slashUnavailable:string;readonly slashInapplicable:string;
 readonly mentionLabel:string;readonly mentionLoading:string;readonly mentionCountOne:string;readonly mentionCount:string;readonly mentionEmpty:string;
 readonly columnResizeLabel:string;readonly columnResizeValue:string;readonly columnResizePreview:string;readonly columnResizeBadge:string;
 readonly blockDragLabel:string;readonly blockDragHelp:string;readonly blockDragDragging:string;readonly blockDragMoved:string;
 readonly blockDragUnchanged:string;readonly blockDragCancelled:string;readonly blockDragNoTargets:string;
 readonly blockDragPickedUp:string;readonly blockDragPosition:string;
 readonly blockDragReadOnly:string;readonly blockDragUnknownBlock:string;readonly blockDragNotMovable:string;readonly blockDragInvalidTarget:string;
 readonly blockDragCyclic:string;readonly blockDragCrossContainer:string;readonly blockDragGrammar:string;readonly blockDragEmptiesSource:string;
 readonly blockDragItemLead:string;readonly blockDragBoundary:string;readonly blockDragNative:string;
 readonly blockDragTooMany:string;readonly blockDragLabelBlocks:string;readonly blockDragDraggingBlocks:string;readonly blockDragMovedBlocks:string;readonly blockDragPickedUpBlocks:string;
 // Image resize handles (image_resize.ts).
 readonly imageResizeLabel:string;readonly imageResizeValue:string;readonly imageResizeOriginal:string;readonly imageResizePreview:string;readonly imageResizeBadge:string;
 // Rich V4 page breaks and the opt-in print preview (page_break.ts, print.ts).
 readonly pageBreakLabel:string;readonly printPreviewLabel:string;
 // Rich V6 document title placeholder (render.ts).
 readonly documentTitlePlaceholder:string;readonly tableOfContentsLabel:string;readonly tableOfContentsEmpty:string;
 readonly embedGeneric:string;readonly embedVideo:string;readonly embedAudio:string;readonly embedIframe:string;readonly embedMath:string;readonly embedMermaid:string;readonly embedHtml:string;readonly embedUnavailable:string;readonly customBlockGeneric:string;readonly customBlockUnavailable:string;readonly htmlCommentLabel:string;readonly htmlBlockLabel:string;
 // Rich V6 notes (notes.ts).
 readonly notesLabel:string;readonly notesFootnotes:string;readonly notesEndnotes:string;readonly notesUnreferenced:string;readonly noteFootnoteLabel:string;readonly noteEndnoteLabel:string;readonly noteMissingLabel:string;readonly noteBackLabel:string;readonly noteSelected:string;readonly noteUnreferenced:string;readonly notesUnreferencedCount:string;
 /** Cross-reference target choices (`targets-v1`): the target kind, its number and its label. */
 readonly crossReferenceTargetHeading:string;readonly crossReferenceTargetBookmark:string;readonly crossReferenceTargetBookmarkUnnumbered:string;readonly crossReferenceTargetNote:string;readonly crossReferenceTargetNoteUnnumbered:string;readonly crossReferenceTargetCaption:string;readonly documentTitleRole:string;
 // Opt-in paged editing view (paged_view.ts).
 readonly pagedViewLabel:string;readonly pagedZoomOut:string;readonly pagedZoomIn:string;readonly pagedZoomReset:string;readonly pagedZoomValue:string;
 readonly pagedPreviousPage:string;readonly pagedNextPage:string;readonly pagedPageNumber:string;readonly pagedPageOf:string;readonly pagedPageStatus:string;
 // Opt-in footnote extension (footnote.ts): the notes list region and the marker/back-link names.
 readonly footnotesLabel:string;readonly footnoteReferenceLabel:string;readonly footnoteBackLabel:string;
 readonly gapBetween:string;readonly gapBefore:string;readonly gapAfter:string;readonly gapEmpty:string;readonly gapNameImage:string;readonly gapNameTable:string;readonly gapNameRule:string;readonly gapNamePageBreak:string;readonly gapNameTableOfContents:string;readonly gapNameHtmlComment:string;readonly gapNameEmbed:string;readonly gapNameCustomBlock:string;readonly gapNameHiddenTable:string;readonly typeAroundBefore:string;readonly typeAroundAfter:string;readonly atomSelectedImage:string;readonly atomSelectedImageAlt:string;readonly atomSelectedRule:string;readonly atomSelectedPageBreak:string;readonly atomSelectedTableOfContents:string;readonly atomSelectedHtmlComment:string;readonly htmlCommentDeleted:string;readonly htmlCommentsDeleted:string;readonly atomSelectedEmbed:string;readonly atomSelectedCustomBlock:string;readonly atomSelectedTable:string;readonly atomEditCaption:string;readonly atomEditCell:string;readonly footnoteSelected:string;readonly footnoteDeleted:string;readonly footnotesDeleted:string;
 // Opt-in scrollable table viewports (render.ts `scrollableTables`).
 readonly tableScrollRegion:string;readonly tableScrollLeft:string;readonly tableScrollRight:string;
 // Name of a task checkbox whose task text is empty (task_check_label.ts; non-empty tasks are named by their text).
 readonly taskCheckFallbackLabel:string;
}
export type RichUiStringKey=keyof RichUiStrings;
/** English defaults. Formatting these with no catalog reproduces the original output byte for byte. */
export const richUiStringsEn:Readonly<Required<RichUiStrings>>=Object.freeze({
 richEditorLabel:"Rich text editor",richToolbarLabel:"Rich text formatting",
 richStatusReadOnly:"Read-only · revision {revision}",richStatusEditable:"Editable · revision {revision}",
 richStatusOutcome:"{outcome} · revision {revision}",richStatusReadOnlyOutcome:"Read-only · {outcome} · revision {revision}",
 richOperationFailed:"Rich editor operation failed",
 refusalUnknown:"The editor refused this request ({code}).",
 sharedEditorLabel:"Shared rich text editor",sharedToolbarLabel:"Shared rich text controls",
 sharedStatusReadOnly:"Read-only · shared revision {revision}",
 sharedStatus:"Shared revision {revision} · {undo} undo · {pending} pending remote",
 sharedStatusReadOnlyLive:"Read-only · Shared revision {revision} · {undo} undo · {pending} pending remote",
 inputRuleRefused:"Typed text was kept; the Markdown shortcut was refused.",
 pasteLoss:"Pasted text into {target}; formatting loss: {losses}.",
 controlApply:"Apply {label}",controlPanel:"{label} formatting",controlMixedHint:"Mixed values: applying replaces this complete format.",controlPreview:"{label} preview",inkArea:"Handwriting area",inkRecognize:"Recognize",inkClear:"Clear",inkUndo:"Undo stroke",inkCandidates:"Recognized formulas",inkWorking:"Recognizing…",inkNone:"No formula recognized",inkFailed:"Recognition failed",inkEmpty:"Write a formula first",
 fieldChoose:"Choose…",fieldMixed:"Mixed",fieldMixedChoose:"Mixed — choose…",
 selectionToolbarLabel:"Selection formatting",contextMenuLabel:"Editor actions",
 slashLabel:"Commands",slashLoading:"Loading commands…",slashCountOne:"1 command available",slashCount:"{count} commands available",slashEmpty:"No matching commands",
 slashUnavailable:"{label} is not available here",slashInapplicable:"{label} is no longer applicable; only the typed trigger was removed",
 mentionLabel:"Mentions",mentionLoading:"Loading suggestions…",mentionCountOne:"1 suggestion available",mentionCount:"{count} suggestions available",mentionEmpty:"No matching suggestions",
 columnResizeLabel:"Resize column {index} of {count}",columnResizeValue:"{width} pixels",columnResizePreview:"{width} pixels (preview)",columnResizeBadge:"{width}px",
 blockDragLabel:"Move block",
 blockDragHelp:"Drag to move. Or press Enter to pick up, arrow keys to choose a position, Enter to drop, Escape to cancel. Alt+Shift+Up or Down moves one step.",
 blockDragDragging:"Dragging block.",blockDragMoved:"Block moved.",blockDragUnchanged:"Block left in place.",blockDragCancelled:"Move cancelled.",
 blockDragNoTargets:"No other position accepts this block.",blockDragPickedUp:"Picked up block. {count} positions available.",blockDragPosition:"Position {index} of {count}.",
 blockDragReadOnly:"The document is read-only.",blockDragUnknownBlock:"That block no longer exists.",blockDragNotMovable:"This block cannot be moved.",
 blockDragInvalidTarget:"Blocks cannot be dropped there.",blockDragCyclic:"A block cannot be moved inside itself.",
 blockDragCrossContainer:"Blocks can only be reordered within their container.",blockDragGrammar:"That container does not accept this block.",
 blockDragEmptiesSource:"Moving the last block would leave its container empty.",blockDragItemLead:"A list or task item must start with a text line.",
 blockDragBoundary:"The block is already at the edge of its container.",blockDragNative:"The editor refused the move.",
 blockDragTooMany:"Too many blocks to move at once.",blockDragLabelBlocks:"Move {count} blocks",blockDragDraggingBlocks:"Dragging {count} blocks.",
 blockDragMovedBlocks:"{count} blocks moved.",blockDragPickedUpBlocks:"Picked up {blocks} blocks. {count} positions available.",
 // Panels, notices and interchange status lines: see ui_locale_panels.ts.
 ...richUiPanelStringsEn,
 // Image resize handles (image_resize.ts).
 imageResizeLabel:"Resize image {index} of {count}",imageResizeValue:"{width} by {height} pixels",imageResizeOriginal:"{width} by {height} pixels (original size)",
 imageResizePreview:"{width} by {height} pixels (preview)",imageResizeBadge:"{width} × {height}",
 // Rich V4 page breaks and the opt-in print preview (page_break.ts, print.ts).
 pageBreakLabel:"Page break",printPreviewLabel:"Print preview: page boundaries are approximate",
 // Rich V6 document title placeholder (render.ts).
 documentTitlePlaceholder:"Title",tableOfContentsLabel:"Contents",tableOfContentsEmpty:"No headings yet",htmlCommentLabel:"HTML comment",htmlBlockLabel:"HTML element {name}",
 notesLabel:"Notes",notesFootnotes:"Footnotes",notesEndnotes:"Endnotes",notesUnreferenced:"Unreferenced notes",noteFootnoteLabel:"Footnote {number}",noteEndnoteLabel:"Endnote {number}",noteMissingLabel:"Missing note",noteBackLabel:"Back to reference {number}",
 noteSelected:"Note {number} selected. Press again to delete its reference.",noteUnreferenced:"Note {number} is no longer referenced; it is kept under Unreferenced notes.",notesUnreferencedCount:"{count} notes are no longer referenced; they are kept under Unreferenced notes.",
 crossReferenceTargetHeading:"Heading {number}: {label}",crossReferenceTargetBookmark:"Bookmark {number}: {label}",crossReferenceTargetBookmarkUnnumbered:"Bookmark: {label}",crossReferenceTargetNote:"Note {number}: {label}",crossReferenceTargetNoteUnnumbered:"Note: {label}",crossReferenceTargetCaption:"Caption {number}: {label}",
 embedGeneric:"Embed",embedVideo:"Video",embedAudio:"Audio",embedIframe:"Embedded page",embedMath:"Equation",embedMermaid:"Diagram",embedHtml:"HTML snippet",embedUnavailable:"Media unavailable",customBlockGeneric:"Custom block",customBlockUnavailable:"No preview available",documentTitleRole:"Document title",
 // Opt-in paged editing view (paged_view.ts).
 pagedViewLabel:"Page view",pagedZoomOut:"Zoom out",pagedZoomIn:"Zoom in",pagedZoomReset:"Reset zoom to 100%",pagedZoomValue:"{percent}%",
 pagedPreviousPage:"Previous page",pagedNextPage:"Next page",pagedPageNumber:"Page number",pagedPageOf:"of {count}",pagedPageStatus:"Page {page} of {count}",
 // Opt-in footnote extension (footnote.ts).
 footnotesLabel:"Footnotes",footnoteReferenceLabel:"Footnote {number}",footnoteBackLabel:"Back to reference {number}",
 gapBetween:"Between {before} and {after}",gapBefore:"Before {atom}",gapAfter:"After {atom}",gapEmpty:"Empty place for a paragraph",gapNameImage:"image",gapNameTable:"table",gapNameRule:"horizontal rule",gapNamePageBreak:"page break",gapNameTableOfContents:"contents",gapNameHtmlComment:"HTML comment",gapNameEmbed:"embed",gapNameCustomBlock:"custom block",gapNameHiddenTable:"hidden table",typeAroundBefore:"Insert paragraph before",typeAroundAfter:"Insert paragraph after",atomSelectedImage:"Image selected",atomSelectedImageAlt:"Image selected: {alt}",atomSelectedRule:"Horizontal rule selected",atomSelectedPageBreak:"Page break selected",atomSelectedTableOfContents:"Contents selected",atomSelectedEmbed:"Embed selected",atomSelectedCustomBlock:"Custom block selected",atomSelectedHtmlComment:"HTML comment selected",htmlCommentDeleted:"HTML comment deleted",htmlCommentsDeleted:"{count} HTML comments deleted",atomSelectedTable:"Table selected",atomEditCaption:"Editing the image caption",atomEditCell:"Editing the table cell",footnoteSelected:"Footnote {number} selected; press again to delete it",footnoteDeleted:"Footnote {number} deleted",footnotesDeleted:"{count} footnotes deleted",
 // Opt-in scrollable table viewports (render.ts `scrollableTables`).
 tableScrollRegion:"Table {number}",tableScrollLeft:"Scroll table {number} left",tableScrollRight:"Scroll table {number} right",
 // Name of a task checkbox whose task text is empty (task_check_label.ts).
 taskCheckFallbackLabel:"Task completed",
 // AI and language tools (separate block).
 ...richAiUiStringsEn,
 // Editing aids (separate block).
 ...richEditingAidsUiStringsEn,
 ...richShellUiStringsEn,
 // Formatting-productivity tools (separate block).
 ...richProductivityUiStringsEn,
 // Automatic Markdown paste (separate block).
 ...richPasteUiStringsEn,
 // Accessible peer-presence roster (separate block).
 ...richPresenceUiStringsEn,
 // Image from URL (separate block).
 ...richImageUrlUiStringsEn,
 // Typed image-file ingest refusals (separate block).
 ...richImageIngestUiStringsEn,
 // Emoji autocomplete and picker (separate block).
 ...richEmojiUiStringsEn,
});
/** Placeholders each template may use. Anything else in braces is rejected. */
const parameters:Readonly<Partial<Record<RichUiStringKey,readonly string[]>>>={
 richStatusReadOnly:["revision"],richStatusEditable:["revision"],refusalUnknown:["code"],richStatusOutcome:["outcome","revision"],richStatusReadOnlyOutcome:["outcome","revision"],
 sharedStatusReadOnly:["revision"],sharedStatus:["revision","undo","pending"],sharedStatusReadOnlyLive:["revision","undo","pending"],
 pasteLoss:["target","losses"],controlApply:["label"],controlPanel:["label"],controlPreview:["label"],slashCount:["count"],mentionCount:["count"],slashUnavailable:["label"],slashInapplicable:["label"],
 columnResizeLabel:["index","count"],columnResizeValue:["width"],columnResizePreview:["width"],columnResizeBadge:["width"],
 blockDragPickedUp:["count"],blockDragPosition:["index","count"],
 blockDragLabelBlocks:["count"],blockDragDraggingBlocks:["count"],blockDragMovedBlocks:["count"],blockDragPickedUpBlocks:["blocks","count"],
 footnoteReferenceLabel:["number"],footnoteBackLabel:["number"],gapBetween:["before","after"],gapBefore:["atom"],gapAfter:["atom"],atomSelectedImageAlt:["alt"],footnoteSelected:["number"],footnoteDeleted:["number"],footnotesDeleted:["count"],htmlCommentsDeleted:["count"],htmlBlockLabel:["name"],noteFootnoteLabel:["number"],noteEndnoteLabel:["number"],noteBackLabel:["number"],noteSelected:["number"],noteUnreferenced:["number"],notesUnreferencedCount:["count"],crossReferenceTargetHeading:["number","label"],crossReferenceTargetBookmark:["number","label"],crossReferenceTargetBookmarkUnnumbered:["label"],crossReferenceTargetNote:["number","label"],crossReferenceTargetNoteUnnumbered:["label"],crossReferenceTargetCaption:["number","label"],
 tableScrollRegion:["number"],tableScrollLeft:["number"],tableScrollRight:["number"],
 ...richUiPanelParameters,
 // Image resize handles (image_resize.ts).
 pagedZoomValue:["percent"],pagedPageOf:["count"],pagedPageStatus:["page","count"],
 imageResizeLabel:["index","count"],imageResizeValue:["width","height"],imageResizeOriginal:["width","height"],imageResizePreview:["width","height"],imageResizeBadge:["width","height"],
 // AI and language tools (separate block).
 ...richAiUiParameters,
 // Editing aids (separate block).
 ...richEditingAidsUiParameters,
 ...richShellUiParameters,
 // Formatting-productivity tools (separate block).
 ...richProductivityUiParameters,
 // Accessible peer-presence roster (separate block).
 ...richPresenceUiParameters,
 // Emoji autocomplete and picker (separate block).
 ...richEmojiUiParameters,
};
/** Ids of `standardRichSlashPicks`; other provider items carry their own labels. */
export type RichStandardSlashItemId="paragraph"|"heading-1"|"heading-2"|"heading-3"|"bullet-list"|"numbered-list"|"task-list"|"blockquote"|"code-block"|"horizontal-rule"|"table"|"details"|"page-break"|"image-url"|"footnote";
const slashIds:ReadonlySet<string>=new Set(["paragraph","heading-1","heading-2","heading-3","bullet-list","numbered-list","task-list","blockquote","code-block","horizontal-rule","table","details","page-break","image-url","footnote"]);
export interface RichUiFieldStrings {
 readonly label?:string;readonly placeholder?:string;
 /** Select option labels keyed by the option's existing value. */
 readonly options?:Readonly<Record<string,string>>;
}
/** Presentation for one admitted toolbar control, keyed by its stable control id. */
export interface RichUiControlStrings {
 readonly label?:string;readonly mixedHint?:string;
 /** Only for controls with `fields`; keyed by field id. */
 readonly fields?:Readonly<Record<string,RichUiFieldStrings>>;
}
export interface RichUiSlashItemStrings {readonly label?:string;readonly description?:string;readonly keywords?:readonly string[]}
export type RichUiDirection="ltr"|"rtl";
export interface RichUiOptions {
 /** BCP 47 language of the chrome (for example "ar"). Set as `lang` on chrome elements only. */
 readonly lang?:string;
 /** Chrome direction. Mirrors toolbars, menus and popups; never the editing surface or blocks. */
 readonly direction?:RichUiDirection;
 /** Partial override of `richUiStringsEn`. Unknown keys are rejected. */
 readonly strings?:Partial<RichUiStrings>;
 /**
  * Toolbar control presentation by stable control id. Ids the mounted toolbar does not admit are inert, so one
  * catalog can serve several toolbar profiles; fields and options of an admitted control are checked exactly.
  */
 readonly controls?:Readonly<Record<string,RichUiControlStrings>>;
 /** Standard slash-command item presentation by item id. */
 readonly slashItems?:Readonly<Partial<Record<RichStandardSlashItemId,RichUiSlashItemStrings>>>;
 /** End-user labels for interchange notice codes shown in status lines. Unlabelled codes display as the code. */
 readonly notices?:Readonly<Partial<Record<RichUiNoticeCode,string>>>;
 /**
  * End-user messages for stable refusal codes (`breditor_rich.read_only`, relay codes such as `permission_denied`)
  * when a status line would otherwise show the developer `Error.message`. Keys are lowercase dotted codes.
  * Supplying this map (even empty) also opts in to the `refusalUnknown` fallback: a native code
  * (`breditor_rich.*`, `breditor_wasm.*`) without an entry is shown through that template with the code visible.
  */
 readonly refusals?:Readonly<Record<string,string>>;
 /**
  * Special-character picker names: `categories` by category id and `characters` by the character itself
  * (for example `{"€":"Euro"}`). Entries for characters or categories a picker does not show are inert.
  */
 readonly specialCharacters?:Readonly<{categories?:Readonly<Record<string,string>>;characters?:Readonly<Record<string,string>>}>;
}
type Values=Readonly<Record<string,string|number>>;
interface Presentation {readonly id:string;readonly label:string;readonly type?:"text"|"number";readonly mixedHint?:string;readonly fields?:readonly {readonly id:string;readonly label:string;readonly placeholder?:string;readonly options?:readonly {readonly value:string;readonly label:string}[]}[]}
/** A validated, frozen catalog. Obtain one with `resolveRichUi`; editors expose theirs through `uiLocale()`. */
export interface RichUiLocale {
 readonly lang:string|null;readonly direction:RichUiDirection|null;readonly strings:Readonly<RichUiStrings>;
 /** Format one template. Values are inserted verbatim in a single pass. */
 text(key:RichUiStringKey,values?:Values):string;
 /** Copy a toolbar control presentation with catalog labels applied; unchanged when the catalog has no entry. */
 control<T extends Presentation>(control:T):T;
 slashItem<T extends {readonly id:string;readonly label:string;readonly description?:string;readonly keywords?:readonly string[]}>(item:T):T;
 /** Set `dir`/`lang` on one chrome element when the catalog names them. Never call this on editable content. */
 applyChrome(element:HTMLElement):void;
 /** Reject entries for an admitted control whose field or option it does not have. Entries for absent controls are inert. */
 checkControls(controls:readonly Presentation[]):void;
 /**
  * End-user text for a failure shown in a status line: a catalog-keyed panel refusal, else a `refusals` entry for
  * the error's stable `code` (or a message that is itself a code), else, when the catalog supplies `refusals`, the
  * `refusalUnknown` template for a native code without an entry, else the error's English developer message,
  * else `otherwise` for non-Error values. Never changes the thrown error.
  */
 describe(error:unknown,otherwise:string):string;
 /** End-user label for an interchange notice code; the code itself when the catalog has none. */
 notice(code:string):string;
 /** Catalog name of a special-character category (by id) or character (by the character), else `fallback`. */
 specialCharacterLabel?(kind:"category"|"character",key:string,fallback:string):string;
}
const MAX_TEXT=512,MAX_ENTRIES=256;
const lang=/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8}){0,7}$/;
const record=(value:unknown,what:string,limit=MAX_ENTRIES):Readonly<Record<string,unknown>>=>{
 if(value===null||typeof value!=="object"||Array.isArray(value)||Object.getPrototypeOf(value)!==Object.prototype&&Object.getPrototypeOf(value)!==null)throw new TypeError(`Expected ${what} to be a plain object`);
 const keys=Object.keys(value);if(keys.length>limit)throw new RangeError(`Too many ${what} entries`);return value as Record<string,unknown>;
};
const only=(value:Readonly<Record<string,unknown>>,allowed:readonly string[],what:string):void=>{for(const key of Object.keys(value))if(!allowed.includes(key))throw new TypeError(`Unknown ${what} key ${JSON.stringify(key)}`);};
const plain=(value:unknown,what:string):string=>{
 if(typeof value!=="string"||!value.trim()||value.length>MAX_TEXT)throw new TypeError(`Expected ${what} to be a nonempty string of at most ${MAX_TEXT} characters`);
 if(/[\u0000-\u0008\u000B-\u001F\u007F]/.test(value))throw new TypeError(`Expected ${what} without control characters`);
 return value;
};
const template=(key:RichUiStringKey,value:unknown):string=>{
 const text=plain(value,`UI string ${key}`),allowed=parameters[key]??[];
 const stripped=text.replace(/\{([A-Za-z]+)\}/g,(_match,name:string)=>{if(!allowed.includes(name))throw new TypeError(`UI string ${key} uses unknown placeholder {${name}}`);return "";});
 if(/[{}]/.test(stripped))throw new TypeError(`UI string ${key} has an unmatched brace; only {name} placeholders are supported`);
 return text;
};
const format=(text:string,values:Values|undefined):string=>values?text.replace(/\{([A-Za-z]+)\}/g,(match,name:string)=>Object.prototype.hasOwnProperty.call(values,name)?String(values[name]):match):text;
const freezeField=(value:unknown,where:string):RichUiFieldStrings=>{
 const field=record(value,where);only(field,["label","placeholder","options"],where);
 const options=field["options"]===undefined?undefined:record(field["options"],`${where}.options`);
 return Object.freeze({...(field["label"]!==undefined?{label:plain(field["label"],`${where}.label`)}:{}),...(field["placeholder"]!==undefined?{placeholder:plain(field["placeholder"],`${where}.placeholder`)}:{}),
  ...(options?{options:Object.freeze(Object.fromEntries(Object.entries(options).map(([option,label])=>[option,plain(label,`${where}.options.${option}`)])))}:{})});
};
const freezeControl=(id:string,value:unknown):RichUiControlStrings=>{
 if(!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(id))throw new TypeError(`Expected a toolbar control id, not ${JSON.stringify(id)}`);
 const where=`UI control ${JSON.stringify(id)}`,control=record(value,where);only(control,["label","mixedHint","fields"],where);
 const fields=control["fields"]===undefined?undefined:record(control["fields"],`${where}.fields`);
 return Object.freeze({...(control["label"]!==undefined?{label:plain(control["label"],`${where}.label`)}:{}),...(control["mixedHint"]!==undefined?{mixedHint:plain(control["mixedHint"],`${where}.mixedHint`)}:{}),
  ...(fields?{fields:Object.freeze(Object.fromEntries(Object.entries(fields).map(([field,entry])=>[field,freezeField(entry,`${where}.fields.${field}`)])))}:{})});
};
const freezeSlash=(id:string,value:unknown):RichUiSlashItemStrings=>{
 if(!slashIds.has(id))throw new TypeError(`Unknown standard slash-command item ${JSON.stringify(id)}`);
 const where=`UI slash item ${id}`,item=record(value,where);only(item,["label","description","keywords"],where);
 const keywords=item["keywords"];
 if(keywords!==undefined&&(!Array.isArray(keywords)||keywords.length>32))throw new TypeError(`Expected ${where}.keywords to be an array of at most 32 strings`);
 return Object.freeze({...(item["label"]!==undefined?{label:plain(item["label"],`${where}.label`)}:{}),...(item["description"]!==undefined?{description:plain(item["description"],`${where}.description`)}:{}),
  ...(keywords!==undefined?{keywords:Object.freeze((keywords as unknown[]).map((word,index)=>plain(word,`${where}.keywords[${index}]`)))}:{})});
};
/** Registered brands, so a locale or panel refusal from another copy of this module is still recognized. */
const localeBrand=Symbol.for("breditor.richUiLocale"),errorBrand=Symbol.for("breditor.richUiError");
// Local and shared code-block controls retain their existing command option values.
const codePolicyAliases=new Map([
 ["rejectFormatted","reject_formatted"],["reject_formatted","rejectFormatted"],
 ["removeFormats","remove_formats"],["remove_formats","removeFormats"],
]);
function alternateControlOption(control:string,field:string,option:string):string{
 return control==="code-block"&&field==="policy"?codePolicyAliases.get(option)??option:option;
}
class Locale implements RichUiLocale {
 readonly [localeBrand]=true;
 readonly lang:string|null;readonly direction:RichUiDirection|null;readonly strings:Readonly<RichUiStrings>;
 readonly #controls:Readonly<Record<string,RichUiControlStrings>>;readonly #slash:Readonly<Record<string,RichUiSlashItemStrings>>;
 readonly #notices:Readonly<Record<string,string>>;readonly #refusals:Readonly<Record<string,string>>;
 /** Whether the catalog supplied `refusals`, which opts in to the `refusalUnknown` fallback for native codes. */
 readonly #refusalFallback:boolean;
 readonly #specialCategories:Readonly<Record<string,string>>;readonly #specialCharacters:Readonly<Record<string,string>>;
 constructor(options:RichUiOptions|undefined){
  const value=options===undefined?{}:record(options,"UI options");only(value,["lang","direction","strings","controls","slashItems","notices","refusals","specialCharacters"],"UI option");
  if(value["lang"]!==undefined&&(typeof value["lang"]!=="string"||!lang.test(value["lang"])))throw new TypeError("Expected a BCP 47 UI language tag");
  if(value["direction"]!==undefined&&value["direction"]!=="ltr"&&value["direction"]!=="rtl")throw new TypeError("Expected UI direction ltr or rtl");
  const known=Object.keys(richUiStringsEn),strings=value["strings"]===undefined?{}:record(value["strings"],"UI strings",Math.max(MAX_ENTRIES,known.length));
  only(strings,known,"UI string");
  const resolved={...richUiStringsEn} as Record<RichUiStringKey,string>;
  for(const [key,text] of Object.entries(strings))resolved[key as RichUiStringKey]=template(key as RichUiStringKey,text);
  const controls=value["controls"]===undefined?{}:record(value["controls"],"UI controls"),slash=value["slashItems"]===undefined?{}:record(value["slashItems"],"UI slash items");
  this.lang=(value["lang"] as string|undefined)??null;this.direction=(value["direction"] as RichUiDirection|undefined)??null;this.strings=Object.freeze(resolved);
  this.#controls=Object.freeze(Object.fromEntries(Object.entries(controls).map(([id,entry])=>[id,freezeControl(id,entry)])));
  this.#slash=Object.freeze(Object.fromEntries(Object.entries(slash).map(([id,entry])=>[id,freezeSlash(id,entry)])));
  [this.#notices,this.#refusals]=codeMaps(value);
  this.#refusalFallback=value["refusals"]!==undefined;
  [this.#specialCategories,this.#specialCharacters]=specialCharacterMaps(value["specialCharacters"]);
  Object.freeze(this);
 }
 text(key:RichUiStringKey,values?:Values):string{const text=this.strings[key];if(typeof text!=="string")throw new TypeError(`Unknown UI string ${String(key)}`);return format(text,values);}
 control<T extends Presentation>(control:T):T{
  const entry=Object.prototype.hasOwnProperty.call(this.#controls,control.id)?this.#controls[control.id]:undefined;if(!entry)return control;
  const fields=control.fields?.map(field=>{const local=entry.fields?.[field.id];if(!local)return field;
   const options=local.options;
   return Object.freeze({...field,...(local.label?{label:local.label}:{}),...(local.placeholder?{placeholder:local.placeholder}:{}),...(field.options&&options?{options:Object.freeze(field.options.map(option=>{
    // Own keys only: option values can be host tokens (embed styles), so `constructor` must not read Object.prototype.
    const own=(key:string|undefined):string|undefined=>key!==undefined&&Object.prototype.hasOwnProperty.call(options,key)?options[key]:undefined;
    const label=own(option.value)??own(alternateControlOption(control.id,field.id,option.value));
    return label?Object.freeze({...option,label}):option;
   }))}:{})});});
  return Object.freeze({...control,...(entry.label?{label:entry.label}:{}),...(entry.mixedHint?{mixedHint:entry.mixedHint}:{}),...(fields?{fields:Object.freeze(fields)}:{})}) as T;
 }
 slashItem<T extends {readonly id:string;readonly label:string;readonly description?:string;readonly keywords?:readonly string[]}>(item:T):T{
  const entry=Object.prototype.hasOwnProperty.call(this.#slash,item.id)?this.#slash[item.id]:undefined;if(!entry)return item;
  return Object.freeze({...item,...(entry.label?{label:entry.label}:{}),...(entry.description?{description:entry.description}:{}),...(entry.keywords?{keywords:entry.keywords}:{})}) as T;
 }
 describe(error:unknown,otherwise:string):string{
  const tag=error!==null&&typeof error==="object"?panelTag(error):undefined;if(tag&&Object.prototype.hasOwnProperty.call(this.strings,tag.key))return this.text(tag.key,tag.values);
  if(error!==null&&typeof error==="object"){
   let code:unknown;try{code=(error as {code?:unknown}).code;}catch{/* A released native error has no readable code. */}
   if(typeof code==="string"&&Object.prototype.hasOwnProperty.call(this.#refusals,code))return this.#refusals[code]!;
   // A typed shared limit code (for example `breditor_shared.history_limit`) falls back to a catalog written for the
   // single `breditor_shared.limit` code that shared limit refusals used before they were typed.
   if(typeof code==="string"&&sharedLimitCode.test(code)&&Object.prototype.hasOwnProperty.call(this.#refusals,"breditor_shared.limit"))return this.#refusals["breditor_shared.limit"]!;
   if(error instanceof Error&&Object.prototype.hasOwnProperty.call(this.#refusals,error.message))return this.#refusals[error.message]!;
   // Unknown native code: keep the code visible instead of the payload-free English boundary message.
   const native=typeof code==="string"&&nativeRefusalCode.test(code)?code:error instanceof Error&&nativeRefusalCode.test(error.message)?error.message:undefined;
   if(this.#refusalFallback&&native!==undefined)return this.text("refusalUnknown",{code:native});
  }
  return error instanceof Error?error.message:otherwise;
 }
 specialCharacterLabel(kind:"category"|"character",key:string,fallback:string):string{const map=kind==="category"?this.#specialCategories:this.#specialCharacters;return Object.prototype.hasOwnProperty.call(map,key)?map[key]!:fallback;}
 notice(code:string):string{return Object.prototype.hasOwnProperty.call(this.#notices,code)?this.#notices[code]!:code;}
 applyChrome(element:HTMLElement):void{if(this.direction)element.dir=this.direction;if(this.lang)element.lang=this.lang;}
 checkControls(controls:readonly Presentation[]):void{
  const byId=new Map(controls.map(control=>[control.id,control]));
  for(const [id,entry] of Object.entries(this.#controls)){
   // One catalog may serve several toolbar profiles: entries for controls this toolbar omits are inert.
   const control=byId.get(id);if(!control)continue;
   for(const [field,local] of Object.entries(entry.fields??{})){
    const definition=control.fields?.find(candidate=>candidate.id===field);
    if(!definition)throw new TypeError(`UI control ${JSON.stringify(id)} has no field ${JSON.stringify(field)}`);
    for(const option of Object.keys(local.options??{})){
     const alternate=alternateControlOption(id,field,option);
     if(!definition.options?.some(candidate=>candidate.value===option||candidate.value===alternate))throw new TypeError(`UI control ${JSON.stringify(id)} field ${JSON.stringify(field)} has no option ${JSON.stringify(option)}`);
    }
   }
  }
 }
}
// ---- Special-character names (see formatting_productivity.ts) ----
function specialCharacterMaps(value:unknown):[Readonly<Record<string,string>>,Readonly<Record<string,string>>]{
 if(value===undefined)return [Object.freeze({}),Object.freeze({})];
 const entry=record(value,"UI special characters");only(entry,["categories","characters"],"UI special-character");
 const categories=entry["categories"]===undefined?{}:record(entry["categories"],"UI special-character categories",64);
 const characters=entry["characters"]===undefined?{}:record(entry["characters"],"UI special-character names",4096);
 for(const id of Object.keys(categories))if(!/^[a-z][a-z0-9-]{0,31}$/.test(id))throw new TypeError(`Expected a special-character category id, not ${JSON.stringify(id)}`);
 for(const key of Object.keys(characters))if(!key||key.length>16||/[\u0000-\u001F\u007F-\u009F]/.test(key))throw new TypeError(`Expected a special character key, not ${JSON.stringify(key)}`);
 const freeze=(map:Readonly<Record<string,unknown>>,what:string)=>Object.freeze(Object.fromEntries(Object.entries(map).map(([key,text])=>[key,plain(text,`${what} ${key}`)])));
 return [freeze(categories,"UI special-character category"),freeze(characters,"UI special-character name")];
}
// ---- Panel refusals and notice/refusal code maps (see ui_locale_panels.ts) ----
const codePattern=/^[a-z][a-z0-9_-]{0,63}(?:\.[a-z0-9_-]{1,63}){0,3}$/;
/** Stable refusal codes minted by the Rust/Wasm boundary and its JavaScript wrapper. */
const nativeRefusalCode=/^breditor_(?:rich|wasm|shared)\.[a-z0-9_]{1,63}$/;
const sharedLimitCode=/^breditor_shared\.[a-z]+_limit$/;
function codeMaps(value:Readonly<Record<string,unknown>>):[Readonly<Record<string,string>>,Readonly<Record<string,string>>]{
 const notices=value["notices"]===undefined?{}:record(value["notices"],"UI notices"),refusals=value["refusals"]===undefined?{}:record(value["refusals"],"UI refusals");
 only(notices,richUiNoticeCodes,"UI notice");
 for(const code of Object.keys(refusals))if(!codePattern.test(code))throw new TypeError(`Expected a stable refusal code, not ${JSON.stringify(code)}`);
 const freeze=(map:Readonly<Record<string,unknown>>,what:string)=>Object.freeze(Object.fromEntries(Object.entries(map).map(([code,text])=>[code,plain(text,`${what} ${code}`)])));
 return [freeze(notices,"UI notice"),freeze(refusals,"UI refusal")];
}
interface PanelTag {readonly key:RichUiStringKey;readonly values:Values|undefined}
function panelTag(error:object):PanelTag|undefined{
 let tag:unknown;try{tag=(error as Record<symbol,unknown>)[errorBrand];}catch{return undefined;}
 return tag!==null&&typeof tag==="object"&&typeof (tag as PanelTag).key==="string"?tag as PanelTag:undefined;
}
/**
 * A panel refusal the end user sees in a status line. The thrown `Error.message` stays the English developer text
 * (the default template); `RichUiLocale.describe` shows the catalog's text for the same key.
 */
export function richUiError(key:RichUiStringKey,values?:Values,Kind:ErrorConstructor=Error):Error{
 return tagRichUiError(new Kind(format(richUiStringsEn[key],values)),key,values);
}
/** Tag an existing error (for example a typed refusal subclass) so `RichUiLocale.describe` shows the catalog text for `key`. */
export function tagRichUiError<E extends Error>(error:E,key:RichUiStringKey,values?:Values):E{
 Object.defineProperty(error,errorBrand,{value:Object.freeze({key,values:values?Object.freeze({...values}):undefined})});return error;
}
/** The English, direction-neutral locale used when no catalog is supplied. */
export const defaultRichUi:RichUiLocale=new Locale(undefined);
/** Validate a catalog once. Throws TypeError/RangeError before any DOM is created. */
export function resolveRichUi(options?:RichUiOptions|RichUiLocale):RichUiLocale{
 if(options===undefined)return defaultRichUi;
 if(options instanceof Locale)return options;
 // A locale validated by another copy of this module (a second bundle, or source next to built output).
 if(options!==null&&typeof options==="object"&&(options as unknown as Record<symbol,unknown>)[localeBrand]===true&&Object.isFrozen(options))return options as RichUiLocale;
 return new Locale(options as RichUiOptions);
}
/** Nearest explicit chrome direction: an element's own `dir`, else the closest ancestor's. `auto` reads as ltr. */
export function richChromeIsRtl(element:Element):boolean{return element.closest("[dir]")?.getAttribute("dir")?.toLowerCase()==="rtl";}

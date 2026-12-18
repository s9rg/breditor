import type {RichCustomBlockManifest} from "./custom_block.js";
import type {RichCommand,FlowPosition} from "./commands.js";
import type {RichWritingToolsRead} from "./writing_tools_types.js";
export type {RichWritingToolsRead,RichWritingCounts,RichWritingHeading} from "./writing_tools_types.js";
import type {RichRetainedAssetReferencesRead} from "./retained_asset_references_types.js";
export type {RichRetainedAssetReferencesRead,RichRetainedAssetReference} from "./retained_asset_references_types.js";
export type {RichCommand,RichTriggerCompositeKind,RichTriggerCompositeCommand,RichCommandGroupKind,RichCommandGroupStep,RichSelectionFormatChange,FormatLiteral,ImageAlt,ImageSize,TextDraft,ImageDraft,TableColumnDraft,TableCellDraft,TableRowDraft,TableDraft,FlowDraft,FlowPosition,ClipboardAllocation} from "./commands.js";
/** Initialized generated Wasm module; pass the same instance for all owners using it. */
export interface RichWasmModule {
  readonly BreditorRichProfile: {fromBootstrapJson(input: string): unknown;fromStandardBootstrapJsonV1?(input:string):unknown;fromStructuralBootstrapJsonV2?(input:string):unknown;fromStandardStructuralBootstrapJsonV2?(input:string):unknown;fromLayoutBootstrapJsonV3?(input:string):unknown;fromStandardLayoutBootstrapJsonV3?(input:string):unknown;fromBootstrapJsonV4?(input:string):unknown;fromStandardBootstrapJsonV4?(input:string):unknown;fromBootstrapJsonV5?(input:string):unknown;fromStandardBootstrapJsonV5?(input:string):unknown};
}
export type RichCommandOutcome = "content" | "selection" | "typing" | "undo" | "redo" | "unchanged";
export interface RichPoint {block: string; offset: string; affinity: "before" | "after"}
export interface RichCell {table: string; row: string; column: string}
/** `gap` (docs/RICH_GAP_CURSOR.md) appears only when the core reports `gapCursorVersion()==="1"` and the mount opts in. */
export type RichSelection = {kind: "text"; anchor: RichPoint; focus: RichPoint} | {kind: "node"; block: string} | {kind: "grid"; anchor: RichCell; focus: RichCell} | {kind: "gap"; parent: FlowPosition["parent"]; before: string | null};
export type RichSelectionPolicy="original"|"document-v1";
export type RichHistoryPolicy="explicit"|"typing-v1";
/** Refused means literal input committed; report separately and never retry it. */
export type RichInputRuleOutcome="unchanged"|"inserted"|"applied"|"refused";
/** Explicitly selected native input-rule policies; never a saved document setting. */
export type RichInputRuleId="markdown-v1"|"autolink-v1"|"typography-v1";
/** Quote preset, or a custom pair of single non-ASCII scalars with optional inner no-break spacing. */
export type RichTypographyQuotes="english"|"german"|"french"|"swiss"|"polish"|{readonly double:readonly [string,string];readonly single:readonly [string,string];readonly space?:"nbsp"|"narrow-nbsp"};
/** `typography-v1` selection: `include` (groups or rule names) replaces the default groups, `exclude` removes. */
export interface RichTypographyOptions {readonly include?:readonly string[];readonly exclude?:readonly string[];readonly quotes?:RichTypographyQuotes}
/** Explicit native matching intent; never a persisted editor command. */
/** `unicode:"canonical"` (literal mode only) matches canonically equivalent (NFD) whole grapheme clusters and, when case-insensitive, uses full Unicode case folding; absent or `"exact"` keeps code-point matching (docs/RICH_SEARCH.md). */
export interface RichSearchQuery {pattern:string;mode:"literal"|"regex";caseSensitive:boolean;wholeWords:boolean;unicode?:"exact"|"canonical"}
export interface RichSearchReplacement {text:string;mode:"literal"|"captures"}
/** Read-only metadata is not an edit/navigation credential; retain the opaque result object. */
export interface RichSearchMetadata {
 readonly format:"breditor/rich-search-results";readonly formatVersion:1;
 readonly schema:Readonly<{name:string;version:number;fingerprint:string}>;readonly document:string;
 readonly count:string;readonly captureCount:string;
 readonly matches:readonly Readonly<{block:string;start:string;end:string}>[];
}
/** Independently disposable native read. Frozen metadata remains readable after disposal. */
export interface RichSearchResults {
 metadata():RichSearchMetadata;
 navigate(active:string|null,direction:"next"|"previous",wrap:boolean):string|null;
 /**
  * Decimal count of matches that replacement must leave unchanged (footnote anchors, or hits whose
  * replacement would inherit a mention or footnote format): Replace One refuses each of them and
  * Replace All refuses the whole request while any exist. Independent of the replacement. Implemented by the native local and shared
  * results; optional so host-implemented results stay valid. Throws once the result is disposed.
  */
 protectedCount?():string;
 dispose():void;
}
/** Pure schema-admitted source content. This carries no destination allocation or edit authority. */
export interface RichClipboardTransfer {format:"breditor/rich-clipboard-transfer";formatVersion:1;kind:"text"|"flow"|"grid";structuredJson:string;plainText:string}
export type RichDocumentSelection=RichSelection|Readonly<{kind:"document"}>;
export interface RichProfileDescriptor {kind: "rich"; abiVersion: 1; schema: {name: string; version: number}; schemaFingerprint: string;richLanguageVersion?:2|3|4|5|6;taskStructureVersion?:1;blockLayoutVersion?:1;listNumberingVersion?:1;listMarkerVersion?:1;mentionKindVersion?:1;documentTitleVersion?:1;skipItemVersion?:1;editableRangeVersion?:1;inlineBookmarkVersion?:1;textLanguageVersion?:1;imageLinkVersion?:1;detailsVersion?:1;mentionVersion?:1;tableCaptionVersion?:1;pageBreakVersion?:1;bookmarkVersion?:1;linkPolicyVersion?:2;crossReferenceVersion?:1|2}
/** Closed native intent. Omission keeps, null clears; bounds are enforced in Rust. */
export interface RichBlockLayoutPatch {alignment?:"start"|"center"|"end"|"justify"|"left"|"right"|null;direction?:"ltr"|"rtl"|"auto"|null;indent?:number|null;lineHeightPercent?:number|null}
/** Closed rich V4 ordered-list marker families (CSS `list-style-type` keywords); rich V6 also admits
 * `decimal-leading-zero` (01, 02, … 10). */
export type RichListNumberStyle="decimal"|"lower-alpha"|"upper-alpha"|"lower-roman"|"upper-roman"|"decimal-leading-zero";
/** Closed rich V6 stored bullet markers (CSS `list-style-type` keywords and HTML `<ul type>` tokens). */
export type RichBulletStyle="disc"|"circle"|"square";
/** One bullet list's stored V6 marker; `null` clears it (the derived depth cycle shows again). */
export interface RichBulletStylePatch {list:string;style:RichBulletStyle|null}
/** One list item's explicit V6 ordinal (HTML `<li value>`); `null` clears it. Shown only inside an
 * ordered list, where the following items count on from it. */
export interface RichListItemValuePatch {item:string;value:number|null}
/** One ordered list's numbering intent. Omission keeps; a null style clears it; `reversed:false`
 * removes reversal; `start` sets the explicit first ordinal. At least one change is required. */
export interface RichListNumberingPatch {list:string;style?:RichListNumberStyle|null;reversed?:boolean;start?:number;
 /** Rich V6 only: store legal multi-level numbering (`1.`, `1.2.`, `1.2.3.`) on this list and the ordered
  * lists nested in its items; `false` removes it. */
 legal?:boolean}
/** Rich V4 image link of one image. `href` is a canonical absolute HTTP(S) URL (see
 * `canonicalImageLinkHref`), or `null` to remove the link; `newWindow` is only allowed with an href. */
export type RichImageLinkIntent={image:string;href:string;newWindow?:boolean}|{image:string;href:null};
export type RichLayoutFieldState<T>={kind:"unavailable"}|{kind:"mixed"}|{kind:"uniform";value:T|null};
export interface RichBlockLayoutStateRead {
 format:"breditor/rich-block-layout-state";formatVersion:1;schema:{name:string;version:number;fingerprint:string};blocks:string;
 alignment:RichLayoutFieldState<NonNullable<RichBlockLayoutPatch["alignment"]>>;direction:RichLayoutFieldState<NonNullable<RichBlockLayoutPatch["direction"]>>;
 indent:RichLayoutFieldState<number>;lineHeightPercent:RichLayoutFieldState<number>;
}
/** Exact Rust-derived property state; all-present mixed values remain active. */
export type RichInlineFormatState = {kind:"unavailable"}|{kind:"unset"}|{kind:"uniform";format:import("./commands.js").FormatLiteral}|{kind:"mixed";presentEverywhere:boolean};
/** Read binding only, never a compiled proof or a mutation observation token. */
export interface RichInlineFormatStateRead {format:"breditor/rich-inline-format-state";formatVersion:1;schema:{name:string;version:number;fingerprint:string};formatKind:string;state:RichInlineFormatState}
/** Distinct coverage-aware state; the original node/grid-unavailable family is not widened. */
export interface RichSelectionFormatStateRead extends Omit<RichInlineFormatStateRead,"format"> {format:"breditor/rich-selection-format-state"}
/**
 * Combined standard subscript/superscript state (Rust `inspect_standard_script_v1`), with the applicability of
 * the selection-format read. `mixed` reports whether any character carries each script and whether one carries
 * both (a stored conflict). Read binding only, never a mutation observation token.
 */
export type RichStandardScriptState={kind:"unavailable"}|{kind:"baseline"}|{kind:"subscript"}|{kind:"superscript"}|{kind:"mixed";conflicting:boolean;subscript:boolean;superscript:boolean};
export interface RichStandardScriptStateRead {format:"breditor/standard-script-state";formatVersion:1;schema:{name:string;version:number;fingerprint:string};state:RichStandardScriptState}
export type RichCoverageDomain={kind:"document"}|{kind:"cell";table:string;row:string;column:string}|{kind:"caption";image:string};
/** Native explicit conversion read; host reporting is separate from the guarded content edit. */
export interface RichClipboardTextProjection {format:"breditor/rich-clipboard-text-projection";formatVersion:1;target:"caption"|"code";text:string;losses:readonly ("block-structure"|"inline-formatting"|"block-properties"|"table-geometry"|"embedded-content")[]}
/** Immutable native read only. No offsets, IDs or read bindings grant mutation authority. */
export interface RichSelectionCoverageRead {
 format:"breditor/rich-selection-coverage";formatVersion:1;schema:{name:string;version:number;fingerprint:string};document:string;
 scope:"none"|"document"|"text"|"node"|"grid";backward:boolean|null;selectedUtf16:string;
 nodes:readonly {block:string;parent:string|null;kind:string;extent:"whole"|"partial";domain:RichCoverageDomain;hiddenTable:boolean}[];
 text:readonly {block:string;kind:string;start:string;end:string;domain:RichCoverageDomain}[];
}
/** Host restricted-editing policy: only these block subtrees (and their contents) are editable. */
/** `ranges` (rich V6): inline editable exceptions named by their `breditor/editable-range` id. */
export interface RichRestrictedPolicy {readonly editable:readonly string[];readonly ranges?:readonly string[]}
export interface RichView {
  format: "breditor/rich-view"; formatVersion: 1; revision: string; documentJson: string;
  /** Omitted means the original editable default. This live host policy is not document permission. */
  readOnly?:true;
  /** Last live host-policy publication; omitted until changed, never a durable permission. */
  readOnlyRevision?:string;
  /** Present only under a live restricted-editing policy: current outermost editable regions in document order and whether the selection lies wholly inside one. */
  restricted?:Readonly<{editable:readonly string[];selectionEditable:boolean}>;
  /** Explicit native grouping; omitted preserves original per-dispatch history. */
  historyGrouping?:"typing-v1";
  /** Explicit shared semantic replay family; omitted retains the original range contract. */
  rangeEditing?:"general-v1";
  /** Original retained steps, not grouped Undo units. Present only in typing mode. */
  historyStepCount?:number;
  selection: RichSelection | null; pendingFormatsJson: string | null;
  undoDepth: number; redoDepth: number; historyCapacity: number;
  grid: {cells:readonly RichCell[];masters:readonly RichCell[]}|null;
  tables: readonly {id: string; hidden: boolean; rows: readonly string[]; columns: readonly {id: string; width: number}[];
    cells: readonly {base: RichCell; master: RichCell; rowSpan: number; columnSpan: number; sources: readonly RichCell[]}[]}[];
}
/** Separate extended read family; original rich views remain closed text/node/grid DTOs. */
export interface RichDocumentView extends Omit<RichView,"format"|"selection"> {format:"breditor/rich-document-view";selection:RichDocumentSelection|null}
export type RichEditorView<P extends RichSelectionPolicy="original">=P extends "document-v1"?RichDocumentView:RichView;
export interface RichCoreEditor<P extends RichSelectionPolicy="original"> {
  /** Native-only owner history, not complete-room closure or asset deletion authority. */
  supportsRetainedAssetReferences?():boolean;
  retainedAssetReferences?(expectedRevision?:string):RichRetainedAssetReferencesRead;
  /** Reject foreign/copied/stale reads before using an asynchronously captured inventory. */
  checkRetainedAssetReferences?(read:RichRetainedAssetReferencesRead,expectedRevision?:string):void;
  /** Native document-level prompt eligibility; independent of counts and saved settings. */
  supportsPlaceholder?():boolean;
  placeholderEmpty?(expectedRevision?:string):boolean;
  /** `"2"` when `dropGeneralText` also moves multi-block ranges across containers. */
  generalTextDropVersion?():string;
  /** Complete optional native accepted-document counts and outline; no JS fallback. */
  supportsWritingTools?():boolean;
  writingTools?(expectedRevision?:string):RichWritingToolsRead;
  /** Both exclusive native calls must be present; no JS matching or older-runtime fallback. */
  supportsMarkdownInputRules?():boolean;
  /** Browser routing has a separate minimum runtime; programmatic version1 stays exact. */
  supportsMarkdownInputRouting?():boolean;
  insertPlainTextWithMarkdownRules?(text:string,namespace:string,expectedRevision?:string):RichInputRuleOutcome;
  insertTypingTextWithMarkdownRules?(text:string,clockMs:string,namespace:string,expectedRevision?:string):RichInputRuleOutcome;
  /** Version1 rule-set calls (`markdown-v1`, `autolink-v1`) and the Enter autolink split; no JS matching. */
  supportsInputRuleSets?():boolean;
  insertPlainTextWithInputRules?(text:string,rules:readonly RichInputRuleId[],namespace:string,expectedRevision?:string,typography?:RichTypographyOptions):RichInputRuleOutcome;
  insertTypingTextWithInputRules?(text:string,clockMs:string,rules:readonly RichInputRuleId[],namespace:string,expectedRevision?:string,typography?:RichTypographyOptions):RichInputRuleOutcome;
  /** Version1 `typography-v1` acceptance (and its optional `typography` request) in the rule-set calls. */
  supportsTypographyInputRules?():boolean;
  /** The `insertParagraph` record at a collapsed caret, then `autolink-v1` on the retained left block. */
  insertParagraphWithAutolink?(data:{readonly right:string;readonly newItem:string|null},expectedRevision?:string):RichInputRuleOutcome;
  /** Complete optional Rust capability; absent/older runtimes never fall back to DOM matching. */
  supportsSearch?():boolean;
  findText?(query:RichSearchQuery,expectedRevision?:string):RichSearchResults;
  checkSearchResults?(results:RichSearchResults,expectedRevision?:string):void;
  selectSearchMatch?(results:RichSearchResults,index:string,expectedRevision?:string):RichCommandOutcome;
  replaceSearchOne?(results:RichSearchResults,index:string,replacement:RichSearchReplacement,expectedRevision?:string):RichCommandOutcome;
  replaceSearchAll?(results:RichSearchResults,replacement:RichSearchReplacement,expectedRevision?:string):RichCommandOutcome;
  /** Separate optional parser/export bridge; old owners remain usable without this capability. */
  supportsClipboardInterchange?():boolean;
  admitClipboardRoot?(kind:"text"|"flow"|"grid",rootJson:string):RichClipboardTransfer;
  validateClipboard?(clipboardJson:string):RichClipboardTransfer;
  selectionPolicy?():P;
  supportsDocumentSelection?():boolean;
  /** Read-only grammar revision, not mutation authority. Legacy owners may omit it. */
  richLanguageVersion?():1|2|3|4|5|6;
  /** Link URL policy: 2 (safeLinkV2: http/https plus mailto/tel/sms) for rich V5 and V6, else 1. */
  linkPolicyVersion?():1|2;
  supportsStandardInlineControls?():boolean;
  supportsInlinePropertyPatches?():boolean;
  supportsReadOnly?():boolean;
  supportsTypingHistory?():boolean;
  /** Exact additive native code-exit command; an older owner may omit it. */
  supportsCodeExit?():boolean;
 /** Double-Enter code exit (`exitCodeBlock` with `fromBlankLine`) is available. */
 supportsCodeExitFromBlankLine?():boolean;
  /** Native logical movement and explicit text recovery beside atoms; no JS planning fallback. */
  supportsFlowNavigation?():boolean;
  /** Gap selections and the gap commands (docs/RICH_GAP_CURSOR.md). */
  supportsGapCursor?():boolean;
  /** Separate native whole-atom deletion/plain/first-key replacement capability. */
  supportsAtomEditing?():boolean;
  /** Additive closed general-range commands; an older module must not be silently substituted. */
  supportsGeneralRanges?():boolean;
  /** Strict native inline clipboard paste over a general target, independent of older range capability. */
  supportsGeneralInlinePaste?():boolean;
  /** Atomic native rich-flow paste at a general text range with a retained prose start. */
  supportsGeneralFlowPaste?():boolean;
  /** Native paragraph/list/task Enter over a general prose selection. */
  supportsGeneralParagraph?():boolean;
  /** Pure native general Copy, preserving partial table shape without unselected content. */
  supportsGeneralCopy?():boolean;
  generalClipboard?():ReturnType<RichCoreEditor["clipboard"]>;
  supportsClipboardTextPolicy?():boolean;
  projectClipboardText?(selection:Extract<RichSelection,{kind:"text"}>,clipboardJson:string,revision?:string):RichClipboardTextProjection|null;
  supportsSelectionFormatting?():boolean;
  supportsBlockLayout?():boolean;
  blockLayoutState?():RichBlockLayoutStateRead;
  /** Rich V4 ordered-list numbering; an older owner may omit it. */
  supportsListNumbering?():boolean;
  /** Rich V6 list markers (`setBulletStyle`, `setListItemValue`, `decimal-leading-zero`); V1–V5 owners
   * and older modules report false or omit it. */
  supportsListMarkers?():boolean;
  /** Rich V4 text-run language metadata; an older owner may omit it. */
  supportsTextLanguage?():boolean;
  /** Rich V6 slice 7: the native explicit per-run text direction (`setTextDirection`). */
  supportsTextDirection?():boolean;
  /** Native `changeSelectionCase` (UPPER, lower, Title Case, cycle) in every rich language. */
  supportsCaseChange?():boolean;
  /** Rich V4 image links; an older owner may omit it. */
  supportsImageLinks?():boolean;
  /** Rich V4 collapsible sections; an older owner may omit it. */
  supportsDetails?():boolean;
  /** Rich V4 mention entities (`insertMention`); an older owner may omit it. */
  supportsMentions?():boolean;
  /** Rich V6 mention kinds and stored prefixes (`insertMention` with `prefix`); an older owner may omit it. */
  supportsMentionKinds?():boolean;
  /** Rich V6 inline editable exceptions (`breditor/editable-range`, policy `ranges`); an older owner may omit it. */
  supportsEditableRanges?():boolean;
  /** Rich V6 inline bookmarks (`breditor/bookmark-anchor`, `setBookmarkAnchor`); an older owner may omit it. */
  supportsInlineBookmarks?():boolean;
  /** Rich V6 table and cell presentation (`setTableCellPresentation`, `setTablePresentation`); an older owner may omit it. */
  supportsTablePresentation?():boolean;
  /** Rich V6 image layout (`setImageLayout`); an older owner may omit it. */
  supportsImageLayout?():boolean;
  /** Rich V6 reference images (`image-src` instead of an asset binding; slice 6 descriptor). */
  supportsImageReferences?():boolean;
  /** Rich V6 running header, footer and page fields (`setPageRunningContent`); an older owner may omit it. */
  supportsPageRunning?():boolean;
  /** Rich V6 layout and nested tables (`setTableRole`, a table inside a table cell); an older owner may omit it. */
  supportsLayoutTables?():boolean;
  /** Rich V6: the native role of the covered table, or `null` when none is covered. */
  tableRoleState?():import("./layout_table.js").RichTableRole|null;
  /** Rich V6: native presentation state under the current selection (controls read mixed values from it). */
  tablePresentationState?():import("./table_presentation.js").RichTablePresentationState;
  /** Rich V6 skip-level list items (`indentListItems` with `skipItem`); an older owner may omit it. */
  supportsSkipItems?():boolean;
  /** Rich V6 document title (`setDocumentTitle`, `enterDocumentBody`, `pasteDocumentTitle`); an older owner may omit it. */
  supportsDocumentTitle?():boolean;
  /** The V6 document title text, or `null` without one; an older owner may omit it. */
  documentTitle?():string|null;
  /** The owner's profile includes the opt-in ruby V1 extension (`breditor-ruby/ruby`); any rich language. */
  supportsRubyAnnotations?():boolean;
  /** The profile's typed inline catalog (`breditor/inline-format-catalog`), e.g. for interchange
   * `extensionMarks` converters. */
  inlineCatalogJson?():string;
  /** The owner's profile includes the opt-in footnote V1 extension (`breditor-footnote/footnote`); any rich language. */
  supportsFootnotes?():boolean;
  /** Native `replaceTriggerThen` (slash commands as one Undo step); an older owner may omit it. */
  supportsTriggerComposite?():boolean;
  /** Native `commandGroup` (several commands as one Undo step); an older owner may omit it. */
  supportsCommandGroup?():boolean;
  /** `commandGroup` also admits `wrapList` and `setListKind` steps (cross-parent list conversion). */
  supportsCommandGroupLists?():boolean;
  /** Rich V4 table captions (`addTableCaption`, `removeTableCaption`); an older owner may omit it. */
  supportsTableCaptions?():boolean;
  /** Rich V4 root-level page breaks (`insertPageBreak`, `deletePageBreak`); an older owner may omit it. */
  supportsPageBreaks?():boolean;
  /** Rich V6 slice 11: the root-level contents block (`insertTableOfContents`). */
  supportsTableOfContents?():boolean;
  /** Rich V6 slice 16: block HTML comments (`insertHtmlComment`, `setHtmlCommentText`, `deleteHtmlComment`) and inline ones. */
  supportsHtmlComments?():boolean;
  /** Rich V6 slice 17: General HTML Support (`setHtmlAttributes`, `wrapHtmlBlock`, `unwrapHtmlBlock`, `setHtmlInline`). */
  supportsGeneralHtml?():boolean;
  /** The live General HTML host allowlist last installed (`null`: none, so every name is refused). */
  generalHtmlPolicy?():import("./general_html.js").RichGeneralHtmlPolicy|null;
  /** Install, replace or clear (`null`) the General HTML host allowlist; returns whether it changed. Publishes nothing. */
  setGeneralHtmlPolicy?(policy:import("./general_html.js").RichGeneralHtmlPolicy|null):boolean;
  /** Rich V6 slice 18: footnotes and endnotes (`insertNote`, `removeNote`, `convertNote`). */
  supportsNotes?():boolean;
  /** Rich V6 slice 19: merge fields and template slots (`insertMergeField`, `setMergeField`, `wrapTemplateSlot`,
   * `setTemplateSlot`, `unwrapTemplateSlot`). */
  supportsTemplates?():boolean;
  /** Whether this native owner has an opt-in V6 cross-reference grammar. */
  supportsCrossReferences?():boolean;
  /** 1 for `headings-v1` (heading targets, text and number), 2 for `targets-v1` (bookmark, heading, note and
   * caption targets; text, number, page and relative displays), 0 without cross-references. */
  crossReferenceVersion?():0|1|2;
  /** Rich V6 slice 21: whiteboards (`insertWhiteboard`, `setWhiteboard`, `deleteWhiteboard` and the object commands). */
  supportsWhiteboards?():boolean;
  /** Rich V6 slice 12: embeds (`insertEmbed`, `setEmbed`, `deleteEmbed`). */
  supportsEmbeds?():boolean;
  /** Rich V6 slice 12c: inline math authoring (`insertInlineMath`). */
  supportsInlineMath?():boolean;
  /** Rich V6 slice 15: custom blocks (`insertCustomBlock`, `setCustomBlock`, `deleteCustomBlock`). */
  supportsCustomBlocks?():boolean;
  /** Install (`registryJson`) or clear (`null`) the host custom block registry and return its resolved manifest.
   * It gates authoring only; blocks of other kinds are kept and deletable. Toolbars read the manifest when made. */
  setCustomBlockRegistry?(registryJson:string|null):RichCustomBlockManifest;
  /** The manifest of the installed registry (empty when none). */
  customBlockManifest?():RichCustomBlockManifest;
  /** The stored value of custom block `block`. */
  customBlock?(block:string):{readonly kind:string;readonly revision:number;readonly attributes:Readonly<Record<string,unknown>>;readonly fallback?:string};
  /** Rich V4 bookmarks and internal links (`setBookmark`, `renameBookmark`); an older owner may omit it. */
  supportsBookmarks?():boolean;
  /** Rich V4: exact bookmark/internal-link inventory, including dangling links, of the current snapshot. */
  bookmarkIndex?():import("./bookmark.js").RichBookmarkIndex;
  selectionCoverage?(scope?:"selection"|"document"):RichSelectionCoverageRead;
  selectionFormatState?(kind:string):RichSelectionFormatStateRead;
  /** Combined native subscript/superscript read; an older module may omit it. */
  supportsStandardScriptState?():boolean;
  standardScriptState?():RichStandardScriptStateRead;
  enableTypingHistory?(expectedRevision?:string):boolean;
  closeTypingGroup?(expectedRevision?:string):boolean;
  setReadOnly?(value:boolean,expectedRevision?:string):boolean;
  supportsRestrictedEditing?():boolean;
  /** Live host policy naming editable block subtrees by retained block id; `null` clears it. */
  setRestrictedEditing?(policy:RichRestrictedPolicy|null,expectedRevision?:string):boolean;
  /** Select the next/previous editable region; `unchanged` when none remains. */
  navigateRestrictedRegion?(forward:boolean,expectedRevision?:string):RichCommandOutcome;
  caretFormats?():readonly import("./commands.js").FormatLiteral[];
  /** Native whole-document replacement that neither requires nor creates a document selection
   * (`copyWholeDocument`, `replaceDocumentClipboard`); an older owner may omit it. */
  supportsDocumentReplace?():boolean;
  /** The whole document as a semantic clipboard transfer, whatever the selection; `null` when empty. */
  copyWholeDocument?():{format:"breditor/rich-clipboard-transfer";formatVersion:1;kind:"text"|"flow"|"grid";structuredJson:string;plainText:string} | null;
  /** Replace the whole document with native clipboard JSON as one Undo step, ending in a caret; Undo
   * restores the previous content and selection. Prefix must be permanently reserved, including failed and undone attempts. */
  replaceDocumentClipboard?(clipboardJson:string,prefix:string,expectedRevision?:string):RichCommandOutcome;
  execute(command: string | RichCommand, expectedRevision?: string): RichCommandOutcome;
  view(): RichEditorView<P>;
  documentJson(): string;
  inlineFormatState(kind:string):RichInlineFormatStateRead;
  clipboard(): {format:"breditor/rich-clipboard-transfer";formatVersion:1;kind:"text"|"flow"|"grid";structuredJson:string;plainText:string} | null;
  checkpointJson(): string;
  /** Capture the current exact checkpoint before asynchronous encoding. */
  checkpointJsonAsync?(signal?:AbortSignal):Promise<string>;
  dispose(): void;
}
/** Named explicit facade; no old command or checkpoint getter is reinterpreted. */
export interface RichDocumentCoreEditor extends RichCoreEditor<"document-v1"> {
  selectionPolicy():"document-v1";
  supportsDocumentSelection():boolean;
  /** Separate optional native capability; older document-selection owners remain usable. */
  supportsDocumentClipboard():boolean;
  supportsDocumentNavigation():boolean;
  /** Native outer reading-order start/end, without inventing text endpoints in no-text documents. */
  collapseDocumentSelection(side:"before"|"after",expectedRevision?:string):RichCommandOutcome;
  selectDocument(expectedRevision?:string):RichCommandOutcome;
  copyDocument():ReturnType<RichCoreEditor["clipboard"]>;
  replaceDocumentPlainText(paragraph:string,text:string,expectedRevision?:string):RichCommandOutcome;
  replaceDocumentTypingText(paragraph:string,text:string,clockMs:string,expectedRevision?:string):RichCommandOutcome;
  /** Prefix must be permanently reserved, including failed and undone attempts. */
  pasteDocumentClipboard(clipboardJson:string,prefix:string,expectedRevision?:string):RichCommandOutcome;
}
export interface RichCoreProfile {
  /** Check optional prompt policy before creating/recovering an owner. */
  supportsPlaceholder?():boolean;
  descriptor(): RichProfileDescriptor;
  inlineCatalogJson(): string;
  createEditor(documentJson: string, historyCapacity?: string): RichCoreEditor;
  restoreEditor(checkpointJson: string): RichCoreEditor;
  supportsTypingHistory?():boolean;
  restoreTypingEditor?(checkpointJson:string):RichCoreEditor;
  /** Replay retained typing history with optional cancellation before owner transfer. */
  restoreTypingEditorAsync?(checkpointJson:string,signal?:AbortSignal):Promise<RichCoreEditor>;
  supportsDocumentSelection?():boolean;
  createDocumentEditor?(documentJson:string,historyCapacity?:string):RichDocumentCoreEditor;
  restoreDocumentEditor?(checkpointJson:string):RichDocumentCoreEditor;
  restoreDocumentTypingEditor?(checkpointJson:string):RichDocumentCoreEditor;
  /** Replay the document-selection typing family with optional cancellation. */
  restoreDocumentTypingEditorAsync?(checkpointJson:string,signal?:AbortSignal):Promise<RichDocumentCoreEditor>;
  /** Explicit old-family replay followed by new-family observation/save routing; not an AST import. */
  restoreOriginalAsDocumentEditor?(checkpointJson:string,history?:RichHistoryPolicy):RichDocumentCoreEditor;
  dispose(): void;
}

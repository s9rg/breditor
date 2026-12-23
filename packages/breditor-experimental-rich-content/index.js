// Opt-in rich owner. Supply the already initialized matching module exactly once.
// All logical mutation and retained history remain Rust-owned. Asset storage and
// uploads are explicit host services, never command side effects.
import {encodeBlockLayoutPatch} from "./dist/browser/block_layout_serialization.js";
import {encodeListNumberingPatch} from "./dist/browser/list_numbering_serialization.js";
import {encodeTextLanguageIntent} from "./dist/browser/text_language.js";
import {encodeTextDirectionIntent} from "./dist/browser/text_direction.js";
import {encodeCellPresentationIntent,encodeTablePresentationIntent,parseTablePresentationState} from "./dist/browser/table_presentation.js";
import {encodeTableRoleIntent,parseTableRoleState} from "./dist/browser/layout_table.js";
import {encodeImageLinkIntent} from "./dist/browser/image_link.js";
import {encodeImageLayoutIntent} from "./dist/browser/image_layout.js";
import {encodePageRunningIntent} from "./dist/browser/page_running.js";
import {encodeMentionIntent} from "./dist/browser/mention.js";
import {isRichRubyDeclaration} from "./dist/browser/ruby.js";
/** Owners whose profile declares the exact ruby V1 extension (interchange capability). */
const rubyOwners=new WeakSet();
import {isRichFootnoteDeclaration} from "./dist/browser/footnote.js";
/** Owners whose profile declares the exact footnote V1 extension (interchange capability). */
const footnoteOwners=new WeakSet();
// Each local editor reports its profile's typed inline catalog (read once; a compiled profile never changes).
const catalogOwners=new WeakMap();
import {encodeSetBookmarkIntent,encodeRenameBookmarkIntent,encodeBookmarkAnchorIntent} from "./dist/browser/bookmark.js";
import {parseCustomBlockManifest} from "./dist/browser/custom_block.js";
import {parseRichSearchMetadata} from "./dist/browser/search_metadata.js";
import {parseRichWritingTools} from "./dist/browser/writing_tools_metadata.js";
import {RichRetainedAssetReferenceRegistry} from "./dist/browser/retained_asset_references_registry.js";
export {mountRichSearchPanel} from "./dist/browser/search_panel.js";
export {mountRichWritingTools} from "./dist/browser/writing_tools_panel.js";
export {createRichFullscreen} from "./dist/browser/fullscreen_controller.js";
export {mountRichFullscreenControls} from "./dist/browser/fullscreen_controls.js";
export {mountRichTableColumnResize,richTableColumnResizeCommit,clampRichTableColumnWidth,richTableColumnResizeStyles,RICH_TABLE_COLUMN_WIDTH_MIN,RICH_TABLE_COLUMN_WIDTH_MAX} from "./dist/browser/table_column_resize.js";
export {mountRichImageResize,richImageResizeCommit,clampRichImageDimension,scaleRichImageSize,richImageResizeStyles,RICH_IMAGE_SIZE_MIN,RICH_IMAGE_SIZE_MAX} from "./dist/browser/image_resize.js";
export {createRichSlashCommands,filterRichSlashItems,standardRichSlashPicks} from "./dist/browser/slash_command_items.js";
export {mountRichBlockDrag,mountRichBlockDragPort,richBlockDragStyles} from "./dist/browser/block_drag.js";
export {resolveRichBlockMove,resolveRichBlockStep,resolveRichBlockRangeMove,resolveRichBlockRangeStep,richBlockDropTargets,richBlockRangeDropTargets,richHandleBlock,richHandleBlocks,richSelectionBlock,richSelectionBlocks,isMovableBlock,RICH_BLOCK_RANGE_MAX} from "./dist/browser/block_move.js";
export {mountRichTextDragPort,resolveRichTextDrop,isRichMultiBlockTextDrop,richTextDropRuns,richMentionUnits,snapRichTextDropSource,snapRichTextDropTarget,richTextDropPoint,richTextDropEffect,richTextDragStyles} from "./dist/browser/text_drag.js";
export {mountRichSlashCommands} from "./dist/browser/slash_command_session.js";
export {RichSuggestionSession} from "./dist/browser/suggestion_session.js";
export {mountRichMentions,requireRichMentionSuggestions,filterRichMentionSuggestions} from "./dist/browser/mention_session.js";
export {RichMentionMenus,richMentionFeedSpec,requireRichMentionFeeds,requireRichMentionTrigger,richSlashCommandTrigger,richDefaultMentionTrigger} from "./dist/browser/mention_feeds.js";
export {requireRichMentionRenderer,isRichMentionChipAttributeName,richMentionChipPresentation,richMentionChipWithoutDisplay,richMentionDisplayStyles,richMentionTextAttribute,richMentionDisplayAttribute} from "./dist/browser/mention_presentation.js";
export {richMentionFormat,richMentionKindProperty,richMentionIdProperty,richMentionLabelProperty,richMentionPrefixProperty,richMentionKinds,richMentionClass,richMentionStyles,isRichMentionId,isRichMentionKind,isRichMentionOpenKind,isRichMentionPrefix,isRichMentionLabel,mentionOf,mentionText,mentionFormat,requireRichMention} from "./dist/browser/mention.js";
export {richRubyExtensionName,richRubyFormat,richRubyAnnotationProperty,richRubyAnnotationMaxBytes,richRubyClass,richRubyStyles,richRubyBootstrapExtensionV1,richRubySharedExtensionV1,withRichRubyBootstrapV1,withRichRubySharedConfigurationV1,isRichRubyAnnotation,isRichRubyDeclaration,rubyAnnotationOf,rubyFormat,groupRubyRuns,createRubyElement,rubyGroupAt,rubyControls,rubyCommand,rubyToolbarControls} from "./dist/browser/ruby.js";
export {richFootnoteExtensionName,richFootnoteFormat,richFootnoteIdProperty,richFootnoteTextProperty,richFootnoteIdMaxBytes,richFootnoteTextMaxBytes,richFootnoteRefClass,richFootnotesClass,richFootnoteIdPrefix,richFootnoteRefIdPrefix,richFootnoteBootstrapExtensionV1,richFootnoteSharedExtensionV1,withRichFootnoteBootstrapV1,withRichFootnoteSharedConfigurationV1,isRichFootnoteId,isRichFootnoteText,isRichFootnoteDeclaration,footnoteOf,footnoteFormat,groupFootnoteRuns,hasFootnoteRuns,footnoteReferences,createFootnoteMarker,createFootnotesSection,placeFootnotesSection,richFootnoteStyles,graphemeBefore,footnoteAt,footnoteControls,footnoteCommand,footnoteFormOpener,footnoteToolbarControls,footnoteDeletionGuard,removedFootnotes,footnoteRemovalMessage} from "./dist/browser/footnote.js";
export {richInlinePresentationHasFootnotes} from "./dist/browser/inline_presentation.js";
export {richInlinePresentationHasRuby} from "./dist/browser/inline_presentation.js";
export {mountRichSelectionToolbar,mountRichContextMenu,richSelectionToolbarDefaults,richContextMenuDefaults,richContextUiStyles} from "./dist/browser/context_ui.js";
export {mountRichMenuBar,mountRichShortcutHelp,mountRichFloatingMenu,mountRichBlockToolbar,mountRichBalloonBlockLayout,richMenuBarDefaults,richFloatingMenuDefaults,richBlockToolbarDefaults,richEditorShellStyles} from "./dist/browser/editor_shell.js";
export {richActiveShortcuts,richCoordinatorShortcuts,richControlShortcutChord,formatRichShortcut,detectRichShortcutPlatform,richShortcutGroups} from "./dist/browser/shortcut_registry.js";
export {mountRichExternalToolbar,checkRichToolbarContainer,richExternalToolbarStyles} from "./dist/browser/external_toolbar.js";
export {richShellUiStringsEn} from "./dist/browser/ui_locale_shell.js";
export {planRichToolbarLayout,planRichCompactToolbar,RICH_TOOLBAR_LAYOUT_MAX_ENTRIES,RICH_TOOLBAR_GROUP_MAX_ITEMS,RICH_COMPACT_TOOLBAR_PRIMARY,RICH_COMPACT_TOOLBAR_BREAKPOINT} from "./dist/browser/toolbar_layout.js";
export {richToolbarLayoutStyles} from "./dist/browser/toolbar_layout_view.js";
export {mountRichSourceView,openRichSourceDialog} from "./dist/browser/source_view.js";
export {richSourceAdmittedTags,tokenizeRichSource,RICH_SOURCE_HIGHLIGHT_MAX_UNITS} from "./dist/browser/source_editor_aids.js";
export {createRichSourceViewControl,richSourceViewControlId} from "./dist/browser/source_view_control.js";
export {mountRichAiTools,richAiQuickActions,richAiTranslateInstruction} from "./dist/browser/ai_rewrite.js";
export {mountRichLanguageCheck} from "./dist/browser/language_check.js";
export {createRichAiConversation,mountRichAiChat} from "./dist/browser/ai_chat.js";
export {mountRichInlineCompletion} from "./dist/browser/ai_completion.js";
export {createRichAiProviderRegistry,createRichReferenceAiProvider,createRichReferenceLanguageProvider,createRichLanguageDictionary,RichAiProviderUnavailableError} from "./dist/browser/ai_providers.js";
export {aiScopeClipboard,exportAiScope} from "./dist/browser/ai_formatted.js";
export {mountRichEditingAids,mountRichEditingAidsControls,richBlockLabel,richInvisibleKinds,richInvisibleGlyphs,richInvisibleKindAt,richEditingAidsScheme,richFocusedBlockAttribute,richEditingAidsStyles,RICH_EDITING_AIDS_MAX_MARKERS} from "./dist/browser/editing_aids.js";
export {richMinimapBlockKind,RICH_MINIMAP_MAX_BLOCKS,RICH_MINIMAP_DEFAULT_BLOCKS,RICH_MINIMAP_REBUILD_INTERVAL} from "./dist/browser/editing_aids_minimap.js";
export {mountRichCodeHighlighting} from "./dist/browser/code_highlighting.js";
export {richEditingAidsUiStringsEn} from "./dist/browser/ui_locale_editing_aids.js";
export {mountRichDecorations,attachRichInspector,richDecorationBlocks,richDecorationStyles,RICH_DECORATIONS_MAX} from "./dist/browser/developer_tools.js";
export {detectMarkdownPaste,markdownPasteDetectorV1} from "./dist/browser/markdown_paste_detection.js";
export {isPastePlainChord} from "./dist/browser/markdown_paste.js";
export {richPasteUiStringsEn} from "./dist/browser/ui_locale_paste.js";
export {richImageUrlIngestRefusal,checkRichImageUrlPolicy,checkRichImageUrl,checkRichImageUrlAlt,loadRichImageUrl,richImageUrlAnchorHolds,sniffRichRasterMime,RichImageUrlError} from "./dist/browser/assets/image_url.js";
export {insertImageFromUrl} from "./dist/browser/assets/insert_image_url.js";
export {richImageUrlControlSpec,richImageUrlToolbarControl,richLocalImageUrlControl,richImageUrlFormRequest,richImageUrlFields,richImageUrlControlId} from "./dist/browser/image_url_control.js";
export {richImageUrlUiStringsEn} from "./dist/browser/ui_locale_image_url.js";
export {RichImageIngestError} from "./dist/browser/assets/ingest_error.js";
export {richImageIngestUiStringsEn} from "./dist/browser/ui_locale_image_ingest.js";
export {richAiToolsHost,RICH_AI_MAX_BYTES,RICH_AI_MAX_INSTRUCTION,RICH_AI_MAX_TIMEOUT_MS} from "./dist/browser/ai_tools_host.js";
export {createRichAgentTools,richAgentToolsHost,richAgentCommands,richAgentToolDefinitions,richAgentFormats,richAgentFormatTypes,admitAgentArguments,RichAgentError,RichAgentArgumentError,RICH_AGENT_MAX_TEXT,RICH_AGENT_MAX_BLOCKS,RICH_AGENT_MAX_EDITS} from "./dist/browser/ai_agent_tools.js";
export {mountRichAgentReview,richAgentMcpAdapter} from "./dist/browser/ai_agent_review.js";
export {richAiUiStringsEn} from "./dist/browser/ui_locale_ai.js";
export {RICH_DOCUMENT_SOURCE_MAX_BYTES} from "./dist/browser/source_view_types.js";

const searchResults=new WeakMap();
class OwnedRichSearchResults {
  #metadata;#closed;
  constructor(owner,raw,closed){this.#closed=closed;try{this.#metadata=parseRichSearchMetadata(raw.metadataJson());searchResults.set(this,{owner,raw});}catch(error){raw.free();throw error;}}
  metadata(){return this.#metadata;}
  navigate(active,direction,wrap){const entry=searchResults.get(this);if(!entry)throw new RichCommandError("breditor_rich.search_disposed","The search result is disposed");return read(entry.raw.navigate(JSON.stringify({active,direction,wrap})),true);}
  protectedCount(){const entry=searchResults.get(this);if(!entry)throw new RichCommandError("breditor_rich.search_disposed","The search result is disposed");return read(entry.raw.protectedCount());}
  dispose(){const entry=searchResults.get(this);if(!entry)return;searchResults.delete(this);try{entry.raw.free();}finally{this.#closed();}}
}
function nativeSearchResults(owner,results){const entry=searchResults.get(results);if(!entry||entry.owner!==owner)throw new RichCommandError("breditor_rich.search_owner","The search result is disposed or belongs to another editor");return entry.raw;}
export {mountRichMultiRootEditor,restoreRichRootSet} from "./dist/browser/multi_root.js";
export {mountRichEditor,mountDocumentRichEditor,RichDomEditor,defaultToolbar,RichAssetStore,defaultAssetLimits,insertImageFiles,replaceImageFile,RichLocalSessionStore} from "./dist/browser/index.js";
export {RichAssetBackupError,MAX_ASSET_BACKUP_BYTES,MAX_ASSET_BACKUP_HEADER_BYTES,ASSET_BACKUP_MIME} from "./dist/browser/index.js";
export {RichAssetArchive,readRichAssetBackup} from "./dist/browser/index.js";
export {RichAssetReconciliation,RichAssetReconciliationError} from "./dist/browser/index.js";
export {RichAssetReconciledBase,RichAssetBaseError,ASSET_BASE_MIME} from './dist/browser/index.js';
export {RichAssetStoreCustody,RichAssetCustodyError} from './dist/browser/index.js';
export {checkRichAssetLimits,inspectRichRaster} from "./dist/browser/index.js";
export {prepareRichRasterUrl,RichRasterUrlError} from "./dist/browser/index.js";
export {prepareRichRasterRendition} from "./dist/browser/index.js";
export {resizeRichRaster} from "./dist/browser/index.js";
export {createRichInlinePresentation} from "./dist/browser/index.js";
export {createStandardRichInlinePresentationV1,standardInlineKindsV1,standardInlinePropertiesV1,standardInlineStylesV1} from "./dist/browser/index.js";
export {createStandardRichToolbarV1,standardDefaultHighlightColor} from "./dist/browser/index.js";
export {createStandardInlineValuePolicyV1,standardInlineValuePolicySchemaDefaultV1,standardInlineStylesForPolicyV1,admitStandardInlineFormats,standardInlineCarriedValues,applyStandardInlineValuePolicyToSharedDispatch,applyStandardInlineValuePolicyToCommand,standardInlineValueKindOf,StandardInlineValuePolicyError,StandardInlineValueRejectedError,StandardInlineValueError,admitStandardInlineClipboard,standardInlineValueKey,standardInlineValueCommandMaxDepth,standardInlineValuePolicyFormatV1,standardInlineValuePolicyLimitsV1} from "./dist/browser/index.js";
export {createStructuralRichToolbarV2} from "./dist/browser/index.js";
export {createLayoutRichToolbarV3} from "./dist/browser/index.js";
export {createRichToolbarV4,createRichToolbarV5,createRichToolbarV6,listNumberingControl,selectedOrderedList} from "./dist/browser/index.js";
export {imageLinkControls,imageLinkOf,canonicalImageLinkHref,richImageHrefProperty,richImageLinkNewWindowProperty} from "./dist/browser/index.js";
export {detailsToolbarControls,detailsOpen,selectedDetails,detailsInterval,richDetailsKind,richDetailsSummaryKind,richDetailsOpenProperty} from "./dist/browser/index.js";
export {tableCaptionToolbarControls,tableCaptionOf,isTableCaption,selectedTableCaption,richTableCaptionKind} from "./dist/browser/index.js";
export {bookmarkToolbarControls,bookmarkOf,bookmarkNames,bookmarkTarget,checkBookmarkName,isBookmarkName,internalLinkName,internalLinkOf,internalLinkFormat,bookmarkAttributes,internalLinkAttributes,bookmarkElementId,encodeSetBookmarkIntent,encodeRenameBookmarkIntent,encodeBookmarkAnchorIntent,anchorOf,richBookmarkAnchorFormat,richBookmarkAnchorNameProperty,richBookmarkProperty,richBookmarkNameMaxLength,richBookmarkIdPrefix,richBookmarkStyles} from "./dist/browser/index.js";
export {pageBreakToolbarControls,pageBreakPosition,rootBlockOfSelection,isPageBreak,richPageBreakKind,richPageBreakClass,richPageBreakStyle,richPageBreakStyles,pageBreakAttributes} from "./dist/browser/index.js";
export {richInlineMathFormat,richInlineMathSourceProperty,groupInlineMathRuns,inlineMathControlDefinition,selectedInlineMath,richInlineMathSourceBytes,embedToolbarControls,embedControlDefinitions,selectedEmbed,requireRichEmbedHost,embedFields,embedFieldsAdmitted,embedFieldsFromUrl,embedFieldsFromPastedText,recognizeProviderUrl,providerUrl,providerPlayerUrl,providerIdAdmitted,iframeUrlAdmitted,sanitizeEmbedHtml,serializeEmbedHtml,htmlSnippetAttributeAdmitted,richEmbedHtmlPolicy,createEmbedElement,isEmbed,richEmbedKind,richEmbedKinds,richEmbedClass,richEmbedLimits,richEmbedStyles,richEmbedSandbox,richEmbedHtmlElements,defaultRichEmbedLabels} from "./dist/browser/embed.js";
export {richCustomBlockKind,richCustomBlockClass,richCustomBlockLimits,richCustomBlockStyles,customKindAdmitted,customFallbackAdmitted,canonicalCustomAttributes,customAttributesAdmitted,isCustomBlock,customBlockValue,parseCustomBlockManifest,allowedCustomEnumValues,requireCustomBlockRenderers,createCustomBlockElement,defaultRichCustomBlockLabels,selectedCustomBlock,customBlockControlDefinitions,richCustomBlockControlAttributes,customBlockToolbarControls} from "./dist/browser/custom_block.js";
export {createKatexMathRenderer,createMermaidDiagramRenderer} from "./dist/browser/embed_renderers.js";
export {contentsKey,contentsTarget,tableOfContentsToolbarControls,tableOfContentsEntries,tableOfContentsMaxLevel,createTableOfContentsElement,isTableOfContents,hasTableOfContents,richTableOfContentsKind,richTableOfContentsMaxLevelProperty,richTableOfContentsClass,richTableOfContentsLimits,richTableOfContentsStyles} from "./dist/browser/table_of_contents.js";
export {richHtmlCommentKind,richHtmlCommentTextProperty,richHtmlCommentAnchorFormat,richHtmlCommentIdProperty,richHtmlCommentPlacementProperty,richHtmlCommentClass,richHtmlCommentLimits,richHtmlCommentJoin,richHtmlCommentStyles,richHtmlCommentAnchorClass,hasHtmlCommentAnchor,wrapHtmlCommentAnchor,isRichHtmlCommentText,isHtmlComment,htmlCommentText,htmlCommentAnchorText,createHtmlCommentElement,selectedHtmlComment,htmlCommentToolbarControls,removedInlineHtmlComments,htmlCommentRemovalMessage} from "./dist/browser/html_comment.js";
export {richHtmlBlockKind,richHtmlNameProperty,richHtmlAttributesProperty,richHtmlInlineFormat,richHtmlStackProperty,richGeneralHtmlLimits,richGeneralHtmlBlockElements,richGeneralHtmlInlineElements,richGeneralHtmlAttributes,richHtmlBlockClass,richHtmlInlineClass,richGeneralHtmlStyles,escapeHtmlAttributeValue,htmlAttributePairs,canonicalHtmlAttributes,htmlStackEntries,isHtmlBlock,htmlBlockName,htmlAttributesOf,htmlInlineStack,applyLiveHtmlAttributes,createHtmlBlockElement,wrapHtmlInline,htmlAttributeTarget,generalHtmlToolbarControls} from "./dist/browser/general_html.js";
export {richNoteReferenceFormat,richNoteIdProperty,richNoteKindProperty,richNotesKind,richNoteKind,richNoteKinds,richNoteIdMaxBytes,richNoteRefClass,richNotesClass,richNoteIdPrefix,richNoteRefIdPrefix,richNoteStyles,isRichNoteId,noteReferenceOf,noteReferenceFormat,isNotesContainer,isNote,noteOf,storedNotes,blockNoteReferences,noteReferences,richNoteNumbering,createNoteMarker,createNotesElement,noteReferenceAt,noteDeletionGuard,newlyUnreferencedNotes,noteUnreferencedMessage,noteAnchorTarget,selectedNote,noteToolbarControls} from "./dist/browser/notes.js";
export {richMergeFieldFormat,richFieldNameProperty,richFieldLabelProperty,richFieldDefaultProperty,richTemplateSlotKind,richSlotNameProperty,richSlotLabelProperty,richSlotRequiredProperty,richMergeFieldClass,richTemplateSlotClass,richFieldDefaultMaxBytes,isRichFieldName,isRichFieldLabel,isRichFieldValue,mergeFieldOf,mergeFieldFormat,templateSlotOf,groupMergeFieldRuns,mergeRichTemplate,richTemplateStyles} from "./dist/browser/templates.js";
export {placeRichPrintFootnotes,richPrintStyles,resolveRichPrintLayout,richPrintPreviewStyles,mountRichPrintPreview,richPrintPageSizes,richPrintOrientations,richPrintMargins} from "./dist/browser/index.js";
export {mountRichPagedView,richPagedViewZoomSteps} from "./dist/browser/paged_view.js";
export {richImageLayouts,richImageLayoutProperty,richImageLayoutField,richImageLayoutDefaultBreakpoint,imageLayoutOf,encodeImageLayoutIntent,applyImageLayout,richImageLayoutStylesFor,richImageLayoutStyles,readImageLayout,imageLayoutToolbarControls} from "./dist/browser/image_layout.js";
export {richPageHeaderProperty,richPageFooterProperty,richPageFirstDifferentProperty,richPageFirstHeaderProperty,richPageFirstFooterProperty,richRunningTextMaxChars,richRunningSegments,isRichRunningText,resolveRichRunningText,pageRunningContentOf,hasPageRunningContent,encodePageRunningIntent,richPageRunningCss,richPageRunningAttribute,readPageRunningAttribute,richPageRunningFields,readPageRunning,pageRunningIntentFromFields,pageRunningToolbarControls} from "./dist/browser/page_running.js";
export {richImageSrcProperty,isRichImageReferenceUrl,canonicalRichImageReferenceUrl,richImageReferenceOrigin,resolveRichImageReferencePolicy,imageReferenceOf,richImageReferenceAdmitted,applyImageReference,richImageReferenceStyles,insertImageReference} from "./dist/browser/image_reference.js";
export {richTableRoles,richTableNestingLimit,richLayoutTableRoleCode,encodeTableRoleIntent,parseTableRoleState,richLayoutTableStyles,tableRoleToolbarControls} from "./dist/browser/layout_table.js";
export {richPresentationPalette,richPresentationPaletteLight,richPresentationPaletteDark,richCellPresentationFields,richTablePresentationFields,presentationToken,presentationAttributes,presentationDeclarations,presentationCss,captionAbove,richTablePresentationStyles,encodeCellPresentationIntent,encodeTablePresentationIntent,parseTablePresentationState,tablePresentationToolbarControls} from "./dist/browser/table_presentation.js";
export {textDirectionControl,textDirectionOf,richTextDirectionFormat,richTextDirectionProperty,richTextDirectionRecipeV6} from "./dist/browser/text_direction.js";
export {textLanguageControls,canonicalTextLanguage,textLanguageOf,richTextLanguageFormat,richTextLanguageTagProperty,richTextLanguageRecipeV4} from "./dist/browser/index.js";
export {createFlowNavigationControls} from "./dist/browser/index.js";
export {createFormattingProductivityToolbar,formattingProductivityControls,encodeCaseChangeIntent,createSpecialCharacterCatalog,filterSpecialCharacters,specialCharacterCode,mountSpecialCharacterPicker,richSpecialCharacterCategories,richSpecialCharacterStyles,RICH_SPECIAL_CHARACTER_MAX_CATEGORIES,RICH_SPECIAL_CHARACTER_MAX_CHARACTERS,richProductivityUiStringsEn,createNamedFormatPresetRegistry,namedFormatPresetState,namedFormatPresetApplyChanges,namedFormatPresetRemoveChanges,richDefaultHighlightPresets,RICH_NAMED_PRESET_MAX_PER_GROUP,RICH_NAMED_PRESET_REMOVE} from "./dist/browser/index.js";
export {createSelectionRichToolbarV1} from "./dist/browser/index.js";
export {RichDocumentSessionStore} from "./dist/browser/index.js";

export class RichCommandError extends Error {
  constructor(code, message) { super(message); this.name = "RichCommandError"; this.code = code; }
}

function failure(result) {
  const error = result.error;
  try { return new RichCommandError(error?.code ?? "breditor_rich.boundary", error?.message ?? "The rich editor request failed"); }
  finally { error?.free(); }
}
function read(result, nullable = false) {
  try {
    if (nullable && result.status === "absent") return null;
    if (result.status !== "value") throw failure(result);
    const value = result.takeValue();
    if (typeof value !== "string") throw new RichCommandError("breditor_rich.boundary", "The rich read value was absent");
    return value;
  } finally { result.free(); }
}
function transfer(result, expected, take) {
  try {
    if (result.status !== expected) throw failure(result);
    const value = result[take]();
    if (!value) throw new RichCommandError("breditor_rich.boundary", "The rich factory value was absent");
    return value;
  } finally { result.free(); }
}
async function transferRestoredEditor(pending, signal) {
  const result = await pending;
  if (signal?.aborted) {
    result.free();
    signal.throwIfAborted();
  }
  return transfer(result, "editor", "takeEditor");
}

/** Compile explicit rich bootstrap V6 without changing a default editor/module graph. */
export function compileRichProfile(wasm, bootstrapJson) {
  if (typeof wasm?.BreditorRichProfile?.fromBootstrapJson !== "function") {
    throw new RichCommandError("breditor_rich.module", "Use an initialized experimental-rich-content Wasm module");
  }
  return compiledProfile(wasm.BreditorRichProfile.fromBootstrapJson(bootstrapJson));
}
/** Explicit versioned standard preset; the ordinary V6 constructor is unchanged. */
export function compileStandardRichProfileV1(wasm, bootstrapJson) {
  if(typeof wasm?.BreditorRichProfile?.fromStandardBootstrapJsonV1!=="function")throw new RichCommandError("breditor_rich.module","Use a matching Wasm module with standard inline V1 support");
  return compiledProfile(wasm.BreditorRichProfile.fromStandardBootstrapJsonV1(bootstrapJson));
}
function compiledProfile(result,language=1) {
  const raw = transfer(result, "profile", "takeProfile");
  try {
    const descriptor = JSON.parse(read(raw.descriptorJson()));
    if (descriptor.kind !== "rich" || descriptor.abiVersion !== 1 || (language===1?descriptor.richLanguageVersion!==undefined:descriptor.richLanguageVersion!==language) || ![1,2,3,4,5,6].includes(language)) {
      throw new RichCommandError("breditor_rich.abi", "Unsupported rich owner ABI");
    }
    if((language===2||language===3||language===4||language===5||language===6)&&descriptor.taskStructureVersion!==1)throw new RichCommandError("breditor_rich.structural_runtime","Use matching structural Wasm with task structure V1 support");
    if(language===3||language===4||language===5||language===6?descriptor.blockLayoutVersion!==1:descriptor.blockLayoutVersion!==undefined)throw new RichCommandError("breditor_rich.layout_runtime","Use the matching explicitly selected layout profile");
    if((language===4||language===5||language===6)?descriptor.listNumberingVersion!==1:descriptor.listNumberingVersion!==undefined)throw new RichCommandError("breditor_rich.list_numbering_runtime","Use the matching explicitly selected rich V4 profile");
    if((language===4||language===5||language===6)?descriptor.textLanguageVersion!==1:descriptor.textLanguageVersion!==undefined)throw new RichCommandError("breditor_rich.text_language_runtime","Use the matching explicitly selected rich V4 profile");
    if((language===4||language===5||language===6)?descriptor.imageLinkVersion!==1:descriptor.imageLinkVersion!==undefined)throw new RichCommandError("breditor_rich.image_link_runtime","Use the matching explicitly selected rich V4 profile");
    if((language===4||language===5||language===6)?descriptor.detailsVersion!==1:descriptor.detailsVersion!==undefined)throw new RichCommandError("breditor_rich.details_runtime","Use the matching explicitly selected rich V4 profile");
    if((language===4||language===5||language===6)?descriptor.mentionVersion!==1:descriptor.mentionVersion!==undefined)throw new RichCommandError("breditor_rich.mention_runtime","Use the matching explicitly selected rich V4 profile");
    if((language===4||language===5||language===6)?descriptor.tableCaptionVersion!==1:descriptor.tableCaptionVersion!==undefined)throw new RichCommandError("breditor_rich.table_caption_runtime","Use the matching explicitly selected rich V4 profile");
    if((language===4||language===5||language===6)?descriptor.pageBreakVersion!==1:descriptor.pageBreakVersion!==undefined)throw new RichCommandError("breditor_rich.page_break_runtime","Use the matching explicitly selected rich V4 profile");
    if((language===4||language===5||language===6)?descriptor.bookmarkVersion!==1:descriptor.bookmarkVersion!==undefined)throw new RichCommandError("breditor_rich.bookmark_runtime","Use the matching explicitly selected rich V4 profile");
    // Rich V6 owners report each V6 slice; V1–V5 descriptors never carry one.
    if(language===6?descriptor.listMarkerVersion!==1:descriptor.listMarkerVersion!==undefined)throw new RichCommandError("breditor_rich.list_marker_runtime","Use the matching explicitly selected rich V6 profile");
    if(language===6?descriptor.mentionKindVersion!==1:descriptor.mentionKindVersion!==undefined)throw new RichCommandError("breditor_rich.mention_kind_runtime","Use the matching explicitly selected rich V6 profile");
    if(language===6?descriptor.inlineBookmarkVersion!==1:descriptor.inlineBookmarkVersion!==undefined)throw new RichCommandError("breditor_rich.inline_bookmark_runtime","Use the matching explicitly selected rich V6 profile");
    if(language===6?descriptor.editableRangeVersion!==1:descriptor.editableRangeVersion!==undefined)throw new RichCommandError("breditor_rich.editable_range_runtime","Use the matching explicitly selected rich V6 profile");
    if(language===6?descriptor.skipItemVersion!==1:descriptor.skipItemVersion!==undefined)throw new RichCommandError("breditor_rich.skip_item_runtime","Use the matching explicitly selected rich V6 profile");
    if(language===6?descriptor.documentTitleVersion!==1:descriptor.documentTitleVersion!==undefined)throw new RichCommandError("breditor_rich.document_title_runtime","Use the matching explicitly selected rich V6 profile");
    if(language===6?descriptor.tableOfContentsVersion!==1:descriptor.tableOfContentsVersion!==undefined)throw new RichCommandError("breditor_rich.table_of_contents_runtime","Use the matching explicitly selected rich V6 profile");
    if(language===6?descriptor.htmlCommentVersion!==1:descriptor.htmlCommentVersion!==undefined)throw new RichCommandError("breditor_rich.html_comment_runtime","Use the matching explicitly selected rich V6 profile");
    if(language===6?descriptor.generalHtmlVersion!==1:descriptor.generalHtmlVersion!==undefined)throw new RichCommandError("breditor_rich.general_html_runtime","Use the matching explicitly selected rich V6 profile");
    if(language===6?descriptor.noteVersion!==1:descriptor.noteVersion!==undefined)throw new RichCommandError("breditor_rich.note_runtime","Use the matching explicitly selected rich V6 profile");
    if(descriptor.crossReferenceVersion!==undefined&&(language!==6||(descriptor.crossReferenceVersion!==1&&descriptor.crossReferenceVersion!==2)))throw new RichCommandError("breditor_rich.cross_reference_profile","Unsupported cross-reference profile");
    if(language===6?descriptor.templateVersion!==1:descriptor.templateVersion!==undefined)throw new RichCommandError("breditor_rich.template_runtime","Use the matching explicitly selected rich V6 profile");
    if(language===6?descriptor.embedVersion!==1:descriptor.embedVersion!==undefined)throw new RichCommandError("breditor_rich.embed_runtime","Use the matching explicitly selected rich V6 profile");
    if(language===6?descriptor.customBlockVersion!==1:descriptor.customBlockVersion!==undefined)throw new RichCommandError("breditor_rich.custom_block_profile","Use the matching explicitly selected rich V6 profile");
    if(language===6?descriptor.textDirectionVersion!==1:descriptor.textDirectionVersion!==undefined)throw new RichCommandError("breditor_rich.text_direction_runtime","Use the matching explicitly selected rich V6 profile");
    if(language===6?descriptor.imageLayoutVersion!==1:descriptor.imageLayoutVersion!==undefined)throw new RichCommandError("breditor_rich.image_layout_runtime","Use the matching explicitly selected rich V6 profile");
    if(language===6?descriptor.pageRunningVersion!==1:descriptor.pageRunningVersion!==undefined)throw new RichCommandError("breditor_rich.page_running_runtime","Use the matching explicitly selected rich V6 profile");
    if(language===6?descriptor.tablePresentationVersion!==1:descriptor.tablePresentationVersion!==undefined)throw new RichCommandError("breditor_rich.table_presentation_runtime","Use the matching explicitly selected rich V6 profile");
    if(language===6?descriptor.layoutTablesVersion!==1:descriptor.layoutTablesVersion!==undefined)throw new RichCommandError("breditor_rich.layout_tables_runtime","Use the matching explicitly selected rich V6 profile");
    if(language===6?descriptor.whiteboardVersion!==1:descriptor.whiteboardVersion!==undefined)throw new RichCommandError("breditor_rich.whiteboard_runtime","Use the matching explicitly selected rich V6 profile");
    // Rich V5 and V6 owners report the safeLinkV2 link URL policy; V1–V4 descriptors never carry it.
    if(language===5||language===6?descriptor.linkPolicyVersion!==2:descriptor.linkPolicyVersion!==undefined)throw new RichCommandError("breditor_rich.link_policy_runtime","Use the matching explicitly selected rich V5 profile");
    return new RichCoreProfile(raw, descriptor);
  } catch (error) { raw.free(); throw error; }
}

/** Bootstrap V7 selects structural V2 explicitly; ordinary V6 factories never widen. */
export function compileStructuralRichProfileV2(wasm,bootstrapJson){
 if(typeof wasm?.BreditorRichProfile?.fromStructuralBootstrapJsonV2!=="function")throw new RichCommandError("breditor_rich.module","Use a matching Wasm module with structural V2 support");
 return compiledProfile(wasm.BreditorRichProfile.fromStructuralBootstrapJsonV2(bootstrapJson),2);
}
/** Structural V2 with the same bounded standard inline V1 manifest. */
export function compileStandardStructuralRichProfileV2(wasm,bootstrapJson){
 if(typeof wasm?.BreditorRichProfile?.fromStandardStructuralBootstrapJsonV2!=="function")throw new RichCommandError("breditor_rich.module","Use a matching Wasm module with standard structural V2 support");
 return compiledProfile(wasm.BreditorRichProfile.fromStandardStructuralBootstrapJsonV2(bootstrapJson),2);
}
/** Bootstrap V8 selects bounded layout V3; earlier factories and defaults stay strict. */
export function compileLayoutRichProfileV3(wasm,bootstrapJson){
 if(typeof wasm?.BreditorRichProfile?.fromLayoutBootstrapJsonV3!=="function")throw new RichCommandError("breditor_rich.module","Use a matching Wasm module with layout V3 support");
 return compiledProfile(wasm.BreditorRichProfile.fromLayoutBootstrapJsonV3(bootstrapJson),3);
}
export function compileStandardLayoutRichProfileV3(wasm,bootstrapJson){
 if(typeof wasm?.BreditorRichProfile?.fromStandardLayoutBootstrapJsonV3!=="function")throw new RichCommandError("breditor_rich.module","Use a matching Wasm module with standard layout V3 support");
 return compiledProfile(wasm.BreditorRichProfile.fromStandardLayoutBootstrapJsonV3(bootstrapJson),3);
}
/** Bootstrap V9 selects the unreleased candidate rich V4 (V3 plus ordered-list numbering). Its
 * fingerprint changes while the candidate grows; earlier factories and defaults stay strict. */
export function compileRichProfileV4(wasm,bootstrapJson){
 if(typeof wasm?.BreditorRichProfile?.fromBootstrapJsonV4!=="function")throw new RichCommandError("breditor_rich.module","Use a matching Wasm module with rich V4 support");
 return compiledProfile(wasm.BreditorRichProfile.fromBootstrapJsonV4(bootstrapJson),4);
}
/** Resolve a bootstrap's extension declarations without compiling (docs/EXTENSION_SDK.md): the resolved manifest
 * in deterministic order, or a diagnostic naming the rejected declaration. Never creates a profile or document. */
export function diagnoseRichProfileExtensions(wasm,bootstrapJson){
 if(typeof wasm?.diagnoseProfileBootstrapJson!=="function")throw new RichCommandError("breditor_rich.module","Use a matching Wasm module with extension diagnostics");
 if(typeof bootstrapJson!=="string")throw new TypeError("Expected bootstrap JSON text");
 const result=JSON.parse(wasm.diagnoseProfileBootstrapJson(bootstrapJson));
 if(result?.format!=="breditor/profile-extension-diagnosis"||result.formatVersion!==1||typeof result.ok!=="boolean")throw new RichCommandError("breditor_rich.boundary","Unexpected extension diagnosis");
 return result.ok?Object.freeze({ok:true,extensions:Object.freeze(result.extensions.map(entry=>Object.freeze({id:entry.id,dependencies:Object.freeze([...entry.dependencies]),conflicts:Object.freeze([...entry.conflicts]),inlineFormats:Object.freeze([...entry.inlineFormats]),options:Object.freeze({...(entry.options??{})}),authoringFormats:Object.freeze([...(entry.authoringFormats??entry.inlineFormats)])})))})
  :Object.freeze({ok:false,code:result.code,message:result.message,declaration:result.declaration??null});
}
export function compileStandardRichProfileV4(wasm,bootstrapJson){
 if(typeof wasm?.BreditorRichProfile?.fromStandardBootstrapJsonV4!=="function")throw new RichCommandError("breditor_rich.module","Use a matching Wasm module with standard rich V4 support");
 return compiledProfile(wasm.BreditorRichProfile.fromStandardBootstrapJsonV4(bootstrapJson),4);
}
/** Bootstrap V10 selects rich V5: exactly V4 with the safeLinkV2 link URL policy (http/https plus
 * canonical mailto/tel/sms). V1–V4 factories and the defaults stay strict. */
export function compileRichProfileV5(wasm,bootstrapJson){
 if(typeof wasm?.BreditorRichProfile?.fromBootstrapJsonV5!=="function")throw new RichCommandError("breditor_rich.module","Use a matching Wasm module with rich V5 support");
 return compiledProfile(wasm.BreditorRichProfile.fromBootstrapJsonV5(bootstrapJson),5);
}
export function compileStandardRichProfileV5(wasm,bootstrapJson){
 if(typeof wasm?.BreditorRichProfile?.fromStandardBootstrapJsonV5!=="function")throw new RichCommandError("breditor_rich.module","Use a matching Wasm module with standard rich V5 support");
 return compiledProfile(wasm.BreditorRichProfile.fromStandardBootstrapJsonV5(bootstrapJson),5);
}
/** Bootstrap V11 selects rich V6 (docs/RICH_LANGUAGE_V6.md): V5 plus the V1 parity grammar slices.
 * V1–V5 factories and the defaults stay strict. V6 is not frozen while its slices land. */
export function compileRichProfileV6(wasm,bootstrapJson){
 if(typeof wasm?.BreditorRichProfile?.fromBootstrapJsonV6!=="function")throw new RichCommandError("breditor_rich.module","Use a matching Wasm module with rich V6 support");
 return compiledProfile(wasm.BreditorRichProfile.fromBootstrapJsonV6(bootstrapJson),6);
}
export function compileStandardRichProfileV6(wasm,bootstrapJson){
 if(typeof wasm?.BreditorRichProfile?.fromStandardBootstrapJsonV6!=="function")throw new RichCommandError("breditor_rich.module","Use a matching Wasm module with standard rich V6 support");
 return compiledProfile(wasm.BreditorRichProfile.fromStandardBootstrapJsonV6(bootstrapJson),6);
}

class RichCoreProfile {
  #raw; #descriptor; #ruby; #footnotes; #catalog;
  constructor(raw, descriptor) { this.#raw = raw; this.#descriptor = JSON.stringify(descriptor); try{this.#catalog=read(raw.inlineCatalogJson());const formats=JSON.parse(this.#catalog).formats??[];this.#ruby=formats.some(format=>isRichRubyDeclaration(format));this.#footnotes=formats.some(format=>isRichFootnoteDeclaration(format));}catch{this.#ruby=false;this.#footnotes=false;} }
  #own(editor){if(this.#catalog!==undefined)catalogOwners.set(editor,this.#catalog);if(this.#ruby)rubyOwners.add(editor);if(this.#footnotes)footnoteOwners.add(editor);return editor;}
  #live() { if (!this.#raw) throw new RichCommandError("breditor_rich.disposed", "The rich profile is disposed"); return this.#raw; }
  descriptor() { this.#live(); return JSON.parse(this.#descriptor); }
  supportsPlaceholder(){return this.#live().placeholderVersion?.()==="1";}
  inlineCatalogJson() { return read(this.#live().inlineCatalogJson()); }
  createEditor(documentJson, historyCapacity = "100") {
    const raw = transfer(this.#live().createEditor(documentJson, historyCapacity), "editor", "takeEditor");
    return this.#own(new RichCoreEditor(raw,this.#descriptor));
  }
  restoreEditor(checkpointJson) {
    const raw = transfer(this.#live().restoreEditor(checkpointJson), "editor", "takeEditor");
    return this.#own(new RichCoreEditor(raw,this.#descriptor));
  }
  supportsTypingHistory(){return typeof this.#live().restoreTypingEditor==="function";}
  restoreTypingEditor(checkpointJson){
    const profile=this.#live();if(!this.supportsTypingHistory())throw new RichCommandError("breditor_rich.typing_history_unavailable","Use a matching native owner with typing-history recovery");
    return this.#own(new RichCoreEditor(transfer(profile.restoreTypingEditor(checkpointJson),"editor","takeEditor"),this.#descriptor));
  }
  async restoreTypingEditorAsync(checkpointJson, signal) {
    signal?.throwIfAborted();
    const profile = this.#live();
    if (typeof profile.restoreTypingEditorAsync !== "function") return this.restoreTypingEditor(checkpointJson);
    const raw = await transferRestoredEditor(profile.restoreTypingEditorAsync(checkpointJson, signal), signal);
    return this.#own(new RichCoreEditor(raw, this.#descriptor));
  }
  supportsDocumentSelection(){const p=this.#live();return p.documentSelectionVersion?.()==="1"&&typeof p.restoreDocumentEditor==="function"&&typeof p.restoreDocumentTypingEditor==="function";}
  #documentProfile(){if(!this.supportsDocumentSelection())throw new RichCommandError("breditor_rich.document_selection_unavailable","Use matching native document-selection recovery");return this.#live();}
  createDocumentEditor(documentJson,historyCapacity="100"){
    const p=this.#documentProfile();return this.#own(new RichCoreEditor(transfer(p.createEditor(documentJson,historyCapacity),"editor","takeEditor"),this.#descriptor,"document-v1"));
  }
  restoreDocumentEditor(checkpointJson){return this.#own(new RichCoreEditor(transfer(this.#documentProfile().restoreDocumentEditor(checkpointJson),"editor","takeEditor"),this.#descriptor,"document-v1"));}
  restoreDocumentTypingEditor(checkpointJson){return this.#own(new RichCoreEditor(transfer(this.#documentProfile().restoreDocumentTypingEditor(checkpointJson),"editor","takeEditor"),this.#descriptor,"document-v1"));}
  async restoreDocumentTypingEditorAsync(checkpointJson, signal) {
    signal?.throwIfAborted();
    const profile = this.#documentProfile();
    if (typeof profile.restoreDocumentTypingEditorAsync !== "function") return this.restoreDocumentTypingEditor(checkpointJson);
    const raw = await transferRestoredEditor(profile.restoreDocumentTypingEditorAsync(checkpointJson, signal), signal);
    return this.#own(new RichCoreEditor(raw, this.#descriptor, "document-v1"));
  }
  restoreOriginalAsDocumentEditor(checkpointJson,history="explicit"){
    const p=this.#documentProfile();if(history!=="explicit"&&history!=="typing-v1")throw new TypeError("Expected history explicit or typing-v1");
    if(history==="typing-v1"&&!this.supportsTypingHistory())throw new RichCommandError("breditor_rich.typing_history_unavailable","Use matching native original typing-history recovery");
    return this.#own(new RichCoreEditor(transfer(history==="typing-v1"?p.restoreTypingEditor(checkpointJson):p.restoreEditor(checkpointJson),"editor","takeEditor"),this.#descriptor,"document-v1"));
  }
  dispose() { this.#raw?.free(); this.#raw = undefined; }
}

// Multi-root coordinator access to a root's native owner; never exposed to hosts.
const rootOwners=new WeakMap();
/** Create the native multi-root history coordinator (see docs/MULTIPLE_ROOTS.md). */
export function createRichRootSet(wasm){
  if(typeof wasm?.BreditorRichRootSet!=="function")throw new RichCommandError("breditor_rich.module","Use a matching Wasm module with multi-root support");
  const raw=new wasm.BreditorRichRootSet();
  if(raw.rootSetVersion?.()!=="1"||raw.rootHistoryVersion?.()!=="1"){raw.free();throw new RichCommandError("breditor_rich.module","Use a matching Wasm module with multi-root support");}
  return new RichRootSet(raw);
}
const rootRevision=revision=>{if(revision!==undefined&&typeof revision!=="string")throw new TypeError("Expected a root set revision string");return revision;};
class RichRootSet {
  #raw;
  constructor(raw){this.#raw=raw;}
  #live(){if(!this.#raw)throw new RichCommandError("breditor_rich.disposed","The rich root set is disposed");return this.#raw;}
  #owner(core){const owner=rootOwners.get(core);if(!owner)throw new RichCommandError("breditor_rich.root_owner","Expected a rich core editor from this module");return owner();}
  state(){return JSON.parse(this.#live().stateJson());}
  /** `options.undoable` makes the addition one global Undo step; `options.revision` refuses a stale request. */
  addRoot(meta,core,index,options){const raw=this.#live(),owner=this.#owner(core),json=JSON.stringify(meta);return JSON.parse(read(options?.undoable?raw.addRootUndoable(json,owner,index,rootRevision(options.revision)):raw.addRoot(json,owner,index)));}
  /** An undoable removal keeps the root's editor bound (do not dispose it) while `state().detached` lists it. */
  removeRoot(id,options){const raw=this.#live();return JSON.parse(read(options?.undoable?raw.removeRootUndoable(id,rootRevision(options.revision)):raw.removeRoot(id)));}
  moveRoot(id,index,revision){return JSON.parse(read(this.#live().moveRoot(id,index,rootRevision(revision))));}
  setAttributes(id,attributes,revision){return JSON.parse(read(this.#live().setAttributes(id,JSON.stringify(attributes),rootRevision(revision))));}
  setAttribute(id,key,value,revision){return JSON.parse(read(this.#live().setAttribute(id,key,value,rootRevision(revision))));}
  removeAttribute(id,key,revision){return JSON.parse(read(this.#live().removeAttribute(id,key,rootRevision(revision))));}
  undoStructure(revision){return JSON.parse(read(this.#live().undoStructure(rootRevision(revision))));}
  redoStructure(revision){return JSON.parse(read(this.#live().redoStructure(rootRevision(revision))));}
  focus(id){return JSON.parse(read(this.#live().focus(id)));}
  reconcile(id,core){return read(this.#live().reconcile(id,this.#owner(core)))==="true";}
  checkpointJson(parts){return read(this.#live().checkpointJson(JSON.stringify(parts)));}
  restore(envelope){return JSON.parse(read(this.#live().restore(envelope)));}
  attach(id,core){return JSON.parse(read(this.#live().attach(id,this.#owner(core))));}
  dispose(){this.#raw?.free();this.#raw=undefined;}
}

class RichCoreEditor {
  #raw; #observation; #language; #selectionPolicy; #viewSnapshot; #generalHtml=null; #customBlockManifest=Object.freeze([]);
  #assetReferences=new RichRetainedAssetReferenceRegistry();
  #searches=new Set();
  constructor(raw,descriptor,selectionPolicy="original") { this.#raw = raw;rootOwners.set(this,()=>this.#live());this.#selectionPolicy=selectionPolicy;try{this.#language=JSON.parse(descriptor).richLanguageVersion??1;this.#observation = raw.observe();if((this.#language===3||this.#language===4||this.#language===5||this.#language===6)&&!this.supportsBlockLayout())throw new RichCommandError("breditor_rich.layout_runtime","Use matching native layout V3 commands and reads");if((this.#language===4||this.#language===5||this.#language===6)&&!this.supportsListNumbering())throw new RichCommandError("breditor_rich.list_numbering_runtime","Use matching native rich V4 list numbering commands");if((this.#language===4||this.#language===5||this.#language===6)&&!this.supportsTextLanguage())throw new RichCommandError("breditor_rich.text_language_runtime","Use matching native rich V4 text language commands");if((this.#language===4||this.#language===5||this.#language===6)&&!this.supportsImageLinks())throw new RichCommandError("breditor_rich.image_link_runtime","Use matching native rich V4 image link commands");if((this.#language===4||this.#language===5||this.#language===6)&&!this.supportsDetails())throw new RichCommandError("breditor_rich.details_runtime","Use matching native rich V4 collapsible section commands");if((this.#language===4||this.#language===5||this.#language===6)&&!this.supportsMentions())throw new RichCommandError("breditor_rich.mention_runtime","Use matching native rich V4 mention commands");if((this.#language===4||this.#language===5||this.#language===6)&&!this.supportsTableCaptions())throw new RichCommandError("breditor_rich.table_caption_runtime","Use matching native rich V4 table caption commands");if((this.#language===4||this.#language===5||this.#language===6)&&!this.supportsPageBreaks())throw new RichCommandError("breditor_rich.page_break_runtime","Use matching native rich V4 page break commands");if((this.#language===4||this.#language===5||this.#language===6)&&!this.supportsBookmarks())throw new RichCommandError("breditor_rich.bookmark_runtime","Use matching native rich V4 bookmark commands");if(selectionPolicy==="document-v1"&&!this.supportsDocumentSelection())throw new RichCommandError("breditor_rich.document_selection_unavailable","Use complete matching native document-selection capabilities");}catch(error){this.#observation?.free();raw.free();this.#raw=undefined;throw error;} }
  richLanguageVersion(){this.#live();return this.#language;}
  /** The link URL policy of this owner: 2 (safeLinkV2, contact links) for rich V5 and V6, else 1. */
  linkPolicyVersion(){this.#live();return this.#language===5||this.#language===6?2:1;}
  supportsRetainedAssetReferences(){const raw=this.#live();return raw.retainedAssetReferencesVersion?.()==="1"&&typeof raw.retainedAssetReferencesJson==="function";}
  retainedAssetReferences(revision){const raw=this.#live(),current=this.#observation.revision;if(revision!==undefined&&revision!==current)throw new RichCommandError("breditor_rich.stale_observation","The asset read was prepared from an older rich publication");if(!this.supportsRetainedAssetReferences())throw new RichCommandError("breditor_rich.asset_references_unavailable","Use complete matching native retained asset reads");return this.#assetReferences.retain(read(raw.retainedAssetReferencesJson(this.#observation)),current,"local-history",this.view().documentJson);}
  checkRetainedAssetReferences(value,revision){this.#live();const current=this.#observation.revision;if(revision!==undefined&&revision!==current)throw new RichCommandError("breditor_rich.stale_observation","The asset read was prepared from an older rich publication");this.#assetReferences.check(value,current);}
  supportsPlaceholder(){const raw=this.#live();return raw.placeholderVersion?.()==="1"&&typeof raw.placeholderEmpty==="function";}
  /** `"2"` when `dropGeneralText` also moves multi-block ranges across containers; `"1"` on older owners. */
  generalTextDropVersion(){const raw=this.#live();return typeof raw.generalTextDropVersion==="function"?raw.generalTextDropVersion():"1";}
  placeholderEmpty(revision){const raw=this.#live(),current=this.#observation.revision;if(revision!==undefined&&revision!==current)throw new RichCommandError("breditor_rich.stale_observation","The placeholder read was prepared from an older rich view");if(!this.supportsPlaceholder())throw new RichCommandError("breditor_rich.placeholder_unavailable","Use complete matching native placeholder reads");const value=read(raw.placeholderEmpty(this.#observation));if(value!=="true"&&value!=="false")throw new RichCommandError("breditor_rich.placeholder_read","Invalid native placeholder eligibility");return value==="true";}
  supportsWritingTools(){const raw=this.#live();return raw.writingToolsVersion?.()==="1"&&typeof raw.writingToolsJson==="function";}
  writingTools(revision){const raw=this.#live(),current=this.#observation.revision;if(revision!==undefined&&revision!==current)throw new RichCommandError("breditor_rich.stale_observation","The writing read was prepared from an older rich view");if(!this.supportsWritingTools())throw new RichCommandError("breditor_rich.writing_tools_unavailable","Use complete matching native writing reads");const document=read(raw.writingToolsJson(this.#observation));const selection=typeof raw.writingSelectionCountsJson==="function"?read(raw.writingSelectionCountsJson(this.#observation)):undefined;const value=parseRichWritingTools(document,selection);if(value.revision!==current)throw new RichCommandError("breditor_rich.writing_tools_source","The native writing read has a different source publication");return value;}
  supportsMarkdownInputRules(){const r=this.#live();return r.markdownInputRulesVersion?.()==="1"&&[r.insertPlainTextWithMarkdownRules,r.insertTypingTextWithMarkdownRules].every(method=>typeof method==="function");}
  supportsMarkdownInputRouting(){return this.supportsMarkdownInputRules()&&this.#live().markdownInputRoutingVersion?.()==="1";}
  #markdownInput(method,data,revision){
    const input=JSON.stringify(data),raw=this.#live();
    if(revision!==undefined&&revision!==this.#observation.revision)throw new RichCommandError("breditor_rich.stale_observation","The input was prepared from an older rich view");
    if(!this.supportsMarkdownInputRules())throw new RichCommandError("breditor_rich.input_rules_unavailable","Use complete matching native Markdown input rules");
    const outcome=read(raw[method](this.#observation,input));
    this.#replaceObservation(raw.observe());
    if(!["unchanged","inserted","applied","refused"].includes(outcome))throw new RichCommandError("breditor_rich.boundary","Invalid native input-rule outcome");
    return outcome;
  }
  /** Local plain caret input only; a refused conversion still retained the typed text. */
  insertPlainTextWithMarkdownRules(text,namespace,revision){return this.#markdownInput("insertPlainTextWithMarkdownRules",{text,namespace},revision);}
  /** Natural input and conversion complete before this call returns to any subscriber. */
  insertTypingTextWithMarkdownRules(text,clockMs,namespace,revision){return this.#markdownInput("insertTypingTextWithMarkdownRules",{text,clockMs,namespace},revision);}
  /** Version1 rule sets: plain/natural calls with explicit `rules` plus the Enter autolink split. */
  supportsInputRuleSets(){const r=this.#live();return this.supportsMarkdownInputRules()&&r.inputRuleSetsVersion?.()==="1"&&[r.insertPlainTextWithInputRules,r.insertTypingTextWithInputRules,r.insertParagraphWithAutolink].every(method=>typeof method==="function");}
  #ruleSetInput(method,data,revision){
    if(revision!==undefined&&revision!==this.#observation.revision)throw new RichCommandError("breditor_rich.stale_observation","The input was prepared from an older rich view");
    if(!this.supportsInputRuleSets())throw new RichCommandError("breditor_rich.input_rules_unavailable","Use complete matching native input rule sets");
    return this.#markdownInput(method,data,revision);
  }
  /** `rules` is a nonempty duplicate-free list of `markdown-v1`/`autolink-v1`; refused retains the typed text. */
  insertPlainTextWithInputRules(text,rules,namespace,revision,typography){return this.#ruleSetInput("insertPlainTextWithInputRules",{text,namespace,rules:[...rules],...(typography!==undefined?{typography}:{})},revision);}
  insertTypingTextWithInputRules(text,clockMs,rules,namespace,revision,typography){return this.#ruleSetInput("insertTypingTextWithInputRules",{text,clockMs,namespace,rules:[...rules],...(typography!==undefined?{typography}:{})},revision);}
  /** Version1 `typography-v1` acceptance in the rule-set calls; older runtimes reject the selection at mount. */
  supportsTypographyInputRules(){return this.supportsInputRuleSets()&&this.#live().typographyInputRulesVersion?.()==="1";}
  /** Enter at a collapsed caret, then `autolink-v1`; one Undo removes only the link. */
  insertParagraphWithAutolink(data,revision){return this.#ruleSetInput("insertParagraphWithAutolink",{right:data.right,newItem:data.newItem},revision);}
  supportsSearch(){const raw=this.#live();return raw.searchVersion?.()==="1"&&[raw.findText,raw.checkSearchResults,raw.selectSearchMatch,raw.replaceSearchOne,raw.replaceSearchAll].every(method=>typeof method==="function");}
  #searchOwner(revision){const raw=this.#live();if(revision!==undefined&&revision!==this.#observation.revision)throw new RichCommandError("breditor_rich.stale_observation","The search request was prepared from an older rich view");if(!this.supportsSearch())throw new RichCommandError("breditor_rich.search_unavailable","Use complete matching native search capabilities");return raw;}
  findText(query,revision){const input=JSON.stringify(query),raw=this.#searchOwner(revision);const native=transfer(raw.findText(this.#observation,input),"results","takeResults");let results;results=new OwnedRichSearchResults(this,native,()=>this.#searches.delete(results));this.#searches.add(results);return results;}
  checkSearchResults(results,revision){const raw=this.#searchOwner(revision);read(raw.checkSearchResults(this.#observation,nativeSearchResults(this,results)));}
  selectSearchMatch(results,index,revision){const raw=this.#searchOwner(revision);return this.#publish(raw.selectSearchMatch(this.#observation,nativeSearchResults(this,results),index));}
  replaceSearchOne(results,index,replacement,revision){const input=JSON.stringify(replacement),raw=this.#searchOwner(revision);return this.#publish(raw.replaceSearchOne(this.#observation,nativeSearchResults(this,results),index,input));}
  replaceSearchAll(results,replacement,revision){const input=JSON.stringify(replacement),raw=this.#searchOwner(revision);return this.#publish(raw.replaceSearchAll(this.#observation,nativeSearchResults(this,results),input));}
  #live() { if (!this.#raw) throw new RichCommandError("breditor_rich.disposed", "The rich editor is disposed"); return this.#raw; }
  /** Optional exact revision guard for a toolbar/async host operation prepared from view(). */
  execute(command, expectedRevision) {
    const raw = this.#live();
    if (expectedRevision !== undefined && expectedRevision !== this.#observation.revision) {
      throw new RichCommandError("breditor_rich.stale_observation", "The command was prepared from an older rich view");
    }
    const input = typeof command === "string" ? command : JSON.stringify(command?.kind==="changeSelectionLayout"?{...command,data:JSON.parse(encodeBlockLayoutPatch(command.data))}:command?.kind==="setListNumbering"?{...command,data:encodeListNumberingPatch(command.data)}:command?.kind==="setTextLanguage"?{...command,data:encodeTextLanguageIntent(command.data)}:command?.kind==="setTextDirection"?{...command,data:encodeTextDirectionIntent(command.data)}:command?.kind==="setTableCellPresentation"?{...command,data:encodeCellPresentationIntent(command.data)}:command?.kind==="setTablePresentation"?{...command,data:encodeTablePresentationIntent(command.data)}:command?.kind==="setTableRole"?{...command,data:encodeTableRoleIntent(command.data)}:command?.kind==="setImageLink"?{...command,data:encodeImageLinkIntent(command.data)}:command?.kind==="setImageLayout"?{...command,data:encodeImageLayoutIntent(command.data)}:command?.kind==="setPageRunningContent"?{...command,data:encodePageRunningIntent(command.data)}:command?.kind==="insertMention"?{...command,data:encodeMentionIntent(command.data)}:command?.kind==="setBookmark"?{...command,data:encodeSetBookmarkIntent(command.data)}:command?.kind==="renameBookmark"?{...command,data:encodeRenameBookmarkIntent(command.data)}:command?.kind==="setBookmarkAnchor"?{...command,data:encodeBookmarkAnchorIntent(command.data)}:command);
    return this.#publish(raw.execute(this.#observation,input));
  }
  #publish(result){
    try {
      const status = result.status;
      if (status === "error") throw failure(result);
      const next = result.takeObservation();
      if (!next) throw new RichCommandError("breditor_rich.boundary", "The next observation was absent");
      this.#replaceObservation(next);
      return status;
    } finally { result.free(); }
  }
  #replaceObservation(next) {
    this.#observation?.free();
    this.#observation=next;
    this.#viewSnapshot=undefined;
  }
  view() {
    this.#live();
    // A native observation is immutable. Detach the object metadata on each read and reuse the document string.
    if(this.#viewSnapshot!==undefined){
      const {documentJson,metadataJson}=this.#viewSnapshot;
      const view=JSON.parse(metadataJson);
      view.documentJson=documentJson;
      return view;
    }
    const observation=this.#observation,documentScope=this.#selectionPolicy==="document-v1";
    // A split read keeps the document string out of the record, so it is neither escaped nor parsed again.
    if(typeof (documentScope?observation.documentViewMetadataJson:observation.viewMetadataJson)==="function"){
      const metadataJson=read(documentScope?observation.documentViewMetadataJson():observation.viewMetadataJson());
      const view=JSON.parse(metadataJson);
      view.documentJson=read(observation.documentJson());
      this.#viewSnapshot={documentJson:view.documentJson,metadataJson};
      return view;
    }
    const encoded=read(documentScope?observation.documentViewJson():observation.viewJson());
    const view=JSON.parse(encoded);
    this.#viewSnapshot={documentJson:view.documentJson,metadataJson:JSON.stringify({...view,documentJson:null})};
    return view;
  }
  selectionPolicy(){this.#live();return this.#selectionPolicy;}
  supportsDocumentSelection(){const r=this.#live();return r.documentSelectionVersion?.()==="1"&&r.documentTypingVersion?.()==="1"&&r.generalCopyVersion?.()==="1"&&[r.selectDocument,r.replaceDocumentPlainText,r.replaceDocumentTypingText,r.documentCheckpointJson,this.#observation.documentViewJson,this.#observation.generalClipboardJson].every(method=>typeof method==="function");}
  #documentCommand(method,input,revision){
    const r=this.#live();if(revision!==undefined&&revision!==this.#observation.revision)throw new RichCommandError("breditor_rich.stale_observation","The document intent was prepared from an older rich view");
    if(this.#selectionPolicy!=="document-v1"||!this.supportsDocumentSelection())throw new RichCommandError("breditor_rich.document_selection_unavailable","Use an explicitly selected document facade with matching native capabilities");
    return this.#publish(input===undefined?r[method](this.#observation):r[method](this.#observation,JSON.stringify(input)));
  }
  selectDocument(revision){return this.#documentCommand("selectDocument",undefined,revision);}
  supportsDocumentNavigation(){const r=this.#live();return this.supportsDocumentSelection()&&r.documentNavigationVersion?.()==="1"&&typeof r.collapseDocumentSelection==="function";}
  collapseDocumentSelection(side,revision){const r=this.#live();if(revision!==undefined&&revision!==this.#observation.revision)throw new RichCommandError("breditor_rich.stale_observation","The document intent was prepared from an older rich view");if(this.#selectionPolicy!=="document-v1"||!this.supportsDocumentNavigation())throw new RichCommandError("breditor_rich.document_navigation_unavailable","Use an explicit document facade with matching native edge navigation");return this.#publish(r.collapseDocumentSelection(this.#observation,side));}
  supportsDocumentClipboard(){const r=this.#live();return this.supportsDocumentSelection()&&r.documentClipboardVersion?.()==="1"&&typeof r.pasteDocumentClipboard==="function";}
  pasteDocumentClipboard(clipboardJson,prefix,revision){if(!this.supportsDocumentClipboard())throw new RichCommandError("breditor_rich.document_clipboard_unavailable","Use matching native whole-document rich paste");return this.#documentCommand("pasteDocumentClipboard",{clipboardJson,prefix},revision);}
  replaceDocumentPlainText(paragraph,text,revision){return this.#documentCommand("replaceDocumentPlainText",{paragraph,text},revision);}
  replaceDocumentTypingText(paragraph,text,clockMs,revision){return this.#documentCommand("replaceDocumentTypingText",{paragraph,text,clockMs},revision);}
  supportsDocumentReplace(){const r=this.#live();return r.documentReplaceVersion?.()==="1"&&typeof r.replaceDocumentClipboard==="function"&&typeof this.#observation.wholeDocumentClipboardJson==="function";}
  copyWholeDocument(){if(!this.supportsDocumentReplace())throw new RichCommandError("breditor_rich.document_replace_unavailable","Use matching native whole-document replacement");const value=read(this.#observation.wholeDocumentClipboardJson(),true);return value===null?null:JSON.parse(value);}
  replaceDocumentClipboard(clipboardJson,prefix,revision){const r=this.#live();if(revision!==undefined&&revision!==this.#observation.revision)throw new RichCommandError("breditor_rich.stale_observation","The document intent was prepared from an older rich view");if(!this.supportsDocumentReplace())throw new RichCommandError("breditor_rich.document_replace_unavailable","Use matching native whole-document replacement");return this.#publish(r.replaceDocumentClipboard(this.#observation,JSON.stringify({clipboardJson,prefix})));}
  copyDocument(){this.#live();if(this.#selectionPolicy!=="document-v1"||!this.supportsDocumentSelection())throw new RichCommandError("breditor_rich.document_selection_unavailable","Use an explicitly selected document facade with matching native capabilities");return this.generalClipboard();}
  documentJson() { this.#live(); return read(this.#observation.documentJson()); }
  supportsStandardInlineControls() { const raw=this.#live();return typeof raw.inlineControlsVersion==="function"&&raw.inlineControlsVersion()==="1"&&typeof this.#observation.caretFormatsJson==="function"; }
  supportsInlinePropertyPatches() { const raw=this.#live();return typeof raw.inlinePropertyPatchesVersion==="function"&&raw.inlinePropertyPatchesVersion()==="1"; }
  supportsCodeExit(){const raw=this.#live();return typeof raw.codeExitVersion==="function"&&raw.codeExitVersion()==="1";}
  supportsCodeExitFromBlankLine(){const raw=this.#live();return this.supportsCodeExit()&&typeof raw.codeExitBlankLineVersion==="function"&&raw.codeExitBlankLineVersion()==="1";}
  supportsFlowNavigation(){const raw=this.#live();return typeof raw.flowNavigationVersion==="function"&&raw.flowNavigationVersion()==="1";}
  supportsGapCursor(){const raw=this.#live();return this.supportsFlowNavigation()&&typeof raw.gapCursorVersion==="function"&&raw.gapCursorVersion()==="1";}
  supportsAtomEditing(){const raw=this.#live();return typeof raw.atomEditVersion==="function"&&raw.atomEditVersion()==="1";}
  supportsGeneralRanges(){const raw=this.#live();return typeof raw.generalRangeVersion==="function"&&raw.generalRangeVersion()==="1";}
  supportsGeneralInlinePaste(){const raw=this.#live();return this.supportsGeneralRanges()&&typeof raw.generalInlinePasteVersion==="function"&&raw.generalInlinePasteVersion()==="1";}
  supportsGeneralFlowPaste(){const raw=this.#live();return this.supportsGeneralRanges()&&typeof raw.generalFlowPasteVersion==="function"&&raw.generalFlowPasteVersion()==="1";}
  supportsGeneralParagraph(){const raw=this.#live();return this.supportsGeneralRanges()&&typeof raw.generalParagraphVersion==="function"&&raw.generalParagraphVersion()==="1";}
  supportsGeneralCopy(){const raw=this.#live();return typeof raw.generalCopyVersion==="function"&&raw.generalCopyVersion()==="1"&&typeof this.#observation.generalClipboardJson==="function";}
  generalClipboard(){this.#live();if(!this.supportsGeneralCopy())throw new Error("Use matching native general clipboard copy");const value=read(this.#observation.generalClipboardJson(),true);return value===null?null:JSON.parse(value);}
  supportsClipboardInterchange(){const raw=this.#live();return raw.clipboardInterchangeVersion?.()==="1"&&typeof raw.admitClipboardRoot==="function"&&typeof raw.validateClipboard==="function";}
  admitClipboardRoot(kind,rootJson){const raw=this.#live();if(!this.supportsClipboardInterchange())throw new RichCommandError("breditor_rich.clipboard_interchange_unavailable","Use matching native clipboard interchange");return JSON.parse(read(raw.admitClipboardRoot(kind,rootJson)));}
  validateClipboard(clipboardJson){const raw=this.#live();if(!this.supportsClipboardInterchange())throw new RichCommandError("breditor_rich.clipboard_interchange_unavailable","Use matching native clipboard interchange");return JSON.parse(read(raw.validateClipboard(clipboardJson)));}
  supportsClipboardTextPolicy(){const raw=this.#live();return typeof raw.clipboardTextPolicyVersion==="function"&&raw.clipboardTextPolicyVersion()==="1"&&typeof this.#observation.projectClipboardText==="function";}
  projectClipboardText(selection,clipboardJson,revision){this.#live();if(revision!==undefined&&revision!==this.#observation.revision)throw new RichCommandError("breditor_rich.stale_observation","The clipboard projection was prepared from an older rich view");if(!this.supportsClipboardTextPolicy())throw new RichCommandError("breditor_rich.clipboard_text_policy_unavailable","Use matching native clipboard text policy");return JSON.parse(read(this.#observation.projectClipboardText(JSON.stringify({selection,clipboardJson}))));}
  supportsSelectionFormatting(){const raw=this.#live();return typeof raw.selectionFormattingVersion==="function"&&raw.selectionFormattingVersion()==="1"&&typeof this.#observation.selectionCoverageJson==="function"&&typeof this.#observation.selectionFormatStateJson==="function";}
  supportsBlockLayout(){const raw=this.#live();return (this.#language===3||this.#language===4||this.#language===5||this.#language===6)&&typeof raw.blockLayoutVersion==="function"&&raw.blockLayoutVersion()==="1"&&typeof this.#observation.blockLayoutStateJson==="function";}
  supportsListNumbering(){const raw=this.#live();return (this.#language===4||this.#language===5||this.#language===6)&&typeof raw.listNumberingVersion==="function"&&raw.listNumberingVersion()==="1";}
  supportsListMarkers(){const raw=this.#live();return this.#language===6&&typeof raw.listMarkerVersion==="function"&&raw.listMarkerVersion()==="1";}
  supportsCaseChange(){const raw=this.#live();return typeof raw.caseChangeVersion==="function"&&raw.caseChangeVersion()==="1";}
  supportsTextDirection(){const raw=this.#live();return this.#language===6&&typeof raw.textDirectionVersion==="function"&&raw.textDirectionVersion()==="1";}
  supportsTextLanguage(){const raw=this.#live();return (this.#language===4||this.#language===5||this.#language===6)&&typeof raw.textLanguageVersion==="function"&&raw.textLanguageVersion()==="1";}
  supportsImageLinks(){const raw=this.#live();return (this.#language===4||this.#language===5||this.#language===6)&&typeof raw.imageLinkVersion==="function"&&raw.imageLinkVersion()==="1";}
  supportsDetails(){const raw=this.#live();return (this.#language===4||this.#language===5||this.#language===6)&&typeof raw.detailsVersion==="function"&&raw.detailsVersion()==="1";}
  /** The owner's profile includes the opt-in ruby V1 extension (`breditor-ruby/ruby`). */
  supportsRubyAnnotations(){this.#live();return rubyOwners.has(this);}
  inlineCatalogJson(){this.#live();const catalog=catalogOwners.get(this);if(catalog===undefined)throw new RichCommandError("breditor_rich.inline_catalog","This editor's profile reported no inline catalog");return catalog;}
  /** The owner's profile includes the opt-in footnote V1 extension (`breditor-footnote/footnote`). */
  supportsFootnotes(){this.#live();return footnoteOwners.has(this);}
  supportsMentions(){const raw=this.#live();return (this.#language===4||this.#language===5||this.#language===6)&&typeof raw.mentionVersion==="function"&&raw.mentionVersion()==="1";}
  supportsMentionKinds(){const raw=this.#live();return this.#language===6&&typeof raw.mentionKindVersion==="function"&&raw.mentionKindVersion()==="1";}
  /** Rich V6 inline editable exceptions: the `breditor/editable-range` format and policy `ranges`. */
  /** Rich V6 table and cell presentation: `setTableCellPresentation`, `setTablePresentation` and the state read. */
  supportsTablePresentation(){const raw=this.#live();return this.#language===6&&typeof raw.tablePresentationVersion==="function"&&raw.tablePresentationVersion()==="1";}
  /** Rich V6 image layout: `setImageLayout` (block, wrap-start, wrap-end, inline). */
  supportsImageLayout(){const raw=this.#live();return this.#language===6&&typeof raw.imageLayoutVersion==="function"&&raw.imageLayoutVersion()==="1";}
  supportsImageReferences(){return this.supportsImageLayout();}
  /** Rich V6 running page content: `setPageRunningContent` (header, footer, first page). */
  supportsPageRunning(){const raw=this.#live();return this.#language===6&&typeof raw.pageRunningVersion==="function"&&raw.pageRunningVersion()==="1";}
  tablePresentationState(){this.#live();if(!this.supportsTablePresentation()||typeof this.#observation.tablePresentationStateJson!=="function")throw new RichCommandError("breditor_rich.table_presentation_unavailable","Use an explicitly selected matching rich V6 owner");return parseTablePresentationState(this.#observation.tablePresentationStateJson());}
  /** Rich V6 layout and nested tables: `setTableRole`, the role read and a table inside a table cell. */
  supportsLayoutTables(){const raw=this.#live();return this.#language===6&&typeof raw.layoutTablesVersion==="function"&&raw.layoutTablesVersion()==="1";}
  tableRoleState(){this.#live();if(!this.supportsLayoutTables()||typeof this.#observation.tableRoleState!=="function")throw new RichCommandError("breditor_rich.layout_tables_unavailable","Use an explicitly selected matching rich V6 owner");return parseTableRoleState(this.#observation.tableRoleState());}
  /** Rich V6 inline bookmarks: the `breditor/bookmark-anchor` format and `setBookmarkAnchor`. */
  supportsInlineBookmarks(){const raw=this.#live();return this.#language===6&&typeof raw.inlineBookmarkVersion==="function"&&raw.inlineBookmarkVersion()==="1";}
  supportsEditableRanges(){const raw=this.#live();return this.#language===6&&typeof raw.editableRangeVersion==="function"&&raw.editableRangeVersion()==="1";}
  /** Rich V6 skip-level list items: `indentListItems` with `skipItem`. */
  supportsSkipItems(){const raw=this.#live();return this.#language===6&&typeof raw.skipItemVersion==="function"&&raw.skipItemVersion()==="1";}
  /** Rich V6 document title: `setDocumentTitle`, `enterDocumentBody`, `pasteDocumentTitle` and `documentTitle()`. */
  supportsDocumentTitle(){const raw=this.#live();return this.#language===6&&typeof raw.documentTitleVersion==="function"&&raw.documentTitleVersion()==="1";}
  /** The V6 document title text, or `null` when the document has none (always `null` before V6). */
  documentTitle(){const raw=this.#live();if(!this.supportsDocumentTitle()||typeof raw.documentTitleJson!=="function")return null;return JSON.parse(raw.documentTitleJson());}
  supportsTriggerComposite(){const raw=this.#live();return typeof raw.triggerCompositeVersion==="function"&&raw.triggerCompositeVersion()==="1";}
  supportsCommandGroup(){const raw=this.#live();return typeof raw.commandGroupVersion==="function"&&raw.commandGroupVersion()==="1";}
  supportsCommandGroupLists(){const raw=this.#live();return this.supportsCommandGroup()&&typeof raw.commandGroupListVersion==="function"&&raw.commandGroupListVersion()==="1";}
  supportsTableCaptions(){const raw=this.#live();return (this.#language===4||this.#language===5||this.#language===6)&&typeof raw.tableCaptionVersion==="function"&&raw.tableCaptionVersion()==="1";}
  supportsBookmarks(){const raw=this.#live();return (this.#language===4||this.#language===5||this.#language===6)&&typeof raw.bookmarkVersion==="function"&&raw.bookmarkVersion()==="1";}
  bookmarkIndex(){this.#live();if(!this.supportsBookmarks()||typeof this.#observation.bookmarkIndexJson!=="function")throw new RichCommandError("breditor_rich.bookmark_unavailable","Use an explicitly selected matching rich V4 owner");return JSON.parse(read(this.#observation.bookmarkIndexJson()));}
  supportsEmbeds(){const raw=this.#live();return this.#language===6&&typeof raw.embedVersion==="function"&&raw.embedVersion()==="1";}
  supportsWhiteboards(){const raw=this.#live();return this.#language===6&&raw.whiteboardVersion?.()==="1";}
  supportsCustomBlocks(){const raw=this.#live();return this.#language===6&&typeof raw.customBlockVersion==="function"&&raw.customBlockVersion()==="1";}
  setCustomBlockRegistry(registryJson){this.#live();if(!this.supportsCustomBlocks())throw new RichCommandError("breditor_rich.custom_block_profile","Use an explicitly selected rich V6 owner");
   if(registryJson!==null&&typeof registryJson!=="string")throw new TypeError("registryJson must be a string or null");
   this.#customBlockManifest=parseCustomBlockManifest(read(this.#raw.setCustomBlockRegistry(registryJson??undefined)));return this.#customBlockManifest;}
  customBlockManifest(){this.#live();return this.#customBlockManifest;}
  customBlock(block){this.#live();if(!this.supportsCustomBlocks())throw new RichCommandError("breditor_rich.custom_block_profile","Use an explicitly selected rich V6 owner");return JSON.parse(read(this.#raw.customBlockJson(String(block))));}
  supportsInlineMath(){const raw=this.#live();return this.#language===6&&typeof raw.inlineMathVersion==="function"&&raw.inlineMathVersion()==="1";}
  supportsTableOfContents(){const raw=this.#live();return this.#language===6&&typeof raw.tableOfContentsVersion==="function"&&raw.tableOfContentsVersion()==="1";}
  supportsGeneralHtml(){const raw=this.#live();return this.#language===6&&typeof raw.generalHtmlVersion==="function"&&raw.generalHtmlVersion()==="1"&&typeof raw.setGeneralHtmlPolicy==="function";}
  generalHtmlPolicy(){return this.#generalHtml===null?null:{elements:[...this.#generalHtml.elements],attributes:[...this.#generalHtml.attributes]};}
  /** Install, replace or clear (`null`) the live General HTML allowlist; returns whether it changed. */
  setGeneralHtmlPolicy(policy){
    const raw=this.#live();
    const names=value=>Array.isArray(value)&&value.every(name=>typeof name==="string");
    if(policy!==null&&(typeof policy!=="object"||!names(policy.elements)||!names(policy.attributes)))throw new TypeError("generalHtml policy must be null or {elements:string[],attributes:string[]}");
    if(!this.supportsGeneralHtml())throw new RichCommandError("breditor_rich.general_html_runtime","Use the matching explicitly selected rich V6 profile");
    const input=JSON.stringify(policy===null?null:{format:"breditor/rich-general-html-policy",formatVersion:1,elements:[...policy.elements],attributes:[...policy.attributes]});
    const changed=read(raw.setGeneralHtmlPolicy(input));if(changed!=="true"&&changed!=="false")throw new RichCommandError("breditor_rich.boundary","Invalid policy result");
    this.#generalHtml=policy===null?null:Object.freeze({elements:Object.freeze([...policy.elements]),attributes:Object.freeze([...policy.attributes])});
    return changed==="true";
  }
  supportsNotes(){const raw=this.#live();return this.#language===6&&typeof raw.noteVersion==="function"&&raw.noteVersion()==="1";}
  supportsCrossReferences(){return this.crossReferenceVersion()!==0;}
  crossReferenceVersion(){const raw=this.#live();if(this.#language!==6)return 0;const version=raw.crossReferenceVersion?.();return version==="1"?1:version==="2"?2:0;}
  supportsTemplates(){const raw=this.#live();return this.#language===6&&typeof raw.templateVersion==="function"&&raw.templateVersion()==="1";}
  supportsHtmlComments(){const raw=this.#live();return this.#language===6&&typeof raw.htmlCommentVersion==="function"&&raw.htmlCommentVersion()==="1";}
  supportsPageBreaks(){const raw=this.#live();return (this.#language===4||this.#language===5||this.#language===6)&&typeof raw.pageBreakVersion==="function"&&raw.pageBreakVersion()==="1";}
  blockLayoutState(){this.#live();if(!this.supportsBlockLayout())throw new RichCommandError("breditor_rich.layout_unavailable","Use an explicitly selected matching native layout V3 owner");return JSON.parse(read(this.#observation.blockLayoutStateJson()));}
  selectionCoverage(scope="selection"){this.#live();if(!this.supportsSelectionFormatting())throw new RichCommandError("breditor_rich.selection_formatting_unavailable","Use a matching native selection-formatting owner");return JSON.parse(read(this.#observation.selectionCoverageJson(scope)));}
  selectionFormatState(kind){this.#live();if(!this.supportsSelectionFormatting())throw new RichCommandError("breditor_rich.selection_formatting_unavailable","Use a matching native selection-formatting owner");return JSON.parse(read(this.#observation.selectionFormatStateJson(kind)));}
  supportsStandardScriptState(){this.#live();return typeof this.#observation.standardScriptStateJson==="function";}
  standardScriptState(){this.#live();if(!this.supportsStandardScriptState())throw new RichCommandError("breditor_rich.standard_script_state_unavailable","Use a matching Wasm module with the combined script read");return JSON.parse(read(this.#observation.standardScriptStateJson()));}
  supportsTypingHistory(){const raw=this.#live();return typeof raw.typingHistoryVersion==="function"&&raw.typingHistoryVersion()==="1"&&typeof raw.enableTypingHistory==="function"&&typeof raw.closeTypingGroup==="function";}
  #typingPolicy(method,revision){
    const raw=this.#live();if(revision!==undefined&&revision!==this.#observation.revision)throw new RichCommandError("breditor_rich.stale_observation","The history intent was prepared from an older rich view");
    if(!this.supportsTypingHistory())throw new RichCommandError("breditor_rich.typing_history_unavailable","Use a matching native owner with natural typing history");
    const value=read(raw[method](this.#observation));if(value!=="true"&&value!=="false")throw new RichCommandError("breditor_rich.boundary","Invalid history policy result");
    if(value==="false")return false;
    this.#replaceObservation(raw.observe());return true;
  }
  enableTypingHistory(revision){return this.#typingPolicy("enableTypingHistory",revision);}
  closeTypingGroup(revision){return this.#typingPolicy("closeTypingGroup",revision);}
  supportsReadOnly() { const raw=this.#live();return typeof raw.readOnlyVersion==="function"&&raw.readOnlyVersion()==="1"&&typeof raw.setReadOnly==="function"; }
  setReadOnly(value,expectedRevision) {
    const raw=this.#live();if(typeof value!=="boolean")throw new TypeError("readOnly must be Boolean");
    if(expectedRevision!==undefined&&expectedRevision!==this.#observation.revision)throw new RichCommandError("breditor_rich.stale_observation","The policy was prepared from an older rich view");
    if(!this.supportsReadOnly())throw new RichCommandError("breditor_rich.read_only_unavailable","Use a matching native owner with read-only enforcement");
    const changed=read(raw.setReadOnly(this.#observation,value));if(changed!=="true"&&changed!=="false")throw new RichCommandError("breditor_rich.boundary","Invalid policy result");
    this.#replaceObservation(raw.observe());return changed==="true";
  }
  supportsRestrictedEditing(){const raw=this.#live();return raw.restrictedEditingVersion?.()==="1"&&typeof raw.setRestrictedEditing==="function"&&typeof raw.navigateRestrictedRegion==="function";}
  /** Install, replace or clear (`null`) the live block-region policy; returns whether it changed. */
  setRestrictedEditing(policy,expectedRevision){
    const raw=this.#live();
    if(policy!==null&&(typeof policy!=="object"||!Array.isArray(policy.editable)||!policy.editable.every(id=>typeof id==="string")||policy.ranges!==undefined&&(!Array.isArray(policy.ranges)||!policy.ranges.every(id=>typeof id==="string"))))throw new TypeError("restrictedEditing policy must be null or {editable:string[],ranges?:string[]}");
    if(policy?.ranges?.length&&!this.supportsEditableRanges())throw new RichCommandError("breditor_rich.editable_range_runtime","Use the matching explicitly selected rich V6 profile");
    if(expectedRevision!==undefined&&expectedRevision!==this.#observation.revision)throw new RichCommandError("breditor_rich.stale_observation","The policy was prepared from an older rich view");
    if(!this.supportsRestrictedEditing())throw new RichCommandError("breditor_rich.restricted_editing_unavailable","Use a matching native owner with restricted editing");
    const input=JSON.stringify(policy===null?null:{format:"breditor/rich-restricted-policy",formatVersion:1,editable:[...policy.editable],...(policy.ranges?.length?{ranges:[...policy.ranges]}:{})});
    const changed=read(raw.setRestrictedEditing(this.#observation,input));if(changed!=="true"&&changed!=="false")throw new RichCommandError("breditor_rich.boundary","Invalid policy result");
    this.#replaceObservation(raw.observe());return changed==="true";
  }
  /** Select the next/previous editable region; `unchanged` at either end. */
  navigateRestrictedRegion(forward,expectedRevision){
    const raw=this.#live();
    if(expectedRevision!==undefined&&expectedRevision!==this.#observation.revision)throw new RichCommandError("breditor_rich.stale_observation","The navigation was prepared from an older rich view");
    if(!this.supportsRestrictedEditing())throw new RichCommandError("breditor_rich.restricted_editing_unavailable","Use a matching native owner with restricted editing");
    return this.#publish(raw.navigateRestrictedRegion(this.#observation,forward===true));
  }
  caretFormats() { this.#live();if(typeof this.#observation.caretFormatsJson!=="function")throw new RichCommandError("breditor_rich.caret_formats_read","Use a matching Wasm module with caret-format reads");return JSON.parse(read(this.#observation.caretFormatsJson())); }
  inlineFormatState(kind) {
    this.#live();
    if(typeof kind!=="string"||kind.length>128)throw new RichCommandError("breditor_rich.inline_state","Expected a bounded declared format kind");
    return JSON.parse(read(this.#observation.inlineFormatStateJson(kind)));
  }
  clipboard() { this.#live(); const value = read(this.#observation.clipboardJson(), true); return value === null ? null : JSON.parse(value); }
  checkpointJson() { const raw=this.#live();return read(this.#selectionPolicy==="document-v1"?raw.documentCheckpointJson():raw.checkpointJson()); }
  async checkpointJsonAsync(signal) {
    signal?.throwIfAborted();
    const raw = this.#live();
    if (typeof raw.checkpointJsonAsync !== "function") return this.checkpointJson();
    const result = await raw.checkpointJsonAsync(this.#selectionPolicy === "document-v1", signal);
    if (signal?.aborted) {
      result.free();
      signal.throwIfAborted();
    }
    return read(result);
  }
  dispose() { for(const results of [...this.#searches])results.dispose();this.#replaceObservation(undefined); this.#raw?.free(); this.#raw = undefined; }
}
export {resolveRichUi,defaultRichUi,richUiStringsEn,richChromeIsRtl} from "./dist/browser/ui_locale.js";
export {richUiPanelStringsEn,richUiNoticeCodes} from "./dist/browser/ui_locale.js";
export {richRestrictedEditingStyles,applyRestrictedPresentation} from "./dist/browser/render.js";
// Opt-in emoji autocomplete, shortcode rule and picker (docs/EMOJI.md). Built-in data ships separately (@breditor/editor/emoji-data).
export {createRichEmojiCatalog,applyRichEmojiSkinTone,readRichEmojiRecent,recordRichEmojiRecent,readRichEmojiSkinTone,requireRichEmojiSkinTone,requireRichEmojiCatalog,isRichEmojiText,richEmojiNameShortcode,richGraphemeCount,richEmojiSkinTones,richEmojiBuiltInCategories,RICH_EMOJI_MAX_CATEGORIES,RICH_EMOJI_MAX_ENTRIES,RICH_EMOJI_MAX_RECENT,mountRichEmojiSuggestions,mountRichEmojiSuggestionSession,mountRichEmojiShortcodes,mountRichEmojiShortcodeRule,richEmojiReplacementCommand,richTextHasCodeAt,richEmojiTrigger,richEmojiShortcodeRuleId,mountRichEmojiPicker,richEmojiControlSpec,createRichEmojiToolbar,richEmojiCategoryLabel,richEmojiControlId,richEmojiPickerStyles,richEmojiUiStringsEn,richEmojiCategoryUiKeys,richEmojiToneUiKeys} from "./dist/browser/index.js";
export {chemistryToLatex,chemistryBody,expandChemistry,richChemistryMaxLength} from "./dist/browser/chemistry.js";
export {checkedMathCandidates,createHttpHandwritingRecognizer,createHandwritingTestStub,inkJson,mountInkCapture,richInkLimits,defaultRichInkCaptureLabels} from "./dist/browser/handwriting.js";
export {readWhiteboard,whiteboardRefusal,whiteboardStoredProperties,isWhiteboard,zBetween,zKeys,restack,stackingOrder,zTop,boxPoint,anchorPoint,endpointPoint,objectBounds,boardBounds,readingOrder,objectName,describeObject,richWhiteboardKind,richWhiteboardObjectKind,richWhiteboardClass,richWhiteboardLimits,richWhiteboardObjectKinds,richWhiteboardShapes,richWhiteboardColors,richWhiteboardAnchors,richWhiteboardPalette,richWhiteboardDefaults,defaultRichWhiteboardLabels} from "./dist/browser/whiteboard.js";
export {exportWhiteboardSvg,whiteboardSvgTree,whiteboardObjectNodes,serializeSvg,buildSvg,exportBounds,whiteboardTextClipped,lineOverflows,connectionHandles,richWhiteboardSvgElements,richWhiteboardSvgNamespace} from "./dist/browser/whiteboard_svg.js";
export {mountWhiteboard,richWhiteboardTools,defaultRichWhiteboardViewLabels} from "./dist/browser/whiteboard_view.js";
export {insertWhiteboard,setWhiteboard,addWhiteboardObjects,updateWhiteboardObjects,deleteWhiteboardObjects,setWhiteboardObjectText} from "./dist/browser/whiteboard_commands.js";
export {whiteboardToolbarControls,whiteboardControlDefinition,selectedWhiteboard,defaultRichWhiteboardControlLabels} from "./dist/browser/whiteboard_controls.js";

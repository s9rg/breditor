import type {RichRestrictedPolicy} from "@breditor/experimental-rich-content";
import type {RichView,RichSelection,RichPoint,FormatLiteral,TextNode} from "@breditor/experimental-rich-content/rendering";
import type {SharedProtocolBinding} from "./protocol.js";
import type {SharedReviewRustCapability} from "./review_types.js";
import type {SharedReviewGenerationRustCapability,SharedContinuedReviewHistoryRustCapability,SharedReadOnlyReviewHistoryRustCapability} from "./review_generations.js";
import type {SharedVersionsRustCapability} from "./version_types.js";
import type {SharedSuggestionsRustCapability} from "./suggestion_types.js";
import type {SharedReviewedHistoryRustCapability,SharedReviewedHistoryIdentity} from "./reviewed_history_types.js";
import type {SharedNativeSearchResults} from "./search_results.js";
import type {SharedSegmentedRustCapability} from "./segmented_history.js";
import type {SharedReadOnlyHistoryRustCapability} from "./read_only_history.js";
export type {RichSelection,RichPoint,RichCell,FormatLiteral,ElementNode,RichModel,RenderOptions,AssetBinding} from "@breditor/experimental-rich-content/rendering";
export type {RichInlineFormatState,RichInlineFormatStateRead} from "@breditor/experimental-rich-content/rendering";
export type SharedView=Omit<RichView,"format">&{format:"breditor/shared-rich-view";causalVersion:string;selectionOutcome:{kind:string;reason?:string};historyPolicy?:"reviewed-v1"};
/** Independent explicit scope policy; original view and selection DTOs stay closed. */
export type SharedSelectionPolicy="original"|"document-v1";
export type SharedDocumentSelection=RichSelection|Readonly<{kind:"document"}>;
export type SharedDocumentView=Omit<SharedView,"format"|"selection">&{format:"breditor/shared-document-view";selection:SharedDocumentSelection|null;selectionEditing:"document-v1"};
export type SharedEditorView<P extends SharedSelectionPolicy="original">=P extends "document-v1"?SharedDocumentView:SharedView;
/** Explicit immutable owner policy; the old per-dispatch default is unchanged. */
export type SharedHistoryPolicy="explicit"|"typing-v1";
/** Independent immutable replay/range policy; old sessions keep original semantics. */
export type SharedRangePolicy="original"|"general-v1";
type Op<K extends string,D>=Readonly<{kind:K;data:D}>;
type Position={parent:string|null;before:string|null};
type ListStyle={kind:"bullet"}|{kind:"ordered";start:number};
/** Fresh Document V2 candidates, not existing document subtrees or unchecked publication proof. */
export interface SharedNode {kind:"element";type:string;entityId:null;properties:Readonly<Record<string,unknown>>;children:readonly (SharedNode|TextNode)[]}
/** Captions are one ordinary paragraph with rich text runs, never nested flow. */
export interface SharedParagraph extends SharedNode {type:"breditor/paragraph";children:readonly TextNode[]}
/** Independent shared semantic commands. Rust validates every complete staged group. */
export type SharedCommand=
 |Op<"paste_flow_at_text",{anchor:RichPoint;focus:RichPoint;right:string;nodes:readonly SharedNode[]}>
 |Op<"insert_blocks"|"paste_blocks",Position&{nodes:readonly SharedNode[]}>
 |Op<"delete_block",{block:string}>
 |Op<"move_block",Position&{block:string}>
 |Op<"insert_row",{block:string;row_block:string;row:string;before:string|null}>
 |Op<"insert_column",{block:string;column:string;width:number;before:string|null}>
 |Op<"delete_column",{block:string;column:string}>
 |Op<"move_column",{block:string;column:string;before:string|null}>
 |Op<"resize_column",{block:string;column:string;width:number}>
 |Op<"merge_cells",{block:string;merge:string;anchor:string;focus:string}>
 |Op<"split_cell",{cell:string}>
 |Op<"set_header",{cells:readonly string[];header:boolean}>
 |Op<"clear_table_cells",{anchor:string;focus:string;empty:readonly string[]}>
 |Op<"paste_table_cells",{anchor:string;focus:string;cells:readonly (readonly {body:readonly SharedNode[];header:boolean|null}[])[];merges:readonly {id:string;rows:readonly[number,number];columns:readonly[number,number]}[]}>
 |Op<"insert_text",{block:string;offset:number;text:string}>
 |Op<"delete_text",{block:string;offset:number;length:number}>
 |Op<"replace_text_range",{anchor:RichPoint;focus:RichPoint;runs:readonly {text:string;formats:readonly FormatLiteral[]}[]}>
 |Op<"set_format",{block:string;offset:number;length:number;format:FormatLiteral;enabled:boolean}>
 |Op<"set_heading",{block:string;level:number|null}>
 /** Explicit V3 only; preserve raw strict intent JSON so Rust can reject duplicate keys. */
 |Op<"set_block_layout",{block:string;patch_json:string}>
 |Op<"set_code_block",{block:string;language:string|null;format_policy:"reject_formatted"|"remove_formats"}>
 |Op<"set_code_language",{block:string;language:string|null}>
 |Op<"set_task_checked",{block:string;checked:boolean}>
 /** Shared V4 block fields (model 14): owned list numbering, bookmark and section open fields. */
 |Op<"set_list_numbering",{list:string;style:"keep"|"clear"|{set:"decimal"|"lower-alpha"|"upper-alpha"|"lower-roman"|"upper-roman"|"decimal-leading-zero"};reversed:boolean|null;legal?:boolean}>
 /** Shared V6 list markers (model 16): a bullet list's stored marker and a list item's explicit ordinal. */
 |Op<"set_bullet_style",{list:string;style:"disc"|"circle"|"square"|null}>
 |Op<"set_list_item_value",{item:string;value:number|null}>
 |Op<"set_bookmark",{block:string;name:string|null}>
 |Op<"rename_bookmark",{from:string;to:string}>
 |Op<"set_details_open",{block:string;open:boolean}>
 |Op<"wrap_blockquote",{first:string;last:string;wrapper:string}>
 |Op<"unwrap_blockquote",{wrapper:string}>
 |Op<"wrap_task_list",{first:string;last:string;container:string;items:readonly {block:string;checked:boolean}[]}>
 |Op<"unwrap_task_list",{container:string}>
 |Op<"indent_task_items",{container:string;first:string;last:string;new_nested:string|null}>
 |Op<"outdent_task_items",{container:string;first:string;last:string;fresh_tail:string|null}>
 |Op<"exit_task_item",{container:string;item:string;fresh_tail:string|null}>
 |Op<"split_task_item",{block:string;offset:number;new_item:string;right:string;right_heading:number|null}>
 |Op<"join_task_items",{container:string;left:string;right:string}>
 |Op<"insert_horizontal_rule",Position&{block:string}>
 |Op<"delete_horizontal_rule",{block:string;replacement:SharedNode|null}>
 |Op<"split_text_block",{block:string;offset:number;right:string;right_heading:number|null}>
 |Op<"join_text_blocks",{left:string;right:string}>
 |Op<"wrap_list",{first:string;last:string;container:string;items:readonly string[];style:ListStyle}>
 |Op<"unwrap_list",{container:string}>
 |Op<"set_list_kind",{container:string;style:ListStyle}>
 /** `skip_item` (rich V6, model 16): indent a run starting at the list's first item into `new_nested` inside this fresh skip item. */
 |Op<"indent_list_items",{container:string;first:string;last:string;new_nested:{block:string;style:ListStyle}|null;skip_item?:string}>
 |Op<"outdent_list_items",{container:string;first:string;last:string;fresh_tail:string|null}>
 |Op<"split_list_item",{block:string;offset:number;new_item:string;right:string;right_heading:number|null}>
 |Op<"join_list_items",{container:string;left:string;right:string;blocks?:true}>
 |Op<"split_list_item_block",{block:string;new_item:string;task?:boolean}>
 |Op<"replace_image",{block:string;asset:string;generation:string}>
 |Op<"set_image_alt",{block:string;text:string;decorative:boolean}>
 |Op<"set_image_caption",{block:string;caption:SharedParagraph|null}>
 |Op<"resize_image",{block:string;size:readonly[number,number]|null}>
 |Op<"insert_mention",{anchor:RichPoint;focus:RichPoint;mention:{kind:string;id:string;label:string;prefix?:string}}>
 /** Rich V6 slice 12c: replace a text range (or a selected formula, whole) by one inline formula. */
 |Op<"insert_inline_math",{anchor:RichPoint;focus:RichPoint;source:string}>
 |Op<"set_image_link",{block:string;href:string|null;new_window?:boolean}>
 /** Explicit V4 structure commands (model 14 only; see `SharedRichEditor.supportsSharedStructureV4`). */
 |Op<"wrap_details",{first:string;last:string;wrapper:string;summary:string;open:boolean}>
 |Op<"unwrap_details",{wrapper:string}>
 |Op<"insert_page_break",{block:string;before:string|null}>
 /** Rich V6 (model 16): insert (`block` names the fresh title), replace the text of, or remove (`text: null`) the document title. */
 |Op<"set_document_title",{block?:string;text:string|null}>
 |Op<"delete_page_break",{block:string;paragraph:string|null}>
 /** Rich V6 slice 11: one root-level contents block (`max_level` 1–6, omitted for all levels). */
 |Op<"insert_table_of_contents",{block:string;before:string|null;max_level?:number}>
 |Op<"delete_table_of_contents",{block:string;paragraph:string|null}>
 /** Rich V6 slice 16: one block HTML comment at any flow position; `text` follows the sealed comment law. */
 |Op<"insert_html_comment",{block:string;parent:string|null;before:string|null;text:string}>
 /** Rich V6 slice 17 General HTML: HTML blocks around a sibling range and carrier attribute lists (grammar only; no host policy). */
 |Op<"wrap_html_block",{first:string;last:string;wrapper:string;name:string;attributes:string|null}>
 |Op<"unwrap_html_block",{wrapper:string}>
 |Op<"set_html_attributes",{block:string;attributes:string|null}>
 /** Rich V6 slice 18: footnotes and endnotes (`kind` 1 footnote, 2 endnote; `body` fresh flow records). */
 |Op<"insert_note",{block:string;offset:number;length:number;kind:1|2;id:string;note:string;body:readonly unknown[]}>
 |Op<"remove_note",{id:string}>
 |Op<"convert_note",{id:string;kind:1|2}>
 |Op<"insert_merge_field",{anchor:RichPoint;focus:RichPoint;name:string;label:string;default:string|null}>
 |Op<"insert_cross_reference",{anchor:RichPoint;focus:RichPoint;target:string;display:1|2|3|4}>
 |Op<"set_cross_reference",{anchor:RichPoint;focus:RichPoint;target:string;display:1|2|3|4}>
 |Op<"update_cross_references",Record<string,never>>
 |Op<"set_merge_field",{anchor:RichPoint;focus:RichPoint;name:string;label:string;default:string|null}>
 |Op<"wrap_template_slot",{first:string;last:string;wrapper:string;name:string;label:string;required:boolean}>
 |Op<"set_template_slot",{slot:string;name:string;label:string;required:boolean}>
 |Op<"unwrap_template_slot",{slot:string}>
 |Op<"set_html_comment_text",{block:string;text:string}>
 |Op<"delete_html_comment",{block:string;paragraph:string|null}>
 /** Rich V6 slice 12: embeds; `fields` are the stored local-name fields without `block-id`. */
 |Op<"insert_embed",Position&{block:string;fields:Readonly<Record<string,string|number|boolean>>}>
 |Op<"set_embed",{block:string;fields:Readonly<Record<string,string|number|boolean>>}>
 |Op<"delete_embed",{block:string;paragraph:string|null}>
 |Op<"insert_whiteboard",Position&{block:string;title:string;height:number}>
 |Op<"set_whiteboard",{block:string;title?:string;height?:number}>
 |Op<"delete_whiteboard",{block:string;paragraph:string|null}>
 |Op<"add_whiteboard_objects",{block:string;objects:readonly {id:string;kind:string;fields:Readonly<Record<string,unknown>>;text?:string}[]}>
 |Op<"update_whiteboard_objects",{block:string;patches:readonly {object:string;fields:Readonly<Record<string,unknown>>}[]}>
 |Op<"delete_whiteboard_objects",{block:string;ids:readonly string[]}>
 |Op<"set_whiteboard_object_text",{block:string;object:string;text:string}>
 |Op<"insert_custom_block",Position&{block:string;kind:string;revision:number;attributes:Readonly<Record<string,unknown>>;fallback?:string}>
 |Op<"set_custom_block",{block:string;attributes:Readonly<Record<string,unknown>>;fallback?:string}>
 |Op<"delete_custom_block",{block:string;paragraph:string|null}>
 |Op<"add_table_caption",{block:string;caption:string}>
 |Op<"remove_table_caption",{block:string}>;
export interface SharedDispatch {commands:readonly SharedCommand[];selectionUpdate?:{kind:"map"}|{kind:"set";value:RichSelection|null};pendingFormatsUpdate?:{kind:"map"}|{kind:"set";value:readonly FormatLiteral[]|null}}
export type PasteTarget={kind:"text"}|{kind:"grid"}|({kind:"flow"}&Position)|{kind:"gap";paragraph:string};
export type Navigation="next"|"previous"|"left"|"right"|"up"|"down"|"rowStart"|"rowEnd"|"tableStart"|"tableEnd";
export type NavigationResult={kind:"moved"|"unchanged"}|{kind:"boundary";boundary:string};
export interface ClipboardContent {richJson:string;plainText:string}
export type {RichClipboardTextProjection} from "@breditor/experimental-rich-content";
export type SharedOwnerDescriptor=SharedProtocolBinding&{format:"breditor/shared-rich-owner";schema:{name:string;version:number};schemaFingerprint:string};
/** Read-only mapping of an opaque presence packet, never an authorization credential. */
export type SharedPresenceResolution<P extends SharedSelectionPolicy="original">=
 |{kind:"resolved";writer:string;selection:(P extends "document-v1"?SharedDocumentSelection:RichSelection)|null}
 |{kind:"pending";writer:string}
 |{kind:"cleared";writer:string;reason:"target_deleted"|"hidden_table"|"no_text_target"};
/** Board objects one writer holds. Presence only: holding never locks an object. */
export interface SharedWhiteboardSelection {readonly block:string;readonly objects:readonly string[]}
/** Most object ids one writer's board presence carries. */
export const SHARED_WHITEBOARD_PRESENCE_OBJECTS=256;
export type SharedWhiteboardPresenceResolution=
 |{kind:"resolved";writer:string;block:string;objects:readonly string[]}
 |{kind:"cleared";writer:string};
export interface SharedWriterClock {writer:string;through:string;prefixDigest:string}
/** Frozen complete local action windows. Group strings carry their own strict protocol binding. */
export interface SharedWriterGroups {format:"breditor/shared-writer-groups";formatVersion:1;writer:string;from:string;through:string;hasMore:boolean;groups:readonly string[]}
/** Explicit atom-lineage transport; never accepted as an original group batch. */
export interface SharedWriterGroupsV2 extends Omit<SharedWriterGroups,"formatVersion"> {formatVersion:2}
/** Exclusive generated Rust owner. Ownership transfers to SharedRichEditor; never reuse it elsewhere. */
export interface SharedRustOwner extends SharedReviewRustCapability,SharedReviewGenerationRustCapability,SharedContinuedReviewHistoryRustCapability,SharedReadOnlyReviewHistoryRustCapability,SharedVersionsRustCapability,SharedSuggestionsRustCapability,SharedReviewedHistoryRustCapability,SharedSegmentedRustCapability,SharedReadOnlyHistoryRustCapability {
 /** Additive opaque search reads; mutations require explicitly selected search history. */
 writing_tools_version?():string;writing_tools_json?(observation:unknown):string;writing_selection_counts_json?(observation:unknown):string;
 retained_asset_references_version?():string;retained_asset_references_json?(observation:unknown):string;
 packet_asset_references_version?():string;
 document_version_asset_references_json?(observation:unknown,packet:string):string;
 document_suggestion_asset_references_json?(observation:unknown,packet:string):string;
 document_suggestion_revision_asset_references_json?(observation:unknown,previous:string,packet:string):string;
 placeholder_version?():string;placeholder_empty?(observation:unknown):boolean;
 search_version?():string;search_history_enabled?():boolean;enable_search_history?(observation:unknown):boolean;search_checkpoint?():string;
 find_text?(observation:unknown,input:string):SharedNativeSearchResults;check_search_results?(observation:unknown,results:SharedNativeSearchResults):void;
 select_search_match?(observation:unknown,results:SharedNativeSearchResults,index:string):boolean;
 replace_search_one?(observation:unknown,results:SharedNativeSearchResults,index:string,input:string):boolean;
 replace_search_all?(observation:unknown,results:SharedNativeSearchResults,input:string):boolean;
 clipboard_interchange_version?():string;
 admit_clipboard_root?(kind:string,rootJson:string):string;validate_clipboard?(clipboardJson:string):string;
 document_selection_version?():string;document_typing_version?():string;document_selection_enabled?():boolean;
 document_clipboard_version?():string;paste_document_clipboard?(observation:unknown,input:string):boolean;
 document_replace_version?():string;copy_whole_document_clipboard?(observation:unknown):string;replace_document_clipboard?(observation:unknown,input:string):boolean;
 document_navigation_version?():string;collapse_document_selection?(observation:unknown,side:string):boolean;
 document_tools_version?():string;
 document_presence_version?():string;document_presence_frame?(observation:unknown):string;resolve_document_presence?(frame:string):string;
 document_selection_coverage_json?(observation:unknown,scope:string):string;document_selection_format_state_json?(observation:unknown,kind:string):string;document_block_layout_state_json?(observation:unknown):string;
 change_document_selection_formats?(observation:unknown,input:string):boolean;change_document_selection_layout?(observation:unknown,input:string):boolean;
 enable_document_selection?(observation:unknown):boolean;observe_document?():ReturnType<SharedRustOwner["observe"]>;
 document_view_json?():string;select_document?(observation:unknown):boolean;copy_document_clipboard?(observation:unknown):string;
 replace_document_plain_text?(observation:unknown,input:string):boolean;replace_document_typing_text?(observation:unknown,input:string):boolean;
 document_checkpoint?():string;document_typing_checkpoint?():string;
 general_range_version?():string;
 general_inline_paste_version?():string;
 general_flow_paste_version?():string;
 general_paragraph_version?():string;
 insert_general_paragraph?(observation:unknown,input:string):boolean;
 paste_general_flow_clipboard?(observation:unknown,input:string):boolean;
 general_text_drop_version?():string;
 drop_general_text?(observation:unknown,input:string):boolean;
 drop_text_at_gap?(observation:unknown,input:string):boolean;
 general_copy_version?():string;
 clipboard_text_policy_version?():string;project_clipboard_text?(observation:unknown,input:string):string;
 copy_general_clipboard?(observation:unknown):string;
 paste_general_inline_clipboard?(observation:unknown,input:string):boolean;
 enable_general_ranges?(observation:unknown):boolean;
 replace_general_range_text?(observation:unknown,input:string):boolean;
 replace_general_range_plain_text?(observation:unknown,input:string):boolean;
 replace_general_range_typing_text?(observation:unknown,input:string):boolean;
 general_checkpoint?():string;
 general_typing_checkpoint?():string;
 /** Additive capability: older matching owners may omit the separate presence channel. */
 presence_frame?(observation:unknown):string;resolve_presence?(frame:string):string;
 /** Additive V6 whiteboard object-selection presence sidecar. */
 whiteboard_presence_version?():string;whiteboard_presence_frame?(observation:unknown,block:string,objects:string):string;resolve_whiteboard_presence?(frame:string):string;
 writer_groups?(observation:unknown,after:string):string;writer_clock?(writer:string):string;
 authored_group_asset_ids?(observation:unknown,from:string,through:string):string;
 writer_transport_v2_version?():string;writer_groups_v2?(observation:unknown,after:string):string;writer_clock_v2?(writer:string):string;
 /** Additive pure arbitrary-author prefix capability; existing head/group reads remain useful. */
 writer_prefix_read_version?():string;writer_clock_at?(writer:string,through:string):string;writer_clock_at_v2?(writer:string,through:string):string;
 inline_format_state_json?(observation:unknown,kind:string):string;
 caret_formats_json?(observation:unknown):string;
 patch_inline_format_properties?(observation:unknown,input:string):boolean;
 read_only_version?():string;
 set_read_only?(observation:unknown,value:boolean):boolean;
 restricted_editing_version?():string;
 history_probe_version?():string;
 history_probe_json?():string;
 set_restricted_editing?(observation:unknown,policyJson:string):boolean;
 /** Rich V6 slice 17: the local host General HTML allowlist (`null` empties it). */
 set_general_html_policy?(observation:unknown,policyJson:string):boolean;
 general_html_policy_json?():string;
 navigate_restricted_region?(observation:unknown,forward:boolean):boolean;
 /** One-shot fresh host policy before either observation family is issued. Not persisted. */
 initial_read_only_version?():string;
 initialize_read_only?(value:boolean):void;
 /** Pure native same-writer journal and optional paired review continuity; never an activation grant. */
 recovery_origin_version?():string;
 verify_recovery_origin?(observation:unknown,origin:SharedRustOwner,originObservation:unknown):void;
 /** Separate native document-only branch coverage. No comment/activation proof. */
 retained_document_branch_version?():string;
 retained_document_branch_input_bytes?(observation:unknown,source:SharedRustOwner,sourceObservation:unknown):number;
 verify_retained_document_branch?(observation:unknown,source:SharedRustOwner,sourceObservation:unknown):void;
 reconcile_retained_document_branch?(observation:unknown,source:SharedRustOwner,sourceObservation:unknown,maximumIncomingBytes:number):boolean;
 /** Pure compatible document coverage plus exact paired comment origin. No mutation or activation. */
 retained_native_branch_version?():string;
 verify_retained_native_branch?(observation:unknown,source:SharedRustOwner,sourceObservation:unknown):void;
 /** Separate atomic native document/comment union; historical roles stay explicit host input. */
 native_branch_union_version?():string;
 native_branch_union_input_bytes?(observation:unknown,source:SharedRustOwner,sourceObservation:unknown):number;
 verify_native_branch_union?(observation:unknown,source:SharedRustOwner,sourceObservation:unknown):void;
 reconcile_native_branch_union?(observation:unknown,source:SharedRustOwner,sourceObservation:unknown,authorizations:string,maximumIncomingBytes:number):number;
 code_exit_version?():string;
 exit_code_block?(observation:unknown,paragraph:string):boolean;
 exit_code_block_from_blank_line?(observation:unknown,paragraph:string):boolean;
 flow_navigation_version?():string;
 navigate_flow?(observation:unknown,movement:string):boolean;
 insert_paragraph_adjacent?(observation:unknown,paragraph:string,side:string):boolean;
 gap_cursor_version?():string;
 navigate_flow_with_gaps?(observation:unknown,movement:string):boolean;
 select_gap_neighbour?(observation:unknown,movement:string):boolean;
 insert_text_at_gap?(observation:unknown,paragraph:string,text:string):boolean;
 insert_typing_text_at_gap?(observation:unknown,paragraph:string,text:string,clockMs:string):boolean;
 insert_lines_at_gap?(observation:unknown,paragraphsJson:string,text:string):boolean;
 atom_edit_version?():string;
 delete_atom?(observation:unknown,paragraph:string,movement:string):boolean;
 replace_atom_plain_text?(observation:unknown,paragraph:string,text:string):boolean;
 replace_atom_typing_text?(observation:unknown,paragraph:string,text:string,clockMs:string):boolean;
 selection_formatting_version?():string;
 selection_coverage_json?(observation:unknown,scope:string):string;
 selection_format_state_json?(observation:unknown,kind:string):string;
 standard_script_state_json?(observation:unknown):string;
 change_selection_formats?(observation:unknown,input:string):boolean;
 block_layout_version?():string;
 rich_language_version?():string;
 /** "2" (safeLinkV2) for a shared V5 owner, "1" otherwise. */
 link_policy_version?():string;
 list_numbering_version?():string;
 text_language_version?():string;
 image_link_version?():string;
 details_version?():string;
 /** "1" when dispatch admits the shared V4 structure commands (sections, page breaks, table captions). */
 structure_commands_v4_version?():string;
 mention_version?():string;
 table_caption_version?():string;
 page_break_version?():string;
 bookmark_version?():string;
 /** Shared V4 inline commands (text language, mentions, image links); local slice JSON inputs. */
 inline_commands_v4_version?():string;
 set_text_language?(observation:unknown,input:string):boolean;
 set_text_direction?(observation:unknown,input:string):boolean;
 set_bookmark_anchor?(observation:unknown,input:string):boolean;
 case_change_version?():string;
 change_selection_case?(observation:unknown,input:string):boolean;
 insert_mention?(observation:unknown,input:string):boolean;
 insert_inline_math?(observation:unknown,input:string):boolean;inline_math_version?():string;
 whiteboard_version?():string;
 set_image_link?(observation:unknown,input:string):boolean;
 v4_block_fields_version?():string;list_marker_version?():string;mention_kind_version?():string;document_title_version?():string;table_of_contents_version?():string;html_comment_version?():string;general_html_version?():string;note_version?():string;template_version?():string;cross_reference_version?():string;embed_version?():string;custom_block_version?():string;set_custom_block_registry?(registryJson:string|undefined):string;skip_item_version?():string;editable_range_version?():string;inline_bookmark_version?():string;text_direction_version?():string;table_presentation_version?():string;image_layout_version?():string;page_running_version?():string;set_image_layout?(observation:unknown,input:string):boolean;set_page_running_content?(observation:unknown,input:string):boolean;layout_tables_version?():string;set_table_role?(observation:unknown,input:string):boolean;table_role_state?(observation:unknown):string;set_table_cell_presentation?(observation:unknown,input:string):boolean;set_table_presentation?(observation:unknown,input:string):boolean;table_presentation_state_json?(observation:unknown):string;set_details_open?(observation:unknown,block:string,open:boolean):boolean;bookmark_index_json?(observation:unknown):string;
 block_layout_state_json?(observation:unknown):string;
 change_selection_layout?(observation:unknown,input:string):boolean;
 typing_history_version?():string;
 /** Complete optional native typing+rules pair; no old dispatch or recovery upgrade. */
 markdown_input_rules_version?():string;
 markdown_input_routing_version?():string;
 insert_plain_text_with_markdown_rules?(observation:unknown,input:string):string;
 insert_typing_text_with_markdown_rules?(observation:unknown,input:string):string;
 /** Version1 rule sets (`markdown-v1`, `autolink-v1`) and the Enter autolink split. */
 input_rule_sets_version?():string;
 /** Version1 `typography-v1` acceptance in the rule-set calls. */
 typography_input_rules_version?():string;
 insert_plain_text_with_input_rules?(observation:unknown,input:string):string;
 insert_typing_text_with_input_rules?(observation:unknown,input:string):string;
 split_with_autolink?(observation:unknown,input:string):string;
 enable_typing_history?(observation:unknown):boolean;
 close_typing_group?(observation:unknown):boolean;
 insert_typing_text?(observation:unknown,input:string):boolean;
 delete_typing_range?(observation:unknown,input:string):boolean;
 typing_checkpoint?():string;
 descriptor_json():string;
 /** Additive: the owner schema's typed inline catalog; older owners omit it. */
 inline_catalog_json?():string;
 observe():{view_json():string;free():void};
 dispatch(observation:unknown,input:string):boolean;
 set_selection(observation:unknown,input:string):boolean;
 set_pending_formats(observation:unknown,input:string):boolean;
 insert_plain_text(observation:unknown,text:string):boolean;
 /** Additive capability; old matching owners can author the same LF through insert_plain_text. */
 insert_hard_break?(observation:unknown):boolean;
 replace_plain_text(observation:unknown,selection:string,text:string):boolean;
 paste_clipboard_namespace(observation:unknown,fragment:string,target:string,prefix:string):boolean;
 paste_flow_at_text_namespace(observation:unknown,fragment:string,right:string,prefix:string):boolean;
 navigate_grid(observation:unknown,movement:string,extend:boolean):string;
 copy_clipboard(observation:unknown):string;
 undo_observed(observation:unknown):boolean;redo_observed(observation:unknown):boolean;
 receive_frame(frame:string):void;update_frame():string;checkpoint():string;free():void;
}
export interface SharedPublication<P extends SharedSelectionPolicy="original"> {source:"local"|"remote";view:SharedEditorView<P>}
/** This writer's own newest Undo/Redo group keys and depths (peers' groups never appear). */
export interface SharedHistoryProbe {readonly undoTop:string|null;readonly redoTop:string|null;readonly undoDepth:number;readonly redoDepth:number}
export interface SharedEditorOptions<P extends SharedSelectionPolicy="original"> {selectionEditing?:P;maxPendingFrames?:number;maxPendingBytes?:number;onError?:(error:unknown)=>void;
 /** A live host policy applied before the owner is returned or persisted. */
 initialRestrictedEditing?:RichRestrictedPolicy;
 /** Explicit adoption of an already segmented native owner; never enables or infers a migration. */
 segmentedHistory?:"segmented-v1"|"continued-v2";
 /** Explicit new recovery family. Old durable factories refuse it; use search-aware storage. */
 searchHistory?:"search-v1";
 /** Explicit new recovery family. Durable callers must use reviewed-aware paired storage. */
 reviewedHistory?:SharedReviewedHistoryIdentity;
}
/** Cancel only a queued remote publication; a synchronous admitted Rust commit cannot be rewound. */
export interface SharedRemoteOptions {signal?:AbortSignal}

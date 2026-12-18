import type {RichCoreEditor,RichSelectionPolicy} from "./core.js";
import type {ToolbarControl} from "./actions.js";
import type {RichInlinePresentation} from "./inline_presentation.js";
import {structuralRichControlsForOwner} from "./structural_controls_v2.js";
import {layoutToolbarControls} from "./layout_toolbar_v3.js";
import {listMarkerToolbarControls,listNumberingToolbarControl} from "./list_numbering_controls.js";
import {textLanguageToolbarControls} from "./text_language.js";
import {textDirectionToolbarControls} from "./text_direction.js";
import {tablePresentationToolbarControls} from "./table_presentation.js";
import {tableRoleToolbarControls} from "./layout_table.js";
import {tableOfContentsToolbarControls} from "./table_of_contents.js";
import {htmlCommentToolbarControls} from "./html_comment.js";
import {generalHtmlToolbarControls} from "./general_html.js";
import {crossReferenceToolbarControls} from "./cross_references.js";
import {templateToolbarControls} from "./template_controls.js";
import {noteToolbarControls} from "./notes.js";
import {embedToolbarControls,type RichEmbedHost} from "./embed.js";
import {customBlockToolbarControls} from "./custom_block.js";
import {imageLinkToolbarControls} from "./image_link.js";
import {imageLayoutToolbarControls} from "./image_layout.js";
import {pageRunningToolbarControls} from "./page_running.js";
import {detailsToolbarControls} from "./details.js";
import {tableCaptionToolbarControls} from "./table_caption.js";
import {pageBreakToolbarControls} from "./page_break.js";
import {bookmarkToolbarControls} from "./bookmark.js";
import {whiteboardToolbarControls} from "./whiteboard_controls.js";
/** Owner-bound toolbar for the explicit rich V4: the V3 structural and layout
 * controls plus ordered-list numbering, text-run Language / Clear language, Image link / Remove image link
 * Collapsible section / Remove collapsible section / Expand/Collapse section, Table caption, Page break and
 * Bookmark / Remove bookmark / Link to bookmark.
 * V1–V3 owners are rejected rather than widened. */
export function createRichToolbarV4<P extends RichSelectionPolicy="original">(core:RichCoreEditor<P>,presentation:RichInlinePresentation):readonly ToolbarControl<P>[]{
 return richToolbarV4Family(core,presentation,4);
}
/** Owner-bound toolbar for the explicit rich V5: exactly the V4 controls (V5 only widens the link URL
 * policy, so Link and Image link also accept canonical mailto:, tel: and sms: targets). V1–V4 owners are rejected. */
export function createRichToolbarV5<P extends RichSelectionPolicy="original">(core:RichCoreEditor<P>,presentation:RichInlinePresentation):readonly ToolbarControl<P>[]{
 return richToolbarV4Family(core,presentation,5);
}
/** Owner-bound toolbar for the explicit rich V6: the V5 controls (List numbering also offers
 * `decimal-leading-zero`) plus the V6 list controls (Bullet style, Item number, Multi-level numbers)
 * and Run direction. `options.embeds` (the same `RichEmbedHost` as `RenderOptions.embeds`) gives the embed
 * controls a live preview through the host math and Mermaid renderers.
 * V1–V5 owners are rejected. */
export function createRichToolbarV6<P extends RichSelectionPolicy="original">(core:RichCoreEditor<P>,presentation:RichInlinePresentation,options:{readonly embeds?:RichEmbedHost}={}):readonly ToolbarControl<P>[]{
 return richToolbarV4Family(core,presentation,6,options.embeds);
}
function richToolbarV4Family<P extends RichSelectionPolicy>(core:RichCoreEditor<P>,presentation:RichInlinePresentation,language:4|5|6,embeds?:RichEmbedHost):readonly ToolbarControl<P>[]{
 return Object.freeze([...structuralRichControlsForOwner(core,presentation,language),...layoutToolbarControls(core),listNumberingToolbarControl<P>(core) satisfies ToolbarControl<P>,...(language===6?listMarkerToolbarControls<P>(core).map(control=>control satisfies ToolbarControl<P>):[]),...textLanguageToolbarControls<P>(core).map(control=>({...control,owner:core}) satisfies ToolbarControl<P>),...(language===6?textDirectionToolbarControls<P>(core).map(control=>({...control,owner:core}) satisfies ToolbarControl<P>):[]),...(language===6?tablePresentationToolbarControls<P>(core).map(control=>({...control,owner:core}) satisfies ToolbarControl<P>):[]),...(language===6?tableRoleToolbarControls<P>(core).map(control=>({...control,owner:core}) satisfies ToolbarControl<P>):[]),...imageLinkToolbarControls<P>(core).map(control=>({...control,owner:core}) satisfies ToolbarControl<P>),...(language===6?imageLayoutToolbarControls<P>(core).map(control=>({...control,owner:core}) satisfies ToolbarControl<P>):[]),...detailsToolbarControls<P>(core),...tableCaptionToolbarControls<P>(core),...pageBreakToolbarControls<P>(core),...(language===6?pageRunningToolbarControls<P>(core).map(control=>({...control,owner:core}) satisfies ToolbarControl<P>):[]),...(language===6?tableOfContentsToolbarControls<P>(core):[]),...(language===6?htmlCommentToolbarControls<P>(core):[]),...(language===6?generalHtmlToolbarControls<P>(core):[]),...(language===6?noteToolbarControls<P>(core):[]),...(language===6?embedToolbarControls<P>(core,embeds?{embeds}:{}):[]),...(language===6?customBlockToolbarControls<P>(core):[]),...whiteboardToolbarControls(core),...(language===6?templateToolbarControls(core):[]),...crossReferenceToolbarControls(core),...bookmarkToolbarControls<P>(core)]);
}

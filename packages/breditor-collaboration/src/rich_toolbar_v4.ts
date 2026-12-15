import {blockLayoutControls,type RichEmbedHost,type RichInlinePresentation} from "@breditor/experimental-rich-content/rendering";
import type {SharedRichEditor} from "./core.js";
import type {SharedToolbarControl} from "./actions.js";
import {structuralSharedControlsForOwner} from "./structural_controls_v2.js";
import type {SharedSelectionPolicy} from "./types.js";
import {sharedInlineControlsV4} from "./inline_v4.js";
import {sharedV4BlockFieldControls} from "./v4_block_fields.js";
import {sharedTemplateToolbarControls} from "./template_controls.js";
import {sharedCrossReferenceToolbarControls} from "./cross_reference_controls.js";
import {createSharedStructureControlsV4} from "./structure_v4.js";
/**
 * Stock controls for an explicitly selected shared V4 owner: the V3 structural and
 * layout controls. V4 slice controls arrive with their own shared commands; until
 * then seeded or imported V4 content is edited only through these generic controls.
 */
export function createRichSharedToolbarV4<P extends SharedSelectionPolicy="original">(core:SharedRichEditor<P>,presentation:RichInlinePresentation):readonly SharedToolbarControl<P>[]{
 return sharedToolbarV4Family(core,presentation,4);
}
/** Stock controls for an explicitly selected shared V5 owner: exactly the shared V4 controls (V5 only widens
 * the link policy to safeLinkV2, so Link and Image link also accept canonical mailto:, tel: and sms:). */
export function createRichSharedToolbarV5<P extends SharedSelectionPolicy="original">(core:SharedRichEditor<P>,presentation:RichInlinePresentation):readonly SharedToolbarControl<P>[]{
 return sharedToolbarV4Family(core,presentation,5);
}
/** Stock controls for an explicitly selected shared V6 owner: the shared V5 controls plus the V6 list controls
 * (Bullet style, Item number, Multi-level numbers; List numbering also offers `decimal-leading-zero`).
 * `options.embeds` gives the embed controls a live preview through the host math and Mermaid renderers. */
export function createRichSharedToolbarV6<P extends SharedSelectionPolicy="original">(core:SharedRichEditor<P>,presentation:RichInlinePresentation,options:{readonly embeds?:RichEmbedHost}={}):readonly SharedToolbarControl<P>[]{
 return sharedToolbarV4Family(core,presentation,6,options.embeds);
}
function sharedToolbarV4Family<P extends SharedSelectionPolicy>(core:SharedRichEditor<P>,presentation:RichInlinePresentation,language:4|5|6,embeds?:RichEmbedHost):readonly SharedToolbarControl<P>[]{
 if(core.richLanguageVersion()!==language||!core.supportsRichLanguageV4())throw Error(`Shared V${language} controls require an explicitly selected V${language} owner`);
 const layout=blockLayoutControls(core).map(spec=>({id:spec.id,label:spec.label,owner:core,...(spec.fields?{fields:spec.fields}:{}),...(spec.mixedHint?{mixedHint:spec.mixedHint}:{}),read:()=>spec.read(),enabled:()=>spec.read().kind!=="unavailable",run(context,_value,fields={}){
  if(context.core!==core)throw Error("Layout toolbar belongs to a different Rust owner");const patch=spec.patch(fields);if(patch)core.changeSelectionLayout(patch,context.revision);
 }} satisfies SharedToolbarControl<P>));
 return Object.freeze([...structuralSharedControlsForOwner(core,presentation,language),...layout,...(core.supportsInlineCommandsV4()?sharedInlineControlsV4(core):[]),...(core.supportsListNumbering()?sharedV4BlockFieldControls(core):[]),...createSharedStructureControlsV4<P>(core,embeds?{embeds}:{}),...(language===6?sharedTemplateToolbarControls(core):[]),...(language===6?sharedCrossReferenceToolbarControls(core):[])]);
}

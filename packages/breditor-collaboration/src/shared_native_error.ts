/**
 * Stable codes for refusals the shared Rust owner reports. The collaboration Wasm boundary throws a
 * payload-free English display string (a JavaScript string, not an Error). The shared facade
 * converts each one into a `SharedEditorError` that keeps the exact message and adds a stable
 * `breditor_shared.*` code, so localized status lines can describe it (docs/UI_LOCALIZATION.md).
 * The exact messages are pinned by `crates/breditor-collaboration/tests/fixtures/shared-error-messages.json`,
 * which the Rust display test and the JavaScript classifier test both read.
 */
import {SharedEditorError} from "./shared_editor_error.js";

/** Every code the classifier can return. */
export const sharedNativeErrorCodes=Object.freeze([
 "breditor_shared.read_only","breditor_shared.restricted","breditor_shared.general_html_policy","breditor_shared.stale","breditor_shared.selection",
 "breditor_shared.request","breditor_shared.limit","breditor_shared.move_block","breditor_shared.search_query",
 "breditor_shared.search_replacement","breditor_shared.search_stale","breditor_shared.replica","breditor_shared.refused",
 "breditor_shared.document_limit","breditor_shared.table_limit","breditor_shared.image_limit","breditor_shared.history_limit",
 "breditor_shared.payload_limit",
] as const);
export type SharedNativeErrorCode=typeof sharedNativeErrorCodes[number];

const exact:Readonly<Record<string,SharedNativeErrorCode>>=Object.freeze({
 "shared editor is read-only":"breditor_shared.read_only",
 "shared change touches content outside the editable regions":"breditor_shared.restricted",
 "shared change adds HTML the host General HTML policy does not admit":"breditor_shared.general_html_policy",
 "contract violation: stale shared causal version":"breditor_shared.stale",
 "stale or foreign review observation":"breditor_shared.stale",
 "rich search results belong to a changed source snapshot":"breditor_shared.search_stale",
 "invalid scalar-aligned UTF-16 offset":"breditor_shared.selection",
 "invalid or unresolvable stable text anchor":"breditor_shared.selection",
 "rich search source selection cannot be mapped":"breditor_shared.selection",
 "invalid JSON envelope":"breditor_shared.request",
 "remote update extends the exclusively owned writer identity":"breditor_shared.replica",
 "journal replay differs from the saved operation identities/effects":"breditor_shared.replica",
});
const prefixes:readonly (readonly [string,SharedNativeErrorCode])[]=Object.freeze([
 ["contract violation: ","breditor_shared.request"],
 ["move_block rejected (","breditor_shared.move_block"],
 ["rich search replacement","breditor_shared.search_replacement"],
 ["rich search ","breditor_shared.search_query"],
] as const);

const limitPrefix="feasibility budget exceeded: ";
/**
 * Typed shared limit refusals (docs/SUPPORTED_LIMITS.md#shared-owner-refusals), chosen by the payload-free limit
 * name after `feasibility budget exceeded: `. The first matching rule wins. A limit no rule names is an internal
 * work budget and keeps `breditor_shared.limit`. Every limit name the Rust owner can report is pinned, with its
 * code, by `crates/breditor-collaboration/tests/fixtures/shared-error-messages.json`.
 */
const limitRules:readonly (readonly [RegExp,SharedNativeErrorCode])[]=Object.freeze([
 // The per-document image count on growth.
 [/(?:^|\s)image count$/,"breditor_shared.image_limit"],
 // Retained history: the journal, Undo/Redo, typing and review checkpoints, segmented generations and versions.
 [/journal|history|undo|checkpoint|recovery origin entries|^reviewed |generations|segmented entry|^document version bytes$/,"breditor_shared.history_limit"],
 // Table rows, columns, cells and merges.
 [/^rich table limit$|(?:^|\s)(?:cells|columns)$|(?:column|cell) count$|merge (?:definitions|retractions|records|intents)$|fixture axes$|column placement|selection axis/,"breditor_shared.table_limit"],
 // One request, update, presence frame or command expansion.
 [/(?:request|JSON|envelope|intent|input|update|frame|batch|receipt|packet|engine|namespace|presence|policy|patch|replacement) bytes$|request$|projection input$|^cursor bytes$|(?:action|replacement|group) steps$|(?:format|layout|shared) commands$|patch (?:commands|targets)$/,"breditor_shared.payload_limit"],
 // Document and block content: nodes, depth, runs, annotations, text, inserted blocks and projected views.
 [/^rich document limit$|depth$|(?:text|formatted) runs$|annotations$|annotation bytes$|list structure$|flow blocks$|wrapped (?:list|task) items$|(?:typing|inserted text|alt text|range) bytes$|whiteboard objects$|view bytes$|node metadata$|structural nodes$|text-flow nodes$|insertion$|per block$|editing regions$|^writing /,"breditor_shared.document_limit"],
] as const);

const reviewLimitPrefix="review resource limit: ";
/**
 * Comment (review) limits, by the payload-free name after `review resource limit: `
 * (`breditor_core::rich_content::review::ReviewError::Limit`): the retained event count and the checkpoint, generation
 * and archive sizes are history limits, one message, anchor, frame or branch input is a payload limit, and the rest
 * are internal work budgets. Every name is pinned by `reviewLimits` in the shared error fixture.
 */
const reviewLimitRules:readonly (readonly [RegExp,SharedNativeErrorCode])[]=Object.freeze([
 [/^(?:events|checkpoint bytes|retained review events|review generation (?:bytes|events)|review history (?:archive bytes|generations))$/,"breditor_shared.history_limit"],
 [/^(?:message bytes|anchor bytes|event frame bytes|frame bytes|frame events|review retained branch input bytes)$/,"breditor_shared.payload_limit"],
] as const);

/** The stable code for a shared native display string; unknown strings are `breditor_shared.refused`. */
export function sharedNativeErrorCode(message:string):SharedNativeErrorCode{
 if(Object.prototype.hasOwnProperty.call(exact,message))return exact[message]!;
 if(message.startsWith(limitPrefix)){
  const limit=message.slice(limitPrefix.length);
  for(const [pattern,code] of limitRules)if(pattern.test(limit))return code;
  return "breditor_shared.limit";
 }
 if(message.startsWith(reviewLimitPrefix)){
  const limit=message.slice(reviewLimitPrefix.length);
  for(const [pattern,code] of reviewLimitRules)if(pattern.test(limit))return code;
  return "breditor_shared.limit";
 }
 for(const [prefix,code] of prefixes)if(message.startsWith(prefix))return code;
 return "breditor_shared.refused";
}

/** A thrown native string becomes a coded `SharedEditorError` with the same message; anything else passes through. */
export function sharedNativeError(error:unknown):unknown{
 return typeof error==="string"?new SharedEditorError(sharedNativeErrorCode(error),error):error;
}

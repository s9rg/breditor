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
 ["feasibility budget exceeded: ","breditor_shared.limit"],
 ["move_block rejected (","breditor_shared.move_block"],
 ["rich search replacement","breditor_shared.search_replacement"],
 ["rich search ","breditor_shared.search_query"],
] as const);

/** The stable code for a shared native display string; unknown strings are `breditor_shared.refused`. */
export function sharedNativeErrorCode(message:string):SharedNativeErrorCode{
 if(Object.prototype.hasOwnProperty.call(exact,message))return exact[message]!;
 for(const [prefix,code] of prefixes)if(message.startsWith(prefix))return code;
 return "breditor_shared.refused";
}

/** A thrown native string becomes a coded `SharedEditorError` with the same message; anything else passes through. */
export function sharedNativeError(error:unknown):unknown{
 return typeof error==="string"?new SharedEditorError(sharedNativeErrorCode(error),error):error;
}

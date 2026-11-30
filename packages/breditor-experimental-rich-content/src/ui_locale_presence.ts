/**
 * Chrome strings of the opt-in accessible peer-presence roster (`SharedPresenceRoster`; docs/PRESENCE_ACCESSIBILITY.md).
 * Kept in a separate block so the original catalog keys and their English defaults stay byte-identical.
 * `ui_locale.ts` merges these keys into `RichUiStrings`; they are validated and overridden like any other key.
 * `{name}` is the host-authenticated peer label and `{section}` the text of the nearest heading; both are
 * isolated in `<bdi>` when the catalog names a chrome direction.
 */
export interface RichPresenceUiStrings {
 readonly presenceRosterLabel:string;readonly presenceRosterEmpty:string;readonly presencePeerUnnamed:string;
 readonly presencePeerHere:string;readonly presencePeerEditing:string;readonly presencePeerEditingIn:string;
 readonly presencePeerSelecting:string;readonly presencePeerSelectingIn:string;readonly presencePeerDocument:string;
 readonly presenceJoined:string;readonly presenceLeft:string;readonly presenceMore:string;
}
/** English defaults of the presence roster and its polite join/leave announcements. */
export const richPresenceUiStringsEn:Readonly<RichPresenceUiStrings>=Object.freeze({
 presenceRosterLabel:"People in this document",presenceRosterEmpty:"No one else is here.",presencePeerUnnamed:"Unnamed participant",
 presencePeerHere:"{name} is here",presencePeerEditing:"{name} is editing",presencePeerEditingIn:"{name} is editing in {section}",
 presencePeerSelecting:"{name} is selecting",presencePeerSelectingIn:"{name} is selecting in {section}",
 presencePeerDocument:"{name} selected the whole document",
 presenceJoined:"{names} joined.",presenceLeft:"{names} left.",presenceMore:"{count} more",
});
/** Placeholders each presence template may use. */
export const richPresenceUiParameters:Readonly<Partial<Record<keyof RichPresenceUiStrings,readonly string[]>>>=Object.freeze({
 presencePeerHere:["name"],presencePeerEditing:["name"],presencePeerEditingIn:["name","section"],
 presencePeerSelecting:["name"],presencePeerSelectingIn:["name","section"],presencePeerDocument:["name"],
 presenceJoined:["names"],presenceLeft:["names"],presenceMore:["count"],
});

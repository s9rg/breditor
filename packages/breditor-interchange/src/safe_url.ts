import {fail} from "./budget.js";
import {canonicalSafeLinkHrefV1,canonicalSafeLinkHrefV2} from "./safe_link_href.js";
import type {InterchangeOptions} from "./types.js";
/** Link URL policy version of a conversion: 1 (`safeLinkV1`, rich V1–V4) or 2 (`safeLinkV2`, rich V5). */
export type LinkPolicyVersion=1|2;
/** Internal resolved options: the owner's link policy rides along with the host options. */
export type ResolvedInterchangeOptions=InterchangeOptions&{readonly linkPolicyVersion?:LinkPolicyVersion};
/** The link policy of resolved options; host-supplied options never select it (the owner does). */
export function linkPolicyOf(options:InterchangeOptions|undefined):LinkPolicyVersion{return (options as ResolvedInterchangeOptions|undefined)?.linkPolicyVersion===2?2:1;}
/**
 * The one shared link URL policy (`safe_link_href.ts`, mirroring Rust; see docs/LINK_URL_POLICY.md):
 * `safeLinkV1`, or for a rich V5 owner `safeLinkV2` (http/https plus canonical mailto/tel/sms).
 */
/**
 * The link policy of the file exporters (DOCX, ODT, EPUB), which take a stored document rather than an owner:
 * `safeLinkV2`. Native admission already limits rich V1–V4 documents to `safeLinkV1` targets, so their output is
 * unchanged, and a rich V5 document keeps its canonical mailto:, tel: and sms: links instead of losing them.
 */
export const FILE_LINK_POLICY:LinkPolicyVersion=2;
export function safeUrl(value:string,linkPolicy:LinkPolicyVersion=1):string|null {return linkPolicy===2?canonicalSafeLinkHrefV2(value):canonicalSafeLinkHrefV1(value);}
export function escapeText(value:string):string{if(value.includes("\u0000"))fail("unsupported-content");return value.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/\r/g,"&#13;");}
export function escapeAttribute(value:string):string{return escapeText(value).replace(/"/g,"&quot;").replace(/'/g,"&#39;");}

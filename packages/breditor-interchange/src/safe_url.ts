import {fail} from "./budget.js";
import {canonicalSafeLinkHrefV1} from "./safe_link_href.js";
/** The one shared link URL policy (`safe_link_href.ts`, mirroring Rust; see docs/LINK_URL_POLICY.md). */
export function safeUrl(value:string):string|null {return canonicalSafeLinkHrefV1(value);}
export function escapeText(value:string):string{if(value.includes("\u0000"))fail("unsupported-content");return value.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/\r/g,"&#13;");}
export function escapeAttribute(value:string):string{return escapeText(value).replace(/"/g,"&quot;").replace(/'/g,"&#39;");}

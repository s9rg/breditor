/**
 * The one Trusted Types policy owned by the editor packages.
 *
 * Live editing, paste (a parse5 tree, never a live DOM parse), undo, images, the source view and
 * collaboration build DOM through `createElement`/`textContent` only, so they need no policy at
 * all. The static renderer is the exception: it returns an escaped HTML string that a host
 * inserts. Under `require-trusted-types-for 'script'` that insertion needs a `TrustedHTML`
 * value, which `renderStaticDocumentTrustedContents` (static_document.ts) produces from renderer
 * output only through this module. Nothing here is exported from a package entry, so the host
 * allowlist entry `trusted-types breditor-static-html` admits no other strings.
 * See docs/CONTENT_SECURITY_POLICY.md.
 */

/** Name to allowlist in the host's `trusted-types` directive. */
export const staticTrustedTypesPolicyName="breditor-static-html";

/** Opaque `TrustedHTML` produced by the renderer policy; assignable to `innerHTML` and React's `__html`. */
export interface StaticTrustedHtml {readonly __breditorStaticTrustedHtml?:never}

interface HtmlPolicy {createHTML(input:string):StaticTrustedHtml}
interface PolicyFactory {createPolicy(name:string,rules:{createHTML(input:string):string}):HtmlPolicy}

/** `null`: Trusted Types absent, or the host refused this name; plain strings are returned then. */
let policy:HtmlPolicy|null|undefined;

function staticPolicy():HtmlPolicy|null {
 if(policy!==undefined)return policy;
 const factory=(globalThis as {trustedTypes?:PolicyFactory}).trustedTypes;
 if(factory===undefined||typeof factory.createPolicy!=="function")return policy=null;
 try{policy=factory.createPolicy(staticTrustedTypesPolicyName,{createHTML:input=>input});}
 catch{
  // The host's `trusted-types` directive omits this name, or a second package copy already created
  // it without 'allow-duplicates'. Keep the earlier plain-string behavior: a host `default` policy (or
  // no enforcement) decides. The refusal itself is reported by the browser as a CSP violation.
  policy=null;
 }
 return policy;
}

/** @internal Wraps renderer output only; callers in this package pass `renderStaticDocumentContents` results. */
export function trustStaticRendererHtml(html:string):StaticTrustedHtml|string {
 const trusted=staticPolicy();
 return trusted===null?html:trusted.createHTML(html);
}

/** @internal The nonce a browser host publishes with `<meta property="csp-nonce" nonce="…">`, if any. */
export function publishedStyleNonce():string|undefined {
 const document=(globalThis as {document?:Document}).document;
 const carrier=document?.querySelector?.<HTMLMetaElement>('meta[property="csp-nonce"]');
 const value=carrier?(carrier.nonce||carrier.getAttribute("nonce")||""):"";
 return value===""?undefined:value;
}

import {isElement,type HtmlNode} from "./html_tree.js";
/**
 * The disposition of every HTML element on import (docs/HTML_CSS_POLICY.md). Each element of the WHATWG
 * HTML Living Standard index, and each obsolete element browsers still parse, has exactly one entry;
 * any other name (custom elements, misspellings, producer namespaces) is `inline-unsupported`, or
 * `semantic-container` when it holds blocks.
 *
 * - `mapped`: converted by dedicated structure code (paragraphs, headings, lists, tables, images, …).
 * - `container`: a transparent grouping block; its blocks convert, nothing is reported.
 * - `semantic-container`: a block whose own meaning has no native equivalent (`aside`, `nav`, `dl`, …);
 *   its content converts as blocks and `unsupported-element` is reported.
 * - `paragraph`: a text block inside such a container (`dt`, `dd`, `legend`, a stray `figcaption`, …).
 * - `alias`: an obsolete or equivalent element converted exactly as the named one.
 * - `inline-format`: an inline element whose rendering is a native format (`ins` underline, `cite` italic);
 *   `approximate` ones (monospace phrase elements as code) report `style-approximation`.
 * - `quotation`: `<q>`, whose rendered quotation marks become text.
 * - `inline-text`: an inline element whose text is kept without formatting or notice.
 * - `inline-unsupported`: an inline element whose text is kept and `unsupported-element` is reported.
 * - `removed`: content that is not document text (scripts, embedded and form controls): dropped with `removed-content`.
 * - `metadata`: non-rendered document metadata, dropped silently (external stylesheets report `unsupported-style`).
 */
export type HtmlElementDisposition="mapped"|"container"|"semantic-container"|"paragraph"|"alias"|"inline-format"|"quotation"|"inline-text"|"inline-unsupported"|"removed"|"metadata";
export interface HtmlElementRule {readonly disposition:HtmlElementDisposition;readonly block:boolean;readonly as?:string;readonly format?:string;readonly approximate?:boolean;readonly obsolete?:boolean}
const rule=(disposition:HtmlElementDisposition,block:boolean,extra:Omit<HtmlElementRule,"disposition"|"block">={}):HtmlElementRule=>Object.freeze({disposition,block,...extra});
const mapped=(block:boolean)=>rule("mapped",block);
export const htmlElementPolicy:Readonly<Record<string,HtmlElementRule>>=Object.freeze({
  // Document and metadata
  html:rule("container",true),head:rule("container",true),body:rule("container",true),
  base:rule("metadata",false),link:rule("metadata",false),meta:rule("metadata",false),title:rule("metadata",false),style:rule("metadata",false),
  // Sections and grouping
  article:rule("container",true),section:rule("container",true),main:rule("container",true),header:rule("container",true),footer:rule("container",true),
  div:rule("container",true),hgroup:rule("container",true),search:rule("container",true),form:rule("container",true),center:rule("container",true,{obsolete:true}),
  aside:rule("semantic-container",true),nav:rule("semantic-container",true),address:rule("semantic-container",true),dl:rule("semantic-container",true),
  fieldset:rule("semantic-container",true),dialog:rule("semantic-container",true),
  dt:rule("paragraph",true),dd:rule("paragraph",true),legend:rule("paragraph",true),
  h1:mapped(true),h2:mapped(true),h3:mapped(true),h4:mapped(true),h5:mapped(true),h6:mapped(true),
  p:mapped(true),hr:mapped(true),pre:mapped(true),blockquote:mapped(true),ol:mapped(true),ul:mapped(true),li:mapped(true),
  menu:rule("alias",true,{as:"ul"}),dir:rule("alias",true,{as:"ul",obsolete:true}),
  listing:rule("alias",true,{as:"pre",obsolete:true}),xmp:rule("alias",true,{as:"pre",obsolete:true}),plaintext:rule("alias",true,{as:"pre",obsolete:true}),
  figure:mapped(true),figcaption:rule("paragraph",true),details:mapped(true),summary:rule("paragraph",true),
  // Tables (structure is converted by the table importer; a stray part converts its text)
  table:mapped(true),caption:rule("paragraph",true),colgroup:mapped(true),col:mapped(false),tbody:mapped(true),thead:mapped(true),tfoot:mapped(true),tr:mapped(true),td:mapped(true),th:mapped(true),
  // Text-level semantics
  a:mapped(false),br:mapped(false),wbr:mapped(false),img:mapped(false),
  b:mapped(false),strong:mapped(false),i:mapped(false),em:mapped(false),u:mapped(false),s:mapped(false),del:mapped(false),code:mapped(false),
  sub:mapped(false),sup:mapped(false),mark:mapped(false),ruby:mapped(false),rt:mapped(false),rp:mapped(false),
  small:mapped(false),abbr:mapped(false),font:rule("mapped",false,{obsolete:true}),big:rule("mapped",false,{obsolete:true}),strike:rule("mapped",false,{obsolete:true}),
  rb:rule("mapped",false,{obsolete:true}),rtc:rule("mapped",false,{obsolete:true}),
  ins:rule("inline-format",false,{format:"underline"}),
  cite:rule("inline-format",false,{format:"italic"}),dfn:rule("inline-format",false,{format:"italic"}),var:rule("inline-format",false,{format:"italic"}),
  kbd:rule("inline-format",false,{format:"code",approximate:true}),samp:rule("inline-format",false,{format:"code",approximate:true}),
  tt:rule("inline-format",false,{format:"code",approximate:true,obsolete:true}),
  q:rule("quotation",false),
  span:rule("inline-text",false),bdi:rule("inline-text",false),bdo:rule("inline-text",false),time:rule("inline-text",false),data:rule("inline-text",false),
  output:rule("inline-text",false),label:rule("inline-text",false),picture:rule("inline-text",false),slot:rule("inline-text",false),
  nobr:rule("inline-text",false,{obsolete:true}),acronym:rule("alias",false,{as:"abbr",obsolete:true}),
  blink:rule("inline-unsupported",false,{obsolete:true}),marquee:rule("inline-unsupported",false,{obsolete:true}),
  // Embedded content, scripting and forms
  script:rule("removed",false),noscript:rule("removed",false),template:rule("removed",false),canvas:rule("removed",false),
  iframe:rule("removed",false),embed:rule("removed",false),object:rule("removed",false),param:rule("removed",false,{obsolete:true}),
  video:rule("removed",false),audio:rule("removed",false),source:rule("removed",false),track:rule("removed",false),map:rule("removed",false),area:rule("removed",false),
  svg:rule("removed",false),math:rule("removed",false),
  input:rule("removed",false),button:rule("removed",false),select:rule("removed",false),datalist:rule("removed",false),optgroup:rule("removed",false),option:rule("removed",false),
  textarea:rule("removed",false),meter:rule("removed",false),progress:rule("removed",false),selectedcontent:rule("removed",false),
  applet:rule("removed",false,{obsolete:true}),frame:rule("removed",false,{obsolete:true}),frameset:rule("removed",true,{obsolete:true}),
  noframes:rule("removed",false,{obsolete:true}),noembed:rule("removed",false,{obsolete:true}),
  bgsound:rule("removed",false,{obsolete:true}),keygen:rule("removed",false,{obsolete:true}),isindex:rule("removed",false,{obsolete:true}),
  basefont:rule("metadata",false,{obsolete:true}),nextid:rule("metadata",false,{obsolete:true}),
  multicol:rule("container",true,{obsolete:true}),menuitem:rule("inline-text",false,{obsolete:true}),spacer:rule("inline-text",false,{obsolete:true}),
});
const policyOf=(name:string):HtmlElementRule|undefined=>Object.hasOwn(htmlElementPolicy,name)?htmlElementPolicy[name]:undefined;
/** Elements that start their own block in flow content (before CSS `display`). */
export const blockElements:ReadonlySet<string>=new Set(Object.entries(htmlElementPolicy).filter(([,r])=>r.block&&r.disposition!=="removed"&&r.disposition!=="metadata").map(([name])=>name));
/** Grouping blocks converted by their children, with no notice. */
export const containerElements:ReadonlySet<string>=new Set(Object.entries(htmlElementPolicy).filter(([,r])=>r.disposition==="container").map(([name])=>name));
/** Blocks converted by their children that do report `unsupported-element`. */
export const semanticContainers:ReadonlySet<string>=new Set(Object.entries(htmlElementPolicy).filter(([,r])=>r.disposition==="semantic-container").map(([name])=>name));
/** Text blocks converted by their children without a notice of their own. */
export const paragraphElements:ReadonlySet<string>=new Set(Object.entries(htmlElementPolicy).filter(([,r])=>r.disposition==="paragraph").map(([name])=>name));
/** Inline elements whose text is kept without a notice (mapped formats, plain wrappers and `<q>`). */
export const quietInlineElements:ReadonlySet<string>=new Set(Object.entries(htmlElementPolicy).filter(([,r])=>!r.block&&["inline-format","quotation","inline-text"].includes(r.disposition)).map(([name])=>name));
/** Native format names of the inline elements whose UA rendering is one native format. */
export const inlineElementFormats:Readonly<Record<string,string>>=Object.freeze(Object.fromEntries(Object.entries(htmlElementPolicy).filter(([,r])=>r.format!==undefined).map(([name,r])=>[name,r.format!])));
export const approximatedInlineElements:ReadonlySet<string>=new Set(Object.entries(htmlElementPolicy).filter(([,r])=>r.approximate).map(([name])=>name));
/** Content that is never document text. */
export const removedElements:ReadonlySet<string>=new Set(Object.entries(htmlElementPolicy).filter(([,r])=>r.disposition==="removed").map(([name])=>name));
/**
 * Renames alias elements in place before conversion (`menu`/`dir` → `ul`, `listing`/`xmp`/`plaintext` →
 * `pre`, `acronym` → `abbr`), so every structural path sees one element. Iterative: depth is bounded by
 * the tree budget, not the call stack.
 */
const originalNames=new WeakMap<object,string>();
/** The element name before `normalizeAliases` renamed it, so author selectors such as `acronym{…}` still match. */
export function originalTagName(node:object):string|undefined {return originalNames.get(node);}
export function normalizeAliases(nodes:readonly HtmlNode[]):void {
  const todo=[...nodes];
  while(todo.length){
    const node=todo.pop()!;if(!isElement(node))continue;
    const target=node.namespaceURI==="http://www.w3.org/1999/xhtml"?policyOf(node.tagName):undefined;
    if(target?.disposition==="alias"&&target.as){originalNames.set(node,node.tagName);node.tagName=target.as;node.nodeName=target.as;}
    todo.push(...node.childNodes);
  }
}
/** The disposition of one element name, defaulting for unknown and custom elements. */
export function elementDisposition(name:string):HtmlElementDisposition {return policyOf(name)?.disposition??"inline-unsupported";}
/**
 * Browser copy serializers protect a collapsible space next to an inline boundary as one no-break
 * space in its own span: WebKit as `<span class="Apple-converted-space">&nbsp;</span>`, Chromium as an
 * attribute-less `<span>&nbsp;</span>`. Like both engines' own paste code, such a span's lone no-break
 * space is read back as the ordinary space the author typed. Longer runs, and any span with other
 * attributes or content, keep their no-break spaces.
 */
export function restoreConvertedSpaces(nodes:readonly HtmlNode[]):void {
  const todo=[...nodes];
  while(todo.length){
    const node=todo.pop()!;if(!isElement(node))continue;
    todo.push(...node.childNodes);
    if(node.tagName!=="span"||node.childNodes.length!==1)continue;
    const only=node.childNodes[0]!;if(only.nodeName!=="#text"||(only as {value:string}).value!=="\u00a0")continue;
    const marked=node.attrs.length===1&&node.attrs[0]!.name==="class"&&node.attrs[0]!.value.trim()==="Apple-converted-space";
    // Chromium's unmarked form only ever separates two pieces of content within one parent:
    // comments and whitespace-only text are not content.
    const content=(n:HtmlNode)=>isElement(n)||n.nodeName==="#text"&&/[^\t\n\f\r ]/.test((n as {value:string}).value);
    const siblings=node.parentNode?.childNodes??[],index=siblings.indexOf(node);
    const between=siblings.slice(0,index).some(content)&&siblings.slice(index+1).some(content);
    if(marked||node.attrs.length===0&&between)(only as {value:string}).value=" ";
  }
}

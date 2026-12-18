// Rich V6 slice 10: running header, footer and page fields (docs/RICH_LANGUAGE_V6.md).
import type {ActionContext} from "./actions.js";
import type {RichSelectionPolicy} from "./core.js";
import {property,type ElementNode,type RichPresentationModel} from "./model.js";
import type {RichToolbarField,RichToolbarReading} from "./toolbar_control_view.js";

/** Native root properties (Rust `page_running.rs`). */
export const richPageHeaderProperty="breditor/page-header";
export const richPageFooterProperty="breditor/page-footer";
export const richPageFirstDifferentProperty="breditor/page-first-different";
export const richPageFirstHeaderProperty="breditor/page-first-header";
export const richPageFirstFooterProperty="breditor/page-first-footer";
/** The most Unicode scalar values one running text holds. */
export const richRunningTextMaxChars=256;
/**
 * A document's running page content, as stored on its root. Every text is one line of 1–256
 * characters; braces only as `{page}` (current page), `{pages}` (page count), `{{` and `}}`.
 * First-page texts apply only with `firstPageDifferent` (absent there means a blank first page).
 */
export interface RichPageRunningContent {
 readonly header?:string;readonly footer?:string;
 readonly firstPageDifferent?:boolean;
 readonly firstHeader?:string;readonly firstFooter?:string;
}
/** `setPageRunningContent` intent: the complete new content (omitted or empty clears a text). */
export type RichPageRunningIntent=RichPageRunningContent;
/** One piece of running text. */
export type RichRunningSegment=Readonly<{kind:"text";text:string}>|Readonly<{kind:"page"}>|Readonly<{kind:"pages"}>;

const textKeys=["header","footer","firstHeader","firstFooter"] as const;
// C0, DEL and C1 controls and the Unicode line and paragraph separators.
const forbidden=/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;

/** The segments of a running text, or `undefined` when it breaks the running-text law. */
export function richRunningSegments(text:string):readonly RichRunningSegment[]|undefined{
 // With the u flag a surrogate class matches only lone surrogates (pairs are one code point).
 if(typeof text!=="string"||text===""||forbidden.test(text)||/[\ud800-\udfff]/u.test(text))return;
 if([...text].length>richRunningTextMaxChars)return;
 const out:RichRunningSegment[]=[];let literal="";
 for(let at=0;at<text.length;){
  const rest=text.slice(at);
  if(rest.startsWith("{{")){literal+="{";at+=2;continue;}
  if(rest.startsWith("}}")){literal+="}";at+=2;continue;}
  const token=rest.startsWith("{pages}")?"pages":rest.startsWith("{page}")?"page":undefined;
  if(token){if(literal){out.push(Object.freeze({kind:"text",text:literal}));literal="";}out.push(Object.freeze({kind:token}));at+=token.length+2;continue;}
  const c=text[at]!;if(c==="{"||c==="}")return;
  literal+=c;at+=1;
 }
 if(literal)out.push(Object.freeze({kind:"text",text:literal}));
 return Object.freeze(out);
}
/** Whether `text` is admitted running text (Rust admission stays authoritative). */
export function isRichRunningText(text:unknown):text is string{return typeof text==="string"&&richRunningSegments(text)!==undefined;}
/** Running text with page fields replaced by fixed numbers (previews, plain-text fallbacks). */
export function resolveRichRunningText(text:string,page:number,pages:number):string{
 return (richRunningSegments(text)??[]).map(segment=>segment.kind==="text"?segment.text:String(segment.kind==="page"?page:pages)).join("");
}

/** The running content stored on a document root (V6). Invalid stored values read as absent. */
export function pageRunningContentOf(root:ElementNode):RichPageRunningContent{
 const text=(local:string)=>{const value=property(root,local);return typeof value==="string"&&isRichRunningText(value)?value:undefined;};
 const first=property(root,"page-first-different")===true;
 const header=text("page-header"),footer=text("page-footer"),firstHeader=first?text("page-first-header"):undefined,firstFooter=first?text("page-first-footer"):undefined;
 return Object.freeze({...(header?{header}:{}),...(footer?{footer}:{}),...(first?{firstPageDifferent:true}:{}),...(firstHeader?{firstHeader}:{}),...(firstFooter?{firstFooter}:{})});
}
/** Whether any running content is set. */
export function hasPageRunningContent(content:RichPageRunningContent|undefined):boolean{
 return !!content&&(content.firstPageDifferent===true||textKeys.some(key=>content[key]!==undefined));
}
/** Validate and canonicalize running content: empty texts are dropped, `firstPageDifferent:false` is omitted. */
export function encodePageRunningIntent(input:unknown):RichPageRunningIntent{
 if(!input||typeof input!=="object"||Array.isArray(input)||![Object.prototype,null].includes(Object.getPrototypeOf(input)))throw new TypeError("Page running content must be a plain object");
 const record=input as Record<string,unknown>;
 for(const key of Object.keys(record))if(![...textKeys,"firstPageDifferent"].includes(key))throw new TypeError(`Unknown page running field ${JSON.stringify(key)}`);
 const first=record["firstPageDifferent"];
 if(first!==undefined&&first!==null&&typeof first!=="boolean")throw new TypeError("firstPageDifferent must be a Boolean");
 const out:Record<string,string|boolean>={};
 for(const key of textKeys){
  const value=record[key];if(value===undefined||value===null||value==="")continue;
  if(!isRichRunningText(value))throw new TypeError(`${key} must be one line of up to 256 characters; use {page}, {pages}, {{ and }} for braces`);
  if((key==="firstHeader"||key==="firstFooter")&&first!==true)throw new TypeError(`${key} needs firstPageDifferent`);
  out[key]=value;
 }
 if(first===true)out["firstPageDifferent"]=true;
 return Object.freeze(out) as RichPageRunningIntent;
}

/** CSS `content` value for running text: quoted literals and `counter(page)` / `counter(pages)`. */
function cssContent(text:string|undefined):string{
 if(text===undefined)return "none";
 // Escape the CSS string and the surrounding HTML style element used by static export.
 const quote=(value:string)=>`"${value.replace(/["\\<]/g,c=>`\\${c.charCodeAt(0).toString(16)} `)}"`;
 return (richRunningSegments(text)??[]).map(segment=>segment.kind==="text"?quote(segment.text):`counter(${segment.kind})`).join(" ")||"none";
}
const box=(name:string,text:string|undefined)=>`@${name}{content:${cssContent(text)};font:9pt system-ui;white-space:pre}`;
/**
 * `@page` margin boxes for stored running content: the header in `@top-center`, the footer in
 * `@bottom-center`, and with `firstPageDifferent` an `@page :first` rule whose absent texts are blank.
 * Returns the margin-box declarations of the general `@page` rule and the separate first-page rule.
 */
export function richPageRunningCss(content:RichPageRunningContent):{readonly boxes:string;readonly first:string}{
 const boxes=(content.header!==undefined?box("top-center",content.header):"")+(content.footer!==undefined?box("bottom-center",content.footer):"");
 const first=content.firstPageDifferent===true?`@page :first{${box("top-center",content.firstHeader)}${box("bottom-center",content.firstFooter)}}`:"";
 return Object.freeze({boxes,first});
}

/** Surface attribute carrying the rendered document's stored running content (JSON), read by print and paged views. */
export const richPageRunningAttribute="data-breditor-page-running";
/** Mark a rendered surface with its document's stored running content (removed when none). */
export function applyPageRunning(surface:HTMLElement,root:ElementNode):void{
 const content=pageRunningContentOf(root);
 if(hasPageRunningContent(content)){const json=JSON.stringify(content);if(surface.getAttribute(richPageRunningAttribute)!==json)surface.setAttribute(richPageRunningAttribute,json);}
 else surface.removeAttribute(richPageRunningAttribute);
}
/** The running content marked on a rendered surface, if valid. */
export function readPageRunningAttribute(surface:Element):RichPageRunningContent|undefined{
 const raw=surface.getAttribute(richPageRunningAttribute);if(!raw)return;
 try{const content=encodePageRunningIntent(JSON.parse(raw));return hasPageRunningContent(content)?content:undefined;}catch{return;}
}

interface PageRunningReader {supportsPageRunning?():boolean}
const textField=(id:string,label:string,first=false):RichToolbarField=>Object.freeze({id,label,type:"text" as const,maxLength:richRunningTextMaxChars*2,placeholder:"Use {page} and {pages} for page numbers",...(first?{enabledWhen:Object.freeze({field:"firstPage",value:"different"})}:{})});
/** The **Header and footer** control's fields (shared by the local and shared toolbars). */
export const richPageRunningFields:readonly RichToolbarField[]=Object.freeze([
 textField("header","Header"),textField("footer","Footer"),
 Object.freeze({id:"firstPage",label:"First page",type:"select" as const,options:Object.freeze([{value:"same",label:"Same as other pages"},{value:"different",label:"Different first page"}])}),
 textField("firstHeader","First page header",true),textField("firstFooter","First page footer",true),
]);
/** DOM-free reading of the document's running content as form values. */
export function readPageRunning(model:RichPresentationModel):RichToolbarReading{
 const content=pageRunningContentOf(model.root);
 return {kind:hasPageRunningContent(content)?"uniform":"unset",values:{header:content.header??"",footer:content.footer??"",firstPage:content.firstPageDifferent?"different":"same",firstHeader:content.firstHeader??"",firstFooter:content.firstFooter??""}};
}
/** The intent for submitted form values, or `null` when nothing changes. Throws TypeError for invalid text. */
export function pageRunningIntentFromFields(model:RichPresentationModel,fields:Readonly<Record<string,string>>):RichPageRunningIntent|null{
 const first=fields["firstPage"]==="different";
 const intent=encodePageRunningIntent({header:fields["header"]??"",footer:fields["footer"]??"",...(first?{firstPageDifferent:true,firstHeader:fields["firstHeader"]??"",firstFooter:fields["firstFooter"]??""}:{})});
 return JSON.stringify(intent)===JSON.stringify(encodePageRunningIntent({...pageRunningContentOf(model.root)}))?null:intent;
}
/**
 * Toolbar adapter **Header and footer**: the document's running header and footer with `{page}` and
 * `{pages}` fields and an optional different first page, applied as one native `setPageRunningContent`
 * (one Undo step). Print and the paged view show them; the editing surface does not.
 */
export function pageRunningToolbarControls<P extends RichSelectionPolicy>(core:PageRunningReader&object){
 if(core.supportsPageRunning?.()!==true)return [];
 return [{
  id:"page-running",label:"Header and footer",fields:richPageRunningFields,mixedHint:"Shown when printing and in the page view. Use {page} for the page number and {pages} for the page count.",
  read:(c:ActionContext<P>):RichToolbarReading=>readPageRunning(c.model),
  enabled:(_c:ActionContext<P>)=>true,
  command(c:ActionContext<P>,_value?:string,fields:Readonly<Record<string,string>>={}){
   if(c.core!==core)throw Error("Header and footer control belongs to a different Rust owner");
   const data=pageRunningIntentFromFields(c.model,fields);
   return data?{kind:"setPageRunningContent" as const,data}:null;
  },
 }];
}

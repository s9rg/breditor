// Rich V6 General HTML Support (docs/RICH_LANGUAGE_V6.md slice 17): presentation, canonical forms and owner-bound
// controls. Rust owns admission, the host policy check and history; the sealed element/attribute/style laws here are
// exact ports for the static renderer's validation. This module otherwise only renders and forms intents. The live editor never applies a stored attribute that could change
// editor behaviour (id, class, style, role, aria-*, data-*): only `title`, `lang` and `translate` reach the DOM.
import type {RichCoreEditor,RichSelectionPolicy} from "./core.js";
import type {ActionContext,ToolbarControl} from "./actions.js";
import type {FormatLiteral} from "./commands.js";
import type {RichToolbarField} from "./toolbar_control_view.js";
import {id,selectedText,type ElementNode,type RichPresentationModel} from "./model.js";
import {nearestStructuralV2,structuralIntervalV2} from "./structural_context_v2.js";
import {isCanonicalLanguageTagV1 as isCanonicalTag,isSafeLinkHrefV2 as isSafeHref} from "@breditor/browser/presentation";

/** The HTML block container kind and its required sealed element name. */
export const richHtmlBlockKind="breditor/html-block";
export const richHtmlNameProperty="breditor/html-name";
/** The optional canonical attribute list of a carrier. */
export const richHtmlAttributesProperty="breditor/html-attributes";
/** The inline element stack format and its required stack property. */
export const richHtmlInlineFormat="breditor/html-inline";
export const richHtmlStackProperty="breditor/html-stack";
/** Bounds identical to Rust `RICH_HTML_ATTRIBUTES_MAX_*` and `RICH_HTML_STACK_MAX_*`. */
export const richGeneralHtmlLimits=Object.freeze({attributes:32,attributeBytes:4096,stackBytes:2048,stackDepth:4});
/** Rust `RICH_GENERAL_HTML_BLOCK_ELEMENTS`. */
export const richGeneralHtmlBlockElements:readonly string[]=Object.freeze(["address","article","aside","center","dd","details","div","dl","dt","figure","footer","header","hgroup","main","section","summary"]);
/** Rust `RICH_GENERAL_HTML_INLINE_ELEMENTS`. */
export const richGeneralHtmlInlineElements:readonly string[]=Object.freeze(["abbr","acronym","bdi","big","cite","data","del","dfn","font","ins","kbd","q","s","samp","small","span","time","u","var"]);
/** Rust `RICH_GENERAL_HTML_ATTRIBUTES` (besides the `aria-*` and `data-*` families). */
export const richGeneralHtmlAttributes:readonly string[]=Object.freeze(["cite","class","colspan","datetime","id","lang","open","role","rowspan","style","title","translate","value"]);
/** Host allowlist (`setGeneralHtmlPolicy`): a subset of the sealed names; `aria-*`/`data-*` admit their families. */
export interface RichGeneralHtmlPolicy {readonly elements:readonly string[];readonly attributes:readonly string[]}
/** Class of the live and static HTML block outline and of an inline element. */
export const richHtmlBlockClass="breditor-html-block";
export const richHtmlInlineClass="breditor-html-inline";

const LIVE_ATTRIBUTES=new Set(["title","lang","translate"]);
const NAME=/^[a-z][a-z0-9-]*$/u;
const encoder=new TextEncoder();

// --- Sealed laws (exact ports of Rust `general_html.rs`; Rust admission stays authoritative) ---------------------
const ariaIdReferences=new Set(["aria-activedescendant","aria-controls","aria-describedby","aria-details","aria-errormessage","aria-flowto","aria-labelledby","aria-owns"]);
const styleProperties=new Set(["border","border-bottom","border-collapse","border-color","border-left","border-radius","border-right","border-spacing","border-style","border-top","border-width","clear","float","height","letter-spacing","line-height","margin","margin-bottom","margin-left","margin-right","margin-top","max-height","max-width","min-height","min-width","padding","padding-bottom","padding-left","padding-right","padding-top","text-indent","text-transform","vertical-align","width","word-spacing"]);
const styleFunctions=new Set(["calc","hsl","hsla","rgb","rgba"]);
const policyElements=new Set([...richGeneralHtmlBlockElements,...richGeneralHtmlInlineElements,"h1","h2","h3","h4","h5","h6","img","li","ol","p","pre","table","td","ul"]);
const bytes=(value:string):number=>encoder.encode(value).length;
// eslint-disable-next-line no-control-regex
const printable=(value:string):boolean=>!/[\u0000-\u0008\u000b-\u001f\u007f]/u.test(value);
/** The sealed attribute law (Rust `general_attribute_admitted`). */
export function richGeneralAttributeAdmitted(element:string,attribute:string,value:string):boolean{
 if(!printable(value))return false;
 if(attribute.startsWith("aria-"))return attribute.length>5&&!ariaIdReferences.has(attribute)&&bytes(value)<=1024;
 if(attribute.startsWith("data-")){
  const family=attribute.slice(5);
  return family!==""&&!family.startsWith("breditor-")&&!family.startsWith("rich-")&&family!=="breditor"&&family!=="rich"&&bytes(value)<=1024;
 }
 const token=(max:number,ok:RegExp):boolean=>value!==""&&bytes(value)<=max&&value.split(" ").every(part=>part!==""&&ok.test(part));
 switch(attribute){
  // The exporter's own anchor prefixes stay reserved, so a stored id never retargets a bookmark,
  // contents or footnote link.
  case "id":return /^[A-Za-z][A-Za-z0-9\-_:.]{0,127}$/u.test(value)&&!/^(?:bm|toc|fn|fnref)-/u.test(value);
  case "class":return token(1024,/^[A-Za-z0-9_-]+$/u);
  case "title":return bytes(value)<=1024;
  case "lang":return isCanonicalTag(value);
  case "translate":return value==="yes"||value==="no";
  case "role":return token(128,/^[a-z-]+$/u);
  case "style":return isRichCanonicalStyle(value);
  case "datetime":return ["time","del","ins"].includes(element)&&/^[A-Za-z0-9:+\-. ]{1,64}$/u.test(value);
  case "value":return (element==="data"||element==="li")&&bytes(value)>=1&&bytes(value)<=256;
  case "cite":return ["q","blockquote","del","ins"].includes(element)&&isSafeHref(value);
  case "open":return element==="details"&&value==="";
  case "colspan":case "rowspan":return element==="td"&&/^[1-9][0-9]{0,3}$/u.test(value)&&Number(value)<=1000;
  default:return false;
 }
}
/** Rust `is_canonical_style`. */
export function isRichCanonicalStyle(value:string):boolean{
 if(value===""||bytes(value)>2048)return false;
 const seen=new Set<string>();
 for(const declaration of value.split("; ")){
  const split=declaration.indexOf(": ");if(split<0)return false;
  const name=declaration.slice(0,split),body=declaration.slice(split+2);
  if(!styleProperties.has(name)||seen.has(name))return false;seen.add(name);
  if(!styleValue(body))return false;
 }
 return seen.size<=32;
}
function styleValue(value:string):boolean{
 if(value===""||value.length>256||value.startsWith(" ")||value.endsWith(" ")||value.includes("  ")||!/^[A-Za-z0-9 #%.,()+\-/]+$/u.test(value))return false;
 let rest=value,open:number;
 while((open=rest.indexOf("("))>=0){
  const name=/[A-Za-z0-9-]*$/u.exec(rest.slice(0,open))![0];
  if(!styleFunctions.has(name))return false;rest=rest.slice(open+1);
 }
 return (value.match(/\(/gu)??[]).length===(value.match(/\)/gu)??[]).length;
}
const attributeName=/^[a-z][a-z0-9-]{0,63}$/u;
function escapedAttribute(raw:string):boolean{return /^(?:[^&<>" \0\r]|&(?:amp|quot|lt|gt|nbsp);)*$/u.test(raw);}
function unescapeAttribute(raw:string):string{return raw.replaceAll("&quot;","\"").replaceAll("&lt;","<").replaceAll("&gt;",">").replaceAll("&nbsp;"," ").replaceAll("&amp;","&");}
/** The `[name, escaped value]` pairs of a canonical attribute list (Rust `attribute_pairs`). */
function canonicalAttributePairs(list:string):[string,string][]{
 const out:[string,string][]=[];let rest=list;
 for(;;){
  if(rest.startsWith(" "))rest=rest.slice(1);
  const equals=rest.indexOf("=\"");if(equals<0)return out;
  const name=rest.slice(0,equals),tail=rest.slice(equals+2),close=tail.indexOf("\"");if(close<0)return out;
  out.push([name,tail.slice(0,close)]);rest=tail.slice(close+1);
 }
}
/** Whether `list` is a canonical sealed attribute list that `element` may carry (Rust `is_valid_html_attributes`). */
export function isRichGeneralHtmlAttributes(element:string,list:string):boolean{
 if(list===""||bytes(list)>richGeneralHtmlLimits.attributeBytes||list.normalize("NFC")!==list||!policyElements.has(element))return false;
 if(!/^[a-z][a-z0-9-]*="[^"]*"(?: [a-z][a-z0-9-]*="[^"]*")*$/u.test(list))return false;
 const pairs=canonicalAttributePairs(list);if(pairs.length>richGeneralHtmlLimits.attributes)return false;
 let previous="";
 for(const [name,raw] of pairs){
  if(name<=previous||!attributeName.test(name)||!escapedAttribute(raw)||!richGeneralAttributeAdmitted(element,name,unescapeAttribute(raw)))return false;
  previous=name;
 }
 return true;
}
/** Whether `stack` is a canonical inline stack under the sealed laws (Rust `is_valid_html_stack`). */
export function isRichHtmlStack(stack:unknown):stack is string{
 if(typeof stack!=="string"||stack.normalize("NFC")!==stack||bytes(stack)>richGeneralHtmlLimits.stackBytes)return false;
 const entries=htmlStackEntries(stack);
 return entries!==undefined&&entries.every(entry=>entry.attributes===""||isRichGeneralHtmlAttributes(entry.name,entry.attributes));
}
/** `markup` with `stored` merged into its first `<tag` start tag, and how many stored attributes were skipped (Rust `merge_start_tag`). */
export function mergeHtmlStartTag(markup:string,tag:string,stored:string):[string,number]{
 const open=`<${tag}`;let start=-1;
 for(let index=markup.indexOf(open);index>=0;index=markup.indexOf(open,index+1)){const next=markup[index+open.length];if(next===" "||next===">"){start=index;break;}}
 if(start<0)return [markup,0];
 const headStart=start+open.length,end=markup.indexOf(">",headStart);if(end<0)return [markup,0];
 const native:[string,string|undefined][]=[];let rest=markup.slice(headStart,end);
 while(rest.startsWith(" ")){
  const after=rest.slice(1),stop=after.search(/[= ]/u),nameEnd=stop<0?after.length:stop,name=after.slice(0,nameEnd),tail=after.slice(nameEnd);
  if(tail.startsWith("=\"")){const value=tail.slice(2),close=value.indexOf("\"");const cut=close<0?value.length:close;native.push([name,value.slice(0,cut)]);rest=value.slice(cut+1);}
  else{native.push([name,undefined]);rest=tail;}
 }
 const nativeStyle=native.some(([name,value])=>name==="style"&&value!==undefined);
 let skipped=0,style:string|undefined;const extra:[string,string][]=[];
 for(const [name,value] of canonicalAttributePairs(stored)){
  if(name==="style"&&nativeStyle)style=value;
  else if(native.some(([other])=>other===name))skipped++;
  else extra.push([name,value]);
 }
 // Native meaning wins: a stored declaration of a property the native style already sets is dropped (reported).
 const nativeNames=new Set(native.filter(([name,value])=>name==="style"&&value!==undefined).flatMap(([,value])=>value!.split(";")).map(d=>d.split(":")[0]!.trim()).filter(Boolean));
 if(style!==undefined){const kept=style.split(";").map(d=>d.trim()).filter(Boolean).filter(d=>{const drop=nativeNames.has(d.split(":")[0]!.trim());if(drop)skipped++;return !drop;});style=kept.length?kept.join("; "):undefined;}
 let out=markup.slice(0,headStart);
 for(const [name,value] of native){
  if(name==="style"&&value!==undefined&&style!==undefined)out+=` style="${value};${style}"`;
  else out+=value===undefined?` ${name}`:` ${name}="${value}"`;
 }
 for(const [name,value] of extra)out+=` ${name}="${value}"`;
 return [out+markup.slice(end),skipped];
}
/** Escape one attribute value canonically (Rust `html_policy`): `&amp; &quot; &lt; &gt; &nbsp;`. */
export function escapeHtmlAttributeValue(value:string):string{
 return value.normalize("NFC").replace(/&/gu,"&amp;").replace(/"/gu,"&quot;").replace(/</gu,"&lt;").replace(/>/gu,"&gt;").replace(/ /gu,"&nbsp;");
}
function unescapeValue(value:string):string{
 return value.replace(/&(amp|quot|lt|gt|nbsp);/gu,(_,name:string)=>({amp:"&",quot:"\"",lt:"<",gt:">",nbsp:" "})[name]!);
}
/** The `[name, unescaped value]` pairs of a canonical attribute list (or of a loosely written one). */
export function htmlAttributePairs(list:string):[string,string][]{
 const pairs:[string,string][]=[],pattern=/\s*([A-Za-z][A-Za-z0-9-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gyu;
 let match:RegExpExecArray|null;
 while(pattern.lastIndex<list.length&&(match=pattern.exec(list))!==null){
  if(match[0]==="")break;
  pairs.push([match[1]!.toLowerCase(),unescapeValue(match[2]??match[3]??match[4]??"")]);
 }
 if(list.slice(pattern.lastIndex).trim()!=="")throw new TypeError("Write attributes as name=\"value\" pairs");
 return pairs;
}
/**
 * The canonical stored form of a user-written attribute list: ascending names, one space, canonical escapes, NFC;
 * `null` for an empty list. A repeated name or a name outside `[a-z][a-z0-9-]*` is refused; Rust checks the rest.
 */
export function canonicalHtmlAttributes(input:string):string|null{
 const pairs=htmlAttributePairs(input.trim());if(!pairs.length)return null;
 const names=new Set<string>();
 for(const [name] of pairs){if(!NAME.test(name))throw new TypeError(`Attribute name ${name} is not allowed`);if(names.has(name))throw new TypeError(`Attribute ${name} is repeated`);names.add(name);}
 if(pairs.length>richGeneralHtmlLimits.attributes)throw new TypeError(`At most ${richGeneralHtmlLimits.attributes} attributes`);
 const list=pairs.sort(([a],[b])=>a<b?-1:a>b?1:0).map(([name,value])=>`${name}="${escapeHtmlAttributeValue(value)}"`).join(" ");
 if(encoder.encode(list).length>richGeneralHtmlLimits.attributeBytes)throw new TypeError(`Attributes are limited to ${richGeneralHtmlLimits.attributeBytes} bytes`);
 return list;
}
/** The elements of a canonical inline stack, outer to inner, or `undefined` when it is not one. */
export function htmlStackEntries(stack:string):{name:string;attributes:string}[]|undefined{
 const entries:{name:string;attributes:string}[]=[],pattern=/<([a-z][a-z0-9-]*)((?: [a-z][a-z0-9-]*="[^"<>]*")*)>/gyu;
 let match:RegExpExecArray|null;
 while(pattern.lastIndex<stack.length&&(match=pattern.exec(stack))!==null)entries.push({name:match[1]!,attributes:match[2]!.slice(1)});
 return pattern.lastIndex===stack.length&&entries.length>0&&entries.length<=richGeneralHtmlLimits.stackDepth&&entries.every(e=>richGeneralHtmlInlineElements.includes(e.name))?entries:undefined;
}
export const isHtmlBlock=(node:ElementNode|undefined):boolean=>node?.type===richHtmlBlockKind;
/** The sealed name of an HTML block ("div" when absent, which Rust never admits). */
export function htmlBlockName(node:ElementNode):string{const value=node.properties[richHtmlNameProperty];return typeof value==="string"?value:"div";}
/** A carrier's stored attribute list, if any. */
export function htmlAttributesOf(node:ElementNode):string|undefined{const value=node.properties[richHtmlAttributesProperty];return typeof value==="string"?value:undefined;}
/** The inline element stack of a run's formats, if any. */
export function htmlInlineStack(formats:readonly FormatLiteral[]):string|undefined{
 const value=formats.find(format=>format.type===richHtmlInlineFormat)?.properties[richHtmlStackProperty];return typeof value==="string"?value:undefined;
}
/** Apply only the behaviour-neutral stored attributes (`title`, `lang`, `translate`) to a live element. */
export function applyLiveHtmlAttributes(element:HTMLElement,list:string|undefined):void{
 if(list===undefined)return;
 for(const [name,value] of htmlAttributePairs(list))if(LIVE_ATTRIBUTES.has(name))element.setAttribute(name,value);
}
/**
 * The live HTML block: its sealed element (a `details`/`summary` block renders as a `div`, so the editing surface
 * never collapses), outlined, with an accessible role description naming the element.
 */
export function createHtmlBlockElement(document:Document,node:ElementNode,label:string):HTMLElement{
 const name=htmlBlockName(node),element=document.createElement(name==="details"||name==="summary"?"div":name);
 element.className=richHtmlBlockClass;element.dataset["richBlock"]=id(node);element.dataset["richHtmlBlock"]=name;
 element.setAttribute("role","group");element.setAttribute("aria-roledescription",label);
 applyLiveHtmlAttributes(element,htmlAttributesOf(node));
 return element;
}
/** The live inline elements of a stack around `content`, outer to inner; an invalid stack leaves `content` alone. */
export function wrapHtmlInline(document:Document,content:Node,stack:string):Node{
 const entries=htmlStackEntries(stack);if(!entries)return content;
 let inner=content;
 for(const entry of [...entries].reverse()){
  const element=document.createElement(entry.name);element.classList.add(richHtmlInlineClass);element.dataset["richFormat"]=richHtmlInlineFormat;
  applyLiveHtmlAttributes(element,entry.attributes||undefined);element.append(inner);inner=element;
 }
 return inner;
}
export const richGeneralHtmlStyles=`:is([data-breditor-rich],[data-breditor-shared]) .${richHtmlBlockClass}{display:block;margin:8px 0;padding:4px 8px;outline:1px dashed #94a3b8;outline-offset:2px}`+
 `:is([data-breditor-rich],[data-breditor-shared]) .${richHtmlBlockClass}::before{content:attr(data-rich-html-block);display:block;font:600 .7em ui-monospace,monospace;color:GrayText;user-select:none;-webkit-user-select:none}`+
 `:is([data-breditor-rich],[data-breditor-shared]) .${richHtmlInlineClass}{outline:1px dotted #94a3b8}`;

type GeneralHtmlOwner={richLanguageVersion?():number;supportsGeneralHtml?():boolean;generalHtmlPolicy?():RichGeneralHtmlPolicy|null};
/** The nearest carrier of the selection that may hold attributes (node-selected block, else the selected text block). */
/** The inline element stack at a text selection's focus, or `undefined` (local and shared Remove controls). */
export function htmlInlineStackAt(model:RichPresentationModel):string|undefined{const s=model.view.selection;if(s?.kind!=="text")return undefined;const node=model.nodes.get(s.focus.block);if(node?.kind!=="element")return undefined;const offset=Number(s.focus.offset);let at=0;for(const child of node.children){if(child.kind!=="text")continue;const end=at+child.text.length;if(offset>at&&offset<=end||offset===0&&at===0)return htmlInlineStack(child.formats);at=end;}return undefined;}
export function htmlAttributeTarget(model:RichPresentationModel):ElementNode|undefined{
 const s=model.view.selection;
 const node=s?.kind==="node"?model.nodes.get(s.block):selectedText(model);
 return node?.kind==="element"&&["breditor/paragraph","breditor/heading","breditor/code-block","breditor/bullet-list","breditor/ordered-list","breditor/task-list","breditor/list-item","breditor/task-item","breditor/table","breditor/image",richHtmlBlockKind].includes(node.type)?node:undefined;
}
/**
 * V6 controls, present only on a General HTML owner: **HTML element** wraps the selected blocks in one HTML block;
 * **Remove HTML element** unwraps the nearest one; **HTML attributes** replaces (or, empty, removes) the selected
 * block's attribute list; **Inline HTML element** sets the selection's inline element; **Remove inline HTML
 * element** clears it. Only names the host policy lists are offered; each is one Undo step.
 */
export function generalHtmlToolbarControls<P extends RichSelectionPolicy>(core:RichCoreEditor<P>&GeneralHtmlOwner):readonly ToolbarControl<P>[]{
 if(core.richLanguageVersion?.()!==6||core.supportsGeneralHtml?.()!==true)return Object.freeze([]);
 const bound=(c:ActionContext<P>):void=>{if(c.core!==core)throw Error("HTML control belongs to a different Rust owner");};
 const allowed=(names:readonly string[]):string[]=>{const policy=core.generalHtmlPolicy?.()??null;return names.filter(name=>policy?.elements.includes(name)===true);};
 const options=(names:readonly string[])=>allowed(names).map(value=>({value,label:value}));
 const attributesField:RichToolbarField={id:"attributes",label:"Attributes",type:"text",maxLength:richGeneralHtmlLimits.attributeBytes,placeholder:"class=\"note\""};
 // The offered names follow the live host policy each time a form reads them.
 const blockField:RichToolbarField={id:"name",label:"Element",type:"select",get options(){return options(richGeneralHtmlBlockElements);}};
 const inlineField:RichToolbarField={id:"name",label:"Element",type:"select",get options(){return options(richGeneralHtmlInlineElements);}};
 const name=(fields:Readonly<Record<string,string>>,names:readonly string[]):string=>{const value=fields["name"]??"";if(!allowed(names).includes(value))throw new TypeError("Choose an allowed HTML element");return value;};
 const inlineStack=(c:ActionContext<P>):string|undefined=>htmlInlineStackAt(c.model);
 return Object.freeze([
  {id:"html-block",label:"HTML element",owner:core,fields:Object.freeze([blockField,attributesField]),
   enabled:c=>structuralIntervalV2(c.model)!==undefined&&allowed(richGeneralHtmlBlockElements).length>0,
   command:(c,_value,fields={})=>{bound(c);const r=structuralIntervalV2(c.model);if(!r)throw new TypeError("Select whole blocks first");return {kind:"wrapHtmlBlock",data:{first:r.first,last:r.last,wrapper:c.allocate("html"),name:name(fields,richGeneralHtmlBlockElements),attributes:canonicalHtmlAttributes(fields["attributes"]??"")}};}},
  {id:"unwrap-html-block",label:"Remove HTML element",owner:core,
   enabled:c=>nearestStructuralV2(c.model,"html-block")!==undefined,
   command:c=>{bound(c);const n=nearestStructuralV2(c.model,"html-block");return n?{kind:"unwrapHtmlBlock",data:{wrapper:id(n)}}:null;}},
  {id:"html-attributes",label:"HTML attributes",owner:core,fields:Object.freeze([attributesField]),
   enabled:c=>htmlAttributeTarget(c.model)!==undefined&&(core.generalHtmlPolicy?.()?.attributes.length??0)>0,
   read:c=>{const node=htmlAttributeTarget(c.model);return node?{kind:"uniform",values:{attributes:htmlAttributesOf(node)??""}}:{kind:"unavailable"};},
   command:(c,_value,fields={})=>{bound(c);const node=htmlAttributeTarget(c.model);if(!node)throw new TypeError("Select a block first");return {kind:"setHtmlAttributes",data:{block:id(node),attributes:canonicalHtmlAttributes(fields["attributes"]??"")}};}},
  {id:"html-inline",label:"Inline HTML element",owner:core,fields:Object.freeze([inlineField,attributesField]),
   enabled:c=>c.model.view.selection?.kind==="text"&&allowed(richGeneralHtmlInlineElements).length>0,
   command:(c,_value,fields={})=>{bound(c);const element=name(fields,richGeneralHtmlInlineElements),list=canonicalHtmlAttributes(fields["attributes"]??"");
    const stack=`<${element}${list?` ${list}`:""}>`;if(encoder.encode(stack).length>richGeneralHtmlLimits.stackBytes)throw new TypeError("The element is too long");return {kind:"setHtmlInline",data:{stack}};}},
  {id:"remove-html-inline",label:"Remove inline HTML element",owner:core,
   enabled:c=>inlineStack(c)!==undefined,
   command:c=>{bound(c);return {kind:"setHtmlInline",data:{stack:null}};}},
 ] satisfies ToolbarControl<P>[]);
}

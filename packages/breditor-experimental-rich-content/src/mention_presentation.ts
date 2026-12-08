/**
 * Optional host renderer hook for V4 mention chips, shared by the live renderer (`render.ts`,
 * `mentionPresentation` option) and the static HTML renderer (`renderStaticDocument`).
 *
 * The hook only decorates the chip. It can never change what is stored or what editing sees:
 *
 * - The chip's DOM text stays the stored `@` + label snapshot, so selection offsets, caret
 *   placement beside the non-editable island, search, copy and interchange are unchanged.
 * - Optional display `text` is presentation only: the chip gets `data-mention-display` and the
 *   stored pieces move into one `<span data-mention-text>`, which `richMentionDisplayStyles` collapses to zero font size (it stays laid out, so engines still step the caret over the chip as one unit)
 *   while a `::before` shows the display text. Without that stylesheet the stored `@label` shows.
 * - `title`, extra class tokens and `data-mention-host-*` attributes are validated plain strings;
 *   no markup, no event handler, no `style`, `href` or reserved attribute can be produced.
 * - The hook sees a frozen copy of the stored `{kind, id, label, prefix?}`. A hook that throws or returns
 *   anything outside the contract is ignored for that chip (fail closed to the default chip).
 */
import {isRichMentionChipAttributeName,isRichMentionLabel,mentionChipAttributes,richMentionClass,type RichMention} from "./mention.js";

/** What a host may add to one mention chip. Every field is optional. */
export interface RichMentionPresentation {
 /** Visible text instead of the stored `@label` (presentation only; mention label grammar, 1\u2013256 UTF-8 bytes). */
 readonly text?:string;
 /** Tooltip (`title`), same grammar as `text`. */
 readonly title?:string;
 /** Extra class tokens `[A-Za-z_][A-Za-z0-9_-]{0,63}`, at most 8. */
 readonly classes?:readonly string[];
 /** Host data emitted as `data-mention-host-<key>`: keys `[a-z][a-z0-9-]{0,31}` (at most 8), values like `text` but may be empty. */
 readonly data?:Readonly<Record<string,string>>;
}
/** Host hook: called once per rendered chip with the stored entity. Return nothing for the default chip. */
export type RichMentionRenderer=(mention:RichMention)=>RichMentionPresentation|null|undefined;
/** Sanitized chip attributes (default ones first) and the display text, if any. */
export interface RichMentionChipPresentation {readonly attributes:readonly {readonly name:string;readonly value:string}[];readonly display:string|undefined}

export const richMentionDisplayAttribute="data-mention-display";
export const richMentionTextAttribute="data-mention-text";
/**
 * The mention display rules with every selector starting at `scope`: "" for the page-global sheet, or a
 * selector plus a descendant combinator (for example `:where(.surface) `) that confines the rules to
 * chips inside it. The declarations do not depend on the scope.
 */
export function richMentionDisplayStylesWithin(scope:string):string {
 const chip=`${scope}.${richMentionClass}[${richMentionDisplayAttribute}]`,stored=`${chip}>[${richMentionTextAttribute}]`;
 return `${chip}::before{content:attr(${richMentionDisplayAttribute})}${stored},${stored} *{font-size:0!important;letter-spacing:0!important}`;
}
/**
 * Shows the display text of decorated chips and collapses their stored pieces to zero font size
 * (also overriding inline absolute sizes inside them), so the stored text stays laid out.
 */
export const richMentionDisplayStyles=richMentionDisplayStylesWithin("");
/**
 * The display rules inside a prelude-less `@scope` block, so they apply only to chips inside the parent
 * element of the `<style>` that carries them: the live editor root that injects it, or the static surface
 * wrapper that embeds it. A second editor, a static fragment or any other `.breditor-mention` content
 * elsewhere on the page is never restyled. The implicit `:scope` adds no specificity, so the selectors keep
 * the specificity of `richMentionDisplayStyles`. An engine without `@scope` drops the block, and decorated
 * chips then show their stored `@label` (no display text), as without the stylesheet.
 */
export const richMentionScopedDisplayStyles=`@scope{${richMentionDisplayStyles}}`;

const classToken=/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/,dataKey=/^[a-z][a-z0-9-]{0,31}$/;
const forbidden=/[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/u;
const encoder=new TextEncoder();
const plainValue=(value:unknown):value is string=>typeof value==="string"&&!forbidden.test(value)&&encoder.encode(value).length<=256&&[...value].every(scalar=>scalar.length===2||scalar.charCodeAt(0)<0xd800||scalar.charCodeAt(0)>0xdfff);
// Defined beside the chip (no import cycle with mention.ts); re-exported for emitters.
export {isRichMentionChipAttributeName};
/**
 * Read the own data properties of a plain object exactly once. Accessors, symbols and exotic
 * prototypes are refused, so a getter or Proxy cannot answer differently later.
 */
function snapshot(value:unknown,keys:readonly string[]|undefined):Map<string,unknown>|undefined{
 if(!value||typeof value!=="object"||Array.isArray(value))return undefined;
 const prototype=Object.getPrototypeOf(value);if(prototype!==Object.prototype&&prototype!==null)return undefined;
 const out=new Map<string,unknown>();
 for(const key of Reflect.ownKeys(value)){
  if(typeof key!=="string"||keys&&!keys.includes(key))return undefined;
  const descriptor=Object.getOwnPropertyDescriptor(value,key);
  if(!descriptor||!("value" in descriptor))return undefined;
  out.set(key,descriptor.value);
 }
 return out;
}
/** Admit the optional hook option itself (a function or undefined). */
export function requireRichMentionRenderer(value:unknown):RichMentionRenderer|undefined{
 if(value!==undefined&&typeof value!=="function")throw new TypeError("mentionPresentation must be a function");
 return value as RichMentionRenderer|undefined;
}
interface Admitted {readonly text:string|undefined;readonly title:string|undefined;readonly classes:readonly string[];readonly data:readonly (readonly [string,string])[]}
/** Strictly admit one hook result into a fresh frozen copy of checked primitives, or `undefined`. */
function admit(value:unknown):Admitted|undefined{
 const fields=snapshot(value,["text","title","classes","data"]);if(!fields)return undefined;
 const text=fields.get("text"),title=fields.get("title"),classes=fields.get("classes"),data=fields.get("data");
 if(text!==undefined&&!isRichMentionLabel(text))return undefined;
 if(title!==undefined&&!isRichMentionLabel(title))return undefined;
 let tokens:string[]=[];
 if(classes!==undefined){
  if(!Array.isArray(classes))return undefined;
  const length=classes.length;if(typeof length!=="number"||length>8)return undefined;
  tokens=Array.from({length},(_,index)=>classes[index] as unknown) as string[];
  if(!tokens.every(token=>typeof token==="string"&&classToken.test(token)))return undefined;
 }
 let entries:[string,string][]=[];
 if(data!==undefined){
  const map=snapshot(data,undefined);if(!map||map.size>8)return undefined;
  entries=[...map].map(([key,entry])=>[key,entry as string]);
  if(!entries.every(([key,entry])=>dataKey.test(key)&&plainValue(entry)))return undefined;
 }
 return Object.freeze({text:text as string|undefined,title:title as string|undefined,classes:Object.freeze(tokens),data:Object.freeze(entries.map(entry=>Object.freeze(entry) as readonly [string,string]))});
}
/**
 * The same presentation without display text: the stored `@label` stays visible and readable.
 *
 * Used when a mention unit also carries a link. Rust admits an inline link over a whole mention
 * (snapping keeps it whole), and the link renders as an `<a>` inside the stored pieces. Display text
 * would put that focusable link inside the `aria-hidden` stored-text span, so a linked chip keeps its
 * other decorations (title, classes, host data) but never swaps its visible text.
 */
export function richMentionChipWithoutDisplay(presentation:RichMentionChipPresentation):RichMentionChipPresentation{
 if(presentation.display===undefined)return presentation;
 return Object.freeze({attributes:Object.freeze(presentation.attributes.filter(attribute=>attribute.name!==richMentionDisplayAttribute)),display:undefined});
}
/**
 * The chip presentation of one mention: the default attributes (`class`, `data-mention-kind`,
 * `data-mention-id`, V6 `data-mention-prefix`), then the sanitized host additions in a fixed order. Without a hook, or when
 * the hook throws or returns an invalid value, this is exactly the default chip.
 */
export function richMentionChipPresentation(mention:RichMention,renderer?:RichMentionRenderer):RichMentionChipPresentation{
 const base=mentionChipAttributes(mention);
 let custom:Admitted|undefined;
 if(renderer){try{custom=admit(renderer(Object.freeze({kind:mention.kind,id:mention.id,label:mention.label,...(mention.prefix!==undefined?{prefix:mention.prefix}:{})})));}catch{custom=undefined;}}
 if(!custom)return Object.freeze({attributes:base,display:undefined});
 const extra=[...new Set(custom.classes)].filter(token=>token!==richMentionClass);
 const attributes=base.map(attribute=>attribute.name==="class"&&extra.length?{name:"class",value:[attribute.value,...extra].join(" ")}:attribute);
 if(custom.text!==undefined)attributes.push({name:richMentionDisplayAttribute,value:custom.text});
 if(custom.title!==undefined)attributes.push({name:"title",value:custom.title});
 for(const [key,value] of [...custom.data].sort(([a],[b])=>a<b?-1:a>b?1:0))attributes.push({name:`data-mention-host-${key}`,value});
 if(!attributes.every(attribute=>isRichMentionChipAttributeName(attribute.name)))return Object.freeze({attributes:base,display:undefined});
 return Object.freeze({attributes:Object.freeze(attributes.map(attribute=>Object.freeze({...attribute}))),display:custom.text});
}

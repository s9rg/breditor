import {property,type ElementNode} from "./model.js";
/** Rich V4 marker styles by native code 1–5 and the rich V6 code 6 (CSS `list-style-type` keywords). */
export const listNumberStyles=["decimal","lower-alpha","upper-alpha","lower-roman","upper-roman","decimal-leading-zero"] as const;
/** The exact HTML `<ol type>` token for each native code 1–5; code 6 (`decimal-leading-zero`) has none
 * (CSS only), so it maps to `undefined`. */
export const listNumberHtmlTypes=["1","a","A","i","I",undefined] as const;
/** Rich V6 stored bullet markers by native code 1–3. */
export const bulletStyles=["disc","circle","square"] as const;
/** Validated admitted numbering of one ordered list; never arbitrary CSS or counter styles. */
export function listNumberingOf(node:ElementNode):{start:number;style:number|undefined;reversed:boolean;legal:boolean}|undefined{
 const style=property(node,"list-style"),reversed=property(node,"list-reversed"),legal=property(node,"list-legal");
 if(node.type!=="breditor/ordered-list"){if(style!==undefined||reversed!==undefined||legal!==undefined)throw new TypeError("List numbering belongs only to ordered lists");return undefined;}
 if(legal!==undefined&&legal!==true)throw new TypeError("Invalid admitted legal numbering");
 if(style!==undefined&&(typeof style!=="number"||!Number.isInteger(style)||style<1||style>6))throw new TypeError("Invalid admitted list numbering style");
 if(reversed!==undefined&&reversed!==true)throw new TypeError("Invalid admitted list reversal");
 const start=property(node,"start");if(typeof start!=="number"||!Number.isSafeInteger(start)||start<1)throw new TypeError("Invalid admitted list start");
 return {start,style,reversed:reversed===true,legal:legal===true};
}
/** Closed presentation of native semantics: HTML `start`, `type` and `reversed` on one `<ol>`.
 * Each list carries only its own values, so nested lists never inherit a marker style. */
export function applyListNumbering(element:HTMLElement,node:ElementNode):void{
 const value=listNumberingOf(node);if(!value)return;
 element.setAttribute("start",String(value.start));
 const type=value.style===undefined?undefined:listNumberHtmlTypes[value.style-1];
 if(type===undefined)element.removeAttribute("type");else element.setAttribute("type",type);
 // V6 `decimal-leading-zero` has no `type` token: CSSOM keeps it CSP-safe (no style attribute parse).
 element.style.listStyleType=value.style===6?"decimal-leading-zero":"";
 if(element.getAttribute("style")==="")element.removeAttribute("style");
 element.toggleAttribute("reversed",value.reversed);
}
/** A bullet list's stored rich V6 marker, or `undefined` for the derived depth cycle. */
export function bulletStyleOf(node:ElementNode):typeof bulletStyles[number]|undefined{
 const style=property(node,"bullet-style");
 if(style===undefined)return undefined;
 if(node.type!=="breditor/bullet-list")throw new TypeError("A bullet marker belongs only to bullet lists");
 if(typeof style!=="number"||!Number.isInteger(style)||style<1||style>3)throw new TypeError("Invalid admitted bullet marker");
 return bulletStyles[style-1]!;
}
/** A list item's explicit rich V6 ordinal, or `undefined` when it counts on from the previous item. */
export function listItemValueOf(node:ElementNode):number|undefined{
 const value=property(node,"list-item-value");
 if(value===undefined)return undefined;
 if(node.type!=="breditor/list-item")throw new TypeError("An explicit ordinal belongs only to list items");
 if(typeof value!=="number"||!Number.isSafeInteger(value)||value<1)throw new TypeError("Invalid admitted list item ordinal");
 return value;
}
/** Displayed ordinals of one ordered list's items (HTML `<ol start reversed>` and `<li value>`). */
export function displayedListOrdinals(list:ElementNode):number[]{
 const numbering=listNumberingOf(list);if(!numbering)return [];
 const step=numbering.reversed?-1:1;let next=numbering.start;
 return list.children.map(child=>{
  const own=child.kind==="element"&&child.type==="breditor/list-item"?listItemValueOf(child):undefined;
  const ordinal=own??next;next=ordinal+step;return ordinal;
 });
}
/** Default bullet markers by list nesting depth: disc, circle, square, then the cycle repeats (Word and
 * Google Docs cycle the same three, and DOCX export writes `•`, `◦`, `▪` per level). Rich V1–V4 store no
 * bullet marker style, so this is presentation derived from structure; a rich V6 stored marker
 * (`bulletStyleOf`) wins over it. */
export const bulletListMarkers=["disc","circle","square"] as const;
/** One default bullet marker (a CSS `list-style-type` keyword and HTML `<ul type>` token). */
export type BulletListMarker=typeof bulletListMarkers[number];
/** Default marker of a bullet list with `depth` ancestor lists (bullet, numbered or task). */
export function bulletListMarker(depth:number):BulletListMarker{
 if(!Number.isSafeInteger(depth)||depth<0)throw new TypeError("List depth must be a non-negative integer");
 return bulletListMarkers[depth%3]!;
}
/** The default marker written explicitly, or `undefined` where HTML's user-agent stylesheet already
 * draws it: disc, circle and square for depths 0–2. Browsers keep square below that while the cycle
 * continues, so it is explicit from depth 3 on, and output for shallower lists stays exactly as before. */
export function explicitBulletListMarker(depth:number):BulletListMarker|undefined{
 const marker=bulletListMarker(depth);return depth<3?undefined:marker;
}
/** Native list containers that each count as one nesting level for bullet markers. */
export function isListContainer(type:string):boolean{
 return type==="breditor/bullet-list"||type==="breditor/ordered-list"||type==="breditor/task-list";
}

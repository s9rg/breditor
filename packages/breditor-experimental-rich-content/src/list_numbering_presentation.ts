import {property,type ElementNode} from "./model.js";
/** Rich V4 marker styles by native code 1–5 (CSS `list-style-type` keywords). */
export const listNumberStyles=["decimal","lower-alpha","upper-alpha","lower-roman","upper-roman"] as const;
/** The exact HTML `<ol type>` token for each native code 1–5. */
export const listNumberHtmlTypes=["1","a","A","i","I"] as const;
/** Validated admitted numbering of one ordered list; never arbitrary CSS or counter styles. */
export function listNumberingOf(node:ElementNode):{start:number;style:number|undefined;reversed:boolean}|undefined{
 const style=property(node,"list-style"),reversed=property(node,"list-reversed");
 if(node.type!=="breditor/ordered-list"){if(style!==undefined||reversed!==undefined)throw new TypeError("List numbering belongs only to ordered lists");return undefined;}
 if(style!==undefined&&(typeof style!=="number"||!Number.isInteger(style)||style<1||style>5))throw new TypeError("Invalid admitted list numbering style");
 if(reversed!==undefined&&reversed!==true)throw new TypeError("Invalid admitted list reversal");
 const start=property(node,"start");if(typeof start!=="number"||!Number.isSafeInteger(start)||start<1)throw new TypeError("Invalid admitted list start");
 return {start,style,reversed:reversed===true};
}
/** Closed presentation of native semantics: HTML `start`, `type` and `reversed` on one `<ol>`.
 * Each list carries only its own values, so nested lists never inherit a marker style. */
export function applyListNumbering(element:HTMLElement,node:ElementNode):void{
 const value=listNumberingOf(node);if(!value)return;
 element.setAttribute("start",String(value.start));
 if(value.style===undefined)element.removeAttribute("type");else element.setAttribute("type",listNumberHtmlTypes[value.style-1]!);
 element.toggleAttribute("reversed",value.reversed);
}
/** Default bullet markers by list nesting depth: disc, circle, square, then the cycle repeats (Word and
 * Google Docs cycle the same three, and DOCX export writes `•`, `◦`, `▪` per level). Rich V1–V4 store no
 * bullet marker style, so this is presentation derived from structure, never document data. */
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

// Rich V6 HTML comments (docs/RICH_LANGUAGE_V6.md slice 16): presentation, the comment data law and owner-bound
// controls. Rust owns grammar, identities, the data law and history; this module only renders and forms intents.
// A block comment is an atomic, non-editable marker; an inline comment is the `breditor/html-comment-anchor`
// format on its anchor grapheme, rendered as an inert span recipe (never as markup).
import type {FormatLiteral,RichCoreEditor,RichSelectionPolicy} from "./core.js";
import {positionAfter,type ActionContext,type ToolbarControl} from "./actions.js";
import type {RichToolbarField} from "./toolbar_control_view.js";
import {id,type AstNode,type ElementNode} from "./model.js";
import type {RichUiLocale} from "./ui_locale.js";

/** Atomic, content-free block comment kind, admitted wherever a horizontal rule is. */
export const richHtmlCommentKind="breditor/html-comment";
/** Required comment data of a block comment and of an inline comment format. */
export const richHtmlCommentTextProperty="breditor/comment-text";
/** Inline comment format kind and its other two required properties (Rust `html_comment_anchor.rs`). */
export const richHtmlCommentAnchorFormat="breditor/html-comment-anchor";
export const richHtmlCommentIdProperty="breditor/comment-id";
export const richHtmlCommentPlacementProperty="breditor/comment-placement";
/** Class shared by the live and static block comment markers. */
export const richHtmlCommentClass="breditor-html-comment";
/** Comment data bound in UTF-8 bytes, identical to Rust `RICH_HTML_COMMENT_MAX_BYTES`. */
export const richHtmlCommentLimits=Object.freeze({textBytes:4096});
/** Separator of several comments at one inline spot (Rust `RICH_HTML_COMMENT_JOIN`). */
export const richHtmlCommentJoin="--><!--";

const encoder=new TextEncoder();
/**
 * The sealed V6 data law (Rust `is_valid_html_comment_text`): at most 4096 UTF-8 bytes; each part between joins
 * must not start with `>` or `->`, contain `<!--`, `-->` or `--!>`, end with `<!-`, or hold a control character
 * other than tab and line feed. Rust admission stays authoritative.
 */
export function isRichHtmlCommentText(value:unknown):value is string{
 if(typeof value!=="string"||encoder.encode(value).length>richHtmlCommentLimits.textBytes)return false;
 for(const part of value.split(richHtmlCommentJoin)){
  if(part.startsWith(">")||part.startsWith("->")||part.includes("<!--")||part.includes("-->")||part.includes("--!>")||part.endsWith("<!-"))return false;
  // eslint-disable-next-line no-control-regex
  if(/[\u0000-\u0008\u000b-\u001f\u007f]/u.test(part))return false;
 }
 return true;
}
export const isHtmlComment=(node:ElementNode|undefined):boolean=>node?.type===richHtmlCommentKind;
/** A block comment's stored data ("" when absent). */
export function htmlCommentText(node:ElementNode):string{
 const value=node.properties[richHtmlCommentTextProperty];return typeof value==="string"?value:"";
}
/** The data of one admitted inline comment literal, or undefined for any other literal. */
export function htmlCommentAnchorText(format:FormatLiteral):string|undefined{
 const value=format.type===richHtmlCommentAnchorFormat?format.properties[richHtmlCommentTextProperty]:undefined;
 return typeof value==="string"?value:undefined;
}
/** Class of the inert span around an inline comment's anchor (live and static). */
export const richHtmlCommentAnchorClass="breditor-html-comment-anchor";
/** Whether a run carries an inline comment (it renders inside `<span class="breditor-html-comment-anchor">`). */
export function hasHtmlCommentAnchor(formats:readonly FormatLiteral[]):boolean{return formats.some(format=>format.type===richHtmlCommentAnchorFormat);}
/**
 * The structural span around an inline comment's anchor grapheme. It is not a recipe (the format has data no
 * attribute policy renders) and never shows the data as markup.
 */
export function wrapHtmlCommentAnchor(document:Document,content:Node):HTMLElement{
 const span=document.createElement("span");span.className=richHtmlCommentAnchorClass;span.dataset["richFormat"]=richHtmlCommentAnchorFormat;span.append(content);return span;
}
/**
 * Live, non-editable block comment: a node-selectable marker that shows `<!-- data -->` as text (never parsed),
 * labelled for assistive technology.
 */
export function createHtmlCommentElement(document:Document,node:ElementNode,label:string):HTMLElement{
 const block=id(node),element=document.createElement("div");
 element.className=richHtmlCommentClass;element.dataset["richBlock"]=block;element.dataset["richHtmlComment"]=block;element.dataset["selectNode"]=block;
 element.setAttribute("contenteditable","false");element.setAttribute("role","note");element.setAttribute("aria-label",label);
 element.textContent=`<!--${htmlCommentText(node)}-->`;
 return element;
}
/** Inline comment identities in document order (one per anchored run). */
function inlineCommentIds(root:AstNode):string[]{
 const ids:string[]=[],stack:AstNode[]=[root];
 while(stack.length){
  const node=stack.pop()!;
  if(node.kind==="text"){for(const format of node.formats){const value=format.type===richHtmlCommentAnchorFormat?format.properties[richHtmlCommentIdProperty]:undefined;if(typeof value==="string")ids.push(value);}continue;}
  for(let index=node.children.length-1;index>=0;index--)stack.push(node.children[index]!);
 }
 return ids;
}
/** How many inline comments `before` has that `after` no longer has (an edit that keeps the identity keeps it). */
export function removedInlineHtmlComments(before:ElementNode,after:ElementNode):number{
 if(before===after)return 0;
 const old=inlineCommentIds(before);if(!old.length)return 0;
 const remaining=new Map<string,number>();for(const value of inlineCommentIds(after))remaining.set(value,(remaining.get(value)??0)+1);
 let removed=0;for(const value of old){const count=remaining.get(value)??0;if(count>0)remaining.set(value,count-1);else removed++;}
 return removed;
}
/** The polite status message for a local edit that removed inline comments with their anchors, or `undefined`. */
export function htmlCommentRemovalMessage(before:ElementNode,after:ElementNode,ui:RichUiLocale):string|undefined{
 const removed=removedInlineHtmlComments(before,after);
 return removed===0?undefined:removed===1?ui.text("htmlCommentDeleted"):ui.text("htmlCommentsDeleted",{count:String(removed)});
}
export const richHtmlCommentStyles=`:is([data-breditor-rich],[data-breditor-shared]) .${richHtmlCommentClass}{margin:8px 0;padding:2px 8px;font-family:ui-monospace,monospace;font-size:.85em;color:GrayText;border:1px dashed #94a3b8;white-space:pre-wrap;overflow-wrap:anywhere;cursor:default;user-select:none;-webkit-user-select:none}`+
 `:is([data-breditor-rich],[data-breditor-shared]) .${richHtmlCommentAnchorClass}{text-decoration:underline dotted #94a3b8}`+
 // A compact generated marker; it is not document text, so the caret, copy and search never see it.
 `:is([data-breditor-rich],[data-breditor-shared]) .${richHtmlCommentAnchorClass}::after{content:"<!---->";font:600 .6em ui-monospace,monospace;color:GrayText;vertical-align:super;margin-inline-start:1px}`;

type CommentOwner={richLanguageVersion?():number;supportsHtmlComments?():boolean};
const textField:RichToolbarField={id:"text",label:"Comment",type:"text",maxLength:richHtmlCommentLimits.textBytes};
/** The node-selected block comment of `c`, if any. */
export function selectedHtmlComment<P extends RichSelectionPolicy>(c:ActionContext<P>):ElementNode|undefined{
 const s=c.model.view.selection,node=s?.kind==="node"?c.model.nodes.get(s.block):undefined;
 return node?.kind==="element"&&isHtmlComment(node)?node:undefined;
}
/**
 * V6 controls: **HTML comment** inserts one block comment after the block holding the selection, in the same flow
 * (like Horizontal rule); **Edit HTML comment** replaces a node-selected comment's data. Each is one Undo step.
 * Moving and removing a comment are ordinary block commands. Data outside the law is refused before dispatch.
 */
export function htmlCommentToolbarControls<P extends RichSelectionPolicy>(core:RichCoreEditor<P>&CommentOwner):readonly ToolbarControl<P>[]{
 if(core.richLanguageVersion?.()!==6||core.supportsHtmlComments?.()!==true)return Object.freeze([]);
 const bound=(c:ActionContext<P>):void=>{if(c.core!==core)throw Error("HTML comment control belongs to a different Rust owner");};
 const data=(fields:Readonly<Record<string,string>>):string=>{const text=fields["text"]??"";if(!isRichHtmlCommentText(text))throw new TypeError("Comment text cannot contain -->, <!-- or control characters");return text;};
 return Object.freeze([
  {id:"html-comment",label:"HTML comment",owner:core,fields:Object.freeze([textField]),
   enabled:c=>{const s=c.model.view.selection;return s!==null&&s?.kind!=="document";},
   command:(c,_value,fields={})=>{bound(c);return {kind:"insertHtmlComment",data:{position:positionAfter(c),block:c.allocate("comment"),text:data(fields)}};}},
  {id:"edit-html-comment",label:"Edit HTML comment",owner:core,fields:Object.freeze([textField]),
   enabled:c=>selectedHtmlComment(c)!==undefined,
   read:c=>{const node=selectedHtmlComment(c);return node?{kind:"uniform",values:{text:htmlCommentText(node)}}:{kind:"unavailable"};},
   command:(c,_value,fields={})=>{bound(c);const node=selectedHtmlComment(c);if(!node)throw new TypeError("Select an HTML comment first");return {kind:"setHtmlCommentText",data:{block:id(node),text:data(fields)}};}},
 ] satisfies ToolbarControl<P>[]);
}

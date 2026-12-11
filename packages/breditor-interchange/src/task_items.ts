/**
 * Task-item (checklist) recognition for HTML import: the checkbox evidence GitHub, Notion and Google Docs
 * write into clipboard HTML. Every function here is pure; the converter decides what to consume.
 * See docs/RICH_INTERCHANGE.md "Task items from GitHub, Notion and Google Docs".
 */
import {attribute,isElement,plainText,type HtmlElement,type HtmlNode} from "./html_tree.js";
import type {Element,Node} from "./wire.js";

const space=/^[\t\n\f\r ]*$/;
export function classTokens(node:HtmlElement):string[]{return(attribute(node,"class")??"").split(/[\t\n\f\r ]+/).filter(Boolean);}
/** A checkbox glyph that is an item's marker: `☐` unchecked, `☑`/`☒` checked, then optional (no-break) spaces. */
const glyphPrefix=/^[\t\n\f\r  ]*([☐☑☒])[\t\n\f\r  ]*/u;
/** Notion's clipboard HTML task marker: `<li>[ ]  text` open, `[x]` checked, then at least one (no-break) space. */
const bracketPrefix=/^[\t\n\f\r \u00a0]*\[([ xX])\][\t\n\f\r \u00a0]+(?=\S)/u;
/** Where the checked state of one item came from. `struck` producers draw a checked item's text struck through. */
export type TaskSource="input"|"notion"|"docs-role"|"docs-image"|"glyph"|"bracket";
export interface TaskMarker {
  readonly checked:boolean;
  readonly source:TaskSource;
  /** Marker elements the item's content must skip silently (checkbox input/image/div, GitHub drag handle). */
  readonly consumed:readonly HtmlElement[];
  /** A leading glyph marker: the text node and the length of the glyph prefix to drop. */
  readonly glyph?:{readonly node:HtmlNode;readonly length:number};
  /** The producer draws checked items struck through (Notion box, Docs checkbox image, glyph), so a strike over
   * the whole leading paragraph of a checked item is presentation (`unstrikeChecked`). */
  readonly struck:boolean;
}
type Lead={readonly node:HtmlElement;readonly checked:boolean;readonly source:"input"|"notion"|"docs-image"}|{readonly node:HtmlNode;readonly checked:boolean;readonly source:"glyph";readonly length:number}|{readonly node:HtmlNode;readonly checked:boolean;readonly source:"bracket";readonly length:number};
/** GitHub's task-list drag handle: a `span.handle` holding only an SVG icon (no text). */
function dragHandle(node:HtmlElement):boolean{return node.tagName==="span"&&classTokens(node).includes("handle")&&space.test(plainText(node))&&node.childNodes.every(n=>!isElement(n)||n.tagName==="svg");}
/** Notion's exported/copied to-do box: `<div class="checkbox checkbox-on|checkbox-off"></div>`. */
function notionBox(node:HtmlElement):boolean|undefined{
  if(node.tagName!=="div"||!space.test(plainText(node)))return undefined;
  const classes=classTokens(node);if(!classes.includes("checkbox"))return undefined;
  return classes.includes("checkbox-on")?true:classes.includes("checkbox-off")?false:undefined;
}
/** Google Docs' checklist box image (`aria-roledescription="checkbox"`); its `alt` names the state. */
function docsBox(node:HtmlElement):boolean|null|undefined{
  if(node.tagName!=="img"||attribute(node,"aria-roledescription")?.trim().toLowerCase()!=="checkbox")return undefined;
  const alt=attribute(node,"alt")?.trim().toLowerCase();return alt==="checked"?true:alt==="unchecked"?false:null;
}
/**
 * The first content of an item, descending only into a leading `<p>`/`<span>`/`<h1>`–`<h6>` (as GitHub's loose
 * items and Docs' paragraphs wrap it). Whitespace and GitHub drag handles are skipped.
 */
function lead(node:HtmlElement,skipped:HtmlElement[]):Lead|undefined {
  for(const child of node.childNodes){
    if(!isElement(child)){
      const value=plainText(child);if(space.test(value))continue;
      const match=glyphPrefix.exec(value);if(match)return{node:child,checked:match[1]!=="☐",source:"glyph",length:match[0].length};
      const bracket=bracketPrefix.exec(value);return bracket?{node:child,checked:bracket[1]!==" ",source:"bracket",length:bracket[0].length}:undefined;
    }
    if(child.tagName==="input")return attribute(child,"type")?.trim().toLowerCase()==="checkbox"?{node:child,checked:attribute(child,"checked")!==undefined,source:"input"}:undefined;
    const notion=notionBox(child);if(notion!==undefined)return{node:child,checked:notion,source:"notion"};
    const docs=docsBox(child);if(docs!==undefined)return docs===null?undefined:{node:child,checked:docs,source:"docs-image"};
    if(dragHandle(child)){skipped.push(child);continue;}
    // Headings: Breditor's Markdown export places a heading-led task item's checkbox inside the heading.
    if(child.tagName==="p"||child.tagName==="span"||/^h[1-6]$/.test(child.tagName))return lead(child,skipped);
    return undefined;
  }
  return undefined;
}
/** The first content of a Docs role item when it is an image with an `aria-roledescription` (the checkbox box). */
function docsRoleImage(li:HtmlElement):HtmlElement|undefined {
  for(const child of li.childNodes){
    if(!isElement(child)){if(space.test(plainText(child)))continue;return undefined;}
    return child.tagName==="img"&&attribute(child,"aria-roledescription")!==undefined?child:undefined;
  }
  return undefined;
}
/** Google Docs checklist item: `<li role="checkbox" aria-checked="true|false">`. */
export function docsChecklistItem(li:HtmlElement):boolean|undefined {
  if(attribute(li,"role")?.trim().toLowerCase()!=="checkbox")return undefined;
  const state=attribute(li,"aria-checked")?.trim().toLowerCase();return state==="true"?true:state==="false"?false:undefined;
}
/**
 * The task evidence of one `<li>`, or undefined for an ordinary item. Recognized, in order:
 * Google Docs `role="checkbox"` + `aria-checked` items, but only with Docs' checklist evidence (a leading
 * checkbox image, or no list marker of their own); a leading `<input type="checkbox">` (GitHub, Breditor,
 * Markdown); Notion's `div.checkbox.checkbox-on|off`; Docs' checkbox image; and, only when the item draws no
 * list marker of its own (`markerNone`: `list-style-type: none`), a leading `☐`/`☑`/`☒` glyph; and, in Notion's
 * clipboard only (`notionClipboard`), a leading `[ ]`/`[x]` bracket. A glyph in an
 * item with a visible bullet or number is ordinary text, and `role="checkbox"` alone (a settings list) is not a task.
 */
export function taskMarker(li:HtmlElement,markerNone:boolean,notionClipboard=false):TaskMarker|undefined {
  const skipped:HtmlElement[]=[],first=lead(li,skipped),role=docsChecklistItem(li);
  // Docs localizes the box image's `alt` and `aria-roledescription` ("checked", "установлен"), so inside a
  // role item the leading image that carries an `aria-roledescription` is the box whatever its words say.
  const box=first?.source==="docs-image"?first.node as HtmlElement:role!==undefined?docsRoleImage(li):undefined;
  // Only the checkbox image proves Docs' checked-state strike; a marker-less role item keeps its strike.
  if(role!==undefined&&(box||markerNone))return{checked:role,source:"docs-role",consumed:box?[...skipped,box]:skipped,struck:box!==undefined};
  if(!first)return undefined;
  // Notion's clipboard writes a to-do as a bullet whose text starts `[ ]`/`[x]`; the bracket is the marker. Only
  // in Notion's clipboard (`notionClipboard`): elsewhere, such as Breditor's own HTML export of a bullet whose text
  // starts with brackets, it is ordinary text.
  if(first.source==="bracket")return notionClipboard?{checked:first.checked,source:"bracket",consumed:skipped,glyph:{node:first.node,length:first.length},struck:false}:undefined;
  if(first.source==="glyph")return markerNone?{checked:first.checked,source:"glyph",consumed:skipped,glyph:{node:first.node,length:first.length},struck:true}:undefined;
  return{checked:first.checked,source:first.source,consumed:[...skipped,first.node],struck:first.source!=="input"};
}
/**
 * Remove the producer's checked-state strike: only when every text run of the item's leading paragraph is
 * struck (a partly struck item keeps its authored strike). Runs that become identical are merged.
 */
export function unstrikeChecked(block:Element|undefined):void {
  if(!block||block.type!=="breditor/paragraph"&&block.type!=="breditor/heading")return;
  const strike="breditor-inline/strike",runs=block.children.filter(n=>n.kind==="text");
  if(!runs.length||!runs.every(run=>run.kind==="text"&&run.formats.some(f=>f.type===strike)))return;
  const merged:Node[]=[];
  for(const node of block.children){
    if(node.kind==="text")node.formats=node.formats.filter(f=>f.type!==strike);
    const last=merged.at(-1);
    if(node.kind==="text"&&last?.kind==="text"&&JSON.stringify(last.formats)===JSON.stringify(node.formats))last.text+=node.text;else merged.push(node);
  }
  block.children=merged;
}
/** GitHub hovercard/analytics metadata on issue, pull request, commit and mention links. The link is kept. */
const githubLinkClasses:ReadonlySet<string>=new Set(["issue-link","user-mention","team-mention","commit-link"]);
const githubLinkAttributes:ReadonlySet<string>=new Set(["data-hovercard-type","data-hovercard-url","data-id","data-error-text","data-permission-text","data-url","data-octo-click","data-octo-dimensions"]);
export function githubLinkMetadata(node:HtmlElement,name:string):boolean{return node.tagName==="a"&&githubLinkAttributes.has(name)&&classTokens(node).some(c=>githubLinkClasses.has(c));}
/** Notion page DOM (`div.notion-selectable.notion-to_do-block`): the block itself, as rendered in a page. */
export function notionTodoBlock(node:HtmlElement):boolean{return node.tagName==="div"&&classTokens(node).includes("notion-to_do-block");}
export function notionBlock(node:HtmlElement):boolean{return node.tagName==="div"&&classTokens(node).includes("notion-selectable");}
/** Elements that are content even without text (a layout wrapper holding none of them, and no text, is chrome). */
const contentElements:ReadonlySet<string>=new Set(["img","picture","table","hr","video","audio","iframe","object","embed","canvas","input","select","textarea","math"]);
export function notionLeaf(node:HtmlElement):boolean{return attribute(node,"data-content-editable-leaf")==="true";}
/** The state of a Notion page-DOM checkbox element, or undefined when this element is not one. */
function notionCheckbox(node:HtmlElement):boolean|undefined {
  if(attribute(node,"role")?.trim().toLowerCase()==="checkbox"){const state=attribute(node,"aria-checked")?.trim().toLowerCase();if(state==="true"||state==="false")return state==="true";}
  return notionBox(node);
}
function holdsContent(node:HtmlElement):boolean{return!space.test(plainText(node))||node.childNodes.some(n=>isElement(n)&&(contentElements.has(n.tagName)||holdsContent(n)));}
function holdsStructure(node:HtmlElement):boolean{return node.childNodes.some(n=>isElement(n)&&(notionBlock(n)||notionLeaf(n)||notionCheckbox(n)!==undefined||holdsStructure(n)));}
export interface NotionTodoParts {
  /** The checkbox state; undefined when the block has no checkbox evidence (then it is not converted as a task). */
  readonly checked:boolean|undefined;
  /** The first text leaf (`data-content-editable-leaf`): the task's text. */
  readonly leaf:HtmlElement|undefined;
  /** Everything after the leaf that is not chrome, in document order: further text leaves, child blocks and any
   * other content (text, images, tables…), converted in order as the task's body. */
  readonly rest:readonly HtmlNode[];
}
/**
 * The parts of one Notion page-DOM to-do block (`div.notion-to_do-block`). Chrome is only what holds no text and
 * no content element: layout wrappers (walked through), the checkbox and its SVG. Every other node is kept in
 * `rest`, so nothing beyond the first leaf is dropped.
 */
export function notionTodoParts(node:HtmlElement):NotionTodoParts {
  let leaf:HtmlElement|undefined,checked:boolean|undefined;const rest:HtmlNode[]=[];
  const scan=(parent:HtmlElement)=>{for(const child of parent.childNodes){
    if(!isElement(child)){if(!space.test(plainText(child)))rest.push(child);continue;}
    if(notionBlock(child)){rest.push(child);continue;}
    if(notionLeaf(child)){if(leaf)rest.push(child);else leaf=child;continue;}
    const box=checked===undefined?notionCheckbox(child):undefined;
    if(box!==undefined&&!holdsContent(child)){checked=box;continue;}
    if(holdsStructure(child)){scan(child);continue;}
    if(contentElements.has(child.tagName)||holdsContent(child))rest.push(child);
  }};
  scan(node);return{checked,leaf,rest};
}
/** Notion's clipboard HTML: it ends with a top-level `<!-- notionvc: <uuid> -->` comment. */
export function notionClipboardSource(nodes:readonly HtmlNode[]):boolean {
  const comment=(n:HtmlNode)=>n.nodeName==="#comment"&&/^\s*notionvc:\s*[0-9a-f-]+\s*$/i.test((n as unknown as {data:string}).data);
  // The fragment parser may place it under <html>/<body> when the payload carries them.
  const scan=(list:readonly HtmlNode[],depth:number):boolean=>list.some(n=>comment(n)||depth<2&&isElement(n)&&(n.tagName==="html"||n.tagName==="body")&&scan(n.childNodes,depth+1));
  return scan(nodes,0);
}

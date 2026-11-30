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
/** Where the checked state of one item came from. `struck` producers draw a checked item's text struck through. */
export type TaskSource="input"|"notion"|"docs-role"|"docs-image"|"glyph";
export interface TaskMarker {
  readonly checked:boolean;
  readonly source:TaskSource;
  /** Marker elements the item's content must skip silently (checkbox input/image/div, GitHub drag handle). */
  readonly consumed:readonly HtmlElement[];
  /** A leading glyph marker: the text node and the length of the glyph prefix to drop. */
  readonly glyph?:{readonly node:HtmlNode;readonly length:number};
}
type Lead={readonly node:HtmlElement;readonly checked:boolean;readonly source:"input"|"notion"|"docs-image"}|{readonly node:HtmlNode;readonly checked:boolean;readonly source:"glyph";readonly length:number};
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
      const match=glyphPrefix.exec(value);return match?{node:child,checked:match[1]!=="☐",source:"glyph",length:match[0].length}:undefined;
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
/** Google Docs checklist item: `<li role="checkbox" aria-checked="true|false">`. */
export function docsChecklistItem(li:HtmlElement):boolean|undefined {
  if(attribute(li,"role")?.trim().toLowerCase()!=="checkbox")return undefined;
  const state=attribute(li,"aria-checked")?.trim().toLowerCase();return state==="true"?true:state==="false"?false:undefined;
}
/**
 * The task evidence of one `<li>`, or undefined for an ordinary item. Recognized, in order:
 * Google Docs `role="checkbox"` + `aria-checked` items; a leading `<input type="checkbox">` (GitHub, Breditor,
 * Markdown); Notion's `div.checkbox.checkbox-on|off`; Docs' checkbox image; and, only when the item draws no
 * list marker of its own (`markerNone`: `list-style-type: none`), a leading `☐`/`☑`/`☒` glyph. A glyph in an
 * item with a visible bullet or number is ordinary text.
 */
export function taskMarker(li:HtmlElement,markerNone:boolean):TaskMarker|undefined {
  const skipped:HtmlElement[]=[],first=lead(li,skipped),role=docsChecklistItem(li);
  if(role!==undefined)return{checked:role,source:"docs-role",consumed:first?.source==="docs-image"?[...skipped,first.node as HtmlElement]:skipped};
  if(!first)return undefined;
  if(first.source==="glyph")return markerNone?{checked:first.checked,source:"glyph",consumed:skipped,glyph:{node:first.node,length:first.length}}:undefined;
  return{checked:first.checked,source:first.source,consumed:[...skipped,first.node]};
}
/**
 * Producers that draw a checked item's text struck through as checked-state presentation (Google Docs,
 * Notion, glyph checklists). Breditor renders the checked state itself, so that strike is not content.
 */
export function strikesChecked(source:TaskSource):boolean{return source!=="input";}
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
/**
 * Inline task metadata Breditor cannot store on a task item: Notion date/reminder mentions (`<time>`),
 * Notion person mentions (`span.user`) and Notion page-DOM mention tokens. Their text is kept and reported
 * as `task-metadata`.
 */
export function taskMetadata(node:HtmlElement):boolean {
  if(node.tagName==="time")return true;
  const classes=classTokens(node);return node.tagName==="span"&&(classes.includes("user")||classes.includes("notion-text-mention-token"));
}
/** GitHub hovercard/analytics metadata on issue, pull request, commit and mention links. The link is kept. */
const githubLinkClasses:ReadonlySet<string>=new Set(["issue-link","user-mention","team-mention","commit-link"]);
const githubLinkAttributes:ReadonlySet<string>=new Set(["data-hovercard-type","data-hovercard-url","data-id","data-error-text","data-permission-text","data-url","data-octo-click","data-octo-dimensions"]);
export function githubLinkMetadata(node:HtmlElement,name:string):boolean{return node.tagName==="a"&&githubLinkAttributes.has(name)&&classTokens(node).some(c=>githubLinkClasses.has(c));}
/** Notion page DOM (`div.notion-selectable.notion-to_do-block`): the block itself, as rendered in a page. */
export function notionTodoBlock(node:HtmlElement):boolean{return node.tagName==="div"&&classTokens(node).includes("notion-to_do-block");}
export function notionBlock(node:HtmlElement):boolean{return node.tagName==="div"&&classTokens(node).includes("notion-selectable");}
/**
 * The parts of one Notion page-DOM block: its text leaf (`data-content-editable-leaf`), its checkbox state
 * (`role="checkbox"` + `aria-checked`, or the older `div.checkbox-on`) and its child blocks (the outermost
 * nested `notion-selectable` blocks). Everything else is editor chrome.
 */
export function notionBlockParts(node:HtmlElement):{leaf:HtmlElement|undefined;checked:boolean;children:HtmlElement[]} {
  let leaf:HtmlElement|undefined,checked:boolean|undefined;const children:HtmlElement[]=[];
  const scan=(parent:HtmlElement)=>{for(const child of parent.childNodes){
    if(!isElement(child))continue;
    if(notionBlock(child)){children.push(child);continue;}
    if(!leaf&&attribute(child,"data-content-editable-leaf")==="true"){leaf=child;continue;}
    if(checked===undefined){
      if(attribute(child,"role")?.trim().toLowerCase()==="checkbox"){const state=attribute(child,"aria-checked")?.trim().toLowerCase();if(state==="true"||state==="false"){checked=state==="true";continue;}}
      const box=notionBox(child);if(box!==undefined){checked=box;continue;}
    }
    scan(child);
  }};
  scan(node);return{leaf,checked:checked===true,children};
}

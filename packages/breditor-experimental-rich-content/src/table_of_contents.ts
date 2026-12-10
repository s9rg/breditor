// Rich V6 contents block (docs/RICH_LANGUAGE_V6.md slice 11): derived entries, presentation and an owner-bound
// insert control. Rust owns grammar (document root only), identities and history; the entries are never stored,
// so this module derives them from the current headings and never edits the document.
import type {RichCoreEditor,RichSelectionPolicy} from "./core.js";
import type {ActionContext,ToolbarControl} from "./actions.js";
import type {RichToolbarField} from "./toolbar_control_view.js";
import {id,type AstNode,type ElementNode,type RichPresentationModel} from "./model.js";
import {pageBreakPosition,rootBlockOfSelection} from "./page_break.js";

/** Atomic, content-free contents-block kind. Admitted only as a direct child of the document root. */
export const richTableOfContentsKind="breditor/table-of-contents";
/** Optional deepest listed heading level, 1–6 (Rust `table_of_contents.rs`). */
export const richTableOfContentsMaxLevelProperty="breditor/max-level";
/** Class shared by the live and static contents blocks. */
export const richTableOfContentsClass="breditor-table-of-contents";
/** Entry bound and label bytes, identical to Rust `RICH_TABLE_OF_CONTENTS_MAX_ENTRIES` / `_LABEL_BYTES`. */
export const richTableOfContentsLimits=Object.freeze({entries:1024,labelBytes:256});

export interface RichTableOfContentsEntry {readonly block:string;readonly level:number;readonly text:string}

export const isTableOfContents=(node:ElementNode|undefined):boolean=>node?.type===richTableOfContentsKind;
/** The stored `max-level` (undefined when absent or outside 1–6). */
export function tableOfContentsMaxLevel(node:ElementNode):number|undefined{
 const value=node.properties[richTableOfContentsMaxLevelProperty];
 return typeof value==="number"&&Number.isInteger(value)&&value>=1&&value<=6?value:undefined;
}
const encoder=new TextEncoder();
/** A heading's direct text with line breaks as spaces, cut on a character boundary to 256 UTF-8 bytes. */
function label(node:ElementNode):string{
 let text="",bytes=0;
 for(const child of node.children){
  if(child.kind!=="text")continue;
  for(const character of child.text){
   const size=encoder.encode(character).length;if(bytes+size>richTableOfContentsLimits.labelBytes)return text;
   text+=character==="\n"?" ":character;bytes+=size;
  }
 }
 return text;
}
/**
 * The derived entries of a contents block (Rust `table_of_contents_entries`): every heading of `root` in reading
 * order up to `maxLevel` (6 when undefined), at most 1024. The document title is not a heading.
 */
export function tableOfContentsEntries(root:AstNode,maxLevel?:number):readonly RichTableOfContentsEntry[]{
 const limit=maxLevel??6,entries:RichTableOfContentsEntry[]=[],stack:AstNode[]=[root];
 while(stack.length){
  const node=stack.pop()!;if(node.kind!=="element")continue;
  if(node.type==="breditor/heading"){
   const level=node.properties["breditor/level"],block=node.properties["breditor/block-id"];
   if(typeof level==="number"&&level<=limit&&typeof block==="string"){
    if(entries.length===richTableOfContentsLimits.entries)break;
    entries.push(Object.freeze({block,level,text:label(node)}));
   }
   continue;
  }
  for(let index=node.children.length-1;index>=0;index--)stack.push(node.children[index]!);
 }
 return Object.freeze(entries);
}
/**
 * Live, non-editable contents block: a labelled `nav` whose list links each heading. Activating an entry selects
 * the heading and scrolls to it (no authoring). Clicking elsewhere on the block selects the node.
 */
export function createTableOfContentsElement(document:Document,node:ElementNode,root:AstNode,labels:{readonly label:string;readonly empty:string}):HTMLElement{
 const block=id(node),nav=document.createElement("nav");
 nav.className=richTableOfContentsClass;nav.dataset["richBlock"]=block;nav.dataset["richTableOfContents"]=block;nav.dataset["selectNode"]=block;
 nav.setAttribute("aria-label",labels.label);nav.setAttribute("contenteditable","false");
 const entries=tableOfContentsEntries(root,tableOfContentsMaxLevel(node));
 if(!entries.length){const empty=document.createElement("p");empty.className=`${richTableOfContentsClass}-empty`;empty.textContent=labels.empty;nav.append(empty);return nav;}
 const list=document.createElement("ol");
 for(const entry of entries){
  const item=document.createElement("li"),link=document.createElement("a");
  item.dataset["level"]=String(entry.level);link.href="#";link.tabIndex=-1;link.id=`breditor-toc-${block}-${list.childElementCount}`;link.dataset["richTocTarget"]=entry.block;link.textContent=entry.text;
  item.append(link);list.append(item);
 }
 nav.append(list);return nav;
}
export const richTableOfContentsStyles=`[data-breditor-rich] .${richTableOfContentsClass},[data-breditor-shared] .${richTableOfContentsClass}{margin:12px 0;padding:8px 12px;border-inline-start:3px solid #94a3b8;cursor:default;user-select:none;-webkit-user-select:none}`+
 `:is([data-breditor-rich],[data-breditor-shared]) .${richTableOfContentsClass} ol{list-style:none;margin:0;padding:0}`+
 [2,3,4,5,6].map(level=>`:is([data-breditor-rich],[data-breditor-shared]) .${richTableOfContentsClass} li[data-level="${level}"]{padding-inline-start:${(level-1)*1.25}em}`).join("")+
 `:is([data-breditor-rich],[data-breditor-shared]) .${richTableOfContentsClass}-empty{margin:0;color:GrayText}`+
 `:is([data-breditor-rich],[data-breditor-shared]) .${richTableOfContentsClass} a[data-active]{outline:2px solid Highlight;outline-offset:2px}`;

type ContentsOwner={richLanguageVersion?():number;supportsTableOfContents?():boolean};
/**
 * V6 control **Contents**: inserts one contents block after the document-root block that holds the selection (like
 * Page break), with an optional deepest listed level (default: all levels), as one Undo step. Moving and removing it
 * are ordinary block commands (drag, Alt+Shift+arrows, node deletion).
 */
export function tableOfContentsToolbarControls<P extends RichSelectionPolicy>(core:RichCoreEditor<P>&ContentsOwner):readonly ToolbarControl<P>[]{
 if(core.richLanguageVersion?.()!==6||core.supportsTableOfContents?.()!==true)return Object.freeze([]);
 const bound=(c:ActionContext<P>):void=>{if(c.core!==core)throw Error("Contents control belongs to a different Rust owner");};
 const field:RichToolbarField={id:"level",label:"Deepest heading level",type:"select",options:[{value:"all",label:"All levels"},...[1,2,3,4,5,6].map(level=>({value:String(level),label:`Level ${level}`}))]};
 return Object.freeze([
  {id:"table-of-contents",label:"Contents",owner:core,fields:Object.freeze([field]),
   enabled:c=>{const s=c.model.view.selection;return s!==null&&s?.kind!=="document"&&rootBlockOfSelection(c.model)!==undefined;},
   command:(c,_value,fields={})=>{bound(c);const raw=fields["level"]??"all",level=raw==="all"?undefined:Number(raw);
    if(level!==undefined&&!(Number.isInteger(level)&&level>=1&&level<=6))throw new TypeError("Unknown contents level");
    return {kind:"insertTableOfContents",data:{position:pageBreakPosition(c.model),block:c.allocate("contents"),...(level===undefined?{}:{maxLevel:level})}};}},
 ] satisfies ToolbarControl<P>[]);
}
/** Read-only: whether `model` contains a contents block (used by navigation and editing aids). */
export function hasTableOfContents(model:RichPresentationModel):boolean{return [...model.nodes.values()].some(isTableOfContents);}
/**
 * Keyboard path to the entries (capture `keydown` on the surface, which keeps focus: engines differ on focusing a
 * link inside an editing host). Enter on a node-selected contents block makes its first entry active
 * (`data-active`, and the surface's `aria-activedescendant`); ArrowDown/ArrowUp/Home/End move the active entry,
 * Enter follows it and Escape leaves the entries. Returns true when the key was handled.
 */
export function contentsKey(surface:HTMLElement,event:KeyboardEvent,selectedNode:string|undefined):boolean{
 if(selectedNode===undefined||event.altKey||event.ctrlKey||event.metaKey)return false;
 const nav=[...surface.querySelectorAll<HTMLElement>("[data-rich-table-of-contents]")].find(element=>element.dataset["richTableOfContents"]===selectedNode);
 const links=nav?[...nav.querySelectorAll<HTMLAnchorElement>("a[data-rich-toc-target]")]:[];
 if(!nav||!links.length)return false;
 const current=links.findIndex(link=>link.hasAttribute("data-active"));
 const activate=(index:number):void=>{
  for(const link of links)link.removeAttribute("data-active");
  const link=links[index]!;link.setAttribute("data-active","");link.scrollIntoView({block:"nearest"});
  surface.setAttribute("aria-activedescendant",link.id);
 };
 if(current<0){
  if(event.key!=="Enter"||event.shiftKey)return false;
  event.preventDefault();activate(0);return true;
 }
 const next=event.key==="ArrowDown"?Math.min(current+1,links.length-1):event.key==="ArrowUp"?Math.max(current-1,0):event.key==="Home"?0:event.key==="End"?links.length-1:undefined;
 if(next!==undefined){event.preventDefault();activate(next);return true;}
 if(event.key==="Enter"){event.preventDefault();surface.removeAttribute("aria-activedescendant");links[current]!.click();return true;}
 if(event.key==="Escape"){event.preventDefault();links[current]!.removeAttribute("data-active");surface.removeAttribute("aria-activedescendant");return true;}
 return false;
}
/** The heading an activated contents entry targets, or undefined when `event` is not on an entry of `surface`. */
export function contentsTarget(surface:HTMLElement,event:Event):string|undefined{
 const target=event.target,link=target instanceof Element?target.closest<HTMLElement>("a[data-rich-toc-target]"):null;
 return link&&surface.contains(link)?link.dataset["richTocTarget"]:undefined;
}

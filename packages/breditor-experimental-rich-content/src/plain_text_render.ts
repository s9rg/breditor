import type {FormatLiteral} from "./core.js";
import {modelChange} from "./model_change.js";
import type {ElementNode,RichPresentationModel,TextNode} from "./model.js";
import type {RenderOptions} from "./render.js";
import {richMentionFormat} from "./mention.js";
import {richMergeFieldFormat} from "./templates.js";
import {richCrossReferenceFormat} from "./cross_references.js";
import {richInlineMathFormat} from "./embed.js";
import {richRubyFormat} from "./ruby.js";
import {richFootnoteFormat} from "./footnote.js";
import {richNoteReferenceFormat} from "./notes.js";
import {internalLinkOf,richBookmarkAnchorFormat} from "./bookmark.js";
import {renderedTextBlock} from "./selection.js";

// Avoid observing small non-table documents just to preserve a few DOM nodes.
const largeDocumentLength=64*1024;
const longTokenLength=64*1024;
export const longTokenAttribute="data-rich-long-token";

function singlePlainRun(node:ElementNode|undefined):TextNode|undefined {
 if(node?.type!=="breditor/paragraph"||node.children.length!==1)return;
 const [run]=node.children;
 return run?.kind==="text"&&run.formats.length===0&&run.text&&!run.text.endsWith("\n")?run:undefined;
}

/** Kerning a very long unbroken token makes WebKit caret restoration expensive. */
export function isLongPlainAsciiToken(node:ElementNode|undefined):boolean {
 const text=singlePlainRun(node)?.text;
 return text!==undefined&&text.length>=longTokenLength&&!/[^!-~]/u.test(text);
}

const largeTextBlockLength=64*1024;
/**
 * WebKit on macOS sends the whole paragraph around the selection to the system spelling service as a writing
 * suggestion request after editor state changes. Near the 1 MiB leaf limit the service answers far more slowly
 * than edits produce requests, and the browser's UI process keeps one paragraph copy per pending request (about
 * 1 GiB a minute). A paragraph or heading with at least 64 Ki UTF-16 units of text therefore opts out with
 * `writingsuggestions="false"`; smaller blocks keep the browser and host default.
 */
export function applyWritingSuggestions(element:HTMLElement,node:ElementNode|undefined):void {
 let length=0;
 for(const child of node?.children??[])if(child.kind==="text")length+=child.text.length;
 if(length>=largeTextBlockLength)element.setAttribute("writingsuggestions","false");
 else element.removeAttribute("writingsuggestions");
}

/**
 * Inline literals the renderer groups across runs (chips, islands, ruby, note markers) or numbers in document
 * order (bookmark anchor ids). A block without them renders each run as exactly one child node, independently.
 * Keep this in step with the inline pipeline in `render.ts`.
 */
const groupedInlineFormats:ReadonlySet<string>=new Set([richMentionFormat,richMergeFieldFormat,richCrossReferenceFormat,
 richInlineMathFormat,richRubyFormat,richFootnoteFormat,richNoteReferenceFormat,richBookmarkAnchorFormat]);
/** Render one run as the full renderer would; `bookmarks` is needed only for a run with an internal link. */
export type RenderTextRun=(run:TextNode,bookmarks:boolean)=>Node;

function runsOf(node:ElementNode|undefined):TextNode[]|undefined {
 if(node?.type!=="breditor/paragraph"||!node.children.length)return;
 const runs:TextNode[]=[];
 for(const child of node.children){
  if(child.kind!=="text"||child.formats.some(format=>groupedInlineFormats.has(format.type)))return;
  runs.push(child);
 }
 return runs;
}
/** Equal JSON values, keys compared in order (as their JSON text would be). */
function sameJson(left:unknown,right:unknown):boolean {
 if(left===right)return true;
 if(typeof left!=="object"||typeof right!=="object"||left===null||right===null||Array.isArray(left)!==Array.isArray(right))return false;
 const leftKeys=Object.keys(left),rightKeys=Object.keys(right);
 return leftKeys.length===rightKeys.length&&leftKeys.every((key,index)=>key===rightKeys[index]&&
  sameJson((left as Record<string,unknown>)[key],(right as Record<string,unknown>)[key]));
}
function sameFormats(left:readonly FormatLiteral[],right:readonly FormatLiteral[]):boolean {
 return left===right||left.length===right.length&&left.every((format,index)=>{
  const other=right[index]!;return format.type===other.type&&sameJson(format.properties,other.properties);
 });
}
const sameRun=(left:TextNode,right:TextNode):boolean=>left.text===right.text&&sameFormats(left.formats,right.formats);
/** The text node a run's element chain wraps (each wrapper holds exactly one child). */
function runText(node:Node):Text|undefined {
 let current:Node|null=node;
 while(current?.nodeType===1&&current.childNodes.length===1)current=current.firstChild;
 return current?.nodeType===3?current as Text:undefined;
}

/** Whether `after`'s document is `before`'s (`frame`) with exactly `oldBlock` replaced by `newBlock`. */
function onlyBlockChanged(before:RichPresentationModel,after:RichPresentationModel,oldBlock:ElementNode,newBlock:ElementNode,frame:string):boolean {
 // An incremental read already compared everything outside the one top-level block it reparsed.
 const changed=modelChange(after),index=changed?.from===before.root?changed.start:-1;
 if(index>=0&&changed!.removed===1&&changed!.added===1&&before.root.children[index]===oldBlock&&after.root.children[index]===newBlock)return true;
 const oldBytes=JSON.stringify(oldBlock),newBytes=JSON.stringify(newBlock),document=after.view.documentJson;
 const offset=frame.indexOf(oldBytes);
 return offset>=0&&frame.indexOf(oldBytes,offset+oldBytes.length)<0&&
  document.length===frame.length-oldBytes.length+newBytes.length&&
  document.startsWith(frame.slice(0,offset))&&document.startsWith(newBytes,offset)&&
  document.endsWith(frame.slice(offset+oldBytes.length));
}

/** Image asset resolution sets only an image's `src` and its figure's `data-asset-state`, possibly after a render. */
function assetResolution(record:MutationRecord):boolean {
 if(record.type!=="attributes")return false;
 const target=record.target as Element;
 return record.attributeName==="data-asset-state"?target.matches("figure[data-rich-image]"):
  record.attributeName==="src"&&target.localName==="img"&&!!target.parentElement?.closest("figure[data-rich-image]");
}
const outsideChange=(records:readonly MutationRecord[]):boolean=>!records.every(assetResolution);

/** Preserve surrounding DOM when a Rust publication changes only one paragraph
 * in a table cell or at the root of a large document: only the changed runs of
 * that paragraph are replaced. Outside DOM changes and other publications go
 * through the full renderer. */
export class PlainTextRender {
 #observer:MutationObserver|undefined;
 #rendered:{document:string;tables:string}|undefined;

 constructor(private readonly surface:HTMLElement){}

 observe(model:RichPresentationModel,options:RenderOptions):void {
  this.reset();
  const Observer=this.surface.ownerDocument.defaultView?.MutationObserver;
  const largeDocument=model.view.documentJson.length>=largeDocumentLength;
  if(!Observer||(!model.view.tables.length&&!largeDocument)||model.view.readOnly||model.view.restricted||
   options.inlineTag||options.mentionPresentation)return;
  this.#observer??=new Observer(records=>{if(outsideChange(records))this.reset();});
  this.#observer.observe(this.surface,{subtree:true,childList:true,attributes:true,characterData:true});
  this.#rendered={document:model.view.documentJson,tables:JSON.stringify(model.view.tables)};
 }

 reset():void {
  this.#observer?.disconnect();
  this.#rendered=undefined;
 }

 update(before:RichPresentationModel,after:RichPresentationModel,render:RenderTextRun):boolean {
  const frame=this.#rendered,observer=this.#observer;
  if(!frame||!observer||outsideChange(observer.takeRecords())||
   before.view.documentJson!==frame.document||before.view.grid||after.view.grid||after.view.readOnly||after.view.restricted)return false;
  const previous=before.view.selection,next=after.view.selection;
  if(previous?.kind!=="text"||next?.kind!=="text")return false;
  const block=previous.focus.block;
  const parent=before.parents.get(block);
  const rootOfLargeDocument=parent===before.root&&frame.document.length>=largeDocumentLength;
  if(previous.anchor.block!==block||next.anchor.block!==block||next.focus.block!==block||
   (parent?.type!=="breditor/table-cell"&&!rootOfLargeDocument))return false;
  const oldBlock=before.nodes.get(block)!,newBlock=after.nodes.get(block);
  const oldRuns=runsOf(oldBlock),newRuns=runsOf(newBlock);
  if(!oldRuns||!newRuns||oldRuns.at(-1)!.text.endsWith("\n")!==newRuns.at(-1)!.text.endsWith("\n")||
   JSON.stringify({...oldBlock,children:[]})!==JSON.stringify({...newBlock,children:[]}))return false;
  // The unchanged runs at both ends keep their nodes.
  let start=0,oldEnd=oldRuns.length,newEnd=newRuns.length;
  while(start<oldEnd&&start<newEnd&&sameRun(oldRuns[start]!,newRuns[start]!))start++;
  while(oldEnd>start&&newEnd>start&&sameRun(oldRuns[oldEnd-1]!,newRuns[newEnd-1]!)){oldEnd--;newEnd--;}
  if(start===oldEnd&&start===newEnd)return false;
  const document=after.view.documentJson;
  if(JSON.stringify(after.view.tables)!==frame.tables||!onlyBlockChanged(before,after,oldBlock,newBlock!,frame.document))return false;
  const paragraph=renderedTextBlock(this.surface,block,"p");
  const children=paragraph?.childNodes;
  if(!paragraph||!children||children.length!==oldRuns.length+(oldRuns.at(-1)!.text.endsWith("\n")?1:0))return false;
  // A checkbox property may be changed without a DOM mutation record.
  for(const check of this.surface.querySelectorAll<HTMLInputElement>("input[data-task-check]")){
   const checked=before.nodes.get(check.dataset["taskCheck"]??"")?.properties["breditor/checked"]===true;
   if(check.checked!==checked)return false;
  }
  // One run whose text alone changed keeps its element chain and text node.
  const text=oldEnd-start===1&&newEnd-start===1&&sameFormats(oldRuns[start]!.formats,newRuns[start]!.formats)?runText(children[start]!):undefined;
  if(text&&text.data===oldRuns[start]!.text)text.data=newRuns[start]!.text;
  else{
   const following=children[oldEnd]??null,stale=Array.prototype.slice.call(children,start,oldEnd) as ChildNode[];
   for(const node of stale)node.remove();
   for(const run of newRuns.slice(start,newEnd))paragraph.insertBefore(render(run,run.formats.some(format=>internalLinkOf(format)!==undefined)),following);
  }
  paragraph.toggleAttribute(longTokenAttribute,isLongPlainAsciiToken(newBlock));
  applyWritingSuggestions(paragraph,newBlock);
  observer.takeRecords();
  this.#rendered={document,tables:frame.tables};
  return true;
 }
}

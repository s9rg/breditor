import type {ElementNode,RichPresentationModel,TextNode} from "./model.js";
import type {RenderOptions} from "./render.js";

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

/** Preserve surrounding DOM when a Rust publication changes only one plain
 * paragraph in a table cell or at the root of a large document. Outside DOM
 * changes and other publications go through the full renderer. */
export class PlainTextRender {
 #observer:MutationObserver|undefined;
 #rendered:{document:string;tables:string}|undefined;

 constructor(private readonly surface:HTMLElement){}

 observe(model:RichPresentationModel,options:RenderOptions):void {
  this.reset();
  const Observer=this.surface.ownerDocument.defaultView?.MutationObserver;
  const largeDocument=model.view.documentJson.length>=largeDocumentLength;
  if(!Observer||(!model.view.tables.length&&!largeDocument)||model.view.readOnly||model.view.restricted||
   options.inlineTag||options.mentionPresentation||options.resolveAsset&&this.surface.querySelector("[data-rich-image]"))return;
  this.#observer??=new Observer(()=>this.reset());
  this.#observer.observe(this.surface,{subtree:true,childList:true,attributes:true,characterData:true});
  this.#rendered={document:model.view.documentJson,tables:JSON.stringify(model.view.tables)};
 }

 reset():void {
  this.#observer?.disconnect();
  this.#rendered=undefined;
 }

 update(before:RichPresentationModel,after:RichPresentationModel):boolean {
  const frame=this.#rendered,observer=this.#observer;
  if(!frame||!observer||observer.takeRecords().length||
   before.view.documentJson!==frame.document||before.view.grid||after.view.grid||after.view.readOnly||after.view.restricted)return false;
  const previous=before.view.selection,next=after.view.selection;
  if(previous?.kind!=="text"||next?.kind!=="text")return false;
  const block=previous.focus.block;
  const parent=before.parents.get(block);
  const rootOfLargeDocument=parent===before.root&&frame.document.length>=largeDocumentLength;
  if(previous.anchor.block!==block||next.anchor.block!==block||next.focus.block!==block||
   (parent?.type!=="breditor/table-cell"&&!rootOfLargeDocument))return false;
  const oldBlock=before.nodes.get(block),newBlock=after.nodes.get(block);
  const oldRun=singlePlainRun(oldBlock),newRun=singlePlainRun(newBlock);
  if(!oldRun||!newRun||oldRun.text===newRun.text)return false;
  const oldBytes=JSON.stringify(oldBlock),newBytes=JSON.stringify(newBlock);
  if(newBytes!==JSON.stringify({...oldBlock,children:[{...oldRun,text:newRun.text}]}))return false;
  const offset=frame.document.indexOf(oldBytes);
  if(offset<0||frame.document.indexOf(oldBytes,offset+oldBytes.length)>=0||
   after.view.documentJson!==frame.document.slice(0,offset)+newBytes+frame.document.slice(offset+oldBytes.length)||
   JSON.stringify(after.view.tables)!==frame.tables)return false;
  const paragraph=Array.from(this.surface.querySelectorAll("p[data-rich-text]"))
   .find(node=>node.getAttribute("data-rich-text")===block);
  const node=paragraph?.firstChild;
  if(!paragraph||!node||node.nodeType!==3||node.nextSibling||node.nodeValue!==oldRun.text)return false;
  // A checkbox property may be changed without a DOM mutation record.
  for(const check of this.surface.querySelectorAll<HTMLInputElement>("input[data-task-check]")){
   const checked=before.nodes.get(check.dataset["taskCheck"]??"")?.properties["breditor/checked"]===true;
   if(check.checked!==checked)return false;
  }
  node.nodeValue=newRun.text;
  paragraph.toggleAttribute(longTokenAttribute,isLongPlainAsciiToken(newBlock));
  observer.takeRecords();
  this.#rendered={document:after.view.documentJson,tables:frame.tables};
  return true;
 }
}

/**
 * Recognize this library's own email HTML before ordinary conversion.
 *
 * Inside an exact content root (`data-breditor-email="content"` with the fixed root style), each
 * element's leading fixed decoration from `html_email.ts` and the fixed data-table attributes are
 * removed, leaving the semantic markup and declarations that `exportHtml` would have written. An
 * exact preset wrapper is replaced by its content, and its preheader and geometry are returned for
 * the host. Anything that does not match exactly is left untouched and converts (and is reported)
 * as ordinary HTML.
 */
import {attribute,isElement,plainText,type HtmlElement,type HtmlNode} from "./html_tree.js";
import {emailBodyStyle,emailColor,emailDecoration,emailFluidColumnStyle,emailFluidTableDecoration,emailGhostTable,emailImageStyle,emailLayoutAttributes,emailMarker,emailMarkerValues,emailPreheader,emailPreheaderStyle,emailStyle,emailTableAttributes,emailWidth,type ResolvedEmailPreset} from "./html_email.js";

const blank=(node:HtmlNode)=>node.nodeName==="#text"&&!/[^\t\n\f\r ]/.test(plainText(node));
/** The single element child of `node` with the given tag, ignoring blank text, or undefined. */
function only(node:HtmlElement,tag:string):HtmlElement|undefined {
  const elements=node.childNodes.filter(isElement);
  if(elements.length!==1||elements[0]!.tagName!==tag||node.childNodes.some(child=>!isElement(child)&&!blank(child)))return undefined;
  return elements[0];
}
/** `table > tbody > tr > td` as parse5 builds it, or undefined. */
function soleCell(table:HtmlElement):HtmlElement|undefined {
  const body=only(table,"tbody"),row=body&&body.attrs.length===0?only(body,"tr"):undefined;
  return row&&row.attrs.length===0?only(row,"td"):undefined;
}
function exactAttributes(node:HtmlElement,expected:Readonly<Record<string,string>>):boolean {
  const entries=Object.entries(expected);
  return node.attrs.length===entries.length&&entries.every(([name,value])=>attribute(node,name)===value);
}
function removeAttributes(node:HtmlElement,names:readonly string[]):void {node.attrs=node.attrs.filter(attr=>!names.includes(attr.name));}
function replace(node:HtmlElement,children:HtmlNode[]):void {
  const parent=node.parentNode;if(!parent)return;
  const index=parent.childNodes.indexOf(node);if(index<0)return;
  for(const child of children)child.parentNode=parent;
  parent.childNodes.splice(index,1,...children);
}
function elements(nodes:readonly HtmlNode[]):HtmlElement[] {
  const found:HtmlElement[]=[],todo=[...nodes].reverse();
  while(todo.length){const node=todo.pop()!;if(!isElement(node))continue;found.push(node);for(let i=node.childNodes.length-1;i>=0;i--)todo.push(node.childNodes[i]!);}
  return found;
}
/** Remove one fixed decoration prefix from an element's own `style`. */
function strip(node:HtmlElement):void {
  const style=attribute(node,"style"),choices=emailDecoration[node.tagName];
  if(style===undefined||!choices)return;
  // Longest first: a fluid cell's decoration extends the ordinary one.
  for(const decoration of [...choices].sort((a,b)=>b.length-a.length)){
    if(style===decoration){removeAttributes(node,["style"]);return;}
    if(style.startsWith(decoration+";")){
      const rest=style.slice(decoration.length+1);
      node.attrs=node.attrs.map(attr=>attr.name==="style"&&attr.namespace===undefined?{...attr,value:rest}:attr);return;
    }
  }
}
/** Remove the own-start `text-align` the exporter writes right after `direction` on a block without alignment. */
function ownStart(node:HtmlElement):void {
  const style=attribute(node,"style"),match=style&&/^(white-space:pre-wrap;direction:(ltr|rtl));text-align:(left|right)(;.*)?$/.exec(style);
  if(!match||attribute(node,"dir")!==match[2]||(match[2]==="ltr")!==(match[3]==="left"))return;
  node.attrs=node.attrs.map(attr=>attr.name==="style"&&attr.namespace===undefined?{...attr,value:match[1]+(match[4]??"")}:attr);
}
/** Remove the physical margin the exporter writes right before an indent's `margin-inline-start` of the same size. */
function indentFallback(node:HtmlElement):void {
  const style=attribute(node,"style"),value=style?.replace(/(^|;)margin-(?:left|right):(\d+)em;(margin-inline-start:\2em)(?=;|$)/,"$1$3");
  if(style!==undefined&&value!==style)setStyle(node,value!);
}
function setStyle(node:HtmlElement,value:string):void {
  if(!value){removeAttributes(node,["style"]);return;}
  node.attrs=node.attrs.map(attr=>attr.name==="style"&&attr.namespace===undefined?{...attr,value}:attr);
}
/**
 * Remove an exact fluid table form (`emailFluidTableStyle`): the fixed decoration, `max-width` equal to
 * the sum of the pixel `<col width>` attributes of its one plain `<colgroup>`, and on every `<col>` exactly
 * `emailFluidColumnStyle` of its width. Returns whether the table started with the fluid decoration; an
 * inexact one is then left untouched for ordinary conversion.
 */
function fluidTable(table:HtmlElement):boolean {
  const style=attribute(table,"style");if(style===undefined||!style.startsWith(emailFluidTableDecoration+";"))return false;
  const match=/^max-width:(\d{1,6})px(?:;(.*))?$/.exec(style.slice(emailFluidTableDecoration.length+1));
  const groups=table.childNodes.filter(child=>isElement(child)&&child.tagName==="colgroup") as HtmlElement[],group=groups.length===1?groups[0]!:undefined;
  if(!match||!group||group.attrs.length!==0||group.childNodes.some(child=>!isElement(child)&&!blank(child)))return true;
  const cols=group.childNodes.filter(isElement),widths=cols.map(col=>{
    const raw=attribute(col,"width"),width=raw===undefined?NaN:Number(raw);
    return col.tagName==="col"&&col.attrs.length===2&&Number.isInteger(width)&&width>=32&&width<=4096&&String(width)===raw?width:NaN;
  });
  const total=widths.reduce((sum,width)=>sum+width,0);
  if(!cols.length||!Number.isInteger(total)||Number(match[1])!==total||cols.some((col,i)=>attribute(col,"style")!==emailFluidColumnStyle(widths[i]!,total)))return true;
  setStyle(table,match[2]??"");
  for(const col of cols)removeAttributes(col,["style"]);
  return true;
}
/** Whether an `<img>` has exactly the sized email form (`emailImageStyle`): its CSS width equals its `width` attribute. */
function sizedImage(image:HtmlElement):boolean {
  const raw=attribute(image,"width"),width=raw===undefined?NaN:Number(raw);
  return Number.isInteger(width)&&width>=1&&width<=4096&&String(width)===raw&&attribute(image,"style")===emailImageStyle(width);
}
function content(root:HtmlElement):void {
  removeAttributes(root,[emailMarker,"style","dir"]);
  for(const node of elements(root.childNodes)){
    if(attribute(node,emailMarker)!==undefined)continue;
    if(node.tagName==="img"&&sizedImage(node))removeAttributes(node,["style"]);
    else if(node.tagName!=="table"||!fluidTable(node))strip(node);
    ownStart(node);
    indentFallback(node);
    // A layout table (`role="presentation"`) is written with `border="0"`: it draws no grid.
    if(node.tagName==="table"&&emailTableAttributes.every(([name,value])=>attribute(node,name)===(name==="border"&&attribute(node,"role")==="presentation"?"0":value)))removeAttributes(node,emailTableAttributes.map(([name])=>name));
  }
}
function isContentRoot(node:HtmlElement):boolean {
  return node.tagName==="div"&&attribute(node,emailMarker)===emailMarkerValues.content&&attribute(node,"style")===emailStyle("div")&&
    (node.attrs.length===2||node.attrs.length===3&&rootDirectionExact(node));
}
function isWrapper(node:HtmlElement):boolean {
  return node.tagName==="table"&&attribute(node,emailMarker)===emailMarkerValues.wrapper;
}
function withinWrapper(node:HtmlElement):boolean {
  let parent=node.parentNode as HtmlNode|null;
  while(parent&&isElement(parent)){
    if(isWrapper(parent))return true;
    parent=parent.parentNode as HtmlNode|null;
  }
  return false;
}
interface Wrapper {readonly preset:ResolvedEmailPreset;readonly cell:HtmlElement;readonly preheader?:HtmlElement}
/** The content table between the exact MSO ghost-table comments of `width`, or undefined. */
function ghosted(outer:HtmlElement):{readonly inner:HtmlElement;readonly width:number}|undefined {
  const children=outer.childNodes.filter(child=>!blank(child)),inner=children[1];
  if(children.length!==3||!inner||!isElement(inner)||inner.tagName!=="table")return undefined;
  const raw=/^width:100%;max-width:(\d{3,4})px;/.exec(attribute(inner,"style")??"")?.[1],width=raw===undefined?undefined:emailWidth(Number(raw));
  if(width===undefined)return undefined;
  const ghost=emailGhostTable(width),comment=(node:HtmlNode,data:string)=>node.nodeName==="#comment"&&(node as {data?:string}).data===data;
  return comment(children[0]!,ghost[0])&&comment(children[2]!,ghost[1])?{inner,width}:undefined;
}
function wrapper(table:HtmlElement,align:"left"|"right"):Wrapper|undefined {
  const outer=soleCell(table),found=outer&&ghosted(outer),inner=found?.inner,width=found?.width,cell=inner&&soleCell(inner);
  const background=emailColor(attribute(table,"bgcolor")),contentBackground=inner&&emailColor(attribute(inner,"bgcolor"));
  if(!outer||!inner||!cell||background===undefined||contentBackground===undefined||width===undefined)return undefined;
  const root=only(cell,"div");if(!root||!isContentRoot(root))return undefined;
  const layout={width,background,contentBackground},attributes=emailLayoutAttributes(layout,align);
  if(!exactAttributes(table,attributes.wrapper)||!exactAttributes(outer,attributes.outerCell)||
    !exactAttributes(inner,attributes.contentTable)||!exactAttributes(cell,attributes.contentCell))return undefined;
  // The optional preheader is the wrapper's previous element sibling.
  const siblings=table.parentNode?.childNodes??[],index=siblings.indexOf(table);
  let previous:HtmlNode|undefined;for(let i=index-1;i>=0;i--){if(!blank(siblings[i]!)){previous=siblings[i];break;}}
  let hidden=previous&&isElement(previous)&&previous.tagName==="div"&&attribute(previous,emailMarker)===emailMarkerValues.preheader&&
    attribute(previous,"style")===emailPreheaderStyle&&previous.attrs.length===2&&previous.childNodes.every(child=>child.nodeName==="#text")?previous:undefined;
  // An invalid or oversized preheader is not exact: it stays for ordinary conversion (a hidden element,
  // removed with `removed-content`) and the preset carries no preheader. It never fails the import.
  let preheader:string|undefined;
  if(hidden){try{preheader=emailPreheader(plainText(hidden));}catch{hidden=undefined;}}
  return {cell,...(hidden?{preheader:hidden}:{}),preset:Object.freeze({...layout,...(preheader===undefined?{}:{preheader})})};
}
/**
 * Rewrite recognized email markup in the inert tree. Returns the preset of the first exact
 * wrapper, if any. The tree budget already bounds this walk.
 */
export function unwrapEmailPresentation(nodes:readonly HtmlNode[]):ResolvedEmailPreset|undefined {
  const all=elements(nodes);if(!all.some(node=>attribute(node,emailMarker)!==undefined))return undefined;
  const html=all.find(node=>node.tagName==="html"),align=html&&attribute(html,"dir")==="rtl"?"right":"left";
  let preset:ResolvedEmailPreset|undefined;
  for(const table of all.filter(isWrapper)){
    if(withinWrapper(table))continue;
    const found=wrapper(table,align);if(!found)continue;
    preset??=found.preset;
    if(found.preheader)replace(found.preheader,[]);
    const body=table.parentNode as HtmlNode|null;
    if(body&&isElement(body)&&body.tagName==="body"&&attribute(body,"style")===emailBodyStyle(found.preset))removeAttributes(body,["style"]);
    replace(table,[...found.cell.childNodes]);
  }
  const roots=all.filter(node=>isContentRoot(node)&&!withinWrapper(node)),head=all.find(node=>node.tagName==="head");
  if(head&&roots.length){
    // The fixed light color scheme of every email page, and the responsive viewport the preset writes, are
    // presentation, not host metadata.
    const fixed=(node:HtmlNode,name:string,value:string)=>isElement(node)&&node.tagName==="meta"&&node.attrs.length===2&&
      attribute(node,"name")===name&&attribute(node,"content")===value;
    head.childNodes=head.childNodes.filter(node=>!fixed(node,"color-scheme","light")&&
      !(preset&&fixed(node,"viewport","width=device-width, initial-scale=1")));
  }
  for(const node of roots)content(node);
  return preset;
}
/**
 * The exporter repeats the page direction as the content root's `dir` for clients that drop
 * `<html>`. It is exact, and removing it loses nothing, only when it is a lowercase `ltr`/`rtl`/`auto`
 * equal to the `<html dir>` and no element between `<html>` and the root carries its own `dir`.
 */
function rootDirectionExact(node:HtmlElement):boolean {
  const dir=attribute(node,"dir");
  if(dir!=="ltr"&&dir!=="rtl"&&dir!=="auto")return false;
  let parent=node.parentNode as HtmlNode|null;
  while(parent&&isElement(parent)){
    if(parent.tagName==="html")return attribute(parent,"dir")===dir;
    if(attribute(parent,"dir")!==undefined)return false;
    parent=parent.parentNode as HtmlNode|null;
  }
  return false;
}

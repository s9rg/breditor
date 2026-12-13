// Rich V6 whiteboards (slice 21): one drawing description, serialized as the deterministic SVG export (byte-identical
// to the Rust exporter) and built as live DOM with `createElementNS`. Only the fixed elements and attributes below
// are written: text goes in as text, colors come from the palette tokens, and the only reference is a same-SVG
// `#` clip path. No `href`, external `url()`, `foreignObject`, script or event attribute is ever produced.
import {
 anchorPoint,boardBounds,describeObject,endpointPoint,readingOrder,richWhiteboardPalette,stackingOrder,
 defaultRichWhiteboardLabels,readWhiteboard,whiteboardStoredProperties,type RichWhiteboard,type RichWhiteboardBox,type RichWhiteboardStoredElement,type RichWhiteboardBounds,type RichWhiteboardLabels,
 type RichWhiteboardObject,
} from "./whiteboard.js";

export interface RichSvgNode {readonly tag:string;readonly attributes:readonly (readonly [string,string])[];readonly text?:string;readonly children?:readonly RichSvgNode[]}
export const richWhiteboardSvgElements:ReadonlySet<string>=new Set(["svg","title","desc","g","rect","ellipse","polygon","polyline","line","text","tspan","clipPath"]);
export const richWhiteboardSvgNamespace="http://www.w3.org/2000/svg";
const margin=32,fontSize=16,lineHeight=20,padding=12,averageGlyph=0.6;
const n=(value:number):string=>String(value===0?0:value);
const round=(value:number):number=>{const r=Math.floor(value+0.5);return r===0?0:r;};

/** Whether a line of text likely overflows its box (the fixed 0.6em average glyph estimate the exporters share). */
export function lineOverflows(line:string,width:number):boolean{return [...line].length*fontSize*averageGlyph>width-2*padding;}

function textNode(lines:readonly string[],x:number,y:number,anchor:"start"|"middle",fill:string,clip?:string):RichSvgNode{
 return {tag:"text",attributes:[["x",n(x)],["y",n(y)],["font-family","sans-serif"],["font-size",String(fontSize)],["fill",fill],["text-anchor",anchor],...(clip?[["clip-path",`url(#${clip})`] as const]:[])],
  children:lines.map((line,i)=>({tag:"tspan",attributes:[["x",n(x)],["y",n(y+i*lineHeight)]],text:line}))};
}
function boxShape(box:RichWhiteboardBox):RichSvgNode{
 const {x,y,width:w,height:h}=box,colors=richWhiteboardPalette[box.color];
 const paint:[string,string][]=box.kind==="text"?[["fill","none"],["stroke","none"]]:[["fill",colors.fill],["stroke",colors.stroke],["stroke-width","2"]];
 if(box.kind==="sticky")return {tag:"rect",attributes:[["x",n(x)],["y",n(y)],["width",n(w)],["height",n(h)],["rx","4"],...paint]};
 if(box.kind==="text")return {tag:"rect",attributes:[["x",n(x)],["y",n(y)],["width",n(w)],["height",n(h)],...paint]};
 switch(box.shape){
  case "ellipse":return {tag:"ellipse",attributes:[["cx",n(x+w/2)],["cy",n(y+h/2)],["rx",n(w/2)],["ry",n(h/2)],...paint]};
  case "diamond":return {tag:"polygon",attributes:[["points",`${n(x+w/2)},${n(y)} ${n(x+w)},${n(y+h/2)} ${n(x+w/2)},${n(y+h)} ${n(x)},${n(y+h/2)}`],...paint]};
  case "triangle":return {tag:"polygon",attributes:[["points",`${n(x+w/2)},${n(y)} ${n(x+w)},${n(y+h)} ${n(x)},${n(y+h)}`],...paint]};
  case "rounded":return {tag:"rect",attributes:[["x",n(x)],["y",n(y)],["width",n(w)],["height",n(h)],["rx","12"],...paint]};
  default:return {tag:"rect",attributes:[["x",n(x)],["y",n(y)],["width",n(w)],["height",n(h)],...paint]};
 }
}
/** Canonical JSON (object keys ascending, as Document JSON stores them), so export bytes never depend on key order. */
function canonicalJson(value:unknown):string{
 if(Array.isArray(value))return `[${value.map(canonicalJson).join(",")}]`;
 if(value!==null&&typeof value==="object")return `{${Object.keys(value).sort().map(k=>`${JSON.stringify(k)}:${canonicalJson((value as Record<string,unknown>)[k])}`).join(",")}}`;
 return JSON.stringify(value);
}
/** The `data-*` attributes that let HTML import read an object back exactly (its stored properties). */
function objectData(object:RichWhiteboardObject,stored:Readonly<Record<string,unknown>>):[string,string][]{
 const data:[string,string][]=[["data-breditor-object",object.id],["data-object-kind",object.kind],["data-z",object.z]];
 for(const name of ["color","geometry","shape","arrow-start","arrow-end","arrow-head","line","path","stroke-width","label"]){
  const value=stored[name];if(value===undefined)continue;
  data.push([`data-${name}`,typeof value==="string"?value:canonicalJson(value)]);
 }
 return data;
}
function arrowHead(from:{x:number;y:number},to:{x:number;y:number},fill:string):RichSvgNode{
 const angle=Math.atan2(to.y-from.y,to.x-from.x),length=12,half=6;
 const bx=to.x-length*Math.cos(angle),by=to.y-length*Math.sin(angle);
 const left={x:round(bx+half*Math.sin(angle)),y:round(by-half*Math.cos(angle))},right={x:round(bx-half*Math.sin(angle)),y:round(by+half*Math.cos(angle))};
 return {tag:"polygon",attributes:[["points",`${n(to.x)},${n(to.y)} ${n(left.x)},${n(left.y)} ${n(right.x)},${n(right.y)}`],["fill",fill]]};
}
export interface RichWhiteboardDrawingOptions {
 /** Prefix of clip-path ids (unique per SVG in a page). Default `wb-<board id>-`. */
 readonly idPrefix?:string;
 /** The stored properties of each object, by object id (without the `breditor/` prefix), for round-trip data. */
 readonly stored?:ReadonlyMap<string,Readonly<Record<string,unknown>>>;
 readonly labels?:RichWhiteboardLabels;
}
/** Every object's drawing in stacking order: one `g` each. */
export function whiteboardObjectNodes(board:RichWhiteboard,options:RichWhiteboardDrawingOptions={}):RichSvgNode[]{
 const prefix=options.idPrefix??`wb-${board.id}-`;
 return stackingOrder(board.objects).map(object=>{
  const colors=richWhiteboardPalette[object.color],data=objectData(object,options.stored?.get(object.id)??{});
  if(object.kind==="arrow"){
   const from=endpointPoint(board,object.start),to=endpointPoint(board,object.end),children:RichSvgNode[]=[
    {tag:"line",attributes:[["x1",n(from.x)],["y1",n(from.y)],["x2",n(to.x)],["y2",n(to.y)],["stroke",colors.stroke],["stroke-width","2"],...(object.line==="dashed"?[["stroke-dasharray","8 6"] as const]:[])]}];
   if(object.head!=="none")children.push(arrowHead(from,to,colors.stroke));
   if(object.head==="both")children.push(arrowHead(to,from,colors.stroke));
   if(object.text)children.push(textNode(object.text.split("\n"),round((from.x+to.x)/2),round((from.y+to.y)/2)-6,"middle",colors.text));
   return {tag:"g",attributes:data,children};
  }
  if(object.kind==="stroke"){
   const points:string[]=[];for(let i=0;i<object.path.length;i+=2)points.push(`${n(object.x+object.path[i]!)},${n(object.y+object.path[i+1]!)}`);
   return {tag:"g",attributes:data,children:[{tag:"polyline",attributes:[["points",points.join(" ")],["fill","none"],["stroke",colors.stroke],["stroke-width",String(object.width)],["stroke-linecap","round"],["stroke-linejoin","round"]]}]};
  }
  const {x,y,width:w,height:h}=object,clip=`${prefix}${object.id}`,lines=object.text.split("\n");
  const transform:[string,string][]=object.rotation?[["transform",`rotate(${object.rotation} ${n(x+w/2)} ${n(y+h/2)})`]]:[];
  const children:RichSvgNode[]=[boxShape(object)];
  if(object.text){
   children.push({tag:"clipPath",attributes:[["id",clip]],children:[{tag:"rect",attributes:[["x",n(x)],["y",n(y)],["width",n(w)],["height",n(h)]]}]});
   const middle=object.kind==="shape";
   const top=middle?round(y+h/2-lines.length*lineHeight/2+fontSize-2):y+padding+fontSize-2;
   children.push(textNode(lines,middle?round(x+w/2):x+padding,top,middle?"middle":"start",object.kind==="text"?colors.stroke:colors.text,clip));
  }
  return {tag:"g",attributes:[...data,...transform],children};
 });
}
/** The SVG `viewBox` bounds of an export: the objects' bounds plus a 32-unit margin (64×64 at the origin when empty). */
export function exportBounds(board:RichWhiteboard):RichWhiteboardBounds{
 const b=boardBounds(board);
 return b?{x:b.x-margin,y:b.y-margin,width:Math.max(b.width,1)+2*margin,height:Math.max(b.height,1)+2*margin}:{x:0,y:0,width:64,height:64};
}
/** Whether exporting the board clips any text line (`whiteboard-text-wrap`). */
export function whiteboardTextClipped(board:RichWhiteboard):boolean{
 return board.objects.some(o=>(o.kind==="sticky"||o.kind==="shape"||o.kind==="text")&&(o.text.split("\n").some(line=>lineOverflows(line,o.width))||o.text.split("\n").length*lineHeight+padding>o.height));
}
/** The standalone export description: `title`, `desc` (reading order), then every object. */
export function whiteboardSvgTree(board:RichWhiteboard,options:RichWhiteboardDrawingOptions={}):RichSvgNode{
 const b=exportBounds(board),labels=options.labels??defaultRichWhiteboardLabels,prefix=options.idPrefix??`wb-${board.id}-`;
 const desc=readingOrder(board).map(o=>describeObject(board,o,labels)).join("\n");
 return {tag:"svg",attributes:[["xmlns",richWhiteboardSvgNamespace],["version","1.1"],["viewBox",`${n(b.x)} ${n(b.y)} ${n(b.width)} ${n(b.height)}`],["width",n(b.width)],["height",n(b.height)],["role","img"],["aria-labelledby",`${prefix}title ${prefix}desc`]],
  children:[{tag:"title",attributes:[["id",`${prefix}title`]],text:board.title},{tag:"desc",attributes:[["id",`${prefix}desc`]],text:desc},...whiteboardObjectNodes(board,options)]};
}
const escapeText=(value:string):string=>value.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
const escapeAttribute=(value:string):string=>escapeText(value).replace(/"/g,"&quot;");
/** Serialize a drawing (no whitespace between elements; attribute order as given). */
export function serializeSvg(node:RichSvgNode):string{
 if(!richWhiteboardSvgElements.has(node.tag))throw new TypeError(`Unexpected SVG element ${node.tag}`);
 const attributes=node.attributes.map(([k,v])=>` ${k}="${escapeAttribute(v)}"`).join("");
 const inner=(node.text===undefined?"":escapeText(node.text))+(node.children??[]).map(serializeSvg).join("");
 return `<${node.tag}${attributes}>${inner}</${node.tag}>`;
}
/** `exportWhiteboardSvg`: the standalone, deterministic SVG 1.1 document of one board. */
export function exportWhiteboardSvg(board:RichWhiteboard,options:RichWhiteboardDrawingOptions={}):string{
 return serializeSvg(whiteboardSvgTree(board,options));
}
/** Build a drawing as DOM (`createElementNS`, `setAttribute`, `textContent` only). */
export function buildSvg(document:Document,node:RichSvgNode):SVGElement{
 if(!richWhiteboardSvgElements.has(node.tag))throw new TypeError(`Unexpected SVG element ${node.tag}`);
 const element=document.createElementNS(richWhiteboardSvgNamespace,node.tag) as SVGElement;
 for(const [name,value]of node.attributes)if(name!=="xmlns")element.setAttribute(name,value);
 if(node.text!==undefined)element.textContent=node.text;
 for(const child of node.children??[])element.append(buildSvg(document,child));
 return element;
}
/** The anchor points of a box (connection handles). */
export function connectionHandles(box:RichWhiteboardBox):readonly {readonly anchor:"top"|"right"|"bottom"|"left";readonly x:number;readonly y:number}[]{
 return (["top","right","bottom","left"] as const).map(anchor=>({anchor,...anchorPoint(box,anchor)}));
}
/**
 * A stored board as a non-editable, node-selectable figure: the export drawing (scaled to the frame width, at most
 * its stored height) and the title as the caption. Used where a board is shown without its editing view; a board
 * outside the law shows its title only (`data-whiteboard-state="refused"`).
 */
export function createWhiteboardFigure(document:Document,node:RichWhiteboardStoredElement,labels:RichWhiteboardLabels=defaultRichWhiteboardLabels):HTMLElement{
 const block=String(node.properties["breditor/block-id"]??""),figure=document.createElement("figure");
 figure.className="breditor-whiteboard";figure.dataset["richBlock"]=block;figure.dataset["selectNode"]=block;figure.setAttribute("contenteditable","false");
 const caption=document.createElement("figcaption"),title=node.properties["breditor/title"];caption.textContent=typeof title==="string"?title:"";
 let board:RichWhiteboard|undefined;try{board=readWhiteboard(node);}catch{board=undefined;}
 if(!board){figure.dataset["whiteboardState"]="refused";figure.append(caption);return figure;}
 const svg=buildSvg(document,whiteboardSvgTree(board,{stored:whiteboardStoredProperties(node),labels,idPrefix:`wb-live-${block}-`}));
 svg.style.maxHeight=`${board.height}px`;svg.style.maxWidth="100%";svg.style.height="auto";
 figure.style.margin="12px 0";figure.append(svg,caption);return figure;
}

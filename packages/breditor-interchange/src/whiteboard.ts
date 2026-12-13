// Rich V6 whiteboards (docs/RICH_LANGUAGE_V6.md slice 21): the stored value law, board reading, stacking keys,
// reading order and the geometry every renderer and exporter shares. Rust owns grammar, identities and history; this
// module mirrors its law so controls refuse what the owner would refuse, and so the live board, the static renderer
// and SVG export draw from one description. `@breditor/interchange` keeps a byte-identical copy (a parity test
// compares the files), so this module imports nothing but structural node shapes.

/** The stored node shapes read here (structural: the editor model and the interchange wire both fit). */
export interface RichWhiteboardStoredText {readonly kind:"text";readonly text:string;readonly formats:readonly {readonly type:string}[]}
export interface RichWhiteboardStoredElement {readonly kind:"element";readonly type:string;readonly properties:Readonly<Record<string,unknown>>;readonly children:readonly (RichWhiteboardStoredText|RichWhiteboardStoredElement)[]}
type AstNode=RichWhiteboardStoredText|RichWhiteboardStoredElement;
type ElementNode=RichWhiteboardStoredElement;

export const richWhiteboardKind="breditor/whiteboard";
export const richWhiteboardObjectKind="breditor/whiteboard-object";
export const richWhiteboardClass="breditor-whiteboard";
export const richWhiteboardLimits=Object.freeze({
 boardsPerDocument:64,objects:2000,strokePoints:100_000,pathPoints:4096,
 titleBytes:256,textBytes:4096,arrowTextBytes:256,labelBytes:256,
 coordinate:1_000_000,pathCoordinate:20_000,minSize:8,maxSize:20_000,
 minHeight:120,maxHeight:4096,zBytes:32,idBytes:32,strokeWidth:32,
});
export type RichWhiteboardObjectKindName="sticky"|"shape"|"text"|"arrow"|"stroke";
export const richWhiteboardObjectKinds:readonly RichWhiteboardObjectKindName[]=Object.freeze(["sticky","shape","text","arrow","stroke"]);
export type RichWhiteboardShape="rectangle"|"rounded"|"ellipse"|"diamond"|"triangle";
export const richWhiteboardShapes:readonly RichWhiteboardShape[]=Object.freeze(["rectangle","rounded","ellipse","diamond","triangle"]);
export type RichWhiteboardColor="yellow"|"orange"|"red"|"pink"|"purple"|"blue"|"teal"|"green"|"gray"|"black";
export const richWhiteboardColors:readonly RichWhiteboardColor[]=Object.freeze(["yellow","orange","red","pink","purple","blue","teal","green","gray","black"]);
export type RichWhiteboardAnchor="center"|"top"|"right"|"bottom"|"left";
export const richWhiteboardAnchors:readonly RichWhiteboardAnchor[]=Object.freeze(["center","top","right","bottom","left"]);
export type RichWhiteboardArrowHead="end"|"both"|"none";
export type RichWhiteboardLine="solid"|"dashed";

/** Light-theme palette (SVG export and the default CSS variables): fill, stroke and text with the contrast floors of
 * the design (3:1 stroke against white, 4.5:1 text against its fill). */
export const richWhiteboardPalette:Readonly<Record<RichWhiteboardColor,{readonly fill:string;readonly stroke:string;readonly text:string}>>=Object.freeze({
 yellow:{fill:"#fff3b0",stroke:"#8a6d00",text:"#1f1a00"},orange:{fill:"#ffd8b0",stroke:"#a34a00",text:"#2b1400"},
 red:{fill:"#ffc9c9",stroke:"#b3261e",text:"#330a08"},pink:{fill:"#ffd1ec",stroke:"#a3226f",text:"#2e0a1f"},
 purple:{fill:"#e3d4ff",stroke:"#6b3fb3",text:"#1c0e33"},blue:{fill:"#cfe3ff",stroke:"#1f5fb3",text:"#0a1a33"},
 teal:{fill:"#c4f0ec",stroke:"#0f766e",text:"#062b28"},green:{fill:"#d3f5c8",stroke:"#2e7d32",text:"#0b2a0c"},
 gray:{fill:"#e8eaed",stroke:"#5f6368",text:"#1f1f1f"},black:{fill:"#ffffff",stroke:"#1f1f1f",text:"#1f1f1f"},
});
export const richWhiteboardDefaults=Object.freeze({color:{sticky:"yellow",shape:"blue",text:"black",arrow:"black",stroke:"black"} as Readonly<Record<RichWhiteboardObjectKindName,RichWhiteboardColor>>,strokeWidth:3,/** The board height a new board starts with (CSS pixels). */height:480,arrowHead:"end" as RichWhiteboardArrowHead,line:"solid" as RichWhiteboardLine});

export interface RichWhiteboardEndpoint {readonly x:number;readonly y:number;readonly object?:string;readonly anchor?:RichWhiteboardAnchor}
interface ObjectBase {readonly id:string;readonly z:string;readonly color:RichWhiteboardColor}
/** A sticky note, shape or text box: `[x, y, width, height, rotation]`. */
export interface RichWhiteboardBox extends ObjectBase {readonly kind:"sticky"|"shape"|"text";readonly x:number;readonly y:number;readonly width:number;readonly height:number;readonly rotation:number;readonly shape?:RichWhiteboardShape;readonly text:string}
export interface RichWhiteboardArrow extends ObjectBase {readonly kind:"arrow";readonly start:RichWhiteboardEndpoint;readonly end:RichWhiteboardEndpoint;readonly head:RichWhiteboardArrowHead;readonly line:RichWhiteboardLine;readonly text:string}
export interface RichWhiteboardStroke extends ObjectBase {readonly kind:"stroke";readonly x:number;readonly y:number;readonly path:readonly number[];readonly width:number;readonly label?:string}
export type RichWhiteboardObject=RichWhiteboardBox|RichWhiteboardArrow|RichWhiteboardStroke;
export interface RichWhiteboard {readonly id:string;readonly title:string;readonly height:number;readonly objects:readonly RichWhiteboardObject[]}

export type RichWhiteboardError="board"|"title"|"height"|"object"|"object-id"|"duplicate-id"|"kind"|"z"|"color"|"geometry"|"shape"|"text"|"endpoint"|"attachment"|"path"|"stroke-width"|"label"|"objects-limit"|"points-limit"|"unknown-property";

const encoder=new TextEncoder(),bytes=(value:string):number=>encoder.encode(value).length;
const idPattern=/^[a-z0-9][a-z0-9-]{0,31}$/,zPattern=/^[0-9a-z]{1,32}$/;
const isInt=(value:unknown,min:number,max:number):value is number=>typeof value==="number"&&Number.isInteger(value)&&value>=min&&value<=max;
const plain=(value:unknown,max:number):value is string=>typeof value==="string"&&value.length>0&&bytes(value)<=max&&!/[\u0000\r]/.test(value);
// Every object may also store its block identity (`block-id`, required by the native owner for history and the
// shared replica); `object-id` is the board-local name arrows attach to.
const objectProperties:Readonly<Record<RichWhiteboardObjectKindName,ReadonlySet<string>>>={
 sticky:new Set(["block-id","object-id","object-kind","z","color","geometry"]),text:new Set(["block-id","object-id","object-kind","z","color","geometry"]),
 shape:new Set(["block-id","object-id","object-kind","z","color","geometry","shape"]),
 arrow:new Set(["block-id","object-id","object-kind","z","color","arrow-start","arrow-end","arrow-head","line"]),
 stroke:new Set(["block-id","object-id","object-kind","z","color","geometry","path","stroke-width","label"]),
};
class Refused extends Error {constructor(readonly code:RichWhiteboardError){super(code);}}
const refuse=(code:RichWhiteboardError):never=>{throw new Refused(code);};

/** The plain text of an object's children (runs without formats); undefined when a child is not plain text. */
function plainText(children:readonly AstNode[]):string|undefined{
 let text="";
 for(const child of children){if(child.kind!=="text"||child.formats.length)return undefined;text+=child.text;}
 return text;
}
function endpoint(value:unknown):RichWhiteboardEndpoint{
 if(value===null||typeof value!=="object"||Array.isArray(value))return refuse("endpoint");
 const v=value as Record<string,unknown>,keys=Object.keys(v);
 if(!isInt(v["x"],-richWhiteboardLimits.coordinate,richWhiteboardLimits.coordinate)||!isInt(v["y"],-richWhiteboardLimits.coordinate,richWhiteboardLimits.coordinate))return refuse("endpoint");
 if(keys.length===2&&keys.every(k=>k==="x"||k==="y"))return Object.freeze({x:v["x"],y:v["y"]});
 if(keys.length!==4||typeof v["object"]!=="string"||!idPattern.test(v["object"])||!richWhiteboardAnchors.includes(v["anchor"] as RichWhiteboardAnchor))return refuse("endpoint");
 return Object.freeze({x:v["x"],y:v["y"],object:v["object"],anchor:v["anchor"] as RichWhiteboardAnchor});
}
function readObject(node:AstNode):RichWhiteboardObject{
 if(node.kind!=="element"||node.type!==richWhiteboardObjectKind)return refuse("object");
 const property=(name:string):unknown=>node.properties[`breditor/${name}`];
 const kind=property("object-kind") as RichWhiteboardObjectKindName;
 if(!richWhiteboardObjectKinds.includes(kind))return refuse("kind");
 for(const name of Object.keys(node.properties))if(!name.startsWith("breditor/")||!objectProperties[kind].has(name.slice(9)))return refuse("unknown-property");
 const id=property("object-id");if(typeof id!=="string"||!idPattern.test(id))return refuse("object-id");
 const z=property("z");if(typeof z!=="string"||!zPattern.test(z))return refuse("z");
 const rawColor=property("color");
 if(rawColor!==undefined&&!richWhiteboardColors.includes(rawColor as RichWhiteboardColor))return refuse("color");
 const color=(rawColor as RichWhiteboardColor|undefined)??richWhiteboardDefaults.color[kind];
 const base={id,z,color};
 if(kind==="arrow"){
  const text=plainText(node.children);if(text===undefined||bytes(text)>richWhiteboardLimits.arrowTextBytes||text.includes("\r"))return refuse("text");
  const head=property("arrow-head")??"end",line=property("line")??"solid";
  if(head!=="end"&&head!=="both"&&head!=="none")return refuse("geometry");
  if(line!=="solid"&&line!=="dashed")return refuse("geometry");
  return Object.freeze({...base,kind,start:endpoint(property("arrow-start")),end:endpoint(property("arrow-end")),head,line,text});
 }
 const geometry=property("geometry");
 if(kind==="stroke"){
  if(node.children.length)return refuse("text");
  if(!Array.isArray(geometry)||geometry.length!==2||!geometry.every(v=>isInt(v,-richWhiteboardLimits.coordinate,richWhiteboardLimits.coordinate)))return refuse("geometry");
  const path=property("path"),c=richWhiteboardLimits.pathCoordinate;
  if(!Array.isArray(path)||path.length<4||path.length%2!==0||path.length>2*richWhiteboardLimits.pathPoints||!path.every(v=>isInt(v,-c,c)))return refuse("path");
  const width=property("stroke-width")??richWhiteboardDefaults.strokeWidth;if(!isInt(width,1,richWhiteboardLimits.strokeWidth))return refuse("stroke-width");
  const label=property("label");if(label!==undefined&&!plain(label,richWhiteboardLimits.labelBytes))return refuse("label");
  return Object.freeze({...base,kind,x:geometry[0] as number,y:geometry[1] as number,path:Object.freeze([...path] as number[]),width,...(label===undefined?{}:{label:label as string})});
 }
 const {coordinate:k,minSize,maxSize}=richWhiteboardLimits;
 if(!Array.isArray(geometry)||geometry.length!==5||!isInt(geometry[0],-k,k)||!isInt(geometry[1],-k,k)||!isInt(geometry[2],minSize,maxSize)||!isInt(geometry[3],minSize,maxSize)||!isInt(geometry[4],0,359))return refuse("geometry");
 const shape=property("shape");
 if(kind==="shape"&&!richWhiteboardShapes.includes(shape as RichWhiteboardShape))return refuse("shape");
 const text=plainText(node.children);if(text===undefined||bytes(text)>richWhiteboardLimits.textBytes||text.includes("\r"))return refuse("text");
 const [x,y,width,height,rotation]=geometry as number[];
 return Object.freeze({...base,kind,x:x!,y:y!,width:width!,height:height!,rotation:rotation!,...(kind==="shape"?{shape:shape as RichWhiteboardShape}:{}),text});
}

/** Read and admit one stored board (Rust `whiteboard.rs` law). Throws `TypeError` naming the refusal. */
export function readWhiteboard(node:ElementNode):RichWhiteboard{
 try{
  if(node.type!==richWhiteboardKind)refuse("board");
  for(const name of Object.keys(node.properties))if(!["breditor/block-id","breditor/title","breditor/board-height"].includes(name))refuse("unknown-property");
  const id=node.properties["breditor/block-id"],title=node.properties["breditor/title"],height=node.properties["breditor/board-height"];
  if(typeof id!=="string")refuse("board");
  if(!plain(title,richWhiteboardLimits.titleBytes)||(title as string).includes("\n"))refuse("title");
  if(!isInt(height,richWhiteboardLimits.minHeight,richWhiteboardLimits.maxHeight))refuse("height");
  if(node.children.length>richWhiteboardLimits.objects)refuse("objects-limit");
  const objects=node.children.map(readObject),ids=new Set<string>();let points=0;
  for(const object of objects){if(ids.has(object.id))refuse("duplicate-id");ids.add(object.id);if(object.kind==="stroke")points+=object.path.length/2;}
  if(points>richWhiteboardLimits.strokePoints)refuse("points-limit");
  for(const object of objects)if(object.kind==="arrow")for(const end of [object.start,object.end])
   if(end.object!==undefined&&(!ids.has(end.object)||objects.find(o=>o.id===end.object)!.kind==="arrow"))refuse("attachment");
  return Object.freeze({id:id as string,title:title as string,height:height as number,objects:Object.freeze(objects)});
 }catch(error){
  if(error instanceof Refused)throw new TypeError(`Whiteboard refused: ${error.code}`,{cause:error.code});
  throw error;
 }
}
/** The refusal code of a stored board, or undefined when it is admitted. */
export function whiteboardRefusal(node:ElementNode):RichWhiteboardError|undefined{
 try{readWhiteboard(node);return undefined;}catch(error){return (error as {cause?:RichWhiteboardError}).cause;}
}
/** The stored properties of each object of a board, by object id, without the `breditor/` prefix. */
export function whiteboardStoredProperties(node:ElementNode):ReadonlyMap<string,Readonly<Record<string,unknown>>>{
 const map=new Map<string,Readonly<Record<string,unknown>>>();
 for(const child of node.children)if(child.kind==="element"){
  const id=child.properties["breditor/object-id"];
  if(typeof id==="string")map.set(id,Object.freeze(Object.fromEntries(Object.entries(child.properties).filter(([k])=>k.startsWith("breditor/")).map(([k,v])=>[k.slice(9),v]))));
 }
 return map;
}
export const isWhiteboard=(node:AstNode|undefined):node is ElementNode=>node?.kind==="element"&&node.type===richWhiteboardKind;

// ---- stacking keys ---------------------------------------------------------------------------------------------
const digits="0123456789abcdefghijklmnopqrstuvwxyz";
/** A key strictly between `before` and `after` (either may be absent: the board's bottom or top). Keys never end in
 * `0`, so one always fits below. Undefined when no key within 32 characters fits: rebalance instead. */
export function zBetween(before?:string,after?:string):string|undefined{
 const a=before??"";let b=after;
 if(b!==undefined&&a>=b)throw new RangeError("zBetween needs before < after");
 let out="";
 for(let i=0;out.length<richWhiteboardLimits.zBytes;i++){
  const da=i<a.length?digits.indexOf(a[i]!):0,db=b!==undefined&&i<b.length?digits.indexOf(b[i]!):36;
  if(da===db){out+=digits[da];continue;}
  const middle=Math.floor((da+db)/2);
  if(middle>da)return out+digits[middle];
  out+=digits[da];b=undefined;
 }
 return undefined;
}
/** `count` short, evenly spaced keys in order (a rebalanced board), none ending in `0`. */
export function zKeys(count:number):string[]{
 if(!Number.isInteger(count)||count<0||count>richWhiteboardLimits.objects)throw new RangeError("zKeys count");
 const width=count<35?1:count<1295?2:3,space=36**width,step=Math.floor(space/(count+1));
 return Array.from({length:count},(_,i)=>((i+1)*step).toString(36).padStart(width,"0").replace(/0+$/,""));
}
/** Objects in drawing order: by `z`, then object id. */
export function stackingOrder(objects:readonly RichWhiteboardObject[]):RichWhiteboardObject[]{
 return [...objects].sort((p,q)=>p.z<q.z?-1:p.z>q.z?1:p.id<q.id?-1:p.id>q.id?1:0);
}
/**
 * New `z` keys that move `ids` one step forward or back, or to the front or back. When a key cannot fit in 32
 * characters every key of the board is rewritten (`rebalanced`), keeping the order; the result is one patch list.
 */
export function restack(objects:readonly RichWhiteboardObject[],ids:readonly string[],move:"forward"|"backward"|"front"|"back"):{readonly patches:readonly {readonly object:string;readonly z:string}[];readonly rebalanced:boolean}{
 const order=stackingOrder(objects),moving=new Set(ids);
 const rest=order.filter(o=>!moving.has(o.id)),chosen=order.filter(o=>moving.has(o.id));
 if(!chosen.length)return {patches:[],rebalanced:false};
 let index:number;
 if(move==="front")index=rest.length;else if(move==="back")index=0;
 else{
  const first=order.findIndex(o=>moving.has(o.id)),last=order.length-1-[...order].reverse().findIndex(o=>moving.has(o.id));
  // Past the next non-moving neighbour above (forward) or below (backward).
  if(move==="forward"){const above=order.slice(last+1).find(o=>!moving.has(o.id));index=above?rest.indexOf(above)+1:rest.length;}
  else{const below=order.slice(0,first).reverse().find(o=>!moving.has(o.id));index=below?rest.indexOf(below):0;}
 }
 const target=[...rest.slice(0,index),...chosen,...rest.slice(index)];
 if(target.every((o,i)=>o===order[i]))return {patches:[],rebalanced:false};
 const lower=rest[index-1]?.z,upper=rest[index]?.z,keys:string[]=[];
 // Equal neighbouring keys (concurrent writers) leave no room between them: rebalance.
 if(lower===undefined||upper===undefined||lower<upper){
  let previous=lower;
  for(let i=0;i<chosen.length;i++){
   const key=zBetween(previous,upper);
   if(key===undefined){keys.length=0;break;}
   keys.push(key);previous=key;
  }
 }
 if(keys.length===chosen.length)return {patches:chosen.map((o,i)=>({object:o.id,z:keys[i]!})),rebalanced:false};
 const fresh=zKeys(target.length);
 return {patches:target.flatMap((o,i)=>o.z===fresh[i]?[]:[{object:o.id,z:fresh[i]!}]),rebalanced:true};
}
/** The key for a new object on top of the board. */
export function zTop(objects:readonly RichWhiteboardObject[]):string|undefined{
 const order=stackingOrder(objects);return zBetween(order.at(-1)?.z,undefined);
}

// ---- geometry --------------------------------------------------------------------------------------------------
export interface RichWhiteboardBounds {readonly x:number;readonly y:number;readonly width:number;readonly height:number}
const round=(value:number):number=>{const r=Math.floor(value+0.5);return r===0?0:r;};
/** A point of a box rotated around its center by its rotation, rounded to integers (Rust rounds half up the same). */
export function boxPoint(box:RichWhiteboardBox,px:number,py:number):{x:number;y:number}{
 if(box.rotation===0)return {x:round(px),y:round(py)};
 const cx=box.x+box.width/2,cy=box.y+box.height/2,r=box.rotation*Math.PI/180,c=Math.cos(r),s=Math.sin(r);
 return {x:round(cx+(px-cx)*c-(py-cy)*s),y:round(cy+(px-cx)*s+(py-cy)*c)};
}
/** The board point of an anchor on a box. */
export function anchorPoint(box:RichWhiteboardBox,anchor:RichWhiteboardAnchor):{x:number;y:number}{
 const {x,y,width:w,height:h}=box;
 const [px,py]=anchor==="top"?[x+w/2,y]:anchor==="right"?[x+w,y+h/2]:anchor==="bottom"?[x+w/2,y+h]:anchor==="left"?[x,y+h/2]:[x+w/2,y+h/2];
 return boxPoint(box,px,py);
}
/** The live point of an arrow endpoint: its attached anchor while the target exists, else its cached point. */
export function endpointPoint(board:RichWhiteboard,end:RichWhiteboardEndpoint):{x:number;y:number}{
 if(end.object!==undefined){const target=board.objects.find(o=>o.id===end.object);if(target&&target.kind!=="arrow"&&target.kind!=="stroke")return anchorPoint(target,end.anchor!);
  if(target?.kind==="stroke"){const b=objectBounds(board,target);return {x:round(b.x+b.width/2),y:round(b.y+b.height/2)};}}
 return {x:end.x,y:end.y};
}
/** Axis-aligned bounds of an object as drawn (rotated corners for boxes). */
export function objectBounds(board:RichWhiteboard,object:RichWhiteboardObject):RichWhiteboardBounds{
 let points:{x:number;y:number}[];
 if(object.kind==="arrow")points=[endpointPoint(board,object.start),endpointPoint(board,object.end)];
 else if(object.kind==="stroke"){points=[];for(let i=0;i<object.path.length;i+=2)points.push({x:object.x+object.path[i]!,y:object.y+object.path[i+1]!});}
 else points=[boxPoint(object,object.x,object.y),boxPoint(object,object.x+object.width,object.y),boxPoint(object,object.x+object.width,object.y+object.height),boxPoint(object,object.x,object.y+object.height)];
 const xs=points.map(p=>p.x),ys=points.map(p=>p.y),x=Math.min(...xs),y=Math.min(...ys);
 return {x,y,width:Math.max(...xs)-x,height:Math.max(...ys)-y};
}
export function boardBounds(board:RichWhiteboard):RichWhiteboardBounds|undefined{
 if(!board.objects.length)return undefined;
 const all=board.objects.map(o=>objectBounds(board,o)),x=Math.min(...all.map(b=>b.x)),y=Math.min(...all.map(b=>b.y));
 return {x,y,width:Math.max(...all.map(b=>b.x+b.width))-x,height:Math.max(...all.map(b=>b.y+b.height))-y};
}
/** Reading order: top to bottom, then left to right (by bounds), then object id. */
export function readingOrder(board:RichWhiteboard):RichWhiteboardObject[]{
 const keyed=board.objects.map(o=>({o,b:objectBounds(board,o)}));
 keyed.sort((p,q)=>p.b.y-q.b.y||p.b.x-q.b.x||(p.o.id<q.o.id?-1:p.o.id>q.o.id?1:0));
 return keyed.map(k=>k.o);
}

// ---- text alternatives -----------------------------------------------------------------------------------------
export interface RichWhiteboardLabels {
 readonly sticky:string;readonly shape:string;readonly text:string;readonly arrow:string;readonly drawing:string;
 readonly point:string;readonly arrowFromTo:string;readonly empty:string;
 readonly shapes:Readonly<Record<RichWhiteboardShape,string>>;readonly colors:Readonly<Record<RichWhiteboardColor,string>>;
}
export const defaultRichWhiteboardLabels:RichWhiteboardLabels=Object.freeze({
 sticky:"Sticky note",shape:"Shape",text:"Text",arrow:"Arrow",drawing:"Drawing",point:"a point",arrowFromTo:"Arrow from {from} to {to}",empty:"empty",
 shapes:Object.freeze({rectangle:"rectangle",rounded:"rounded rectangle",ellipse:"ellipse",diamond:"diamond",triangle:"triangle"}),
 colors:Object.freeze({yellow:"yellow",orange:"orange",red:"red",pink:"pink",purple:"purple",blue:"blue",teal:"teal",green:"green",gray:"gray",black:"black"}),
});
const oneLine=(text:string):string=>text.replace(/\s+/g," ").trim();
/** The short name of an object: its text, or its label, or its kind. */
export function objectName(object:RichWhiteboardObject,labels:RichWhiteboardLabels=defaultRichWhiteboardLabels):string{
 if(object.kind==="stroke")return object.label??labels.drawing;
 const text=oneLine(object.text);
 return text||(object.kind==="shape"?labels.shapes[object.shape!]:object.kind==="sticky"?labels.sticky:object.kind==="arrow"?labels.arrow:labels.text);
}
/** The announced description of an object (the export `desc` uses the same words). */
export function describeObject(board:RichWhiteboard,object:RichWhiteboardObject,labels:RichWhiteboardLabels=defaultRichWhiteboardLabels):string{
 if(object.kind==="arrow"){
  const name=(end:RichWhiteboardEndpoint):string=>{const target=end.object===undefined?undefined:board.objects.find(o=>o.id===end.object);return target?objectName(target,labels):labels.point;};
  const text=oneLine(object.text);
  return labels.arrowFromTo.replace("{from}",name(object.start)).replace("{to}",name(object.end))+(text?`: ${text}`:"");
 }
 if(object.kind==="stroke")return object.label?`${labels.drawing}: ${object.label}`:labels.drawing;
 const text=oneLine(object.text)||labels.empty,kind=object.kind==="sticky"?labels.sticky:object.kind==="shape"?`${labels.shape} (${labels.shapes[object.shape!]})`:labels.text;
 return `${kind}, ${labels.colors[object.color]}: ${text}`;
}

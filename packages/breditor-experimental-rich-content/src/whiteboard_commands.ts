// Rich V6 whiteboards (slice 21): the board commands as pure functions over a stored board element. They state the
// semantics the native owner implements (Rust `whiteboard.rs` actions) and serve tests, the static demo host and
// parity checks: each returns the new board, or throws `TypeError` when the result would be refused, so a refused
// command changes nothing.
import {readWhiteboard,endpointPoint,richWhiteboardKind,richWhiteboardObjectKind,type RichWhiteboardEndpoint} from "./whiteboard.js";
import type {AstNode,ElementNode} from "./model.js";
import type {RichWhiteboardNewObject,RichWhiteboardObjectPatch} from "./whiteboard_view.js";

const prefixed=(properties:Readonly<Record<string,unknown>>):Record<string,unknown>=>Object.fromEntries(Object.entries(properties).map(([k,v])=>[`breditor/${k}`,v]));
const textChildren=(text:string|undefined):AstNode[]=>text?[{kind:"text",text,formats:[]}]:[];
const checked=(node:ElementNode):ElementNode=>{readWhiteboard(node);return node;};
const objectId=(node:AstNode):string|undefined=>node.kind==="element"?node.properties["breditor/object-id"] as string:undefined;

export function insertWhiteboard(blockId:string,title:string,height:number):ElementNode{
 return checked({kind:"element",type:richWhiteboardKind,properties:{"breditor/block-id":blockId,"breditor/title":title,"breditor/board-height":height},children:[]});
}
export function setWhiteboard(board:ElementNode,fields:{readonly title?:string;readonly height?:number}):ElementNode{
 return checked({...board,properties:{...board.properties,...(fields.title!==undefined?{"breditor/title":fields.title}:{}),...(fields.height!==undefined?{"breditor/board-height":fields.height}:{})}});
}
export function addWhiteboardObjects(board:ElementNode,objects:readonly RichWhiteboardNewObject[]):ElementNode{
 const ids=new Set(board.children.map(objectId));
 for(const o of objects){const id=o.properties["object-id"];if(typeof id!=="string"||ids.has(id))throw new TypeError("Whiteboard refused: duplicate-id");ids.add(id);}
 return checked({...board,children:[...board.children,...objects.map(o=>({kind:"element" as const,type:richWhiteboardObjectKind,properties:prefixed(o.properties),children:textChildren(o.text)}))]});
}
const fieldNames:Readonly<Record<string,string>>={geometry:"geometry",z:"z",color:"color",shape:"shape",arrowStart:"arrow-start",arrowEnd:"arrow-end",arrowHead:"arrow-head",line:"line",strokeWidth:"stroke-width",label:"label"};
export function updateWhiteboardObjects(board:ElementNode,patches:readonly RichWhiteboardObjectPatch[]):ElementNode{
 const byId=new Map(patches.map(p=>[p.object,p]));
 if(byId.size!==patches.length)throw new TypeError("Whiteboard refused: duplicate patch");
 const ids=new Set(board.children.map(objectId));
 for(const id of byId.keys())if(!ids.has(id))throw new TypeError("Whiteboard refused: object");
 return checked({...board,children:board.children.map(child=>{
  const patch=byId.get(objectId(child)!);if(!patch||child.kind!=="element")return child;
  const properties:Record<string,unknown>={...child.properties};
  for(const [key,value]of Object.entries(patch)){
   if(key==="object")continue;const name=fieldNames[key];if(!name)throw new TypeError(`Whiteboard refused: unknown field ${key}`);
   if(value===null)delete properties[`breditor/${name}`];else properties[`breditor/${name}`]=value;
  }
  return {...child,properties};
 })});
}
/** Delete objects. Arrows attached to a deleted object keep their cached point and lose the attachment. */
export function deleteWhiteboardObjects(board:ElementNode,ids:readonly string[]):ElementNode{
 const gone=new Set(ids),present=new Set(board.children.map(objectId));
 for(const id of gone)if(!present.has(id))throw new TypeError("Whiteboard refused: object");
 const read=readWhiteboard(board);
 const detach=(end:unknown):unknown=>{const e=end as RichWhiteboardEndpoint;if(e.object===undefined||!gone.has(e.object))return end;const p=endpointPoint(read,e);return {x:p.x,y:p.y};};
 return checked({...board,children:board.children.filter(c=>!gone.has(objectId(c)!)).map(child=>{
  if(child.kind!=="element"||child.properties["breditor/object-kind"]!=="arrow")return child;
  return {...child,properties:{...child.properties,"breditor/arrow-start":detach(child.properties["breditor/arrow-start"]),"breditor/arrow-end":detach(child.properties["breditor/arrow-end"])}};
 })});
}
export function setWhiteboardObjectText(board:ElementNode,id:string,text:string):ElementNode{
 if(!board.children.some(c=>objectId(c)===id))throw new TypeError("Whiteboard refused: object");
 return checked({...board,children:board.children.map(c=>objectId(c)===id&&c.kind==="element"?{...c,children:textChildren(text)}:c)});
}

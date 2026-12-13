/** Rich V6 slice 21: a board where the target has no drawing (DOCX, ODT) is its title as a caption, then each
 * object's description as a bullet list in reading order (`whiteboard-drawing`). The list is ordinary native
 * JSON, so each writer renders it with its own list rules. */
import {ConversionFailure,fail} from "./budget.js";
import {describeObject,readWhiteboard,readingOrder,whiteboardStoredProperties,type RichWhiteboardStoredElement} from "./whiteboard.js";
import {exportWhiteboardSvg} from "./whiteboard_svg.js";

interface FallbackText {kind:"text";text:string;formats:[]}
interface FallbackElement {kind:"element";type:string;entityId:null;properties:Record<string,unknown>;children:(FallbackElement|FallbackText)[]}
export interface WhiteboardFallback {readonly caption:FallbackElement;readonly list:FallbackElement|undefined;
  /** The board's deterministic SVG (the `exportWhiteboardImage` input) and the synthetic picture that holds its PNG. */
  readonly svg:string;readonly picture:FallbackElement}
/** Host rasterizer for a board's SVG (Breditor ships none): PNG, JPEG or GIF bytes, or `undefined` for text only. */
export type WhiteboardImageHook=(svg:string)=>Uint8Array|undefined;
/** The asynchronous form, resolved for every board before the synchronous writer runs. */
export type WhiteboardImageLoader=(svg:string)=>Promise<Uint8Array|ArrayBuffer|Blob|undefined>|Uint8Array|ArrayBuffer|Blob|undefined;

const paragraph=(id:string,text:string):FallbackElement=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:text?[{kind:"text",text,formats:[]}]:[]});

export function whiteboardFallback(node:unknown):WhiteboardFallback {
  let board;try{board=readWhiteboard(node as RichWhiteboardStoredElement);}catch{return fail("invalid-source");}
  const items=readingOrder(board).map(object=>({kind:"element" as const,type:"breditor/list-item",entityId:null,properties:{"breditor/block-id":`${board.id}-${object.id}`},
    children:[paragraph(`${board.id}-${object.id}-p`,describeObject(board,object))]}));
  const svg=exportWhiteboardSvg(board,{stored:whiteboardStoredProperties(node as RichWhiteboardStoredElement)});
  // A reserved asset binding (`\u0001` never occurs in a stored id) keys the PNG in the writer's picture table.
  const picture:FallbackElement={kind:"element",type:"breditor/image",entityId:null,properties:{"breditor/block-id":`${board.id}-image`,"breditor/image-id":`${board.id}-image`,
    "breditor/asset-id":`\u0001whiteboard\u0000${board.id}`,"breditor/asset-generation":"svg","breditor/decorative":false,"breditor/alt-text":board.title||"Whiteboard"},children:[]};
  return {svg,picture,caption:paragraph(`${board.id}-caption`,board.title),
    list:items.length?{kind:"element",type:"breditor/bullet-list",entityId:null,properties:{"breditor/block-id":`${board.id}-list`},children:items}:undefined};
}

/** Every board's SVG in a document root, in document order (for the asynchronous export path). */
export function whiteboardSvgs(root:unknown):string[] {
  const out:string[]=[],walk=(node:unknown)=>{
    if(node===null||typeof node!=="object")return;const element=node as {type?:unknown;children?:unknown};
    if(element.type==="breditor/whiteboard"){out.push(whiteboardFallback(node).svg);return;}
    if(Array.isArray(element.children))for(const child of element.children)walk(child);
  };
  walk(root);return out;
}
/** Run an asynchronous image loader once per distinct board SVG; bytes are copied and bounded like image bytes. */
export async function loadWhiteboardImages(root:unknown,loader:WhiteboardImageLoader,thisArg:unknown,limits:{readonly imageBytes:number}):Promise<WhiteboardImageHook> {
  if(typeof loader!=="function")throw new ConversionFailure("asset-policy");
  const loaded=new Map<string,Uint8Array|undefined>();
  for(const svg of whiteboardSvgs(root)){
    if(loaded.has(svg))continue;
    let value:Uint8Array|ArrayBuffer|Blob|undefined;
    try{value=await Reflect.apply(loader,thisArg,[svg]);}catch{throw new ConversionFailure("asset-policy");}
    let bytes:Uint8Array|undefined;
    if(value===undefined)bytes=undefined;
    else if(value instanceof Uint8Array)bytes=new Uint8Array(value);
    else if(value instanceof ArrayBuffer)bytes=new Uint8Array(value.slice(0));
    else if(typeof Blob!=="undefined"&&value instanceof Blob){if(value.size>limits.imageBytes)throw new ConversionFailure("resource-limit");bytes=new Uint8Array(await value.arrayBuffer());}
    else throw new ConversionFailure("asset-policy");
    if(bytes&&bytes.length>limits.imageBytes)throw new ConversionFailure("resource-limit");
    loaded.set(svg,bytes);
  }
  return svg=>loaded.get(svg);
}

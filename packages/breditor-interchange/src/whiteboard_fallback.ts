/** Rich V6 slice 21: a board where the target has no drawing (DOCX, ODT) is its title as a caption, then each
 * object's description as a bullet list in reading order (`whiteboard-drawing`). The list is ordinary native
 * JSON, so each writer renders it with its own list rules. */
import {fail} from "./budget.js";
import {describeObject,readWhiteboard,readingOrder,type RichWhiteboardStoredElement} from "./whiteboard.js";

interface FallbackText {kind:"text";text:string;formats:[]}
interface FallbackElement {kind:"element";type:string;entityId:null;properties:Record<string,unknown>;children:(FallbackElement|FallbackText)[]}
export interface WhiteboardFallback {readonly caption:FallbackElement;readonly list:FallbackElement|undefined}

const paragraph=(id:string,text:string):FallbackElement=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:text?[{kind:"text",text,formats:[]}]:[]});

export function whiteboardFallback(node:unknown):WhiteboardFallback {
  let board;try{board=readWhiteboard(node as RichWhiteboardStoredElement);}catch{return fail("invalid-source");}
  const items=readingOrder(board).map(object=>({kind:"element" as const,type:"breditor/list-item",entityId:null,properties:{"breditor/block-id":`${board.id}-${object.id}`},
    children:[paragraph(`${board.id}-${object.id}-p`,describeObject(board,object))]}));
  return {caption:paragraph(`${board.id}-caption`,board.title),
    list:items.length?{kind:"element",type:"breditor/bullet-list",entityId:null,properties:{"breditor/block-id":`${board.id}-list`},children:items}:undefined};
}

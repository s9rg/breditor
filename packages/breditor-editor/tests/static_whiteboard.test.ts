import {describe,expect,it} from "vitest";
import {renderStaticDocument,StaticDocumentError} from "../src/static_document.js";
import {exportWhiteboardSvg,readWhiteboard,whiteboardStoredProperties} from "@breditor/experimental-rich-content/rendering";
import {el,envelope,p,text,type Json} from "./static_document_fixture.js";

// Rich V6 whiteboards (docs/RICH_LANGUAGE_V6.md slice 21) in the static renderer: the same figure and SVG as HTML
// export, with the board admitted whole under the shared law.
// Objects carry a block identity like every native block (`o-<object id>`).
const object=(fields:Json,words?:string):Json=>el("whiteboard-object",{"block-id":`o-${String(fields["object-id"]).toLowerCase()}`,...fields},words?[text(words)]:[]);
const board=(objects:Json[],fields:Json={}):Json=>el("whiteboard",{"block-id":"wb",title:"Plan <1>","board-height":480,...fields},objects);
const html=(children:Json[],options={})=>renderStaticDocument(envelope(children),{fragment:true,...options});
const code=(run:()=>unknown):string=>{try{run();}catch(error){expect(error).toBeInstanceOf(StaticDocumentError);return (error as StaticDocumentError).code;}throw new Error("expected a StaticDocumentError");};
const objects=[
 object({"object-id":"a","object-kind":"sticky",z:"h",geometry:[0,0,160,120,0]},"Idea"),
 object({"object-id":"c","object-kind":"arrow",z:"j","arrow-start":{anchor:"right",object:"a",x:160,y:60},"arrow-end":{x:300,y:60}}),
];

describe("static renderer: rich V6 whiteboards",()=>{
 it("writes the board figure with the export SVG, at the root and in a quote",()=>{
  const out=html([board(objects),p("b",[text("After")])],{blockIds:false});
  const stored={kind:"element" as const,type:"breditor/whiteboard",properties:{"breditor/block-id":"wb","breditor/title":"Plan <1>","breditor/board-height":480},
   children:(objects as {properties:Record<string,unknown>;children:{kind:"text";text:string;formats:[]}[]}[]).map(o=>({kind:"element" as const,type:"breditor/whiteboard-object",properties:o.properties,children:o.children}))};
  const svg=exportWhiteboardSvg(readWhiteboard(stored),{stored:whiteboardStoredProperties(stored)});
  expect(out.startsWith(`<figure data-breditor-whiteboard="" data-board-height="480">${svg}<figcaption>Plan &lt;1&gt;</figcaption></figure>`)).toBe(true);
  expect(html([board(objects)])).toContain('<figure data-breditor-whiteboard="" data-rich-block="wb" data-board-height="480">');
  expect(html([el("blockquote",{"block-id":"q"},[board(objects)])])).toContain("<blockquote");
 });
 it("refuses a board outside the law and boards where the design does not admit them",()=>{
  expect(code(()=>html([board([object({"object-id":"A","object-kind":"sticky",z:"h",geometry:[0,0,160,120,0]})])]))).toBe("property");
  expect(code(()=>html([board([object({"object-id":"a","object-kind":"arrow",z:"h","arrow-start":{x:0,y:0},"arrow-end":{x:1,y:1,object:"zz",anchor:"left"}})])]))).toBe("property");
  expect(code(()=>html([board([object({"object-id":"a","object-kind":"sticky",z:"h",geometry:[0,0,160,120,0],script:"x"})])]))).toBe("property");
  expect(code(()=>html([el("bullet-list",{"block-id":"l"},[el("list-item",{"block-id":"i"},[board(objects)])])]))).toBe("grammar");
 });
});

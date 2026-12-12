import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {rootOf} from "./docx_import_support.js";
import {exportDocx,exportDocxWithImages} from "../src/docx.js";
import {exportOdt,exportOdtWithImages} from "../src/odt.js";
import {exportEpub} from "../src/epub.js";
import {unzip} from "./docx_support.js";

/** Rich V6 whiteboards (docs/RICH_LANGUAGE_V6.md slice 21) through HTML and Markdown. Parser-unit staging owners:
 * V6 (`supportsWhiteboards`) and an older owner; native admission and the byte-identical Rust export are covered by
 * the Rust tests and goldens in the build's native layer. */
function owner(whiteboards:boolean):InterchangeOwner{
 return {supportsClipboardInterchange:()=>true,...(whiteboards?{supportsWhiteboards:()=>true}:{}),
  admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
  validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J=any;
const object=(properties:Record<string,unknown>,text?:string)=>({kind:"element",type:"breditor/whiteboard-object",entityId:null,
 properties:{"breditor/block-id":`o-${String(properties["object-id"])}`,...Object.fromEntries(Object.entries(properties).map(([k,v])=>[`breditor/${k}`,v]))},children:text?[{kind:"text",text,formats:[]}]:[]});
const board=(objects:J[],title="Plan & <goals>")=>({kind:"element",type:"breditor/whiteboard",entityId:null,properties:{"breditor/block-id":"b","breditor/board-height":480,"breditor/title":title},children:objects});
const paragraph=(id:string,text:string)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:[{kind:"text",text,formats:[]}]});
const doc=(children:J[])=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children});
const objects=[
 object({"object-id":"a","object-kind":"sticky",z:"h",geometry:[0,0,160,120,0]},"Idea\nsecond"),
 object({"object-id":"b","object-kind":"shape",z:"i",color:"green",geometry:[300,0,160,120,15],shape:"diamond"},"Plan \"x\" <y>"),
 object({"object-id":"c","object-kind":"arrow",z:"j","arrow-start":{x:160,y:60,object:"a",anchor:"right"},"arrow-end":{x:300,y:60,object:"b",anchor:"left"},"arrow-head":"both",line:"dashed"},"then"),
 object({"object-id":"d","object-kind":"stroke",z:"k",geometry:[0,200],path:[0,0,10,5,20,0],"stroke-width":5,label:"Squiggle"}),
 object({"object-id":"e","object-kind":"text",z:"g",geometry:[0,300,200,40,0]}),
];
const clipboard=(children:J[])=>JSON.stringify({kind:"flow",document:{root:doc(children)}});
// Child order carries no meaning (export draws in stacking order, so import restores that order): compare by id.
// Block identities are fresh on import (boards and objects alike), so they are left out too.
const anonymous=(n:J)=>({...n,properties:Object.fromEntries(Object.entries(n.properties).filter(([k])=>k!=="breditor/block-id"))});
const stripped=(root:J)=>root.children.filter((n:J)=>n.type==="breditor/whiteboard").map((n:J)=>({...anonymous(n),
 children:[...n.children].sort((p:J,q:J)=>p.properties["breditor/object-id"]<q.properties["breditor/object-id"]?-1:1).map(anonymous)}));
const codes=(r:{losses:readonly {code:string;count:number}[]})=>Object.fromEntries(r.losses.map(l=>[l.code,l.count]));

describe("rich V6 whiteboards: shared value law",()=>{
 it("keeps the law and the SVG drawing byte-identical copies of the rich-content modules",()=>{
  for(const file of ["whiteboard.ts","whiteboard_svg.ts"]){
   const ours=readFileSync(new URL(`../src/${file}`,import.meta.url),"utf8"),theirs=readFileSync(new URL(`../../breditor-experimental-rich-content/src/${file}`,import.meta.url),"utf8");
   expect(ours,file).toBe(theirs);
  }
 });
});

describe("rich V6 whiteboards: HTML",()=>{
 it("exports a marked figure with the deterministic SVG and round-trips exactly on a V6 owner",()=>{
  const html=createRichInterchange(owner(true)).exportHtml(clipboard([board(objects),paragraph("p","After")]));
  if(!html.ok)throw Error(html.error);
  expect(html.losses).toEqual([]);
  expect(html.value.startsWith('<figure data-breditor-whiteboard="" data-board-height="480"><svg xmlns="http://www.w3.org/2000/svg" version="1.1" viewBox=')).toBe(true);
  expect(html.value).toContain('<figcaption>Plan &amp; &lt;goals&gt;</figcaption></figure>');
  expect(html.value).toContain("Arrow from Idea second to Plan &quot;x&quot; &lt;y&gt;: then".replace(/&quot;/g,'"'));
  for(const banned of ["<script","href=","foreignObject"," on"])expect(html.value).not.toContain(banned);
  const back=rootOf(createRichInterchange(owner(true)).importHtml(html.value));
  expect(stripped(back)).toEqual(stripped(doc([board(objects)])));
  expect(back.children.at(-1)).toMatchObject({type:"breditor/paragraph"});
  const again=createRichInterchange(owner(true)).exportHtml(JSON.stringify({kind:"flow",document:{root:back}}));
  // Exporting the reimported board gives the same bytes, up to its new block id in the SVG id prefix.
  const id=(back.children[0] as J).properties["breditor/block-id"];
  expect(again.ok&&again.value.replaceAll(`wb-${id}-`,"wb-b-")).toBe(html.value);
 });
 it("reports clipped text, refuses an inadmissible stored board, and leaves foreign SVG and older owners alone",()=>{
  const long=createRichInterchange(owner(true)).exportHtml(clipboard([board([object({"object-id":"a","object-kind":"sticky",z:"h",geometry:[0,0,80,40,0]},"a line far too long for this note")])]));
  expect(long.ok&&codes(long)).toEqual({"whiteboard-text-wrap":1});
  const bad=createRichInterchange(owner(true)).exportHtml(clipboard([board([object({"object-id":"A","object-kind":"sticky",z:"h",geometry:[0,0,80,40,0]})])]));
  expect(bad.ok).toBe(false);
  const html=createRichInterchange(owner(true)).exportHtml(clipboard([board(objects)]));
  if(!html.ok)throw Error(html.error);
  const older=rootOf(createRichInterchange(owner(false)).importHtml(html.value));
  expect(older.children.some((n:J)=>n.type==="breditor/whiteboard")).toBe(false);
  // A tampered figure (an object outside the law) is not imported as a board.
  const tampered=html.value.replace('data-z="h"','data-z="H"');
  expect(rootOf(createRichInterchange(owner(true)).importHtml(tampered)).children.some((n:J)=>n.type==="breditor/whiteboard")).toBe(false);
  const foreign=rootOf(createRichInterchange(owner(true)).importHtml('<figure><svg viewBox="0 0 10 10"><g data-breditor-object="a"><rect width="5" height="5"></rect></g></svg><figcaption>Chart</figcaption></figure>'));
  expect(foreign.children.some((n:J)=>n.type==="breditor/whiteboard")).toBe(false);
 });
});

describe("rich V6 whiteboards: Markdown",()=>{
 it("keeps the board as an HTML block with markdown-feature, and it imports back",()=>{
  const md=createRichInterchange(owner(true)).exportMarkdown(clipboard([board(objects),paragraph("p","After")]));
  if(!md.ok)throw Error(md.error);
  expect(codes(md)).toEqual({"markdown-feature":1});
  expect(md.value).toContain("<figure data-breditor-whiteboard");
  expect(md.value).not.toMatch(/\n\s*\n[^\n]*<\/svg>/);
  const back=rootOf(createRichInterchange(owner(true)).importMarkdown(md.value));
  expect(stripped(back)).toEqual(stripped(doc([board(objects)])));
 });
});

describe("rich V6 whiteboards: DOCX, ODT and EPUB",()=>{
 const source=JSON.stringify({format:"breditor/document",formatVersion:2,root:doc([board(objects),paragraph("p","After")])});
 const part=(bytes:Uint8Array,name:string)=>new TextDecoder().decode(new Map(unzip(bytes).map(file=>[file.name,file.data])).get(name));
 it("writes the title as a caption and the object texts as a list in reading order, with whiteboard-drawing",()=>{
  const word=exportDocx(source);if(!word.ok)throw Error(word.error);
  expect(word.losses.map(l=>l.code)).toContain("whiteboard-drawing");
  const xml=part(word.value,"word/document.xml");
  expect(xml).toMatch(/<w:pStyle w:val="Caption"\/>.*Plan &amp; &lt;goals&gt;/);
  const order=["Shape (diamond), green: Plan","Sticky note, yellow: Idea second","Arrow from Idea second to Plan","Drawing: Squiggle","Text, black"].map(s=>xml.indexOf(s.replace(/&/g,"&amp;")));
  // Reading order is top-to-bottom, then left-to-right, by bounds (the rotated shape reaches highest).
  expect(order.every(i=>i>0)).toBe(true);expect([...order].sort((a,b)=>a-b)).toEqual(order);
  expect(xml).toContain("<w:numPr>");
  const odf=exportOdt(source);if(!odf.ok)throw Error(odf.error);
  expect(odf.losses.map(l=>l.code)).toContain("whiteboard-drawing");
  const content=part(odf.value,"content.xml");
  expect(content).toMatch(/text:style-name="Caption"[^>]*>Plan &amp; &lt;goals&gt;/);
  expect(content).toContain("<text:list");
  expect(content).toContain("Sticky note, yellow: Idea");
 });
 it("keeps the inline SVG in EPUB with no loss",()=>{
  const epub=exportEpub(source,{title:"Board",language:"en",identifier:"urn:uuid:5e1f3c2a-0000-4000-8000-000000000002",modified:"2026-12-12T00:00:00Z"});
  if(!epub.ok)throw Error(epub.error);
  expect(epub.losses).toEqual([]);
  const chapter=part(epub.value,"EPUB/chapter-1.xhtml");
  expect(chapter).toContain('<figure data-breditor-whiteboard="" data-board-height="480"><svg xmlns="http://www.w3.org/2000/svg"');
  expect(chapter).toContain("<figcaption>Plan &amp; &lt;goals&gt;</figcaption>");
 });
 it("places the host's raster of the board SVG above the list through exportWhiteboardImage",async ()=>{
  // A 1×1 GIF: the writers sniff PNG, JPEG and GIF.
  const gif=new Uint8Array([0x47,0x49,0x46,0x38,0x39,0x61,1,0,1,0,0,0,0,0x2c,0,0,0,0,1,0,1,0,0,2,2,0x44,1,0,0x3b]);
  const seen:string[]=[];
  const word=exportDocx(source,{exportWhiteboardImage:svg=>{seen.push(svg);return gif;}});if(!word.ok)throw Error(word.error);
  expect(seen).toHaveLength(1);expect(seen[0]!.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
  const files=unzip(word.value).map(f=>f.name);
  expect(files).toContain("word/media/image1.gif");
  const xml=part(word.value,"word/document.xml");
  expect(xml.indexOf("<w:drawing>")).toBeGreaterThan(-1);
  expect(xml.indexOf("<w:drawing>")).toBeLessThan(xml.indexOf("Sticky note"));
  expect(xml).toContain('descr="Plan &amp; &lt;goals&gt;"');
  expect(word.losses.map(l=>l.code)).not.toContain("image-reference");
  const odf=exportOdt(source,{exportWhiteboardImage:()=>gif});if(!odf.ok)throw Error(odf.error);
  expect(unzip(odf.value).some(f=>f.name.startsWith("Pictures/"))).toBe(true);
  // Text only when the host declines; a throwing host fails with asset-policy.
  const declined=exportDocx(source,{exportWhiteboardImage:()=>undefined});
  expect(declined.ok&&unzip(declined.value).some(f=>f.name.startsWith("word/media/"))).toBe(false);
  expect(declined.ok&&declined.losses.map(l=>l.code)).not.toContain("image-reference");
  const thrown=exportOdt(source,{exportWhiteboardImage:()=>{throw Error("no");}});
  expect(!thrown.ok&&thrown.error).toBe("asset-policy");
  // The asynchronous paths resolve the loader once per board before writing.
  const later=await exportDocxWithImages(source,{exportWhiteboardImage:async()=>gif.buffer.slice(0)});
  expect(later.ok&&unzip(later.value).map(f=>f.name)).toContain("word/media/image1.gif");
  const laterOdt=await exportOdtWithImages(source,{exportWhiteboardImage:async()=>gif});
  expect(laterOdt.ok&&unzip(laterOdt.value).some(f=>f.name.startsWith("Pictures/"))).toBe(true);
 });
});

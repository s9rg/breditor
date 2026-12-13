import {describe,it,expect} from "vitest";
import {createRichInterchange,exportEmailHtml,type InterchangeOwner} from "../src/index.js";
import {exportDocx} from "../src/docx.js";
import {importDocx} from "../src/docx_import.js";
import {unzip} from "./docx_support.js";
import {rootOf,stagingOwner} from "./docx_import_support.js";
import {PNG} from "./docx_import_png.js";

/** Rich V6 image layout through HTML, email HTML, Markdown and DOCX. Parser-unit staging owners; native admission
 * (the closed token) is covered by the Rust tests. */
function owner(layout:boolean):InterchangeOwner{
 return {supportsClipboardInterchange:()=>true,...(layout?{supportsImageLayout:()=>true}:{}),
  admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
  validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
}
const adapter=(layout:boolean)=>createRichInterchange(owner(layout),{resolveImage:({src})=>({asset:src.replace(/[^A-Za-z0-9]/g,"-"),generation:"g"}),exportImage:()=>"https://cdn.example/a.png"});
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J=any;
const image=(id:string,layout?:number)=>({kind:"element",type:"breditor/image",entityId:null,properties:{"breditor/block-id":`b-${id}`,"breditor/image-id":id,"breditor/asset-id":"asset","breditor/asset-generation":"g","breditor/decorative":false,"breditor/alt-text":id,...(layout?{"breditor/image-layout":layout}:{})},children:[]});
const doc=(...nodes:unknown[])=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children:nodes});
const clipboard=(...nodes:unknown[])=>JSON.stringify({kind:"flow",document:{root:doc(...nodes)}});
const imported=(value:{ok:boolean;value?:{structuredJson:string}}):J=>{if(!value.ok||!value.value)throw Error("import failed");return JSON.parse(value.value.structuredJson).document.root;};
const layouts=(root:J):unknown[]=>root.children.filter((n:J)=>n.type==="breditor/image").map((n:J)=>n.properties["breditor/image-layout"]);

describe("rich V6 image layout: HTML",()=>{
 it("exports logical floats and an inline block, and imports them back",()=>{
  const html=adapter(true).exportHtml(clipboard(image("s",2),image("e",3),image("i",4),image("b")));
  if(!html.ok)throw Error(html.error);
  expect(html.value).toContain('<figure style="float:inline-start;margin-inline-end:16px"><img src="https://cdn.example/a.png" alt="s"></figure>');
  expect(html.value).toContain('<figure style="float:inline-end;margin-inline-start:16px">');
  expect(html.value).toContain('<figure style="display:inline-block">');
  expect(html.value).toContain('<figure><img src="https://cdn.example/a.png" alt="b"></figure>');
  const back=adapter(true).importHtml(html.value);
  expect(layouts(imported(back))).toEqual([2,3,4,undefined]);
  expect(back.ok&&back.losses).toEqual([]);
 });
 it("reads physical floats on an image or its figure; an older owner keeps a block image",()=>{
  const source='<p><img src="a.png" alt="L" style="float:left"></p><figure style="float:right"><img src="b.png" alt="R"><figcaption>Cap</figcaption></figure><img src="c.png" alt="I" style="display:inline-block">';
  expect(layouts(imported(adapter(true).importHtml(source)))).toEqual([2,3,4]);
  expect(layouts(imported(adapter(false).importHtml(source)))).toEqual([undefined,undefined,undefined]);
 });
 it("swaps physical floats in right-to-left content and ignores a stylesheet display reset",()=>{
  expect(layouts(imported(adapter(true).importHtml('<div dir="rtl"><img src="a.png" alt="L" style="float:left"><img src="b.png" alt="R" style="float:right"></div>')))).toEqual([3,2]);
  expect(layouts(imported(adapter(true).importHtml('<style>img{display:inline-block}</style><img src="a.png" alt="A">')))).toEqual([undefined]);
 });
 it("keeps a laid-out image as exact HTML in Markdown",()=>{
  const markdown=adapter(true).exportMarkdown(clipboard(image("s",2)));
  if(!markdown.ok)throw Error(markdown.error);
  expect(markdown.value).toContain('<figure style="float:inline-start;margin-inline-end:16px">');
 });
});

describe("rich V6 image layout: email HTML",()=>{
 it("floats to physical sides by the email direction",()=>{
  const ltr=exportEmailHtml(owner(true),clipboard(image("s",2),image("e",3)),{exportImage:()=>"https://cdn.example/a.png"});
  const rtl=exportEmailHtml(owner(true),clipboard(image("s",2)),{exportImage:()=>"https://cdn.example/a.png",page:{title:"T",direction:"rtl"}});
  if(!ltr.ok||!rtl.ok)throw Error("email export failed");
  expect(ltr.value).toMatch(/<figure style="[^"]*;float:left;margin-right:16px">/u);
  expect(ltr.value).toMatch(/<figure style="[^"]*;float:right;margin-left:16px">/u);
  expect(rtl.value).toMatch(/<figure style="[^"]*;float:right;margin-left:16px">/u);
 });
});

describe("rich V6 image layout: DOCX",()=>{
 it("anchors a wrapped image with square wrapping and imports it back for a capable owner",async()=>{
  const word=exportDocx(JSON.stringify({format:"breditor/document",formatVersion:2,root:doc(image("s",2),image("e",3),image("i",4))}),{image:()=>PNG});
  if(!word.ok)throw Error(word.error);
  const xml=new TextDecoder().decode(unzip(word.value).find(file=>file.name==="word/document.xml")!.data);
  expect(xml).toContain("<wp:positionH relativeFrom=\"column\"><wp:align>left</wp:align></wp:positionH>");
  expect(xml).toContain("<wp:align>right</wp:align>");
  expect(xml.match(/<wp:wrapSquare wrapText="bothSides"\/>/gu)).toHaveLength(2);
  expect(xml.match(/<wp:inline /gu)).toHaveLength(1);
  const host={image:()=>({asset:"asset",generation:"g"})};
  const staged=stagingOwner();(staged.owner as {supportsImageLayout?:()=>boolean}).supportsImageLayout=()=>true;
  const capable=await importDocx(staged.owner,word.value,host);
  expect(layouts(rootOf(capable))).toEqual([2,3,undefined]);
  expect(capable.ok&&capable.losses).toEqual([]);
  const older=await importDocx(stagingOwner().owner,word.value,host);
  expect(layouts(rootOf(older))).toEqual([undefined,undefined,undefined]);
  expect(older.ok&&older.losses.some(loss=>loss.code==="style-approximation")).toBe(true);
 });
});

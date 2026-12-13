import {describe,it,expect,vi} from "vitest";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {exportDocx} from "../src/docx.js";
import {exportOdt} from "../src/odt.js";
import {exportPortableHtml} from "../src/portable_html.js";
import {unzip} from "./docx_support.js";
import {PNG} from "./docx_import_png.js";

/** Rich V6 reference images through HTML, Markdown, DOCX and ODT. Parser-unit staging owners; native admission (the
 * URL law, one source per image) is covered by the Rust tests. */
function owner(references:boolean):InterchangeOwner{
 return {supportsClipboardInterchange:()=>true,...(references?{supportsImageReferences:()=>true}:{}),
  admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
  validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
}
const asked:string[]=[];
const adapter=(references:boolean,origins?:string[])=>createRichInterchange(owner(references),{resolveImage:({src})=>{asked.push(src);return {asset:"registered",generation:"g"};},
 exportImage:()=>"https://cdn.example/asset.png",...(origins?{imageReferencePolicy:{origins}}:{})});
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J=any;
const reference=(id:string,src:string)=>({kind:"element",type:"breditor/image",entityId:null,properties:{"breditor/block-id":`b-${id}`,"breditor/image-id":id,"breditor/image-src":src,"breditor/decorative":false,"breditor/alt-text":id},children:[]});
const doc=(...nodes:unknown[])=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children:nodes});
const clipboard=(...nodes:unknown[])=>JSON.stringify({kind:"flow",document:{root:doc(...nodes)}});
const imported=(value:{ok:boolean;value?:{structuredJson:string}}):J=>{if(!value.ok||!value.value)throw Error("import failed");return JSON.parse(value.value.structuredJson).document.root;};
const sources=(root:J):unknown[]=>root.children.filter((n:J)=>n.type==="breditor/image").map((n:J)=>n.properties["breditor/image-src"]??n.properties["breditor/asset-id"]);

describe("rich V6 reference images: HTML and Markdown",()=>{
 it("exports the stored URL unchanged, with or without an image policy",()=>{
  const plain=createRichInterchange(owner(true)).exportHtml(clipboard(reference("a","https://images.example.com/a.png?x=1&y=2")));
  expect(plain.ok&&plain.value).toBe('<figure><img src="https://images.example.com/a.png?x=1&amp;y=2" alt="a"></figure>');
  expect(plain.ok&&plain.losses).toEqual([]);
  const markdown=adapter(true).exportMarkdown(clipboard(reference("a","https://images.example.com/a.png")));
  expect(markdown.ok&&markdown.value).toBe("![a](<https://images.example.com/a.png>)");
 });
 it("keeps reference images outside the host-owned rendition policy",()=>{
  const resolve=vi.fn(),allowUrl=vi.fn();
  const adapter=createRichInterchange(owner(true),{imageRenditions:{resolve,allowUrl}});
  const published=adapter.exportHtml(clipboard(reference("a","https://images.example.com/a.png")));
  expect(published.ok&&published.value).toBe('<figure><img src="https://images.example.com/a.png" alt="a"></figure>');
  expect(resolve).not.toHaveBeenCalled();
  expect(allowUrl).not.toHaveBeenCalled();
 });
 it("imports an admitted origin as a reference image without asking resolveImage",()=>{
  asked.length=0;
  const source='<img src="HTTPS://Images.Example.COM/a.png" alt="A"><img src="https://elsewhere.example.net/b.png" alt="B"><img src="https://localhost/c.png" alt="C">';
  expect(sources(imported(adapter(true,["https://images.example.com"]).importHtml(source)))).toEqual(["https://images.example.com/a.png","registered","registered"]);
  expect(asked).toEqual(["https://elsewhere.example.net/b.png","https://localhost/c.png"]);
  // No policy, or an owner without reference images, keeps the registry path.
  expect(sources(imported(adapter(true).importHtml(source)))).toEqual(["registered","registered","registered"]);
  expect(sources(imported(adapter(false,["https://images.example.com"]).importHtml(source)))).toEqual(["registered","registered","registered"]);
  expect(()=>adapter(true,["http://images.example.com"])).toThrow(TypeError);
 });
});

describe("rich V6 reference images: portable HTML",()=>{
 it("keeps the stored URL and loads no raster for it",async()=>{
  const loaded:unknown[]=[];
  const out=await exportPortableHtml(owner(true),clipboard(reference("a","https://images.example.com/a.png")),{loadImage:binding=>{loaded.push(binding);return undefined;}});
  if(!out.ok)throw Error(out.error);
  expect(out.value).toContain('<img src="https://images.example.com/a.png" alt="a">');
  expect(loaded).toEqual([]);
 });
});

describe("rich V6 reference images: DOCX and ODT",()=>{
 const source=JSON.stringify({format:"breditor/document",formatVersion:2,root:doc(reference("a","https://images.example.com/a.png"))});
 it("keep the alternative text and report image-reference (no packaged bytes)",()=>{
  const word=exportDocx(source,{image:()=>PNG});
  if(!word.ok)throw Error(word.error);
  expect(word.losses.map(loss=>loss.code)).toContain("image-reference");
  const xml=new TextDecoder().decode(unzip(word.value).find(file=>file.name==="word/document.xml")!.data);
  expect(xml).toContain(">a</w:t>");expect(xml).not.toContain("<w:drawing>");
  expect(unzip(word.value).some(file=>file.name.startsWith("word/media/"))).toBe(false);
  const odt=exportOdt(source,{image:()=>PNG});
  if(!odt.ok)throw Error(odt.error);
  expect(odt.losses.map(loss=>loss.code)).toContain("image-reference");
 });
});

import {describe,it,expect} from "vitest";
import {createRichInterchange,type InterchangeOptions,type InterchangeOwner} from "../src/index.js";
import {exportDocx} from "../src/docx.js";
import {exportOdt} from "../src/odt.js";
import {unzip} from "./docx_support.js";
import {rootOf} from "./docx_import_support.js";

/** Rich V6 embeds (docs/RICH_LANGUAGE_V6.md slice 12) through HTML, Markdown, DOCX and ODT. Parser-unit staging
 * owners: V6 (`supportsEmbeds`) and an older owner; native admission and the byte-identical Rust export are covered
 * by the Rust tests and goldens. */
function owner(embeds:boolean):InterchangeOwner{
 return {supportsClipboardInterchange:()=>true,...(embeds?{supportsEmbeds:()=>true}:{}),
  admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
  validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J=any;
const embed=(id:string,fields:Record<string,unknown>)=>({kind:"element",type:"breditor/embed",entityId:null,properties:{"breditor/block-id":id,...Object.fromEntries(Object.entries(fields).map(([k,v])=>[`breditor/${k}`,v]))},children:[]});
const paragraph=(id:string,text:string)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:[{kind:"text",text,formats:[]}]});
const doc=(children:J[])=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children});
const body=[
 embed("v",{"embed-kind":"video",provider:"youtube","provider-media":"video","provider-id":"dQw4w9WgXcQ",start:90,privacy:true,title:"Talk"}),
 embed("f",{"embed-kind":"iframe",url:"https://maps.example/embed",title:"Map",width:600,height:450}),
 embed("m",{"embed-kind":"math",source:"\\frac{a}{b}"}),
 embed("g",{"embed-kind":"mermaid",source:"graph TD\n A-->B",title:"Flow"}),
 embed("h",{"embed-kind":"html",source:'<p title="x">Hi <b>there</b></p>'}),
 embed("a",{"embed-kind":"audio","asset-id":"song","asset-generation":"g1",title:"Song"}),
 paragraph("p","After"),
];
const clipboard=JSON.stringify({kind:"flow",document:{root:doc(body)}});
const fields=(root:J)=>root.children.filter((n:J)=>n.type==="breditor/embed").map((n:J)=>Object.fromEntries(Object.entries(n.properties).filter(([k])=>k!=="breditor/block-id").map(([k,v])=>[k.slice(9),v])));
const codes=(r:{losses:readonly {code:string;count:number}[]})=>Object.fromEntries(r.losses.map(l=>[l.code,l.count]));
const media:InterchangeOptions={exportImage:({asset,generation})=>`https://cdn.example/${asset}/${generation}`,resolveMedia:({src})=>{const m=/^https:\/\/cdn\.example\/([^/]+)\/([^/]+)$/.exec(src);return m?{asset:m[1]!,generation:m[2]!}:undefined;}};

describe("rich V6 embeds: HTML",()=>{
 it("round-trips every kind on a V6 owner",()=>{
  const html=createRichInterchange(owner(true),media).exportHtml(clipboard);
  if(!html.ok)throw Error(html.error);
  expect(html.losses).toEqual([]);
  const back=rootOf(createRichInterchange(owner(true),media).importHtml(html.value));
  expect(fields(back)).toEqual(fields(doc(body)));
  expect(back.children.at(-1).children[0].text).toBe("After");
 });
 it("keeps the ordinary markup on an older owner",()=>{
  const html=createRichInterchange(owner(true)).exportHtml(clipboard);if(!html.ok)throw Error(html.error);
  const back=rootOf(createRichInterchange(owner(false)).importHtml(html.value));
  expect(back.children.some((n:J)=>n.type==="breditor/embed")).toBe(false);
  expect(JSON.stringify(back)).toContain("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90s");
 });
 it("recognizes provider and https iframes, and host-resolved video and audio",()=>{
  const result=createRichInterchange(owner(true),media).importHtml([
   '<iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=5" title="Clip" width="560" height="315"></iframe>',
   '<iframe src="https://player.vimeo.com/video/76979871"></iframe>',
   '<iframe src="https://widgets.example/w?id=1"></iframe>',
   '<iframe src="http://insecure.example/"></iframe>',
   '<video controls poster="https://cdn.example/still/g2"><source src="https://cdn.example/clip/g1"><track kind="subtitles" srclang="EN" src="https://cdn.example/vtt/g3"></video>',
   '<audio src="https://elsewhere.example/a.mp3"></audio>',
  ].join(""));
  expect(fields(rootOf(result))).toEqual([
   {"embed-kind":"video",provider:"youtube","provider-media":"video","provider-id":"dQw4w9WgXcQ",start:5,privacy:true,title:"Clip",width:560,height:315},
   {"embed-kind":"video",provider:"vimeo","provider-media":"video","provider-id":"76979871"},
   {"embed-kind":"iframe",url:"https://widgets.example/w?id=1",title:"widgets.example"},
   {"embed-kind":"video","asset-id":"clip","asset-generation":"g1","poster-asset-id":"still","poster-asset-generation":"g2","captions-asset-id":"vtt","captions-asset-generation":"g3","captions-language":"en"},
  ]);
  expect(codes(result)).toMatchObject({"media-reference":1,"removed-content":1});
 });
 it("sanitizes marked snippets into the canonical subset and refuses forged fields",()=>{
  const result=createRichInterchange(owner(true)).importHtml('<div data-breditor-embed="html"><P onclick="x()" Title="a">Hi<script>alert(1)</script><img src=x></P></div><figure data-breditor-embed="video" data-provider="youtube" data-provider-media="video" data-provider-id="short"><a href="https://example.com/">Forged</a></figure>');
  const root=rootOf(result);
  expect(fields(root)).toEqual([{"embed-kind":"html",source:'<p title="a">Hi</p>'}]);
  expect(JSON.stringify(root)).toContain("Forged");
  expect(codes(result)["removed-content"]).toBeGreaterThan(0);
 });
});

describe("rich V6 embeds: Markdown, DOCX and ODT",()=>{
 it("fences untitled math and keeps everything else as HTML",()=>{
  const md=createRichInterchange(owner(true)).exportMarkdown(clipboard);if(!md.ok)throw Error(md.error);
  expect(md.value).toContain("```math\n\\frac{a}{b}\n```");
  expect(md.value).toContain('<pre data-breditor-embed="mermaid" title="Flow">');
  expect(codes(md)["markdown-feature"]).toBeGreaterThan(0);
 });
 it("writes plain-text stand-ins in DOCX and ODT",()=>{
  const source=JSON.stringify({format:"breditor/document",formatVersion:2,root:doc(body)});
  const word=exportDocx(source);if(!word.ok)throw Error(word.error);
  const xml=new TextDecoder().decode(new Map(unzip(word.value).map(file=>[file.name,file.data])).get("word/document.xml"));
  expect(xml).toContain("Talk (https://www.youtube.com/watch?v=dQw4w9WgXcQ&amp;t=90s)");
  expect(xml).toContain("\\frac{a}{b}");
  expect(word.losses.some(loss=>loss.code==="unsupported-element")).toBe(true);
  const odf=exportOdt(source);if(!odf.ok)throw Error(odf.error);
  const content=new TextDecoder().decode(new Map(unzip(odf.value).map(file=>[file.name,file.data])).get("content.xml"));
  expect(content).toContain("Map (https://maps.example/embed)");
 });
});

describe("rich V6 embeds: placement through HTML",()=>{
 it("round-trips an alignment and a style token, and drops and reports any other value",()=>{
  const placed=JSON.stringify({kind:"flow",document:{root:doc([embed("m",{"embed-kind":"math",source:"x",align:"center",style:"callout"})])}});
  const html=createRichInterchange(owner(true)).exportHtml(placed);
  if(!html.ok)throw Error(html.error);
  expect(html.value).toContain('<pre data-breditor-embed="math" data-breditor-embed-align="center" data-breditor-embed-style="callout"><code');
  expect(fields(rootOf(createRichInterchange(owner(true)).importHtml(html.value)))).toEqual([{"embed-kind":"math",source:"x",align:"center",style:"callout"}]);
  const hostile=createRichInterchange(owner(true)).importHtml('<pre data-breditor-embed="math" data-breditor-embed-align="left" data-breditor-embed-style="url(https://evil.example/)"><code>x</code></pre>');
  expect(fields(rootOf(hostile))).toEqual([{"embed-kind":"math",source:"x"}]);
  expect(codes(hostile as never)["unsupported-attribute"]).toBe(2);
 });
 it("re-checks stored placement on export",()=>{
  for(const bad of [{align:"left"},{style:"Bad Token"}]){
   const forged=JSON.stringify({kind:"flow",document:{root:doc([embed("m",{"embed-kind":"math",source:"x",...bad})])}});
   const result=createRichInterchange(owner(true)).exportHtml(forged);
   expect(result.ok,JSON.stringify(bad)).toBe(false);
  }
 });
});

describe("rich V6 embeds: equation numbering through HTML",()=>{
 it("numbers equations on export when asked, and import ignores the label",()=>{
  const two=JSON.stringify({kind:"flow",document:{root:doc([embed("m",{"embed-kind":"math",source:"x"}),embed("n",{"embed-kind":"math",source:"\\ce{H2O}"})])}});
  const numbered=createRichInterchange(owner(true),{equationNumbers:true}).exportHtml(two);
  if(!numbered.ok)throw Error(numbered.error);
  expect(numbered.value).toContain('data-equation-number="2"><code class="language-latex">\\ce{H2O}</code><span class="breditor-equation-number">(2)</span></pre>');
  const plain=createRichInterchange(owner(true)).exportHtml(two);
  expect(plain.ok&&plain.value.includes("data-equation-number")).toBe(false);
  expect(fields(rootOf(createRichInterchange(owner(true)).importHtml(numbered.value)))).toEqual([{"embed-kind":"math",source:"x"},{"embed-kind":"math",source:"\\ce{H2O}"}]);
  expect(()=>createRichInterchange(owner(true),{equationNumbers:"yes" as never})).toThrow(TypeError);
 });
});

describe("rich V6 embeds: Markdown reports equation-number instead of numbering",()=>{
 it("reports one equation-number loss per fenced or HTML-written equation instead",()=>{
  const titled=JSON.stringify({kind:"flow",document:{root:doc([embed("m",{"embed-kind":"math",source:"x",title:"Area"}),embed("n",{"embed-kind":"math",source:"y"}),embed("d",{"embed-kind":"mermaid",source:"graph TD"})])}});
  const md=createRichInterchange(owner(true),{equationNumbers:true}).exportMarkdown(titled);
  if(!md.ok)throw Error(md.error);
  expect(md.value).toContain('data-breditor-embed="math"');
  expect(md.value).not.toContain("data-equation-number");
  expect(md.losses).toContainEqual({code:"equation-number",count:2,effect:"loss"});
  const off=createRichInterchange(owner(true)).exportMarkdown(titled);
  expect(off.ok&&off.losses.some(l=>l.code==="equation-number")).toBe(false);
 });
});

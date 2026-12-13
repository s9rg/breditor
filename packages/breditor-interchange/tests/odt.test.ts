import {describe,it,expect} from "vitest";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {deflateSync} from "node:zlib";
import {exportOdt,exportOdtWithImages,odtContentType,odtContractV1,odtImageBindings,type OdtResult} from "../src/odt.js";
import {crc32} from "../src/docx/zip.js";
import {all,kids,parseXml,unzip,type XmlElement} from "./docx_support.js";
/** ODT (ODF 1.3) export of native-shaped documents (docs/DOCUMENT_CONVERSION.md#odt-export). */
type Json=Record<string,unknown>;
let ids=0;
const el=(type:string,properties:Json={},children:unknown[]=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":`b${++ids}`,...Object.fromEntries(Object.entries(properties).map(([k,v])=>[`breditor/${k}`,v]))},children});
const t=(text:string,...formats:Json[])=>({kind:"text",text,formats});
const f=(type:string,properties:Json={})=>({type,properties});
const inline=(local:string,properties:Json={})=>f(local==="strong"?"breditor/strong":`breditor-inline/${local}`,properties);
const p=(...children:unknown[])=>el("paragraph",{},children);
const doc=(...children:unknown[])=>JSON.stringify({format:"breditor/document",formatVersion:2,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children}});
const cell=(column:string,header:boolean,...children:unknown[])=>el("table-cell",{"column-id":column,header},children.length?children:[p()]);
function png(width:number,height:number):Uint8Array {
  const chunk=(type:string,data:Uint8Array)=>{const out=new Uint8Array(12+data.length),v=new DataView(out.buffer);v.setUint32(0,data.length);out.set(new TextEncoder().encode(type),4);out.set(data,8);v.setUint32(8+data.length,crc32(out.subarray(4,8+data.length)));return out;};
  const ihdr=new Uint8Array(13),v=new DataView(ihdr.buffer);v.setUint32(0,width);v.setUint32(4,height);ihdr.set([8,2,0,0,0],8);
  const raw=new Uint8Array(height*(1+3*width));for(let y=0;y<height;y++)for(let x=0;x<width;x++)raw.set([40,95,145],y*(1+3*width)+1+3*x);
  const parts=[new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),chunk("IHDR",ihdr),chunk("IDAT",new Uint8Array(deflateSync(raw))),chunk("IEND",new Uint8Array())];
  const out=new Uint8Array(parts.reduce((s,x)=>s+x.length,0));let at=0;for(const x of parts){out.set(x,at);at+=x.length;}return out;
}
const PNG=png(8,4);
function value(result:OdtResult<Uint8Array>):Uint8Array{if(!result.ok)throw Error(result.error);return result.value;}
const parts=(bytes:Uint8Array)=>Object.fromEntries(unzip(bytes).map(file=>[file.name,file]));
const xml=(bytes:Uint8Array,name:string)=>parseXml(new TextDecoder().decode(parts(bytes)[name]!.data));
const text=(e:XmlElement):string=>e.children.map(c=>typeof c==="string"?c:c.name==="text:s"?" ".repeat(Number(c.attributes["text:c"]??1)):c.name==="text:line-break"?"\n":c.name==="text:tab"?"\t":c.name==="text:note"||c.name==="svg:desc"?"":text(c)).join("");
function sample():string {
  ids=0;
  const columns=[{id:"c1",width:120},{id:"c2",width:96},{id:"c3",width:96}];
  const rows=["r1","r2","r3"].map((row,r)=>el("table-row",{"row-id":row},columns.map(c=>cell(c.id,r===0,p(t(`${row}${c.id}`))))));
  return doc(
    el("heading",{level:1,bookmark:"intro"},[t("Título — 見出し")]),
    el("paragraph",{"block-align":2,"line-height-percent":150},[t("bold",inline("strong")),t("  two spaces"),t(" italic",inline("italic")),t(" link",inline("link",{"breditor-inline/href":"https://example.org/a?b=1&c=2","breditor-inline/new-window":true})),t(" back",inline("link",{"breditor-inline/href":"#intro","breditor-inline/new-window":false})),t(" x",inline("subscript")),t("2",inline("superscript")),t(" red",inline("text-color",{"breditor-inline/rgb24":0xff0000})),t(" big",inline("text-size",{"breditor-inline/pixels":24}))]),
    el("paragraph",{"block-direction":2},[t("שלום עולם",f("breditor/text-language",{"breditor/language-tag":"he-IL"}))]),
    el("ordered-list",{start:3},[el("list-item",{},[p(t("three")),el("bullet-list",{},[el("list-item",{},[p(t("nested"))])])]),el("list-item",{},[p(t("four"))])]),
    el("page-break"),
    el("blockquote",{},[p(t("quoted"))]),
    el("code-block",{},[t("a\n  b\tc")]),
    el("horizontal-rule"),
    el("table",{"table-id":"t","columns":columns,"merges":[{"id":"m","lamport":"1","writer":"1","counter":"1","rows":["r1","r2","r3"],"columns":["c1","c2","c3"],"first-row":"r2","last-row":"r3","first-column":"c1","last-column":"c2"}],"retracted-merges":[]},[...rows,p(t("Table caption"))]),
    el("image",{"asset-id":"pic","asset-generation":"g1","alt-text":"Chart","decorative":false,"image-id":"i1"},[p(t("Figure caption"))]),
    el("image",{"asset-id":"pic","asset-generation":"g1","alt-text":"Again","decorative":false,"image-id":"i2"}),
    p(t("unsafe",inline("link",{"breditor-inline/href":"javascript:alert(1)","breditor-inline/new-window":false})),t(" note",f("breditor-footnote/footnote",{"breditor-footnote/id":"n1","breditor-footnote/text":"The note"}))),
  );
}
describe("ODT export",()=>{
  it("preserves explicit writing directions with paragraph indentation",()=>{
    const content=xml(value(exportOdt(doc(
      el("paragraph",{"block-direction":1,"block-indent":2},[t("Left to right")]),
      el("paragraph",{"block-direction":2,"block-indent":2},[t("שלום ABC")]),
    ))),"content.xml");
    const styles=all(content,"style:style");
    const paragraphs=kids(all(content,"office:text")[0]!,"text:p");
    expect(paragraphs.map(text)).toEqual(["Left to right","שלום ABC"]);
    expect(paragraphs.map(paragraph=>{
      const style=styles.find(node=>node.attributes["style:name"]===paragraph.attributes["text:style-name"])!;
      return kids(style,"style:paragraph-properties")[0]!.attributes;
    })).toEqual([
      {"style:writing-mode":"lr-tb","fo:margin-left":"1in"},
      {"style:writing-mode":"rl-tb","fo:margin-right":"1in"},
    ]);
  });
  it("writes a valid ODF package: mimetype first and stored, manifest, well-formed parts and one shared picture",()=>{
    const bytes=value(exportOdt(sample(),{image:()=>PNG,title:"Survey & notes",language:"en-US"}));
    const files=unzip(bytes);
    expect(files[0]!.name).toBe("mimetype");expect(files[0]!.method).toBe(0);expect(new TextDecoder().decode(files[0]!.data)).toBe(odtContentType);
    expect(files.map(file=>file.name)).toEqual(["mimetype","META-INF/manifest.xml","content.xml","styles.xml","meta.xml","Pictures/image1.png"]);
    const manifest=xml(bytes,"META-INF/manifest.xml");
    expect(all(manifest,"manifest:file-entry").map(e=>[e.attributes["manifest:full-path"],e.attributes["manifest:media-type"]])).toEqual([["/",odtContentType],["content.xml","text/xml"],["styles.xml","text/xml"],["meta.xml","text/xml"],["Pictures/image1.png","image/png"]]);
    for(const name of ["content.xml","styles.xml","meta.xml"])xml(bytes,name);
    expect(new TextDecoder().decode(parts(bytes)["meta.xml"]!.data)).toContain("<dc:title>Survey &amp; notes</dc:title><dc:language>en-US</dc:language>");
    expect(odtContractV1).toEqual({version:1,format:"odf-1.3-text",zip:"store-only-fixed-timestamp-v1"});
  });
  it("maps headings, formats, links, bookmarks, lists, quotes, code, rules, page breaks, tables, images and notes",()=>{
    const result=exportOdt(sample(),{image:()=>PNG});if(!result.ok)throw Error(result.error);
    const content=xml(result.value,"content.xml"),body=all(content,"office:text")[0]!;
    const heading=all(body,"text:h")[0]!;
    expect(heading.attributes["text:outline-level"]).toBe("1");expect(text(heading)).toBe("Título — 見出し");expect(all(heading,"text:bookmark")[0]!.attributes["text:name"]).toBe("intro");
    const paragraph=kids(body,"text:p")[0]!;
    expect(text(paragraph)).toBe("bold  two spaces italic link back x2 red big");
    const links=all(paragraph,"text:a").map(a=>[a.attributes["xlink:href"],a.attributes["office:target-frame-name"]??null]);
    expect(links).toEqual([["https://example.org/a?b=1&c=2","_blank"],["#intro",null]]);
    const raw=new TextDecoder().decode(new Uint8Array(unzip(result.value).find(file=>file.name==="content.xml")!.data));
    expect(raw).toContain('fo:font-weight="bold"');expect(raw).toContain('style:text-position="sub 58%"');expect(raw).toContain('fo:color="#ff0000"');expect(raw).toContain('fo:font-size="18pt"');
    expect(raw).toContain('fo:text-align="center"');expect(raw).toContain('fo:line-height="150%"');expect(raw).toContain('style:writing-mode="rl-tb"');expect(raw).toContain('fo:language="he" fo:country="IL"');
    const list=kids(body,"text:list")[0]!;
    const style=list.attributes["text:style-name"]!;
    const listStyle=all(content,"text:list-style").find(s=>s.attributes["style:name"]===style)!;
    expect(kids(listStyle,"text:list-level-style-number")[0]!.attributes["text:start-value"]).toBe("3");
    // The list itself and its nested bullet list.
    expect(all(list,"text:list")).toHaveLength(2);
    expect(raw).toContain('fo:break-before="page"');
    expect(text(all(body,"text:p").find(e=>e.attributes["text:style-name"]==="Preformatted_20_Text")!)).toBe("a\n  b\tc");
    expect(all(body,"text:p").some(e=>e.attributes["text:style-name"]==="Horizontal_20_Line")).toBe(true);
    const table=all(body,"table:table")[0]!;
    expect(kids(table,"table:table-column")).toHaveLength(3);
    expect(kids(kids(table,"table:table-header-rows")[0]!,"table:table-row")).toHaveLength(1);
    const merged=all(table,"table:table-cell").find(c=>c.attributes["table:number-rows-spanned"]==="2")!;
    expect(merged.attributes["table:number-columns-spanned"]).toBe("2");expect(all(table,"table:covered-table-cell")).toHaveLength(3);
    expect(all(body,"text:p").some(e=>e.attributes["text:style-name"]==="Table"&&text(e)==="Table caption")).toBe(true);
    const frames=all(body,"draw:frame");
    expect(frames).toHaveLength(2);expect(frames.map(frame=>all(frame,"draw:image")[0]!.attributes["xlink:href"])).toEqual(["Pictures/image1.png","Pictures/image1.png"]);
    expect(frames[0]!.attributes["svg:width"]).toBe("0.083in");expect(text(all(frames[0]!,"svg:desc")[0]!)).toBe("Chart");
    const note=all(body,"text:note")[0]!;expect(note.attributes["text:note-class"]).toBe("footnote");expect(text(all(note,"text:note-body")[0]!)).toBe("The note");
    expect(raw).not.toContain("javascript:");
    // The three covered cells of the 2×2 merge hold text, which joins the spanning cell; the javascript: link is refused.
    expect(result.losses).toEqual([{code:"table-geometry",count:3,effect:"loss"},{code:"unsafe-link",count:1,effect:"loss"}]);
  });
  it("keeps the start of a nested ordered list at its own level",()=>{
    ids=0;
    const source=doc(el("bullet-list",{},[el("list-item",{},[p(t("outer")),el("ordered-list",{start:5},[el("list-item",{},[p(t("five"))])])])]));
    const content=xml(value(exportOdt(source)),"content.xml"),lists=all(content,"text:list");
    const nested=lists[1]!.attributes["text:style-name"]!,style=all(content,"text:list-style").find(s=>s.attributes["style:name"]===nested)!;
    expect(kids(style,"text:list-level-style-number")[1]!.attributes["text:start-value"]).toBe("5");
  });
  it("is deterministic and copies image bytes",()=>{
    const bytes=PNG.slice(),first=value(exportOdt(sample(),{image:()=>bytes}));bytes.fill(0);
    const second=value(exportOdt(sample(),{image:()=>PNG}));
    expect(Buffer.from(first).equals(Buffer.from(second))).toBe(true);
  });
  it("reports missing and unsupported images and keeps their alt text",()=>{
    const missing=exportOdt(sample());if(!missing.ok)throw Error(missing.error);
    expect(missing.losses.find(l=>l.code==="image-reference")?.count).toBe(2);
    expect(text(all(xml(missing.value,"content.xml"),"office:text")[0]!)).toContain("Chart");
    const webp=exportOdt(sample(),{image:()=>new TextEncoder().encode("RIFF\u0000\u0000\u0000\u0000WEBPVP8 ")});if(!webp.ok)throw Error(webp.error);
    expect(webp.losses.find(l=>l.code==="image-format")?.count).toBe(1);
  });
  it("validates options and source, and maps asynchronous image loading",async()=>{
    expect(exportOdt(sample(),{pageSize:"legal" as never})).toMatchObject({ok:false,error:"invalid-source"});
    expect(exportOdt("{",{})).toMatchObject({ok:false,error:"invalid-source"});
    expect(exportOdt(sample(),{image:()=>{throw Error("denied");}})).toMatchObject({ok:false,error:"asset-policy"});
    const bindings=odtImageBindings(sample());if(!bindings.ok)throw Error(bindings.error);expect(bindings.value).toEqual([{asset:"pic",generation:"g1"}]);
    let calls=0;const loaded=await exportOdtWithImages(sample(),{loadImage:async()=>{calls++;return PNG.buffer.slice(0) as ArrayBuffer;}});
    expect(calls).toBe(1);expect(Buffer.from(value(loaded)).equals(Buffer.from(value(exportOdt(sample(),{image:()=>PNG}))))).toBe(true);
    const a4=value(exportOdt(sample(),{pageSize:"a4"}));expect(new TextDecoder().decode(parts(a4)["styles.xml"]!.data)).toContain('fo:page-width="8.27in"');
  });
  it("passes xmllint well-formedness on every XML part",()=>{
    let lint:string;try{lint=execFileSync("xmllint",["--version"],{encoding:"utf8",stdio:["ignore","pipe","pipe"]});}catch{return;}void lint;
    const dir=mkdtempSync(join(tmpdir(),"breditor-odt-"));
    try{
      for(const file of unzip(value(exportOdt(sample(),{image:()=>PNG,title:"T"}))))if(file.name.endsWith(".xml")){const path=join(dir,file.name.replace(/\//g,"_"));writeFileSync(path,file.data);execFileSync("xmllint",["--noout",path]);}
    }finally{rmSync(dir,{recursive:true,force:true});}
  });
});

/** Whole-set HTML interchange for multi-root editors (docs/MULTIPLE_ROOTS.md#whole-set-interchange). */
import {describe,it,expect} from "vitest";
import {exportRootSetHtml,exportRootSetMarkdown,importRootSetHtml,importRootSetMarkdown,rootSetInterchangeLimits,type InterchangeOwner} from "../src/index.js";
import {docxLimits,exportRootSetDocx,exportRootSetDocxWithImages} from "../src/docx.js";
import {all,parseXml,textContent,unzip} from "./docx_support.js";

const owner:InterchangeOwner={
  supportsClipboardInterchange:()=>true,
  admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
  validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"flow",structuredJson:source,plainText:""};},
} as InterchangeOwner;
let ids=0;
const el=(type:string,properties:Record<string,unknown>,children:unknown[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":`b${++ids}`,...properties},children});
const t=(text:string,...formats:unknown[])=>({kind:"text",text,formats});
const clipboard=(...children:unknown[])=>JSON.stringify({kind:"flow",document:{root:{kind:"element",type:"breditor/document",entityId:null,properties:{},children}}});
const texts=(node:any):string=>node.kind==="text"?node.text:(node.children??[]).map(texts).join("");
const outline=(transferJson:string)=>JSON.parse(transferJson).document.root.children.map((c:any)=>`${c.type.slice(9)}:${texts(c)}`);
const roots=()=>[
  {id:"header",label:"Header",attributes:{order:"1"},clipboardJson:clipboard(el("heading",{"breditor/level":1},[t("Annual report")]))},
  {id:"content",label:'Body "main" <part> & more',attributes:{order:"2",region:"main"},clipboardJson:clipboard(el("paragraph",{},[t("First "),t("bold",{type:"breditor/strong",properties:{}})]),el("paragraph",{},[t("Second")]))},
  {id:"sidebar",clipboardJson:clipboard(el("paragraph",{},[t("Aside")]))},
];

describe("whole-set HTML interchange",()=>{
  it("exports each root in order as a labelled section and imports the same set back",()=>{
    const exported=exportRootSetHtml(owner,roots());
    if(!exported.ok)throw Error(exported.error);
    expect(exported.losses).toEqual([]);
    expect(exported.value.split("\n").map(line=>line.slice(0,line.indexOf(">")+1))).toEqual([
      '<section data-breditor-root="header" aria-label="Header" data-breditor-root-attributes="{&quot;order&quot;:&quot;1&quot;}">',
      '<section data-breditor-root="content" aria-label="Body &quot;main&quot; &lt;part&gt; &amp; more" data-breditor-root-attributes="{&quot;order&quot;:&quot;2&quot;,&quot;region&quot;:&quot;main&quot;}">',
      '<section data-breditor-root="sidebar">',
    ]);
    const imported=importRootSetHtml(owner,exported.value);
    if(!imported.ok)throw Error(imported.error);
    expect(imported.value.roots.map(r=>({id:r.id,label:r.label,attributes:r.attributes,outline:outline(r.transfer.structuredJson),losses:r.losses}))).toEqual([
      {id:"header",label:"Header",attributes:{order:"1"},outline:["heading:Annual report"],losses:[]},
      {id:"content",label:'Body "main" <part> & more',attributes:{order:"2",region:"main"},outline:["paragraph:First bold","paragraph:Second"],losses:[]},
      {id:"sidebar",label:null,attributes:{},outline:["paragraph:Aside"],losses:[]},
    ]);
    // Inline formats survive the per-root HTML round trip.
    const content=JSON.parse(imported.value.roots[1]!.transfer.structuredJson).document.root.children[0].children;
    expect(content.map((c:any)=>[c.text,c.formats.map((f:any)=>f.type)])).toEqual([["First ",[]],["bold",["breditor/strong"]]]);
  });
  it("round-trips an empty root (one empty paragraph)",()=>{
    const exported=exportRootSetHtml(owner,[{id:"blank",label:"Blank",clipboardJson:clipboard(el("paragraph",{},[]))}]);
    if(!exported.ok)throw Error(exported.error);
    const imported=importRootSetHtml(owner,exported.value);
    if(!imported.ok)throw Error(imported.error);
    expect(imported.value.roots.map(r=>[r.id,r.label,outline(r.transfer.structuredJson)])).toEqual([["blank","Blank",["paragraph:"]]]);
  });
  it("reads a complete page around the sections and reports content outside them",()=>{
    const page=`<!doctype html><html><head><title>Set</title><style>p{color:red}</style></head><body><main>
      <section data-breditor-root="a"><p>One</p></section><p>stray</p><div><section data-breditor-root="b"><p>Two</p></section></div></main></body></html>`;
    const imported=importRootSetHtml(owner,page);
    if(!imported.ok)throw Error(imported.error);
    expect(imported.value.roots.map(r=>[r.id,outline(r.transfer.structuredJson)])).toEqual([["a",["paragraph:One"]],["b",["paragraph:Two"]]]);
    expect(imported.losses).toEqual([{code:"removed-content",count:1,effect:"loss"}]);
  });
  it("keeps each root's losses separate and sums them for the set",()=>{
    const source='<section data-breditor-root="a"><p>One<video src="x"></video></p></section><section data-breditor-root="b"><p>Two</p><video></video></section>';
    const imported=importRootSetHtml(owner,source);
    if(!imported.ok)throw Error(imported.error);
    const perRoot=imported.value.roots.map(r=>r.losses.reduce((sum,l)=>sum+l.count,0));
    expect(perRoot.every(n=>n>0)).toBe(true);
    expect(imported.losses.reduce((sum,l)=>sum+l.count,0)).toBe(perRoot[0]!+perRoot[1]!);
  });
  it("refuses invalid root metadata on export and import",()=>{
    const one=()=>clipboard(el("paragraph",{},[t("x")]));
    const bad=[
      [{id:"1bad",clipboardJson:one()}],
      [{id:"a",clipboardJson:one()},{id:"a",clipboardJson:one()}],
      [{id:"a",label:"tab\there",clipboardJson:one()}],
      [{id:"a",label:"x".repeat(rootSetInterchangeLimits.labelBytes+1),clipboardJson:one()}],
      [{id:"a",attributes:Object.fromEntries(Array.from({length:33},(_,i)=>[`k${i}`,"v"])),clipboardJson:one()}],
      [{id:"a",attributes:{"bad key":"v"},clipboardJson:one()}],
      [{id:"a",attributes:{k:"x".repeat(1025)},clipboardJson:one()}],
      [],
    ];
    for(const set of bad)expect(exportRootSetHtml(owner,set as never)).toMatchObject({ok:false,error:"invalid-source"});
    for(const source of [
      '<section data-breditor-root="1bad"><p>x</p></section>',
      '<section data-breditor-root="a"><p>x</p></section><section data-breditor-root="a"><p>y</p></section>',
      '<section data-breditor-root="a" data-breditor-root-attributes="{not json"><p>x</p></section>',
      '<section data-breditor-root="a" data-breditor-root-attributes="[1]"><p>x</p></section>',
      '<section data-breditor-root="a" aria-label="&#7;bell"><p>x</p></section>',
    ])expect(importRootSetHtml(owner,source)).toMatchObject({ok:false,error:"invalid-source"});
    expect(importRootSetHtml(owner,"<p>No roots</p>")).toMatchObject({ok:false,error:"empty"});
    const many=Array.from({length:65},(_,i)=>`<section data-breditor-root="r${i}"><p>x</p></section>`).join("");
    expect(importRootSetHtml(owner,many)).toMatchObject({ok:false,error:"resource-limit"});
  });
  it("needs an owner with native clipboard interchange",()=>{
    expect(()=>exportRootSetHtml({} as InterchangeOwner,roots())).toThrow(TypeError);
    expect(()=>importRootSetHtml({} as InterchangeOwner,"<section data-breditor-root=\"a\"></section>")).toThrow(TypeError);
  });
});

describe("whole-set Markdown interchange",()=>{
  it("exports each root in order behind a metadata marker and imports the same set back",()=>{
    const exported=exportRootSetMarkdown(owner,roots());
    if(!exported.ok)throw Error(exported.error);
    expect(exported.losses).toEqual([]);
    expect(exported.value).toBe([
      '<!-- breditor-root {"id":"header","label":"Header","attributes":{"order":"1"}} -->',"","# Annual report","",
      '<!-- breditor-root {"id":"content","label":"Body \\"main\\" \\u003cpart\\u003e \\u0026 more","attributes":{"order":"2","region":"main"}} -->',"","First **bold**","","Second","",
      '<!-- breditor-root {"id":"sidebar"} -->',"","Aside","",
    ].join("\n"));
    const imported=importRootSetMarkdown(owner,exported.value);
    if(!imported.ok)throw Error(imported.error);
    expect(imported.losses).toEqual([]);
    expect(imported.value.roots.map(r=>({id:r.id,label:r.label,attributes:r.attributes,outline:outline(r.transfer.structuredJson)}))).toEqual([
      {id:"header",label:"Header",attributes:{order:"1"},outline:["heading:Annual report"]},
      {id:"content",label:'Body "main" <part> & more',attributes:{order:"2",region:"main"},outline:["paragraph:First bold","paragraph:Second"]},
      {id:"sidebar",label:null,attributes:{},outline:["paragraph:Aside"]},
    ]);
  });
  it("keeps a label that would end the comment inside the marker",()=>{
    const set=[{id:"a",label:"x --> <!-- y",clipboardJson:clipboard(el("paragraph",{},[t("z")]))}];
    const exported=exportRootSetMarkdown(owner,set);
    if(!exported.ok)throw Error(exported.error);
    expect(exported.value.split("\n")[0]).not.toMatch(/-->.*-->/);
    const imported=importRootSetMarkdown(owner,exported.value);
    if(!imported.ok)throw Error(imported.error);
    expect(imported.value.roots[0]!.label).toBe("x --> <!-- y");
  });
  it("refuses a root whose Markdown would read as a marker, and reports text outside the roots",()=>{
    const code=el("code-block",{},[t('<!-- breditor-root {"id":"evil"} -->\n')]);
    const exported=exportRootSetMarkdown(owner,[{id:"a",clipboardJson:clipboard(code)}]);
    expect(exported).toMatchObject({ok:false,error:"unsupported-content"});
    // The same text in a paragraph is escaped by the Markdown export, so it is not a marker.
    const prose=exportRootSetMarkdown(owner,[{id:"a",clipboardJson:clipboard(el("paragraph",{},[t('<!-- breditor-root {"id":"evil"} -->')]))}]);
    if(!prose.ok)throw Error(prose.error);
    const back=importRootSetMarkdown(owner,prose.value);
    if(!back.ok)throw Error(back.error);
    expect(back.value.roots.map(r=>r.id)).toEqual(["a"]);
    const imported=importRootSetMarkdown(owner,'Preface\n\n<!-- breditor-root {"id":"a"} -->\n\nBody');
    if(!imported.ok)throw Error(imported.error);
    expect(imported.losses).toEqual([{code:"removed-content",count:1,effect:"loss"}]);
    expect(outline(imported.value.roots[0]!.transfer.structuredJson)).toEqual(["paragraph:Body"]);
  });
  it("refuses invalid markers and empty sources",()=>{
    for(const source of [
      '<!-- breditor-root {"id":"1bad"} -->\nx',
      '<!-- breditor-root {"id":"a"} -->\nx\n<!-- breditor-root {"id":"a"} -->\ny',
      '<!-- breditor-root {not json} -->\nx',
      '<!-- breditor-root {"id":"a","extra":1} -->\nx',
      '<!-- breditor-root {"id":"a","label":"\\u0007"} -->\nx',
    ])expect(importRootSetMarkdown(owner,source)).toMatchObject({ok:false,error:"invalid-source"});
    expect(importRootSetMarkdown(owner,"# No roots")).toMatchObject({ok:false,error:"empty"});
    const many=Array.from({length:65},(_,i)=>`<!-- breditor-root {"id":"r${i}"} -->\nx`).join("\n");
    expect(importRootSetMarkdown(owner,many)).toMatchObject({ok:false,error:"resource-limit"});
    expect(exportRootSetMarkdown(owner,[{id:"a",clipboardJson:clipboard()},{id:"a",clipboardJson:clipboard()}])).toMatchObject({ok:false,error:"invalid-source"});
  });
});

describe("whole-set DOCX export",()=>{
  const documentOf=(...children:unknown[])=>JSON.stringify({format:"breditor/document",formatVersion:2,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children}});
  const bodyOf=(bytes:Uint8Array)=>parseXml(new TextDecoder().decode(unzip(bytes).find(file=>file.name==="word/document.xml")!.data));
  it("writes every root in order inside its own hidden bookmark, sharing one package",()=>{
    const result=exportRootSetDocx([
      {id:"header",documentJson:documentOf(el("heading",{"breditor/level":1},[t("Annual report")]))},
      {id:"content",documentJson:documentOf(el("paragraph",{},[t("First")]),el("paragraph",{},[t("Second")]))},
    ],{rootBreak:"page"});
    if(!result.ok)throw Error(result.error);
    expect(result.losses).toEqual([]);
    const body=bodyOf(result.value);
    expect(all(body,"w:bookmarkStart").map(b=>b.attributes["w:name"])).toEqual(["_BreditorRoot1","_BreditorRoot2"]);
    expect(all(body,"w:p").map(textContent).filter(text=>text.trim())).toEqual(["Annual report","First","Second"]);
    expect(all(body,"w:br").map(b=>b.attributes["w:type"])).toEqual(["page"]);
    // Deterministic, and without a break by default.
    const again=exportRootSetDocx([{id:"a",documentJson:documentOf(el("paragraph",{},[t("x")]))},{id:"b",documentJson:documentOf(el("paragraph",{},[t("y")]))}]);
    if(!again.ok)throw Error(again.error);
    expect(all(bodyOf(again.value),"w:br")).toEqual([]);
  });
  it("resolves internal links within their own root and never repeats a bookmark name",()=>{
    const marked=(name:string,text:string)=>el("paragraph",{"breditor/bookmark":name},[t(text)]);
    const result=exportRootSetDocx([
      {id:"a",documentJson:documentOf(marked("intro","A intro"))},
      {id:"b",documentJson:documentOf(marked("intro","B intro"))},
    ]);
    if(!result.ok)throw Error(result.error);
    const names=all(bodyOf(result.value),"w:bookmarkStart").map(b=>b.attributes["w:name"]);
    expect(names.filter(n=>n==="intro")).toHaveLength(1);
    expect(result.losses).toEqual([{code:"unsupported-attribute",count:1,effect:"loss"}]);
  });
  it("bounds the whole set by one document's source size, and takes the first root's V6 title",()=>{
    const half=documentOf(el("paragraph",{},[t("x".repeat(Math.ceil(docxLimits.documentChars/2)))]));
    expect(exportRootSetDocx([{id:"a",documentJson:half},{id:"b",documentJson:half}])).toMatchObject({ok:false,error:"resource-limit"});
    const titled=(title:string)=>documentOf(el("document-title",{},[t(title)]),el("paragraph",{},[t("x")]));
    const result=exportRootSetDocx([{id:"a",documentJson:titled("First")},{id:"b",documentJson:titled("Second")}]);
    if(!result.ok)throw Error(result.error);
    const core=new TextDecoder().decode(unzip(result.value).find(file=>file.name==="docProps/core.xml")!.data);
    expect(core).toContain("<dc:title>First</dc:title>");
  });
  it("loads each distinct image once across the set for the asynchronous export",async()=>{
    const image=()=>({kind:"element",type:"breditor/image",entityId:null,properties:{"breditor/block-id":`b${++ids}`,"breditor/image-id":`i${ids}`,"breditor/asset-id":"asset-1","breditor/asset-generation":"g1","breditor/decorative":false,"breditor/alt-text":"Chart"},children:[]});
    const calls:string[]=[];
    const result=await exportRootSetDocxWithImages([{id:"a",documentJson:documentOf(image())},{id:"b",documentJson:documentOf(image())}],{loadImage:async binding=>{calls.push(binding.asset);return undefined;}});
    if(!result.ok)throw Error(result.error);
    expect(calls).toEqual(["asset-1"]);
    expect(result.losses).toEqual([{code:"image-reference",count:2,effect:"loss"}]);
    expect(await exportRootSetDocxWithImages([],{})).toMatchObject({ok:false,error:"invalid-source"});
  });
  it("refuses invalid sets",()=>{
    const one=documentOf(el("paragraph",{},[t("x")]));
    for(const set of [[],[{id:"1bad",documentJson:one}],[{id:"a",documentJson:one},{id:"a",documentJson:one}],Array.from({length:65},(_,i)=>({id:`r${i}`,documentJson:one}))])
      expect(exportRootSetDocx(set)).toMatchObject({ok:false,error:"invalid-source"});
    expect(exportRootSetDocx([{id:"a",documentJson:one}],{rootBreak:"x" as never})).toMatchObject({ok:false,error:"invalid-source"});
  });
});

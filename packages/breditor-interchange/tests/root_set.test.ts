/** Whole-set HTML interchange for multi-root editors (docs/MULTIPLE_ROOTS.md#whole-set-interchange). */
import {describe,it,expect} from "vitest";
import {exportRootSetHtml,importRootSetHtml,rootSetInterchangeLimits,type InterchangeOwner} from "../src/index.js";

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

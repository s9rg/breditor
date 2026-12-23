import {expect,it} from "vitest";
import {exportDocx,exportDocxWithImages,exportRootSetDocx,type DocxResult} from "../src/docx.js";
import {all,kids,parseXml,textContent,unzip,type XmlElement} from "./docx_support.js";

const el=(type:string,properties:Record<string,unknown>,children:unknown[]=[])=>({
  kind:"element",type:`breditor/${type}`,entityId:null,
  properties:Object.fromEntries(Object.entries(properties).map(([key,value])=>[`breditor/${key}`,value])),children,
});
const t=(text:string,...formats:unknown[])=>({kind:"text",text,formats});
const h=(id:string,text:string)=>el("heading",{"block-id":id,level:2},[t(text)]);
const p=(id:string,...runs:unknown[])=>el("paragraph",{"block-id":id},runs);
const doc=(...children:unknown[])=>JSON.stringify({format:"breditor/document",formatVersion:2,root:el("document",{"document-id":"d"},children)});
const field=(id:string,label:string,display=1)=>({
  type:"breditor/cross-reference",properties:{"breditor/xref-target":`heading:${id}`,"breditor/xref-cached":label,"breditor/xref-display":display},
});
const ref=(id:string,label:string,display=1)=>t(label,field(id,label,display));
const names=(xml:XmlElement)=>all(xml,"w:bookmarkStart").filter(node=>node.attributes["w:name"]?.startsWith("_BreditorXref"));
const bookmark=(node:XmlElement)=>node.attributes["w:name"]!;
const chars=(node:XmlElement)=>all(node,"w:fldChar").map(c=>c.attributes["w:fldCharType"]);
const instructions=(node:XmlElement)=>all(node,"w:instrText").map(textContent);
const textOf=(node:XmlElement)=>all(node,"w:t").map(textContent).join("");
const part=(result:DocxResult<Uint8Array>,path="word/document.xml")=>{
  if(!result.ok)throw Error(result.error);
  return parseXml(new TextDecoder("utf-8",{fatal:true}).decode(unzip(result.value).find(entry=>entry.name===path)!.data));
};

it("writes a paired heading bookmark, a live styled REF result and the ordinal as linked text",async()=>{
  const strong={type:"breditor/strong",properties:{}};
  const source=doc(h("earlier","Same title"),p("refs",t("See "),t("Old",strong,field("target","Old")),
    t(" / "),ref("target","29",2),t(" / "),ref("missing","Missing <&>")),
    el("heading",{"block-id":"target",level:2,bookmark:"details"},[t("Same title <&> 🙂")]));
  const result=exportDocx(source,{contents:true}),xml=part(result);
  expect(await exportDocxWithImages(source,{contents:true})).toEqual(result);
  const [mark]=names(xml);expect(mark).toBeDefined();const alias=bookmark(mark!);
  expect(alias).toMatch(/^_BreditorXref[1-9][0-9]*$/u);
  const headings=all(xml,"w:p").filter(node=>kids(node,"w:pPr").some(props=>kids(props,"w:pStyle").some(style=>style.attributes["w:val"]==="Heading2")));
  expect(names(headings[0]!)).toEqual([]);
  expect(all(headings[1]!,"w:bookmarkStart").map(bookmark)).toContain("details");
  expect(names(headings[1]!)).toEqual([mark]);
  expect(kids(headings[1]!,"w:bookmarkEnd").some(end=>end.attributes["w:id"]===mark!.attributes["w:id"])).toBe(true);

  const refs=all(xml,"w:p").find(node=>instructions(node).some(value=>value.startsWith(" REF ")))!;
  expect(instructions(refs)).toEqual([` REF ${alias} \\h `]);
  expect(chars(refs)).toEqual(["begin","separate","end"]);
  expect(textContent(all(refs,"w:r").find(run=>all(run,"w:b").length!==0)!)).toBe("Same title <&> 🙂");
  // A heading number is no field (Word's REF \\n shows a list number, and exported headings have none): it is the
  // live native ordinal, not the stale cache, as text linked to the heading, with a loss.
  expect(all(refs,"w:hyperlink").map(link=>[link.attributes["w:anchor"],textOf(link)])).toEqual([[alias,"2"]]);
  expect(textOf(refs)).toContain(" / 2 / ");
  expect(textContent(refs)).toContain("Missing <&>");
  expect(result.losses).toEqual([{code:"removed-content",count:2,effect:"loss"}]);
});

it("links both ways across the Word note parts and excludes unreferenced note destinations",()=>{
  const note=(id:string,kind:number,...blocks:unknown[])=>el("note",{"block-id":`note-${id}`,"note-id":id,"note-kind":kind},blocks);
  const source=doc(h("main","Main heading"),p("opens",t("Note"),t(".",{
    type:"breditor/note-reference",properties:{"breditor/note-id":"shown","breditor/note-kind":2},
  })),p("refs",ref("note-target","Stale"),t(" "),ref("note-target","9",2),t(" "),ref("omitted","Omitted cached")),
  el("notes",{"block-id":"breditor-notes"},[
    note("omitted",1,h("omitted","Hidden heading")),
    note("shown",2,p("lead",ref("main","Old main")),h("note-target","Note heading")),
  ]));
  const result=exportDocx(source),body=part(result),endnotes=part(result,"word/endnotes.xml");
  const mainAlias=bookmark(names(body)[0]!),noteAlias=bookmark(names(endnotes)[0]!);
  expect(mainAlias).not.toBe(noteAlias);
  expect(instructions(body)).toEqual([` REF ${noteAlias} \\h `]);
  expect(instructions(endnotes)).toEqual([` REF ${mainAlias} \\h `]);
  expect(all(body,"w:hyperlink").map(link=>[link.attributes["w:anchor"],textOf(link)])).toEqual([[noteAlias,"3"]]);
  expect(textOf(body)).toContain("Note heading 3");
  expect(textOf(body)).toContain("Omitted cached");
  expect(textOf(endnotes)).toContain("Main heading");
  expect(result.losses).toEqual([
    {code:"note-unreferenced",count:1,effect:"loss"},{code:"removed-content",count:2,effect:"loss"},
  ]);
});

it("keeps recursive or ambiguous targets as text and scopes aliases to each root",()=>{
  const unsafe=el("heading",{"block-id":"recursive",level:2},[t("A heading "),ref("recursive","Safe cache")]);
  const result=exportDocx(doc(unsafe,h("duplicate","First"),h("duplicate","Second"),
    p("refs",ref("recursive","Old"),t(" "),ref("duplicate","Ambiguous cached"))));
  const xml=part(result);
  expect(instructions(xml)).toEqual([]);
  expect(names(xml)).toEqual([]);
  expect(textOf(xml)).toContain("Ambiguous cached");
  expect(result.losses).toEqual([{code:"removed-content",count:3,effect:"loss"}]);

  const roots=exportRootSetDocx([
    {id:"first",documentJson:doc(h("same","One"),p("first-ref",ref("same","Old")))},
    {id:"second",documentJson:doc(h("same","Two"),p("second-ref",ref("same","Old")))},
    {id:"third",documentJson:doc(p("third-ref",ref("same","Local cache")))},
  ]);
  const combined=part(roots),aliases=names(combined).map(bookmark);
  expect(aliases).toHaveLength(2);
  expect(new Set(aliases).size).toBe(2);
  expect(instructions(combined)).toEqual(aliases.map(name=>` REF ${name} \\h `));
  expect(textOf(combined)).toContain("Local cache");
  expect(roots.losses).toEqual([{code:"removed-content",count:1,effect:"loss"}]);
});

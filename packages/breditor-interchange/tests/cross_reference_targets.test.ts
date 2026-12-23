import {expect,it} from "vitest";
import {exportDocx} from "../src/docx.js";
import {importDocx} from "../src/docx_import.js";
import {crossReferenceFormat} from "../src/heading_cross_references.js";
import {createRichInterchange} from "../src/index.js";
import {exportOdt} from "../src/odt.js";
import type {Element,Node,Text} from "../src/wire.js";
import {rootOf,stagingOwner} from "./docx_import_support.js";
import {all,parseXml,textContent,unzip} from "./docx_support.js";

// One `targets-v1` document: every target kind and display (the Rust golden `v6-cross-reference-targets` shape).
const el=(type:string,properties:Record<string,unknown>,children:unknown[]=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,
  properties:Object.fromEntries(Object.entries(properties).map(([key,value])=>[`breditor/${key}`,value])),children});
const t=(text:string,...formats:unknown[])=>({kind:"text",text,formats});
const xref=(target:string,display:number,cached:string)=>t(cached,{type:crossReferenceFormat,properties:{"breditor/xref-cached":cached,"breditor/xref-display":display,"breditor/xref-target":target}});
const noteRef=(id:string,kind:1|2)=>({type:"breditor/note-reference",properties:{"breditor/note-id":id,"breditor/note-kind":kind}});
const p=(id:string,...runs:unknown[])=>el("paragraph",{"block-id":id},runs);
const table=el("table",{"block-id":"grid","table-id":"t",columns:[{id:"c",width:120}],merges:[],"retracted-merges":[]},[
  el("table-row",{"block-id":"r","row-id":"r"},[el("table-cell",{"block-id":"cell","column-id":"c",header:false},[p("cp",t("cell"))])]),
  p("caption",t("Sales")),
]);
const root=el("document",{"document-id":"d"},[
  el("heading",{"block-id":"intro",level:1},[t("Intro")]),
  el("paragraph",{"block-id":"para",bookmark:"para"},[t("Bookmarked")]),
  p("notes-here",t("Claim"),t(".",noteRef("fn",1)),t(" More"),t(".",noteRef("en",2))),
  p("refs",t("H "),xref("heading:intro",1,"Intro"),t(" "),xref("heading:intro",3,"4"),t(" "),xref("heading:intro",4,"above"),
    t(" B "),xref("bookmark:para",1,"Bookmarked"),t(" "),xref("bookmark:para",3,"4"),
    t(" N "),xref("note:fn",2,"1"),t(" "),xref("note:en",4,"above"),t(" "),xref("note:fn",1,"Footnote body"),
    t(" C "),xref("caption:grid",1,"Sales"),t(" "),xref("caption:grid",3,"5"),t(" "),xref("caption:grid",2,"1")),
  table,
  el("notes",{"block-id":"breditor-notes"},[el("note",{"block-id":"n1","note-id":"fn","note-kind":1},[p("fb",t("Footnote body"))]),
    el("note",{"block-id":"n2","note-id":"en","note-kind":2},[p("eb",t("Endnote body"))])]),
]);
const source=JSON.stringify({format:"breditor/document",formatVersion:2,root});
const fields=(node:Node):Text[]=>node.kind==="element"?node.children.flatMap(fields):node.formats.some(mark=>mark.type===crossReferenceFormat)?[node]:[];
const stored=(node:Text)=>{const p=node.formats.find(mark=>mark.type===crossReferenceFormat)!.properties;return [p["breditor/xref-target"],p["breditor/xref-display"],p["breditor/xref-cached"]];};
const blockOf=(root:Element,type:string)=>{const stack:Node[]=[root];while(stack.length){const node=stack.pop()!;if(node.kind!=="element")continue;if(node.type===type)return node.properties["breditor/block-id"] as string;stack.push(...node.children);}return "";};
const owner=(targets:boolean)=>{
  const staged=stagingOwner();
  Object.assign(staged.owner,{supportsCrossReferences:()=>true,supportsCrossReferenceTargets:()=>targets,supportsNotes:()=>true,supportsInlineBookmarks:()=>true,supportsTablePresentation:()=>true});
  return staged.owner;
};
const xml=(bytes:Uint8Array,path:string)=>parseXml(new TextDecoder().decode(unzip(bytes).find(entry=>entry.name===path)!.data));

it("writes and reads HTML data-xref for every target kind and display",()=>{
  const exported=createRichInterchange(owner(true)).exportHtml(JSON.stringify({document:{root}}));
  if(!exported.ok)throw Error(exported.error);
  expect(exported.losses.filter(loss=>loss.code==="removed-content")).toEqual([]);
  expect(exported.value).toContain('<a href="#bm-para" data-xref="bookmark:para" data-xref-display="3">4</a>');
  expect(exported.value).toContain('<a href="#fn-note-1" data-xref="note:fn" data-xref-display="2">1</a>');
  expect(exported.value).toContain('<table id="xref-grid" data-breditor-xref-caption="grid">');
  const imported=createRichInterchange(owner(true)).importHtml(exported.value);
  const back=rootOf(imported) as Element,table=blockOf(back,"breditor/table");
  expect(fields(back).map(stored)).toEqual([
    ["heading:"+blockOf(back,"breditor/heading"),1,"Intro"],["heading:"+blockOf(back,"breditor/heading"),3,"4"],["heading:"+blockOf(back,"breditor/heading"),4,"above"],
    ["bookmark:para",1,"Bookmarked"],["bookmark:para",3,"4"],
    ["note:n1",2,"1"],["note:n2",4,"above"],["note:n1",1,"Footnote body"],
    ["caption:"+table,1,"Sales"],["caption:"+table,3,"5"],["caption:"+table,2,"1"],
  ]);
  // A `headings-v1` owner keeps heading text and numbers only.
  const headingsOnly=rootOf(createRichInterchange(owner(false)).importHtml(exported.value)) as Element;
  expect(fields(headingsOnly).map(stored)).toEqual([["heading:"+blockOf(headingsOnly,"breditor/heading"),1,"Intro"]]);
});

it("writes REF, PAGEREF and NOTEREF fields with cached results and reads them back",async()=>{
  const exported=exportDocx(source);
  if(!exported.ok)throw Error(exported.error);
  const body=xml(exported.value,"word/document.xml");
  expect(all(body,"w:instrText").map(textContent).map(value=>value.trim().replace(/_BreditorXref\d+/u,"_X"))).toEqual([
    "REF _X \\h","PAGEREF _X \\h","REF _X \\p \\h","REF para \\h","PAGEREF para \\h",
    "NOTEREF _X \\h","REF _X \\p \\h","REF _X \\h","PAGEREF _X \\h","REF _X \\h",
    "SEQ Table \\* ARABIC",
  ]);
  // A caption's number is a REF of the bookmark around the caption's SEQ field, as Word writes it.
  const instructions=all(body,"w:instrText").map(textContent).map(value=>value.trim());
  const seqBookmark=all(body,"w:bookmarkStart").find(node=>instructions.includes(`REF ${node.attributes["w:name"]} \\h`)&&!instructions.includes(`PAGEREF ${node.attributes["w:name"]} \\h`));
  expect(seqBookmark).toBeDefined();
  const caption=all(body,"w:p").find(node=>all(node,"w:instrText").some(item=>textContent(item).includes("SEQ")))!;
  expect(textContent(caption)).toBe("Table 1: Sales");
  // A note's body text has no Word field: its cached text stays.
  expect(exported.losses).toContainEqual(expect.objectContaining({code:"removed-content",count:1}));
  const result=await importDocx(owner(true),exported.value);
  const back=rootOf(result) as Element,table=blockOf(back,"breditor/table"),heading=blockOf(back,"breditor/heading");
  expect(fields(back).map(stored)).toEqual([
    ["heading:"+heading,1,"Intro"],["heading:"+heading,3,"4"],["heading:"+heading,4,"above"],
    ["bookmark:para",1,"Bookmarked"],["bookmark:para",3,"4"],
    ["note:n1",2,"1"],["note:n2",4,"above"],
    ["caption:"+table,1,"Sales"],["caption:"+table,3,"5"],["caption:"+table,2,"1"],
  ]);
  expect(result.losses.find(loss=>loss.code==="field")).toBeUndefined();
  // The "Table 1: " prefix leaves the caption: Breditor derives the number.
  const captionOf=(node:Node):string=>node.kind==="element"&&node.type==="breditor/table"?(node.children.at(-1) as Element).children.map(run=>run.kind==="text"?run.text:"").join(""):node.kind==="element"?node.children.map(captionOf).join(""):"";
  expect(captionOf(back)).toBe("Sales");
  // Without `targets-v1` only the heading text REF binds; the others keep their result text (`field`).
  const headingsOnly=await importDocx(owner(false),exported.value);
  expect(fields(rootOf(headingsOnly) as Element).map(stored)).toEqual([["heading:"+blockOf(rootOf(headingsOnly),"breditor/heading"),1,"Intro"]]);
});

it("writes ODT bookmark and note references with the matching reference format",()=>{
  const exported=exportOdt(source);
  if(!exported.ok)throw Error(exported.error);
  const content=xml(exported.value,"content.xml");
  const refs=[...all(content,"text:bookmark-ref"),...all(content,"text:note-ref")].map(node=>[node.name,node.attributes["text:ref-name"]!.replace(/_BreditorXref\d+/u,"_X"),node.attributes["text:reference-format"],textContent(node)]);
  expect(refs).toEqual([
    ["text:bookmark-ref","_X","text","Intro"],["text:bookmark-ref","_X","page","4"],["text:bookmark-ref","_X","direction","above"],
    ["text:bookmark-ref","para","text","Bookmarked"],["text:bookmark-ref","para","page","4"],
    ["text:bookmark-ref","_BreditorNoteRef2","direction","above"],
    ["text:bookmark-ref","_X","text","Sales"],["text:bookmark-ref","_X","page","5"],
    ["text:note-ref","ftn1","text","1"],
  ]);
  // Writer reads a referenced bookmark's text from a range (LibreOffice 26.8 refreshed a point bookmark to "").
  const bookmarked=all(content,"text:p").find(node=>all(node,"text:bookmark-start").some(mark=>mark.attributes["text:name"]==="para"))!;
  expect([textContent(bookmarked),all(bookmarked,"text:bookmark-end")[0]!.attributes["text:name"],all(content,"text:bookmark").some(mark=>mark.attributes["text:name"]==="para")]).toEqual(["Bookmarked","para",false]);
  // Writer measures a note-ref direction from the note body at the page foot, so above/below names a place
  // bookmark written just before the note's citation instead.
  const place=all(content,"text:p").find(node=>all(node,"text:bookmark").some(mark=>mark.attributes["text:name"]==="_BreditorNoteRef2"))!;
  const order=place.children.filter(node=>typeof node!=="string").map(node=>(node as {name:string;attributes:Record<string,string>}));
  const at=order.findIndex(node=>node.name==="text:bookmark"&&node.attributes["text:name"]==="_BreditorNoteRef2");
  expect([order[at+1]?.name,order[at+1]?.attributes["text:id"]]).toEqual(["text:note","edn2"]);
  // A caption's number is a `text:sequence-ref` to the caption's `text:sequence`.
  const sequence=all(content,"text:sequence")[0]!;
  expect([sequence.attributes["text:name"],sequence.attributes["text:formula"],textContent(sequence)]).toEqual(["Table","ooow:Table+1","1"]);
  expect(all(content,"text:sequence-ref").map(node=>[node.attributes["text:ref-name"],node.attributes["text:reference-format"],textContent(node)]))
    .toEqual([[sequence.attributes["text:ref-name"],"value","1"]]);
  expect(all(content,"text:sequence-decl").map(node=>node.attributes["text:name"])).toEqual(["Table"]);
  expect(exported.losses).toContainEqual(expect.objectContaining({code:"removed-content",count:1}));
});

it("writes heading and bookmark numbers as linked static text with a loss, not list-number fields",()=>{
  // Owner decision 2026-12-22: Word `REF \n` and ODF `number` show a list number, and exported headings have none.
  const numbers=JSON.stringify({format:"breditor/document",formatVersion:2,root:el("document",{"document-id":"d"},[
    el("heading",{"block-id":"intro",level:1},[t("Intro")]),
    el("paragraph",{"block-id":"para",bookmark:"para"},[t("Bookmarked")]),
    el("heading",{"block-id":"next",level:1},[t("Next")]),
    p("refs",xref("heading:next",2,"9"),t(" "),xref("bookmark:para",2,"1")),
  ])});
  const docx=exportDocx(numbers);
  if(!docx.ok)throw Error(docx.error);
  const body=xml(docx.value,"word/document.xml");
  expect(all(body,"w:instrText")).toEqual([]);
  const links=all(body,"w:hyperlink").map(link=>[link.attributes["w:anchor"]!.replace(/_BreditorXref\d+/u,"_X"),textContent(link)]);
  // The heading number is Breditor's live ordinal ("2"), not the stale cache; the bookmark number its stored value.
  expect(links).toEqual([["_X","2"],["para","1"]]);
  expect(all(body,"w:pStyle").map(style=>style.attributes["w:val"])).toEqual(["Heading1","Heading1"]);
  expect(all(body,"w:numPr")).toEqual([]);
  expect(docx.losses).toContainEqual(expect.objectContaining({code:"removed-content",count:2}));
  const odt=exportOdt(numbers);
  if(!odt.ok)throw Error(odt.error);
  const content=xml(odt.value,"content.xml");
  expect(all(content,"text:bookmark-ref")).toEqual([]);
  expect(all(content,"text:a").map(link=>[link.attributes["xlink:href"]!.replace(/_BreditorXref\d+/u,"_X"),textContent(link)])).toEqual([["#_X","2"],["#para","1"]]);
  expect(all(content,"text:list")).toEqual([]);
  expect(odt.losses).toContainEqual(expect.objectContaining({code:"removed-content",count:2}));
});

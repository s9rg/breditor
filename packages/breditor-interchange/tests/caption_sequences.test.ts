import {expect,it} from "vitest";
import {exportDocx,exportRootSetDocx} from "../src/docx.js";
import {importDocx} from "../src/docx_import.js";
import {crossReferenceFormat} from "../src/heading_cross_references.js";
import {exportOdt} from "../src/odt.js";
import type {Element,Node,Text} from "../src/wire.js";
import {docx,para,rootOf,run,stagingOwner} from "./docx_import_support.js";
import {PNG} from "./docx_import_png.js";
import {all,parseXml,textContent,unzip} from "./docx_support.js";

// Caption numbers as Word SEQ and ODF text:sequence fields (V6 slice 20, `document-utilities`).
const el=(type:string,properties:Record<string,unknown>,children:unknown[]=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,
  properties:Object.fromEntries(Object.entries(properties).map(([key,value])=>[`breditor/${key}`,value])),children});
const t=(text:string,...formats:unknown[])=>({kind:"text",text,formats});
const xref=(target:string,display:number,cached:string)=>t(cached,{type:crossReferenceFormat,properties:{"breditor/xref-cached":cached,"breditor/xref-display":display,"breditor/xref-target":target}});
const p=(id:string,...runs:unknown[])=>el("paragraph",{"block-id":id},runs);
const table=(id:string,caption:string|undefined,cell:unknown[]=[p(`${id}-p`,t("cell"))],extra:Record<string,unknown>={})=>el("table",{"block-id":id,"table-id":`${id}-t`,columns:[{id:"c",width:120}],merges:[],"retracted-merges":[],...extra},[
  el("table-row",{"block-id":`${id}-r`,"row-id":"r"},[el("table-cell",{"block-id":`${id}-c`,"column-id":"c",header:false},cell)]),
  ...(caption===undefined?[]:[p(`${id}-cap`,t(caption))]),
]);
const image=(id:string,caption:string)=>el("image",{"block-id":id,"asset-id":"a","asset-generation":"g","alt-text":"Chart"},[p(`${id}-cap`,t(caption))]);
const source=(...children:unknown[])=>JSON.stringify({format:"breditor/document",formatVersion:2,root:el("document",{"document-id":"d"},children)});
const xml=(bytes:Uint8Array,path:string)=>parseXml(new TextDecoder().decode(unzip(bytes).find(entry=>entry.name===path)!.data));
const docxBody=(json:string)=>{const out=exportDocx(json,{image:()=>PNG});if(!out.ok)throw Error(out.error);return {out,body:xml(out.value,"word/document.xml")};};
const instructions=(body:ReturnType<typeof parseXml>)=>all(body,"w:instrText").map(textContent).map(value=>value.trim().replace(/_BreditorXref\d+/u,"_X"));
const removed=(losses:readonly {code:string;count:number}[])=>losses.find(loss=>loss.code==="removed-content")?.count??0;
const owner=(targets=true)=>{
  const staged=stagingOwner();
  Object.assign(staged.owner,{supportsCrossReferences:()=>true,supportsCrossReferenceTargets:()=>targets,supportsTablePresentation:()=>true});
  return staged.owner;
};
const fields=(node:Node):Text[]=>node.kind==="element"?node.children.flatMap(fields):node.formats.some(mark=>mark.type===crossReferenceFormat)?[node]:[];
const stored=(node:Text)=>{const props=node.formats.find(mark=>mark.type===crossReferenceFormat)!.properties;return [props["breditor/xref-target"],props["breditor/xref-display"],props["breditor/xref-cached"]];};
const blocks=(root:Node,type:string):Element[]=>root.kind!=="element"?[]:[...(root.type===type?[root]:[]),...root.children.flatMap(child=>blocks(child,type))];
const text=(node:Element)=>node.children.map(child=>child.kind==="text"?child.text:"").join("");

it("numbers every caption of a referenced label with SEQ fields, and only that label",()=>{
  const {out,body}=docxBody(source(
    p("refs",t("See "),xref("caption:second",2,"2"),t(" and "),xref("caption:second",1,"Costs")),
    table("first","Sales"),table("second","Costs"),table("plain",undefined),image("figure","A chart"),
  ));
  expect(instructions(body)).toEqual(["REF _X \\h","REF _X \\h","SEQ Table \\* ARABIC","SEQ Table \\* ARABIC"]);
  const captions=all(body,"w:p").filter(node=>all(node,"w:pStyle").some(style=>style.attributes["w:val"]==="Caption")).map(textContent);
  // Figures have no number reference, so their caption stays as written.
  expect(captions).toEqual(["Table 1: Sales","Table 2: Costs","A chart"]);
  expect(removed(out.losses)).toBe(0);
  // The number REF names the bookmark around exactly the second SEQ field; the text REF the caption text only.
  const starts=all(body,"w:bookmarkStart").map(node=>node.attributes["w:name"]);
  expect(starts).toHaveLength(2);
});

it("numbers image captions as Figure and keeps the explicit table caption styles and sides",()=>{
  const {body}=docxBody(source(
    p("refs",xref("caption:pic",2,"1"),t(" "),xref("caption:below",2,"1")),
    image("pic","A chart"),table("below","Below",undefined,{"caption-side":2}),
  ));
  expect(instructions(body)).toEqual(["REF _X \\h","REF _X \\h","SEQ Figure \\* ARABIC","SEQ Table \\* ARABIC"]);
  const paragraphs=all(body,"w:p").filter(node=>all(node,"w:instrText").some(item=>textContent(item).includes("SEQ")));
  expect(paragraphs.map(textContent)).toEqual(["Figure 1: A chart","Table 1: Below"]);
  // The bottom caption keeps its named style and still follows its table.
  expect(all(paragraphs[1]!,"w:pStyle")[0]!.attributes["w:val"]).not.toBe("Caption");
  const order=all(body,"w:body")[0]!.children.filter(node=>typeof node!=="string").map(node=>(node as {name:string}).name);
  expect(order.indexOf("w:tbl")).toBeLessThan(order.lastIndexOf("w:p"));
});

it("keeps the cached caption number when Word would count the captions in another order",()=>{
  // A bottom caption of an outer table follows the captioned inner table that Breditor counts after it.
  const inner=table("inner","Inner");
  const {out,body}=docxBody(source(p("refs",xref("caption:inner",2,"2")),table("outer","Outer",[inner],{"caption-side":2})));
  expect(instructions(body)).toEqual([]);
  expect(textContent(all(body,"w:p")[0]!)).toBe("2");
  expect(removed(out.losses)).toBe(1);
});

it("restarts the sequence in a later root of a root set",()=>{
  const roots=[0,1].map(index=>({id:`r${index}`,documentJson:source(p(`r${index}`,xref(`caption:t${index}`,2,"1")),table(`t${index}`,"Grid"))}));
  const out=exportRootSetDocx(roots);
  if(!out.ok)throw Error(out.error);
  expect(instructions(xml(out.value,"word/document.xml")).filter(value=>value.startsWith("SEQ"))).toEqual(["SEQ Table \\* ARABIC","SEQ Table \\* ARABIC \\r 1"]);
});

it("writes ODT text:sequence captions and leaves unreferenced labels alone",()=>{
  const out=exportOdt(source(p("refs",xref("caption:b",2,"2")),table("a","First"),table("b","Second"),image("pic","A chart")));
  if(!out.ok)throw Error(out.error);
  const content=xml(out.value,"content.xml");
  const sequences=all(content,"text:sequence");
  expect(sequences.map(node=>[node.attributes["text:name"],textContent(node)])).toEqual([["Table","1"],["Table","2"]]);
  expect(all(content,"text:sequence-ref").map(node=>[node.attributes["text:ref-name"],textContent(node)])).toEqual([[sequences[1]!.attributes["text:ref-name"],"2"]]);
  // "Table 2: Second" (the helper reads only direct text, not the sequence's value).
  const paragraphs=all(content,"text:p").filter(node=>all(node,"text:sequence").length).map(textContent);
  expect(paragraphs).toEqual(["Table : First","Table : Second"]);
  expect(removed(out.losses)).toBe(0);
});

it("round-trips numbered table and image captions through DOCX",async()=>{
  const {out}=docxBody(source(
    p("refs",xref("caption:pic",2,"1"),t(" "),xref("caption:second",2,"2"),t(" "),xref("caption:second",4,"below"),t(" "),xref("caption:second",3,"7")),
    image("pic","A chart"),table("first","Sales"),table("second","Costs"),
  ));
  const options={image:()=>({asset:"a",generation:"g"})};
  const result=await importDocx(owner(),out.value,options);
  const root=rootOf(result) as Element,[,second]=blocks(root,"breditor/table"),[pic]=blocks(root,"breditor/image");
  const id=(node:Element|undefined)=>node!.properties["breditor/block-id"];
  expect(fields(root).map(stored)).toEqual([[`caption:${id(pic)}`,2,"1"],[`caption:${id(second)}`,2,"2"],[`caption:${id(second)}`,4,"below"],[`caption:${id(second)}`,3,"7"]]);
  expect(blocks(root,"breditor/table").map(node=>text(node.children.at(-1) as Element))).toEqual(["Sales","Costs"]);
  expect(result.losses.find(loss=>loss.code==="field")).toBeUndefined();
  // Without `targets-v1` the number stays visible caption text (`field`), as before.
  const plain=await importDocx(owner(false),out.value,options);
  expect(blocks(rootOf(plain) as Element,"breditor/table").map(node=>text(node.children.at(-1) as Element))).toEqual(["Table 1: Sales","Table 2: Costs"]);
  expect(plain.losses.find(loss=>loss.code==="field")?.count).toBeGreaterThan(0);
});

const styles='<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/></w:style>';
const control=(phase:string)=>`<w:r><w:fldChar w:fldCharType="${phase}"/></w:r>`;
const seq=(instruction:string,result:string)=>control("begin")+`<w:r><w:instrText xml:space="preserve"> ${instruction} </w:instrText></w:r>`+control("separate")+run(result)+control("end");
const caption=(content:string)=>para(content,'<w:pStyle w:val="Caption"/>');
const grid='<w:tbl><w:tblPr><w:tblW w:w="1800" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="1800"/></w:tblGrid><w:tr><w:tc><w:p>'+run("cell")+"</w:p></w:tc></w:tr></w:tbl>";
async function importBody(body:string){
  const result=await importDocx(owner(),docx({body,styles}));
  expect(result.ok,JSON.stringify(result)).toBe(true);
  return {result,root:rootOf(result) as Element};
}

it("reads Word-authored SEQ captions with the usual separators",async()=>{
  const {root,result}=await importBody(caption(run("Table ")+seq("SEQ Table \\* ARABIC","1")+run(". Sales"))+grid+
    caption(run("Table ")+seq("SEQ Table \\* ARABIC \\* MERGEFORMAT","2")+run(" – Costs"))+grid);
  expect(blocks(root,"breditor/table").map(node=>text(node.children.at(-1) as Element))).toEqual(["Sales","Costs"]);
  expect(result.losses.find(loss=>loss.code==="field")).toBeUndefined();
});

it("keeps ambiguous sequence shapes as visible field results",async()=>{
  const {root,result}=await importBody(
    // A label that does not match its identifier, an unsupported identifier, and a number in mid-caption.
    caption(run("Tabelle ")+seq("SEQ Table \\* ARABIC","1")+run(": Umsatz"))+grid+
    caption(run("Exhibit ")+seq("SEQ Exhibit \\* ARABIC","1")+run(": Costs"))+grid+
    caption(run("See table ")+seq("SEQ Table \\* ARABIC","3"))+grid+
    // A SEQ Figure numbering a table caption, and a SEQ Table outside any caption.
    caption(run("Figure ")+seq("SEQ Figure \\* ARABIC","1")+run(": Wrong"))+grid+
    para(run("Table ")+seq("SEQ Table \\* ARABIC","5")+run(": loose")),
  );
  expect(blocks(root,"breditor/table").map(node=>text(node.children.at(-1) as Element))).toEqual(["Tabelle 1: Umsatz","Exhibit 1: Costs","See table 3","Figure 1: Wrong"]);
  expect(text(root.children.at(-1) as Element)).toBe("Table 5: loose");
  expect(result.losses.find(loss=>loss.code==="field")?.count).toBe(5);
});

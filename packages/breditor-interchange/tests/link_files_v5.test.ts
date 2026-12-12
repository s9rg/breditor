import {describe,it,expect} from "vitest";
import {exportDocx} from "../src/docx.js";
import {importDocx} from "../src/docx_import.js";
import {producerTarget} from "../src/docx_import/convert.js";
import {exportOdt} from "../src/odt.js";
import {exportEpub} from "../src/epub.js";
import type {InterchangeOwner} from "../src/index.js";
import {unzip} from "./docx_support.js";
import {PNG} from "./docx_import_png.js";

/**
 * Rich V5 contact links (safeLinkV2: canonical mailto:, tel:, sms:) through the file formats (docs/RICH_LANGUAGE_V5.md,
 * "Interchange"). The file exporters take a stored document, not an owner, and write the canonical safeLinkV2
 * grammar: native admission already keeps V1–V4 documents to safeLinkV1 targets. DOCX import follows the owner's
 * policy, as HTML import does. scripts/check-link-producers.mjs runs the same links through LibreOffice and Cocoa.
 */
const CONTACTS=["mailto:jane@example.com?subject=Hello%20there","tel:+1-555-555-0100","sms:+15555550100?body=Hi","mailto:jane@example.com?subject=%E2%9C%93"];
const WEB="https://example.com/a?b=c#d";
const LINK="breditor-inline/link";
/** One paragraph per target; every link is stored with new-window true, which a contact link never honours. */
const documentJson=(targets:readonly string[])=>JSON.stringify({root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children:targets.map((href,i)=>(
 {kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":`p${i}`},children:[{kind:"text",text:`link ${i}`,formats:[{type:LINK,properties:{"breditor-inline/href":href,"breditor-inline/new-window":true}}]}]}))}});
function owner(linkPolicy:1|2):InterchangeOwner{
 return {supportsClipboardInterchange:()=>true,supportsImageLinks:()=>true,linkPolicyVersion:()=>linkPolicy,
  admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
  validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"flow",structuredJson:source,plainText:""};}};
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J=any;
const links=(structuredJson:string)=>{const out:[string,boolean][]=[];const walk=(n:J)=>{if(n.kind==="text"){const f=n.formats.find((x:J)=>x.type===LINK);if(f)out.push([f.properties["breditor-inline/href"],f.properties["breditor-inline/new-window"]]);}else(n.children??[]).forEach(walk);};walk(JSON.parse(structuredJson).document.root);return out;};
const ok=<T,>(r:{ok:true;value:T}|{ok:false;error:string}):T=>{if(!r.ok)throw Error(r.error);return r.value;};
const text=(bytes:Uint8Array,name:string)=>new TextDecoder().decode(unzip(bytes).find(f=>f.name===name)!.data);

describe("rich V5 contact links in DOCX, ODT and EPUB",()=>{
 it("DOCX export writes contact links in the same window; a V5 owner imports them exactly, a V4 owner drops them",async()=>{
  const docx=ok(exportDocx(documentJson([...CONTACTS,WEB])));
  const rels=text(docx,"word/_rels/document.xml.rels");
  for(const href of CONTACTS)expect(rels).toContain(`Target="${href.replace(/&/g,"&amp;")}"`);
  // Only the web link keeps its new-window target frame.
  expect(text(docx,"word/document.xml").match(/w:tgtFrame="_blank"/g)).toHaveLength(1);
  const v5=await importDocx(owner(2),docx);
  expect(v5.ok&&v5.losses).toEqual([]);
  expect(links(ok(v5).structuredJson)).toEqual([...CONTACTS.map(href=>[href,false]),[WEB,true]]);
  const v4=await importDocx(owner(1),docx);
  expect(links(ok(v4).structuredJson)).toEqual([[WEB,true]]);
  expect(v4.ok&&v4.losses.find(l=>l.code==="unsafe-link")?.count).toBe(CONTACTS.length);
 });
 it("ODT export writes contact links without a target frame",()=>{
  const content=text(ok(exportOdt(documentJson([...CONTACTS,WEB]))),"content.xml");
  for(const href of CONTACTS)expect(content).toContain(`xlink:href="${href.replace(/&/g,"&amp;")}"`);
  expect(content.match(/office:target-frame-name="_blank"/g)).toHaveLength(1);
 });
 it("EPUB export keeps contact links in the chapter XHTML",()=>{
  const epub=ok(exportEpub(documentJson([...CONTACTS,WEB]),{title:"Links",language:"en",identifier:"urn:uuid:5e1f3c2a-0000-4000-8000-000000000002",modified:"2026-12-12T00:00:00Z"}));
  const chapter=unzip(epub).filter(f=>/^EPUB\/chapter-\d+\.xhtml$/.test(f.name)).map(f=>new TextDecoder().decode(f.data)).join("");
  for(const href of CONTACTS)expect(chapter).toContain(`href="${href.replace(/&/g,"&amp;")}"`);
 });
 it("DOCX import re-escapes a LibreOffice IRI query (RFC 3987) and nothing else",()=>{
  // LibreOffice writes mailto:…?subject=%E2%9C%93 back decoded.
  expect(producerTarget("mailto:jane@example.com?subject=✓")).toBe("mailto:jane@example.com?subject=%E2%9C%93");
  expect(producerTarget("sms:+15555550100?body=Привет")).toBe("sms:+15555550100?body=%D0%9F%D1%80%D0%B8%D0%B2%D0%B5%D1%82");
  // The address part, other schemes, and targets without a query are left for the policy to decide.
  for(const target of ["mailto:jöhn@example.com","mailto:jöhn@example.com?subject=a","https://example.com/?q=✓","tel:+١٢٣٤","mailto:jane@example.com"])
   expect(producerTarget(target).slice(0,target.indexOf("?")<0?undefined:target.indexOf("?"))).toBe(target.slice(0,target.indexOf("?")<0?undefined:target.indexOf("?")));
  expect(producerTarget("https://example.com/?q=✓")).toBe("https://example.com/?q=✓");
  // A lone surrogate cannot be escaped: the target is returned unchanged, never thrown on.
  expect(producerTarget("mailto:a@b.example?subject=\ud800")).toBe("mailto:a@b.example?subject=\ud800");
 });

 it("a linked image keeps its contact link through DOCX for a V5 owner and drops it for a V4 owner",async()=>{
  const href="mailto:jane@example.com?subject=Hello%20there";
  const source=JSON.stringify({root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children:[
   {kind:"element",type:"breditor/image",entityId:null,properties:{"breditor/image-id":"i1","breditor/asset-id":"a1","breditor/asset-generation":"g1","breditor/alt-text":"Mail us","breditor/decorative":false,"breditor/image-href":href,"breditor/image-link-new-window":true},children:[]}]}});
  const docx=ok(exportDocx(source,{image:()=>PNG}));
  expect(text(docx,"word/_rels/document.xml.rels")).toContain(`Target="${href}"`);
  expect(text(docx,"word/document.xml")).not.toContain("w:tgtFrame");
  const image=(r:Awaited<ReturnType<typeof importDocx>>)=>{const find=(n:J):J=>n.type==="breditor/image"?n:(n.children??[]).map(find).find(Boolean);return find(JSON.parse(ok(r).structuredJson).document.root)?.properties;};
  const v5=await importDocx(owner(2),docx,{image:()=>({asset:"a1",generation:"g1"})});
  expect(image(v5)?.["breditor/image-href"]).toBe(href);
  expect(image(v5)?.["breditor/image-link-new-window"]).toBeUndefined();
  const v4=await importDocx(owner(1),docx,{image:()=>({asset:"a1",generation:"g1"})});
  expect(image(v4)?.["breditor/image-href"]).toBeUndefined();
  expect(v4.ok&&v4.losses.some(l=>l.code==="unsafe-link")).toBe(true);
 });
});

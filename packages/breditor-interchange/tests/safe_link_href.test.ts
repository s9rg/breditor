import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {canonicalSafeLinkHrefV1,isNewSafeLinkHrefV1,isSafeLinkHrefV1} from "../src/safe_link_href.js";
import {safeUrl} from "../src/safe_url.js";
import {isImageLinkHrefV1} from "../src/image_link_href.js";
import {autolinkCandidate} from "../src/autolink.js";
import {exportDocx} from "../src/docx.js";
import {importDocx} from "../src/docx_import.js";
import {rootOf,stagingOwner} from "./docx_import_support.js";

/** The shared table owned by Rust `rich_content/safe_link_href.rs`; every consumer path runs it. */
interface Case {readonly group:string;readonly input:string;readonly html?:string;readonly admitted:string|null;readonly stored?:boolean;readonly autolink:string|null;readonly note:string}
const CASES:readonly Case[]=JSON.parse(readFileSync(new URL("../../../crates/breditor-core/src/rich_content/safe_link_href_v1_cases.json",import.meta.url),"utf8")).cases;
const label=(row:Case)=>`${row.group}: ${row.note} ${JSON.stringify(row.input).slice(0,80)}`;
const escapeAttribute=(value:string)=>value.replace(/&/g,"&amp;").replace(/"/g,"&quot;").replace(/</g,"&lt;").replace(/>/g,"&gt;");

function staging(){
 const owner:InterchangeOwner={supportsClipboardInterchange:()=>true,admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
 return createRichInterchange(owner);
}
type Imported=ReturnType<ReturnType<typeof staging>["importHtml"]>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const runs=(n:any):any[]=>n.kind==="text"?[n]:(n.children??[]).flatMap(runs);
/** Every link href in an imported clipboard transfer. */
function hrefs(value:Imported):string[] {
 if(!value.ok)throw Error(value.error);
 // eslint-disable-next-line @typescript-eslint/no-explicit-any
 return runs(JSON.parse(value.value.structuredJson).document.root).flatMap(r=>r.formats.filter((f:any)=>f.type==="breditor-inline/link").map((f:any)=>f.properties["breditor-inline/href"]));
}
const linkDoc=(href:string)=>JSON.stringify({kind:"flow",document:{root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children:[
 {kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:[{kind:"text",text:"x",formats:[{type:"breditor-inline/link",properties:{"breditor-inline/href":href,"breditor-inline/new-window":false}}]}]},
]}}});

describe("one link URL policy across interchange paths",()=>{
 it("is a byte-identical copy of the browser policy module",()=>{
  const read=(path:string)=>readFileSync(new URL(path,import.meta.url),"utf8");
  expect(read("../src/safe_link_href.ts")).toBe(read("../../breditor-browser/src/safe_link_href.ts"));
  expect(CASES.length).toBeGreaterThan(60);
 });
 it("policy, safeUrl and the image-link subset follow the table",()=>{
  for(const row of CASES){
   expect(canonicalSafeLinkHrefV1(row.input),label(row)).toBe(row.admitted);
   expect(safeUrl(row.input),label(row)).toBe(row.admitted);
   expect(isNewSafeLinkHrefV1(row.input),label(row)).toBe(row.admitted===row.input);
   expect(isSafeLinkHrefV1(row.input),label(row)).toBe(row.stored??row.admitted===row.input);
   expect(isImageLinkHrefV1(row.input),label(row)).toBe(row.stored??row.admitted===row.input);
  }
 });
 it("autolink: Markdown autolink candidates match Rust typed autolink row for row",()=>{
  for(const row of CASES){
   const found=autolinkCandidate(row.input);
   expect(found?.href??null,label(row)).toBe(row.autolink);
   if(found)expect(canonicalSafeLinkHrefV1(found.href),label(row)).toBe(found.href);
  }
 });
 it("clipboard paste: foreign HTML links keep exactly the admitted href",()=>{
  for(const row of CASES){
   if(row.input.includes("\u0000"))continue; // HTML decodes NUL to U+FFFD, so the attribute cannot carry it.
   const value=staging().importHtml(`<p><a href="${row.html??escapeAttribute(row.input)}">x</a></p>`);
   expect(hrefs(value),label(row)).toEqual(row.admitted===null?[]:[row.admitted]);
   // An over-long URL is dropped first by the HTML import resource limit (#422), before the policy runs.
   const oversize=new TextEncoder().encode(row.input).length>2048;
   if(row.admitted===null&&value.ok)expect(value.losses.map(l=>l.code),label(row)).toContain(oversize?"resource-limit-url-bytes":"unsafe-link");
  }
 });
 it("Markdown import: link destinations keep exactly the admitted href (no Unicode-host conversion)",()=>{
  for(const row of CASES){
   // `<…>` destinations cannot contain angle brackets, line breaks or (unescaped) backslashes or entities.
   // CommonMark percent-encodes spaces, controls and a stray `%` inside a destination (markdown-it
   // normalizeLink is kept for GFM conformance), so those rows are Markdown-specific; the HTML paths cover them.
   if(/[<>\\&\p{White_Space}\p{Cc}\p{Cf}]|%(?![0-9A-Fa-f]{2})/u.test(row.input)||row.input==="")continue;
   expect(hrefs(staging().importMarkdown(`[x](<${row.input}>)`)),label(row)).toEqual(row.admitted===null?[]:[row.admitted]);
  }
 });
 it("export: HTML and Markdown write only the admitted href, and re-import it unchanged",()=>{
  for(const row of CASES){
   if(row.input.includes("\u0000"))continue;
   const adapter=staging(),html=adapter.exportHtml(linkDoc(row.input));
   if(!html.ok)throw Error(html.error);
   expect(html.value.includes("<a "),label(row)).toBe(row.admitted!==null);
   if(row.admitted!==null)expect(html.value,label(row)).toContain(`href="${escapeAttribute(row.admitted)}"`);
   expect(hrefs(adapter.importHtml(html.value)),label(row)).toEqual(row.admitted===null?[]:[row.admitted]);
   const markdown=adapter.exportMarkdown(linkDoc(row.input));
   if(!markdown.ok)throw Error(markdown.error);
   expect(hrefs(adapter.importMarkdown(markdown.value)),label(row)).toEqual(row.admitted===null?[]:[row.admitted]);
  }
 });
 it("export: DOCX hyperlinks carry only the admitted href through a DOCX round trip",async()=>{
  for(const row of CASES){
   if(row.input.includes("\u0000"))continue;
   const source=JSON.stringify({format:"breditor/document",formatVersion:2,root:JSON.parse(linkDoc(row.input)).document.root});
   const bytes=exportDocx(source);
   if(!bytes.ok)throw Error(bytes.error);
   const result=await importDocx(stagingOwner().owner,bytes.value);
   // Without bookmark support `#frag` is an unsafe URL here too (internal links are a separate typed path).
   const expected=row.admitted===null?[]:[row.admitted];
   expect(runs(rootOf(result)).flatMap(r=>r.formats.filter((f:{type:string})=>f.type==="breditor-inline/link").map((f:{properties:Record<string,unknown>})=>f.properties["breditor-inline/href"])),label(row)).toEqual(expected);
  }
 });
});

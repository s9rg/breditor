import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {canonicalSafeLinkHrefV2,isNewSafeLinkHrefV2,isSafeLinkHrefV2} from "../src/safe_link_href.js";
import {safeUrl} from "../src/safe_url.js";
import {isImageLinkHrefFor} from "../src/image_link_href.js";

/** The rich V5 `safeLinkV2` table owned by Rust `rich_content/safe_link_href_v2.rs`. */
interface Case {readonly group:string;readonly input:string;readonly admitted:string|null;readonly stored?:boolean;readonly note:string}
const CASES:readonly Case[]=JSON.parse(readFileSync(new URL("../../../crates/breditor-core/src/rich_content/safe_link_href_v2_cases.json",import.meta.url),"utf8")).cases;
const label=(row:Case)=>`${row.group}: ${row.note} ${JSON.stringify(row.input).slice(0,80)}`;
const escapeAttribute=(value:string)=>value.replace(/&/g,"&amp;").replace(/"/g,"&quot;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
const CONTACTS=["mailto:jane@example.com?subject=Hello%20there","tel:+1-555-555-0100","sms:+15555550100?body=Hi"];

/** A staging owner of rich language 4 (policy 1) or 5 (policy 2). Native admission is out of scope here. */
function staging(linkPolicy:1|2){
 const owner:InterchangeOwner={supportsClipboardInterchange:()=>true,supportsImageLinks:()=>true,linkPolicyVersion:()=>linkPolicy,
  admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
  validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
 return createRichInterchange(owner,{resolveImage:({src})=>({asset:src.replace(/[^A-Za-z0-9]/g,"-"),generation:"g"})});
}
type Imported=ReturnType<ReturnType<typeof staging>["importHtml"]>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const runs=(n:any):any[]=>n.kind==="text"?[n]:(n.children??[]).flatMap(runs);
function hrefs(value:Imported):string[] {
 if(!value.ok)throw Error(value.error);
 // eslint-disable-next-line @typescript-eslint/no-explicit-any
 return runs(JSON.parse(value.value.structuredJson).document.root).flatMap(r=>r.formats.filter((f:any)=>f.type==="breditor-inline/link").map((f:any)=>f.properties["breditor-inline/href"]));
}
function imageHref(value:Imported):unknown {
 if(!value.ok)throw Error(value.error);
 // eslint-disable-next-line @typescript-eslint/no-explicit-any
 const find=(n:any):any=>n.type==="breditor/image"?n:(n.children??[]).map(find).find(Boolean);
 return find(JSON.parse(value.value.structuredJson).document.root)?.properties["breditor/image-href"];
}
const linkDoc=(href:string,newWindow=false)=>JSON.stringify({kind:"flow",document:{root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children:[
 {kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:[{kind:"text",text:"x",formats:[{type:"breditor-inline/link",properties:{"breditor-inline/href":href,"breditor-inline/new-window":newWindow}}]}]},
]}}});

describe("rich V5 interchange keeps safeLinkV2 contact links",()=>{
 it("the interchange copy, safeUrl and the image-link subset follow the V2 table",()=>{
  expect(CASES.length).toBeGreaterThan(60);
  for(const row of CASES){
   expect(canonicalSafeLinkHrefV2(row.input),label(row)).toBe(row.admitted);
   expect(safeUrl(row.input,2),label(row)).toBe(row.admitted);
   expect(isNewSafeLinkHrefV2(row.input),label(row)).toBe(row.admitted===row.input);
   expect(isSafeLinkHrefV2(row.input),label(row)).toBe(row.stored??row.admitted===row.input);
   expect(isImageLinkHrefFor(row.input,2),label(row)).toBe(row.stored??row.admitted===row.input);
  }
 });
 it("paste/import: a V5 owner keeps exactly the admitted href, a V4 owner drops contact links",()=>{
  for(const row of CASES){
   const value=staging(2).importHtml(`<p><a href="${escapeAttribute(row.input)}">x</a></p>`);
   expect(hrefs(value),label(row)).toEqual(row.admitted===null?[]:[row.admitted]);
  }
  for(const href of CONTACTS){
   const old=staging(1).importHtml(`<p><a href="${escapeAttribute(href)}">x</a></p>`);
   expect(hrefs(old)).toEqual([]);
   if(old.ok)expect(old.losses.map(l=>l.code)).toContain("unsafe-link");
   // Markdown link destinations and autolinks go through the same policy.
   expect(hrefs(staging(2).importMarkdown(`[x](<${href}>)`))).toEqual([href]);
   expect(hrefs(staging(1).importMarkdown(`[x](<${href}>)`))).toEqual([]);
   // A linked image takes the enclosing link under the owner's policy.
   const image=`<a href="${escapeAttribute(href)}"><img src="https://example.com/a.png" alt="Chart"></a>`;
   expect(imageHref(staging(2).importHtml(image))).toBe(href);
   expect(imageHref(staging(1).importHtml(image))).toBeUndefined();
  }
 });
 it("export: HTML and Markdown keep contact links for V5 (same window) and re-import them unchanged",()=>{
  for(const href of CONTACTS){
   const adapter=staging(2),html=adapter.exportHtml(linkDoc(href,true));
   if(!html.ok)throw Error(html.error);
   expect(html.value).toContain(`<a href="${escapeAttribute(href)}">x</a>`);expect(html.value).not.toContain("target=");
   expect(hrefs(adapter.importHtml(html.value))).toEqual([href]);
   const markdown=adapter.exportMarkdown(linkDoc(href));
   if(!markdown.ok)throw Error(markdown.error);
   expect(hrefs(adapter.importMarkdown(markdown.value))).toEqual([href]);
   // V1–V4 owners never export a contact link.
   const old=staging(1).exportHtml(linkDoc(href));
   if(!old.ok)throw Error(old.error);
   expect(old.value).not.toContain("<a ");expect(old.losses.map(l=>l.code)).toContain("unsafe-link");
  }
  // http(s) links keep their new-window attributes under V5.
  const http=staging(2).exportHtml(linkDoc("https://example.com/",true));
  expect(http.ok&&http.value).toContain('<a href="https://example.com/" target="_blank" rel="noopener noreferrer">x</a>');
 });
});

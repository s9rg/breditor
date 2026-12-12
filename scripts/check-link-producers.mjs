/**
 * Link interchange with real producers (docs/LINK_URL_POLICY.md, "Producer interchange").
 *
 * Every canonical target of the shared tables (crates/breditor-core/src/rich_content/safe_link_href_v1_cases.json,
 * and the mailto:/tel:/sms: rows of safe_link_href_v2_cases.json; rows whose input is already canonical and at most
 * 300 characters) is one linked paragraph, a few web links opening in a new window. Import uses the rich V5
 * safeLinkV2 policy, which admits both sets. Breditor exports the document, a real producer opens and re-saves it,
 * and Breditor imports it back:
 *
 * - Breditor alone: DOCX, HTML and Markdown;
 * - LibreOffice Writer: DOCX → DOCX (MS Word 2007 XML), DOCX → ODT → DOCX, and HTML → HTML (Writer/Web);
 * - Cocoa HTML Writer (macOS `textutil`, the writer behind TextEdit, Notes and Pages): HTML → RTF → HTML.
 *
 * Each paragraph's link target and new-window flag after the trip is compared with the original. Writes the receipt
 * to target/link-producers.json; exits non-zero when a target is lost or changed, or a flag changes without a
 * documented producer reason (`documented`). The interchange package must be built first. LibreOffice comes from
 * scripts/convert-document.mjs sofficePath.
 */
import {execFileSync} from "node:child_process";
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
import {libreOfficeConvert,sofficePath} from "./convert-document.mjs";

const repo=join(dirname(fileURLToPath(import.meta.url)),"..");
const {exportDocx}=await import("../packages/breditor-interchange/dist/docx.js");
const {exportOdt}=await import("../packages/breditor-interchange/dist/odt.js");
const {importDocx}=await import("../packages/breditor-interchange/dist/docx_import.js");
const {createRichInterchange}=await import("../packages/breditor-interchange/dist/index.js");

const table=name=>JSON.parse(readFileSync(join(repo,`crates/breditor-core/src/rich_content/safe_link_href_${name}_cases.json`),"utf8")).cases;
const canonicalTargets=cases=>[...new Set(cases.filter(row=>row.admitted!==null&&row.admitted===row.input&&row.input.length<=300).map(row=>row.input))];
/** safeLinkV1 (rich V1–V4) targets, then the safeLinkV2 (rich V5) contact targets: mailto:, tel:, sms:. */
const v1Targets=canonicalTargets(table("v1")),v2Targets=canonicalTargets(table("v2")).filter(href=>!/^https?:/.test(href));
/** [label, href, newWindow, policy]: every third web target opens in a new window (contact links never do). */
export const linkRuns=[...v1Targets.map((href,i)=>[`Link ${String(i).padStart(3,"0")}`,href,i%3===1,1]),
 ...v2Targets.map((href,i)=>[`Contact ${String(i).padStart(3,"0")}`,href,false,2])];
const LINK="breditor-inline/link";
const paragraph=(id,text,href,newWindow)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},
 children:[{kind:"text",text,formats:[{type:LINK,properties:{"breditor-inline/href":href,"breditor-inline/new-window":newWindow}}]}]});
const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"link-producers"},
 children:linkRuns.map(([text,href,newWindow],i)=>paragraph(`b${i}`,text,href,newWindow))};
const documentJson=JSON.stringify({root});

const owner={supportsClipboardInterchange:()=>true,
 admitClipboardRoot(kind,rootJson){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(rootJson)}}),plainText:""};},
 validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"flow",structuredJson:source,plainText:""};}};
/** The V5 owner shape: safeLinkV2 admits the contact links on import. Every trip imports with it. */
owner.linkPolicyVersion=()=>2;
const interchange=createRichInterchange(owner);
const ok=(result,label)=>{if(!result.ok)throw Error(`${label}: ${result.error}`);return result.value;};

/** label → {href,newWindow} of the first linked run whose text contains the label. */
function observe(rootNode){
 const out={};
 const walk=node=>{
  if(node.kind==="text"){
   const link=node.formats.find(f=>f.type===LINK);
   for(const [label] of linkRuns)if(node.text.includes(label)&&!(label in out))out[label]=link?{href:link.properties["breditor-inline/href"],newWindow:link.properties["breditor-inline/new-window"]}:null;
  }else for(const c of node.children??[])walk(c);
 };
 walk(rootNode);return out;
}
/**
 * Producer behaviour that changes a value for a reason outside Breditor, each checked rather than waived.
 * Returns the reason, or null when the difference is unexplained (a failure).
 */
function documented(trip,property,expected,actual){
 if(property==="newWindow"&&expected===true&&actual===false&&trip==="cocoa-html-rtf-html")
  return "RTF hyperlink fields carry no target frame, so Cocoa's HTML writer drops target=\"_blank\".";
 return null;
}
function compare(observed,trip){
 const rows=[];
 for(const [label,href,newWindow] of linkRuns){
  const got=observed[label];
  const hrefVerdict=got?.href===href?"exact":"lost";
  rows.push({label,property:"href",expected:href,actual:got?.href??null,verdict:hrefVerdict});
  if(got){
   const reason=got.newWindow===newWindow?null:documented(trip,"newWindow",newWindow,got.newWindow);
   rows.push({label,property:"newWindow",expected:newWindow,actual:got.newWindow,verdict:got.newWindow===newWindow?"exact":reason?"documented":"lost",...(reason?{reason}:{})});
  }
 }
 return rows;
}
const importedDocx=async bytes=>JSON.parse(ok(await importDocx(owner,bytes),"DOCX import").structuredJson).document.root;
const importedHtml=html=>JSON.parse(ok(interchange.importHtml(html),"HTML import").structuredJson).document.root;

const flow=JSON.stringify({kind:"flow",document:{root}});
const docx=ok(exportDocx(documentJson),"DOCX export"),odt=ok(exportOdt(documentJson),"ODT export");
const html=ok(interchange.exportHtml(flow),"HTML export"),markdown=ok(interchange.exportMarkdown(flow),"Markdown export");
const page=`<!doctype html><html><head><meta charset="utf-8"><title>Links</title></head><body>${html}</body></html>`;
const soffice=sofficePath(),receipt={format:"breditor/link-producer-check",formatVersion:1,date:new Date().toISOString().slice(0,10),
 tools:{libreoffice:execFileSync(soffice,["--version"],{encoding:"utf8"}).trim(),textutil:"/usr/bin/textutil (macOS "+execFileSync("sw_vers",["-productVersion"],{encoding:"utf8"}).trim()+")"},
 fixture:{links:linkRuns.length,web:v1Targets.length,contact:v2Targets.length,newWindow:linkRuns.filter(r=>r[2]).length,source:["crates/breditor-core/src/rich_content/safe_link_href_v1_cases.json","crates/breditor-core/src/rich_content/safe_link_href_v2_cases.json"],importPolicy:"safeLinkV2"},trips:{}};

const trips={
 "breditor-self-docx":async()=>importedDocx(docx),
 "breditor-self-html":async()=>importedHtml(page),
 "markdown":async()=>JSON.parse(ok(interchange.importMarkdown(markdown),"Markdown import").structuredJson).document.root,
 "libreoffice-docx-to-docx":async()=>importedDocx(await libreOfficeConvert({bytes:docx,extension:"docx"},"docx:MS Word 2007 XML","docx")),
 "libreoffice-odt-to-docx":async()=>importedDocx(await libreOfficeConvert({bytes:odt,extension:"odt"},"docx:MS Word 2007 XML","docx")),
 "libreoffice-html-to-html":async()=>importedHtml(new TextDecoder().decode(await libreOfficeConvert({bytes:new TextEncoder().encode(page),extension:"html"},"html:HTML (StarWriter)","html"))),
 "cocoa-html-rtf-html":async()=>{
  const work=mkdtempSync(join(tmpdir(),"breditor-textutil-"));
  try{writeFileSync(join(work,"in.html"),page);
   execFileSync("/usr/bin/textutil",["-convert","rtf","-output",join(work,"out.rtf"),join(work,"in.html")]);
   execFileSync("/usr/bin/textutil",["-convert","html","-output",join(work,"out.html"),join(work,"out.rtf")]);
   return importedHtml(readFileSync(join(work,"out.html"),"utf8"));}
  finally{rmSync(work,{recursive:true,force:true});}
 },
};
let failed=0;
for(const [name,trip] of Object.entries(trips)){
 const rows=compare(observe(await trip()),name);
 const counts=rows.reduce((c,r)=>(c[r.verdict]=(c[r.verdict]??0)+1,c),{});
 receipt.trips[name]={counts,differences:rows.filter(r=>r.verdict!=="exact")};
 console.log(name,JSON.stringify(counts));
 for(const r of rows.filter(r=>r.verdict==="lost"))console.log("  lost",JSON.stringify(r));
 failed+=counts.lost??0;
}
mkdirSync(join(repo,"target"),{recursive:true});
writeFileSync(join(repo,"target/link-producers.json"),JSON.stringify(receipt,null,1)+"\n");
console.log(failed?`link-producers: ${failed} values lost or changed without a documented producer reason`:"link-producers: every link survived every trip or changed for a documented producer reason");
process.exitCode=failed?1:0;

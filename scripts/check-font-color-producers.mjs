/**
 * Font, size and color interchange with real producers (docs/FONT_AND_COLOR_POLICY.md, "Producer interchange").
 *
 * One fixture document (each standard family preset, sizes across 8..96 px, text and background colors,
 * combinations) is exported by Breditor, opened and re-saved by a real producer, and imported back:
 *
 * - LibreOffice Writer: DOCX → DOCX (MS Word 2007 XML), DOCX → ODT → DOCX, and HTML → HTML (Writer/Web);
 * - Cocoa HTML Writer (macOS `textutil`, the writer behind TextEdit, Notes and Pages): HTML → RTF → HTML.
 *
 * Each run's family, size, text color and background color after the trip is compared with the original.
 * Writes the receipt to target/font-color-producers.json; exits non-zero when a property is lost or changed
 * beyond the documented tolerance (sizes may round by at most 1 px through point-based producers) and no
 * documented producer reason (`documented`) explains it. Properties a producer adds (Cocoa makes its default
 * Times 12 px explicit on every paragraph) are reported as `added`, not failed.
 * The interchange package must be built first. LibreOffice comes from scripts/convert-document.mjs sofficePath.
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

const F="breditor-inline/";
const family=v=>({type:`${F}font-family`,properties:{[`${F}family`]:v}});
const size=v=>({type:`${F}text-size`,properties:{[`${F}pixels`]:v}});
const color=v=>({type:`${F}text-color`,properties:{[`${F}rgb24`]:v}});
const background=v=>({type:`${F}background-color`,properties:{[`${F}rgb24`]:v}});
const sorted=formats=>[...formats].sort((a,b)=>a.type<b.type?-1:a.type>b.type?1:0);
/** [label, formats]; each run is its own paragraph so producers cannot merge neighbours. */
export const fontColorRuns=[
 ["Family system",[family(1)]],["Family sans",[family(2)]],["Family serif",[family(3)]],["Family mono",[family(4)]],
 ["Size 8",[size(8)]],["Size 12",[size(12)]],["Size 15",[size(15)]],["Size 16",[size(16)]],["Size 21",[size(21)]],["Size 36",[size(36)]],["Size 96",[size(96)]],
 ["Color red",[color(0xd92d20)]],["Color blue",[color(0x175cd3)]],["Color near black",[color(0x1f2933)]],
 ["Background yellow",[background(0xfef08a)]],["Background green",[background(0xbbf7d0)]],
 ["Combined serif 24 blue on yellow",[family(3),size(24),color(0x175cd3),background(0xfef08a)]],
];
const paragraph=(id,text,formats)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:[{kind:"text",text,formats:sorted(formats)}]});
const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"font-color-producers"},
 children:fontColorRuns.map(([text,formats],i)=>paragraph(`b${i}`,text,formats))};
const documentJson=JSON.stringify({root});

const owner={supportsClipboardInterchange:()=>true,
 admitClipboardRoot(kind,rootJson){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(rootJson)}}),plainText:""};},
 validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"flow",structuredJson:source,plainText:""};}};
const interchange=createRichInterchange(owner);
const ok=(result,label)=>{if(!result.ok)throw Error(`${label}: ${result.error}`);return result.value;};

/** label → {family,size,color,background} of the run(s) whose text contains the label. */
function observe(rootNode){
 const out={};
 const walk=node=>{if(node.kind==="text"){for(const [label] of fontColorRuns)if(node.text.includes(label)){const v={};for(const f of node.formats){const k=f.type.slice(F.length);if(["font-family","text-size","text-color","background-color"].includes(k))v[k]=Object.values(f.properties)[0];if(f.type===`${F}code`)v.code=true;}out[label]=v;}}else for(const c of node.children??[])walk(c);};
 walk(rootNode);return out;
}
const expected=Object.fromEntries(fontColorRuns.map(([label,formats])=>[label,Object.fromEntries(formats.map(f=>[f.type.slice(F.length),Object.values(f.properties)[0]]))]));
const hex=v=>`#${v.toString(16).padStart(6,"0")}`;
const channels=v=>[v>>16&255,v>>8&255,v&255];
/**
 * Producer behaviour that changes a value for a reason outside Breditor, each checked rather than waived.
 * Returns the reason, or null when the difference is unexplained (a failure).
 */
function documented(trip,label,key,value,actual,got){
 const docx=trip.endsWith("docx");
 if(docx&&key==="font-family"&&value===4&&actual===undefined&&got?.code===true)
  return "DOCX writes the monospace family and inline code as Courier New; DOCX import reads Courier New as inline code (docs/DOCUMENT_CONVERSION.md).";
 if(trip==="libreoffice-odt-to-docx"&&key==="text-size"&&value===16&&actual===undefined)
  return "LibreOffice writes 12 pt (16 px) as the document default size, so the run is unformatted and renders at the editor's 16 px default.";
 if(trip==="libreoffice-html-to-html"&&key==="background-color"&&actual===undefined)
  return "LibreOffice's HTML import ignores the background of Breditor's semantic <mark> (it keeps a <span> background); the DOCX and ODT trips keep the highlight.";
 if(trip==="cocoa-html-rtf-html"&&key==="font-family"&&value===1&&actual===2)
  return "Cocoa writes system-ui as 'Helvetica Neue', which approximates the sans-serif preset.";
 if(trip==="cocoa-html-rtf-html"&&key.endsWith("color")&&typeof actual==="number"&&channels(value).every((c,i)=>Math.abs(c-channels(actual)[i])<=32))
  return "Cocoa keeps the exact sRGB colour in its RTF (\\cssrgb) but its HTML writer converts it to device RGB (each channel within 32).";
 return null;
}
function compare(observed,trip){
 const rows=[];
 for(const [label,want] of Object.entries(expected)){
  const got=observed[label]??null;
  for(const [key,value] of Object.entries(want)){
   const actual=got?.[key];
   const reason=actual===value?null:documented(trip,label,key,value,actual,got);
   const verdict=actual===value?"exact":key==="text-size"&&typeof actual==="number"&&Math.abs(actual-value)<=1?"rounded":reason?"documented":"lost";
   rows.push({label,property:key,expected:key.endsWith("color")?hex(value):value,actual:actual===undefined?null:key.endsWith("color")?hex(actual):actual,verdict,...(reason?{reason}:{})});
  }
  // Properties the trip added (for example a producer default font) are reported, not failed.
  for(const [key,value] of Object.entries(got??{}))if(!(key in want)&&key!=="code")rows.push({label,property:key,expected:null,actual:key.endsWith("color")?hex(value):value,verdict:"added"});
 }
 return rows;
}
const importedDocx=async bytes=>JSON.parse(ok(await importDocx(owner,bytes),"DOCX import").structuredJson).document.root;
const importedHtml=html=>JSON.parse(ok(interchange.importHtml(html),"HTML import").structuredJson).document.root;

const docx=ok(exportDocx(documentJson),"DOCX export"),odt=ok(exportOdt(documentJson),"ODT export");
const html=ok(interchange.exportHtml(JSON.stringify({kind:"flow",document:{root}})),"HTML export");
const page=`<!doctype html><html><head><meta charset="utf-8"><title>Font and color</title></head><body>${html}</body></html>`;
const soffice=sofficePath(),receipt={format:"breditor/font-color-producer-check",formatVersion:1,date:new Date().toISOString().slice(0,10),
 tools:{libreoffice:execFileSync(soffice,["--version"],{encoding:"utf8"}).trim(),textutil:"/usr/bin/textutil (macOS "+execFileSync("sw_vers",["-productVersion"],{encoding:"utf8"}).trim()+")"},
 fixture:fontColorRuns.length,trips:{}};

const trips={
 "breditor-self-docx":async()=>importedDocx(docx),
 "breditor-self-html":async()=>importedHtml(page),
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
writeFileSync(join(repo,"target/font-color-producers.json"),JSON.stringify(receipt,null,1)+"\n");
console.log(failed?`font-color-producers: ${failed} properties lost or changed without a documented producer reason`:"font-color-producers: every property survived every trip or changed for a documented producer reason");
process.exitCode=failed?1:0;

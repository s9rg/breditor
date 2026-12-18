// Rich V6 running header, footer and page fields (docs/RICH_LANGUAGE_V6.md slice 10) in interchange: DOCX header
// and footer parts with PAGE/NUMPAGES fields (written and read back), ODT master-page headers and footers, and
// `@page` margin boxes in the HTML page export. The running-text law is a copy of the rich package's.
import {describe,expect,it} from "vitest";
import {exportDocx} from "../src/docx.js";
import {readDocxPageContent} from "../src/docx_import.js";
import {exportOdt} from "../src/odt.js";
import {exportHtmlPage,pageRunningContentOf} from "../src/index.js";
import {runningSegments} from "../src/page_running.js";
import {richRunningSegments} from "../../breditor-experimental-rich-content/src/page_running.js";
import {docx,para,run,stagingOwner} from "./docx_import_support.js";
import {unzip} from "./docx_support.js";

const el=(type:string,properties:Record<string,unknown>,children:unknown[]=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,
  properties:Object.fromEntries(Object.entries(properties).map(([key,value])=>[`breditor/${key}`,value])),children});
const source=(page:Record<string,unknown>)=>JSON.stringify({format:"breditor/document",formatVersion:2,root:el("document",{"document-id":"d",...page},[el("paragraph",{"block-id":"p"},[{kind:"text",text:"Body",formats:[]}])])});
const parts=(bytes:Uint8Array)=>Object.fromEntries(unzip(bytes).map(entry=>[entry.name,new TextDecoder().decode(entry.data)]));
const full={"page-header":"Report <A&B>","page-footer":"Page {page} of {pages} {{x}}","page-first-different":true,"page-first-footer":"Cover"};

describe("rich V6 running content in interchange",()=>{
 it("keeps the running-text law identical to the rich package",()=>{
  for(const text of ["Page {page} of {pages}","{{a}}","{x}","","a\nb","é".repeat(256),"é".repeat(257),"\ud800","{page"])expect(runningSegments(text)).toEqual(richRunningSegments(text));
 });
 it("writes DOCX header and footer parts with PAGE and NUMPAGES fields",()=>{
  const out=exportDocx(source(full));if(!out.ok)throw Error(out.error);
  const files=parts(out.value);
  expect(Object.keys(files).filter(name=>/word\/(header|footer)\d/.test(name)).sort()).toEqual(["word/footer1.xml","word/footer2.xml","word/header1.xml"]);
  expect(files["word/header1.xml"]).toContain('<w:t xml:space="preserve">Report &lt;A&amp;B&gt;</w:t>');
  expect(files["word/footer1.xml"]).toContain('<w:fldSimple w:instr=" PAGE ">');
  expect(files["word/footer1.xml"]).toContain('<w:fldSimple w:instr=" NUMPAGES ">');
  expect(files["word/footer1.xml"]).toContain("> {x}</w:t>");
  const document=files["word/document.xml"]!;
  expect(document).toMatch(/<w:sectPr><w:headerReference w:type="default" r:id="rId\d+"\/><w:footerReference w:type="default" r:id="rId\d+"\/><w:footerReference w:type="first" r:id="rId\d+"\/><w:pgSz/u);
  expect(document).toContain("<w:titlePg/></w:sectPr>");
  expect(files["word/_rels/document.xml.rels"]).toContain('relationships/header" Target="header1.xml"');
  expect(files["[Content_Types].xml"]).toContain('<Override PartName="/word/footer2.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>');
  expect(out.losses).toEqual([]);
  // Without stored content the package is unchanged.
  const plain=exportDocx(source({}));if(!plain.ok)throw Error(plain.error);
  expect(Object.keys(parts(plain.value)).some(name=>name.includes("header"))).toBe(false);
  expect(parts(plain.value)["word/document.xml"]).toContain("<w:sectPr><w:pgSz");
 });
 it("reads its own DOCX header and footer back",async ()=>{
  const out=exportDocx(source(full));if(!out.ok)throw Error(out.error);
  const back=await readDocxPageContent(out.value);
  expect(back).toEqual({ok:true,value:{header:"Report <A&B>",footer:"Page {page} of {pages} {{x}}",firstPageDifferent:true,firstFooter:"Cover"},losses:[]});
  const plain=exportDocx(source({}));if(!plain.ok)throw Error(plain.error);
  expect(await readDocxPageContent(plain.value)).toEqual({ok:true,value:null,losses:[]});
 });
 it("reads Word's complex fields and reports what it drops",async ()=>{
  const W='xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const field=(instr:string,cached:string)=>`<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${instr} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${run(cached)}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;
  const header=`<?xml version="1.0"?><w:hdr ${W}>${para(run("Page ")+field("PAGE \\* MERGEFORMAT","3")+run(" / ")+field("NUMPAGES","9")+run(" {draft}"))}${para(run("Second")+"<w:r><w:tab/></w:r>"+field("DATE","today"))}</w:hdr>`;
  const bytes=docx({body:`${para(run("Body"))}<w:sectPr><w:headerReference w:type="default" r:id="rIdH"/><w:headerReference w:type="even" r:id="rIdH"/></w:sectPr>`,
   rels:[["rIdH","header","header1.xml"]],extraParts:{"word/header1.xml":header}});
  const back=await readDocxPageContent(bytes);
  if(!back.ok)throw Error(back.error);
  expect(back.value).toEqual({header:"Page {page} / {pages} {{draft}} Second today"});
  expect(back.losses.map(loss=>loss.code)).toEqual(["block-structure","field","page-layout"]);
  expect((await readDocxPageContent(new Uint8Array([1,2,3]))).ok).toBe(false);
 });
 it("writes ODT master-page headers and footers with page fields",()=>{
  const out=exportOdt(source(full));if(!out.ok)throw Error(out.error);
  const styles=parts(out.value)["styles.xml"]!;
  expect(styles).toContain('<style:master-page style:name="Standard" style:page-layout-name="pm1"><style:header><text:p text:style-name="BreditorRunning">Report &lt;A&amp;B&gt;</text:p></style:header><style:header-first><text:p text:style-name="BreditorRunning"></text:p></style:header-first><style:footer><text:p text:style-name="BreditorRunning">Page <text:page-number text:select-page="current">1</text:page-number> of <text:page-count>1</text:page-count> {x}</text:p></style:footer><style:footer-first><text:p text:style-name="BreditorRunning">Cover</text:p></style:footer-first></style:master-page>');
  const plain=exportOdt(source({}));if(!plain.ok)throw Error(plain.error);
  expect(parts(plain.value)["styles.xml"]).toContain('<style:master-page style:name="Standard" style:page-layout-name="pm1"/>');
 });
 it("writes @page margin boxes in the HTML page export only when given",()=>{
  const {owner}=stagingOwner();
  const content=pageRunningContentOf(source(full));
  expect(content).toEqual({header:"Report <A&B>",footer:"Page {page} of {pages} {{x}}",firstPageDifferent:true,firstFooter:"Cover"});
  expect(pageRunningContentOf(source({"page-header":"{bad}"}))).toBeUndefined();
  expect(pageRunningContentOf("not json")).toBeUndefined();
  const clipboard=JSON.stringify({format:"breditor/rich-clipboard",formatVersion:1,kind:"flow",document:JSON.parse(source({}))});
  const page=exportHtmlPage(owner,clipboard,{title:"T"},{pageContent:content!});
  if(!page.ok)throw Error(page.error);
  expect(page.value).toContain('<style>@page{@top-center{content:"Report \\3c A&B>";font:9pt system-ui;white-space:pre}@bottom-center{content:"Page " counter(page) " of " counter(pages) " {x}";');
  expect(page.value).toContain("@page :first{@top-center{content:none;");
  const plain=exportHtmlPage(owner,clipboard,{title:"T"});
  if(!plain.ok)throw Error(plain.error);
  expect(plain.value).not.toContain("@page");
  for(const bad of [{header:"{x}"},{firstHeader:"x"},{margin:1}])expect(exportHtmlPage(owner,clipboard,{title:"T"},{pageContent:bad as never}).ok).toBe(false);
 });
});

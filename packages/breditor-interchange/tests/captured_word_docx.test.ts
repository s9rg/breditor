/**
 * Microsoft Word for Mac evidence captured by scripts/capture-word-docx-fixtures.mjs:
 * - word-open-macos.json: what Word loaded when it opened this package's DOCX and ODT exports of the office
 *   fixture document (scripts/office-fixture-document.mjs);
 * - word-desktop-macos.docx: a package written entirely by Word (it re-saved that DOCX export after one tracked
 *   insertion), imported here through the same native admission path as any producer DOCX.
 */
import {describe,it,expect} from "vitest";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {exportDocx} from "../src/docx.js";
import {importDocx,type DocxImportImage} from "../src/docx_import.js";
import {exportOdt} from "../src/odt.js";
import {rootOf,semantic,stagingOwner} from "./docx_import_support.js";
import {unzip} from "./docx_support.js";
// @ts-expect-error The fixture source is a dependency-free script module without declarations.
import {png,wordDocument} from "../../../scripts/office-fixture-document.mjs";

const fixture=(name:string)=>new URL(`./fixtures/captured/${name}`,import.meta.url);
const wordDocx=new Uint8Array(readFileSync(fixture("word-desktop-macos.docx")));
type Paragraph={style:string;marker?:string;text:string};
type Opened={file:string;bytes:number;sha256:string;paragraphs:Paragraph[];tables:{rows:number;columns:number;headerRow:boolean;cells:string[][]}[];inlinePictures:{alternativeText:string}[];hyperlinks:string[]};
const opened=JSON.parse(readFileSync(fixture("word-open-macos.json"),"utf8")) as {producer:{application:string;version:string;platform:string};results:{docx:Opened;odt:Opened}};
const source=():string=>wordDocument();
const image=()=>new Uint8Array(png());
const host=()=>{const seen:DocxImportImage[]=[];return{seen,image:(found:DocxImportImage)=>{seen.push(found);return{asset:"chart",generation:"g1"};}};};
const codes=(losses:readonly {code:string;count:number}[])=>Object.fromEntries(losses.map(l=>[l.code,l.count]));
/** Paragraph texts Word should show, in document order: body blocks, then every table cell's paragraphs. */
const bodyTexts=["Quarterly field report","Mixed bold, italic, underlined, red and a link.","Alpha item","First roman","Second roman","Beta item","Between the lists.","Restarted alpha"];
const listMarkers=[["Alpha item","a."],["First roman","i."],["Second roman","ii."],["Beta item","b."],["Restarted alpha","a."]];

describe("Microsoft Word opens the DOCX and ODT exports",()=>{
  it("records the real producer",()=>{
    expect(opened.producer).toMatchObject({application:"microsoft-word",platform:"macos"});
    expect(opened.producer.version).toMatch(/^16\./);
  });
  it("records the exact bytes this package writes today",()=>{
    // A change to either writer's output for this document must be re-opened in Word (re-run the script).
    const docx=exportDocx(source(),{image,title:"Breditor Word open fixture",language:"en-US"}),odt=exportOdt(source(),{image,title:"Breditor Word open fixture",language:"en-US"});
    if(!docx.ok||!odt.ok)throw Error("export failed");
    const sha256=(bytes:Uint8Array)=>createHash("sha256").update(bytes).digest("hex");
    expect(opened.results.docx).toMatchObject({bytes:docx.value.length,sha256:sha256(docx.value)});
    expect(opened.results.odt).toMatchObject({bytes:odt.value.length,sha256:sha256(odt.value)});
  });
  for(const kind of ["docx","odt"] as const)it(`loads every block of the ${kind.toUpperCase()} export`,()=>{
    const result=opened.results[kind],texts=result.paragraphs.map(p=>p.text);
    expect(texts.slice(0,bodyTexts.length)).toEqual(bodyTexts);
    expect(result.paragraphs[0]).toMatchObject({style:"Heading 1"});
    // Word numbers the lists from the exported definitions: lettered, nested roman, and a restart.
    expect(result.paragraphs.filter(p=>p.marker).map(p=>[p.text,p.marker])).toEqual(listMarkers);
    // The merged header cell (columns 2-3) keeps both source cells' text; the header row repeats.
    expect(result.tables).toEqual([{rows:3,columns:3,headerRow:true,cells:[["Region","Q1\nQ2"],["North","1,200","1,350"],["South","950",""]]}]);
    expect(result.inlinePictures).toEqual([{alternativeText:"Regional chart"}]);
    expect(result.paragraphs.at(-2)).toEqual({style:"Caption",text:"Linked chart"});
    expect(texts.at(-1)).toBe("Closing paragraph.");
  });
  it("keeps the text link in both and the image link in the DOCX",()=>{
    expect(opened.results.docx.hyperlinks).toEqual(["https://example.org/report","https://example.org/chart"]);
    // Word for Mac's ODF reader does not turn a draw:a around a frame into a picture hyperlink.
    expect(opened.results.odt.hyperlinks).toEqual(["https://example.org/report"]);
  });
});

describe("a DOCX written by Microsoft Word",()=>{
  it("is Word's own package with no account identity",()=>{
    const parts=Object.fromEntries(unzip(wordDocx).map(file=>[file.name,new TextDecoder().decode(file.data)]));
    expect(parts["docProps/app.xml"]).toContain("<Application>Microsoft Office Word</Application>");
    // Word-only markup this package's writer never emits: paragraph ids, the people part, a full style sheet.
    expect(parts["word/document.xml"]).toMatch(/w14:paraId="[0-9A-F]{8}"/);
    expect(parts["word/people.xml"]).toContain('w15:author="Breditor fixture"');
    expect(Object.keys(parts)).toEqual(expect.arrayContaining(["word/theme/theme1.xml","word/fontTable.xml","word/webSettings.xml","word/settings.xml"]));
    for(const [name,text] of Object.entries(parts)){
      for(const author of text.matchAll(/(?:w:author|w15:author|w15:userId)="([^"]*)"/g))expect(author[1],name).toBe("Breditor fixture");
      expect(text,name).not.toMatch(/\/Users\/|<dc:creator>(?!Breditor fixture)|<cp:lastModifiedBy>(?!Breditor fixture)/);
    }
  });
  it("imports Word's tracked insertion as accepted text and reports it",async()=>{
    const {owner}=stagingOwner(),images=host(),result=await importDocx(owner,wordDocx,{image:images.image});
    expect(codes(result.losses)).toEqual({"tracked-change":1});
    const root=semantic(rootOf(result));
    expect(root.children[1].children[0]).toEqual({text:"Word inserted this. Mixed ",formats:[]});
    expect(images.seen).toHaveLength(1);
    expect(images.seen[0]).toMatchObject({contentType:"image/png",width:32,height:16});
  });
  it("round-trips through Word to the same native document once the insertion is rejected",async()=>{
    // The export this package wrote, imported directly, is the reference; Word's re-save must import to the
    // same structure, formats, list numbering, merged header table, image binding, alt text, link and caption.
    const exported=exportDocx(source(),{image,title:"Breditor Word open fixture",language:"en-US"});
    if(!exported.ok)throw Error(exported.error);
    const direct=await importDocx(stagingOwner().owner,exported.value,{image:host().image});
    const viaWord=await importDocx(stagingOwner().owner,wordDocx,{image:host().image,trackedChanges:"reject"});
    expect(codes(viaWord.losses)).toEqual({...codes(direct.losses),"tracked-change":1});
    expect(semantic(rootOf(viaWord))).toEqual(semantic(rootOf(direct)));
  });
});

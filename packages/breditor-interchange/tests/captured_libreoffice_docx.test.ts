/**
 * A DOCX written by LibreOffice Writer: scripts/check-document-conversion.mjs --capture has LibreOffice (fresh
 * profile, headless) re-save this package's DOCX export of the conversion fixture
 * (scripts/conversion-fixture-document.mjs) as DOCX. The package is LibreOffice's own writer output.
 */
import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";
import {exportDocx} from "../src/docx.js";
import {importDocx,type DocxImportImage} from "../src/docx_import.js";
import {rootOf,semantic,stagingOwner} from "./docx_import_support.js";
import {ZipArchive} from "../src/docx_import/zip.js";
// @ts-expect-error The fixture source is a dependency-free script module without declarations.
import {conversionDocument,fixturePng} from "../../../scripts/conversion-fixture-document.mjs";

const saved=new Uint8Array(readFileSync(new URL("./fixtures/captured/libreoffice-writer.docx",import.meta.url)));
const host=()=>{const seen:DocxImportImage[]=[];return{seen,image:(found:DocxImportImage)=>{seen.push(found);return{asset:"asset",generation:"gen"};}};};
const codes=(losses:readonly {code:string;count:number}[])=>Object.fromEntries(losses.map(l=>[l.code,l.count]));

type J={type?:string;props?:Record<string,unknown>;children?:J[];text?:string};
const exported=()=>{const result=exportDocx(conversionDocument(),{image:()=>fixturePng(),title:"Breditor conversion fixture",language:"en-US"});if(!result.ok)throw Error(result.error);return result.value;};
const texts=(n:J):string[]=>n.text!==undefined?[n.text]:(n.children??[]).flatMap(texts);
const kinds=(root:J)=>(root.children??[]).map(c=>c.type!.replace("breditor/",""));
const starts=(root:J)=>(root.children??[]).filter(c=>c.type==="breditor/ordered-list").map(c=>c.props?.["breditor/start"]);
const find=(n:J,type:string):J[]=>[...(n.type===type?[n]:[]),...(n.children??[]).flatMap(c=>find(c,type))];

describe("a DOCX written by LibreOffice Writer",()=>{
  it("is LibreOffice's own package with no account identity",async()=>{
    // LibreOffice writes data descriptors (sizes after the data), which the import's own ZIP reader accepts.
    const archive=ZipArchive.open(saved),parts:Record<string,string>={};
    for(const [name,entry] of archive.entries)parts[name]=new TextDecoder().decode(await archive.read(entry));
    expect(parts["docProps/app.xml"]).toMatch(/<Application>LibreOffice\/\d+/);
    expect(parts["docProps/core.xml"]).toContain("<dc:creator></dc:creator>");
    expect(parts["docProps/core.xml"]).toContain("<cp:lastModifiedBy></cp:lastModifiedBy>");
    for(const [name,text] of Object.entries(parts))expect(text,name).not.toMatch(/\/Users\/|w:author="[^"]/);
    // LibreOffice keeps the separator style the writer puts between adjacent tables.
    expect(parts["word/styles.xml"]).toContain('w:styleId="BreditorTableSeparator"');
  });
  it("imports with the same text, tables, images and tasks as the export it re-saved",async()=>{
    const direct=await importDocx(stagingOwner().owner,exported(),{image:host().image});
    const images=host(),via=await importDocx(stagingOwner().owner,saved,{image:images.image});
    expect(codes(via.losses)).toEqual(codes(direct.losses));
    const a=semantic(rootOf(direct)) as J,b=semantic(rootOf(via)) as J;
    expect(texts(b)).toEqual(texts(a));
    // Adjacent tables stay four tables (they would join without the separator paragraph).
    expect(find(b,"breditor/table")).toHaveLength(4);
    expect(find(b,"breditor/task-item").map(t=>t.props?.["breditor/checked"])).toEqual(find(a,"breditor/task-item").map(t=>t.props?.["breditor/checked"]));
    expect(find(b,"breditor/image").map(i=>i.props?.["breditor/alt-text"])).toEqual(find(a,"breditor/image").map(i=>i.props?.["breditor/alt-text"]));
    expect(images.seen.every(i=>i.contentType==="image/png")).toBe(true);
  });
  it("lists LibreOffice's own normalizations: joined bullet lists, a capped list start and a collapsed merged column",async()=>{
    const a=semantic(rootOf(await importDocx(stagingOwner().owner,exported(),{image:host().image}))) as J;
    const b=semantic(rootOf(await importDocx(stagingOwner().owner,saved,{image:host().image}))) as J;
    // Bullet lists with no visible numbering: LibreOffice writes the three adjacent lists as one list.
    const joined=kinds(a).filter((kind,i,all)=>!(kind==="bullet-list"&&all[i-1]==="bullet-list"));
    expect(kinds(b)).toEqual(joined);
    // LibreOffice stores list starts as 16-bit values; 999999999 is written back as 1. Every other start is kept.
    const expectedStarts=starts(a).map(start=>start===999999999?1:start);
    expect(starts(b)).toEqual(expectedStarts);
    // A column every row merges into its neighbour is written as one grid column: two empty covered cells go.
    const tables=(root:J)=>find(root,"breditor/table").map(t=>(t.props?.["breditor/columns"] as unknown[]).length);
    expect(tables(a)).toEqual([3,2,1,2]);
    expect(tables(b)).toEqual([3,1,1,2]);
  });
});

/**
 * Google Docs (web) producer output, captured from one hand-typed throwaway document in a signed-in browser
 * (deleted after capture): fixtures/captured/google-docs-web.json is Docs' own clipboard (select all, Edit > Copy;
 * pasteboard HTML and text flavors) and fixtures/captured/google-docs-web.docx is Docs' File > Download > Microsoft
 * Word (.docx) of the same document. The expected outline is written from what was typed, not from an import.
 */
import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {importDocx} from "../src/docx_import.js";
import {ZipArchive} from "../src/docx_import/zip.js";
import {rootOf,semantic,stagingOwner} from "./docx_import_support.js";

type Capture={format:string;producer:{application:string;version:string;method:string};capturedAt:string;html:string;text:string};
const capture:Capture=JSON.parse(readFileSync(new URL("./fixtures/captured/google-docs-web.json",import.meta.url),"utf8"));
const saved=new Uint8Array(readFileSync(new URL("./fixtures/captured/google-docs-web.docx",import.meta.url)));
function staging(){
  const owner={supportsClipboardInterchange:()=>true,supportsListNumbering:()=>true,
    admitClipboardRoot(kind:string,root:string){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
    validateClipboard(source:string){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}} as unknown as InterchangeOwner;
  return createRichInterchange(owner);
}
const marks=new Map([["breditor/strong","b"],["breditor-inline/italic","i"],["breditor-inline/subscript","sub"],["breditor-inline/superscript","sup"],["breditor-inline/strike","s"]]);
/** Block kinds, task state, list style, links and each paragraph's semantic runs; producer fonts and sizes are ignored. */
function outline(n:any,depth=0):string[]{
  const type=n.type.replace("breditor/",""),pad="  ".repeat(depth),props=n.props??n.properties??{};
  if(type==="document")return n.children.flatMap((c:any)=>outline(c,depth));
  if(type==="paragraph"||type==="heading"){
    const runs:string[]=[];
    for(const r of n.children){
      const formats=(r.formats as any[]),href=formats.find(f=>f.type==="breditor-inline/link")?.properties["breditor-inline/href"];
      const m=formats.map(f=>marks.get(f.type)).filter(Boolean).sort().join(","),text=r.text+(m?`{${m}}`:"")+(href?`<${href}>`:"");
      const last=runs.at(-1);if(last!==undefined&&!m&&!href&&!/[}>]$/.test(last))runs[runs.length-1]=last+r.text;else runs.push(text);
    }
    return[`${pad}${type} ${runs.join("|")}`.trimEnd()];
  }
  const checked=props["breditor/checked"],style=props["breditor/list-style"];
  return[`${pad}${type}${checked===undefined?"":checked?" [x]":" [ ]"}${style===undefined?"":` style=${style}`}`,...n.children.flatMap((c:any)=>outline(c,depth+1))];
}
const table=["table","  table-row","    table-cell","      paragraph Item","    table-cell","      paragraph Count","  table-row","    table-cell","      paragraph Apples","    table-cell","      paragraph 12"];
const tail=["paragraph Steps:.","ordered-list","  list-item","    paragraph First step","    ordered-list style=2","      list-item","        paragraph Nested lettered step","  list-item","    paragraph Second step","paragraph"];
const head=["heading Breditor fixture heading","paragraph Water is H|2{sub}|O and the area is x|2{sup}| with |bold{b}| and |italic{i}| words."];

describe("Google Docs (web) captured producer output",()=>{
  it("records Docs' own clipboard and DOCX with provenance and no account identity",async()=>{
    expect(capture.format).toBe("breditor/captured-clipboard");
    expect(capture.producer.application).toBe("google-docs");
    expect(capture.html).toContain('id="docs-internal-guid-');
    const archive=ZipArchive.open(saved),parts:Record<string,string>={};
    for(const [name,entry] of archive.entries)parts[name]=new TextDecoder().decode(await archive.read(entry));
    // Docs writes no docProps (no creator or last-modified-by) at all.
    expect(Object.keys(parts).filter(name=>name.startsWith("docProps/"))).toEqual([]);
    for(const [name,text] of [...Object.entries(parts),["clipboard",capture.html+capture.text]])expect(text,name).not.toMatch(/@gmail\.com|\/Users\/|docs\.google\.com\/document\/d\/|w:author="[^"]/);
  });
  it("clipboard: scripts, checklist, link, table and a lettered nested list",()=>{
    const result=staging().importHtml(capture.html);if(!result.ok)throw Error(result.error);
    const r=JSON.parse(result.value.structuredJson).document.root;
    expect(outline(r)).toEqual([...head,
      "task-list","  task-item [ ]","    paragraph Open task","  task-item [x]","    paragraph Finished task","    task-list","      task-item [ ]","        paragraph Nested task with |bold{b}",
      "paragraph See the |example site<https://example.com/>",...table,
      // Docs writes the lettering as `list-style-type:lower-alpha` on each `<li>`, not on the `<ol>`.
      ...tail]);
    const codes=Object.fromEntries(result.losses.map(l=>[l.code,l.count]));
    // No image-reference, attribute or list-numbering loss: Docs' checkbox images and role attributes are task
    // markers and the per-item lettering is the list's style. Docs' fixed pixel cell widths approximate.
    expect(Object.keys(codes).sort()).toEqual(["style-approximation","table-width","unsupported-style"]);
  });
  it("DOCX: the same document; Docs saves its checklist as ordinary ● bullets with the checked item struck",async()=>{
    const result=await importDocx(stagingOwner().owner,saved,{image:()=>({asset:"asset",generation:"gen"})});
    expect(outline(semantic(rootOf(result)))).toEqual([...head,
      // The checked state is not in the package (numbering.xml has a plain bullet level), so tasks cannot be rebuilt.
      "bullet-list","  list-item","    paragraph Open task","  list-item","    paragraph Finished task{s}","    bullet-list","      list-item","        paragraph Nested task with |bold{b}",
      "paragraph See the |example site<https://example.com/>",...table,...tail]);
    expect(Object.fromEntries(result.losses.map(l=>[l.code,l.count]))).toEqual({"list-numbering":1,"table-geometry":1});
  });
});

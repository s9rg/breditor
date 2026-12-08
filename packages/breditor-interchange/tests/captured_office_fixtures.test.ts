import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";
import {createRichInterchange,type ImageSource,type InterchangeOwner} from "../src/index.js";
/**
 * Native Microsoft Word and Excel for Mac clipboard payloads, captured by
 * scripts/capture-office-clipboard-fixtures.mjs (Word copies a document that script writes; Excel copies a
 * workbook it builds). Each import is compared with an outline written from that source content.
 */
type Capture={producer:{application:string;version:string;platform:string};html:string;text:string;types:string[]};
const capture=(name:string):Capture=>JSON.parse(readFileSync(new URL(`./fixtures/captured/${name}-desktop-macos.json`,import.meta.url),"utf8"));
function owner(v4:boolean):InterchangeOwner{
  return {supportsClipboardInterchange:()=>true,...(v4?{supportsListNumbering:()=>true,supportsTableCaptions:()=>true,supportsTextLanguage:()=>true,supportsImageLinks:()=>true}:{}),
    admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
    validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"flow",structuredJson:source,plainText:""};}} as InterchangeOwner;
}
const marks=new Map([["breditor/strong","b"],["breditor-inline/italic","i"],["breditor-inline/underline","u"],["breditor-inline/link","a"],["breditor-inline/text-color","color"]]);
function runs(node:any):string{return (node.children??[]).filter((c:any)=>c.kind==="text").map((c:any)=>{const m=c.formats.map((f:any)=>{const k=marks.get(f.type);return k==="a"?`a=${f.properties["breditor-inline/href"]}`:k==="color"?`color=${f.properties["breditor-inline/rgb24"].toString(16)}`:k;}).filter(Boolean).sort();return m.length?`${c.text}{${m.join(",")}}`:c.text;}).join("|");}
function outline(node:any,depth=0):string[]{
  const pad="  ".repeat(depth),type=node.type.slice(node.type.indexOf("/")+1);
  if(type==="paragraph"||type==="heading")return [`${pad}${type}${node.properties["breditor/level"]?` h${node.properties["breditor/level"]}`:""}: ${runs(node)}`];
  if(type==="table"){
    const rows=node.children.filter((c:any)=>c.type==="breditor/table-row"),merges=node.properties["breditor/merges"].map((m:any)=>`${m.rows.indexOf(m["first-row"])}-${m.rows.indexOf(m["last-row"])}x${m.columns.indexOf(m["first-column"])}-${m.columns.indexOf(m["last-column"])}`);
    return [`${pad}table ${rows.length}x${node.properties["breditor/columns"].length} merges ${merges.join(" ")}`,...rows.map((r:any)=>`${pad}  | ${r.children.map((c:any)=>(c.properties["breditor/header"]?"*":"")+c.children.map(runs).join(" / ")).join(" | ")} |`)];
  }
  const p=node.properties,extra=[p["breditor/start"]!==undefined&&`start=${p["breditor/start"]}`,p["breditor/list-style"]!==undefined&&`style=${p["breditor/list-style"]}`].filter(Boolean).join(" ");
  return [`${pad}${type}${extra?` ${extra}`:""}`,...node.children.filter((c:any)=>c.kind!=="text").flatMap((c:any)=>outline(c,depth+1))];
}
function load(name:string,v4=true){
  const seen:ImageSource[]=[],adapter=createRichInterchange(owner(v4),{resolveImage:source=>{seen.push(source);return undefined;}});
  const result=adapter.importHtml(capture(name).html);if(!result.ok)throw Error(result.error);
  const root=JSON.parse(result.value.structuredJson).document.root;
  return {seen,lines:root.children.flatMap((c:any)=>outline(c)),codes:Object.fromEntries(result.losses.map(l=>[l.code,l.count]))};
}
describe("captured Microsoft Office for Mac clipboards",()=>{
  it("records the real producer and its flavors",()=>{
    for(const [name,application] of [["word","microsoft-word"],["excel","microsoft-excel"]] as const){
      const record=capture(name);expect(record.producer.application).toBe(application);expect(record.producer.version).toMatch(/^16\./);
      expect(record.types).toEqual(expect.arrayContaining(["HTML","RTF","utf8"]));
      expect(JSON.stringify(record)).not.toMatch(/\/Users\/(?!owner\/)/);
    }
  });
  it("Word: restarted lettered list with nested roman items, mixed styles, a header row, merges and a linked image",()=>{
    const {lines,seen}=load("word");
    expect(lines).toEqual([
      "heading h1: Quarterly field report",
      "paragraph: Mixed |bold{b}|, |italic{i}|, |underlined{u}|, |red{color=c00000}| and |a link{a=https://example.org/report}|.",
      "ordered-list start=1 style=2",
      "  list-item",
      "    paragraph: Alpha item",
      "    ordered-list start=1 style=4",
      "      list-item",
      "        paragraph: First roman",
      "      list-item",
      "        paragraph: Second roman",
      "  list-item",
      "    paragraph: Beta item",
      "paragraph: Between the lists.",
      "ordered-list start=1 style=2",
      "  list-item",
      "    paragraph: Restarted alpha",
      "table 3x3 merges 0-0x1-2",
      // The DOCX writer joined the covered Q2 cell's text into the merged cell before Word opened the file.
      "  | *Region | *Q1 / Q2 | * |",
      "  | North | 1,200 | 1,350 |",
      "  | South | 950 |  |",
      // Word copies the picture as an inline data: URL; this host registers no asset for it, so its alt
      // text keeps the image link. Word writes the image caption as its own Caption paragraph.
      "paragraph: Regional chart{a=https://example.org/chart}",
      "paragraph: Linked chart{color=44546a,i}",
      "paragraph: Closing paragraph.",
    ]);
    expect(seen.map(s=>[s.src.slice(0,22),s.alt])).toEqual([["data:image/png;base64,","Regional chart"]]);
  });
  it("Excel: merged header, blank cells, displayed number formats, multiline text, formula results and a link",()=>{
    // Excel writes its automatic font color as a stylesheet-wide `color:black`, kept as written.
    const {lines}=load("excel");
    expect(lines).toEqual([
      "table 5x3 merges 0-0x0-2",
      "  | Regional summary{b,color=0} |  |  |",
      "  | Region{color=0} | Revenue{color=0} | Notes{color=0} |",
      "  | North{color=0} | $1,234.50{color=0} | First line\nsecond line{color=0} |",
      "  | South{color=0} | $2,469.00{color=0} |  |",
      "  | Total{color=0} | $3,703.50{color=0} | Details{a=https://example.org/details,color=563c1,u} |",
    ]);
    expect(JSON.stringify(load("excel"))).not.toMatch(/=B3|SUM\(/);
  });
  it("keeps the Word list structure for owners without list numbering, reporting the markers",()=>{
    const {lines,codes}=load("word",false);
    expect(lines.slice(2,12)).toEqual(["ordered-list start=1","  list-item","    paragraph: Alpha item","    ordered-list start=1","      list-item","        paragraph: First roman","      list-item","        paragraph: Second roman","  list-item","    paragraph: Beta item"]);
    expect(codes["list-numbering"]).toBeGreaterThan(0);
  });
});

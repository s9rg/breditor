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
/**
 * Google Sheets (web) clipboard, captured by hand from one throwaway spreadsheet in a signed-in Chrome (trashed
 * after capture; there is no capture script, as for Google Docs): fixtures/captured/google-sheets-web.json holds
 * Sheets' own HTML and text pasteboard flavors for A1:C7. The expected outline is written from what the sheet held.
 */
type SheetsCapture=Capture&{format:string;producer:Capture["producer"]&{method:string}};
const sheets:SheetsCapture=JSON.parse(readFileSync(new URL("./fixtures/captured/google-sheets-web.json",import.meta.url),"utf8"));
const sheetMarks=new Map([...marks,["breditor-inline/strike","s"],["breditor-inline/background-color","bg"]]);
function sheetRuns(node:any):string{return (node.children??[]).map((c:any)=>{const m=c.formats.map((f:any)=>{const k=sheetMarks.get(f.type);return k==="a"?`a=${f.properties["breditor-inline/href"]}`:k==="color"||k==="bg"?`${k}=${f.properties["breditor-inline/rgb24"].toString(16)}`:k;}).filter(Boolean).sort();return m.length?`${c.text}{${m.join(",")}}`:c.text;}).join("|");}
function importSheets(presentation:boolean){
  const base=owner(true),result=createRichInterchange((presentation?{...base,supportsTablePresentation:()=>true}:base) as InterchangeOwner).importHtml(sheets.html);
  if(!result.ok)throw Error(result.error);
  const root=JSON.parse(result.value.structuredJson).document.root;expect(root.children).toHaveLength(1);
  const table=root.children[0],rows=table.children,p=table.properties;
  const merges=p["breditor/merges"].map((m:any)=>`${m.rows.indexOf(m["first-row"])}-${m.rows.indexOf(m["last-row"])}x${m.columns.indexOf(m["first-column"])}-${m.columns.indexOf(m["last-column"])}`);
  const lines=[`table ${rows.length}x${p["breditor/columns"].length} widths ${p["breditor/columns"].map((c:any)=>c.width).join(",")} merges ${merges.join(" ")}`,
    ...rows.map((r:any)=>`| ${r.children.map((c:any)=>(c.properties["breditor/header"]?"*":"")+c.children.map(sheetRuns).join(" / ")).join(" | ")} |`)];
  const align=rows.map((r:any)=>r.children.map((c:any)=>c.children[0].properties["breditor/block-align"]??"-").join(""));
  const look=(key:string)=>rows.map((r:any)=>r.children.map((c:any)=>c.properties[key]??"-").join(""));
  return {table,lines,align,look,codes:Object.fromEntries(result.losses.map(l=>[l.code,l.count]))};
}
describe("captured Google Sheets (web) clipboard",()=>{
  it("records Sheets' own clipboard with provenance and no account identity",()=>{
    expect(sheets.format).toBe("breditor/captured-clipboard");
    expect(sheets.producer.application).toBe("google-sheets");expect(sheets.producer.version).toBe("web");
    expect(sheets.types).toEqual(expect.arrayContaining(["HTML","utf8"]));
    // Real Sheets markup: the origin wrapper (left unclosed), a td/br stylesheet and a data-sheets-root table. Unlike
    // the reconstructed fixture, the copy carries no per-cell data-sheets-value/numberformat/formula/hyperlink metadata.
    expect(sheets.html).toMatch(/^<meta charset='utf-8'><google-sheets-html-origin><style type="text\/css">/);
    expect(sheets.html).toContain('data-sheets-root="1"');expect(sheets.html).not.toMatch(/data-sheets-(value|numberformat|formula|hyperlink)|<\/google-sheets-html-origin>/);
    expect(sheets.text.split("\r")[0]).toBe("Breditor fixture report\t\t");
    expect(JSON.stringify(sheets)).not.toMatch(/@gmail\.com|\/Users\/|docs\.google\.com\/spreadsheets\/d\//);
  });
  it("merged header, number formats as displayed, an empty cell, a same-cell break, a formula result, a link and run marks",()=>{
    const {lines,align,look,codes}=importSheets(false);
    expect(lines).toEqual([
      "table 7x3 widths 100,100,100 merges 0-0x0-2",
      "| Breditor fixture report{b} |  |  |",
      // The shaded header row is plain <td>s (no <thead>/<th>): its fill stays as a highlight on a V4 owner.
      "| Item{b,bg=d8eaff} | Count{b,bg=d8eaff} | Price{b,bg=d8eaff} |",
      "| Apples | 12 | $1.50 |",
      "| Pears |  | $2.25 |",
      "| Two-line\ncell text | 3 | $0.75 |",
      // The SUM result is pasted as its displayed value; no formula is in the payload.
      "| Total{i} | 15{b} | 12.5% |",
      // HYPERLINK's cell-level underline and #1155cc colour stay on the link text, as Excel's link styling does.
      "| Example site{a=https://example.com/,color=1155cc,u} | mixed |bold{b} | red text{color=cc0000,s} |",
    ]);
    // Centered merged header; Sheets right-aligns numbers with text-align on the cell.
    expect(align).toEqual(["2--","---","-66","--6","-66","-66","---"]);
    expect(look("breditor/cell-fill")).toEqual(Array(7).fill("---"));
    // Per-cell 1px borders, overflow, wrap-strategy and word-wrap are unsupported-style; bottom vertical alignment
    // (19 cells) and the three header fills are table-cell-style; 10pt/14pt sizes and Arial approximate; the
    // table's cellspacing, cellpadding, nonzero border, data-sheets-root and data-sheets-baot attributes are unsupported-attribute.
    expect(codes).toEqual({"style-approximation":7,"table-cell-style":22,"unsupported-attribute":5,"unsupported-style":103});
  });
  it("keeps cell fill, bottom alignment and compact padding for a table-presentation owner",()=>{
    const {table,lines,look,codes}=importSheets(true);
    expect(lines[2]).toBe("| Item{b} | Count{b} | Price{b} |");
    // Sheets writes `border:none` on the table: the table border is none; its per-cell borders still drop.
    expect(table.properties["breditor/table-border"]).toBe(1);
    expect(look("breditor/cell-fill")).toEqual(["---","666","---","---","---","---","---"]);
    expect(new Set(look("breditor/cell-vertical-align"))).toEqual(new Set(["333"]));
    expect(new Set(look("breditor/cell-padding"))).toEqual(new Set(["111"]));
    // #d8eaff is the nearest palette fill, not exact (table-cell-style x3); 2px 3px padding approximates compact.
    expect(codes).toEqual({"style-approximation":26,"table-cell-style":3,"unsupported-attribute":5,"unsupported-style":84});
  });
});

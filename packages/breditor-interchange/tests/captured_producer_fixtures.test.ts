import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";
import {createRichInterchange,type ImageSource,type InterchangeOwner} from "../src/index.js";
/**
 * Captured (not reconstructed) producer payloads: scripts/capture-browser-clipboard-fixtures.mjs records
 * what real Chromium, Firefox and WebKit clipboard serializers and AppKit's Cocoa HTML Writer produce for
 * tests/fixtures/captured/article.html. Each import is compared with one outline authored from the
 * article itself, so a first-pass loss cannot hide behind import/export symmetry; producer-specific
 * differences are listed explicitly with the reason.
 */
type Capture={producer:{application:string;version:string;platform:string};html:string;text:string;types:string[]};
const capture=(name:string):Capture=>JSON.parse(readFileSync(new URL(`./fixtures/captured/${name}-macos.json`,import.meta.url),"utf8"));
function owner():InterchangeOwner{
  return {supportsClipboardInterchange:()=>true,supportsTableCaptions:()=>true,supportsListNumbering:()=>true,supportsBookmarks:()=>true,supportsTextLanguage:()=>true,supportsPageBreaks:()=>true,
    admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
    validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}} as InterchangeOwner;
}
/** The host registry owns exactly one image: the article's photo, at its absolute or document-relative URL. */
function registry(){
  const seen:string[]=[];
  return {seen,resolveImage(source:ImageSource){seen.push(source.src);return ["https://capture.breditor.test/media/site-7.png","media/site-7.png","https://assets.example/site-7.png"].includes(source.src)?{asset:"site-7",generation:"g1"}:undefined;},
    exportImage:(asset:{asset:string})=>asset.asset==="site-7"?"https://assets.example/site-7.png":undefined};
}
const semanticMarks=new Map([["breditor/strong","b"],["breditor-inline/italic","i"],["breditor-inline/underline","u"],["breditor-inline/strike","s"],["breditor-inline/code","code"],
  ["breditor-inline/subscript","sub"],["breditor-inline/superscript","sup"],["breditor-inline/link","a"],["breditor-inline/background-color","mark"]]);
/** Text with its semantic marks, ignoring producer presentation (fonts, sizes, colours) that varies by engine. */
function runs(node:any):string{
  const out:string[]=[];
  for(const child of node.children??[]){
    if(child.kind!=="text"){if(child.type==="breditor/image")out.push(`[image ${child.properties["breditor/asset"]??"?"}]`);continue;}
    const marks=child.formats.map((f:any)=>{const m=semanticMarks.get(f.type);return m==="a"?`a=${f.properties["breditor-inline/href"]}`:m;}).filter(Boolean).sort();
    const last=out.at(-1),key=marks.length?`{${marks.join(",")}}`:"";
    out.push(key?`${child.text}${key}`:child.text);void last;
  }
  return out.join("|");
}
function outline(node:any,depth=0):string[]{
  const pad="  ".repeat(depth),type=node.type.slice(node.type.indexOf("/")+1);
  if(["paragraph","heading","code-block"].includes(type)){
    const p=node.properties,extra=[p["breditor/level"]&&`h${p["breditor/level"]}`,p["breditor/language"]&&`lang=${p["breditor/language"]}`,p["breditor/block-direction"]===2&&"rtl"].filter(Boolean).join(" ");
    return [`${pad}${type}${extra?` (${extra})`:""}: ${runs(node)}`];
  }
  if(type==="table"){
    const rows=node.children.filter((c:any)=>c.type==="breditor/table-row");
    const merges=node.properties["breditor/merges"].map((m:any)=>`${m["first-row"]===rows[0].properties["breditor/row-id"]?"r0":"r?"}:${m.rows.indexOf(m["first-row"])}-${m.rows.indexOf(m["last-row"])}x${m.columns.indexOf(m["first-column"])}-${m.columns.indexOf(m["last-column"])}`).sort();
    return [`${pad}table ${rows.length}x${node.properties["breditor/columns"].length} merges ${merges.join(" ")}`,
      ...rows.map((r:any)=>`${pad}  | ${r.children.map((c:any)=>(c.properties["breditor/header"]?"*":"")+c.children.map(runs).join(" / ")).join(" | ")} |`),
      ...node.children.filter((c:any)=>c.type!=="breditor/table-row").flatMap((c:any)=>outline(c,depth+1))];
  }
  if(type==="image")return [`${pad}image ${node.properties["breditor/asset-id"]} alt=${node.properties["breditor/alt-text"]}`,...node.children.flatMap((c:any)=>outline(c,depth+1))];
  const start=node.properties["breditor/list-start"]??node.properties["breditor/start"];
  return [`${pad}${type}${start!==undefined?` start=${start}`:""}`,...(node.children??[]).filter((c:any)=>c.kind!=="text").flatMap((c:any)=>outline(c,depth+1))];
}
function load(name:string){
  const images=registry(),adapter=createRichInterchange(owner(),{resolveImage:images.resolveImage,exportImage:images.exportImage});
  const result=adapter.importHtml(capture(name).html);if(!result.ok)throw Error(`${name}: ${result.error}`);
  const root=JSON.parse(result.value.structuredJson).document.root;
  return {adapter,images,result,root,lines:root.children.flatMap((c:any)=>outline(c)),codes:Object.fromEntries(result.losses.map(l=>[l.code,l.count]))};
}
// Authored from article.html (as a reader sees it rendered), not from any import.
const article=[
  "heading (h1): Field notes\nRiver survey, week 3",
  "paragraph: By A. Researcher — 4 December 2026{i}",
  "paragraph: We sampled |eleven{b}| sites along the |lower reach{i}|, measured flow with a |calibrated meter{a=https://example.org/methods#flow}| and logged H|2{sub}|O temperature at 10|-2{sup}| °C precision. Results are |provisional{mark}|; press |Ctrl{code}|+|S{code}| to save your |survey.csv{code}| copy.",
  "heading (h2): Method",
  "ordered-list start=3",
  "  list-item",
  "    paragraph: Calibrate the meter |twice{u}| per site.",
  "    bullet-list",
  "      list-item",
  "        paragraph: Zero against still water",
  "      list-item",
  "        paragraph: Check the |old{s}| new impeller",
  "  list-item",
  "    paragraph: Record depth, flow and “visible turbidity”.",
  "blockquote",
  "  paragraph: Rivers are the arteries of the landscape.",
  "  paragraph: — Survey handbook{i}",
  "heading (h2): Readings",
  "table 4x4 merges r0:0-0x2-3 r?:1-2x0-0",
  "  | *Group | *Sites | *Flow (m³/s) | * |",
  "  | Upper | 4 | 1.20 | 1.35 |",
  "  |  | 3 | 0.95 | 1.10 |",
  "  | Lower | 4 | 2.40 | 2.10 |",
  "  paragraph: Table 1. Mean readings per site group",
  "image site-7 alt=Flooded bank at site 7",
  "  paragraph: Site 7 after the storm.",
  "paragraph: Note:{b}| site 7 was |inaccessible{u}| after the storm.",
  "heading (h3): Glossary",
  "paragraph: Reach",
  "paragraph: A stretch of river between two points.",
  "paragraph: Flow",
  "paragraph: Volume passing a section per second.",
  // `<pre>` keeps the newline before `</code>` as code text (exact code round trips).
  "code-block (lang=python): def mean(xs):\n    return sum(xs) / len(xs)\n",
  "paragraph (rtl): ملاحظات ميدانية: المسح النهري",
  "paragraph: 河川調査の記録（第3週）",
  "horizontal-rule",
  "paragraph: Next visit: 11 December. Contact the survey desk.",
];
describe("captured producer clipboards",()=>{
  for(const name of ["chromium","firefox","webkit","cocoa"]){
    it(`${name}: records a real producer payload`,()=>{
      const record=capture(name);
      expect(record.producer.platform).toBe("macos");expect(record.html.length).toBeGreaterThan(1000);expect(record.types).toContain("text/html");
    });
  }
  const replace=(lines:readonly string[],changes:Readonly<Record<string,string|readonly string[]>>)=>lines.flatMap(line=>Object.hasOwn(changes,line)?changes[line]!:[line]);
  // Chromium and WebKit inline every computed style, so author backgrounds (the zebra row, the callout)
  // arrive as cell and block fills, kept as highlights with `table-cell-style`/`style-approximation`.
  const computedFills={
    "  |  | 3 | 0.95 | 1.10 |":"  |  | 3{mark} | 0.95{mark} | 1.10{mark} |",
    "paragraph: Note:{b}| site 7 was |inaccessible{u}| after the storm.":"paragraph: Note:{b,mark}| site 7 was {mark}|inaccessible{mark,u}| after the storm.{mark}",
    "paragraph: Reach":"paragraph: Reach{b}","paragraph: Flow":"paragraph: Flow{b}",
  };
  const expected:Record<string,readonly string[]>={
    chromium:replace(article,{...computedFills,"heading (h1): Field notes\nRiver survey, week 3":"heading (h1): Field notes{b}|\nRiver survey, week 3"}),
    // WebKit serializes the kicker's text-transform into the text itself.
    webkit:replace(article,{...computedFills,"heading (h1): Field notes\nRiver survey, week 3":"heading (h1): FIELD NOTES{b}|\nRiver survey, week 3"}),
    // Firefox copies markup without author CSS: no kicker line, byline italic or `direction:rtl` class.
    firefox:replace(article,{
      "heading (h1): Field notes\nRiver survey, week 3":"heading (h1): Field notesRiver survey, week 3",
      "paragraph: By A. Researcher — 4 December 2026{i}":"paragraph: By A. Researcher — 4 December 2026",
      "paragraph (rtl): ملاحظات ميدانية: المسح النهري":"paragraph: ملاحظات ميدانية: المسح النهري",
    }),
  };
  for(const name of ["chromium","firefox","webkit"]){
    it(`${name}: imports the article outline with only the listed producer differences`,()=>{
      const {lines,images}=load(name);
      expect(lines).toEqual(expected[name]);
      expect(images.seen).toHaveLength(1);
    });
  }
  it("reports exactly the expected losses for each browser capture",()=>{
    // mailto: is outside the link policy; `<time datetime>` is unsupported; `<dl>` is a semantic container.
    const common={"unsafe-link":1,"unsupported-attribute":1,"unsupported-element":1};
    expect(load("firefox").codes).toEqual({...common,"style-approximation":2});
    expect(load("chromium").codes).toEqual({...common,"style-approximation":32,"table-cell-style":3,"unsupported-style":36});
    expect(load("webkit").codes).toEqual({...common,"style-approximation":32,"table-cell-style":3,"unsupported-style":40});
  });
  it("cocoa: keeps text, lists, tables and inline marks the Cocoa HTML Writer emits",()=>{
    // Cocoa HTML Writer has no headings, quotes, code blocks, rules or list starts: it writes styled
    // paragraphs (bold heading text, highlighted code lines) and empty `<p><span></span><br></p>` lines,
    // and the RTF hop drops the image. The importer keeps everything the writer did express.
    const {lines,codes,images}=load("cocoa");
    expect(lines).toEqual([
      "paragraph: HomeNotes{u}",
      "paragraph: FIELD NOTES{b}",
      "paragraph: River survey, week 3{b}",
      "paragraph: By A. Researcher — 4 December 2026{i}",
      "paragraph: We sampled |eleven{b}| sites along the |lower reach{i}|, measured flow with a |calibrated meter{a=https://example.org/methods#flow,u}| and logged H|2{sub}|O temperature at 10|-2{sup}| °C precision. Results are |provisional{mark}|; press |Ctrl|+|S| to save your |survey.csv| copy.",
      "paragraph: Method{b}",
      "ordered-list start=1",
      "  list-item",
      "    paragraph: Calibrate the meter |twice{u}| per site.",
      "    bullet-list",
      "      list-item",
      "        paragraph: Zero against still water",
      "      list-item",
      "        paragraph: Check the |old{s}| new impeller",
      "  list-item",
      "    paragraph: Record depth, flow and “visible turbidity”.",
      "paragraph: Rivers are the arteries of the landscape.",
      "paragraph: — Survey handbook{i}",
      "paragraph: Readings{b}",
      "paragraph: Table 1. Mean readings per site group",
      "table 4x4 merges r0:0-0x2-3 r?:1-2x0-0",
      "  | Group{b} | Sites{b} | Flow (m³/s){b} |  |",
      "  | Upper | 4 | 1.20 | 1.35 |",
      "  |  | 3{mark} | 0.95{mark} | 1.10{mark} |",
      "  | Lower | 4 | 2.40 | 2.10 |",
      "paragraph: ",
      "paragraph: Site 7 after the storm.",
      "paragraph: Note:{b,mark}| site 7 was {mark}|inaccessible{mark,u}| after the storm.{mark}",
      "paragraph: Glossary{b}",
      "paragraph: Reach{b}",
      "paragraph: A stretch of river between two points.",
      "paragraph: Flow{b}",
      "paragraph: Volume passing a section per second.",
      "paragraph: def mean(xs):{mark}",
      // The writer protects the indentation as `<span class="Apple-converted-space">` no-break spaces.
      "paragraph: \u00a0 \u00a0 return sum(xs) / len(xs){mark}",
      "paragraph (rtl): ملاحظات ميدانية: المسح النهري",
      "paragraph: 河川調査の記録（第3週）",
      "paragraph: ",
      "paragraph: Next visit: 11 December. Contact |the survey desk{u}|.",
    ]);
    expect(images.seen).toEqual([]);
    // file:/// navigation links and the mailto: link are outside the link policy.
    expect(codes["unsafe-link"]).toBe(3);
  });
  it("round-trips every capture through semantic HTML export without further change",()=>{
    for(const name of ["chromium","firefox","webkit","cocoa"]){
      const first=load(name),html=first.adapter.exportHtml(first.result.ok?first.result.value.structuredJson:"");
      if(!html.ok)throw Error(`${name}: ${html.error}`);
      const second=first.adapter.importHtml(html.value);if(!second.ok)throw Error(`${name}: ${second.error}`);
      const lines=JSON.parse(second.value.structuredJson).document.root.children.flatMap((c:any)=>outline(c));
      expect(lines,name).toEqual(first.lines);
    }
  });
});

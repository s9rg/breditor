import {describe,it,expect} from "vitest";
import {readFileSync,readdirSync} from "node:fs";
import {createRichInterchange,type InterchangeOwner,type InterchangeResult} from "../src/index.js";
/**
 * Captured (not reconstructed) producer output for subscript/superscript and task lists:
 * scripts/capture-script-task-fixtures.mjs records GitHub's own Markdown renderer, what Chromium, Firefox and
 * WebKit's clipboard serializers and AppKit's Cocoa HTML Writer make of that render, and Microsoft Word for Mac's
 * clipboard for the same content. google-docs.json and notion.json are hand-typed throwaway documents copied from
 * Google Docs and Notion in a signed-in browser (deleted after capture); their outline is written from what was typed. Every import is compared with ONE outline written from the capture's source
 * (SOURCE / wordDocument() in the script), so a loss cannot hide behind import/export symmetry; each producer
 * difference is listed with its reason.
 */
type Capture={format:string;producer:{application:string;version:string;platform:string;method:string};source:string;capturedAt:string;types:string[];html:string;text:string};
const directory=new URL("./fixtures/captured/script-task/",import.meta.url);
const capture=(name:string):Capture=>JSON.parse(readFileSync(new URL(`${name}.json`,directory),"utf8"));
function staging(){
  const owner={supportsClipboardInterchange:()=>true,supportsListNumbering:()=>true,
    admitClipboardRoot(kind:string,root:string){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
    validateClipboard(source:string){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}} as unknown as InterchangeOwner;
  return createRichInterchange(owner);
}
const semantic=new Map([["breditor/strong","b"],["breditor-inline/italic","i"],["breditor-inline/code","code"],["breditor-inline/subscript","sub"],["breditor-inline/superscript","sup"]]);
/** Block kinds, task state and each paragraph's runs with their semantic marks; producer fonts, sizes and colours are ignored. */
function outline(n:any,depth=0):string[]{
  const type=n.type.replace("breditor/",""),pad="  ".repeat(depth);
  if(type==="document")return n.children.flatMap((c:any)=>outline(c,depth));
  if(type==="paragraph"||type==="heading"){
    const runs:string[]=[];
    for(const r of n.children){const marks=r.formats.map((f:any)=>semantic.get(f.type)).filter(Boolean).sort().join(","),text=r.text+(marks?`{${marks}}`:"");
      // Adjacent runs that differ only in ignored presentation read as one.
      const last=runs.at(-1);if(last!==undefined&&!marks&&!/\}$/.test(last))runs[runs.length-1]=last+r.text;else runs.push(text);}
    return[`${pad}${type} ${runs.join("|")}`];
  }
  const checked=n.properties["breditor/checked"];
  return[`${pad}${type}${checked===undefined?"":checked?" [x]":" [ ]"}`,...n.children.flatMap((c:any)=>outline(c,depth+1))];
}
const root=(result:InterchangeResult<{structuredJson:string}>)=>{if(!result.ok)throw Error(result.error);return JSON.parse(result.value.structuredJson).document.root;};
function load(name:string){const result=staging().importHtml(capture(name).html);return{root:root(result),codes:Object.fromEntries(result.losses.map(l=>[l.code,l.count]))};}

/** Written from SOURCE: what a faithful import of every producer's payload contains. */
const checklist=[
  "task-list",
  "  task-item [x]",
  "    paragraph Ship the |H{b}|2{b,sub}|O{b}| sensor patch",
  "  task-item [ ]",
  "    paragraph Calibrate to 10|-2{sup}| °C",
  "    task-list",
  "      task-item [x]",
  "        paragraph Nested |done{i}| with x|i{sub}|2{sup}",
  "      task-item [ ]",
  "        paragraph Nested open with |code{code}",
];
const formula="paragraph E = mc|2{sup}| and CO|2{sub}|.";
const github=["heading Release checklist",...checklist,"bullet-list","  list-item","    paragraph plain bullet","task-list","  task-item [ ]","    paragraph Ordered task","  task-item [x]","    paragraph Ordered done",formula];

describe("captured subscript/superscript and task-list producers",()=>{
  it("records real producer output with its provenance",()=>{
    expect(readdirSync(directory).sort()).toEqual(["chromium.json","cocoa.json","firefox.json","github.json","google-docs-smart-chips.json","google-docs.json","notion.json","webkit.json","word.json"]);
    for(const name of ["github","chromium","firefox","webkit","cocoa","word","google-docs","google-docs-smart-chips","notion"]){
      const c=capture(name);
      expect(c.format).toBe("breditor/captured-clipboard");
      expect(c.producer.version,name).toMatch(/\S/);expect(c.producer.method,name).toMatch(/\S/);expect(c.capturedAt,name).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(c.html,name).not.toMatch(/\/Users\/(?!owner\/)/);
    }
    expect(capture("github").html).toContain('class="task-list-item-checkbox"');
    expect(capture("word").html).toMatch(/mso-list:l\d level2/);
  });
  it("Google Docs (web) checklist: localized checkbox images are the box, not text; scripts are real sub/sup",()=>{
    // The account's UI language names the box image ("снят"/"установлен", "флажок"); the item's role is the state.
    expect(capture("google-docs").html).toMatch(/<li[^>]*role="checkbox" aria-checked="true"/);
    expect(capture("google-docs").html).toMatch(/aria-roledescription="(?!checkbox")/);
    const {root:r,codes}=load("google-docs");
    expect(outline(r)).toEqual([
      "heading Breditor fixture heading",
      "paragraph Water is H|2{sub}|O and the area is x|2{sup}| with |bold{b}| and |italic{i}| words.",
      "task-list",
      "  task-item [ ]","    paragraph Open task",
      // Docs strikes the checked item's text; that strike is the checked state's presentation, not a mark.
      "  task-item [x]","    paragraph Finished task",
      "    task-list",
      "      task-item [ ]","        paragraph Nested task with |bold{b}",
    ]);
    // The checkbox images are consumed as markers: no image-reference loss and no alt-text paragraphs.
    expect(Object.keys(codes).sort()).toEqual(["style-approximation","unsupported-style"]);
  });
  it("Notion (web) clipboard: `[ ]`/`[x]` bullet prefixes are the to-do markers",()=>{
    expect(capture("notion").html).toMatch(/<li>\[x\]  Finished task/);
    const {root:r,codes}=load("notion");
    expect(outline(r)).toEqual([
      "paragraph Plain text with |bold{b}| and |italic{i}| words.",
      "task-list",
      "  task-item [ ]","    paragraph Open task",
      "  task-item [x]","    paragraph Finished task",
      "    task-list",
      "      task-item [ ]","        paragraph Nested task with |bold{b}",
    ]);
    expect(codes).toEqual({});
    // Only Notion's clipboard (its trailing `notionvc` comment) makes a bracket prefix a marker: the same item from
    // any other source, such as Breditor's own HTML export of a bullet typed `[x] done`, stays text.
    const plain=["bullet-list","  list-item","    paragraph [x] literally typed"];
    expect(outline(root(staging().importHtml("<ul><li>[x] literally typed</li></ul>")))).toEqual(plain);
    expect(outline(root(staging().importHtml(capture("notion").html.replace(/<!-- notionvc:[^>]*-->/,""))))[1]).toBe("bullet-list");
    // In Notion's clipboard, a bracket with no text after it, or mid-text, is ordinary text.
    const notion=(body:string)=>outline(root(staging().importHtml(`${body}<!-- notionvc: ddfd6824-e007-4d7e-8b2b-cd61ff0234b5 -->`)));
    expect(notion("<ul><li>[ ]</li><li>see [x] here</li></ul>")).toEqual(["bullet-list","  list-item","    paragraph [ ]","  list-item","    paragraph see [x] here"]);
  });
  it("GitHub's renderer, and Firefox's copy of it: exact tasks, nesting and scripts",()=>{
    for(const name of ["github","firefox"]){
      const {root:r,codes}=load(name);
      expect(outline(r),name).toEqual(github);
      // GitHub writes `contains-task-list` on the ordered list too; an ordered task list keeps its tasks, not its numbers.
      expect(codes,name).toEqual({"list-numbering":2});
    }
  });
  it("Chromium and WebKit copies: the same structure; computed page styles are presentation only",()=>{
    expect(outline(load("chromium").root)).toEqual(github);
    expect(outline(load("webkit").root)).toEqual(github);
    expect(load("chromium").codes).toEqual({"list-numbering":2,"style-approximation":4});
    expect(load("webkit").codes).toEqual({"list-numbering":2,"unsupported-style":4});
  });
  it("Cocoa HTML Writer keeps scripts and nesting; it writes no checkboxes, so the items are plain list items",()=>{
    expect(capture("cocoa").html).not.toMatch(/checkbox|[☐☑☒]/);
    const {root:r}=load("cocoa");
    expect(outline(r)).toEqual([
      // The heading becomes a bold paragraph and the `code` span a monospace font run in the producer itself.
      "paragraph Release checklist{b}",
      "bullet-list",
      "  list-item","    paragraph Ship the |H{b}|2{b,sub}|O{b}| sensor patch",
      "  list-item","    paragraph Calibrate to 10|-2{sup}| °C",
      "    bullet-list",
      "      list-item","        paragraph Nested |done{i}| with x|i{sub}|2{sup}",
      "      list-item","        paragraph Nested open with code",
      "  list-item","    paragraph plain bullet",
      "ordered-list","  list-item","    paragraph Ordered task","  list-item","    paragraph Ordered done",
      formula,
    ]);
  });
  it("Word for Mac: checkbox-glyph list paragraphs rebuild one nested task list across Word's open/checked lists",()=>{
    const {root:r,codes}=load("word");
    expect(outline(r)).toEqual([
      "heading Release checklist",
      // Word writes the code run as a Courier New span, not semantic code.
      ...checklist.map(line=>line.replace("|code{code}","code")),
      formula,
    ]);
    // Only Word's presentation styles are reported; no list-numbering or block-structure loss.
    expect(Object.keys(codes).sort()).toEqual(["style-approximation","unsupported-style"]);
  });
  it("Word: a checkbox-glyph paragraph and an ordinary Word bullet stay separate lists; tasks nest in a numbered list",()=>{
    const html='<p class=MsoNormal style="margin-left:36pt;text-indent:-18pt;mso-list:l0 level1 lfo1"><![if !supportLists]><span style="mso-list:Ignore">☑<span style="font:7pt">&nbsp; </span></span><![endif]>Done</p><p class=MsoNormal style="mso-list:l1 level1 lfo2"><![if !supportLists]><span style="mso-list:Ignore">•</span><![endif]>Bullet</p>';
    expect(outline(root(staging().importHtml(html)))).toEqual(["task-list","  task-item [x]","    paragraph Done","bullet-list","  list-item","    paragraph Bullet"]);
    // A numbered Word list with checkbox sub-items (same `lN`) keeps the nesting: the tasks are the item's nested list.
    const item=(level:number,list:number,marker:string,text:string)=>`<p class=MsoListParagraph style="mso-list:l${list} level${level} lfo${list+1}"><![if !supportLists]><span style="mso-list:Ignore">${marker}<span>&nbsp; </span></span><![endif]>${text}</p>`;
    expect(outline(root(staging().importHtml(item(1,0,"1.","Plan")+item(2,0,"☐","Open")+item(2,0,"☒","Done")+item(1,0,"2.","Ship"))))).toEqual(["ordered-list","  list-item","    paragraph Plan","    task-list","      task-item [ ]","        paragraph Open","      task-item [x]","        paragraph Done","  list-item","    paragraph Ship"]);
  });
  it("captured tasks and scripts survive Markdown and HTML export and re-import",()=>{
    const adapter=staging();
    for(const name of ["github","word"]){
      const first=adapter.importHtml(capture(name).html);if(!first.ok)throw Error(first.error);
      const expected=outline(root(first)).filter(line=>!/list-item|bullet-list|ordered-list|plain bullet/.test(line));
      const markdown=adapter.exportMarkdown(first.value.structuredJson);if(!markdown.ok)throw Error(markdown.error);
      // Markdown has no script syntax: scripts are inline HTML (wrapping Word's styled runs).
      expect(markdown.value,name).toMatch(/<sub>(?:<[^>]+>)*2(?:<\/[^>]+>)*<\/sub>/);expect(markdown.value,name).toMatch(/<sup>(?:<[^>]+>)*-2(?:<\/[^>]+>)*<\/sup>/);
      const html=adapter.exportHtml(first.value.structuredJson);if(!html.ok)throw Error(html.error);
      for(const again of [adapter.importMarkdown(markdown.value),adapter.importHtml(html.value)])
        expect(outline(root(again)).filter(line=>!/list-item|bullet-list|ordered-list|plain bullet/.test(line)),name).toEqual(expected);
    }
  });
});

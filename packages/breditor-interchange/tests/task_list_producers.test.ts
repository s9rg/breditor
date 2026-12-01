import {describe,it,expect} from "vitest";
import {readFileSync,readdirSync} from "node:fs";
import {createRichInterchange,type InterchangeLoss,type InterchangeOwner,type InterchangeResult,type ClipboardTransfer} from "../src/index.js";
/**
 * Task items pasted from GitHub, Notion and Google Docs (docs/RICH_INTERCHANGE.md, "Task items from GitHub,
 * Notion and Google Docs"). Every fixture under fixtures/task-lists is RECONSTRUCTED from the producer's
 * documented markup (see each header), not a captured clipboard dump. The stub stands in for native admission;
 * experiments/rich-browser/task-list-paste.spec.mjs admits the same fixtures through the real Rust/Wasm owner.
 */
function staging(){
  const owner:InterchangeOwner={supportsClipboardInterchange:()=>true,admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
  return createRichInterchange(owner);
}
const directory=new URL("./fixtures/task-lists/",import.meta.url);
const fixture=(name:string)=>readFileSync(new URL(name,directory),"utf8");
function root(result:InterchangeResult<ClipboardTransfer>):any{if(!result.ok)throw Error(result.error);return JSON.parse(result.value.structuredJson).document.root;}
const losses=(entries:Record<string,number>):InterchangeLoss[]=>Object.entries(entries).map(([code,count])=>({code,count,effect:code==="html-repaired"||code==="markdown-feature"?"compatibility":"loss"}) as InterchangeLoss);
const nodes=(n:any):any[]=>[n,...(n.children??[]).flatMap(nodes)];
/** Short mark names of a run, sorted; formats with a value show it (`link=…`). */
const mark=(f:any)=>{const name=f.type.replace(/^breditor(-inline)?\//,""),v=Object.values(f.properties)[0];return name==="link"?`link=${v}`:name;};
/** Native outline: block kinds, task state, and each paragraph's runs as `text{marks}`. */
function outline(n:any,depth=0):string[]{
  const type=n.type.replace("breditor/",""),pad="  ".repeat(depth);
  if(type==="document")return n.children.flatMap((c:any)=>outline(c,depth));
  if(type==="paragraph"||type==="heading")return[`${pad}${type} ${n.children.map((r:any)=>r.text+(r.formats.length?`{${r.formats.map(mark).sort().join(",")}}`:"")).join("|")}`];
  const checked=n.properties["breditor/checked"];
  return[`${pad}${type}${checked===undefined?"":checked?" [x]":" [ ]"}`,...n.children.flatMap((c:any)=>outline(c,depth+1))];
}
/** Only task structure and plain text: what survives every export format. */
function tasks(n:any,depth=0):string[]{
  const type=n.type.replace("breditor/",""),pad="  ".repeat(depth);
  if(type==="document")return n.children.flatMap((c:any)=>tasks(c,depth));
  if(type==="task-item")return[`${pad}[${n.properties["breditor/checked"]?"x":" "}] ${n.children[0].children.map((r:any)=>r.text).join("")}`,...n.children.slice(1).flatMap((c:any)=>tasks(c,depth+1))];
  return["paragraph","heading"].includes(type)?[]:n.children.flatMap((c:any)=>c.kind==="element"?tasks(c,depth):[]);
}
function load(name:string){const result=staging().importHtml(fixture(name));return{root:root(result),losses:result.losses};}

describe("task items from producer clipboard HTML",()=>{
  it("labels every task-list fixture as a reconstruction, not a captured clipboard dump",()=>{
    const names=readdirSync(directory).sort();
    expect(names).toEqual(["github.html","google-docs-glyphs.html","google-docs.html","notion-export.html","notion-page.html"]);
    for(const name of names){const head=fixture(name).slice(0,1600);expect(head.startsWith("<!-- Breditor task-list fixture:"),name).toBe(true);expect(head,name).toContain("RECONSTRUCTED");expect(head,name).toContain("NOT a captured, certified");}
  });
  it("GitHub: checkbox inputs, nested task lists, mixed items, loose items, drag handles and issue links",()=>{
    const {root:r,losses:notices}=load("github.html");
    expect(outline(r)).toEqual([
      "heading Release checklist",
      "task-list",
      "  task-item [x]",
      "    paragraph Merge |#42{link=https://github.com/example-org/widgets/pull/42}",
      "  task-item [ ]",
      "    paragraph Update |CHANGELOG.md{code}| for |v2.1{strong}",
      "    task-list",
      "      task-item [x]",
      "        paragraph Breaking{italic}| changes",
      "      task-item [ ]",
      "        paragraph Ask |@octo-example{link=https://github.com/octo-example}| to review",
      // An ordinary item in the same list stays an ordinary bullet item between two task lists.
      "bullet-list",
      "  list-item",
      "    paragraph Plain note (not a task)",
      "task-list",
      "  task-item [ ]",
      // GitHub does not strike checked items, so an authored strike is content.
      "    paragraph Old step{strike}| replaced",
      "task-list",
      "  task-item [x]",
      "    paragraph Tag the release",
    ]);
    // Hovercard data on issue and mention links, the drag handle SVG and the consumed inputs report nothing.
    expect(notices).toEqual([]);
  });
  it("Notion export/clipboard: to-do-list blocks join into one list, nest through div.indented, report dates and people",()=>{
    const {root:r,losses:notices}=load("notion-export.html");
    expect(outline(r)).toEqual([
      "heading Launch tasks",
      "task-list",
      "  task-item [x]",
      "    paragraph Draft the |press{strong}| release",
      "  task-item [ ]",
      "    paragraph Book the venue by @December 4, 2026",
      "    task-list",
      "      task-item [ ]",
      "        paragraph Confirm catering with @Ada Example",
      "      task-item [x]",
      "        paragraph Sign the |contract{link=https://example.com/contract}",
      "paragraph Notes after the list.",
      "task-list",
      "  task-item [ ]",
      "    paragraph Send the |follow-up{italic}| @Tomorrow 9:00 AM",
    ]);
    // Date/reminder mentions keep their text; `<time>` reports `unsupported-element` as it does anywhere.
    // The person mention is an ordinary classed span.
    expect(notices).toEqual(losses({"unsupported-element":2}));
  });
  it("Notion page DOM: role=checkbox to-do blocks, child blocks and mention tokens; editor chrome is ignored",()=>{
    const {root:r,losses:notices}=load("notion-page.html");
    expect(outline(r)).toEqual([
      "task-list",
      "  task-item [x]",
      // The leaf's checked-state line-through is editor chrome, not an authored strike.
      "    paragraph Write the |launch{strong}| post",
      "  task-item [ ]",
      "    paragraph Review with @Grace Example due @December 9, 2026",
      "    task-list",
      "      task-item [x]",
      "        paragraph Share the |draft{italic}",
      "    paragraph Context for reviewers.",
    ]);
    // Only the to-do blocks' own chrome is consumed. The mention tokens (`contenteditable`, `tabindex`, styles) and
    // the nested `notion-text-block` convert as ordinary markup, with that markup's usual notices.
    expect(notices).toEqual(losses({"unsupported-attribute":9,"unsupported-style":13}));
    const generic=(html:string)=>staging().importHtml(html.replaceAll("notion-to_do-block","x-to-do"));
    const textBlock=fixture("notion-page.html").match(/<div class="notion-selectable notion-text-block"[\s\S]*?Context for reviewers\.<\/div><\/div><\/div><\/div>/)![0];
    expect(staging().importHtml(textBlock)).toEqual(generic(textBlock));
  });
  it("Google Docs: role=checkbox items with checkbox images, nested checklist, checked-state strike removed",()=>{
    const {root:r,losses:notices}=load("google-docs.html");
    const runs=(n:any)=>n.children.map((x:any)=>`${x.text}{${x.formats.map(mark).sort().join(",")}}`).join("|");
    expect(tasks(r)).toEqual(["[x] Reserve the room","[ ] Send the agenda","  [x] Draft it","  [ ] Get sign-off"]);
    const items=nodes(r).filter(n=>n.type==="breditor/task-item");
    expect(runs(items[0].children[0])).toBe("Reserve the {font-family,text-color,text-size}|room{font-family,strong,text-color,text-size}");
    expect(runs(items[1].children[0])).toBe("Send the {font-family,text-color,text-size}|agenda{font-family,link=https://example.org/agenda,text-color,text-size,underline}");
    expect(runs(items[3].children[0])).toBe("Get sign-off{font-family,italic,text-color,text-size}");
    expect(items[1].children[1].type).toBe("breditor/task-list");
    expect(nodes(r).some(n=>n.type==="breditor/image")).toBe(false);
    // Docs' usual per-run font/size approximations and margin/padding notices remain; the checklist layout
    // (`list-style-type:none`, `display:inline-block`, `vertical-align:top`), ARIA and box images report nothing.
    expect(notices).toEqual(losses({"style-approximation":22,"unsupported-style":24}));
    const plain=staging().importHtml(fixture("google-docs.html").replaceAll(/display:inline-block;vertical-align:top;|list-style-type:none;/g,""));
    expect(plain.losses).toEqual(notices);
  });
  it("Google Docs glyph checklists: ☐/☑/☒ markers in marker-less items, stylesheet strike handled per item",()=>{
    const {root:r,losses:notices}=load("google-docs-glyphs.html");
    expect(outline(r)).toEqual([
      "task-list",
      "  task-item [x]",
      "    paragraph Pack the |charger{strong}",
      "  task-item [ ]",
      "    paragraph Print tickets",
      "    task-list",
      "      task-item [x]",
      "        paragraph Seat |12A{strong}",
      "  task-item [ ]",
      // Unchecked (and partly struck) items keep an authored strike.
      "    paragraph Old plan{strike}| kept struck",
    ]);
    expect(notices).toEqual([]);
  });
});
describe("task-list false positives",()=>{
  const convert=(html:string)=>{const result=staging().importHtml(html);return{outline:outline(root(result)),losses:result.losses};};
  it("keeps ☐/☑/☒ as text in lists that draw their own markers and outside lists",()=>{
    expect(convert("<ul><li>☐ not a task</li><li>☑ also text</li></ul>")).toEqual({outline:["bullet-list","  list-item","    paragraph ☐ not a task","  list-item","    paragraph ☑ also text"],losses:[]});
    expect(convert('<ol style="list-style-type:decimal"><li>☒ numbered</li></ol>').outline).toEqual(["ordered-list","  list-item","    paragraph ☒ numbered"]);
    expect(convert("<p>☐ Pending</p>").outline).toEqual(["paragraph ☐ Pending"]);
    // A glyph later in the text of a marker-less item is not a marker.
    expect(convert('<ul style="list-style-type:none"><li>Ship ☐ later</li></ul>')).toEqual({outline:["bullet-list","  list-item","    paragraph Ship ☐ later"],losses:losses({"list-numbering":1})});
  });
  it("does not turn form checkboxes outside a list item's start into tasks",()=>{
    expect(convert('<p><input type="checkbox" name="terms"> I accept the terms</p>')).toEqual({outline:["paragraph I accept the terms"],losses:losses({"removed-content":1,"unsupported-attribute":1})});
    expect(convert('<form><label><input type="checkbox" checked> Remember me</label></form>').outline).toEqual(["paragraph Remember me"]);
    expect(convert('<ul><li>Pick <input type="checkbox"> one</li></ul>')).toEqual({outline:["bullet-list","  list-item","    paragraph Pick one"],losses:losses({"removed-content":1})});
    expect(convert('<ul><li><label><input type="checkbox"> Option</label></li></ul>').outline).toEqual(["bullet-list","  list-item","    paragraph Option"]);
    expect(convert('<ul><li><input type="radio"> Choice</li></ul>').outline).toEqual(["bullet-list","  list-item","    paragraph Choice"]);
  });
  it("does not read ARIA checkboxes, Notion boxes or checkbox images outside list items as tasks",()=>{
    expect(convert('<div role="checkbox" aria-checked="true">Agree</div>')).toEqual({outline:["paragraph Agree"],losses:losses({"unsupported-attribute":2})});
    expect(convert('<ul><li role="checkbox" aria-checked="mixed">Partial</li></ul>')).toEqual({outline:["bullet-list","  list-item","    paragraph Partial"],losses:losses({"unsupported-attribute":2})});
    // A checkbox image without a known state stays an (unresolved) image: its alt text is kept.
    expect(convert('<ul><li><img aria-roledescription="checkbox" alt="box" src="data:,"> Unknown state</li></ul>').outline).toEqual(["bullet-list","  list-item","    paragraph box Unknown state"]);
    expect(convert('<ul><li><img aria-roledescription="checkbox" alt="checked" src="data:,"><p>Known state</p></li></ul>')).toEqual({outline:["task-list","  task-item [x]","    paragraph Known state"],losses:[]});
    expect(convert('<div class="checkbox checkbox-on"></div><p>Loose Notion box</p>').outline).toEqual(["paragraph Loose Notion box"]);
  });
  it("reports dates the same way inside and outside task items",()=>{
    expect(convert("<p>Due <time>@December 4, 2026</time></p>")).toEqual({outline:["paragraph Due @December 4, 2026"],losses:losses({"unsupported-element":1})});
    expect(convert('<ul><li><input type="checkbox"> Due <time>@December 4, 2026</time> for <span class="user">@Ada</span></li></ul>')).toEqual({outline:["task-list","  task-item [ ]","    paragraph Due @December 4, 2026 for @Ada"],losses:losses({"unsupported-element":1})});
  });
  it("needs Docs checklist evidence besides role=checkbox on an item, and keeps strike without the box image",()=>{
    // A settings list marked up with ARIA checkboxes, with visible bullets: ordinary items, ARIA reported, strike kept.
    expect(convert('<ul><li role="checkbox" aria-checked="true"><s>Dark mode</s></li><li role="checkbox" aria-checked="false">Sounds</li></ul>')).toEqual({
      outline:["bullet-list","  list-item","    paragraph Dark mode{strike}","  list-item","    paragraph Sounds"],losses:losses({"unsupported-attribute":4})});
    // Marker-less role items are a checklist, but without Docs' box image a whole-item strike is kept.
    expect(convert('<ul><li role="checkbox" aria-checked="true" style="list-style-type:none"><s>Done</s></li></ul>')).toEqual({outline:["task-list","  task-item [x]","    paragraph Done{strike}"],losses:[]});
    // With the box image the strike is Docs' checked-state presentation.
    expect(convert('<ul><li role="checkbox" aria-checked="true"><img aria-roledescription="checkbox" alt="checked" src="data:,"><p><s>Done</s></p></li></ul>')).toEqual({outline:["task-list","  task-item [x]","    paragraph Done"],losses:[]});
  });
});
/** Notion page-DOM block markup as a page renders it (chrome reduced), for the non-to-do regressions below. */
const notionBlock=(type:string,inner:string)=>`<div class="notion-selectable notion-${type}-block" data-block-id="b-${type}" style="width:100%;margin-top:1px;"><div style="color:inherit;fill:inherit;">${inner}</div></div>`;
const leaf=(html:string)=>`<div style="display:flex;"><div spellcheck="true" placeholder=" " data-content-editable-leaf="true" contenteditable="false" style="padding:3px 2px;">${html}</div></div>`;
const todo=(checkbox:string,inner:string)=>`<div class="notion-selectable notion-to_do-block" data-block-id="b-todo" style="width:100%;"><div style="display:flex;align-items:flex-start;"><div contenteditable="false" class="pseudoSelection" style="width:24px;">${checkbox}</div><div style="flex:1 1 0px;display:flex;flex-direction:column;">${inner}</div></div></div>`;
const box=(state:boolean)=>`<div class="notion-focusable" role="checkbox" aria-checked="${state}" tabindex="0" style="width:16px;"><svg viewBox="0 0 16 16"><path d="M0 0h16v16H0z"></path></svg></div>`;
describe("Notion page-DOM blocks other than to-dos convert as ordinary markup",()=>{
  const adapter=staging();
  // Removing the Notion block classes leaves only generic markup: the result must be identical.
  const generic=(html:string)=>adapter.importHtml(html.replaceAll("notion-selectable","x-selectable"));
  const cases:Record<string,string>={
    table:notionBlock("table",'<table><tbody><tr><td><div data-content-editable-leaf="true">North</div></td><td><div data-content-editable-leaf="true">1,204</div></td></tr></tbody></table>'),
    image:notionBlock("image",'<div><img src="https://example.com/chart.png" alt="Chart"></div>'+leaf("Caption")),
    callout:notionBlock("callout",'<div role="note"><div class="notion-record-icon">💡</div>'+leaf("Remember the <b>deadline</b>")+leaf("Second line")+"</div>"),
    header:notionBlock("header",`<h2>${leaf("Launch plan")}</h2>`),
    link:notionBlock("text",leaf('See <a href="https://example.com/spec">the spec</a> first')),
    paragraphs:notionBlock("text",leaf("First paragraph")+leaf("Second paragraph")+notionBlock("text",leaf("Nested child"))),
  };
  for(const [name,html] of Object.entries(cases))it(name,()=>{
    const result=adapter.importHtml(html);expect(result).toEqual(generic(html));
    expect(nodes(root(result)).some(n=>n.type==="breditor/task-item")).toBe(false);
  });
  it("keeps the image, table and callout content generic conversion keeps",()=>{
    const images:string[]=[],withImages=createRichInterchange({supportsClipboardInterchange:()=>true,admitClipboardRoot(kind,r){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(r)}}),plainText:""};},validateClipboard(s){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"flow",structuredJson:s,plainText:""};}},{resolveImage:source=>{images.push(source.src);return{asset:"a1",generation:"g1"};}});
    const r=root(withImages.importHtml(cases["image"]!+cases["table"]!+cases["callout"]!));
    expect(images).toEqual(["https://example.com/chart.png"]);
    expect(nodes(r).some(n=>n.type==="breditor/table")).toBe(true);
    expect(nodes(r).filter(n=>n.kind==="text").map(n=>n.text).join("|")).toContain("Second line");
  });
});
describe("Notion page-DOM to-do blocks keep everything beyond their first text leaf",()=>{
  const adapter=staging();
  it("converts further leaves, images, tables, links and child blocks into the task body",()=>{
    const html=todo(box(true),leaf('Ship <a href="https://example.com/r">release</a>')+leaf("Second paragraph")+'<div><img src="https://example.com/x.png" alt="Shot"></div><table><tbody><tr><td>A</td></tr></tbody></table>'+notionBlock("text",leaf("Child text")));
    const result=adapter.importHtml(html),r=root(result);
    expect(outline(r).slice(0,5)).toEqual([
      "task-list",
      "  task-item [x]",
      "    paragraph Ship |release{link=https://example.com/r}",
      "    paragraph Second paragraph",
      // The unresolved image keeps its alt text, as ordinary conversion does.
      "    paragraph Shot",
    ]);
    expect(r.children[0].children[0].children.some((n:any)=>n.type==="breditor/table")).toBe(true);
    expect(nodes(r).filter(n=>n.kind==="text").map(n=>n.text)).toContain("Child text");
    expect(result.losses.some(l=>l.code==="image-reference")).toBe(true);
  });
  it("keeps a bare content element placed directly inside the to-do block",()=>{
    const result=adapter.importHtml(todo(box(true),leaf("Lead")+'<img src="https://example.com/a.png" alt="Shot"><hr>')),r=root(result);
    expect(outline(r).slice(0,4)).toEqual(["task-list","  task-item [x]","    paragraph Lead","    paragraph Shot"]);
    expect(result.losses.some(l=>l.code==="image-reference")).toBe(true);
    expect(nodes(r).some(n=>n.type==="breditor/horizontal-rule")).toBe(true);
  });
  it("treats a to-do block without checkbox evidence or without a text leaf as ordinary markup",()=>{
    const generic=(html:string)=>adapter.importHtml(html.replaceAll("notion-to_do-block","x-to-do"));
    for(const html of [todo('<div class="notion-focusable" tabindex="0"></div>',leaf("No box")),todo(`<div role="checkbox" aria-checked="mixed"></div>`,leaf("Mixed")),todo(box(false),"<div>No leaf</div>")]){
      const result=adapter.importHtml(html);expect(result).toEqual(generic(html));
      expect(nodes(root(result)).some(n=>n.type==="breditor/task-item")).toBe(false);
    }
  });
});
describe("task-list round trips",()=>{
  const adapter=staging();
  const value=(result:InterchangeResult<string>)=>{if(!result.ok)throw Error(result.error);return result.value;};
  for(const name of ["github.html","notion-export.html","notion-page.html","google-docs.html","google-docs-glyphs.html"])it(`${name}: Markdown and HTML export re-import with the same tasks`,()=>{
    const first=adapter.importHtml(fixture(name));if(!first.ok)throw Error(first.error);
    const expected=tasks(root(first)),markdown=value(adapter.exportMarkdown(first.value.structuredJson));
    // `- [x] ` / `- [ ] `, or (a leading paragraph that needs HTML, as Docs' styled runs do) the checkbox inside it.
    expect(markdown).toMatch(/^\s*[-*] (?:\[x\] |<p[^>]*><input type="checkbox" disabled checked>)/m);
    expect(markdown).toMatch(/^\s*[-*] (?:\[ \] |<p[^>]*><input type="checkbox" disabled>)/m);
    expect(tasks(root(adapter.importMarkdown(markdown)))).toEqual(expected);
    const html=value(adapter.exportHtml(first.value.structuredJson));
    expect(html).toContain('<input type="checkbox" disabled checked>');
    const again=adapter.importHtml(html);expect(tasks(root(again))).toEqual(expected);
  });
  it("keeps inline formatting and nesting across Markdown export",()=>{
    const first=adapter.importHtml(fixture("github.html"));if(!first.ok)throw Error(first.error);
    const markdown=value(adapter.exportMarkdown(first.value.structuredJson));
    expect(markdown).toContain("- [x] Merge [\\#42](<https://github.com/example-org/widgets/pull/42>)\n- [ ] Update `CHANGELOG.md` for **v2\\.1**\n\n  - [x] *Breaking* changes");
    // The loose GitHub item keeps `dir="auto"` (block direction), so its paragraph is HTML with the checkbox inside.
    expect(markdown).toContain('- <p style="white-space:pre-wrap" dir="auto"><input type="checkbox" disabled><s>Old step</s> replaced</p>');
    const back=root(adapter.importMarkdown(markdown));
    expect(outline(back)).toEqual(outline(root(first)));
  });
  it("keeps styled and heading-led task items as tasks across Markdown export",()=>{
    const first=adapter.importHtml('<ul><li><input type="checkbox" checked><h2>Milestone</h2><p>Details</p></li><li><input type="checkbox"><p style="text-align:center">Centered</p></li></ul>');if(!first.ok)throw Error(first.error);
    const markdown=value(adapter.exportMarkdown(first.value.structuredJson));
    expect(markdown).toBe('- <h2 style="white-space:pre-wrap"><input type="checkbox" disabled checked>Milestone</h2>\n\n  Details\n- <p style="white-space:pre-wrap;text-align:center"><input type="checkbox" disabled>Centered</p>');
    const back=adapter.importMarkdown(markdown);
    expect(outline(root(back))).toEqual(outline(root(first)));
    expect(back.losses).toEqual([]);
  });
});

// Catalog case inline-highlight-mark@1, HTML round trip (docs/CLEAR_INLINE_FORMATTING.md, "Highlight").
// Highlight is the RGB24 `breditor-inline/background-color` format. Export writes a semantic `<mark>` that
// around a `<span>` with the exact colour (producers such as LibreOffice ignore `<mark>` styles but keep the span's);
// import reads that pair as one highlight, and any other `<mark>` as the default yellow overridden by its style.
import {describe,it,expect} from "vitest";
import {createRichInterchange,exportEmailHtml,type InterchangeOwner} from "../src/index.js";
/** Parser-unit staging stub, as in interchange.test.ts; native admission is exercised by the browser specs. */
const owner:InterchangeOwner={supportsClipboardInterchange:()=>true,
    admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
    validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
function adapter(){return createRichInterchange(owner);}
type Run={text:string;formats:{type:string;properties:Record<string,unknown>}[]};
function runs(result:ReturnType<ReturnType<typeof adapter>["importHtml"]>):Run[]{
  if(!result.ok)throw Error(result.error);
  const walk=(node:any):Run[]=>node.kind==="text"?[node]:(node.children??[]).flatMap(walk);
  return walk(JSON.parse(result.value.structuredJson).document.root);
}
const highlight=(rgb:number)=>({type:"breditor-inline/background-color",properties:{"breditor-inline/rgb24":rgb}});
const summary=(list:Run[])=>list.map(run=>[run.text,run.formats.map(f=>f.type==="breditor-inline/background-color"?`highlight=#${(f.properties["breditor-inline/rgb24"] as number).toString(16).padStart(6,"0")}`:f.type.split("/")[1])]);

describe("inline-highlight-mark@1 HTML interchange",()=>{
  it("exports highlight as a mark and round-trips default and configured colours beside unrelated marks",()=>{
    const html=adapter();
    const imported=html.importHtml('<p><mark>Default</mark> plain <b><mark style="background-color:#c6f6d5">green bold</mark></b> <span style="background-color:rgb(254,215,226);color:#123456">pink</span></p>');
    expect(imported.ok&&imported.losses).toEqual([]);
    const before=summary(runs(imported));
    expect(before).toEqual([["Default",["highlight=#ffff00"]],[" plain ",[]],["green bold",["highlight=#c6f6d5","strong"]],[" ",[]],["pink",["highlight=#fed7e2","text-color"]]]);
    if(!imported.ok)throw Error(imported.error);
    const exported=html.exportHtml(imported.value.structuredJson);if(!exported.ok)throw Error(exported.error);
    expect(exported.losses).toEqual([]);
    // `color:inherit` cancels the UA mark{color:MarkText}; a run with its own text color does not need it.
    expect(exported.value).toContain('<mark style="color:inherit"><span style="background-color:#ffff00">Default</span></mark>');
    expect(exported.value).toContain('<mark style="color:inherit"><span style="background-color:#c6f6d5"><strong>green bold</strong></span></mark>');
    expect(exported.value).toContain('<mark><span style="background-color:#fed7e2"><span style="color:#123456">pink</span></span></mark>');
    // Every background span is the whole content of a mark: one highlight per mark, never a bare span.
    expect(exported.value.match(/<span style="background-color/g)).toHaveLength(3);
    expect(exported.value.match(/<mark(?: style="color:inherit")?><span style="background-color:#[0-9a-f]{6}">/g)).toHaveLength(3);
    expect(exported.value.match(/color:inherit/g)).toHaveLength(2);
    const again=html.importHtml(exported.value);
    expect(again.ok&&again.losses).toEqual([]);expect(runs(again)).toEqual(runs(imported));
  });
  it("reads Breditor's mark-and-span highlight as one exact highlight, with and without a value policy",()=>{
    const source='<p><mark style="color:inherit"><span style="background-color:#bbf7d0">a</span></mark><mark><span style="background-color:#fed7e2"><span style="color:#000080">b</span></span></mark></p>';
    const result=adapter().importHtml(source);
    expect(result.ok&&result.losses).toEqual([]);
    expect(summary(runs(result))).toEqual([["a",["highlight=#bbf7d0"]],["b",["highlight=#fed7e2","text-color"]]]);
    // Each run carries exactly one background-color format.
    for(const run of runs(result))expect(run.formats.filter(f=>f.type==="breditor-inline/background-color")).toHaveLength(1);
    // A mark whose span has no background, a transparent or unreadable one, or more than one child keeps the mark default.
    const other=adapter().importHtml('<p><mark><span style="color:#000080">c</span></mark><mark><span style="background-color:transparent">d</span></mark><mark><span style="background-color:#bbf7d0">e</span>f</mark><mark><span style="background-color:bogus">g</span></mark></p>');
    expect(summary(runs(other))).toEqual([["c",["highlight=#ffff00","text-color"]],["d",["highlight=#ffff00"]],["e",["highlight=#bbf7d0"]],["fg",["highlight=#ffff00"]]]);
  });
  it("accepts color:inherit on a mark without loss and keeps an inner explicit text colour",()=>{
    const result=adapter().importHtml('<p><mark style="background-color:#fed7e2;color:inherit">a</mark><mark style="color:inherit"><span style="color:#000080">b</span></mark></p>');
    expect(result.ok&&result.losses).toEqual([]);
    expect(summary(runs(result))).toEqual([["a",["highlight=#fed7e2"]],["b",["highlight=#ffff00","text-color"]]]);
  });
  it("Markdown export keeps a highlighted paragraph as an HTML fallback block with the mark",()=>{
    const html=adapter(),imported=html.importHtml('<p>x <mark>y</mark></p>');if(!imported.ok)throw Error(imported.error);
    const markdown=html.exportMarkdown(imported.value.structuredJson);if(!markdown.ok)throw Error(markdown.error);
    expect(markdown.value).toContain('<mark style="color:inherit"><span style="background-color:#ffff00">y</span></mark>');
    expect(markdown.losses.map(loss=>loss.code)).toEqual(["markdown-feature"]);
  });
  it("email export keeps highlight as an inline-styled mark that re-imports exactly",()=>{
    // Email adds no decoration prefix to <mark>: its style is already inline and semantic, so the email
    // importer's prefix removal leaves it untouched. A highlighted link keeps the email link colour inside.
    const html=adapter(),imported=html.importHtml('<p><mark>plain</mark> <mark style="background-color:#c6f6d5"><a href="https://a.test/">link</a></mark> <mark><span style="color:#000080">navy</span></mark></p>');
    if(!imported.ok)throw Error(imported.error);
    const email=exportEmailHtml(owner,imported.value.structuredJson);if(!email.ok)throw Error(email.error);
    expect(email.losses).toEqual([]);
    expect(email.value).toContain('<mark style="color:inherit"><span style="background-color:#ffff00">plain</span></mark>');
    expect(email.value).toMatch(/<mark style="color:inherit"><span style="background-color:#c6f6d5"><a href="https:\/\/a\.test\/" style="color:#0969da;text-decoration:underline">link<\/a><\/span><\/mark>/);
    expect(email.value).toContain('<mark><span style="background-color:#ffff00"><span style="color:#000080">navy</span></span></mark>');
    expect(email.value).not.toMatch(/<style|class=/);
    const again=html.importHtml(email.value);
    expect(again.ok&&again.losses).toEqual([]);expect(runs(again)).toEqual(runs(imported));
  });
  it("reports a colour outside the RGB24 grammar as unsupported-style and keeps only what has a meaning",()=>{
    // A translucent mark keeps the mark's default highlight; an unparseable span colour adds none.
    const translucent=adapter().importHtml('<p><mark style="background-color:rgba(255,0,0,0.5)">mark</mark><span style="background-color:hsl(0 100% 50%)">span</span></p>');
    expect(translucent.ok&&translucent.losses).toEqual([{code:"unsupported-style",count:2,effect:"loss"}]);
    expect(runs(translucent).map(run=>[run.text,run.formats])).toEqual([["mark",[highlight(0xffff00)]],["span",[]]]);
    // `transparent` paints nothing, so it neither adds a highlight nor is reported as loss.
    const none=adapter().importHtml('<p><span style="background-color:transparent">clear</span></p>');
    expect(none.ok&&none.losses).toEqual([]);expect(runs(none)[0]!.formats).toEqual([]);
  });
});

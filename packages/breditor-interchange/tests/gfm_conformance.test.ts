import {describe,it,expect} from "vitest";
import {readFileSync,writeFileSync} from "node:fs";
import {parseFragment,serialize,type DefaultTreeAdapterTypes} from "parse5";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {markdownHtml} from "../src/markdown.js";
import {Budget} from "../src/budget.js";
/**
 * GFM conformance harness (docs/GFM_CONFORMANCE.md). Every example of the vendored GFM spec
 * (tests/fixtures/gfm, CC-BY-SA 4.0) is checked three ways. Like cmark-gfm's own spec runner, an
 * extension is enabled only for its examples: `autolink` examples use autolink literals (tables,
 * strikethrough and task markers are always on in Breditor's dialect). The owner has no opt-ins.
 * - html: Breditor's Markdown reading (`markdownHtml`, the HTML that import hands to the HTML
 *   rules) must equal the spec's reference HTML after normalization (`normalizeHtml`). This is the
 *   strict check: links, images and raw HTML are compared before any URL or schema policy.
 * - document: `importMarkdown(markdown)` must admit the same native document (and clipboard kind)
 *   as `importHtml(reference HTML)`. Both sides pass the same HTML rules, which drop relative URLs,
 *   raw HTML and so on; equal imports that are both empty documents or both the same error are
 *   `vacuous` (nothing compared), reported apart from passes.
 * - roundTrip: exporting a nonempty imported document as Markdown and importing the result again,
 *   autolink literals on, must give the same document tree. The clipboard kind is not compared:
 *   Markdown cannot say "inline fragment", so a `text` import reimports as `flow` (export reports
 *   `block-structure`). An empty or failed import is `vacuous`.
 * tests/gfm_conformance.exclusions.json pins, per check, every failing example (with a reason key)
 * and every vacuous example. The test fails when an unlisted example fails (a regression), a listed
 * one passes (stale list), or the vacuous set changes (a pass that turned vacuous is a regression).
 * `GFM_CONFORMANCE_UPDATE=1` rewrites the lists (new failures get the reason `unclassified`, which
 * itself fails); `GFM_CONFORMANCE_REPORT=<path>` writes the per-section Markdown report.
 */
const spec=readFileSync(new URL("./fixtures/gfm/spec.txt",import.meta.url),"utf8");
const exclusionsUrl=new URL("./gfm_conformance.exclusions.json",import.meta.url);
interface Example {number:number;section:string;extension:string;markdown:string;html:string}
const checks=["html","document","roundTrip"] as const;
type Check=typeof checks[number];
type State="pass"|"fail"|"vacuous";
interface Exclusions {spec:string;reasons:Record<string,string>;failing:Record<Check,Record<string,string>>;vacuous:Record<Check,number[]>}
/** The parse of commonmark's `spec_tests.py`: `→` is a tab, `.` separates Markdown from HTML. */
function examples(text:string):Example[] {
  const fence="`".repeat(32),out:Example[]=[];let section="",state=0,extension="",markdown:string[]=[],html:string[]=[];
  for(const line of text.split("\n")){
    if(state===0){
      const heading=/^#{1,6} (.+)$/.exec(line);if(heading)section=heading[1]!.trim();
      if(line.startsWith(`${fence} example`)){state=1;extension=line.slice(fence.length+" example".length).trim();markdown=[];html=[];}
    }else if(line===fence){out.push({number:out.length+1,section,extension,markdown:markdown.join("").replace(/→/g,"\t"),html:html.join("").replace(/→/g,"\t")});state=0;}
    else if(state===1&&line===".")state=2;
    else (state===1?markdown:html).push(line+"\n");
  }
  return out;
}
const blockTags="address|article|aside|blockquote|body|dd|details|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|html|li|main|nav|ol|p|pre|section|summary|table|tbody|td|tfoot|th|thead|tr|ul";
const aroundBlock=new RegExp(`\\s*(</?(?:${blockTags})(?:\\s[^>]*)?>)\\s*`,"g");
/**
 * Equivalent HTML spellings compare equal; everything else (elements, attribute values, text,
 * entities as decoded text) must match. parse5 parses both sides as a body fragment and serializes
 * them, so void-tag `/>` and boolean `disabled`/`disabled=""` coincide; attributes are sorted;
 * whitespace runs outside `<pre>` are one space, and whitespace next to a block tag is dropped (the
 * commonmark spec runner's normalization).
 */
function normalizeHtml(html:string):string {
  const fragment=parseFragment(html);
  const walk=(node:DefaultTreeAdapterTypes.ParentNode,pre:boolean):void=>{
    for(const child of node.childNodes){
      if(child.nodeName==="#text"&&!pre)(child as DefaultTreeAdapterTypes.TextNode).value=(child as DefaultTreeAdapterTypes.TextNode).value.replace(/\s+/g," ");
      if("tagName" in child){child.attrs.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);walk(child,pre||child.tagName==="pre"||child.tagName==="code");}
    }
  };
  walk(fragment,false);
  return serialize(fragment).replace(aroundBlock,"$1").trim();
}
/** Parser-unit staging owner (the established interchange test pattern): no opt-in capabilities. */
function staging(){
  const owner:InterchangeOwner={supportsClipboardInterchange:()=>true,admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
  return createRichInterchange(owner);
}
type Result=ReturnType<ReturnType<typeof staging>["importHtml"]>;
/** Comparable form: generated `external-N` ids renumbered in order of appearance; a failure is its code. */
function canonical(result:Result,kind=true):string {
  if(!result.ok)return `error:${result.error}`;
  const ids=new Map<string,string>();
  return (kind?result.value.kind:"")+":"+JSON.stringify(JSON.parse(result.value.structuredJson).document.root).replace(/external-\d+/g,id=>{if(!ids.has(id))ids.set(id,`id-${ids.size+1}`);return ids.get(id)!;});
}
const empty=(result:Result)=>!result.ok||(JSON.parse(result.value.structuredJson).document.root.children as unknown[]).length===0;
interface Outcome {example:Example;states:Record<Check,State>}
function run():Outcome[] {
  const adapter=staging();
  return examples(spec).map(example=>{
    // The default dialect (no autolink literals) must match every example not tagged `autolink`, and
    // `gfm: true` (GitHub's own extensions) every tagged one. `gfm: true` must also match every untagged
    // example outside the CommonMark "Autolinks" section, whose bare URLs that extension links by design.
    const tagged=example.extension==="autolink",reference=normalizeHtml(example.html);
    const read=(gfm:boolean)=>{try{return normalizeHtml(markdownHtml(example.markdown,new Budget(),false,false,gfm))===reference;}catch{return false;}};
    const html:State=(tagged?read(true):read(false)&&(example.section==="Autolinks"||read(true)))?"pass":"fail";
    const options=tagged?{gfm:true}:{};
    const fromMarkdown=adapter.importMarkdown(example.markdown,options),fromHtml=adapter.importHtml(example.html);
    const document:State=canonical(fromMarkdown)!==canonical(fromHtml)?"fail":empty(fromMarkdown)?"vacuous":"pass";
    let roundTrip:State="vacuous";
    if(fromMarkdown.ok&&!empty(fromMarkdown)){
      const exported=adapter.exportMarkdown(fromMarkdown.value.structuredJson);
      roundTrip=exported.ok&&canonical(adapter.importMarkdown(exported.value,{...options,autolinks:true}),false)===canonical(fromMarkdown,false)?"pass":"fail";
    }
    return{example,states:{html,document,roundTrip}};
  });
}
function report(outcomes:Outcome[],exclusions:Exclusions):string {
  const sections=new Map<string,Outcome[]>();for(const o of outcomes)sections.set(o.example.section,[...(sections.get(o.example.section)??[]),o]);
  const cell=(list:Outcome[],check:Check)=>{const n=(s:State)=>list.filter(o=>o.states[check]===s).length;return `${n("pass")}/${list.length}${n("vacuous")?` (+${n("vacuous")} vacuous)`:""}`;};
  const reasons=new Map<string,number>();for(const check of checks)for(const key of Object.values(exclusions.failing[check]))reasons.set(`${check}: ${key}`,(reasons.get(`${check}: ${key}`)??0)+1);
  return [`# GFM conformance report (${exclusions.spec})`,"",...checks.map(check=>`- ${check}: ${cell(outcomes,check)} pass`),"",
    "| Section | HTML | Document | Round trip |","| --- | --- | --- | --- |",...[...sections].map(([name,list])=>`| ${name} | ${checks.map(c=>cell(list,c)).join(" | ")} |`),"",
    "| Exclusion reason | Examples |","| --- | --- |",...[...reasons].sort((a,b)=>b[1]-a[1]).map(([key,n])=>`| ${key} | ${n} |`),""].join("\n");
}
describe("GFM spec conformance",()=>{
  const outcomes=run(),exclusions=JSON.parse(readFileSync(exclusionsUrl,"utf8")) as Exclusions;
  const numbers=(check:Check,state:State)=>outcomes.filter(o=>o.states[check]===state).map(o=>o.example.number);
  if(process.env["GFM_CONFORMANCE_UPDATE"]){
    for(const check of checks){
      const old=exclusions.failing[check]??{};
      exclusions.failing[check]=Object.fromEntries(numbers(check,"fail").map(n=>[String(n),old[String(n)]??"unclassified"]));
      exclusions.vacuous[check]=numbers(check,"vacuous");
    }
    writeFileSync(exclusionsUrl,JSON.stringify(exclusions,null,2)+"\n");
  }
  if(process.env["GFM_CONFORMANCE_REPORT"])writeFileSync(process.env["GFM_CONFORMANCE_REPORT"],report(outcomes,exclusions));
  it("parses the vendored spec's examples",()=>{
    expect(outcomes).toHaveLength(672);
    expect(outcomes.filter(o=>o.example.extension!=="").map(o=>o.example.extension).sort()).toEqual([...Array(11).fill("autolink"),"disabled","disabled","strikethrough","strikethrough",...Array(8).fill("table"),"tagfilter"]);
  });
  it("gives every exclusion a documented reason",()=>{
    const keys=checks.flatMap(check=>Object.values(exclusions.failing[check]));
    for(const key of keys)expect(exclusions.reasons,`reason key ${key}`).toHaveProperty(key);
    expect(keys).not.toContain("unclassified");
  });
  for(const check of checks)it(`${check}: fails exactly the excluded examples and keeps the vacuous set`,()=>{
    const failing=numbers(check,"fail"),listed=Object.keys(exclusions.failing[check]).map(Number);
    // A newly failing (or newly vacuous) example is a regression; a newly passing one needs the list updated.
    expect({regressed:failing.filter(n=>!listed.includes(n)),nowPassing:listed.filter(n=>!failing.includes(n)),vacuous:numbers(check,"vacuous")})
      .toEqual({regressed:[],nowPassing:[],vacuous:exclusions.vacuous[check]});
  });
});

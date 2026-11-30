import {describe,it,expect} from "vitest";
import {readFileSync,writeFileSync} from "node:fs";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
/**
 * GFM conformance harness (docs/GFM_CONFORMANCE.md). Every example of the vendored GFM spec
 * (tests/fixtures/gfm, CC-BY-SA 4.0) is checked two ways:
 * - import: `importMarkdown(markdown)` must admit the same native document (and clipboard kind) as
 *   `importHtml(<the spec's reference HTML>)`. Like cmark-gfm's own spec runner, an example's
 *   extension is enabled only for that example: `autolink` examples pass `{autolinks: true}`
 *   (tables, strikethrough and task markers are always on in Breditor's dialect). Both sides go
 *   through the one HTML importer, so this measures Markdown reading, not the schema: raw HTML the
 *   schema cannot hold is dropped identically on both sides. Examples that import to nothing on
 *   both sides (only a raw `<div>` or a link definition, say) agree and pass.
 * - round trip: exporting that imported document as Markdown and importing the result again, with
 *   autolink literals on, must give the same document tree (only for examples whose import is
 *   nonempty). The clipboard kind is not compared: Markdown cannot say "inline fragment", so an
 *   inline (`text`) import reimports as a paragraph (`flow`), which export reports as `block-structure`.
 * tests/gfm_conformance.exclusions.json lists every example expected to fail, with a reason key.
 * The test fails when an unlisted example fails (a regression) or a listed one passes (stale list).
 * `GFM_CONFORMANCE_UPDATE=1` rewrites the list (new failures get the reason `unclassified`, which
 * itself fails); `GFM_CONFORMANCE_REPORT=<path>` writes the per-section Markdown report.
 */
const spec=readFileSync(new URL("./fixtures/gfm/spec.txt",import.meta.url),"utf8");
const exclusionsUrl=new URL("./gfm_conformance.exclusions.json",import.meta.url);
interface Example {number:number;section:string;extension:string;markdown:string;html:string}
interface Exclusions {spec:string;reasons:Record<string,string>;import:Record<string,string>;roundTrip:Record<string,string>}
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
interface Outcome {example:Example;import:boolean;roundTrip:boolean|undefined}
function run():Outcome[] {
  const adapter=staging();
  return examples(spec).map(example=>{
    const fromMarkdown=adapter.importMarkdown(example.markdown,{autolinks:example.extension==="autolink"});
    const pass=canonical(fromMarkdown)===canonical(adapter.importHtml(example.html));
    if(empty(fromMarkdown)||!fromMarkdown.ok)return{example,import:pass,roundTrip:undefined};
    const exported=adapter.exportMarkdown(fromMarkdown.value.structuredJson);
    const roundTrip=exported.ok&&canonical(adapter.importMarkdown(exported.value,{autolinks:true}),false)===canonical(fromMarkdown,false);
    return{example,import:pass,roundTrip};
  });
}
function report(outcomes:Outcome[],exclusions:Exclusions):string {
  const sections=new Map<string,Outcome[]>();for(const o of outcomes)sections.set(o.example.section,[...(sections.get(o.example.section)??[]),o]);
  const count=(list:Outcome[])=>({imports:list.filter(o=>o.import).length,trips:list.filter(o=>o.roundTrip===true).length,tripTotal:list.filter(o=>o.roundTrip!==undefined).length});
  const all=count(outcomes),rows=[...sections].map(([name,list])=>{const c=count(list);return `| ${name} | ${c.imports}/${list.length} | ${c.trips}/${c.tripTotal} |`;});
  const reasons=new Map<string,number>();for(const key of Object.values(exclusions.import))reasons.set(key,(reasons.get(key)??0)+1);
  return [`# GFM conformance report (${exclusions.spec})`,"",`Import: ${all.imports}/${outcomes.length} examples. Round trip: ${all.trips}/${all.tripTotal} examples with nonempty import.`,"",
    "| Section | Import | Round trip |","| --- | --- | --- |",...rows,"","| Import exclusion reason | Examples |","| --- | --- |",...[...reasons].sort((a,b)=>b[1]-a[1]).map(([key,n])=>`| ${key} | ${n} |`),""].join("\n");
}
describe("GFM spec conformance",()=>{
  const outcomes=run(),exclusions=JSON.parse(readFileSync(exclusionsUrl,"utf8")) as Exclusions;
  if(process.env["GFM_CONFORMANCE_UPDATE"]){
    const list=(failing:(o:Outcome)=>boolean,old:Record<string,string>)=>Object.fromEntries(outcomes.filter(failing).map(o=>[String(o.example.number),old[String(o.example.number)]??"unclassified"]));
    exclusions.import=list(o=>!o.import,exclusions.import);exclusions.roundTrip=list(o=>o.roundTrip===false,exclusions.roundTrip);
    writeFileSync(exclusionsUrl,JSON.stringify(exclusions,null,2)+"\n");
  }
  if(process.env["GFM_CONFORMANCE_REPORT"])writeFileSync(process.env["GFM_CONFORMANCE_REPORT"],report(outcomes,exclusions));
  it("parses the vendored spec's examples",()=>{
    expect(outcomes).toHaveLength(672);
    expect(outcomes.filter(o=>o.example.extension!=="").map(o=>o.example.extension).sort()).toEqual([...Array(11).fill("autolink"),"disabled","disabled","strikethrough","strikethrough",...Array(8).fill("table"),"tagfilter"]);
  });
  it("gives every exclusion a documented reason",()=>{
    for(const key of [...Object.values(exclusions.import),...Object.values(exclusions.roundTrip)])expect(exclusions.reasons,`reason key ${key}`).toHaveProperty(key);
    expect(Object.values(exclusions.import).concat(Object.values(exclusions.roundTrip))).not.toContain("unclassified");
  });
  it("imports exactly the non-excluded examples like the spec's reference HTML",()=>{
    const failing=outcomes.filter(o=>!o.import).map(o=>o.example.number);
    // A newly failing example is a regression; a newly passing excluded one needs the list updated.
    expect({regressed:failing.filter(n=>!(n in exclusions.import)),nowPassing:Object.keys(exclusions.import).map(Number).filter(n=>!failing.includes(n))}).toEqual({regressed:[],nowPassing:[]});
  });
  it("round trips exactly the non-excluded examples through Markdown export",()=>{
    const failing=outcomes.filter(o=>o.roundTrip===false).map(o=>o.example.number);
    expect({regressed:failing.filter(n=>!(n in exclusions.roundTrip)),nowPassing:Object.keys(exclusions.roundTrip).map(Number).filter(n=>!failing.includes(n))}).toEqual({regressed:[],nowPassing:[]});
  });
});

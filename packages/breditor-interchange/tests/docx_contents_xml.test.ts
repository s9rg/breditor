// @vitest-environment jsdom
/**
 * The opt-in DOCX contents field checked with a conforming, namespace-aware XML 1.0 parser (jsdom's
 * `DOMParser`, built on saxes) rather than the test-only subset parser in docx_support.ts.
 */
import {describe,it,expect} from "vitest";
import {exportDocx,type DocxResult} from "../src/docx.js";
import {unzip} from "./docx_support.js";

const W="http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const el=(type:string,properties:Record<string,unknown>,children:unknown[]=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:Object.fromEntries(Object.entries(properties).map(([k,v])=>[`breditor/${k}`,v])),children});
const t=(text:string)=>({kind:"text",text,formats:[]});
const h=(id:string,level:number,text:string)=>el("heading",{"block-id":id,level},[t(text)]);
const p=(id:string,text:string)=>el("paragraph",{"block-id":id},[t(text)]);
const doc=(...children:unknown[])=>JSON.stringify({format:"breditor/document",formatVersion:2,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children}});
function ok(result:DocxResult<Uint8Array>):Uint8Array{if(!result.ok)throw Error(result.error);return result.value;}
/** Malformed input yields a `parsererror` document instead of throwing. */
function parse(source:string):Document {
  const document=new DOMParser().parseFromString(source,"application/xml");
  const error=document.getElementsByTagName("parsererror")[0];
  if(error)throw Error(`not well-formed: ${error.textContent}`);
  return document;
}
// Heading and title text that would break the XML or the field instruction if it leaked unescaped.
const hostile=['Quote " and \\o "1-9" \\h','Less < than & greater > ]]> end',"Apos ' and <w:fldChar w:fldCharType=\"end\"/>","Field TOC \\f \\l 1","Ünïcödé 日本 🎉"];
const source=()=>doc(...hostile.flatMap((text,i)=>[h(`x${i}`,(i%6)+1,text),p(`p${i}`,"Body")]),h("deep",6,"Level six"));

describe("DOCX contents field under a conforming XML parser",()=>{
  it("rejects malformed XML (the parser is strict)",()=>{
    expect(()=>parse("<a><b></a>")).toThrow();
    expect(()=>parse("<w:p/>")).toThrow();
    expect(()=>parse("<a>&nbsp;</a>")).toThrow();
    expect(()=>parse("<a>ok</a>")).not.toThrow();
  });

  for(const maxLevel of [1,2,3,4,5,6])it(`writes a balanced TOC field with \\o "1-${maxLevel}" and escaped heading text`,()=>{
    const result=exportDocx(source(),{contents:{title:'Contents "<&>" \\o',maxLevel}});
    const files=new Map(unzip(ok(result)).map(f=>[f.name,new TextDecoder("utf-8",{fatal:true}).decode(f.data)]));
    // Every XML part of the package is well-formed, not only the document.
    for(const [name,text] of files)if(name.endsWith(".xml")||name.endsWith(".rels"))expect(()=>parse(text),name).not.toThrow();
    const document=parse(files.get("word/document.xml")!),body=document.getElementsByTagNameNS(W,"body")[0]!;
    // Field characters and instructions in document order: begin, instruction, separate … end, once.
    const sequence=[...body.getElementsByTagNameNS(W,"*")].filter(e=>e.localName==="fldChar"||e.localName==="instrText").map(e=>e.localName==="fldChar"?e.getAttributeNS(W,"fldCharType"):"instr");
    expect(sequence).toEqual(["begin","instr","separate","end"]);
    const instr=body.getElementsByTagNameNS(W,"instrText")[0]!;
    expect(instr.textContent).toBe(` TOC \\o "1-${maxLevel}" \\h \\z \\u `);
    expect(instr.getAttributeNS("http://www.w3.org/XML/1998/namespace","space")).toBe("preserve");
    expect(instr.childNodes).toHaveLength(1);expect(instr.firstChild!.nodeType).toBe(Node.TEXT_NODE);
    // Each field character and the instruction sit alone in their own run; begin, instruction and
    // separate are consecutive runs of the first entry paragraph.
    const runOf=(e:Element)=>{expect(e.parentElement!.localName).toBe("r");expect(e.parentElement!.children).toHaveLength(1);return e.parentElement!;};
    const [begin,separate,end]=[...body.getElementsByTagNameNS(W,"fldChar")].map(runOf),instrRun=runOf(instr);
    expect(begin!.nextElementSibling).toBe(instrRun);expect(instrRun.nextElementSibling).toBe(separate);
    // The cached result: every entry paragraph from the begin paragraph up to the end paragraph,
    // each with one hyperlink to a _Toc bookmark.
    const paragraphs=[...body.children].filter(e=>e.localName==="p"),first=paragraphs.indexOf(begin!.parentElement!),last=paragraphs.indexOf(end!.parentElement!);
    const entries=paragraphs.slice(first,last),expected=[...hostile.filter((_,i)=>(i%6)+1<=maxLevel),...(maxLevel===6?["Level six"]:[])];
    // The visible text of an entry is its w:t text (the first entry's paragraph also holds the instruction).
    expect(entries.map(e=>[...e.getElementsByTagNameNS(W,"t")].map(x=>x.textContent).join(""))).toEqual(expected);
    for(const entry of entries){const links=entry.getElementsByTagNameNS(W,"hyperlink");expect(links).toHaveLength(1);expect(links[0]!.getAttributeNS(W,"anchor")).toMatch(/^_Toc[0-9a-f]{8}$/);}
    expect(paragraphs[last]!.textContent).toBe("");
    expect(paragraphs[first-1]!.textContent).toBe('Contents "<&>" \\o');
    // No heading or title text leaks into the instruction, and the field is not wrapped in a content control.
    for(const text of [...hostile,"Contents"])expect(instr.textContent).not.toContain(text);
    expect(document.getElementsByTagNameNS(W,"sdt")).toHaveLength(0);
    // The entry styles exist.
    const styles=parse(files.get("word/styles.xml")!),ids=new Set([...styles.getElementsByTagNameNS(W,"style")].map(s=>s.getAttributeNS(W,"styleId")));
    for(const entry of entries)expect(ids.has(entry.getElementsByTagNameNS(W,"pStyle")[0]!.getAttributeNS(W,"val"))).toBe(true);
  });
});

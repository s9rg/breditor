import {expect,it} from "vitest";
import {importDocx} from "../src/docx_import.js";
import {exportDocx} from "../src/docx.js";
import {crossReferenceFormat,headingReferenceLiteral} from "../src/heading_cross_references.js";
import {nodeText,type Element,type Node,type Text} from "../src/wire.js";
import {docx,para,rootOf,run,stagingOwner} from "./docx_import_support.js";

const styles='<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style>';
const w='xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const start=(name:string,id:number|string)=>`<w:bookmarkStart w:id="${id}" w:name="${name}"/>`;
const end=(id:number|string)=>`<w:bookmarkEnd w:id="${id}"/>`;
const heading=(name:string,id:number,label:string)=>para(start(name,id)+run(label)+end(id),'<w:pStyle w:val="Heading1"/>');
const simple=(instruction:string,cached:string)=>`<w:fldSimple w:instr="${instruction}">${run(cached)}</w:fldSimple>`;
const control=(phase:string)=>`<w:r><w:fldChar w:fldCharType="${phase}"/></w:r>`;
const instr=(instruction:string)=>`<w:r><w:instrText xml:space="preserve">${instruction}</w:instrText></w:r>`;
const complex=(fragments:string[],cached:string,after=control("end"))=>control("begin")+fragments.map(instr).join("")+control("separate")+cached+after;
const count=(result:Awaited<ReturnType<typeof importDocx>>,code:string)=>result.losses.find(loss=>loss.code===code)?.count??0;
const blockId=(node:Element)=>node.properties["breditor/block-id"] as string;
const refs=(node:Node):Text[]=>node.kind==="element"?node.children.flatMap(refs):node.formats.some(mark=>mark.type===crossReferenceFormat)?[node]:[];

async function imported(body:string,capable=true,extra:Parameters<typeof docx>[0]["extraParts"]={}){
  const owner=stagingOwner();
  if(capable)owner.owner.supportsCrossReferences=()=>true;
  const hasNotes=Object.keys(extra).length>0;
  if(hasNotes)owner.owner.supportsNotes=()=>true;
  const result=await importDocx(owner.owner,docx({body,styles,extraParts:extra,
    ...(hasNotes?{rels:[["rIdEndnotes","endnotes","endnotes.xml"] as const]}:{}),
  }));
  expect(result.ok,JSON.stringify(result)).toBe(true);
  return {result,root:rootOf(result) as Element};
}

it("imports shipped complex REF and ordinary Word text REF as fields with exact cached text",async()=>{
  const field=complex([" RE","F _BreditorXref1 \\h "],run("Stale ","<w:b/>")+run("&lt;&amp;&gt;"));
  const ordinary=simple("REF &quot;WordHeading&quot; \\* MERGEFORMAT \\h","Earlier");
  const {root,result}=await imported(para(run("See ")+field+run(" or ")+ordinary)+
    heading("_BreditorXref1",1,"Current &lt;&amp;&gt;")+heading("WordHeading",2,"Word title"));
  const [paragraph,generated,foreign]=root.children as Element[];
  expect(refs(paragraph!)).toEqual([
    {kind:"text",text:"Stale ",formats:[headingReferenceLiteral({kind:"heading",id:blockId(generated!),display:1,cached:"Stale <&>"}),{type:"breditor/strong",properties:{}}]},
    {kind:"text",text:"<&>",formats:[headingReferenceLiteral({kind:"heading",id:blockId(generated!),display:1,cached:"Stale <&>"})]},
    {kind:"text",text:"Earlier",formats:[headingReferenceLiteral({kind:"heading",id:blockId(foreign!),display:1,cached:"Earlier"})]},
  ]);
  expect(generated!.properties["breditor/bookmark"]).toBeUndefined();
  expect(foreign!.properties["breditor/bookmark"]).toBe("WordHeading");
  expect(count(result,"field")).toBe(0);
});

it("retains the old cached fallback without an opt-in owner and never surfaces private aliases",async()=>{
  const field=simple("REF _BreditorXref1 \\h","Previous");
  const hyperlink='<w:hyperlink w:anchor="_BreditorXref1">'+run("2")+'</w:hyperlink>';
  for(const capable of [false,true]){
    const {root,result}=await imported(para(field+run(" / ")+hyperlink)+heading("_BreditorXref1",1,"Current"),capable);
    expect(nodeText(root.children[0]!)).toBe("Previous / 2");
    expect(refs(root).length).toBe(capable?1:0);
    expect((root.children[1] as Element).properties["breditor/bookmark"]).toBeUndefined();
    expect(count(result,"field")).toBe(capable?0:1);
    expect(count(result,"unsafe-link")).toBe(1);
  }
});

it("never binds numeric, page, relative or extra switches, nested results or invalid cached values",async()=>{
  const fields=[
    simple("REF Target \\n","Number"),simple("REF Target \\p","Relative"),simple("PAGEREF Target \\h","Page"),
    simple("REF Target \\h \\h","Extra"),simple("REF Target bogus","Malformed"),
    simple("REF Target","one&#xA;two"),simple("REF Target","x".repeat(1025)),
    complex(["REF Target"],simple("PAGE","Nested")),
  ];
  const {root,result}=await imported(para(fields.join(run(" / ")))+heading("Target",1,"Target heading"));
  expect(refs(root)).toEqual([]);
  expect(nodeText(root.children[0]!)).toContain("Number / Relative / Page / Extra / Malformed / one\ntwo");
  expect(nodeText(root.children[0]!)).toMatch(/ \/ Nested$/u);
  expect(count(result,"field")).toBe(9);
});

it("requires one paired range around a surviving whole heading",async()=>{
  const queries=["Partial","Duplicate","MissingEnd","WrongKind","SameId","Missing"];
  const {root,result}=await imported(para(queries.map(alias=>simple(`REF ${alias}`,`Cached ${alias}`)).join(run(" / ")))+
    para(run("Beginning ")+start("Partial",1)+run("Only part")+end(1),'<w:pStyle w:val="Heading1"/>')+
    heading("Duplicate",2,"First")+heading("DUPLICATE",3,"Second")+
    para(start("MissingEnd",4)+run("No close"),'<w:pStyle w:val="Heading1"/>')+
    para(start("WrongKind",5)+run("Paragraph")+end(5))+
    heading("SameId",6,"Original")+para(start("Other","06")+run("Also ID six")+end("06")));
  expect(refs(root)).toEqual([]);
  expect(count(result,"field")).toBe(queries.length);
  expect(nodeText(root.children[0]!)).toContain("Cached MissingEnd");
});

it("coalesces plain runs when a pending field has no native target",async()=>{
  const {root,result}=await imported(para(run("Before ")+simple("REF Missing","cached")+run(" after")));
  expect((root.children[0] as Element).children).toEqual([{kind:"text",text:"Before cached after",formats:[]}]);
  expect(count(result,"field")).toBe(1);
});

it("contains an unclosed complex result to its own paragraph",async()=>{
  const interrupted=complex(["REF Target"],run("Interrupted"),"");
  const {root,result}=await imported(para(interrupted)+para(simple("REF Target","Next"))+heading("Target",1,"Current"));
  expect(nodeText(root.children[0]!)).toBe("Interrupted");
  expect(refs(root).map(run=>run.text)).toEqual(["Next"]);
  expect(count(result,"field")).toBe(1);
});

it.each([run(" "),'<w:r><w:rPr/><w:t xml:space="preserve"> </w:t></w:r>'])(
  "binds only surviving notes with a note spacer outside its first heading (%s)",async spacer=>{
  const notes=`<w:endnotes ${w}>`+
    `<w:endnote w:id="1">`+
      para('<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:endnoteRef/></w:r>'+spacer+
        start("_BreditorXref2",2)+run("In the note")+end(2),'<w:pStyle w:val="Heading1"/>')+
      para(simple("REF _BreditorXref1","In the body"))+'</w:endnote>'+
    `<w:endnote w:id="2">${heading("Omitted",3,"Not emitted")}</w:endnote></w:endnotes>`;
  const {root,result}=await imported(
    heading("_BreditorXref1",1,"In the body")+para(
      simple("REF _BreditorXref2","In the note")+run(" and ")+simple("REF Omitted","Omitted cache")+
      run(".")+'<w:r><w:endnoteReference w:id="1"/></w:r>'),true,{"word/endnotes.xml":notes});
  const [bodyHeading,body,container]=root.children as Element[];
  const note=container!.children[0] as Element,noteHeading=note.children[0] as Element;
  expect(nodeText(noteHeading)).toBe("In the note");
  expect(refs(body!)[0]!.formats).toEqual([headingReferenceLiteral({kind:"heading",id:blockId(noteHeading),display:1,cached:"In the note"})]);
  expect(refs(note)[0]!.formats).toEqual([headingReferenceLiteral({kind:"heading",id:blockId(bodyHeading!),display:1,cached:"In the body"})]);
  expect(nodeText(body!)).toContain("Omitted cache");
  expect(count(result,"field")).toBe(1);
});

it("imports an editable REF \\n number with an ordinal result as a heading number field",async()=>{
  const generated=complex([" REF _BreditorXref1 \\n \\h "],run("2"));
  const ordinary=simple("REF WordHeading \\h \\n \\* MERGEFORMAT","7");
  const leading=simple("REF WordHeading \\n","02");
  const {root,result}=await imported(para(generated+run(" / ")+ordinary+run(" / ")+leading)+
    heading("_BreditorXref1",1,"First")+heading("WordHeading",2,"Second"));
  const [paragraph,first,second]=root.children as Element[];
  expect(refs(paragraph!)).toEqual([
    {kind:"text",text:"2",formats:[headingReferenceLiteral({kind:"heading",id:blockId(first!),display:2,cached:"2"})]},
    {kind:"text",text:"7",formats:[headingReferenceLiteral({kind:"heading",id:blockId(second!),display:2,cached:"7"})]},
  ]);
  // A cached number with a leading zero is not a native ordinal: it stays text with a `field` notice.
  expect(nodeText(paragraph!)).toBe("2 / 7 / 02");
  expect(count(result,"field")).toBe(1);
});

it("round-trips exported heading text fields through DOCX and keeps the number as text",async()=>{
  const el=(type:string,properties:Record<string,unknown>,children:unknown[]=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,
    properties:Object.fromEntries(Object.entries(properties).map(([key,value])=>[`breditor/${key}`,value])),children});
  const xref=(id:string,cached:string,display:1|2)=>({kind:"text",text:cached,formats:[headingReferenceLiteral({kind:"heading",id:id,display,cached})]});
  const source=JSON.stringify({format:"breditor/document",formatVersion:2,root:el("document",{"document-id":"d"},[
    el("heading",{"block-id":"a",level:1},[{kind:"text",text:"Alpha",formats:[]}]),
    el("paragraph",{"block-id":"p"},[xref("b","Beta",1),{kind:"text",text:" is ",formats:[]},xref("b","2",2)]),
    el("heading",{"block-id":"b",level:1},[{kind:"text",text:"Beta",formats:[]}]),
  ])});
  const exported=exportDocx(source);
  if(!exported.ok)throw Error(exported.error);
  // The heading number is linked text, not a field (owner decision 2026-12-22): a `removed-content` loss.
  expect(exported.losses).toEqual([{code:"removed-content",count:1,effect:"loss"}]);
  const owner=stagingOwner();owner.owner.supportsCrossReferences=()=>true;
  const result=await importDocx(owner.owner,exported.value);
  const root=rootOf(result) as Element;
  const [,paragraph,beta]=root.children as Element[];
  expect(refs(paragraph!)).toEqual([
    {kind:"text",text:"Beta",formats:[headingReferenceLiteral({kind:"heading",id:blockId(beta!),display:1,cached:"Beta"})]},
  ]);
  expect(nodeText(paragraph!)).toBe("Beta is 2");
  expect(count(result,"field")).toBe(0);
});

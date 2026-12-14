import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";
import {exportDocx} from "../src/docx.js";
import {importDocx,docxImportLimits,type DocxImportImage} from "../src/docx_import.js";
import {buildZip,docx,para,rootOf,run,semantic,stagingOwner,utf8} from "./docx_import_support.js";
import {PNG} from "./docx_import_png.js";
import {all,parseXml,unzip} from "./docx_support.js";

// ---- native fixture builders (as in docx.test.ts) --------------------------------------------
type Json=Record<string,unknown>;
let ids=0;
const el=(type:string,properties:Json={},children:unknown[]=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":`b${++ids}`,...Object.fromEntries(Object.entries(properties).map(([k,v])=>[`breditor/${k}`,v]))},children});
const t=(text:string,...formats:Json[])=>({kind:"text",text,formats});
const f=(type:string,properties:Json={})=>({type,properties});
const inline=(local:string,properties:Json={})=>f(local==="strong"?"breditor/strong":`breditor-inline/${local}`,properties);
const p=(...children:unknown[])=>el("paragraph",{},children);
const doc=(...children:unknown[])=>JSON.stringify({format:"breditor/document",formatVersion:2,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children}});
const cell=(column:string,header:boolean,...children:unknown[])=>el("table-cell",{"column-id":column,header},children.length?children:[p()]);
const link=(href:string,newWindow=false)=>inline("link",{"breditor-inline/href":href,"breditor-inline/new-window":newWindow});
const lang=(tag:string)=>f("breditor/text-language",{"breditor/language-tag":tag});

/** A document whose every feature has an exact DOCX form, so export → import is semantically lossless. */
function roundTripFixture():string {
  ids=0;
  return doc(
    el("heading",{level:1,bookmark:"intro"},[t("Title")]),
    el("heading",{level:2},[t("Sub")]),
    el("heading",{level:6},[t("Deep")]),
    el("paragraph",{"block-align":2,"block-indent":1,"line-height-percent":150},[
      t("bold",inline("strong")),t(" "),t("italic",inline("italic")),t(" "),t("under",inline("underline")),t(" "),t("strike",inline("strike")),t(" "),
      t("code",inline("code")),t(" H"),t("2",inline("subscript")),t("O x"),t("2",inline("superscript")),t(" "),
      t("red",inline("text-color",{"breditor-inline/rgb24":0xff0000})),t(" "),t("mark",inline("background-color",{"breditor-inline/rgb24":0xffff00})),t(" "),
      t("big",inline("text-size",{"breditor-inline/pixels":24})),t(" "),t("serif",inline("font-family",{"breditor-inline/family":3})),t(" "),
      t("bonjour",lang("fr-FR")),
    ]),
    p(t("See "),t("example",link("https://example.com/a?b=1")),t(" and "),t("popup",link("https://example.org/",true)),t(" or "),t("the top",link("#intro")),t(".")),
    p(t("line one\nline two\tafter tab")),
    el("paragraph",{"block-direction":2,"block-align":3,"block-indent":2},[t("rtl end")]),
    el("bullet-list",{},[
      el("list-item",{},[p(t("bullet one")),el("ordered-list",{start:3,"list-style":4},[el("list-item",{},[p(t("roman three"))]),el("list-item",{},[p(t("roman four"))])])]),
      el("list-item",{},[p(t("bullet two")),p(t("continuation"))]),
    ]),
    el("ordered-list",{start:1},[el("list-item",{},[p(t("first"))]),el("list-item",{},[p(t("second"))])]),
    el("ordered-list",{start:7,"list-style":3},[el("list-item",{},[p(t("G"))])]),
    el("task-list",{},[el("task-item",{checked:false},[p(t("todo"))]),el("task-item",{checked:true},[p(t("done"))])]),
    el("blockquote",{},[p(t("Quoted")),p(t("Second quoted"))]),
    el("code-block",{},[t("let x = 1;\nreturn x;")]),
    el("horizontal-rule"),
    el("page-break"),
    el("table",{"table-id":"t","columns":[{id:"c1",width:100},{id:"c2",width:200},{id:"c3",width:64}],merges:[
      {id:"m1",lamport:"1",writer:"1",counter:"1",rows:["r1","r2","r3"],columns:["c1","c2","c3"],"first-row":"r2","last-row":"r3","first-column":"c1","last-column":"c1"},
      {id:"m2",lamport:"1",writer:"1",counter:"2",rows:["r1","r2","r3"],columns:["c1","c2","c3"],"first-row":"r1","last-row":"r1","first-column":"c2","last-column":"c3"},
    ],"retracted-merges":[]},[
      el("table-row",{"row-id":"r1"},[cell("c1",true,p(t("H1"))),cell("c2",true,p(t("H2"))),cell("c3",true)]),
      el("table-row",{"row-id":"r2"},[cell("c1",false,p(t("tall"))),cell("c2",false,p(t("b"))),cell("c3",false,p(t("c")))]),
      el("table-row",{"row-id":"r3"},[cell("c1",false),cell("c2",false,p(t("e"))),cell("c3",false,p(t("f")))]),
      p(t("Table caption")),
    ]),
    el("image",{"image-id":"i1","asset-id":"asset-1","asset-generation":"g1","alt-text":"A chart",decorative:false,width:80,height:40,"image-href":"https://example.com/chart"},[p(t("Figure caption"))]),
    el("image",{"image-id":"i2","asset-id":"asset-1","asset-generation":"g1","alt-text":"",decorative:true,width:16,height:8},[]),
    p(t("Ruby "),t("漢字",f("breditor-ruby/ruby",{"breditor-ruby/annotation":"かんじ"})),t(" text")),
    p(t("End")),
  );
}
const hostImages=()=>{const seen:DocxImportImage[]=[];return{seen,image:(image:DocxImportImage)=>{seen.push(image);return{asset:"asset-1",generation:"g1"};}};};
const exportBytes=(source:string)=>{const result=exportDocx(source,{image:()=>PNG});if(!result.ok)throw Error(result.error);return result.value;};
const nativeRoot=(source:string)=>JSON.parse(source).root;

describe("DOCX import round trip",()=>{
  it("imports the DOCX exporter's output back to the same semantic document",async()=>{
    const source=roundTripFixture(),host=hostImages(),staging=stagingOwner();
    const result=await importDocx(staging.owner,exportBytes(source),{image:host.image});
    expect(result.ok,JSON.stringify(result)).toBe(true);
    expect(semantic(rootOf(result)).children).toEqual(semantic(nativeRoot(source)).children);
    expect(result.losses).toEqual([]);
    expect(staging.calls).toBe(1);
    // One host call per distinct media part, with a private copy of the signature-typed bytes.
    expect(host.seen).toHaveLength(1);expect(host.seen[0]).toMatchObject({contentType:"image/png",width:8,height:4});expect(host.seen[0]!.bytes).toEqual(PNG);
  });
  it("round-trips explicit left-to-right and right-to-left paragraphs with indentation",async()=>{
    const source=doc(
      el("paragraph",{"block-direction":1,"block-indent":1},[t("ABC שלום")]),
      el("paragraph",{"block-direction":2,"block-indent":2},[t("שלום ABC")]),
      p(t("Inherit direction")),
    );
    const part=unzip(exportBytes(source)).find(file=>file.name==="word/document.xml")!;
    const xml=parseXml(new TextDecoder().decode(part.data));
    expect(all(xml,"w:bidi").map(node=>node.attributes["w:val"])).toEqual(["0",undefined]);
    expect(all(xml,"w:ind").map(node=>node.attributes)).toEqual([{"w:left":"720"},{"w:right":"1440"}]);
    const result=await importDocx(stagingOwner().owner,exportBytes(source));
    expect(semantic(rootOf(result)).children).toEqual(semantic(nativeRoot(source)).children);
    expect(result.losses).toEqual([]);
  });
  it("keeps inherited RTL direction and direct LTR overrides from Word",async()=>{
    const body=[
      para(run("שלום ABC")),
      para(run("ABC שלום"),'<w:bidi w:val="0"/>'),
      para(run("שלום XYZ"),'<w:bidi w:val="1"/>'),
    ].join("");
    const styles='<w:docDefaults><w:pPrDefault><w:pPr><w:bidi/></w:pPr></w:pPrDefault></w:docDefaults>';
    const result=await importDocx(stagingOwner().owner,docx({body,styles}));
    const expected=doc(
      el("paragraph",{"block-direction":2},[t("שלום ABC")]),
      el("paragraph",{"block-direction":1},[t("ABC שלום")]),
      el("paragraph",{"block-direction":2},[t("שלום XYZ")]),
    );
    expect(semantic(rootOf(result)).children).toEqual(semantic(nativeRoot(expected)).children);
    expect(result.losses).toEqual([]);
  });
  it("reads logical Word RTL indentation and the legacy Breditor left-only inset",async()=>{
    const body=[
      para(run("Logical start"),'<w:bidi/><w:ind w:start="1440"/>'),
      para(run("Physical start"),'<w:bidi/><w:ind w:right="1440"/>'),
      para(run("Legacy inset"),'<w:bidi/><w:ind w:left="1440"/>'),
      para(run("With trailing inset"),'<w:bidi/><w:ind w:right="1440" w:left="720"/>'),
      para(run("Explicit zero start"),'<w:bidi/><w:ind w:right="0" w:left="720"/>'),
    ].join("");
    const result=await importDocx(stagingOwner().owner,docx({body}));
    const rtl=(text:string,withIndent=true)=>el("paragraph",{"block-direction":2,...(withIndent?{"block-indent":2}:{})},[t(text)]);
    const expected=doc(rtl("Logical start"),rtl("Physical start"),rtl("Legacy inset"),rtl("With trailing inset"),rtl("Explicit zero start",false));
    expect(semantic(rootOf(result)).children).toEqual(semantic(nativeRoot(expected)).children);
    expect(result.losses).toEqual([{code:"unsupported-style",count:2,effect:"loss"}]);
  });
  it("reports an out-of-range line height without dropping text or valid layout",async()=>{
    const result=await importDocx(stagingOwner().owner,docx({
      body:para(run("Readable text"),'<w:bidi/><w:spacing w:line="960" w:lineRule="auto"/><w:jc w:val="center"/>'),
    }));
    const expected=doc(el("paragraph",{"block-direction":2,"block-align":2},[t("Readable text")]));
    expect(semantic(rootOf(result)).children).toEqual(semantic(nativeRoot(expected)).children);
    expect(result.losses).toEqual([{code:"unsupported-style",count:1,effect:"loss"}]);
  });
  it("is deterministic across runs, input buffer types and STORE/DEFLATE archives",async()=>{
    const bytes=exportBytes(roundTripFixture()),image=hostImages().image;
    const runs=await Promise.all([bytes,bytes.slice().buffer,new Blob([bytes as Uint8Array<ArrayBuffer>])].map(source=>importDocx(stagingOwner().owner,source,{image})));
    const json=runs.map(r=>r.ok?r.value.structuredJson:r.error);
    expect(new Set(json).size).toBe(1);
    const body=para(run("Same"))+para(run("bytes"),'<w:jc w:val="center"/>');
    const [stored,deflated]=await Promise.all([docx({body,method:0}),docx({body,method:8})].map(b=>importDocx(stagingOwner().owner,b)));
    expect(rootOf(stored!)).toEqual(rootOf(deflated!));
  });
  it("keeps the original conversion for owners without the rich V4 capabilities, reporting each loss",async()=>{
    const result=await importDocx(stagingOwner(false).owner,exportBytes(roundTripFixture()),{image:hostImages().image}),root=rootOf(result);
    const types=root.children.map((c:any)=>c.type.slice(9));
    expect(types).not.toContain("page-break");
    // The table caption stays an ordinary paragraph before the table.
    expect(types.slice(types.indexOf("table")-1,types.indexOf("table")+1)).toEqual(["paragraph","table"]);
    expect(root.children[0].properties["breditor/bookmark"]).toBeUndefined();
    const roman=root.children.find((c:any)=>c.type==="breditor/bullet-list").children[0].children[1];
    expect(roman.properties).toEqual({"breditor/block-id":expect.any(String),"breditor/start":3});
    expect(Object.fromEntries(result.losses.map(l=>[l.code,l.count]))).toEqual({"list-numbering":2,"removed-content":1,"unsafe-link":2,"unsupported-attribute":1,"unsupported-element":1});
  });
  it("drops the exporter's opt-in contents field as generated content and keeps its title",async()=>{
    const source=roundTripFixture(),exported=exportDocx(source,{image:()=>PNG,contents:true});if(!exported.ok)throw Error(exported.error);
    const result=await importDocx(stagingOwner().owner,exported.value,{image:hostImages().image}),children=semantic(rootOf(result)).children;
    expect(children[0]).toEqual({type:"breditor/paragraph",props:{},children:[{text:"Table of contents",formats:[]}]});
    // Hidden `_Toc` bookmarks on listed headings are Word furniture; the user bookmark survives.
    expect(children.slice(1)).toEqual(semantic(nativeRoot(source)).children);
    expect(result.losses).toEqual([{code:"field",count:1,effect:"loss"}]);
  });
  it("maps the exporter's reversed decimal list back to a reversed list",async()=>{
    ids=0;
    const source=doc(el("ordered-list",{start:3,"list-reversed":true},[el("list-item",{},[p(t("three"))]),el("list-item",{},[p(t("two"))]),el("list-item",{},[p(t("one"))])]));
    const list=rootOf(await importDocx(stagingOwner().owner,exportBytes(source))).children[0];
    expect(list.properties).toMatchObject({"breditor/start":3,"breditor/list-reversed":true});expect(list.children).toHaveLength(3);
  });
});

const lossMap=(result:{losses:readonly {code:string;count:number}[]})=>Object.fromEntries(result.losses.map(l=>[l.code,l.count]));
const texts=(node:any):string[]=>node.kind==="text"?[node.text]:node.children.flatMap(texts);

describe("DOCX quote continuations in lists",()=>{
  it.each([false,true])("preserves a standalone indented quote with preceding list quote %s",async withListQuote=>{
    const item=el("list-item",{},[p(t("List item")),...(withListQuote?[el("blockquote",{},[p(t("List quote"))])]:[])]);
    const list=el("ordered-list",{start:1},[item]);
    const quote=el("blockquote",{},[el("paragraph",{"block-indent":1},[t("Independent quote")])]);
    const source=doc(list,quote,p(t("After the quote")));
    const bytes=exportBytes(source);
    const result=await importDocx(stagingOwner().owner,bytes);
    expect(semantic(rootOf(result)).children).toEqual(semantic(nativeRoot(source)).children);
    expect(result.losses).toEqual([]);
    const file=unzip(bytes).find(part=>part.name==="word/styles.xml")!;
    const styles=all(parseXml(new TextDecoder().decode(file.data)),"w:style");
    expect(styles.some(style=>style.attributes["w:styleId"]==="BreditorListQuote0")).toBe(withListQuote);
  });

  it("recovers the outer quote when its authored indent also fits a deeper list item",async()=>{
    const innerQuote=el("blockquote",{},[p(t("Quote belongs to the inner item"))]);
    const inner=el("ordered-list",{start:1},[el("list-item",{},[p(t("Inner item")),innerQuote])]);
    const quote=el("blockquote",{},[el("paragraph",{"block-indent":1},[t("Quote belongs to the outer item")])]);
    const source=doc(el("ordered-list",{start:2},[el("list-item",{},[p(t("Outer item")),inner,quote])]));
    const result=await importDocx(stagingOwner().owner,exportBytes(source));
    expect(semantic(rootOf(result)).children).toEqual(semantic(nativeRoot(source)).children);
    expect(result.losses).toEqual([]);
  });

  function quoteAndTable({quoteLeft,tableLeft,glyph,marked=false}:{quoteLeft:number;tableLeft:number;glyph:string;marked?:boolean}) {
    const numbering=[{id:1,format:"decimal",marker:"%1."},{id:2,format:"bullet",marker:glyph}]
      .map(({id,format,marker})=>`<w:abstractNum w:abstractNumId="${id}">
        <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${marker}"/>
          <w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr>
        </w:lvl></w:abstractNum><w:num w:numId="${id}"><w:abstractNumId w:val="${id}"/></w:num>`).join("");
    const numbered=(text:string,id:number)=>para(run(text),`<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${id}"/></w:numPr>`);
    const quoted=(text:string,left:number)=>para(run(text),`<w:pStyle w:val="${marked?"BreditorListQuote0":"Quote"}"/><w:ind w:left="${left}"/>`);
    const table=`<w:tbl><w:tblPr><w:tblInd w:w="${tableLeft}" w:type="dxa"/></w:tblPr>
      <w:tblGrid><w:gridCol w:w="1800"/></w:tblGrid><w:tr><w:tc>${numbered("Cell bullet",2)}</w:tc></w:tr></w:tbl>`;
    const body=numbered("First item",1)+quoted("Quoted detail",quoteLeft)
      +quoted("Indented detail",quoteLeft+720)+table+numbered("Second item",1)+para(run("After the list"));
    const styles='<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/></w:style>'
      +'<w:style w:type="paragraph" w:styleId="BreditorListQuote0"><w:name w:val="Breditor List Quote 1"/><w:basedOn w:val="Quote"/></w:style>';
    return importDocx(stagingOwner().owner,docx({body,numbering,...(marked?{styles}:{})}));
  }

  it.each(["◦","•"])("keeps the quote and table in the list item with cell glyph %s",async glyph=>{
    const result=await quoteAndTable({quoteLeft:1440,tableLeft:720,glyph,marked:true}),root=rootOf(result);
    const first=root.children[0].children[0],quote=first.children[1],table=first.children[2];
    expect({root:root.children.map((n:any)=>n.type),first:first.children.map((n:any)=>n.type),losses:result.losses}).toEqual({
      root:["breditor/ordered-list","breditor/paragraph"],
      first:["breditor/paragraph","breditor/blockquote","breditor/table"],
      losses:glyph==="◦"?[]:[{code:"list-numbering",count:1,effect:"loss"}],
    });
    expect(texts(quote)).toEqual(["Quoted detail","Indented detail"]);
    expect(quote.properties).toEqual({"breditor/block-id":expect.any(String)});
    expect(quote.children.map((n:any)=>n.properties["breditor/block-indent"])).toEqual([undefined,1]);
    expect(table.children[0].children[0].children[0].type).toBe("breditor/bullet-list");
    expect(texts(table)).toEqual(["Cell bullet"]);
    expect(texts(root.children[0].children[1])).toEqual(["Second item"]);
    expect(texts(root.children[1])).toEqual(["After the list"]);
  });

  it("keeps a standalone quote and zero-indented table outside the preceding list",async()=>{
    const result=await quoteAndTable({quoteLeft:720,tableLeft:0,glyph:"•"}),root=rootOf(result);
    expect(root.children.map((n:any)=>n.type)).toEqual([
      "breditor/ordered-list","breditor/blockquote","breditor/table","breditor/ordered-list","breditor/paragraph",
    ]);
    expect(root.children[3].properties["breditor/start"]).toBe(2);
    expect(root.children[1].children.map((n:any)=>n.properties["breditor/block-indent"])).toEqual([undefined,1]);
    expect(result.losses).toEqual([]);
  });

  it("keeps an older unmarked Word quote at root even when its indent matches a list continuation",async()=>{
    const result=await quoteAndTable({quoteLeft:1440,tableLeft:720,glyph:"◦"}),root=rootOf(result);
    expect(root.children.map((n:any)=>n.type)).toEqual([
      "breditor/ordered-list","breditor/blockquote","breditor/table","breditor/ordered-list","breditor/paragraph",
    ]);
    expect(root.children[1].children.map((n:any)=>n.properties["breditor/block-indent"])).toEqual([1,2]);
    expect(result.losses).toEqual([{code:"list-numbering",count:1,effect:"loss"}]);
  });

  it("reports a marked quote whose indent identifies no open list item",async()=>{
    const result=await quoteAndTable({quoteLeft:720,tableLeft:0,glyph:"•",marked:true}),root=rootOf(result);
    expect(root.children[1].type).toBe("breditor/blockquote");
    expect(result.losses).toEqual([{code:"block-structure",count:1,effect:"loss"}]);
  });

  it("round trips the writer's quote, table and next numbered item in order",async()=>{
    const bullet=el("bullet-list",{},[el("list-item",{},[p(t("Cell bullet"))])]);
    const table=el("table",{"table-id":"t","columns":[{id:"c",width:120}],merges:[],"retracted-merges":[]},[
      el("table-row",{"row-id":"r"},[cell("c",false,bullet)]),
    ]);
    const first=el("list-item",{},[p(t("Third item")),el("blockquote",{},[p(t("Quoted detail"))]),table]);
    const source=doc(el("ordered-list",{start:3},[first,el("list-item",{},[p(t("Fourth item"))])]));
    const result=await importDocx(stagingOwner().owner,exportBytes(source));
    const root=rootOf(result);
    expect(result.losses).toEqual([]);
    expect(root.children).toHaveLength(1);
    expect(root.children[0].properties["breditor/start"]).toBe(3);
    expect(root.children[0].children[0].children.map((n:any)=>n.type)).toEqual([
      "breditor/paragraph","breditor/blockquote","breditor/table",
    ]);
    expect(texts(root)).toEqual(["Third item","Quoted detail","Cell bullet","Fourth item"]);
  });
});
const imageRun=(id:string,descr:string)=>`<w:r><w:drawing><wp:inline><wp:extent cx="95250" cy="95250"/><wp:docPr id="1" name="P" descr="${descr}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:embed="${id}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;

describe("DOCX import policies and losses",()=>{
  const tracked=para(`${run("A")}<w:ins w:id="1" w:author="x">${run("B")}</w:ins><w:del w:id="2" w:author="x"><w:r><w:delText>C</w:delText></w:r></w:del><w:r><w:rPr><w:b/><w:rPrChange w:id="3" w:author="x"><w:rPr><w:i/></w:rPr></w:rPrChange></w:rPr><w:t>D</w:t></w:r>`);
  it("accepts, rejects or refuses tracked changes",async()=>{
    const accept=await importDocx(stagingOwner().owner,docx({body:tracked}));
    expect(rootOf(accept).children[0].children.map((n:any)=>[n.text,n.formats.map((f:any)=>f.type)])).toEqual([["AB",[]],["D",["breditor/strong"]]]);
    expect(lossMap(accept)).toEqual({"tracked-change":3});
    const reject=await importDocx(stagingOwner().owner,docx({body:tracked}),{trackedChanges:"reject"});
    expect(rootOf(reject).children[0].children.map((n:any)=>[n.text,n.formats.map((f:any)=>f.type)])).toEqual([["AC",[]],["D",["breditor-inline/italic"]]]);
    const staging=stagingOwner(),refuse=await importDocx(staging.owner,docx({body:tracked}),{trackedChanges:"refuse"});
    expect(refuse).toMatchObject({ok:false,error:"unsupported-content"});expect(staging.calls).toBe(0);
    // Tracked table rows follow the same policy.
    const rows=`<w:tbl><w:tblGrid><w:gridCol w:w="1500"/></w:tblGrid><w:tr><w:tc>${para(run("keep"))}</w:tc></w:tr><w:tr><w:trPr><w:del w:id="9" w:author="x"/></w:trPr><w:tc>${para(run("gone"))}</w:tc></w:tr></w:tbl>`;
    expect(texts(rootOf(await importDocx(stagingOwner().owner,docx({body:rows}))))).toEqual(["keep"]);
    expect(texts(rootOf(await importDocx(stagingOwner().owner,docx({body:rows}),{trackedChanges:"reject"})))).toEqual(["keep","gone"]);
  });
  it("hands images to the host once per part and keeps alt text when it cannot",async()=>{
    const body=para(imageRun("rIdA","First"))+para(imageRun("rIdA","Again"))+para(imageRun("rIdE","Vector"))+para(imageRun("rIdMissing","Gone"));
    const parts={body,rels:[["rIdA","image","media/a.png"],["rIdE","image","media/e.emf"],["rIdMissing","image","media/none.png"]] as const,media:{"a.png":PNG,"e.emf":utf8("\u0001\u0000\u0000\u0000 EMF")}};
    const calls:DocxImportImage[]=[];
    const hosted=await importDocx(stagingOwner().owner,docx(parts),{image(image){calls.push(image);return{asset:"stored",generation:"1"};}});
    expect(calls).toHaveLength(1);
    expect(rootOf(hosted).children.map((c:any)=>[c.type.slice(9),c.properties["breditor/alt-text"]??texts(c).join("")])).toEqual([["image","First"],["image","Again"],["paragraph","Vector"],["paragraph","Gone"]]);
    expect(lossMap(hosted)).toEqual({"image-format":1,"image-reference":1});
    // No host callback: no image bytes are read (so no format check) and every image keeps its alt text.
    const none=await importDocx(stagingOwner().owner,docx(parts));
    expect(rootOf(none).children.map((c:any)=>texts(c).join(""))).toEqual(["First","Again","Vector","Gone"]);
    expect(lossMap(none)).toEqual({"image-reference":4});
    expect(lossMap(await importDocx(stagingOwner().owner,docx(parts),{image:()=>undefined}))).toEqual({"image-format":1,"image-reference":3});
    for(const image of [()=>{throw Error("x");},()=>({asset:1}),()=>"asset",async()=>{throw Error("x");}] as const)
      expect(await importDocx(stagingOwner().owner,docx(parts),{image:image as never})).toMatchObject({ok:false,error:"asset-policy"});
  });
  it("applies the shared safe-URL policy and reports dangling internal links",async()=>{
    const body=para(`<w:hyperlink r:id="rIdJs"><w:r><w:t>script</w:t></w:r></w:hyperlink><w:hyperlink r:id="rIdRel"><w:r><w:t>relative</w:t></w:r></w:hyperlink><w:hyperlink w:anchor="nowhere"><w:r><w:t>dangling</w:t></w:r></w:hyperlink><w:hyperlink r:id="rIdOk" w:tgtFrame="_blank"><w:r><w:t>ok</w:t></w:r></w:hyperlink>`);
    const result=await importDocx(stagingOwner().owner,docx({body,rels:[["rIdJs","hyperlink","javascript:alert(1)",true],["rIdRel","hyperlink","other.docx",true],["rIdOk","hyperlink","HTTPS://Example.COM/x",true]]}));
    const runs=rootOf(result).children[0].children;
    expect(runs.map((n:any)=>[n.text,n.formats.map((f:any)=>f.properties["breditor-inline/href"])])).toEqual([["scriptrelativedangling",[]],["ok",["https://example.com/x"]]]);
    expect(runs[1].formats[0].properties["breditor-inline/new-window"]).toBe(true);
    expect(lossMap(result)).toEqual({"unsafe-link":3});
  });
  it("maps headings from outline levels, breaks, tabs, symbols and hidden text",async()=>{
    const styles='<w:style w:type="paragraph" w:styleId="Custom"><w:name w:val="My Section"/><w:pPr><w:outlineLvl w:val="2"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Heading8"><w:name w:val="heading 8"/></w:style>';
    const body=para(run("Outline"),'<w:pStyle w:val="Custom"/>')+para(run("Eight"),'<w:pStyle w:val="Heading8"/>')
      +para(`${run("a")}<w:r><w:br/><w:t>b</w:t><w:tab/><w:t>c</w:t><w:noBreakHyphen/><w:sym w:font="Arial" w:char="00A9"/><w:sym w:font="Wingdings" w:char="F0E0"/></w:r>${run("hidden","<w:vanish/>")}`);
    const result=await importDocx(stagingOwner().owner,docx({body,styles})),root=rootOf(result);
    expect(root.children.map((c:any)=>[c.type.slice(9),c.properties["breditor/level"]??null,texts(c).join("")])).toEqual([["heading",3,"Outline"],["heading",6,"Eight"],["paragraph",null,"a\nb\tc‑©"]]);
    expect(lossMap(result)).toEqual({"removed-content":1,"style-approximation":1,"unsupported-element":1});
  });
  it("reports comments, notes, unknown elements, math and section layout",async()=>{
    const body=para(`<w:commentRangeStart w:id="5"/>${run("x")}<w:commentRangeEnd w:id="5"/><w:r><w:commentReference w:id="5"/></w:r><w:r><w:endnoteReference w:id="2"/></w:r><m:oMath><m:r><m:t>a+b</m:t></m:r></m:oMath><w:r><w:object/></w:r>`,'<w:sectPr><w:cols w:num="2"/></w:sectPr>')+para(run("y"));
    const result=await importDocx(stagingOwner().owner,docx({body}));
    expect(texts(rootOf(result))).toEqual(["xa+b","y"]);
    expect(lossMap(result)).toEqual({comment:1,note:1,"page-layout":2,"unsupported-element":2});
  });
});

describe("DOCX import nested tables",()=>{
  const tc=(content:string,tcPr="")=>`<w:tc>${tcPr?`<w:tcPr>${tcPr}</w:tcPr>`:""}${content}</w:tc>`;
  const tbl=(rows:string[][],cols:number)=>`<w:tbl><w:tblGrid>${"<w:gridCol w:w=\"1500\"/>".repeat(cols)}</w:tblGrid>${rows.map(r=>`<w:tr>${r.join("")}</w:tr>`).join("")}</w:tbl>`;
  const P=(text:string)=>para(run(text));
  const cellBlocks=(cell:any)=>cell.children.map((b:any)=>[b.type.slice(9),texts(b).join("")]);
  const nested=(text:string)=>tbl([[tc(P(`${text}1`)),tc(P(`${text}2`))],[tc(P(`${text}3`)),tc(P(`${text}4`))]],2);
  it("flattens a table inside a cell into the cell's blocks in row-major order",async()=>{
    const staging=stagingOwner();
    const result=await importDocx(staging.owner,docx({body:tbl([[tc(P("before")+nested("i")+P("after")),tc(P("plain"))]],2)}));
    const table=rootOf(result).children[0];
    expect(table.type).toBe("breditor/table");
    expect(cellBlocks(table.children[0].children[0])).toEqual([["paragraph","before"],["paragraph","i1"],["paragraph","i2"],["paragraph","i3"],["paragraph","i4"],["paragraph","after"]]);
    expect(cellBlocks(table.children[0].children[1])).toEqual([["paragraph","plain"]]);
    expect(lossMap(result)).toEqual({"nested-table":1});expect(staging.calls).toBe(1);
  });
  it("flattens recursively, reporting each flattened table",async()=>{
    const level3=nested("c"),level2=tbl([[tc(P("b1")+level3),tc(P("b2"))]],2);
    const result=await importDocx(stagingOwner().owner,docx({body:tbl([[tc(level2)]],1)}));
    const root=rootOf(result);
    expect(root.children.map((c:any)=>c.type)).toEqual(["breditor/table"]);
    expect(texts(root)).toEqual(["b1","c1","c2","c3","c4","b2"]);
    expect(JSON.stringify(root.children[0].children[0].children[0].children)).not.toContain("breditor/table");
    expect(lossMap(result)).toEqual({"nested-table":2});
  });
  it("flattens a nested table inside a merged outer cell and inside merged inner cells",async()=>{
    // Outer: a 2×2 cell merged across both columns and rows; the inner table has a vertical merge.
    const inner=tbl([[tc(P("m"),'<w:vMerge w:val="restart"/>'),tc(P("x"))],[tc(para(""),"<w:vMerge/>"),tc(P("y"))]],2);
    const body=tbl([[tc(P("top")+inner,'<w:gridSpan w:val="2"/><w:vMerge w:val="restart"/>')],[tc(para(""),'<w:gridSpan w:val="2"/><w:vMerge/>')],[tc(P("a")),tc(P("b"))]],2);
    const result=await importDocx(stagingOwner().owner,docx({body}));
    const table=rootOf(result).children[0];
    expect(semantic(table).props["breditor/merges"]).toEqual([[0,1,0,1]]);
    expect(cellBlocks(table.children[0].children[0])).toEqual([["paragraph","top"],["paragraph","m"],["paragraph","x"],["paragraph","y"]]);
    expect(lossMap(result)).toEqual({"nested-table":1});
  });
  it("bounds nesting depth",async()=>{
    let body=P("core");for(let i=0;i<60;i++)body=tbl([[tc(body)]],1);
    expect(await importDocx(stagingOwner().owner,docx({body}))).toMatchObject({ok:false,error:"resource-limit"});
  });
});

describe("DOCX import table caption placement",()=>{
  const styles='<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/></w:style>';
  const tbl=(text:string)=>`<w:tbl><w:tblGrid><w:gridCol w:w="1500"/></w:tblGrid><w:tr><w:tc>${para(run(text))}</w:tc></w:tr></w:tbl>`;
  const cap=(text:string)=>para(run(text),'<w:pStyle w:val="Caption"/>');
  // Each root block as [type, caption text or own text]; a table's caption is its trailing paragraph.
  const outline=(root:any)=>root.children.map((b:any)=>{
    const last=b.children.at(-1);
    return b.type==="breditor/table"?["table",texts(b.children[0]).join(""),last.type==="breditor/paragraph"?texts(last).join(""):null]:[b.type.slice(9),texts(b).join("")];
  });
  const load=async(body:string,capable=true)=>importDocx(stagingOwner(capable).owner,docx({body,styles}));
  it("keeps a Caption paragraph below a table as the V4 table caption (Breditor lays it out below), silently",async()=>{
    const result=await load(tbl("A")+cap("Below")+para(run("After")));
    expect(outline(rootOf(result))).toEqual([["table","A","Below"],["paragraph","After"]]);
    expect(result.losses).toEqual([]);
  });
  it("keeps the caption-above convention and gives a caption between two tables to the next one",async()=>{
    expect(outline(rootOf(await load(cap("Above")+tbl("A"))))).toEqual([["table","A","Above"]]);
    expect(outline(rootOf(await load(tbl("A")+cap("Between")+tbl("B"))))).toEqual([["table","A",null],["table","B","Between"]]);
    // A table holds one caption: a second Caption paragraph below it stays flow.
    expect(outline(rootOf(await load(cap("Above")+tbl("A")+cap("Second"))))).toEqual([["table","A","Above"],["paragraph","Second"]]);
  });
  it("never takes a caption below a table when it may label what follows",async()=>{
    // Caption above an image right after an uncaptioned table.
    const figure=await importDocx(stagingOwner().owner,docx({body:tbl("A")+cap("Figure 1")+para(imageRun("rIdA","pic")),styles,rels:[["rIdA","image","media/a.png"]],media:{"a.png":PNG}}),{image:()=>({asset:"a",generation:"1"})});
    expect(outline(rootOf(figure)).slice(0,2)).toEqual([["table","A",null],["paragraph","Figure 1"]]);
    expect(rootOf(figure).children[2].type).toBe("breditor/image");
    // Caption above a table, separated by an empty spacer or a page break: the next table's caption
    // is not stolen by the previous one (it stays flow, as before this rule).
    for(const between of [para(""),para('<w:r><w:br w:type="page"/></w:r>')]){
      const blocks=outline(rootOf(await load(tbl("A")+cap("Table 2")+between+tbl("B"))));
      expect(blocks[0]).toEqual(["table","A",null]);expect(blocks[1]).toEqual(["paragraph","Table 2"]);expect(blocks.at(-1)).toEqual(["table","B",null]);
    }
    // At the end of the body, a caption below the last table is taken.
    expect(outline(rootOf(await load(tbl("A")+cap("End"))))).toEqual([["table","A","End"]]);
  });
  it("round trips an uncaptioned table followed by a captioned image whose bytes are missing",async()=>{
    ids=0;
    const source=doc(el("table",{"table-id":"t",columns:[{id:"c1",width:120}],merges:[],"retracted-merges":[]},[el("table-row",{"row-id":"r1"},[cell("c1",false,p(t("A")))])]),
      el("image",{"image-id":"i1","asset-id":"a","asset-generation":"1","alt-text":"",decorative:true},[p(t("Image caption"))]));
    const exported=exportDocx(source,{image:()=>undefined});if(!exported.ok)throw Error(exported.error);
    const blocks=outline(rootOf(await importDocx(stagingOwner().owner,exported.value)));
    expect(blocks[0]).toEqual(["table","A",null]);
    expect(blocks.some((b:unknown[])=>b[0]==="paragraph"&&b[1]==="Image caption")).toBe(true);
  });
  it("keeps the original flow paragraph for owners without table captions",async()=>{
    expect(outline(rootOf(await load(tbl("A")+cap("Below"),false)))).toEqual([["table","A",null],["paragraph","Below"]]);
  });
});

describe("DOCX import refusals and bounds",()=>{
  const fail=async(source:Uint8Array,error:string,owner=stagingOwner())=>{const result=await importDocx(owner.owner,source);expect(result).toMatchObject({ok:false,error});expect(owner.calls).toBe(0);};
  it("refuses non-DOCX input and DTDs before native admission",async()=>{
    await fail(utf8("not a zip"),"invalid-source");
    await fail(buildZip([{name:"a.txt",data:utf8("x")}]),"invalid-source");
    const replaced=buildZip([{name:"[Content_Types].xml",data:utf8('<?xml version="1.0"?><!DOCTYPE t [<!ENTITY x SYSTEM "file:///etc/passwd">]><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')}]);
    await fail(replaced,"unsupported-content");
  });
  it("refuses a strict-namespace main part",async()=>{
    // Rebuild with the strict WordprocessingML namespace on the root element.
    const strict=buildZip([
      {name:"[Content_Types].xml",data:utf8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')},
      {name:"_rels/.rels",data:utf8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')},
      {name:"word/document.xml",data:utf8('<w:document xmlns:w="http://purl.oclc.org/ooxml/wordprocessingml/main"><w:body/></w:document>')},
    ]);
    await fail(strict,"unsupported-content");
  });
  it("reports native admission failures and invalid options",async()=>{
    const bytes=docx({body:para(run("x"))});
    const throwing=stagingOwner();throwing.owner.admitClipboardRoot=()=>{throw Error("rejected");};
    expect(await importDocx(throwing.owner,bytes)).toMatchObject({ok:false,error:"native-admission"});
    expect(await importDocx({},bytes)).toMatchObject({ok:false,error:"native-admission"});
    expect(await importDocx(stagingOwner().owner,bytes,{trackedChanges:"keep" as never})).toMatchObject({ok:false,error:"invalid-source"});
    expect(await importDocx(stagingOwner().owner,bytes,{other:true} as never)).toMatchObject({ok:false,error:"invalid-source"});
    expect(await importDocx(stagingOwner().owner,"bytes" as never)).toMatchObject({ok:false,error:"invalid-source"});
  });
  it("applies the interchange table and output bounds",async()=>{
    const rows=Array.from({length:257},()=>`<w:tr><w:tc>${para(run("r"))}</w:tc></w:tr>`).join("");
    await fail(docx({body:`<w:tbl><w:tblGrid><w:gridCol w:w="1500"/></w:tblGrid>${rows}</w:tbl>`}),"resource-limit");
    await fail(docx({body:para(run("p")).repeat(9000)}),"resource-limit");
    expect(docxImportLimits).toMatchObject({images:256,imageBytes:10*1024*1024,entries:4096});
  });
});

describe("DOCX import entry isolation",()=>{
  const graph=(entry:string)=>{
    const seen=new Set<string>(),visit=(path:string)=>{if(seen.has(path))return;seen.add(path);const source=readFileSync(new URL(`../src/${path}`,import.meta.url),"utf8");
      for(const m of source.matchAll(/^import\s[^;]*?from\s*"([^"]+)"/gm)){const spec=m[1]!;if(!spec.startsWith(".")){seen.add(`package:${spec}`);continue;}const dir=path.includes("/")?path.slice(0,path.lastIndexOf("/")+1):"";visit(new URL(spec.replace(/\.js$/,".ts"),`file:///${dir}`).pathname.slice(1));}};
    visit(entry);return[...seen].sort();
  };
  it("imports neither the HTML/Markdown parser graph nor the DOCX writer",()=>{
    expect(graph("docx_import.ts")).toEqual(["bookmark.ts","budget.ts","bullet_markers.ts","docx/image.ts","docx/quote_style.ts","docx/zip.ts","docx_import.ts","docx_import/convert.ts","docx_import/heading_references.ts","docx_import/package.ts","docx_import/styles.ts","docx_import/xml.ts","docx_import/zip.ts","font_names.ts","footnote.ts","heading_cross_references.ts","html_comment.ts","image_link_href.ts","language_tag.ts","layout_table.ts","notes.ts","ruby.ts","safe_link_href.ts","safe_url.ts","table_presentation.ts","templates.ts","types.ts","value_policy.ts","wire.ts"]);
    // And no other entry reaches the importer.
    for(const entry of ["index.ts","docx.ts","epub.ts","xml.ts"])expect(graph(entry).some(path=>path.startsWith("docx_import")),entry).toBe(false);
    const manifest=JSON.parse(readFileSync(new URL("../package.json",import.meta.url),"utf8"));
    expect(manifest.exports["./docx-import"]).toEqual({types:"./dist/docx_import.d.ts",import:"./dist/docx_import.js"});
  });
});

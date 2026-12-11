import {describe,it,expect} from "vitest";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {exportDocx} from "../src/docx.js";
import {unzip} from "./docx_support.js";

/** Rich V6 inline editable exceptions are permission anchors, not content: every export omits them. */
const owner:InterchangeOwner={supportsClipboardInterchange:()=>true,
 admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
 validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
const range={type:"breditor/editable-range",properties:{"breditor/range-id":"r1"}};
const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:[
 {kind:"text",text:"Dear ",formats:[]},{kind:"text",text:"name",formats:[range]},{kind:"text",text:", welcome.",formats:[]}]}]};
const clipboard=JSON.stringify({kind:"flow",document:{root}});

describe("rich V6 editable ranges in interchange",()=>{
 it("formatting across the span's edge exports as one run",()=>{
  const strong={type:"breditor/strong",properties:{}},merged={...root,children:[{...root.children[0],children:[{kind:"text",text:"Dear ",formats:[strong]},{kind:"text",text:"name",formats:[range,strong]},{kind:"text",text:" x",formats:[]}]}]};
  const html=createRichInterchange(owner).exportHtml(JSON.stringify({kind:"flow",document:{root:merged}}));
  if(!html.ok)throw Error("export");
  expect(html.value).toContain("<strong>Dear name</strong> x");expect(html.losses).toEqual([]);
 });
 it("HTML, Markdown and DOCX omit the mark without a loss",()=>{
  const io=createRichInterchange(owner),html=io.exportHtml(clipboard),markdown=io.exportMarkdown(clipboard);
  if(!html.ok||!markdown.ok)throw Error("export");
  expect(html.value).toMatch(/>Dear name, welcome\.<\/p>$/u);expect(html.losses).toEqual([]);
  expect(markdown.value).toBe("Dear name, welcome\\.");expect(markdown.losses).toEqual([]);
  const word=exportDocx(JSON.stringify({format:"breditor/document",formatVersion:2,root}));
  if(!word.ok)throw Error(word.error);
  const document=new TextDecoder().decode(unzip(word.value).find(file=>file.name==="word/document.xml")!.data);
  expect(document).toContain("name");expect(word.losses).toEqual([]);
 });
});

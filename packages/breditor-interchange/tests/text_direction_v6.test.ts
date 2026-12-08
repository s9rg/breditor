import {describe,it,expect} from "vitest";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {exportDocx} from "../src/docx.js";
import {importDocx} from "../src/docx_import.js";
import {unzip} from "./docx_support.js";
import {rootOf,stagingOwner} from "./docx_import_support.js";

/** Rich V6 explicit run direction (docs/RICH_LANGUAGE_V6.md slice 7) through HTML and DOCX. Parser-unit staging
 * owners: V6 (`supportsTextDirection`) and V5; native admission is covered by the Rust tests. */
function owner(direction:boolean):InterchangeOwner{
 return {supportsClipboardInterchange:()=>true,supportsTextLanguage:()=>true,...(direction?{supportsTextDirection:()=>true}:{}),
  admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
  validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J=any;
const dir=(code:1|2)=>({type:"breditor/text-direction",properties:{"breditor/direction":code}});
const lang=(tag:string)=>({type:"breditor/text-language",properties:{"breditor/language-tag":tag}});
const run=(text:string,formats:J[]=[])=>({kind:"text",text,formats});
const paragraph=(runs:J[])=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:runs});
const doc=(runs:J[])=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children:[paragraph(runs)]});
const clipboard=(runs:J[])=>JSON.stringify({kind:"flow",document:{root:doc(runs)}});
const codes=(r:{losses:readonly {code:string;count:number}[]})=>Object.fromEntries(r.losses.map(l=>[l.code,l.count]));
const runsOf=(root:J)=>root.children[0].children.map((r:J)=>[r.text,r.formats.map((f:J)=>f.type==="breditor/text-direction"?`dir:${f.properties["breditor/direction"]}`:f.type==="breditor/text-language"?`lang:${f.properties["breditor/language-tag"]}`:f.type).sort().join(" ")]);
const mixed=[run("plain ",[dir(2)]),run("arabic ",[lang("ar"),dir(1)]),run("french",[lang("fr")])];

describe("rich V6 explicit run direction: HTML",()=>{
 it("exports dir in place of the derived one and a V6 owner re-imports the same runs",()=>{
  const html=createRichInterchange(owner(true)).exportHtml(clipboard(mixed));
  if(!html.ok)throw Error(html.error);
  expect(html.value).toContain('<span dir="rtl">plain </span>');
  expect(html.value).toContain('<span lang="ar" dir="ltr">arabic </span>');
  expect(html.value).toContain('<span lang="fr" dir="ltr">french</span>');
  const back=createRichInterchange(owner(true)).importHtml(html.value);
  expect(codes(back)).toEqual({});
  expect(runsOf(rootOf(back))).toEqual([["plain ","dir:2"],["arabic ","dir:1 lang:ar"],["french","lang:fr"]]);
 });
 it("a V6 owner stores an inline dir without its own language; a restated derived dir stays language-only",()=>{
  const back=createRichInterchange(owner(true)).importHtml('<p>a <span dir="RTL">b</span> <bdo dir="ltr">c</bdo> <span lang="he" dir="rtl">d</span> <span dir="auto">e</span></p>');
  expect(runsOf(rootOf(back))).toEqual([["a ",""],["b","dir:2"],[" ",""],["c","dir:1"],[" ",""],["d","lang:he"],[" e",""]]);
 });
 it("V5 keeps ignoring an inline dir and reports a conflicting one",()=>{
  const html='<p><span dir="rtl">x</span><span lang="ar" dir="ltr">y</span></p>';
  const back=createRichInterchange(owner(false)).importHtml(html);
  expect(runsOf(rootOf(back))).toEqual([["x",""],["y","lang:ar"]]);
  expect(codes(back)).toMatchObject({"unsupported-attribute":1});
 });
});

describe("rich V6 explicit run direction: DOCX",()=>{
 it("writes w:rtl (explicitly off for ltr) in schema order and a V6 owner imports it back",async()=>{
  const word=exportDocx(JSON.stringify({format:"breditor/document",formatVersion:2,root:doc(mixed)}));
  if(!word.ok)throw Error(word.error);
  const xml=new TextDecoder().decode(new Map(unzip(word.value).map(file=>[file.name,file.data])).get("word/document.xml"));
  expect(xml).toContain("<w:rPr><w:rtl/></w:rPr>");
  expect(xml).toContain('<w:rPr><w:rtl w:val="0"/><w:lang w:val="ar"/></w:rPr>');
  const staged=stagingOwner();(staged.owner as {supportsTextDirection?:()=>boolean}).supportsTextDirection=()=>true;
  const back=await importDocx(staged.owner,word.value);
  expect(runsOf(rootOf(back))).toEqual([["plain ","dir:2"],["arabic ","dir:1 lang:ar"],["french","lang:fr"]]);
  // Word's usual w:rtl on an Arabic run only restates its language's direction, so it stays language-only.
  const arabic=exportDocx(JSON.stringify({format:"breditor/document",formatVersion:2,root:doc([run("عربي",[lang("ar"),dir(2)])])}));
  if(!arabic.ok)throw Error(arabic.error);
  expect(runsOf(rootOf(await importDocx(staged.owner,arabic.value)))).toEqual([["عربي","lang:ar"]]);
  // An older owner ignores w:rtl, as before.
  const old=await importDocx(stagingOwner().owner,word.value);
  expect(runsOf(rootOf(old))).toEqual([["plain ",""],["arabic ","lang:ar"],["french","lang:fr"]]);
 });
});

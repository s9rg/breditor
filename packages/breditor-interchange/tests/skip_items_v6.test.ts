import {describe,it,expect} from "vitest";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {exportDocx} from "../src/docx.js";
import {importDocx} from "../src/docx_import.js";
import {rootOf,stagingOwner} from "./docx_import_support.js";

/** Rich V6 skip-level list items through HTML, Markdown and DOCX. Parser-unit staging owners: V6
 * (`supportsSkipItems`) and an older owner; native admission is covered by the Rust tests. */
function owner(skip:boolean):InterchangeOwner{
 return {supportsClipboardInterchange:()=>true,supportsListNumbering:()=>true,...(skip?{supportsSkipItems:()=>true}:{}),
  admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
  validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}};
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J=any;
const run=(text:string)=>({kind:"text",text,formats:[]});
const el=(type:string,id:string,children:J[],extra:Record<string,unknown>={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children});
const item=(id:string)=>el("list-item",id,[el("paragraph",`${id}-p`,[run(id)])]);
const skipped={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},
 children:[el("ordered-list","num",[el("list-item","s",[el("ordered-list","deep",[item("a")],{"breditor/start":1})]),item("b")],{"breditor/start":1})]};
const clipboard=JSON.stringify({kind:"flow",document:{root:skipped}});
const codes=(r:{losses:readonly {code:string;count:number}[]})=>Object.fromEntries(r.losses.map(l=>[l.code,l.count]));
/** Identity-free shape: list kinds, items as `skip`, or their text. */
function shape(node:J):J{
 if(node.type==="breditor/list-item"){const only=node.children.length===1?node.children[0]:undefined;if(only&&/list$/u.test(only.type))return {skip:shape(only)};return node.children.map((c:J)=>c.type==="breditor/paragraph"?c.children.map((r:J)=>r.text).join(""):shape(c));}
 return {type:node.type.slice(9),items:node.children.map(shape)};
}

describe("rich V6 skip items: HTML and Markdown",()=>{
 it("exports a marker-free <li> and re-imports a skip item into V6; older owners add an empty head",()=>{
  const html=createRichInterchange(owner(true)).exportHtml(clipboard);
  if(!html.ok)throw Error(html.error);
  expect(html.value).toMatch(/^<ol start="1"><li style="list-style-type:none"><ol start="1"><li>/u);
  const back=createRichInterchange(owner(true)).importHtml(html.value);
  expect(codes(back)).toEqual({});
  expect(rootOf(back).children.map(shape)).toEqual([{type:"ordered-list",items:[{skip:{type:"ordered-list",items:[["a"]]}},["b"]]}]);
  const old=createRichInterchange(owner(false)).importHtml(html.value);
  expect(rootOf(old).children.map(shape)).toEqual([{type:"ordered-list",items:[["",{type:"ordered-list",items:[["a"]]}],["b"]]}]);
  // A plain <li> holding only a list still draws its marker: it keeps an empty head.
  expect(rootOf(createRichInterchange(owner(true)).importHtml("<ul><li><ul><li>a</li></ul></li></ul>")).children.map(shape)).toEqual([{type:"bullet-list",items:[["",{type:"bullet-list",items:[["a"]]}]]}]);
  // A list placed directly in a list before any item (Google Docs, Cocoa) is a skip item too.
  const direct=createRichInterchange(owner(true)).importHtml("<ul><ul><li>a</li></ul><li>b</li></ul>");
  expect(codes(direct)).toEqual({});
  expect(rootOf(direct).children.map(shape)).toEqual([{type:"bullet-list",items:[{skip:{type:"bullet-list",items:[["a"]]}},["b"]]}]);
 });
 it("keeps HTML in Markdown with a markdown-feature notice",()=>{
  const markdown=createRichInterchange(owner(true)).exportMarkdown(clipboard);
  if(!markdown.ok)throw Error(markdown.error);
  expect(markdown.value.startsWith("<ol")).toBe(true);
  expect(codes(markdown)).toMatchObject({"markdown-feature":1});
 });
});

describe("rich V6 skip items: DOCX",()=>{
 it("writes no paragraph for the skip item (the w:ilvl jumps) and imports the jump back as a skip item",async()=>{
  const word=exportDocx(JSON.stringify({format:"breditor/document",formatVersion:2,root:skipped}));
  if(!word.ok)throw Error(word.error);
  // The later sibling of an ordered skip item is renumbered by Word.
  expect(codes(word)).toMatchObject({"list-numbering":1});
  const staged=stagingOwner();(staged.owner as {supportsSkipItems?:()=>boolean}).supportsSkipItems=()=>true;
  const back=await importDocx(staged.owner,word.value);
  expect(rootOf(back).children.map(shape)[0]).toEqual({type:"ordered-list",items:[{skip:{type:"ordered-list",items:[["a"]]}}]});
  // A later shallower bullet paragraph of the same Word list continues the skip wrapper's list.
  const bullets=exportDocx(JSON.stringify({format:"breditor/document",formatVersion:2,root:{...skipped,children:[el("bullet-list","bul",[el("list-item","s",[el("bullet-list","deep",[item("a")])]),item("b")])]}}));
  if(!bullets.ok)throw Error(bullets.error);
  expect(rootOf(await importDocx(staged.owner,bullets.value)).children.map(shape)).toEqual([{type:"bullet-list",items:[{skip:{type:"bullet-list",items:[["a"]]}},["b"]]}]);
  const old=await importDocx(stagingOwner().owner,word.value);
  expect(codes(old)).toMatchObject({"block-structure":1});
 });
});

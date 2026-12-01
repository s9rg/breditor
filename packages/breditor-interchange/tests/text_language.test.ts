import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
import {canonicalLanguageTagV1,languageTagDirectionV1} from "../src/language_tag.js";
/** Parser-unit staging owner. Real native V4 admission is covered by the rich-browser Playwright spec. */
function staging(language:boolean){
 const owner:InterchangeOwner={supportsClipboardInterchange:()=>true,admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};},...(language?{supportsTextLanguage:()=>true}:{})};
 return createRichInterchange(owner);
}
type Result=ReturnType<ReturnType<typeof staging>["importHtml"]>;
function json(value:Result):string{if(!value.ok)throw Error(value.error);return value.value.structuredJson;}
function runs(value:Result):{text:string;lang:string|undefined}[]{
 const out:{text:string;lang:string|undefined}[]=[];
 const walk=(node:any)=>{if(node.kind==="text")out.push({text:node.text,lang:node.formats.find((f:any)=>f.type==="breditor/text-language")?.properties["breditor/language-tag"]});else node.children.forEach(walk);};
 walk(JSON.parse(json(value)).document.root);return out;
}
/** Inline direction policy table; the same table is in packages/breditor-browser/src/language_tag.test.ts. */
const languageDirectionTable:readonly [unknown,"ltr"|"rtl"|"auto"|null][]=[["ar","rtl"],["ar-EG","rtl"],["he","rtl"],["fa-IR","rtl"],["ur","rtl"],["yi","rtl"],["ckb","rtl"],["dv","rtl"],["arb","rtl"],["pes","rtl"],["hbo","rtl"],["rhg","auto"],["rhg-Rohg","rtl"],["rhg-Latn","ltr"],["rhg-MM","auto"],
 ["az-Arab","rtl"],["pa-Arab-PK","rtl"],["und-Hebr","rtl"],["syr-Syrc","rtl"],["und-Gara","rtl"],["und-Phlv","rtl"],["sr-Cyrl","ltr"],["ar-Latn","ltr"],["uz-Latn-UZ","ltr"],["en-Abcd","auto"],
 ["en","ltr"],["fr-CA","ltr"],["zh-Hant-TW","ltr"],["sr","ltr"],["de-CH-1996","ltr"],["pa","auto"],["pa-PK","rtl"],["pa-IN","ltr"],["az-IR","rtl"],["ku","auto"],["ku-TR","ltr"],["ug","auto"],
 ["ug-CN","rtl"],["tg","ltr"],["tg-TJ","ltr"],["tg-PK","rtl"],["tk","ltr"],["tk-TM","ltr"],["tk-AF","rtl"],["tk-IR","rtl"],["tk-Latn-AF","ltr"],["sd","auto"],["ks","auto"],["ms","auto"],["und","auto"],["qya","auto"],["ar-Zyyy","rtl"],["en-Zxxx","ltr"],["he-Qaaa","rtl"],["ar-1996","rtl"],["AR",null],["fr-ca",null],["x-none",null],["",null],[7,null]];
const codes=(r:{readonly losses:readonly {readonly code:string;readonly count:number}[]})=>Object.fromEntries(r.losses.map(l=>[l.code,l.count]));
const doc=(children:unknown[])=>JSON.stringify({kind:"flow",document:{root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children}}});
const para=(runs:unknown[])=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:runs});
const lang=(text:string,tag:string,extra:unknown[]=[])=>({kind:"text",text,formats:[...extra,{type:"breditor/text-language",properties:{"breditor/language-tag":tag}}]});

describe("candidate rich V4 text-language interchange",()=>{
 it("keeps the browser/Rust tag grammar (same table as Rust text_language.rs and the browser copy)",()=>{
  const table:readonly [string,string|null][]=[["en","en"],["EN","en"],["fr-ca","fr-CA"],["zh-hant-tw","zh-Hant-TW"],["es-419","es-419"],["de-CH-1996","de-CH-1996"],["sl-ROZAJ-BISKE","sl-rozaj-biske"],["art-lojban","art-lojban"],["abcdefgh-Abcd-123-abcde-abcdf-abcdg","abcdefgh-Abcd-123-abcde-abcdf-abcdg"],
   ["",null],["en_US",null],["x-private",null],["en-x-foo",null],["i-klingon",null],["zh-yue",null],["en-US-US",null],["de-1996-1996",null],["abcdefgh-Abcd-123-abcde-abcdf-abcdgh",null],["en--US",null],["abcd",null]];
  for(const [value,canonical] of table)expect(canonicalLanguageTagV1(value)).toBe(canonical);
 });
 it("maps inline lang and xml:lang to canonical tags for V4 owners",()=>{
  const value=staging(true).importHtml('<p>Hi <span lang="FR-ca">bonjour</span> <i xml:lang="de">Tag</i></p>');
  expect(runs(value)).toEqual([{text:"Hi ",lang:undefined},{text:"bonjour",lang:"fr-CA"},{text:" ",lang:undefined},{text:"Tag",lang:"de"}]);
  expect(value.losses).toEqual([]);
 });
 it("applies block-level and inherited lang to the block's runs, and lang=\"\" clears it",()=>{
  const value=staging(true).importHtml('<div lang="en-GB"><p>One <span lang="">two</span></p><p lang="ja">三</p><ul><li>item</li></ul></div>');
  expect(runs(value)).toEqual([{text:"One ",lang:"en-GB"},{text:"two",lang:undefined},{text:"三",lang:"ja"},{text:"item",lang:"en-GB"}]);
  expect(value.losses).toEqual([]);
 });
 it("reports malformed, private-use and extension tags and drops the inherited value",()=>{
  for(const tag of ["en_US","x-none","en-x-foo","de-u-co-phonebk","zh-yue","i-klingon","abcdefgh-Abcd-123-abcde-abcdf-abcdgh"]){
   const value=staging(true).importHtml(`<p lang="en">a<span lang="${tag}">b</span></p>`);
   expect(runs(value)).toEqual([{text:"a",lang:"en"},{text:"b",lang:undefined}]);expect(codes(value)["unsupported-attribute"]).toBe(1);
  }
  const both=staging(true).importHtml('<p><span lang="fr" xml:lang="de">x</span><span lang="it" xml:lang="IT">y</span></p>');
  expect(runs(both)).toEqual([{text:"x",lang:"fr"},{text:"y",lang:"it"}]);expect(codes(both)["unsupported-attribute"]).toBe(1);
 });
 it("keeps V1-V3 owners exact: lang and xml:lang are silently dropped",()=>{
  const value=staging(false).importHtml('<p lang="fr">Bonjour <span xml:lang="de">Tag</span> <span lang="x-bad">z</span></p>');
  expect(runs(value).every(run=>run.lang===undefined)).toBe(true);expect(value.losses).toEqual([]);
 });
 it("exports lang and round trips V4 HTML exactly",()=>{
  const source=doc([para([{kind:"text",text:"Hi ",formats:[]},lang("bonjour","fr-CA",[{type:"breditor/strong",properties:{}}])])]);
  const html=staging(true).exportHtml(source);if(!html.ok)throw Error(html.error);
  expect(html.value).toBe('<p style="white-space:pre-wrap">Hi <strong><span lang="fr-CA" dir="ltr">bonjour</span></strong></p>');expect(html.losses).toEqual([]);
  expect(runs(staging(true).importHtml(html.value))).toEqual([{text:"Hi ",lang:undefined},{text:"bonjour",lang:"fr-CA"}]);
  // A V3 owner reads the same HTML without language and without notices.
  const old=staging(false).importHtml(html.value);expect(runs(old)).toEqual([{text:"Hi ",lang:undefined},{text:"bonjour",lang:undefined}]);expect(old.losses).toEqual([]);
 });
 it("falls back to safe HTML in Markdown with a notice and reimports the language",()=>{
  const md=staging(true).exportMarkdown(doc([para([lang("Grüß Gott","de-AT")])]));if(!md.ok)throw Error(md.error);
  expect(md.value).toBe('<p style="white-space:pre-wrap"><span lang="de-AT" dir="ltr">Grüß Gott</span></p>');expect(codes(md)["markdown-feature"]).toBe(1);
  expect(runs(staging(true).importMarkdown(md.value))).toEqual([{text:"Grüß Gott",lang:"de-AT"}]);
  const plain=staging(true).exportMarkdown(doc([para([{kind:"text",text:"plain",formats:[]}])]));if(!plain.ok)throw Error(plain.error);
  expect(plain.value).toBe("plain");expect(plain.losses).toEqual([]);
 });
 it("derives inline dir exactly like the browser copy (same table)",()=>{
  for(const [tag,direction] of languageDirectionTable)expect(languageTagDirectionV1(tag)).toBe(direction);
 });
 it("exports the derived dir for every run and round trips it without notices",()=>{
  const source=doc([{...para([lang("مرحبا","ar"),{kind:"text",text:" ",formats:[]},lang("Hello","en"),{kind:"text",text:" ",formats:[]},lang("Привет","sr-Cyrl")]),properties:{"breditor/block-id":"p","breditor/block-direction":2}}]);
  const html=staging(true).exportHtml(source);if(!html.ok)throw Error(html.error);
  expect(html.value).toContain('<span lang="ar" dir="rtl">مرحبا</span> <span lang="en" dir="ltr">Hello</span> <span lang="sr-Cyrl" dir="ltr">Привет</span>');
  const back=staging(true).importHtml(html.value);expect(back.losses).toEqual([]);
  expect(runs(back)).toEqual([{text:"مرحبا",lang:"ar"},{text:" ",lang:undefined},{text:"Hello",lang:"en"},{text:" ",lang:undefined},{text:"Привет",lang:"sr-Cyrl"}]);
  const again=staging(true).exportHtml(json(back));if(!again.ok)throw Error(again.error);expect(again.value).toBe(html.value);
 });
 it("never turns an inline dir into block direction and reports only a dir opposite to the language",()=>{
  const block=(value:Result)=>JSON.parse(json(value)).document.root.children[0].properties["breditor/block-direction"];
  const matching=staging(true).importHtml('<p>a <span lang="he" dir="rtl">שלום</span> <span lang="az-Latn" dir="ltr">salam</span> <b lang="und" dir="auto">x</b> <i lang="ku" dir="rtl">y</i> <u lang="en" dir="auto">z</u></p>');
  expect(matching.losses).toEqual([]);expect(block(matching)).toBeUndefined();
  for(const html of ['<p><span lang="en" dir="rtl">x</span></p>','<p><i lang="ar" dir="ltr">x</i></p>','<p><span lang="he" dir="LTR">x</span></p>']){
   const value=staging(true).importHtml(html);expect(codes(value)["unsupported-attribute"],html).toBe(1);expect(block(value)).toBeUndefined();
  }
  // Only an element's own language is checked: a dir under an inherited language is dropped silently.
  expect(staging(true).importHtml('<p lang="ar"><span dir="rtl">x</span><i dir="ltr">y</i></p>').losses).toEqual([]);
  // A malformed tag is reported once, not again for its dir.
  expect(codes(staging(true).importHtml('<p><span lang="x-none" dir="rtl">x</span></p>'))["unsupported-attribute"]).toBe(1);
  // V1-V3 owners are unchanged: an inline dir is dropped silently, as before.
  const old=staging(false).importHtml('<p><span lang="ar" dir="rtl">x</span><span dir="ltr">y</span></p>');expect(old.losses).toEqual([]);
 });
 it("imports MediaWiki and Word direction markup without notices",()=>{
  // MediaWiki: language spans with matching dir, and a bare LTR span around a phone number in RTL text.
  const wiki=staging(true).importHtml('<p dir="rtl" lang="he">ראו <span lang="en" dir="ltr">Wikipedia</span> בטלפון <span dir="ltr">+972 2 555 0100</span>.</p>');
  expect(wiki.losses).toEqual([]);expect(runs(wiki).map(r=>[r.text,r.lang])).toEqual([["ראו ","he"],["Wikipedia","en"],[" בטלפון +972 2 555 0100.","he"]]);
  // Word: uppercase attribute values, an empty LTR marker span and Arabic/English runs.
  const word=staging(true).importHtml('<p class=MsoNormal dir=RTL><span lang=AR-SA dir=RTL>مرحبا</span><span dir=LTR></span><span lang=EN-US dir=LTR> Word</span></p>');
  expect(word.losses).toEqual([]);
  expect(JSON.parse(json(word)).document.root.children[0].properties["breditor/block-direction"]).toBe(2);
  expect(runs(word)).toEqual([{text:"مرحبا",lang:"ar-SA"},{text:" Word",lang:"en-US"}]);
 });
 it("matches dir as HTML does: ASCII case-insensitive, never trimmed",()=>{
  // A browser ignores `dir=" rtl "` (an invalid enumerated value): it is reported once as an invalid value,
  // like `dir="sideways"`, never as a conflict with `lang="en"`. `dir="RTL"` is a real conflict.
  for(const html of ['<p><span lang="en" dir=" rtl ">x</span></p>','<p><span lang="en" dir="sideways">x</span></p>','<p><span lang="en" dir="RTL">x</span></p>'])
   expect(codes(staging(true).importHtml(html)),html).toEqual({"unsupported-attribute":1});
  expect(codes(staging(true).importHtml('<p><span lang="en" dir=" ltr ">x</span><span lang="en" dir="LTR">y</span></p>'))).toEqual({"unsupported-attribute":1});
  // A padded block dir is not a block direction either: reported and dropped.
  const block=staging(true).importHtml('<p dir=" rtl ">x</p>');
  expect(codes(block)).toEqual({"unsupported-attribute":1});
  expect(JSON.parse(json(block)).document.root.children[0].properties["breditor/block-direction"]).toBeUndefined();
  expect(JSON.parse(json(staging(true).importHtml('<p dir="RTL">x</p>'))).document.root.children[0].properties["breditor/block-direction"]).toBe(2);
 });
 it("keeps the policy byte-identical to the browser copy",()=>{
  // Both packages carry the grammar and the direction policy; the browser copy is the reference.
  const read=(path:string)=>{const text=readFileSync(join(process.cwd(),path),"utf8");return text.slice(text.indexOf("export const MAX_LANGUAGE_TAG_V1_BYTES"));};
  const browser=read("../breditor-browser/src/language_tag.ts"),copy=read("src/language_tag.ts");
  expect(browser.length).toBeGreaterThan(2000);expect(copy).toBe(browser);
 });
});

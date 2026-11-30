/**
 * Parity between native writing counts and the earlier DOM-based measurement.
 *
 * crates/breditor-core/tests/rich_writing_tools.rs asserts the native (admitted AST) counts for every
 * case of the shared fixture. This test renders the same cases as the editor's DOM projection (text
 * split across format elements, atoms as non-text elements) and measures them the way a DOM walk
 * did: textContent of each `[data-rich-text]` block, Intl.Segmenter graphemes and word-like
 * segments. Both sides must equal the fixture, so DOM and native counts agree. The only documented
 * divergence is word segmentation of unspaced scripts (CJK, Thai), where ICU uses a dictionary and
 * native segmentation follows plain UAX #29 rules (`domWords`).
 */
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {JSDOM} from "jsdom";

const fixture=JSON.parse(readFileSync(new URL("../crates/breditor-core/tests/fixtures/writing-counts-parity.json",import.meta.url),"utf8"));

function render(d,blocks){
 const surface=d.createElement("div");surface.contentEditable="true";
 const text=(element,value)=>{
  // Alternate format elements per scalar: a DOM walk must not split graphemes or words at them.
  [...value].forEach((scalar,index)=>{if(index%2){const strong=d.createElement("strong");strong.textContent=scalar;element.append(strong);}else element.append(scalar);});
  return element;
 };
 const block=(tag,id,value)=>{const element=d.createElement(tag);element.dataset.richText=id;return text(element,value);};
 for(const entry of blocks){
  if(entry.kind==="paragraph")surface.append(block("p",entry.id,entry.text));
  else if(entry.kind==="heading")surface.append(block(`h${entry.level}`,entry.id,entry.text));
  else if(entry.kind==="code-block")surface.append(block("pre",entry.id,entry.text));
  else if(entry.kind==="horizontal-rule")surface.append(d.createElement("hr"));
  else if(entry.kind==="page-break"){const element=d.createElement("div");element.dataset.pageBreak="";element.setAttribute("aria-label","Page break");surface.append(element);}
  else if(entry.kind==="image"){
   const figure=d.createElement("figure"),image=d.createElement("img"),caption=d.createElement("figcaption");
   image.alt=entry.alt;caption.append(block("p",entry.caption.id,entry.caption.text));figure.append(image,caption);surface.append(figure);
  }else throw Error(`Unknown fixture block ${entry.kind}`);
 }
 return surface;
}

function domCounts(surface){
 const graphemes=new Intl.Segmenter("und",{granularity:"grapheme"}),words=new Intl.Segmenter("und",{granularity:"word"}),encoder=new TextEncoder();
 const counts={words:0,graphemes:0,unicodeScalars:0,utf16Units:0,utf8Bytes:0,textBlocks:0,paragraphs:0};
 for(const element of surface.querySelectorAll("[data-rich-text]")){
  const value=element.textContent;
  counts.textBlocks++;
  counts.words+=[...words.segment(value)].filter(segment=>segment.isWordLike).length;
  counts.graphemes+=[...graphemes.segment(value)].length;
  counts.unicodeScalars+=[...value].length;
  counts.utf16Units+=value.length;
  counts.utf8Bytes+=encoder.encode(value).byteLength;
  if(element.localName==="p"&&/\S/u.test(value))counts.paragraphs++;
 }
 return counts;
}

for(const entry of fixture.cases){
 test(`DOM measurement matches native writing counts: ${entry.name}`,()=>{
  const dom=new JSDOM("<!doctype html><body></body>"),d=dom.window.document;
  try{
   const surface=render(d,entry.blocks);d.body.append(surface);
   const expected={...entry.counts,...(entry.domWords===undefined?{}:{words:entry.domWords})};
   assert.deepEqual(domCounts(surface),expected);
   const outline=[...surface.querySelectorAll(":is(h1,h2,h3,h4,h5,h6)[data-rich-text]")].map(element=>({block:element.dataset.richText,level:Number(element.localName.slice(1)),label:element.textContent}));
   assert.deepEqual(outline,entry.outline);
  }finally{dom.window.close();}
 });
}

test("fixture documents its only DOM/native divergence explicitly",()=>{
 for(const entry of fixture.cases)if(entry.domWords!==undefined)assert.match(entry.name,/CJK|Thai/);
});

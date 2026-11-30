import assert from "node:assert/strict";
import test from "node:test";
import {parseRichWritingTools} from "../packages/breditor-experimental-rich-content/dist/browser/writing_tools_metadata.js";
const base=()=>({format:"breditor/rich-writing-tools",formatVersion:1,schema:{name:"example/writing",version:1,fingerprint:"sha256:"+"a".repeat(64)},document:"room",revision:"18446744073709551615",counts:{words:"1",graphemes:"5",unicodeScalars:"5",utf16Units:"5",utf8Bytes:"5",textBlocks:"1"},outline:[{block:"heading",level:2,label:"Hello",labelTruncated:false}]});
const parse=value=>parseRichWritingTools(JSON.stringify(value));
test("native writing metadata is detached, fully frozen and retains exact u64 publication strings",()=>{const source=base(),value=parse(source);for(const part of [value,value.schema,value.counts,value.outline,...value.outline])assert.ok(Object.isFrozen(part));source.outline[0].label="changed";assert.equal(value.outline[0].label,"Hello");assert.equal(value.revision,"18446744073709551615");});
test("writing metadata rejects unknown fields, noncanonical counts and inconsistent native relationships",()=>{
 for(const mutate of [v=>v.extra=true,v=>v.counts.extra=true,v=>v.schema.extra=true,v=>v.outline[0].extra=true,v=>v.revision="01",v=>v.revision="18446744073709551616",v=>v.revision=1,v=>v.counts.words="-1",v=>v.counts.words="6",v=>v.counts.graphemes="6",v=>v.counts.utf16Units="4",v=>v.counts.utf16Units="11",v=>v.counts.utf8Bytes="4",v=>v.counts.utf8Bytes="21",v=>v.counts.textBlocks="0",v=>v.counts.textBlocks="8193",v=>v.document="bad id",v=>v.outline[0].block="bad/id",v=>v.outline[0].level=0,v=>v.outline[0].level=7,v=>v.outline[0].labelTruncated="true",v=>v.schema.version=0,v=>v.schema.fingerprint="sha256:wrong",v=>{v.counts.textBlocks="2";v.outline.push({...v.outline[0]});},v=>{v.counts.textBlocks="2";v.outline.push({...v.outline[0],block:"another"});}]){const value=base();mutate(value);assert.throws(()=>parse(value),/Invalid native writing metadata/);}
});
test("outline parsing bounds UTF8 labels and refuses lone surrogate metadata without segmenting body text",()=>{
 const value=base();Object.assign(value.counts,{words:"0",graphemes:"1",unicodeScalars:"1",utf16Units:"2",utf8Bytes:"4"});value.outline[0].label="🙂";assert.equal(parse(value).outline[0].label,"🙂");
 for(const label of ["\ud800","\udfff","a".repeat(1025),"猫".repeat(400)]){const bad=base();Object.assign(bad.counts,{words:"1",graphemes:"2000",unicodeScalars:"2000",utf16Units:"2000",utf8Bytes:"6000"});bad.outline[0].label=label;assert.throws(()=>parse(bad));}
});
test("all 8192 empty headings remain representable rather than silently truncating outline metadata",()=>{const value=base();for(const key of Object.keys(value.counts))value.counts[key]="0";value.counts.textBlocks="8192";value.outline=Array.from({length:8192},(_,i)=>({block:`h-${i}`,level:1,label:"",labelTruncated:false}));assert.equal(parse(value).outline.length,8192);value.outline.push({block:"overflow",level:1,label:"",labelTruncated:false});assert.throws(()=>parse(value));});
test("encoded metadata admission rejects oversized or malformed input without echoing payloads",()=>{for(const value of ["PRIVATE-WRITING-PAYLOAD", " ".repeat(8*1024*1024+1),JSON.stringify({...base(),private:"PRIVATE-WRITING-PAYLOAD"})])assert.throws(()=>parseRichWritingTools(value),e=>!String(e).includes("PRIVATE-WRITING-PAYLOAD"));});
test("format version 2 carries a bounded paragraph count; version 1 reads stay valid without one",()=>{
 const v1=parse(base());assert.equal(v1.formatVersion,1);assert.equal("paragraphs" in v1.counts,false);
 const source={...base(),formatVersion:2,counts:{...base().counts,paragraphs:"1"}},v2=parse(source);
 assert.equal(v2.formatVersion,2);assert.equal(v2.counts.paragraphs,"1");assert.ok(Object.isFrozen(v2.counts));
 for(const mutate of [v=>delete v.counts.paragraphs,v=>v.counts.paragraphs="2",v=>v.counts.paragraphs="01",v=>v.counts.paragraphs=1,v=>v.formatVersion=3,v=>{v.formatVersion=1;}]){
  const bad=structuredClone(source);mutate(bad);assert.throws(()=>parse(bad),/Invalid native writing metadata/);
 }
});

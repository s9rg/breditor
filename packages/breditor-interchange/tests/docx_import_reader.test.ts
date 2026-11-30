import {describe,it,expect} from "vitest";
import {ConversionFailure} from "../src/budget.js";
import {ZipArchive,docxZipLimits,inflateRaw,isSafeEntryName} from "../src/docx_import/zip.js";
import {parseXml,decodeXmlBytes,docxXmlLimits,attr,XmlBudget} from "../src/docx_import/xml.js";
import {resolvePart} from "../src/docx_import/package.js";
import {buildZip,utf8} from "./docx_import_support.js";
import {deflateRawSync} from "node:zlib";

const code=(work:()=>unknown):string=>{try{work();}catch(error){if(error instanceof ConversionFailure)return error.code;throw error;}return "ok";};
const asyncCode=async(work:()=>Promise<unknown>):Promise<string>=>{try{await work();}catch(error){if(error instanceof ConversionFailure)return error.code;throw error;}return "ok";};
const text=new TextDecoder();

describe("bounded ZIP reader",()=>{
  it("reads STORE and DEFLATE entries through the central directory and checks CRC-32",async()=>{
    const zip=ZipArchive.open(buildZip([{name:"a.txt",data:utf8("stored")},{name:"dir/b.xml",data:utf8("<x>".repeat(200)),method:8}]));
    expect([...zip.entries.keys()]).toEqual(["a.txt","dir/b.xml"]);
    expect(text.decode(await zip.read(zip.find("A.TXT")!))).toBe("stored");
    expect(text.decode(await zip.read(zip.entries.get("dir/b.xml")!))).toBe("<x>".repeat(200));
    // An archive comment is allowed; the end record is located from the end.
    expect(ZipArchive.open(buildZip([{name:"a",data:utf8("x")}],{comment:utf8("comment")})).entries.size).toBe(1);
  });
  it("refuses traversal, absolute, backslash, drive-letter and case-colliding names",()=>{
    for(const name of ["../evil","a/../../evil","/etc/passwd","a\\b","C:/x","a//b","./a","a/./b",""])expect(isSafeEntryName(name),name).toBe(false);
    for(const name of ["../evil","/abs","a\\b"])expect(code(()=>ZipArchive.open(buildZip([{name,data:utf8("x")}]))),name).toBe("invalid-source");
    expect(code(()=>ZipArchive.open(buildZip([{name:"word/document.xml",data:utf8("a")},{name:"Word/Document.XML",data:utf8("b")}])))).toBe("invalid-source");
    expect(code(()=>ZipArchive.open(buildZip([{name:"a",data:utf8("a")},{name:"a",data:utf8("b")}])))).toBe("invalid-source");
  });
  it("refuses encrypted, ZIP64, multi-disk and unknown-method archives",()=>{
    expect(code(()=>ZipArchive.open(buildZip([{name:"a",data:utf8("x"),flags:0x0801}])))).toBe("unsupported-content");
    expect(code(()=>ZipArchive.open(buildZip([{name:"a",data:utf8("x"),flags:0x0840}])))).toBe("unsupported-content");
    const zip64=new Uint8Array([0x01,0x00,0x08,0x00,0,0,0,0,0,0,0,0]);
    expect(code(()=>ZipArchive.open(buildZip([{name:"a",data:utf8("x"),extra:zip64}])))).toBe("unsupported-content");
    expect(code(()=>ZipArchive.open(buildZip([{name:"a",data:utf8("x")}],{disk:1})))).toBe("unsupported-content");
    expect(code(()=>ZipArchive.open(buildZip([{name:"a",data:utf8("x")}],{totalEntries:0xffff})))).toBe("unsupported-content");
    const bzip=buildZip([{name:"a",data:utf8("x")}]);new DataView(bzip.buffer).setUint16(8,12,true);
    const central=bzip.length-22-47;new DataView(bzip.buffer).setUint16(central+10,12,true);
    expect(code(()=>ZipArchive.open(bzip))).toBe("unsupported-content");
  });
  it("refuses truncated, inconsistent and overlapping archives",()=>{
    const good=buildZip([{name:"a",data:utf8("hello")},{name:"b",data:utf8("world")}]);
    for(let cut=1;cut<good.length;cut+=7)expect(code(()=>ZipArchive.open(good.subarray(0,cut)))).not.toBe("ok");
    expect(code(()=>ZipArchive.open(new Uint8Array(10)))).toBe("invalid-source");
    expect(code(()=>ZipArchive.open(buildZip([{name:"a",data:utf8("x")}],{cdOffsetDelta:3})))).toBe("invalid-source");
    // Stored entries must declare equal compressed and uncompressed sizes.
    expect(code(()=>ZipArchive.open(buildZip([{name:"a",data:utf8("x"),declaredSize:5}])))).toBe("invalid-source");
    // Two central records pointing at one local entry (the "overlapped files" bomb).
    const one=buildZip([{name:"a",data:utf8("x")},{name:"b",data:utf8("x")}]),v=new DataView(one.buffer);
    const secondCentral=one.length-22-47;v.setUint32(secondCentral+42,0,true);
    expect(code(()=>ZipArchive.open(one))).toBe("invalid-source");
  });
  it("rejects zip bombs by declared size, ratio, totals and entry count before inflating",async()=>{
    const zeros=new Uint8Array(docxZipLimits.ratioFloorBytes*4);
    // ~1000:1 DEFLATE ratio above the floor.
    expect(code(()=>ZipArchive.open(buildZip([{name:"bomb",data:zeros,method:8}])))).toBe("resource-limit");
    expect(code(()=>ZipArchive.open(buildZip([{name:"a",data:utf8("x"),method:8,declaredSize:docxZipLimits.entryBytes+1}])))).toBe("resource-limit");
    const many=Array.from({length:docxZipLimits.entries+1},(_,i)=>({name:`f${i}`,data:new Uint8Array()}));
    expect(code(()=>ZipArchive.open(buildZip(many)))).toBe("resource-limit");
    // A small declared size cannot be exceeded: inflation stops at the declared bound.
    const lying=ZipArchive.open(buildZip([{name:"a",data:utf8("x".repeat(5000)),method:8,declaredSize:100}]));
    expect(await asyncCode(()=>lying.read(lying.entries.get("a")!))).toBe("resource-limit");
    // A larger declared size than the real output is a size mismatch.
    const short=ZipArchive.open(buildZip([{name:"a",data:utf8("abc"),method:8,declaredSize:4}]));
    expect(await asyncCode(()=>short.read(short.entries.get("a")!))).toBe("invalid-source");
    const crc=ZipArchive.open(buildZip([{name:"a",data:utf8("abc"),crc:1}]));
    expect(await asyncCode(()=>crc.read(crc.entries.get("a")!))).toBe("invalid-source");
    expect(await asyncCode(()=>inflateRaw(utf8("not deflate data at all"),10))).toBe("invalid-source");
    expect(text.decode(await inflateRaw(new Uint8Array(deflateRawSync(utf8("ok"))),2))).toBe("ok");
  });
});

describe("bounded XML reader",()=>{
  it("parses namespaces, attributes, CDATA, predefined and numeric references",()=>{
    const root=parseXml('<?xml version="1.0"?><!-- c --><r xmlns="urn:a" xmlns:p="urn:p" p:x="1&amp;2" y=\'&#x41;&#66;\'><p:c><![CDATA[<raw>]]>&lt;t&gt;</p:c><?pi data?></r>');
    expect(root.ns).toBe("urn:a");expect(root.local).toBe("r");
    expect(attr(root,"urn:p","x")).toBe("1&2");expect(attr(root,"","y")).toBe("AB");
    const c=root.children[0] as any;expect(c.ns).toBe("urn:p");expect(c.children.join("")).toBe("<raw><t>");
  });
  it("refuses every DTD, so no internal or external entity is ever expanded",()=>{
    const xxe='<?xml version="1.0"?><!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]><r>&x;</r>';
    const laughs='<!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;">]><r>&lol2;</r>';
    for(const source of [xxe,laughs,'<!doctype r><r/>','<r><!ENTITY a "b"></r>'])expect(code(()=>parseXml(source))).toBe("unsupported-content");
    expect(code(()=>parseXml("<r>&unknown;</r>"))).toBe("invalid-source");
    expect(code(()=>parseXml("<r>&#0;</r>"))).toBe("invalid-source");
    expect(code(()=>parseXml("<r>& bare</r>"))).toBe("invalid-source");
  });
  it("refuses malformed documents",()=>{
    for(const source of ["","<r>","<r></s>","<r/><s/>","text<r/>","<r a='1' a='2'/>","<p:r/>","<r xmlns:p='urn:p' p:a='1' xmlns:q='urn:p' q:a='2'/>","<r><!-- a -- b --></r>","<r>]]></r>","<r a=1/>","<r>\u0001</r>","<1r/>","<r></r><?xml version='1.0'?>"])
      expect(code(()=>parseXml(source)),source).toBe("invalid-source");
  });
  it("bounds depth, attributes, elements and part size",()=>{
    expect(code(()=>parseXml("<a>".repeat(docxXmlLimits.depth+1)+"</a>".repeat(docxXmlLimits.depth+1)))).toBe("resource-limit");
    expect(code(()=>parseXml("<a>".repeat(docxXmlLimits.depth)+"</a>".repeat(docxXmlLimits.depth)))).toBe("ok");
    expect(code(()=>parseXml(`<r ${Array.from({length:docxXmlLimits.attributes+1},(_,i)=>`a${i}="1"`).join(" ")}/>`))).toBe("resource-limit");
    const budget=new XmlBudget();for(let i=0;i<docxXmlLimits.elements/2-1;i++)budget.element();
    expect(code(()=>parseXml("<r>"+"<c/>".repeat(docxXmlLimits.elements/2+1)+"</r>",budget))).toBe("resource-limit");
    expect(code(()=>decodeXmlBytes(new Uint8Array(docxXmlLimits.partChars*3+1)))).toBe("resource-limit");
  });
  it("decodes UTF-8 with or without BOM and UTF-16 with BOM, fatally",()=>{
    expect(decodeXmlBytes(utf8("\uFEFF<r/>"))).toBe("<r/>");
    expect(decodeXmlBytes(new Uint8Array([0xff,0xfe,0x3c,0,0x72,0,0x2f,0,0x3e,0]))).toBe("<r/>");
    expect(code(()=>decodeXmlBytes(new Uint8Array([0x3c,0xff,0x3e])))).toBe("invalid-source");
  });
  it("resolves relationship targets inside the archive only",()=>{
    expect(resolvePart("word/document.xml","media/image1.png")).toBe("word/media/image1.png");
    expect(resolvePart("word/document.xml","/word/media/a.png")).toBe("word/media/a.png");
    expect(resolvePart("word/document.xml","../customXml/item1.xml")).toBe("customXml/item1.xml");
    expect(resolvePart("word/document.xml","media/a%20b.png")).toBe("word/media/a b.png");
    for(const target of ["../../etc/passwd","media\\a.png","%zz",""])expect(resolvePart("word/document.xml",target),target).toBeUndefined();
  });
});

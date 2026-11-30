/** Test-only DOCX package builder: ZIP archives (STORE/DEFLATE, tamperable headers) from XML strings. */
import {deflateRawSync} from "node:zlib";
import {crc32} from "../src/docx/zip.js";
import type {ClipboardTransfer,InterchangeOwner} from "../src/types.js";

export interface RawEntry {
  readonly name:string;readonly data:Uint8Array;readonly method?:0|8;
  /** Header overrides for malicious archives. */
  readonly flags?:number;readonly declaredSize?:number;readonly crc?:number;readonly extra?:Uint8Array;
}
const enc=new TextEncoder();
export const utf8=(s:string)=>enc.encode(s);

/** A ZIP archive with central directory; optional overrides corrupt specific fields. */
export function buildZip(entries:readonly RawEntry[],options:{disk?:number;comment?:Uint8Array;totalEntries?:number;cdOffsetDelta?:number}={}):Uint8Array {
  const chunks:Uint8Array[]=[],central:Uint8Array[]=[];let offset=0;
  for(const e of entries){
    const method=e.method??0,body=method===8?new Uint8Array(deflateRawSync(e.data)):e.data,name=utf8(e.name),extra=e.extra??new Uint8Array();
    const crc=e.crc??crc32(e.data),size=e.declaredSize??e.data.length,flags=e.flags??0x0800;
    const local=new Uint8Array(30+name.length+extra.length),lv=new DataView(local.buffer);
    lv.setUint32(0,0x04034b50,true);lv.setUint16(4,20,true);lv.setUint16(6,flags,true);lv.setUint16(8,method,true);lv.setUint16(10,0,true);lv.setUint16(12,0x21,true);
    lv.setUint32(14,crc,true);lv.setUint32(18,body.length,true);lv.setUint32(22,size,true);lv.setUint16(26,name.length,true);lv.setUint16(28,extra.length,true);local.set(name,30);local.set(extra,30+name.length);
    const head=new Uint8Array(46+name.length+extra.length),cv=new DataView(head.buffer);
    cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,flags,true);cv.setUint16(10,method,true);cv.setUint16(12,0,true);cv.setUint16(14,0x21,true);
    cv.setUint32(16,crc,true);cv.setUint32(20,body.length,true);cv.setUint32(24,size,true);cv.setUint16(28,name.length,true);cv.setUint16(30,extra.length,true);cv.setUint32(42,offset,true);head.set(name,46);head.set(extra,46+name.length);
    chunks.push(local,body);central.push(head);offset+=local.length+body.length;
  }
  const cdSize=central.reduce((s,c)=>s+c.length,0),comment=options.comment??new Uint8Array();
  const end=new Uint8Array(22+comment.length),ev=new DataView(end.buffer);
  ev.setUint32(0,0x06054b50,true);ev.setUint16(4,options.disk??0,true);ev.setUint16(6,0,true);
  ev.setUint16(8,options.totalEntries??entries.length,true);ev.setUint16(10,options.totalEntries??entries.length,true);
  ev.setUint32(12,cdSize,true);ev.setUint32(16,offset+(options.cdOffsetDelta??0),true);ev.setUint16(20,comment.length,true);end.set(comment,22);
  const all=[...chunks,...central,end],out=new Uint8Array(all.reduce((s,c)=>s+c.length,0));let at=0;for(const c of all){out.set(c,at);at+=c.length;}
  return out;
}

const W='xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" mc:Ignorable="w14"';
const decl='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const relBase="http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
export interface DocxParts {
  /** Inner XML of `w:body`. */
  readonly body:string;
  /** Inner XML of `w:styles`. */
  readonly styles?:string;
  /** Inner XML of `w:numbering`. */
  readonly numbering?:string;
  /** Extra document relationships: [id, type suffix or URI, target, external?]. */
  readonly rels?:readonly (readonly [string,string,string,boolean?])[];
  readonly media?:Readonly<Record<string,Uint8Array>>;
  readonly method?:0|8;
  /** Raw `w:document` start-tag attributes beyond the namespaces (e.g. a producer's own). */
  readonly extraParts?:Readonly<Record<string,string>>;
}
/** A minimal but complete package (content types, package and document relationships). */
export function docx(parts:DocxParts):Uint8Array {
  const rels=[...(parts.styles!==undefined?[["rIdStyles","styles","styles.xml"] as const]:[]),...(parts.numbering!==undefined?[["rIdNumbering","numbering","numbering.xml"] as const]:[]),...(parts.rels??[])];
  const entries:RawEntry[]=[
    {name:"[Content_Types].xml",data:utf8(`${decl}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="emf" ContentType="image/x-emf"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`)},
    {name:"_rels/.rels",data:utf8(`${decl}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${relBase}officeDocument" Target="word/document.xml"/></Relationships>`)},
    {name:"word/document.xml",data:utf8(`${decl}<w:document ${W}><w:body>${parts.body}</w:body></w:document>`)},
    {name:"word/_rels/document.xml.rels",data:utf8(`${decl}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.map(([id,type,target,external])=>`<Relationship Id="${id}" Type="${type.includes(":")?type:relBase+type}" Target="${target.replace(/&/g,"&amp;")}"${external?' TargetMode="External"':""}/>`).join("")}</Relationships>`)},
  ];
  if(parts.styles!==undefined)entries.push({name:"word/styles.xml",data:utf8(`${decl}<w:styles ${W}>${parts.styles}</w:styles>`)});
  if(parts.numbering!==undefined)entries.push({name:"word/numbering.xml",data:utf8(`${decl}<w:numbering ${W}>${parts.numbering}</w:numbering>`)});
  for(const [name,data] of Object.entries(parts.media??{}))entries.push({name:`word/media/${name}`,data});
  for(const [name,data] of Object.entries(parts.extraParts??{}))entries.push({name,data:utf8(data)});
  return buildZip(entries.map(e=>({...e,method:parts.method??8})));
}

/** Parser-unit staging owner (as in the other interchange tests); real admission is Rust's. */
export function stagingOwner(capable=true){
  let calls=0;const roots:string[]=[];
  const owner:InterchangeOwner={
    supportsClipboardInterchange:()=>true,
    admitClipboardRoot(kind,root):ClipboardTransfer{calls++;roots.push(root);return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
    validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"flow",structuredJson:source,plainText:""};},
    ...(capable?{supportsListNumbering:()=>true,supportsTextLanguage:()=>true,supportsImageLinks:()=>true,supportsTableCaptions:()=>true,supportsPageBreaks:()=>true,supportsBookmarks:()=>true,supportsRubyAnnotations:()=>true,supportsDetails:()=>true,supportsMentions:()=>true}:{}),
  };
  return{owner,roots,get calls(){return calls;}};
}

type J=any;
/** Identity-free projection: drops generated ids and rewrites table axes to positions. */
export function semantic(node:J):J {
  if(node.kind==="text")return{text:node.text,formats:[...node.formats].map((f:J)=>({type:f.type,properties:f.properties})).sort((a:J,b:J)=>a.type<b.type?-1:1)};
  const props:Record<string,unknown>={};
  let rows:string[]=[],columns:string[]=[];
  if(node.type==="breditor/table"){rows=node.children.filter((c:J)=>c.type==="breditor/table-row").map((r:J)=>r.properties["breditor/row-id"]);columns=node.properties["breditor/columns"].map((c:J)=>c.id);}
  for(const [k,v] of Object.entries(node.properties as Record<string,unknown>)){
    if(["breditor/block-id","breditor/image-id","breditor/table-id","breditor/row-id","breditor/column-id","breditor/retracted-merges","breditor/document-id"].includes(k))continue;
    if(k==="breditor/columns"){props[k]=(v as J[]).map(c=>c.width);continue;}
    if(k==="breditor/merges"){props[k]=(v as J[]).map(m=>[rows.indexOf(m["first-row"]),rows.indexOf(m["last-row"]),columns.indexOf(m["first-column"]),columns.indexOf(m["last-column"])]).sort();continue;}
    props[k]=v;
  }
  return{type:node.type,props,children:node.children.map(semantic)};
}
export function rootOf(result:{ok:boolean;value?:ClipboardTransfer;error?:string}):J {
  if(!result.ok)throw Error(`import failed: ${result.error}`);
  return JSON.parse(result.value!.structuredJson).document.root;
}
// Shorthand WordprocessingML builders.
export const run=(text:string,rPr="")=>`<w:r>${rPr?`<w:rPr>${rPr}</w:rPr>`:""}<w:t xml:space="preserve">${text}</w:t></w:r>`;
export const para=(content:string,pPr="")=>`<w:p>${pPr?`<w:pPr>${pPr}</w:pPr>`:""}${content}</w:p>`;

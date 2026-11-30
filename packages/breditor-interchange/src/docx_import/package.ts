/**
 * OPC package view of a DOCX archive: `[Content_Types].xml`, part relationships and the main
 * document part. Relationship targets are resolved as part names and never leave the archive;
 * external targets are only ever returned as strings for the link policy.
 */
import {fail} from "../budget.js";
import {ZipArchive,isSafeEntryName,docxZipLimits} from "./zip.js";
import {attr,children,decodeXmlBytes,parseXml,XmlBudget,type XmlElement} from "./xml.js";

export const NS=Object.freeze({
  w:"http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  wStrict:"http://purl.oclc.org/ooxml/wordprocessingml/main",
  r:"http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  wp:"http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
  a:"http://schemas.openxmlformats.org/drawingml/2006/main",
  pic:"http://schemas.openxmlformats.org/drawingml/2006/picture",
  mc:"http://schemas.openxmlformats.org/markup-compatibility/2006",
  v:"urn:schemas-microsoft-com:vml",
  o:"urn:schemas-microsoft-com:office:office",
  m:"http://schemas.openxmlformats.org/officeDocument/2006/math",
  adec:"http://schemas.microsoft.com/office/drawing/2017/decorative",
  rel:"http://schemas.openxmlformats.org/package/2006/relationships",
  ct:"http://schemas.openxmlformats.org/package/2006/content-types",
});
const relBase="http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
export const REL=Object.freeze({
  officeDocument:`${relBase}officeDocument`,styles:`${relBase}styles`,numbering:`${relBase}numbering`,
  image:`${relBase}image`,hyperlink:`${relBase}hyperlink`,footnotes:`${relBase}footnotes`,endnotes:`${relBase}endnotes`,
  comments:`${relBase}comments`,header:`${relBase}header`,footer:`${relBase}footer`,
});
/** Main-part content types admitted: document, template and macro-enabled variants (macros never run). */
const mainTypes=new Set([
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml",
  "application/vnd.ms-word.document.macroEnabled.main+xml",
  "application/vnd.ms-word.template.macroEnabledTemplate.main+xml",
]);

export interface Relationship {readonly id:string;readonly type:string;readonly target:string;readonly external:boolean}

/** Resolve a relationship target against its source part, as a validated archive part name. */
export function resolvePart(source:string,target:string):string|undefined {
  let decoded:string;try{decoded=decodeURIComponent(target.split("#",1)[0]!);}catch{return undefined;}
  if(!decoded||decoded.includes("\\"))return undefined;
  const base=decoded.startsWith("/")?[]:source.split("/").slice(0,-1);
  for(const segment of decoded.replace(/^\/+/,"").split("/")){
    if(segment===""||segment===".")continue;
    if(segment===".."){if(!base.length)return undefined;base.pop();continue;}
    base.push(segment);
  }
  const name=base.join("/");return isSafeEntryName(name)?name:undefined;
}

export class DocxPackage {
  #rels=new Map<string,ReadonlyMap<string,Relationship>>();
  #defaults=new Map<string,string>();#overrides=new Map<string,string>();
  private constructor(readonly zip:ZipArchive,readonly main:string,readonly xmlBudget:XmlBudget){}

  static async open(bytes:Uint8Array):Promise<DocxPackage> {
    const zip=ZipArchive.open(bytes);
    const types=zip.find("[Content_Types].xml");if(!types)fail("invalid-source");
    const probe=new DocxPackage(zip,"",new XmlBudget());
    const typesXml=parseXml(decodeXmlBytes(await zip.read(types,docxZipLimits.entryBytes)),probe.xmlBudget);
    if(typesXml.ns!==NS.ct||typesXml.local!=="Types")fail("invalid-source");
    for(const d of children(typesXml,NS.ct,"Default")){const e=attr(d,"","Extension"),t=attr(d,"","ContentType");if(e&&t)probe.#defaults.set(e.toLowerCase(),t.toLowerCase());}
    for(const o of children(typesXml,NS.ct,"Override")){const p=attr(o,"","PartName"),t=attr(o,"","ContentType");if(p&&t)probe.#overrides.set(p.replace(/^\//,"").toLowerCase(),t.toLowerCase());}
    const root=await probe.relationships("");
    const office=[...root.values()].find(r=>r.type===REL.officeDocument&&!r.external);
    if(!office){
      // ISO strict packages use another relationship namespace; they are not read.
      if([...root.values()].some(r=>r.type.startsWith("http://purl.oclc.org/ooxml/")))fail("unsupported-content");
      fail("invalid-source");
    }
    const main=resolvePart("",office.target);if(!main||!zip.find(main))fail("invalid-source");
    const type=probe.contentType(main);
    if(type===undefined||!mainTypes.has(type))fail("invalid-source");
    const pkg=new DocxPackage(zip,main,probe.xmlBudget);pkg.#defaults=probe.#defaults;pkg.#overrides=probe.#overrides;pkg.#rels=probe.#rels;
    return pkg;
  }

  contentType(part:string):string|undefined {
    const override=this.#overrides.get(part.toLowerCase());if(override)return override;
    const dot=part.lastIndexOf(".");return dot<0?undefined:this.#defaults.get(part.slice(dot+1).toLowerCase());
  }
  has(part:string):boolean{return this.zip.find(part)!==undefined;}

  /** Relationships of `part` ("" = package). A missing rels part is an empty set. */
  async relationships(part:string):Promise<ReadonlyMap<string,Relationship>> {
    const known=this.#rels.get(part);if(known)return known;
    const slash=part.lastIndexOf("/"),relsName=part===""?"_rels/.rels":`${part.slice(0,slash+1)}_rels/${part.slice(slash+1)}.rels`;
    const map=new Map<string,Relationship>(),entry=this.zip.find(relsName);
    if(entry){
      const xml=parseXml(decodeXmlBytes(await this.zip.read(entry)),this.xmlBudget);
      if(xml.ns!==NS.rel||xml.local!=="Relationships")fail("invalid-source");
      for(const r of children(xml,NS.rel,"Relationship")){
        const id=attr(r,"","Id"),type=attr(r,"","Type"),target=attr(r,"","Target");
        if(!id||!type||target===undefined||map.has(id))fail("invalid-source");
        map.set(id,Object.freeze({id,type,target,external:attr(r,"","TargetMode")==="External"}));
      }
    }
    this.#rels.set(part,map);return map;
  }
  /** Internal target part of relationship `id` from `part`, if it exists in the archive. */
  async target(part:string,id:string):Promise<string|undefined> {
    const rel=(await this.relationships(part)).get(id);if(!rel||rel.external)return undefined;
    const name=resolvePart(part,rel.target);return name&&this.has(name)?name:undefined;
  }
  async bytes(part:string,maxBytes?:number):Promise<Uint8Array|undefined> {
    const entry=this.zip.find(part);return entry?this.zip.read(entry,maxBytes):undefined;
  }
  async xml(part:string):Promise<XmlElement|undefined> {
    const data=await this.bytes(part);return data?parseXml(decodeXmlBytes(data),this.xmlBudget):undefined;
  }
  /** The first internal part related to `part` by `type`. */
  async related(part:string,type:string):Promise<string|undefined> {
    for(const rel of (await this.relationships(part)).values()){
      if(rel.type!==type||rel.external)continue;const name=resolvePart(part,rel.target);if(name&&this.has(name))return name;
    }
    return undefined;
  }
}

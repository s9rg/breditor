/**
 * Bounded, non-validating, namespace-aware XML 1.0 reader for OOXML package parts.
 *
 * - No DTD support at all: any `<!DOCTYPE` (and so any entity declaration) is refused with
 *   `unsupported-content`. Only the five predefined entities and numeric character references are
 *   decoded; no external resource is ever named or loaded.
 * - Well-formedness is enforced (one root, balanced tags, unique expanded attribute names, declared
 *   prefixes, XML characters only); comments and processing instructions are skipped.
 * - Bounded: part size, element count (shared across parts through `XmlBudget`), depth, attribute
 *   count per element and name length.
 */
import {fail} from "../budget.js";

export const docxXmlLimits=Object.freeze({
  /** UTF-16 code units of one decoded part. */
  partChars:16*1024*1024,
  /** Elements across every part parsed for one import. */
  elements:1_000_000,
  depth:256,
  attributes:64,
  nameChars:256,
});

export interface XmlElement {
  /** Namespace URI ("" for none). */
  readonly ns:string;
  readonly local:string;
  /** Attributes keyed by `local` (no namespace) or `{uri}local`. */
  readonly attrs:ReadonlyMap<string,string>;
  readonly children:readonly (XmlElement|string)[];
}

export class XmlBudget {
  #elements=0;
  element():void{if(++this.#elements>docxXmlLimits.elements)fail("resource-limit");}
}

const XML_NS="http://www.w3.org/XML/1998/namespace",XMLNS_NS="http://www.w3.org/2000/xmlns/";
const nameStart="A-Za-z_\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD";
const ncName=new RegExp(`^[${nameStart}][${nameStart}\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040]*$`);
// Characters outside XML 1.0's Char production (lone surrogates included).
const invalidChar=/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const predefined:ReadonlyMap<string,string>=new Map([["amp","&"],["lt","<"],["gt",">"],["quot",'"'],["apos","'"]]);

function decodeEntities(text:string):string {
  if(!text.includes("&"))return text;
  return text.replace(/&([^;&<]{0,16})(;?)/g,(_m,name:string,semi:string)=>{
    if(!semi)fail("invalid-source");
    const known=predefined.get(name);if(known!==undefined)return known;
    const m=/^#(?:x([0-9A-Fa-f]{1,6})|([0-9]{1,7}))$/.exec(name);if(!m)fail("invalid-source");
    const code=m[1]!==undefined?parseInt(m[1],16):Number(m[2]);
    if(code>0x10ffff)fail("invalid-source");
    const value=String.fromCodePoint(code);if(invalidChar.test(value))fail("invalid-source");
    return value;
  });
}

/** Decode part bytes: UTF-8 (optionally with BOM) or UTF-16 with a BOM, fatally. */
export function decodeXmlBytes(bytes:Uint8Array):string {
  let encoding="utf-8",start=0;
  if(bytes[0]===0xef&&bytes[1]===0xbb&&bytes[2]===0xbf)start=3;
  else if(bytes[0]===0xff&&bytes[1]===0xfe){encoding="utf-16le";start=2;}
  else if(bytes[0]===0xfe&&bytes[1]===0xff){encoding="utf-16be";start=2;}
  if(bytes.length-start>docxXmlLimits.partChars*(encoding==="utf-8"?3:2))fail("resource-limit");
  let text:string;try{text=new TextDecoder(encoding,{fatal:true,ignoreBOM:true}).decode(bytes.subarray(start));}catch{fail("invalid-source");}
  if(text.length>docxXmlLimits.partChars)fail("resource-limit");
  return text;
}

interface Open {readonly el:{ns:string;local:string;attrs:Map<string,string>;children:(XmlElement|string)[]};readonly qname:string;readonly scope:ReadonlyMap<string,string>}

export function parseXml(source:string,budget:XmlBudget=new XmlBudget()):XmlElement {
  if(source.length>docxXmlLimits.partChars)fail("resource-limit");
  if(invalidChar.test(source))fail("invalid-source");
  // No DTDs: refused before anything else is interpreted.
  if(/<!DOCTYPE/i.test(source)||/<!ENTITY/i.test(source))fail("unsupported-content");
  const stack:Open[]=[];let root:XmlElement|undefined,i=0;
  const rootScope:ReadonlyMap<string,string>=new Map([["xml",XML_NS]]);
  const resolve=(qname:string,scope:ReadonlyMap<string,string>,attribute:boolean):{ns:string;local:string}=>{
    if(qname.length>docxXmlLimits.nameChars)fail("resource-limit");
    const colon=qname.indexOf(":");
    if(colon<0){if(!ncName.test(qname))fail("invalid-source");return{ns:attribute?"":scope.get("")??"",local:qname};}
    const prefix=qname.slice(0,colon),local=qname.slice(colon+1);
    if(!ncName.test(prefix)||!ncName.test(local))fail("invalid-source");
    const ns=scope.get(prefix);if(ns===undefined||ns==="")fail("invalid-source");
    return{ns,local};
  };
  while(i<source.length){
    const lt=source.indexOf("<",i),text=source.slice(i,lt<0?source.length:lt);
    if(text){
      if(!stack.length){if(/[^\t\n\r ]/.test(text))fail("invalid-source");}
      else{if(text.includes("]]>"))fail("invalid-source");stack.at(-1)!.el.children.push(decodeEntities(text));}
    }
    if(lt<0)break;
    if(source.startsWith("<!--",lt)){const end=source.indexOf("-->",lt+4);if(end<0)fail("invalid-source");if(source.slice(lt+4,end).includes("--"))fail("invalid-source");i=end+3;continue;}
    if(source.startsWith("<![CDATA[",lt)){
      if(!stack.length)fail("invalid-source");
      const end=source.indexOf("]]>",lt+9);if(end<0)fail("invalid-source");stack.at(-1)!.el.children.push(source.slice(lt+9,end));i=end+3;continue;
    }
    if(source.startsWith("<?",lt)){
      const end=source.indexOf("?>",lt+2);if(end<0)fail("invalid-source");
      const target=/^[^\s?]+/.exec(source.slice(lt+2,end))?.[0]??"";
      if(target.toLowerCase()==="xml"&&lt!==0)fail("invalid-source");
      i=end+2;continue;
    }
    if(source.startsWith("<!",lt))fail("invalid-source");
    if(source.startsWith("</",lt)){
      const gt=source.indexOf(">",lt);if(gt<0)fail("invalid-source");
      const name=source.slice(lt+2,gt).replace(/[\t\n\r ]+$/,""),top=stack.pop();
      if(!top||top.qname!==name)fail("invalid-source");
      const element=top.el as XmlElement;
      if(!stack.length){if(root)fail("invalid-source");root=element;}
      i=gt+1;continue;
    }
    // Start tag: scan to the closing `>` outside quoted attribute values.
    let j=lt+1,quote="";
    for(;j<source.length;j++){const c=source[j]!;if(quote){if(c===quote)quote="";else if(c==="<")fail("invalid-source");}else if(c==='"'||c==="'")quote=c;else if(c===">")break;else if(c==="<")fail("invalid-source");}
    if(j>=source.length)fail("invalid-source");
    let body=source.slice(lt+1,j);const selfClosing=body.endsWith("/");if(selfClosing)body=body.slice(0,-1);
    const nameMatch=/^[^\t\n\r />]+/.exec(body);if(!nameMatch)fail("invalid-source");
    const qname=nameMatch[0];let rest=body.slice(qname.length);
    const raw:[string,string][]=[];
    const attrPattern=/^[\t\n\r ]+([^\t\n\r =]+)[\t\n\r ]*=[\t\n\r ]*(?:"([^"]*)"|'([^']*)')/;
    for(;;){
      const m=attrPattern.exec(rest);if(!m)break;
      if(raw.length>=docxXmlLimits.attributes)fail("resource-limit");
      raw.push([m[1]!,decodeEntities((m[2]??m[3]??"").replace(/[\t\n\r]/g," "))]);rest=rest.slice(m[0].length);
    }
    if(/[^\t\n\r ]/.test(rest))fail("invalid-source");
    const parentScope=stack.at(-1)?.scope??rootScope;let scope=parentScope;
    for(const [name,value] of raw){
      if(name==="xmlns"||name.startsWith("xmlns:")){
        if(scope===parentScope)scope=new Map(parentScope);
        const prefix=name==="xmlns"?"":name.slice(6);
        if(prefix&&(!ncName.test(prefix)||value===""))fail("invalid-source");
        if(prefix==="xmlns"||(prefix==="xml")!==(value===XML_NS)||value===XMLNS_NS)fail("invalid-source");
        (scope as Map<string,string>).set(prefix,value);
      }
    }
    const {ns,local}=resolve(qname,scope,false),attrs=new Map<string,string>();
    for(const [name,value] of raw){
      if(name==="xmlns"||name.startsWith("xmlns:"))continue;
      const resolved=resolve(name,scope,true),key=resolved.ns?`{${resolved.ns}}${resolved.local}`:resolved.local;
      if(attrs.has(key))fail("invalid-source");attrs.set(key,value);
    }
    budget.element();
    const el={ns,local,attrs,children:[] as (XmlElement|string)[]};
    if(stack.length)stack.at(-1)!.el.children.push(el);else if(root)fail("invalid-source");
    if(selfClosing){if(!stack.length)root=el;}
    else{if(stack.length>=docxXmlLimits.depth)fail("resource-limit");stack.push({el,qname,scope});}
    i=j+1;
  }
  if(stack.length||!root)fail("invalid-source");
  return root;
}

// --- Navigation helpers ---------------------------------------------------------------------
export function isEl(node:XmlElement|string|undefined,ns:string,local?:string):node is XmlElement {
  return typeof node==="object"&&node.ns===ns&&(local===undefined||node.local===local);
}
export function child(el:XmlElement|undefined,ns:string,local:string):XmlElement|undefined {
  if(!el)return undefined;for(const c of el.children)if(typeof c==="object"&&c.ns===ns&&c.local===local)return c;return undefined;
}
export function children(el:XmlElement|undefined,ns:string,local?:string):XmlElement[] {
  if(!el)return[];return el.children.filter((c):c is XmlElement=>typeof c==="object"&&c.ns===ns&&(local===undefined||c.local===local));
}
export function elements(el:XmlElement|undefined):XmlElement[]{return el?el.children.filter((c):c is XmlElement=>typeof c==="object"):[];}
export function attr(el:XmlElement|undefined,ns:string,local:string):string|undefined{return el?.attrs.get(ns?`{${ns}}${local}`:local);}
export function textOf(el:XmlElement):string{return el.children.map(c=>typeof c==="string"?c:textOf(c)).join("");}

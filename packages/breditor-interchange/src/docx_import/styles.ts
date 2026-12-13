/**
 * WordprocessingML style and numbering definitions, resolved into the small property sets the
 * mapper reads. Style inheritance (`w:basedOn`) and numbering-style links are followed with a
 * bounded, cycle-safe walk.
 */
import {NS} from "./package.js";
import {attr,child,children,type XmlElement} from "./xml.js";
import {listQuoteLevelOf,listQuoteStyle} from "../docx/quote_style.js";
import {docxTableCaptionStyles} from "../table_presentation.js";

const W=NS.w;
const maxChain=32;
export const wAttr=(el:XmlElement|undefined,local:string)=>attr(el,W,local);
/** OOXML `ST_OnOff`: absent element = undefined, otherwise true unless the value is false/0/off. */
export function onOff(el:XmlElement|undefined):boolean|undefined {
  if(!el)return undefined;const v=wAttr(el,"val");return v===undefined||!["0","false","off"].includes(v.toLowerCase());
}
export function intAttr(el:XmlElement|undefined,local:string):number|undefined {
  const v=wAttr(el,local);if(v===undefined||!/^-?\d{1,10}$/.test(v.trim()))return undefined;const n=Number(v.trim());return Number.isSafeInteger(n)?n:undefined;
}

export type SemanticStyle="heading"|"title"|"quote"|"caption"|"table-caption-above"|"table-caption-below"|"code"|"breditor-code"|"rule"|"toc"|"list"|"table-separator";
interface StyleDef {readonly id:string;readonly type:string;readonly name:string;readonly basedOn:string|undefined;readonly pPr:XmlElement|undefined;readonly rPr:XmlElement|undefined;readonly isDefault:boolean}

export class Styles {
  readonly byId=new Map<string,StyleDef>();
  readonly docRPr:XmlElement|undefined;readonly docPPr:XmlElement|undefined;
  readonly defaultParagraph:string|undefined;
  constructor(xml:XmlElement|undefined) {
    const defaults=child(xml,W,"docDefaults");
    this.docRPr=child(child(defaults,W,"rPrDefault"),W,"rPr");this.docPPr=child(child(defaults,W,"pPrDefault"),W,"pPr");
    let defaultParagraph:string|undefined;
    for(const s of children(xml,W,"style")){
      const id=wAttr(s,"styleId");if(!id||this.byId.has(id))continue;
      const type=wAttr(s,"type")??"paragraph",isDefault=["1","true","on"].includes((wAttr(s,"default")??"").toLowerCase());
      this.byId.set(id,{id,type,name:(wAttr(child(s,W,"name"),"val")??id).toLowerCase(),basedOn:wAttr(child(s,W,"basedOn"),"val"),pPr:child(s,W,"pPr"),rPr:child(s,W,"rPr"),isDefault});
      if(type==="paragraph"&&isDefault&&defaultParagraph===undefined)defaultParagraph=id;
    }
    this.defaultParagraph=defaultParagraph;
  }
  /** Inheritance chain, most general first. */
  chain(id:string|undefined,type:string):StyleDef[] {
    const out:StyleDef[]=[],seen=new Set<string>();let current=id;
    while(current!==undefined&&!seen.has(current)&&out.length<maxChain){
      seen.add(current);const s=this.byId.get(current);if(!s||s.type!==type)break;out.unshift(s);current=s.basedOn;
    }
    return out;
  }
  /** The semantic role of a paragraph style, from its own or an ancestor's built-in name. */
  semantic(id:string|undefined):{role:SemanticStyle;level?:number}|undefined {
    const chain=this.chain(id,"paragraph");
    if(!chain.length&&id!==undefined)return semanticName(id.toLowerCase().replace(/(\D)(\d)$/,"$1 $2"),id);
    for(let i=chain.length-1;i>=0;i--){const found=semanticName(chain[i]!.name,chain[i]!.id);if(found)return found;}
    return undefined;
  }
  listQuoteLevel(id:string|undefined):number|undefined {
    const level=listQuoteLevelOf(id);
    if(id===undefined||level===undefined)return undefined;
    const style=this.byId.get(id),expected=listQuoteStyle(level);
    if(style?.type==="paragraph"&&style.name===expected.name.toLowerCase()&&style.basedOn===expected.base)return level;
    return undefined;
  }
  /** Outline level (0–9) declared by a paragraph style chain. */
  outlineLevel(id:string|undefined):number|undefined {
    let level:number|undefined;for(const s of this.chain(id,"paragraph")){const v=intAttr(child(s.pPr,W,"outlineLvl"),"val");if(v!==undefined)level=v;}return level;
  }
  numPr(id:string|undefined):{numId:number|undefined;ilvl:number|undefined}|undefined {
    let numId:number|undefined,ilvl:number|undefined,found=false;
    for(const s of this.chain(id,"paragraph")){const n=child(s.pPr,W,"numPr");if(!n)continue;found=true;numId=intAttr(child(n,W,"numId"),"val")??numId;ilvl=intAttr(child(n,W,"ilvl"),"val")??ilvl;}
    return found?{numId,ilvl}:undefined;
  }
  /** Run property elements a paragraph style contributes (most general first). */
  paragraphRPr(id:string|undefined):XmlElement[]{return this.chain(id,"paragraph").flatMap(s=>s.rPr?[s.rPr]:[]);}
  paragraphPPr(id:string|undefined):XmlElement[]{return this.chain(id,"paragraph").flatMap(s=>s.pPr?[s.pPr]:[]);}
  characterRPr(id:string|undefined):XmlElement[]{return this.chain(id,"character").flatMap(s=>s.rPr?[s.rPr]:[]);}
  characterName(id:string|undefined):string|undefined{const s=id===undefined?undefined:this.byId.get(id);return s?.type==="character"?s.name:id?.toLowerCase();}
  /** A numbering style's own `w:numPr/w:numId` (for `w:numStyleLink`). */
  numberingStyleNum(id:string):number|undefined{const s=this.byId.get(id);return s?intAttr(child(child(s.pPr,W,"numPr"),W,"numId"),"val"):undefined;}
}

function semanticName(name:string,id:string):{role:SemanticStyle;level?:number}|undefined {
  const heading=/^heading ?([1-9])$/.exec(name);if(heading)return{role:"heading",level:Number(heading[1])};
  const toc=/^toc ?(?:[1-9]|heading)$/.exec(name);if(toc)return{role:"toc"};
  switch(name){
    case "title":return{role:"title"};
    case "quote":case "intense quote":case "quotations":case "block text":return{role:"quote"};
    case "caption":return{role:"caption"};
    case "breditor code block":return{role:"breditor-code"};
    case "html preformatted":case "source code":case "preformatted text":case "plain text":return{role:"code"};
    case "breditor horizontal rule":case "horizontal line":return{role:"rule"};
    case "list paragraph":return{role:"list"};
    case "breditor table separator":return{role:"table-separator"};
  }
  if(id==="BreditorCodeBlock")return{role:"breditor-code"};
  if(id==="BreditorTableSeparator")return{role:"table-separator"};
  if(id===docxTableCaptionStyles[1]||name==="breditor table caption above")return{role:"table-caption-above"};
  if(id===docxTableCaptionStyles[2]||name==="breditor table caption below")return{role:"table-caption-below"};
  return undefined;
}

// --- Numbering ------------------------------------------------------------------------------
export interface ListLevel {
  readonly format:string;readonly text:string;readonly start:number;
  /** Text indent (`w:ind/@w:left` or `@w:start`) in twips, if declared. */
  readonly indent:number|undefined;
  /** `w:isLgl`: Word's legal numbering (every level decimal). */
  readonly legal?:boolean;
}
export interface NumberingLevel {readonly abstractId:string;readonly level:ListLevel;readonly startOverride:number|undefined}

function readLevels(el:XmlElement|undefined):Map<number,ListLevel> {
  const out=new Map<number,ListLevel>();
  for(const lvl of children(el,W,"lvl")){
    const ilvl=intAttr(lvl,"ilvl");if(ilvl===undefined||ilvl<0||ilvl>8||out.has(ilvl))continue;
    out.set(ilvl,readLevel(lvl));
  }
  return out;
}
function readLevel(lvl:XmlElement):ListLevel {
  const ind=child(child(lvl,W,"pPr"),W,"ind");
  return Object.freeze({format:wAttr(child(lvl,W,"numFmt"),"val")??"decimal",text:wAttr(child(lvl,W,"lvlText"),"val")??"",start:intAttr(child(lvl,W,"start"),"val")??1,indent:intAttr(ind,"left")??intAttr(ind,"start"),legal:child(lvl,W,"isLgl")!==undefined});
}

export class Numbering {
  #abstracts=new Map<string,{levels:Map<number,ListLevel>;styleLink:string|undefined}>();
  #nums=new Map<number,{abstractId:string;overrides:Map<number,{start:number|undefined;level:ListLevel|undefined}>}>();
  constructor(xml:XmlElement|undefined,private readonly styles:Styles) {
    for(const a of children(xml,W,"abstractNum")){
      const id=wAttr(a,"abstractNumId");if(id===undefined||this.#abstracts.has(id))continue;
      this.#abstracts.set(id,{levels:readLevels(a),styleLink:wAttr(child(a,W,"numStyleLink"),"val")});
    }
    for(const n of children(xml,W,"num")){
      const id=intAttr(n,"numId"),abstractId=wAttr(child(n,W,"abstractNumId"),"val");if(id===undefined||abstractId===undefined||this.#nums.has(id))continue;
      const overrides=new Map<number,{start:number|undefined;level:ListLevel|undefined}>();
      for(const o of children(n,W,"lvlOverride")){
        const ilvl=intAttr(o,"ilvl");if(ilvl===undefined||ilvl<0||ilvl>8)continue;
        const lvl=child(o,W,"lvl");overrides.set(ilvl,{start:intAttr(child(o,W,"startOverride"),"val"),level:lvl?readLevel(lvl):undefined});
      }
      this.#nums.set(id,{abstractId,overrides});
    }
  }
  /** Resolve one paragraph's numbering; `numId` 0 (or unknown) means "not numbered". */
  resolve(numId:number,ilvl:number):NumberingLevel|undefined {
    const num=this.#nums.get(numId);if(!num||ilvl<0||ilvl>8)return undefined;
    let abstractId=num.abstractId,abstract=this.#abstracts.get(abstractId);
    // `w:numStyleLink` defers to the numbering style's own num (one bounded indirection).
    if(abstract?.styleLink!==undefined){
      const linked=this.styles.numberingStyleNum(abstract.styleLink),target=linked===undefined?undefined:this.#nums.get(linked);
      if(target&&target.abstractId!==abstractId){abstractId=target.abstractId;abstract=this.#abstracts.get(abstractId);}
    }
    const override=num.overrides.get(ilvl),level=override?.level??abstract?.levels.get(ilvl);
    if(!level)return undefined;
    return{abstractId,level,startOverride:override?.start};
  }
}

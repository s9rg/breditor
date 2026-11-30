/**
 * Opt-in footnote extension (Rust `rich_content/footnote_v1.rs`, docs/FOOTNOTES.md).
 * This package has no runtime dependency, so the authoring policy is an identical copy of
 * `@breditor/experimental-rich-content`'s `footnote.ts` (a parity test compares them). Native
 * admission (the byte bounds) stays authoritative.
 *
 * A reference is a format on its anchor text; each maximal run of one equal literal is one
 * reference. Numbers are derived in output order and never stored.
 */
import type {Literal,Node} from "./wire.js";

export const footnoteFormat="breditor-footnote/footnote";
export const footnoteIdProperty="breditor-footnote/id";
export const footnoteTextProperty="breditor-footnote/text";
const forbidden=/[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/u;
const space="[\\t\\n\\v\\f\\r \\u0085\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000]";
const edge=new RegExp(`^${space}|${space}$`,"u");
const identity=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const encoder=new TextEncoder();
export function isFootnoteId(value:unknown):value is string{return typeof value==="string"&&identity.test(value);}
export function isFootnoteText(value:unknown):value is string{
 if(typeof value!=="string"||!value||edge.test(value)||forbidden.test(value))return false;
 for(const scalar of value){const unit=scalar.charCodeAt(0);if(scalar.length===1&&unit>=0xd800&&unit<=0xdfff)return false;}
 return encoder.encode(value).length<=4096;
}
export interface Footnote {readonly id:string;readonly text:string}
export function footnoteOf(format:Literal):Footnote|undefined{
 if(format.type!==footnoteFormat||Object.keys(format.properties).length!==2)return undefined;
 const id=format.properties[footnoteIdProperty],text=format.properties[footnoteTextProperty];
 return isFootnoteId(id)&&isFootnoteText(text)?{id,text}:undefined;
}
export function footnoteLiteral(footnote:Footnote):Literal{return {type:footnoteFormat,properties:{[footnoteIdProperty]:footnote.id,[footnoteTextProperty]:footnote.text}};}
export function hasFootnotes(nodes:readonly Node[]):boolean{return nodes.some(n=>n.kind==="text"&&n.formats.some(f=>f.type===footnoteFormat));}
type Run=Extract<Node,{kind:"text"}>;
/**
 * Plain nodes and references. A reference's runs have the literal removed. A literal outside the
 * policy is removed from its run (the caller reports `removed-content`) and the text stays plain.
 */
export function footnoteUnits(nodes:readonly Node[],dropped:()=>void):({kind:"nodes";nodes:Node[]}|{kind:"footnote";footnote:Footnote;runs:Run[]})[]{
 const out:({kind:"nodes";nodes:Node[]}|{kind:"footnote";footnote:Footnote;runs:Run[]})[]=[];
 const strip=(node:Run):Run=>({...node,formats:node.formats.filter(f=>f.type!==footnoteFormat)});
 const of=(node:Node)=>{if(node.kind!=="text")return undefined;const literal=node.formats.find(f=>f.type===footnoteFormat);return literal?{literal,footnote:footnoteOf(literal)}:undefined;};
 const plain=(node:Node)=>{const last=out.at(-1);if(last?.kind==="nodes")last.nodes.push(node);else out.push({kind:"nodes",nodes:[node]});};
 for(let index=0;index<nodes.length;){
  const node=nodes[index]!,found=of(node);
  if(!found){plain(node);index++;continue;}
  if(!found.footnote){dropped();plain(strip(node as Run));index++;continue;}
  const value=found.footnote,runs:Run[]=[];
  while(index<nodes.length){const next=of(nodes[index]!);if(!next?.footnote||next.footnote.id!==value.id||next.footnote.text!==value.text)break;runs.push(strip(nodes[index] as Run));index++;}
  out.push({kind:"footnote",footnote:value,runs});
 }
 return out;
}
/** HTML ids of an exported note and its reference. */
export const footnoteNoteId=(number:number)=>`fn-${number}`,footnoteRefId=(number:number)=>`fnref-${number}`;
/** The last grapheme cluster of a string (UTF-16 length), for attaching an imported reference. */
const segmenter=typeof Intl!=="undefined"&&typeof Intl.Segmenter==="function"?new Intl.Segmenter(undefined,{granularity:"grapheme"}):undefined;
export function lastGraphemeLength(value:string):number{
 if(!value)return 0;
 if(segmenter){let last=0;for(const part of segmenter.segment(value))last=part.segment.length;return last;}
 const low=value.charCodeAt(value.length-1),high=value.length>=2?value.charCodeAt(value.length-2):0;
 return low>=0xdc00&&low<=0xdfff&&high>=0xd800&&high<=0xdbff?2:1;
}

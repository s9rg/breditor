/**
 * Rich V6 merge fields and template slots (docs/RICH_LANGUAGE_V6.md slice 19). This package has no runtime dependency,
 * so the laws are an identical copy of `@breditor/experimental-rich-content`'s `templates.ts` (a parity test compares
 * them). Native admission stays authoritative.
 *
 * HTML (export, and the only shape import recognizes):
 * `<span data-merge-field="name" data-default="…">label</span>` (no `data-default` without a default) and
 * `<div data-template-slot="name" data-label="…" data-required>flow</div>` (`data-required` only for a required slot).
 */
import type {Literal,Node} from "./wire.js";

export const mergeFieldFormat="breditor/merge-field",templateSlotKind="breditor/template-slot";
const NAME="breditor/field-name",LABEL="breditor/field-label",DEFAULT="breditor/field-default";
const SLOT_NAME="breditor/slot-name",SLOT_LABEL="breditor/slot-label",SLOT_REQUIRED="breditor/slot-required";
const encoder=new TextEncoder();
const namePattern=/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;
const forbidden=/[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/u;
const space="[\\t\\n\\v\\f\\r \\u0085\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000]";
const edge=new RegExp(`^${space}|${space}$`,"u");
const loneSurrogate=/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;
export function isFieldName(value:unknown):value is string{return typeof value==="string"&&namePattern.test(value);}
export function isFieldLabel(value:unknown):value is string{
 return typeof value==="string"&&value!==""&&!edge.test(value)&&!forbidden.test(value)&&!loneSurrogate.test(value)&&encoder.encode(value).length<=256;
}
export function isFieldValue(value:unknown):value is string{
 return typeof value==="string"&&!forbidden.test(value)&&!loneSurrogate.test(value)&&encoder.encode(value).length<=1024;
}
export interface FieldValue {readonly name:string;readonly label:string;readonly default?:string}
export function fieldOf(format:Literal):FieldValue|undefined{
 if(format.type!==mergeFieldFormat)return undefined;
 const keys=Object.keys(format.properties),name=format.properties[NAME],label=format.properties[LABEL],fallback=format.properties[DEFAULT];
 if(keys.some(key=>key!==NAME&&key!==LABEL&&key!==DEFAULT)||!isFieldName(name)||!isFieldLabel(label))return undefined;
 if(fallback===undefined)return {name,label};
 return isFieldValue(fallback)?{name,label,default:fallback}:undefined;
}
export function fieldLiteral(value:FieldValue):Literal{return {type:mergeFieldFormat,properties:{[NAME]:value.name,[LABEL]:value.label,...(value.default!==undefined?{[DEFAULT]:value.default}:{})}};}
/** The exact export span: its text (which HTML white space processing cannot change) is the label. */
export function fieldFromSpan(tag:string,attribute:(name:string)=>string|undefined,text:string):Literal|undefined{
 if(tag!=="span")return undefined;
 const name=attribute("data-merge-field"),fallback=attribute("data-default");
 if(name===undefined||!isFieldName(name)||!isFieldLabel(text)||/[\t\n\f\r]| {2}/.test(text)||fallback!==undefined&&!isFieldValue(fallback))return undefined;
 return fieldLiteral({name,label:text,...(fallback!==undefined?{default:fallback}:{})});
}
export interface SlotValue {readonly name:string;readonly label:string;readonly required:boolean}
export function slotOf(node:Extract<Node,{kind:"element"}>):SlotValue|undefined{
 if(node.type!==templateSlotKind)return undefined;
 const name=node.properties[SLOT_NAME],label=node.properties[SLOT_LABEL],required=node.properties[SLOT_REQUIRED];
 return isFieldName(name)&&isFieldLabel(label)&&(required===undefined||required===true)?{name,label,required:required===true}:undefined;
}
export function slotProperties(value:SlotValue):Record<string,string|true>{return {[SLOT_NAME]:value.name,[SLOT_LABEL]:value.label,...(value.required?{[SLOT_REQUIRED]:true as const}:{})};}
/** The slot an exported `<div data-template-slot>` carries, or `undefined` (ordinary conversion continues). */
export function slotFromDiv(tag:string,attribute:(name:string)=>string|undefined):SlotValue|undefined{
 if(tag!=="div")return undefined;
 const name=attribute("data-template-slot"),label=attribute("data-label"),required=attribute("data-required");
 return isFieldName(name)&&isFieldLabel(label)&&(required===undefined||required==="")?{name,label,required:required!==undefined}:undefined;
}
type Run=Extract<Node,{kind:"text"}>;
export type FieldUnit={kind:"nodes";nodes:Node[]}|{kind:"field";field:FieldValue;pieces:Run[]};
export function hasMergeField(nodes:readonly Node[]):boolean{return nodes.some(node=>node.kind==="text"&&node.formats.some(format=>format.type===mergeFieldFormat));}
/** Whole field units (consecutive runs of one literal that are whole copies of its label) among other nodes. */
export function fieldUnits(nodes:readonly Node[]):FieldUnit[]{
 const out:FieldUnit[]=[];
 const plain=(node:Node)=>{const last=out.at(-1);if(last?.kind==="nodes")last.nodes.push(node);else out.push({kind:"nodes",nodes:[node]});};
 const literal=(node:Node)=>node.kind==="text"?node.formats.find(format=>format.type===mergeFieldFormat):undefined;
 for(let index=0;index<nodes.length;){
  const first=literal(nodes[index]!),field=first&&fieldOf(first);
  if(!first||!field){plain(nodes[index]!);index++;continue;}
  const key=JSON.stringify(first);let end=index+1;
  while(end<nodes.length&&JSON.stringify(literal(nodes[end]!))===key)end++;
  const stretch=nodes.slice(index,end) as Run[],unit=field.label,text=stretch.map(run=>run.text).join("");index=end;
  if(text.length%unit.length!==0||text!==unit.repeat(text.length/unit.length)){for(const node of stretch)plain(node);continue;}
  let pieces:Run[]=[],filled=0;
  for(const run of stretch){
   const formats=run.formats.filter(format=>format.type!==mergeFieldFormat);let rest=run.text;
   while(rest){const take=Math.min(rest.length,unit.length-filled);pieces.push({...run,text:rest.slice(0,take),formats});rest=rest.slice(take);filled+=take;if(filled===unit.length){out.push({kind:"field",field,pieces});pieces=[];filled=0;}}
  }
 }
 return out;
}
/** Markdown and other targets without fields or slots: each field keeps its label as plain text and each slot its
 * content, reporting `loss` once per field unit and slot. */
export function withoutTemplates(nodes:readonly Node[],loss:()=>void):Node[]{
 return nodes.flatMap((node):Node[]=>{
  if(node.kind==="text"){if(!node.formats.some(format=>format.type===mergeFieldFormat))return [node];loss();return [{...node,formats:node.formats.filter(format=>format.type!==mergeFieldFormat)}];}
  const children=withoutTemplates(node.children,loss);
  if(node.type===templateSlotKind){loss();return children;}
  return [{...node,children}];
 });
}

// Rich V6 merge fields and template slots (docs/RICH_LANGUAGE_V6.md slice 19): the field and slot laws, whole-unit
// grouping, and the merge read. Rust owns the grammar, the commands and history; this module mirrors the laws for
// rendering and forms, and `mergeRichTemplate` is the read that never edits a document.
//
// A merge field is the `breditor/merge-field` format on an immutable unit whose text is exactly its label (as a
// mention's text is its prefix and label). A template slot is a `breditor/template-slot` flow container.
import type {FormatLiteral} from "./core.js";
import type {AstNode,ElementNode,TextNode} from "./model.js";

export const richMergeFieldFormat="breditor/merge-field";
export const richFieldNameProperty="breditor/field-name";
export const richFieldLabelProperty="breditor/field-label";
export const richFieldDefaultProperty="breditor/field-default";
export const richTemplateSlotKind="breditor/template-slot";
export const richSlotNameProperty="breditor/slot-name";
export const richSlotLabelProperty="breditor/slot-label";
export const richSlotRequiredProperty="breditor/slot-required";
export const richMergeFieldClass="breditor-merge-field";
export const richTemplateSlotClass="breditor-template-slot";
export const richFieldDefaultMaxBytes=1024;

const encoder=new TextEncoder();
const namePattern=/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;
// Controls (C0, DEL, C1), line/paragraph separators and bidi embedding/override/isolate controls.
const forbidden=/[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/u;
// Unicode White_Space exactly as Rust `char::is_whitespace`.
const space="[\\t\\n\\v\\f\\r \\u0085\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000]";
const edge=new RegExp(`^${space}|${space}$`,"u");
const loneSurrogate=/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;

/** A field or slot name: `[A-Za-z_][A-Za-z0-9_.-]{0,63}`. */
export function isRichFieldName(value:unknown):value is string{return typeof value==="string"&&namePattern.test(value);}
/** A field or slot label: 1–256 UTF-8 bytes of plain text without edge white space (the mention label law). */
export function isRichFieldLabel(value:unknown):value is string{
 return typeof value==="string"&&value!==""&&!edge.test(value)&&!forbidden.test(value)&&!loneSurrogate.test(value)&&encoder.encode(value).length<=256;
}
/** A field default or merge value: 0–1024 UTF-8 bytes of plain text (never parsed as markup). */
export function isRichFieldValue(value:unknown):value is string{
 return typeof value==="string"&&!forbidden.test(value)&&!loneSurrogate.test(value)&&encoder.encode(value).length<=richFieldDefaultMaxBytes;
}

export interface RichMergeField {readonly name:string;readonly label:string;readonly default?:string}
/** The admitted field of one literal (exactly its required and optional properties), or `undefined`. */
export function mergeFieldOf(format:FormatLiteral):RichMergeField|undefined{
 if(format.type!==richMergeFieldFormat)return undefined;
 const keys=Object.keys(format.properties),name=format.properties[richFieldNameProperty],label=format.properties[richFieldLabelProperty],fallback=format.properties[richFieldDefaultProperty];
 if(keys.some(key=>key!==richFieldNameProperty&&key!==richFieldLabelProperty&&key!==richFieldDefaultProperty))return undefined;
 if(!isRichFieldName(name)||!isRichFieldLabel(label))return undefined;
 if(fallback===undefined)return {name,label};
 return isRichFieldValue(fallback)?{name,label,default:fallback}:undefined;
}
/** The literal of `field`. */
export function mergeFieldFormat(field:RichMergeField):FormatLiteral{
 if(!isRichFieldName(field.name)||!isRichFieldLabel(field.label)||field.default!==undefined&&!isRichFieldValue(field.default))throw new TypeError("A merge field needs a name token, a 1-256 byte label and an optional plain default of at most 1024 bytes");
 return {type:richMergeFieldFormat,properties:{[richFieldNameProperty]:field.name,[richFieldLabelProperty]:field.label,...(field.default!==undefined?{[richFieldDefaultProperty]:field.default}:{})}};
}
export interface RichTemplateSlot {readonly name:string;readonly label:string;readonly required:boolean}
/** A stored slot's name, label and required flag, or `undefined`. */
export function templateSlotOf(node:ElementNode):RichTemplateSlot|undefined{
 if(node.type!==richTemplateSlotKind)return undefined;
 const name=node.properties[richSlotNameProperty],label=node.properties[richSlotLabelProperty],required=node.properties[richSlotRequiredProperty];
 if(!isRichFieldName(name)||!isRichFieldLabel(label)||required!==undefined&&required!==true)return undefined;
 return {name,label,required:required===true};
}

export type RichFieldUnit<R extends TextNode>={kind:"run";run:R}|{kind:"field";field:RichMergeField;pieces:R[]};
/**
 * Split runs into ordinary runs and whole field units. Consecutive runs carrying one literal are whole copies of its
 * label, each copy one unit of styled pieces (without the field literal); a stretch that is not whole copies stays
 * ordinary runs, as for mentions.
 */
export function groupMergeFieldRuns<R extends TextNode>(runs:readonly R[]):RichFieldUnit<R>[]{
 const out:RichFieldUnit<R>[]=[];
 const literal=(run:R)=>run.formats.find(format=>format.type===richMergeFieldFormat);
 for(let index=0;index<runs.length;){
  const first=literal(runs[index]!),field=first&&mergeFieldOf(first);
  if(!first||!field){out.push({kind:"run",run:runs[index]!});index++;continue;}
  const key=JSON.stringify(first);let end=index+1;
  while(end<runs.length&&JSON.stringify(literal(runs[end]!))===key)end++;
  const stretch=runs.slice(index,end),text=stretch.map(run=>run.text).join(""),unit=field.label;
  index=end;
  if(text.length%unit.length!==0||text!==unit.repeat(text.length/unit.length)){for(const run of stretch)out.push({kind:"run",run});continue;}
  let pieces:R[]=[],filled=0;
  for(const run of stretch){
   const formats=run.formats.filter(format=>format.type!==richMergeFieldFormat);let rest=run.text;
   while(rest){
    const take=Math.min(rest.length,unit.length-filled);pieces.push({...run,text:rest.slice(0,take),formats});rest=rest.slice(take);filled+=take;
    if(filled===unit.length){out.push({kind:"field",field,pieces});pieces=[];filled=0;}
   }
  }
 }
 return out;
}

export type RichMergeReport={readonly kind:"missing-value";readonly name:string}|{readonly kind:"empty-required-slot";readonly name:string};
export interface RichMergeResult {readonly root:ElementNode;readonly reports:readonly RichMergeReport[]}
const visible=new Set(["breditor/image","breditor/embed","breditor/custom-block","breditor/horizontal-rule"]);
function isEmpty(node:ElementNode):boolean{
 return node.children.every(child=>child.kind==="text"?!/\S/u.test(child.text):!visible.has(child.type)&&isEmpty(child));
}
/**
 * Merge `values` into a document root without editing it (the read behind `mergeDocument`). Each field unit becomes
 * its value (or its default) as plain text keeping the unit's first piece styles; a field with neither keeps its label
 * as plain text and is reported once per name. Each slot becomes its content; an empty required slot is reported.
 * Values are host plain text of at most 1024 bytes and are never parsed as markup.
 */
export function mergeRichTemplate(root:ElementNode,values:Readonly<Record<string,string>>):RichMergeResult{
 if(typeof values!=="object"||values===null||Array.isArray(values))throw new TypeError("Merge values must be an object of field names to plain text");
 for(const [name,value] of Object.entries(values))if(!isRichFieldName(name)||!isRichFieldValue(value))throw new TypeError(`Merge value ${JSON.stringify(name.slice(0,64))} must be plain text of at most 1024 bytes for a field name`);
 const reports:RichMergeReport[]=[],missing=new Set<string>();
 const merged=(node:ElementNode):AstNode[]=>{
  const slot=templateSlotOf(node);
  if(slot&&slot.required&&isEmpty(node))reports.push({kind:"empty-required-slot",name:slot.name});
  const runs=node.children.every(child=>child.kind==="text");
  let children:AstNode[];
  if(runs&&node.children.length){
   children=[];
   for(const unit of groupMergeFieldRuns(node.children as readonly TextNode[])){
    if(unit.kind==="run"){children.push(unit.run);continue;}
    const value=Object.hasOwn(values,unit.field.name)?values[unit.field.name]!:unit.field.default;
    if(value===undefined&&!missing.has(unit.field.name)){missing.add(unit.field.name);reports.push({kind:"missing-value",name:unit.field.name});}
    children.push({kind:"text",text:value??unit.field.label,formats:unit.pieces[0]!.formats});
   }
   children=joined(children);
  }else children=node.children.flatMap(child=>child.kind==="element"?merged(child):[child]);
  return slot?children:[{...node,children}];
 };
 return {root:merged(root)[0] as ElementNode,reports};
}
/** Drop empty runs and join neighbours with equal formats. */
function joined(nodes:readonly AstNode[]):AstNode[]{
 const out:AstNode[]=[];
 for(const node of nodes){
  if(node.kind==="text"&&!node.text)continue;
  const last=out[out.length-1];
  if(last?.kind==="text"&&node.kind==="text"&&JSON.stringify(last.formats)===JSON.stringify(node.formats)){out[out.length-1]={...last,text:last.text+node.text};continue;}
  out.push(node);
 }
 return out;
}

/** Live CSS: a field reads as one token; a slot is an outlined, labelled region. */
export const richTemplateStyles=`.${richMergeFieldClass}{border-radius:3px;padding:0 2px;background:#f3ead7;color:#5a3d08;white-space:nowrap}`+
 `.${richTemplateSlotClass}{border:1px dashed #b9a46a;border-radius:4px;padding:2px 6px;margin:6px 0}.${richTemplateSlotClass}::before{content:attr(data-label);display:block;font-size:.75em;color:#6b5a2b}`;

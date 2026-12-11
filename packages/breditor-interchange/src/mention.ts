/**
 * Rich V4 mention entities (Rust `rich_content/mention.rs`). This package has no runtime
 * dependency, so the grammar is an identical copy of `@breditor/experimental-rich-content`'s
 * `mention.ts` checks (a parity test compares them). Native admission stays authoritative.
 *
 * HTML shape (export, and the only shape import recognizes):
 * `<span class="breditor-mention" data-mention-kind="user|page|tag" data-mention-id="…">@label</span>`.
 * Rich V6 (slice 14) adds `data-mention-prefix="…"` after the id; the kind is then an open token
 * `[a-z][a-z0-9-]{0,31}` and the text is the stored prefix + label.
 */
import type {Literal,Node} from "./wire.js";

export const mentionFormat="breditor/mention";
const KIND="breditor/mention-kind",ID="breditor/mention-id",LABEL="breditor/mention-label",PREFIX="breditor/mention-prefix";
const kinds=["user","page","tag"];
const idPattern=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const forbidden=/[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/u;
const space="[\\t\\n\\v\\f\\r \\u0085\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000]";
const edge=new RegExp(`^${space}|${space}$`,"u");
const encoder=new TextEncoder();
export function isMentionKind(value:unknown):value is string{return typeof value==="string"&&kinds.includes(value);}
/** Rich V6 open kind token (Rust `RichMentionKind::parse_open`). */
export function isMentionOpenKind(value:unknown):value is string{return typeof value==="string"&&/^[a-z][a-z0-9-]{0,31}$/.test(value);}
// Rust `char::is_alphanumeric` is Unicode Alphabetic or Numeric (general category N).
const prefixScalar=new RegExp(`${space}|[\\p{Alphabetic}\\p{N}]`,"u");
/** Rich V6 prefix (Rust `RichMentionPrefix::try_new`): 1–4 scalars, ≤16 UTF-8 bytes, no white space, letters, digits or controls. */
export function isMentionPrefix(value:unknown):value is string{
 if(typeof value!=="string"||!value||forbidden.test(value))return false;
 const scalars=[...value];
 if(scalars.length>4||encoder.encode(value).length>16)return false;
 return scalars.every(scalar=>{const unit=scalar.charCodeAt(0);return !(scalar.length===1&&unit>=0xd800&&unit<=0xdfff)&&!prefixScalar.test(scalar);});
}
export function isMentionId(value:unknown):value is string{return typeof value==="string"&&idPattern.test(value);}
export function isMentionLabel(value:unknown):value is string{
 if(typeof value!=="string"||!value||edge.test(value)||forbidden.test(value))return false;
 for(const scalar of value){const unit=scalar.charCodeAt(0);if(scalar.length===1&&unit>=0xd800&&unit<=0xdfff)return false;}
 return encoder.encode(value).length<=256;
}
/** `prefix` is present exactly for a rich V6 mention. */
export interface MentionValue {readonly kind:string;readonly id:string;readonly label:string;readonly prefix?:string}
export function mentionOf(format:Literal):MentionValue|undefined{
 const count=Object.keys(format.properties).length;
 if(format.type!==mentionFormat||count!==3&&count!==4)return undefined;
 const kind=format.properties[KIND],id=format.properties[ID],label=format.properties[LABEL];
 if(!isMentionId(id)||!isMentionLabel(label))return undefined;
 if(count===3)return isMentionKind(kind)?{kind,id,label}:undefined;
 const prefix=format.properties[PREFIX];
 return isMentionOpenKind(kind)&&isMentionPrefix(prefix)?{kind,id,label,prefix}:undefined;
}
export function mentionLiteral(value:MentionValue):Literal{return {type:mentionFormat,properties:{[ID]:value.id,[KIND]:value.kind,[LABEL]:value.label,...(value.prefix!==undefined?{[PREFIX]:value.prefix}:{})}};}
/** The exact document text of one mention: its V6 prefix (or `@`) plus the label. */
export function mentionUnitText(value:MentionValue):string{return `${value.prefix??"@"}${value.label}`;}
/**
 * Recognize the exact export span. The text must be the prefix + a label that HTML whitespace
 * processing cannot change (no tab/newline/carriage return/form feed and no double space), so the
 * imported text is exactly the label snapshot; anything else stays ordinary text.
 *
 * Before V6 the prefix is `@` and the kind closed. `kinds` (a rich V6 target) admits an open kind
 * and stores `data-mention-prefix`; a span without one (V4/V5 output) imports with prefix `@`.
 */
export function mentionFromSpan(tag:string,attribute:(name:string)=>string|undefined,text:string,kinds=false):Literal|undefined{
 if(tag!=="span"||!(attribute("class")??"").split(/\s+/).includes("breditor-mention"))return undefined;
 const kind=attribute("data-mention-kind"),id=attribute("data-mention-id"),prefix=kinds?attribute("data-mention-prefix")??"@":"@";
 if(!(kinds?isMentionOpenKind(kind):isMentionKind(kind))||!isMentionId(id)||!isMentionPrefix(prefix)||!text.startsWith(prefix))return undefined;
 const label=text.slice(prefix.length);
 if(!isMentionLabel(label)||/[\t\n\f\r]| {2}/.test(label))return undefined;
 return mentionLiteral(kinds?{kind:kind as string,id,label,prefix}:{kind:kind as string,id,label});
}
type Run=Extract<Node,{kind:"text"}>;
/** Rich V6 inline math (slice 12c): the native format, its one property and the source law. */
export const inlineMathFormat="breditor/inline-math",inlineMathSourceProperty="breditor/math-source";
export function isInlineMathSource(source:unknown):source is string{return typeof source==="string"&&!/^\p{White_Space}*$/u.test(source)&&new TextEncoder().encode(source).length<=1024&&!/\p{Cc}/u.test(source);}
/** The admitted source of one inline math literal (exactly its one property), if any. */
export function inlineMathOf(format:Literal):string|undefined{
 if(format.type!==inlineMathFormat||Object.keys(format.properties).length!==1)return undefined;
 const source=format.properties[inlineMathSourceProperty];return isInlineMathSource(source)?source:undefined;
}
export function inlineMathLiteral(source:string):Literal{return {type:inlineMathFormat,properties:{[inlineMathSourceProperty]:source}};}
/** `<span class="math-inline" data-breditor-math="…">` (this exporter's form) whose text is exactly its source. */
export function inlineMathFromSpan(tag:string,attribute:(name:string)=>string|undefined,text:string):Literal|undefined{
 if(tag!=="span"||!(attribute("class")??"").split(/\s+/).includes("math-inline"))return undefined;
 const source=attribute("data-breditor-math");
 return isInlineMathSource(source)&&text===source?inlineMathLiteral(source):undefined;
}
export type AtomicUnit={kind:"node";node:Node}|{kind:"mention";mention:MentionValue;pieces:Run[]}|{kind:"math";source:string;pieces:Run[]};
/** Split text runs into ordinary runs and whole atomic units (prefix + label mentions and, unless `math` is false,
 * inline formulas), each a list of styled pieces. */
export function mentionUnits(nodes:readonly Node[],options:{readonly math:false}):Exclude<AtomicUnit,{kind:"math"}>[];
export function mentionUnits(nodes:readonly Node[],options?:{readonly math?:boolean}):AtomicUnit[];
export function mentionUnits(nodes:readonly Node[],options:{readonly math?:boolean}={}):AtomicUnit[]{
 const out:AtomicUnit[]=[],math=options.math!==false;
 const literal=(node:Node)=>node.kind==="text"?node.formats.find(format=>format.type===mentionFormat)??(math?node.formats.find(format=>format.type===inlineMathFormat):undefined):undefined;
 for(let index=0;index<nodes.length;){
  const first=literal(nodes[index]!),mention=first&&first.type===mentionFormat?mentionOf(first):undefined,source=first&&first.type===inlineMathFormat?inlineMathOf(first):undefined;
  if(!first||!mention&&source===undefined){out.push({kind:"node",node:nodes[index]!});index++;continue;}
  const key=JSON.stringify(first);let end=index+1;
  while(end<nodes.length&&JSON.stringify(literal(nodes[end]!))===key)end++;
  const stretch=nodes.slice(index,end) as Run[],unit=mention?mentionUnitText(mention):source!,text=stretch.map(run=>run.text).join("");
  if(text.length%unit.length!==0||text!==unit.repeat(text.length/unit.length)){for(const node of stretch)out.push({kind:"node",node});index=end;continue;}
  let pieces:Run[]=[],filled=0;
  for(const run of stretch){
   const formats=run.formats.filter(format=>format.type!==first.type);let rest=run.text;
   while(rest){const take=Math.min(rest.length,unit.length-filled);pieces.push({...run,text:rest.slice(0,take),formats});rest=rest.slice(take);filled+=take;if(filled===unit.length){out.push(mention?{kind:"mention",mention,pieces}:{kind:"math",source:source!,pieces});pieces=[];filled=0;}}
  }
  index=end;
 }
 return out;
}

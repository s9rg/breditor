/**
 * Host font-family, text-size and color policy for the standard inline V1 formats
 * (docs/FONT_AND_COLOR_POLICY.md).
 *
 * This is a line-for-line mirror of Rust `rich_content/standard_inline_value_policy_v1.rs`, which stays
 * authoritative and is exposed over Wasm as `richStandardInlineValuePolicyJson` /
 * `richStandardInlineValueAdmissionJson`. Both run the same fixture file
 * (`crates/breditor-core/tests/fixtures/standard-inline-value-policy-v1.json`), so the record grammar,
 * error codes, admissions and font matches cannot drift. The record is a host configuration: it never
 * changes the compiled schema, its fingerprint, stored documents or history. It narrows what toolbar
 * controls offer, what API commands may apply and what foreign imports keep.
 */
import type {FormatLiteral,RichCommand} from "./commands.js";
import type {RichPresentationModel} from "./model.js";
import {standardInlineKindsV1 as k,standardInlinePropertiesV1 as p} from "./standard_inline_v1.js";

export const standardInlineValuePolicyFormatV1="breditor/standard-inline-value-policy";
/** Deepest command or clipboard JSON nesting the policy guards inspect; anything deeper is refused (fail closed). */
export const standardInlineValueCommandMaxDepth=512;

export const standardInlineValuePolicyLimitsV1=Object.freeze({bytes:64*1024,families:4,stackNames:8,label:64,palette:32,matchNames:64});
export type StandardFontPresetToken="system"|"sans"|"serif"|"mono";
export type StandardColorSyntax="hex"|"rgb"|"hsl"|"named";
export type StandardInlineValueKind="text-color"|"background-color"|"text-size"|"font-family";
export type StandardInlineValueAdmission=Readonly<{kind:"kept"|"adjusted";value:number}>|Readonly<{kind:"rejected"}>;
export interface StandardFontMatch {readonly preset:StandardFontPresetToken;readonly first:boolean}
export interface StandardFontFamilyRecordV1 {readonly preset:StandardFontPresetToken;readonly label:string;readonly stack:readonly string[]}
export interface StandardPaletteEntryRecordV1 {readonly label:string;readonly color:string}
export type StandardColorValuesRecordV1=Readonly<{kind:"free"}>|Readonly<{kind:"palette";entries:readonly StandardPaletteEntryRecordV1[];offPalette:"nearest"|"reject"}>;
export interface StandardColorPolicyRecordV1 {readonly syntaxes:readonly StandardColorSyntax[];readonly values:StandardColorValuesRecordV1}
/** The canonical JSON record (`toJSON()` output). */
export interface StandardInlineValuePolicyRecordV1 {
 readonly format:typeof standardInlineValuePolicyFormatV1;readonly formatVersion:1;
 readonly fontFamily:Readonly<{families:readonly StandardFontFamilyRecordV1[];unlisted:"default"|"reject"}>;
 readonly textSize:Readonly<{unit:"px";minimum:number;maximum:number;step:number;outOfRange:"clamp"|"reject"}>;
 readonly textColor:StandardColorPolicyRecordV1;
 readonly backgroundColor:StandardColorPolicyRecordV1;
}
export type StandardInlineValuePolicyErrorCode="shape"|"format"|"font-families"|"label"|"font-stack"|"font-name-conflict"|"text-size-range"|"text-size-step"|"color-syntaxes"|"color-palette";
/** Common base of every value-policy failure. */
export class StandardInlineValueError extends TypeError {
 constructor(readonly code:StandardInlineValuePolicyErrorCode|"rejected",message:string){super(message);this.name="StandardInlineValueError";}
}
/** A malformed policy record; `code` equals the Rust `StandardInlineValuePolicyErrorV1::code()`. */
export class StandardInlineValuePolicyError extends StandardInlineValueError {
 declare readonly code:StandardInlineValuePolicyErrorCode;
 constructor(code:StandardInlineValuePolicyErrorCode){super(code,`Invalid standard inline value policy (${code})`);this.name="StandardInlineValuePolicyError";}
}
/** An API command introduced a standard inline value the policy rejects; nothing was applied. */
export class StandardInlineValueRejectedError extends StandardInlineValueError {
 declare readonly code:"rejected";
 constructor(readonly kind:StandardInlineValueKind,readonly value:unknown,reason:"value"|"depth"="value"){super("rejected",reason==="depth"?`The command nests deeper than ${standardInlineValueCommandMaxDepth} levels; the value policy refuses it`:`The configured ${kind} policy rejects this value`);this.name="StandardInlineValueRejectedError";}
}
/** Validated immutable policy. Construct only through `createStandardInlineValuePolicyV1`. */
export interface StandardInlineValuePolicyV1 {
 readonly format:typeof standardInlineValuePolicyFormatV1;readonly formatVersion:1;
 readonly record:StandardInlineValuePolicyRecordV1;
 toJSON():StandardInlineValuePolicyRecordV1;
 /** Authoritative-equivalent admission of one schema value. */
 admit(kind:StandardInlineValueKind,value:number):StandardInlineValueAdmission;
 /** Match unquoted foreign font-family names, in source order, against the configured stacks. */
 matchFontFamily(names:readonly string[]):StandardFontMatch|null;
 /** Foreign CSS syntaxes accepted for one color channel. */
 colorSyntaxes(channel:"text"|"background"):readonly StandardColorSyntax[];
}

const presets:readonly StandardFontPresetToken[]=["system","sans","serif","mono"];
const generics:Readonly<Record<StandardFontPresetToken,string>>={system:"system-ui",sans:"sans-serif",serif:"serif",mono:"monospace"};
const syntaxes:readonly StandardColorSyntax[]=["hex","rgb","hsl","named"];
const presetValue=(preset:StandardFontPresetToken)=>presets.indexOf(preset)+1;
const ascii=(s:string)=>s.replace(/[A-Z]/g,c=>c.toLowerCase());
const genericPreset=(name:string):StandardFontPresetToken|undefined=>presets.find(preset=>generics[preset]===ascii(name));
const fail=(code:StandardInlineValuePolicyErrorCode):never=>{throw new StandardInlineValuePolicyError(code);};

// --- Strict readers, in the Rust order ------------------------------------------------------
/** A JSON number token that serde_json does not read as an i64/u64 integer (`10.0`, `1e2`, beyond i64). */
class NonInteger {static readonly value=Object.freeze(new NonInteger());}
type Json=null|boolean|number|string|NonInteger|Json[]|{[key:string]:Json};
const i64=[-(2n**63n),2n**63n-1n] as const;
/**
 * JSON text reader that keeps the integer/non-integer distinction of the source tokens, as serde_json does.
 * `JSON.parse` has already accepted the syntax; this pass only re-reads it.
 */
function parseJson(text:string):Json{
 let i=0;
 const ws=()=>{while(i<text.length&&" \t\n\r".includes(text[i]!))i++;};
 const str=():string=>{const start=i;i++;while(text[i]!=="\"")i+=text[i]==="\\"?2:1;i++;return JSON.parse(text.slice(start,i)) as string;};
 const value=():Json=>{
  ws();const c=text[i]!;
  if(c==="{"){i++;const out:Record<string,Json>={};ws();if(text[i]==="}"){i++;return out;}
   for(;;){ws();const key=str();ws();i++;out[key]=value();ws();if(text[i++]==="}")return out;}}
  if(c==="["){i++;const out:Json[]=[];ws();if(text[i]==="]"){i++;return out;}for(;;){out.push(value());ws();if(text[i++]==="]")return out;}}
  if(c==="\"")return str();
  if(text.startsWith("true",i)){i+=4;return true;}if(text.startsWith("false",i)){i+=5;return false;}if(text.startsWith("null",i)){i+=4;return null;}
  const m=/^-?\d+(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i,i+400))!;i+=m[0].length;
  if(m[1]!==undefined||m[2]!==undefined)return NonInteger.value;
  const big=BigInt(m[0]);return big<i64[0]||big>i64[1]?NonInteger.value:Number(m[0]);
 };
 return value();
}
function object(value:Json,keys:readonly string[]):Record<string,Json>{
 if(!value||typeof value!=="object"||Array.isArray(value)||value instanceof NonInteger)return fail("shape");
 const own=Object.keys(value);if(own.length!==keys.length||keys.some(key=>!Object.hasOwn(value,key)))return fail("shape");
 return value;
}
const string=(value:Json|undefined):string=>typeof value==="string"?value:fail("shape");
/** i64 integers: exact up to 2^53 and still correctly ordered beyond it, which is all the range checks need. */
const integer=(value:Json|undefined):number=>typeof value==="number"&&Number.isInteger(value)&&Math.abs(value)<=9223372036854775807?value:fail("shape");
const array=(value:Json|undefined):Json[]=>Array.isArray(value)?value:fail("shape");
function outside<A extends string>(value:Json|undefined,adjust:A):A|"reject"{const token=string(value);return token==="reject"||token===adjust?token as A|"reject":fail("shape");}
function label(value:Json|undefined):string{
 const text=string(value),count=[...text].length;
 // Rust `str::trim` (Unicode White_Space): unlike `String.prototype.trim` it keeps U+FEFF.
 if(count===0||count>standardInlineValuePolicyLimitsV1.label||/^[\t\n\v\f\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]*$/.test(text)||/\p{Cc}/u.test(text))fail("label");
 return text;
}
// Unicode letter/digit words (Rust `char::is_alphabetic`/`is_numeric`), at most 64 UTF-8 bytes like the Rust owner.
const utf8Bytes=(value:string)=>new TextEncoder().encode(value).length;
const safeName=(name:string)=>name.length>0&&utf8Bytes(name)<=standardInlineValuePolicyLimitsV1.label&&/^-?\p{Alphabetic}[\p{Alphabetic}\p{N}_-]*(?: [\p{Alphabetic}\p{N}][\p{Alphabetic}\p{N}_-]*)*$/u.test(name);

function fontFamily(value:Json|undefined):StandardInlineValuePolicyRecordV1["fontFamily"]{
 const map=object(value??null,["families","unlisted"]);
 const families=array(map["families"]).map(entry=>{
  const fields=object(entry,["preset","label","stack"]),token=string(fields["preset"]);
  if(!presets.includes(token as StandardFontPresetToken))fail("shape");
  const name=label(fields["label"]),stack=array(fields["stack"]).map(string);
  return Object.freeze({preset:token as StandardFontPresetToken,label:name,stack:Object.freeze(stack)});
 });
 const unlisted=outside(map["unlisted"],"default");
 if(!families.length||families.length>presets.length)fail("font-families");
 families.forEach((family,index)=>{if(families.slice(0,index).some(f=>f.preset===family.preset))fail("font-families");});
 for(const family of families){
  const s=family.stack,last=s[s.length-1];
  const duplicate=s.some((name,i)=>s.slice(0,i).some(other=>ascii(other)===ascii(name)));
  if(!s.length||s.length>standardInlineValuePolicyLimitsV1.stackNames||!s.every(safeName)||duplicate||last===undefined||!genericPreset(last)||!s.some(name=>ascii(name)===generics[family.preset]))fail("font-stack");
 }
 families.forEach((family,index)=>{
  for(const name of family.stack.filter(n=>!genericPreset(n)))
   if(families.slice(0,index).some(other=>other.stack.some(o=>ascii(o)===ascii(name))))fail("font-name-conflict");
 });
 return Object.freeze({families:Object.freeze(families),unlisted});
}
function textSize(value:Json|undefined):StandardInlineValuePolicyRecordV1["textSize"]{
 const map=object(value??null,["unit","minimum","maximum","step","outOfRange"]);
 const unit=string(map["unit"]),minimum=integer(map["minimum"]),maximum=integer(map["maximum"]),step=integer(map["step"]),outOfRange=outside(map["outOfRange"],"clamp");
 if(unit!=="px"||minimum<8||maximum>96||minimum>maximum)fail("text-size-range");
 if(step<1||step>88||(maximum-minimum)%step!==0)fail("text-size-step");
 return Object.freeze({unit:"px",minimum,maximum,step,outOfRange});
}
function color(value:Json|undefined):StandardColorPolicyRecordV1{
 const map=object(value??null,["syntaxes","values"]);
 const tokens=array(map["syntaxes"]).map(v=>{const token=string(v);return syntaxes.includes(token as StandardColorSyntax)?token as StandardColorSyntax:fail("shape");});
 const raw=map["values"];if(!raw||typeof raw!=="object"||Array.isArray(raw)||raw instanceof NonInteger)fail("shape");
 const kind=Object.hasOwn(raw as object,"kind")?string((raw as Record<string,Json>)["kind"]):undefined;
 let values:StandardColorValuesRecordV1;
 if(kind==="free"){object(raw!,["kind"]);values=Object.freeze({kind:"free"});}
 else if(kind==="palette"){
  const fields=object(raw!,["kind","entries","offPalette"]);
  const entries=array(fields["entries"]).map(entry=>{
   const e=object(entry,["label","color"]),name=label(e["label"]),text=string(e["color"]);
   if(!/^#[0-9a-fA-F]{6}$/.test(text))fail("color-palette");
   return Object.freeze({label:name,color:text.toLowerCase()});
  });
  const offPalette=outside(fields["offPalette"],"nearest");
  if(!entries.length||entries.length>standardInlineValuePolicyLimitsV1.palette||entries.some((e,i)=>entries.slice(0,i).some(o=>o.color===e.color)))fail("color-palette");
  values=Object.freeze({kind:"palette",entries:Object.freeze(entries),offPalette});
 }else return fail("shape");
 if(!tokens.length||tokens.some((t,i)=>i>0&&syntaxes.indexOf(tokens[i-1]!)>=syntaxes.indexOf(t)))fail("color-syntaxes");
 return Object.freeze({syntaxes:Object.freeze(tokens),values});
}
/** Plain JSON data only: no accessors, class instances, functions, undefined or non-finite numbers. */
function plainJson(value:unknown,depth=0):Json{
 if(depth>32)return fail("shape");
 if(value===null||typeof value==="boolean"||typeof value==="string")return value;
 if(typeof value==="number")return Number.isFinite(value)?value:fail("shape");
 if(Array.isArray(value))return value.map(v=>plainJson(v,depth+1));
 if(typeof value==="object"&&[Object.prototype,null].includes(Object.getPrototypeOf(value))){
  const out:Record<string,Json>={};
  for(const key of Object.keys(value)){const d=Object.getOwnPropertyDescriptor(value,key)!;if(!("value" in d))fail("shape");out[key]=plainJson(d.value,depth+1);}
  return out;
 }
 return fail("shape");
}

class Policy implements StandardInlineValuePolicyV1 {
 readonly format=standardInlineValuePolicyFormatV1;readonly formatVersion=1 as const;
 readonly #palette:Readonly<Record<"text"|"background",readonly number[]|null>>;
 constructor(readonly record:StandardInlineValuePolicyRecordV1){
  const palette=(c:StandardColorPolicyRecordV1)=>c.values.kind==="palette"?Object.freeze(c.values.entries.map(e=>Number.parseInt(e.color.slice(1),16))):null;
  this.#palette=Object.freeze({text:palette(record.textColor),background:palette(record.backgroundColor)});
  Object.freeze(this);
 }
 toJSON(){return this.record;}
 colorSyntaxes(channel:"text"|"background"){return (channel==="text"?this.record.textColor:this.record.backgroundColor).syntaxes;}
 admit(kind:StandardInlineValueKind,value:number):StandardInlineValueAdmission{
  const kept=(v:number)=>Object.freeze({kind:"kept" as const,value:v}),adjusted=(v:number)=>Object.freeze({kind:"adjusted" as const,value:v}),rejected=Object.freeze({kind:"rejected" as const});
  if(!Number.isSafeInteger(value))return rejected;
  if(kind==="text-size"){
   const {minimum,maximum,step,outOfRange}=this.record.textSize;
   if(value<minimum||value>maximum)return outOfRange==="reject"?rejected:adjusted(Math.min(maximum,Math.max(minimum,value)));
   const offset=(value-minimum)%step;if(offset===0)return kept(value);
   const lower=value-offset;return adjusted(offset*2>=step&&lower+step<=maximum?lower+step:lower);
  }
  if(kind==="font-family"){
   if(value<1||value>4)return rejected;const preset=presets[value-1]!,{families,unlisted}=this.record.fontFamily;
   if(families.some(f=>f.preset===preset))return kept(value);
   return unlisted==="default"&&families[0]?adjusted(presetValue(families[0].preset)):rejected;
  }
  if(kind!=="text-color"&&kind!=="background-color")return rejected;
  if(value<0||value>0xffffff)return rejected;
  const channel=kind==="text-color"?this.record.textColor:this.record.backgroundColor,palette=this.#palette[kind==="text-color"?"text":"background"];
  if(!palette||palette.includes(value))return kept(value);
  if(channel.values.kind==="palette"&&channel.values.offPalette==="reject")return rejected;
  const distance=(other:number)=>[16,8,0].reduce((sum,shift)=>{const d=((value>>shift)&0xff)-((other>>shift)&0xff);return sum+d*d;},0);
  let best:number|undefined,bestDistance=Infinity;for(const entry of palette){const d=distance(entry);if(d<bestDistance){bestDistance=d;best=entry;}}
  return best===undefined?rejected:adjusted(best);
 }
 matchFontFamily(names:readonly string[]):StandardFontMatch|null{
  const families=this.record.fontFamily.families;
  for(const [index,raw] of names.slice(0,standardInlineValuePolicyLimitsV1.matchNames).entries()){
   if(typeof raw!=="string")continue;
   const name=ascii(raw.trim());
   const listed=families.find(f=>f.stack.some(s=>!genericPreset(s)&&ascii(s)===name));
   const generic=genericPreset(name);
   const preset=listed?.preset??(generic&&families.some(f=>f.preset===generic)?generic:undefined);
   if(preset)return Object.freeze({preset,first:index===0});
  }
  return null;
 }
}

/**
 * Strictly validate a policy record (JSON text or plain data) into an immutable policy.
 * @throws StandardInlineValuePolicyError with the Rust error code.
 */
export function createStandardInlineValuePolicyV1(input:unknown):StandardInlineValuePolicyV1 {
 if(input instanceof Policy)return input;
 let value:Json;
 if(typeof input==="string"){
  if(new TextEncoder().encode(input).length>standardInlineValuePolicyLimitsV1.bytes)fail("shape");
  try{JSON.parse(input);}catch{return fail("shape");}
  value=parseJson(input);
 }else value=plainJson(input);
 const root=object(value,["format","formatVersion","fontFamily","textSize","textColor","backgroundColor"]);
 if(string(root["format"])!==standardInlineValuePolicyFormatV1||integer(root["formatVersion"])!==1)fail("format");
 const record:StandardInlineValuePolicyRecordV1=Object.freeze({format:standardInlineValuePolicyFormatV1,formatVersion:1,
  fontFamily:fontFamily(root["fontFamily"]),textSize:textSize(root["textSize"]),textColor:color(root["textColor"]),backgroundColor:color(root["backgroundColor"])});
 return new Policy(record);
}
/** The permissive policy equal to the schema domains (Rust `schema_default`). */
export function standardInlineValuePolicySchemaDefaultV1():StandardInlineValuePolicyV1 {
 const free={syntaxes:[...syntaxes],values:{kind:"free"}};
 return createStandardInlineValuePolicyV1({format:standardInlineValuePolicyFormatV1,formatVersion:1,
  fontFamily:{families:[
   {preset:"system",label:"System",stack:["system-ui","-apple-system","BlinkMacSystemFont","sans-serif"]},
   {preset:"sans",label:"Sans serif",stack:["Arial","Helvetica","Calibri","sans-serif"]},
   {preset:"serif",label:"Serif",stack:["Georgia","Times New Roman","Times","serif"]},
   {preset:"mono",label:"Monospace",stack:["ui-monospace","Courier New","Courier","monospace"]}],unlisted:"reject"},
  textSize:{unit:"px",minimum:8,maximum:96,step:1,outOfRange:"reject"},textColor:free,backgroundColor:{...free,syntaxes:[...syntaxes]}});
}
/**
 * Inert host CSS rendering each configured family with its own stack (replaces `standardInlineStylesV1`).
 * Names are validated safe identifiers; non-generic names are double-quoted.
 */
export function standardInlineStylesForPolicyV1(policy:StandardInlineValuePolicyV1):string {
 return createStandardInlineValuePolicyV1(policy).record.fontFamily.families.map(f=>
  `.breditor-inline-font-family[data-breditor-integer-token="${f.preset}"]{font-family:${f.stack.map(name=>genericPreset(name)||/^(?:ui-[a-z]+|cursive|fantasy|math|emoji|fangsong|-apple-system|BlinkMacSystemFont)$/.test(name)?name:`"${name}"`).join(",")}}`).join("");
}
/** Admit one value as the Rust owner would, by standard format kind; `null` for non-standard kinds. */
export function standardInlineValueKindOf(format:string):StandardInlineValueKind|null {
 return format===k.textColor?"text-color":format===k.backgroundColor?"background-color":format===k.textSize?"text-size":format===k.fontFamily?"font-family":null;
}
const propertyOf:Readonly<Record<StandardInlineValueKind,string>>={"text-color":p.rgb24,"background-color":p.rgb24,"text-size":p.pixels,"font-family":p.family};
/**
 * One aggregated policy notice, using the existing interchange loss codes: `style-approximation` for a value
 * replaced by `admitted`, `unsupported-style` for a dropped value (`admitted` is null). `count` counts the
 * literals with the same kind, source value and outcome.
 */
export interface StandardInlineValueNotice {
 readonly code:"style-approximation"|"unsupported-style";readonly count:number;readonly effect:"loss";
 readonly kind:StandardInlineValueKind;readonly value:unknown;readonly admitted:number|null;
}
class Notices {
 #items=new Map<string,StandardInlineValueNotice>();
 add(kind:StandardInlineValueKind,value:unknown,admitted:number|null,count=1):void{
  const code=admitted===null?"unsupported-style" as const:"style-approximation" as const,key=JSON.stringify([kind,value,admitted]),prior=this.#items.get(key);
  this.#items.set(key,Object.freeze({code,count:(prior?.count??0)+count,effect:"loss" as const,kind,value,admitted}));
 }
 list():readonly StandardInlineValueNotice[]{return Object.freeze([...this.#items.values()].sort((a,b)=>a.code<b.code?-1:a.code>b.code?1:a.kind<b.kind?-1:a.kind>b.kind?1:0));}
}
/** Stable identity of one standard literal value (`kind:value`), or null for other formats. */
export function standardInlineValueKey(format:FormatLiteral):string|null {
 const kind=standardInlineValueKindOf(format?.type);return kind?`${kind}:${String(format.properties?.[propertyOf[kind]])}`:null;
}
/**
 * Apply the policy to typed format literals. Adjusted values are rewritten (`style-approximation`);
 * rejected formats are dropped (`unsupported-style`). Other formats pass unchanged.
 */
export function admitStandardInlineFormats(policy:StandardInlineValuePolicyV1,formats:readonly FormatLiteral[]):{readonly formats:readonly FormatLiteral[];readonly notices:readonly StandardInlineValueNotice[]}{
 const notices=new Notices(),out:FormatLiteral[]=[];
 for(const format of formats){
  const kind=standardInlineValueKindOf(format.type);
  if(!kind){out.push(format);continue;}
  const name=propertyOf[kind],value=format.properties[name],admission=policy.admit(kind,value as number);
  if(admission.kind==="rejected"){notices.add(kind,value,null);continue;}
  if(admission.kind==="adjusted")notices.add(kind,value,admission.value);
  out.push(admission.kind==="kept"?format:{type:format.type,properties:{...format.properties,[name]:admission.value}});
 }
 return {formats:Object.freeze(out),notices:notices.list()};
}
/**
 * Admit every standard literal of a native clipboard fragment (any `{kind:"text",formats:[...]}` run at any
 * depth). Adjusted values are rewritten, rejected formats dropped; both are reported. Other content is unchanged,
 * and an untouched fragment is returned byte-identical: re-serializing would move integer-like keys ahead of the
 * others, which the core's sorted-key decoder refuses. Input the core could read differently from `JSON.parse`
 * (duplicate keys) is refused by that same strict decoder, so it never applies unadmitted.
 */
export function admitStandardInlineClipboard(policy:StandardInlineValuePolicyV1,clipboardJson:string):{readonly clipboardJson:string;readonly notices:readonly StandardInlineValueNotice[]}{
 const notices=new Notices();let changed=false;
 const walk=(value:unknown,depth:number):unknown=>{
  if(!value||typeof value!=="object")return value;
  if(depth>standardInlineValueCommandMaxDepth)throw new StandardInlineValueRejectedError("text-size",undefined,"depth");
  if(Array.isArray(value))return value.map(v=>walk(v,depth+1));
  const source=value as Record<string,unknown>,out:Record<string,unknown>={};
  for(const [key,v] of Object.entries(source)){
   if(key==="formats"&&source["kind"]==="text"&&Array.isArray(v)){
    const admitted=admitStandardInlineFormats(policy,v as FormatLiteral[]);
    for(const n of admitted.notices)notices.add(n.kind,n.value,n.admitted,n.count);
    if(admitted.notices.length)changed=true;define(out,key,admitted.formats);
   }else define(out,key,walk(v,depth+1));
  }
  return out;
 };
 const result=walk(JSON.parse(clipboardJson) as unknown,0);
 return {clipboardJson:changed?JSON.stringify(result):clipboardJson,notices:notices.list()};
}
/**
 * Commands that write content at an explicit position (new blocks, a replacement block, an image caption) rather
 * than formatting the current selection or caret. Their literals are never exempt: what the caret or selection
 * already carries says nothing about the place they write to.
 */
const positionalCommandKinds:ReadonlySet<string>=new Set(["insertBlocks","replaceBlocks","setImageCaption","insertTable","insertTableRow","insertTableColumn","insertImage","deleteHorizontalRule","deleteTable","deleteImage"]);
const noExemption:StandardInlineValueTargets=Object.freeze([]);
/** An own data property even for `__proto__`, which plain assignment would turn into a prototype change. */
const define=(target:Record<string,unknown>,key:string,value:unknown):void=>{Object.defineProperty(target,key,{value,enumerable:true,writable:true,configurable:true});};
/** An explicit text selection a change carries as its own data (`replaceGeneralRangeText`). */
export type StandardInlineValueSelection=Readonly<{anchor:Readonly<{block:string;offset:string}>;focus:Readonly<{block:string;offset:string}>}>;
/**
 * What one change acts on: target ranges, the text selection the command carries itself (`{selection}`), or
 * `null` when the change acts on the editor's current selection or caret.
 */
export type StandardInlineValueTargets=readonly Readonly<{block:string;start:string;end:string}>[]|Readonly<{selection:StandardInlineValueSelection}>|null;
/** Whether a `kind:value` key is already carried by every range a change acts on (then it is not re-admitted). */
export type StandardInlineValueCarried=(key:string,targets:StandardInlineValueTargets)=>boolean;
/**
 * The API guard of `RichEditorOptions.valuePolicy`. Every standard literal a command carries is decoded and
 * admitted: `formatsJson` strings and `setPendingFormats` arrays at any depth, and paste `clipboardJson` payloads
 * (adjusted or dropped like a paste). Admission always runs on the parsed content, so JSON escapes cannot hide a
 * format name. A literal the policy would adjust or refuse is still carried unchanged when `existing` says every
 * range its own change acts on already has it: its nearest enclosing `targets` (per command and per
 * `commandGroup` step), the command's own `data.selection` (`replaceGeneralRangeText`), or the current
 * selection/caret when there are none. Positional commands (`insertBlocks`,
 * `replaceBlocks`, `setImageCaption`, `insertTable`, `insertTableRow`, `insertTableColumn`, `insertImage` and the
 * block deletions that carry a replacement) have no exemption. An adjusted value is rewritten and reported;
 * a refused one throws `StandardInlineValueRejectedError` and nothing is applied. Removals (`kind:"remove"`)
 * carry placeholder literals and are never inspected.
 */
export function applyStandardInlineValuePolicyToCommand<C extends RichCommand>(policy:StandardInlineValuePolicyV1,command:C,existing:ReadonlySet<string>|StandardInlineValueCarried=new Set()):{readonly command:C;readonly notices:readonly StandardInlineValueNotice[]}{
 const notices=new Notices();
 const carried:StandardInlineValueCarried=typeof existing==="function"?existing:key=>existing.has(key);
 // `carried` is consulted lazily: only for a literal the policy would otherwise adjust or refuse.
 const admitAll=(formats:readonly FormatLiteral[],targets:StandardInlineValueTargets):FormatLiteral[]=>formats.map(format=>{
  const kind=standardInlineValueKindOf(format?.type);if(!kind)return format;
  const name=propertyOf[kind],value=format.properties?.[name],admission=policy.admit(kind,value as number);
  if(admission.kind==="kept"||targets!==noExemption&&carried(standardInlineValueKey(format)!,targets))return format;
  if(admission.kind==="rejected")throw new StandardInlineValueRejectedError(kind,value);
  notices.add(kind,value,admission.value);return {type:format.type,properties:{...format.properties,[name]:admission.value}};
 });
 // A command's own `data.selection` scopes it; a malformed one gets no exemption (fail closed).
 const selectionOf=(value:unknown):StandardInlineValueTargets=>{
  const s=value as {kind?:unknown;anchor?:{block?:unknown;offset?:unknown};focus?:{block?:unknown;offset?:unknown}}|null|undefined;
  if(s?.kind!=="text"||!s.anchor||!s.focus)return noExemption;
  const point=(q:{block?:unknown;offset?:unknown})=>Object.freeze({block:String(q.block),offset:String(q.offset)});
  return Object.freeze({selection:Object.freeze({anchor:point(s.anchor),focus:point(s.focus)})});
 };
 const rangesOf=(value:unknown):StandardInlineValueTargets=>Array.isArray(value)?Object.freeze(value.map(t=>{const r=t as {block?:unknown;start?:unknown;end?:unknown};return Object.freeze({block:String(r?.block),start:String(r?.start),end:String(r?.end)});})):null;
 // The scope of a change is the nearest enclosing `targets` (per command, per commandGroup step) or the command's own
 // `data.selection`; null is the editor's current selection.
 const walk=(value:unknown,depth:number,targets:StandardInlineValueTargets=null):unknown=>{
  if(!value||typeof value!=="object")return value;
  // Fail closed: a command nested beyond the bound is refused rather than passed unchecked.
  if(depth>standardInlineValueCommandMaxDepth)throw new StandardInlineValueRejectedError("text-size",undefined,"depth");
  if(Array.isArray(value))return value.map(v=>walk(v,depth+1,targets));
  const source=value as Record<string,unknown>;
  if(source["kind"]==="remove")return value;
  const scope=Array.isArray(source["targets"])?rangesOf(source["targets"]):typeof source["kind"]==="string"&&positionalCommandKinds.has(source["kind"])?noExemption
   :source["kind"]==="replaceGeneralRangeText"?selectionOf((source["data"] as {selection?:unknown}|undefined)?.selection):targets;
  const out:Record<string,unknown>={};
  for(const [key,v] of Object.entries(source)){
   if(key==="formatsJson"&&typeof v==="string"){let parsed:unknown;try{parsed=JSON.parse(v);}catch{define(out,key,v);continue;}define(out,key,Array.isArray(parsed)?JSON.stringify(admitAll(parsed as FormatLiteral[],scope)):v);}
   else if(key==="formats"&&source["kind"]==="setPendingFormats"&&Array.isArray(v))define(out,key,admitAll(v as FormatLiteral[],scope));
   // Native clipboard payloads carried by paste commands are admitted like a paste: adjusted or dropped.
   else if(key==="clipboardJson"&&typeof v==="string"){let admitted;try{admitted=admitStandardInlineClipboard(policy,v);}catch(error){if(error instanceof StandardInlineValueError)throw error;define(out,key,v);continue;}for(const n of admitted.notices)notices.add(n.kind,n.value,n.admitted,n.count);define(out,key,admitted.clipboardJson);}
   else define(out,key,walk(v,depth+1,scope));
  }
  return out;
 };
 const result=walk(command,0) as C;
 return {command:result,notices:notices.list()};
}
/**
 * The lazy exemption reader of an editor's current projection: whether a `kind:value` key is already carried by
 * every range a change acts on (see {@link StandardInlineValueCarried}). `caretFormats` reads the pending caret
 * formats; a throwing or missing read counts as none.
 * - with explicit `targets`, every target range must contain a run with that value;
 * - with the change's own text selection, every run of that selection must have it (the editor's current
 *   selection and caret formats do not count);
 * - without targets, the caret formats or the current selection (the whole document under a document
 *   selection) must contain it.
 * Nothing is read unless a literal would otherwise be adjusted or refused.
 */
export function standardInlineCarriedValues(model:RichPresentationModel,caretFormats?:()=>readonly FormatLiteral[]):StandardInlineValueCarried{
 const ranges=new Map<string,ReadonlySet<string>>();let selection:ReadonlySet<string>|undefined;
 const collect=(add:(formats:readonly FormatLiteral[]|undefined)=>void,block:string,from:number,to:number)=>{let offset=0;for(const run of model.nodes.get(block)?.children??[]){if(run.kind!=="text")continue;const start=offset;offset+=run.text.length;if(offset>from&&start<to||from===to&&offset>=from&&start<=to)add(run.formats);}};
 // Keys every overlapping run carries: a value present on only part of the range is not exempt there.
 const keysOf=(fill:(add:(formats:readonly FormatLiteral[]|undefined)=>void)=>void):Set<string>=>{let keys:Set<string>|undefined;fill(formats=>{const own=new Set<string>();for(const f of formats??[]){const key=standardInlineValueKey(f);if(key)own.add(key);}keys=keys?new Set([...keys].filter(k=>own.has(k))):own;});return keys??new Set();};
 const range=(t:{block:string;start:string;end:string}):ReadonlySet<string>=>{
  const id=`${t.block}\u0000${t.start}\u0000${t.end}`;let keys=ranges.get(id);
  if(!keys){keys=keysOf(add=>collect(add,t.block,Number(t.start),Number(t.end)));ranges.set(id,keys);}return keys;
 };
 // Runs of one text selection, in document order (`null` when an endpoint is not a text block).
 const spanned=(anchor:{block:string;offset:string},focus:{block:string;offset:string}):((add:(formats:readonly FormatLiteral[]|undefined)=>void)=>void)|null=>{
  const order=model.textBlocks.map(node=>String(node.properties["breditor/block-id"]));
  const a={block:anchor.block,offset:Number(anchor.offset)},f={block:focus.block,offset:Number(focus.offset)};
  if(!order.includes(a.block)||!order.includes(f.block))return null;
  return add=>{
   if(a.block===f.block){collect(add,a.block,Math.min(a.offset,f.offset),Math.max(a.offset,f.offset));return;}
   const [first,last]=order.indexOf(a.block)<=order.indexOf(f.block)?[a,f]:[f,a];
   collect(add,first.block,first.offset,Infinity);collect(add,last.block,0,last.offset);
   for(const block of order.slice(order.indexOf(first.block)+1,order.indexOf(last.block)))collect(add,block,0,Infinity);
  };
 };
 const selected=():ReadonlySet<string>=>selection??=(()=>{
  const keys=new Set<string>();
  try{for(const f of caretFormats?.()??[]){const key=standardInlineValueKey(f);if(key)keys.add(key);}}catch{/* no caret format read */}
  const current=model.view.selection;if(current?.kind!=="text"&&current?.kind!=="document")return keys;
  if(current.kind==="text"&&current.anchor.block===current.focus.block&&current.anchor.offset===current.focus.offset)return keys;
  const fill=current.kind==="document"?(add:(formats:readonly FormatLiteral[]|undefined)=>void)=>{
   const all=(node:{kind?:string;formats?:readonly FormatLiteral[];children?:readonly unknown[]}|undefined,depth:number):void=>{if(!node||depth>standardInlineValueCommandMaxDepth)return;if(node.kind==="text")add(node.formats);for(const child of node.children??[])all(child as typeof node,depth+1);};
   all(model.root as never,0);
  }:spanned(current.anchor,current.focus);
  if(fill)for(const key of keysOf(fill))keys.add(key);
  return keys;
 })();
 // A change's own text selection: only its runs count (no caret formats; a caret counts the runs touching it).
 const own=new Map<string,ReadonlySet<string>>();
 const carriedSelection=(s:StandardInlineValueSelection):ReadonlySet<string>=>{
  const id=`${s.anchor.block}\u0000${s.anchor.offset}\u0000${s.focus.block}\u0000${s.focus.offset}`;let keys=own.get(id);
  if(!keys){const fill=spanned(s.anchor,s.focus);keys=fill?keysOf(fill):new Set();own.set(id,keys);}return keys;
 };
 return (key,targets)=>targets===null?selected().has(key):"selection" in targets?carriedSelection(targets.selection).has(key):targets.length>0&&targets.every(t=>range(t).has(key));
}
/**
 * The API guard of a shared editor's `valuePolicy` for one `SharedDispatch` (`{commands, pendingFormatsUpdate}`).
 * The same rules as {@link applyStandardInlineValuePolicyToCommand}: every standard literal is admitted, an
 * adjusted value is rewritten and reported, a refused one throws `StandardInlineValueRejectedError` and nothing is
 * applied. Exemptions: `set_format` acts on its own `{block, offset, length}` range, `replace_text_range` on its own
 * `anchor`/`focus` selection, and `pendingFormatsUpdate` on the current caret or selection. Literals written at an
 * explicit position (text runs inside `nodes`, a caption, a replacement block or pasted cells) have no exemption.
 * Removals (`set_format` with `enabled:false`) are never inspected.
 */
export function applyStandardInlineValuePolicyToSharedDispatch<D>(policy:StandardInlineValuePolicyV1,dispatch:D,existing:ReadonlySet<string>|StandardInlineValueCarried=new Set()):{readonly dispatch:D;readonly notices:readonly StandardInlineValueNotice[]}{
 const notices=new Notices();
 const carried:StandardInlineValueCarried=typeof existing==="function"?existing:key=>existing.has(key);
 const admitOne=(format:FormatLiteral,targets:StandardInlineValueTargets):FormatLiteral=>{
  const kind=standardInlineValueKindOf(format?.type);if(!kind)return format;
  const name=propertyOf[kind],value=format.properties?.[name],admission=policy.admit(kind,value as number);
  if(admission.kind==="kept"||targets!==noExemption&&carried(standardInlineValueKey(format)!,targets))return format;
  if(admission.kind==="rejected")throw new StandardInlineValueRejectedError(kind,value);
  notices.add(kind,value,admission.value);return {type:format.type,properties:{...format.properties,[name]:admission.value}};
 };
 const admitAll=(formats:unknown,targets:StandardInlineValueTargets):unknown=>Array.isArray(formats)?formats.map(f=>admitOne(f as FormatLiteral,targets)):formats;
 const point=(q:unknown)=>{const p=q as {block?:unknown;offset?:unknown}|undefined;return Object.freeze({block:String(p?.block),offset:String(p?.offset)});};
 // Positional content: every `{kind:"text",formats}` run at any depth, without exemption.
 const walk=(value:unknown,depth:number):unknown=>{
  if(!value||typeof value!=="object")return value;
  if(depth>standardInlineValueCommandMaxDepth)throw new StandardInlineValueRejectedError("text-size",undefined,"depth");
  if(Array.isArray(value))return value.map(v=>walk(v,depth+1));
  const source=value as Record<string,unknown>,out:Record<string,unknown>={};
  for(const [key,v] of Object.entries(source)){
   if(key==="formats"&&source["kind"]==="text")define(out,key,admitAll(v,noExemption));
   else define(out,key,walk(v,depth+1));
  }
  return out;
 };
 const command=(value:unknown):unknown=>{
  const c=value as {kind?:unknown;data?:Record<string,unknown>}|null;
  if(!c||typeof c!=="object"||!c.data||typeof c.data!=="object")return walk(value,1);
  const data=c.data;
  if(c.kind==="set_format"){
   if(data["enabled"]!==true)return value;
   const start=Number(data["offset"]),end=start+Number(data["length"]);
   return {...c,data:{...data,format:admitOne(data["format"] as FormatLiteral,Object.freeze([Object.freeze({block:String(data["block"]),start:String(start),end:String(end)})]))}};
  }
  if(c.kind==="replace_text_range"&&Array.isArray(data["runs"])){
   const scope=Object.freeze({selection:Object.freeze({anchor:point(data["anchor"]),focus:point(data["focus"])})});
   return {...c,data:{...data,runs:(data["runs"] as unknown[]).map(run=>{const r=run as Record<string,unknown>;return r&&typeof r==="object"?{...r,formats:admitAll(r["formats"],scope)}:r;})}};
  }
  return walk(value,1);
 };
 const source=dispatch as {commands?:unknown;pendingFormatsUpdate?:{kind?:unknown;value?:unknown}}|null;
 if(!source||typeof source!=="object")return {dispatch,notices:[]};
 const out:Record<string,unknown>={...(source as Record<string,unknown>)};
 if(Array.isArray(source.commands))out["commands"]=source.commands.map(command);
 const pending=source.pendingFormatsUpdate;
 if(pending&&pending.kind==="set"&&Array.isArray(pending.value))out["pendingFormatsUpdate"]={...pending,value:admitAll(pending.value,null)};
 return {dispatch:out as D,notices:notices.list()};
}

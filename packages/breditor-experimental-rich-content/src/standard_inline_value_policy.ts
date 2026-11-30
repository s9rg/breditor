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
import {standardInlineKindsV1 as k,standardInlinePropertiesV1 as p} from "./standard_inline_v1.js";

export const standardInlineValuePolicyFormatV1="breditor/standard-inline-value-policy";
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
/** A malformed policy record; `code` equals the Rust `StandardInlineValuePolicyErrorV1::code()`. */
export class StandardInlineValuePolicyError extends TypeError {
 constructor(readonly code:StandardInlineValuePolicyErrorCode){super(`Invalid standard inline value policy (${code})`);this.name="StandardInlineValuePolicyError";}
}
/** An API command carried a standard inline value the policy rejects; nothing was applied. */
export class StandardInlineValueRejectedError extends Error {
 constructor(readonly kind:StandardInlineValueKind){super(`The configured ${kind} policy rejects this value`);this.name="StandardInlineValueRejectedError";}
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
type Json=null|boolean|number|string|Json[]|{[key:string]:Json};
function object(value:Json,keys:readonly string[]):Record<string,Json>{
 if(!value||typeof value!=="object"||Array.isArray(value))return fail("shape");
 const own=Object.keys(value);if(own.length!==keys.length||keys.some(key=>!Object.hasOwn(value,key)))return fail("shape");
 return value;
}
const string=(value:Json|undefined):string=>typeof value==="string"?value:fail("shape");
const integer=(value:Json|undefined):number=>typeof value==="number"&&Number.isSafeInteger(value)?value:fail("shape");
const array=(value:Json|undefined):Json[]=>Array.isArray(value)?value:fail("shape");
function outside<A extends string>(value:Json|undefined,adjust:A):A|"reject"{const token=string(value);return token==="reject"||token===adjust?token as A|"reject":fail("shape");}
function label(value:Json|undefined):string{
 const text=string(value),count=[...text].length;
 if(count===0||count>standardInlineValuePolicyLimitsV1.label||!text.trim()||/\p{Cc}/u.test(text))fail("label");
 return text;
}
const safeName=(name:string)=>name.length>0&&name.length<=standardInlineValuePolicyLimitsV1.label&&/^-?[A-Za-z][A-Za-z0-9_-]*(?: [A-Za-z0-9][A-Za-z0-9_-]*)*$/.test(name);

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
 const raw=map["values"];if(!raw||typeof raw!=="object"||Array.isArray(raw))fail("shape");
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
  try{value=JSON.parse(input) as Json;}catch{return fail("shape");}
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
/** Aggregated notices, using the existing interchange loss codes. */
export interface StandardInlineValueNotice {readonly code:"style-approximation"|"unsupported-style";readonly count:number;readonly effect:"loss"}
class Notices {
 #counts=new Map<StandardInlineValueNotice["code"],number>();
 add(code:StandardInlineValueNotice["code"]):void{this.#counts.set(code,(this.#counts.get(code)??0)+1);}
 list():readonly StandardInlineValueNotice[]{return Object.freeze([...this.#counts].sort(([a],[b])=>a<b?-1:1).map(([code,count])=>Object.freeze({code,count,effect:"loss" as const})));}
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
  const name=propertyOf[kind],admission=policy.admit(kind,format.properties[name] as number);
  if(admission.kind==="rejected"){notices.add("unsupported-style");continue;}
  if(admission.kind==="adjusted")notices.add("style-approximation");
  out.push(admission.kind==="kept"?format:{type:format.type,properties:{...format.properties,[name]:admission.value}});
 }
 return {formats:Object.freeze(out),notices:notices.list()};
}
/**
 * The API guard of `RichEditorOptions.standardInlineValuePolicy`: every format literal a command carries
 * (`formatsJson` strings and `setPendingFormats` arrays, at any depth) is admitted. A clamped/snapped/nearest
 * value is rewritten and reported; any rejected value throws `StandardInlineValueRejectedError` and the command
 * is not applied. Removals (`kind:"remove"`) carry placeholder literals and are never inspected.
 */
export function applyStandardInlineValuePolicyToCommand<C extends RichCommand>(policy:StandardInlineValuePolicyV1,command:C):{readonly command:C;readonly notices:readonly StandardInlineValueNotice[]}{
 const notices=new Notices();
 const admitAll=(formats:readonly FormatLiteral[]):FormatLiteral[]=>formats.map(format=>{
  const kind=standardInlineValueKindOf(format?.type);if(!kind)return format;
  const name=propertyOf[kind],admission=policy.admit(kind,format.properties?.[name] as number);
  if(admission.kind==="rejected")throw new StandardInlineValueRejectedError(kind);
  if(admission.kind==="kept")return format;
  notices.add("style-approximation");return {type:format.type,properties:{...format.properties,[name]:admission.value}};
 });
 const walk=(value:unknown,depth:number):unknown=>{
  if(depth>64||!value||typeof value!=="object")return value;
  if(Array.isArray(value))return value.map(v=>walk(v,depth+1));
  const source=value as Record<string,unknown>;
  if(source["kind"]==="remove")return value;
  const out:Record<string,unknown>={};
  for(const [key,v] of Object.entries(source)){
   if(key==="formatsJson"&&typeof v==="string"){let parsed:unknown;try{parsed=JSON.parse(v);}catch{out[key]=v;continue;}out[key]=Array.isArray(parsed)?JSON.stringify(admitAll(parsed as FormatLiteral[])):v;}
   else if(key==="formats"&&source["kind"]==="setPendingFormats"&&Array.isArray(v))out[key]=admitAll(v as FormatLiteral[]);
   else out[key]=walk(v,depth+1);
  }
  return out;
 };
 const result=walk(command,0) as C;
 return {command:result,notices:notices.list()};
}

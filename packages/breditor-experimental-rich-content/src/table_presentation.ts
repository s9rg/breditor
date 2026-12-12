// Rich V6 slice 4: table and cell presentation (closed tokens, never free CSS).
import type {ActionContext} from "./actions.js";
import type {RichSelectionPolicy} from "./core.js";
import type {RichToolbarField,RichToolbarReading} from "./toolbar_control_view.js";

/** The eight closed palette tokens of `fill` and `background`, in code order (code 1 is gray). */
export const richPresentationPalette=Object.freeze(["gray","brown","orange","yellow","green","blue","purple","red"] as const);
export type RichPresentationColor=typeof richPresentationPalette[number];
/** Light value of each palette token: exported HTML and DOCX use these, and import maps a colour to the nearest. */
export const richPresentationPaletteLight=Object.freeze(["#e8eaed","#eee0da","#fbe4d0","#fdf3c4","#dcf0dc","#dbe8fb","#ebe0f7","#fbdcdc"] as const);
/** Dark-theme value of each palette token (live and static rendering only); the default text keeps ≥ 4.5:1. */
export const richPresentationPaletteDark=Object.freeze(["#3c4043","#4a3a33","#5a3b1f","#4f4515","#23432a","#1f3a5c","#3d2c57","#5c2626"] as const);

export interface RichCellPresentation {readonly verticalAlign?:"top"|"middle"|"bottom";readonly fill?:RichPresentationColor;readonly padding?:"compact"|"normal"|"relaxed"}
export interface RichTablePresentation {readonly captionSide?:"top"|"bottom";readonly border?:"none"|"light"|"normal"|"strong";readonly background?:RichPresentationColor;readonly width?:"auto"|"full"}
/** Command intent: a present key sets its token (`null` clears); an absent key keeps the value. */
export type RichCellPresentationIntent={-readonly [K in keyof RichCellPresentation]?:RichCellPresentation[K]|null};
export type RichTablePresentationIntent={-readonly [K in keyof RichTablePresentation]?:RichTablePresentation[K]|null};

interface Field {readonly key:string;readonly property:string;readonly tokens:readonly string[];readonly attribute:string;readonly label:string;readonly labels:readonly string[];readonly defaultToken:string|undefined}
const palette:readonly string[]=richPresentationPalette;
const colorLabels=["Gray","Brown","Orange","Yellow","Green","Blue","Purple","Red"];
/** Cell fields, in wire order. */
export const richCellPresentationFields:readonly Field[]=Object.freeze([
 {key:"verticalAlign",property:"cell-vertical-align",tokens:["top","middle","bottom"],attribute:"data-rich-cell-valign",label:"Vertical alignment",labels:["Top","Middle","Bottom"],defaultToken:"top"},
 {key:"fill",property:"cell-fill",tokens:palette,attribute:"data-rich-cell-fill",label:"Cell fill",labels:colorLabels,defaultToken:undefined},
 {key:"padding",property:"cell-padding",tokens:["compact","normal","relaxed"],attribute:"data-rich-cell-padding",label:"Cell padding",labels:["Compact","Normal","Relaxed"],defaultToken:"normal"},
].map(field=>Object.freeze(field)));
/** Table fields, in wire order. */
export const richTablePresentationFields:readonly Field[]=Object.freeze([
 {key:"captionSide",property:"caption-side",tokens:["top","bottom"],attribute:"data-rich-table-caption-side",label:"Caption position",labels:["Above the table","Below the table"],defaultToken:"bottom"},
 {key:"border",property:"table-border",tokens:["none","light","normal","strong"],attribute:"data-rich-table-border",label:"Table border",labels:["None","Light","Normal","Strong"],defaultToken:"normal"},
 {key:"background",property:"table-background",tokens:palette,attribute:"data-rich-table-background",label:"Table background",labels:colorLabels,defaultToken:undefined},
 {key:"width",property:"table-width",tokens:["auto","full"],attribute:"data-rich-table-width",label:"Table width",labels:["Fit contents","Full width"],defaultToken:"auto"},
].map(field=>Object.freeze(field)));

/** The token a stored property holds, if valid (`properties` keyed `breditor/…` or by local name). */
export function presentationToken(properties:Readonly<Record<string,unknown>>,field:Field):string|undefined{
 const code=properties[`breditor/${field.property}`]??properties[field.property];
 return typeof code==="number"&&Number.isInteger(code)?field.tokens[code-1]:undefined;
}
/** Rendering data attributes of a stored node (`caption-side` is applied to the caption instead). */
export function presentationAttributes(properties:Readonly<Record<string,unknown>>,cell:boolean):readonly (readonly [string,string])[]{
 const fields=cell?richCellPresentationFields:richTablePresentationFields.filter(field=>field.key!=="captionSide");
 return fields.flatMap(field=>{const token=presentationToken(properties,field);return token===undefined?[]:[[field.attribute,token] as const];});
}
/** Whether a stored table places its caption above the rows. */
export function captionAbove(properties:Readonly<Record<string,unknown>>):boolean{
 return presentationToken(properties,richTablePresentationFields[0]!)==="top";
}

/** Exported CSS of one stored non-default token (default tokens export nothing). Matches the native exporter. */
export function presentationCss(field:Field,token:string):string|undefined{
 const index=palette.indexOf(token);
 switch(field.key){
  case "verticalAlign":return token==="middle"||token==="bottom"?`vertical-align:${token}`:undefined;
  case "fill":case "background":return index>=0?`background-color:${richPresentationPaletteLight[index]}`:undefined;
  case "padding":return token==="compact"?"padding:2px 4px":token==="relaxed"?"padding:8px 12px":undefined;
  case "border":return token==="none"?"border:none":token==="light"?"border:1px solid #c8ccd0":token==="strong"?"border:2px solid #24292f":undefined;
  case "width":return token==="full"?"width:100%":undefined;
  default:return undefined;
 }
}
/** `presentationDeclarations`: the exported CSS declarations of a stored cell or table, in field order. */
export function presentationDeclarations(properties:Readonly<Record<string,unknown>>,cell:boolean):string[]{
 const fields=cell?richCellPresentationFields:richTablePresentationFields;
 return fields.flatMap(field=>{const token=presentationToken(properties,field);const css=token===undefined?undefined:presentationCss(field,token);return css?[css]:[];});
}

const custom=(prefix:"light"|"dark")=>richPresentationPalette.map((name,index)=>`--breditor-cell-fill-${name}:${(prefix==="light"?richPresentationPaletteLight:richPresentationPaletteDark)[index]};`).join("");
const scope="[data-breditor-rich]";
const borders:Readonly<Record<string,string>>={none:"none",light:"1px solid #c8ccd0",strong:"2px solid #24292f"};
/**
 * The presentation stylesheet shared by the live editor and static output: data attributes map to closed
 * declarations and theme-aware custom properties (`--breditor-cell-fill-<token>`), which hosts may override.
 * No inline style is written, so it works under a strict `style-src` CSP.
 */
export const richTablePresentationStyles=[
 `${scope}{${custom("light")}}`,
 `@media (prefers-color-scheme:dark){${scope}:not([data-breditor-theme="light"]){${custom("dark")}}}`,
 `[data-breditor-theme="dark"] ${scope},${scope}[data-breditor-theme="dark"]{${custom("dark")}}`,
 `${scope} [data-rich-cell-valign="middle"]{vertical-align:middle}`,
 `${scope} [data-rich-cell-valign="bottom"]{vertical-align:bottom}`,
 `${scope} [data-rich-cell-valign="top"]{vertical-align:top}`,
 ...richPresentationPalette.map(name=>`${scope} [data-rich-cell-fill="${name}"],${scope} [data-rich-table-background="${name}"]{background-color:var(--breditor-cell-fill-${name})}`),
 `${scope} [data-rich-cell-padding="compact"]{padding:2px 4px}`,
 `${scope} [data-rich-cell-padding="relaxed"]{padding:8px 12px}`,
 ...Object.entries(borders).map(([token,value])=>`${scope} table[data-rich-table-border="${token}"],${scope} table[data-rich-table-border="${token}"]>*>tr>:is(td,th){border:${value}}`),
 `${scope} table[data-rich-table-width="full"]{width:100%}`,
].join("");

function intentOf(input:unknown,fields:readonly Field[],what:string):Record<string,string|null>{
 if(!input||typeof input!=="object"||Array.isArray(input))throw new TypeError(`${what} presentation intent must be an object`);
 const out:Record<string,string|null>={};
 for(const [key,value] of Object.entries(input as Record<string,unknown>)){
  const field=fields.find(candidate=>candidate.key===key);
  if(!field)throw new TypeError(`Unknown ${what.toLowerCase()} presentation field ${key}`);
  if(value!==null&&(typeof value!=="string"||!field.tokens.includes(value)))throw new TypeError(`Invalid ${field.label.toLowerCase()} token`);
  out[key]=value;
 }
 return out;
}
/** Validate a `setTableCellPresentation` intent (`verticalAlign`, `fill`, `padding`). */
export function encodeCellPresentationIntent(input:unknown):RichCellPresentationIntent{return intentOf(input,richCellPresentationFields,"Cell") as RichCellPresentationIntent;}
/** Validate a `setTablePresentation` intent (`captionSide`, `border`, `background`, `width`). */
export function encodeTablePresentationIntent(input:unknown):RichTablePresentationIntent{return intentOf(input,richTablePresentationFields,"Table") as RichTablePresentationIntent;}

/** Native state under the selection: each value a token, `null` (none stored) or `"mixed"`; a `null` group is not covered. */
export interface RichTablePresentationState {
 readonly cell:Readonly<Record<string,string|null>>|null;
 readonly table:Readonly<Record<string,string|null>>|null;
}
export function parseTablePresentationState(json:string):RichTablePresentationState{
 const value=JSON.parse(json) as unknown;
 const group=(input:unknown,fields:readonly Field[]):Readonly<Record<string,string|null>>|null=>{
  if(input===null)return null;
  if(!input||typeof input!=="object")throw new TypeError("Invalid native table presentation state");
  const out:Record<string,string|null>={};
  for(const field of fields){const v=(input as Record<string,unknown>)[field.key];if(v!==null&&v!=="mixed"&&(typeof v!=="string"||!field.tokens.includes(v)))throw new TypeError("Invalid native table presentation state");out[field.key]=v as string|null;}
  return Object.freeze(out);
 };
 if(!value||typeof value!=="object")throw new TypeError("Invalid native table presentation state");
 const record=value as Record<string,unknown>;
 return Object.freeze({cell:group(record["cell"],richCellPresentationFields),table:group(record["table"],richTablePresentationFields)});
}

interface PresentationReader {supportsTablePresentation?():boolean;tablePresentationState?():RichTablePresentationState}
const fieldsOf=(fields:readonly Field[]):readonly RichToolbarField[]=>Object.freeze(fields.map(field=>Object.freeze({
 id:field.key,label:field.label,type:"select" as const,
 options:Object.freeze([{value:"",label:"Keep"},{value:"default",label:field.defaultToken===undefined?"None":"Default"},...field.tokens.filter(token=>token!==field.defaultToken).map(token=>({value:token,label:field.labels[field.tokens.indexOf(token)]!}))]),
})));
function reading(group:Readonly<Record<string,string|null>>|null|undefined,fields:readonly Field[]):RichToolbarReading{
 if(!group)return {kind:"unavailable"};
 const values:Record<string,string>={};let mixed=false;
 for(const field of fields){const v=group[field.key];if(v==="mixed"){mixed=true;values[field.key]="";}else values[field.key]=v===null||v===undefined||v===field.defaultToken?"default":v;}
 return {kind:mixed?"mixed":"uniform",values};
}
function intent(fields:readonly Field[],chosen:Readonly<Record<string,string>>):Record<string,string|null>|null{
 const out:Record<string,string|null>={};
 for(const field of fields){const value=chosen[field.key];if(!value)continue;if(value==="default"){out[field.key]=null;continue;}if(!field.tokens.includes(value))throw new TypeError(`Unknown ${field.label.toLowerCase()}`);out[field.key]=value;}
 return Object.keys(out).length?out:null;
}
/**
 * Toolbar adapters **Cell** (vertical alignment, fill, padding) and **Table** (caption position, border,
 * background, width): each one native command over the selection's coverage, one Undo step. Choosing
 * Default (or None) clears the stored token; Keep leaves a field unchanged. Readings are native mixed state.
 */
export function tablePresentationToolbarControls<P extends RichSelectionPolicy>(core:PresentationReader&object){
 if(core.supportsTablePresentation?.()!==true||typeof core.tablePresentationState!=="function")return [];
 const state=()=>core.tablePresentationState!();
 const owned=(c:ActionContext<P>)=>{if(c.core!==core)throw Error("Table presentation control belongs to a different Rust owner");};
 return [
  {id:"cell-presentation",label:"Cell",fields:fieldsOf(richCellPresentationFields),mixedHint:"Mixed cells: a chosen value applies to every selected cell; Keep leaves a field as it is.",
   read:()=>reading(state().cell,richCellPresentationFields),enabled:()=>state().cell!==null,
   command(c:ActionContext<P>,_value?:string,fields:Readonly<Record<string,string>>={}){owned(c);const data=intent(richCellPresentationFields,fields);return data?{kind:"setTableCellPresentation" as const,data:data as RichCellPresentationIntent}:null;}},
  {id:"table-presentation",label:"Table",fields:fieldsOf(richTablePresentationFields),mixedHint:"These settings apply to the whole table.",
   read:()=>reading(state().table,richTablePresentationFields),enabled:()=>state().table!==null,
   command(c:ActionContext<P>,_value?:string,fields:Readonly<Record<string,string>>={}){owned(c);const data=intent(richTablePresentationFields,fields);return data?{kind:"setTablePresentation" as const,data:data as RichTablePresentationIntent}:null;}},
 ];
}

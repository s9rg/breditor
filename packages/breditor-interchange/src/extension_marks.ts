/**
 * Declarative HTML converters for extension inline formats (docs/EXTENSION_SDK.md, "HTML converters for extension
 * marks"). A host maps an extension mark to `<span class="…">` with one `data-*` attribute per typed property. The
 * owner's inline catalog (`inlineCatalogJson`) is the contract: every mapped format must be one the owner admits, every
 * property of its contract must be mapped, and import checks each value against the declared type and bounds, which is
 * exactly what native admission checks, so a converted run is never refused later.
 */
import type {Literal} from "./wire.js";
import type {RichExtensionMarkConverter} from "./types.js";
export type {RichExtensionMarkConverter};

type ValueType=Readonly<{kind:"boolean"}|{kind:"integer";minimum:number|null;maximum:number|null}|{kind:"string";minimumUtf8Bytes:number;maximumUtf8Bytes:number}>;
interface ResolvedProperty {readonly name:string;readonly attribute:string;readonly required:boolean;readonly type:ValueType}
/** A converter checked against the owner's catalog. */
export interface ResolvedExtensionMark {readonly format:string;readonly className:string;readonly properties:readonly ResolvedProperty[];readonly attributes:ReadonlySet<string>}
/** Resolved converters, by format and by class. */
export interface ResolvedExtensionMarks {readonly byFormat:ReadonlyMap<string,ResolvedExtensionMark>;readonly byClass:ReadonlyMap<string,ResolvedExtensionMark>}
export const noExtensionMarks:ResolvedExtensionMarks=Object.freeze({byFormat:new Map(),byClass:new Map()});
const maxConverters=64;
const classToken=/^[a-z][a-z0-9-]{0,63}$/,dataAttribute=/^data-[a-z][a-z0-9-]{0,58}$/;
const encoder=new TextEncoder();
const isRecord=(value:unknown):value is Record<string,unknown>=>typeof value==="object"&&value!==null&&!Array.isArray(value);
function catalogFormats(catalogJson:string):Map<string,readonly {name:string;presence:string;valueType:ValueType}[]>{
  let parsed:unknown;try{parsed=JSON.parse(catalogJson);}catch{throw new TypeError("The owner's inline catalog is not JSON");}
  const formats=isRecord(parsed)&&Array.isArray(parsed["formats"])?parsed["formats"]:undefined;
  if(!formats)throw new TypeError("The owner's inline catalog has no formats");
  const out=new Map<string,readonly {name:string;presence:string;valueType:ValueType}[]>();
  for(const format of formats)if(isRecord(format)&&typeof format["kind"]==="string"&&Array.isArray(format["properties"]))out.set(format["kind"],format["properties"] as {name:string;presence:string;valueType:ValueType}[]);
  return out;
}
/**
 * Check `converters` (`InterchangeOptions.extensionMarks`) against the owner's inline catalog. Throws `TypeError`
 * naming the rejected converter, before any conversion runs.
 */
export function resolveExtensionMarks(converters:unknown,catalogJson:(()=>string)|undefined):ResolvedExtensionMarks{
  if(converters===undefined)return noExtensionMarks;
  if(!Array.isArray(converters)||converters.length>maxConverters)throw new TypeError(`extensionMarks must be an array of at most ${maxConverters} converters`);
  if(converters.length===0)return noExtensionMarks;
  if(typeof catalogJson!=="function")throw new TypeError("extensionMarks needs an owner with inlineCatalogJson()");
  const catalog=catalogFormats(catalogJson()),byFormat=new Map<string,ResolvedExtensionMark>(),byClass=new Map<string,ResolvedExtensionMark>();
  converters.forEach((converter:unknown,index)=>{
    const name=`extensionMarks[${index}]`;
    if(!isRecord(converter)||Object.keys(converter).some(key=>!["format","className","attributes"].includes(key)))throw new TypeError(`${name} must be {format, className, attributes?}`);
    const {format,className,attributes={}}=converter;
    if(typeof format!=="string"||!format.includes("/")||format.split("/")[0]!.startsWith("breditor"))throw new TypeError(`${name}.format must be an extension inline format`);
    const contract=catalog.get(format);
    if(!contract)throw new TypeError(`${name}.format ${JSON.stringify(format)} is not in the owner's inline catalog`);
    if(byFormat.has(format))throw new TypeError(`${name}.format ${JSON.stringify(format)} has two converters`);
    if(typeof className!=="string"||!classToken.test(className)||className.startsWith("breditor"))throw new TypeError(`${name}.className must match [a-z][a-z0-9-]{0,63} and not start with "breditor"`);
    if(byClass.has(className))throw new TypeError(`${name}.className ${JSON.stringify(className)} is used twice`);
    if(!isRecord(attributes))throw new TypeError(`${name}.attributes must be an object`);
    const names=new Set(contract.map(property=>property.name));
    for(const key of Object.keys(attributes))if(!names.has(key))throw new TypeError(`${name}.attributes names ${JSON.stringify(key)}, which ${format} does not declare`);
    const used=new Set<string>();
    const properties=contract.map((property):ResolvedProperty=>{
      const attribute=attributes[property.name];
      if(typeof attribute!=="string")throw new TypeError(`${name}.attributes must map ${JSON.stringify(property.name)}`);
      if(!dataAttribute.test(attribute)||attribute.startsWith("data-breditor"))throw new TypeError(`${name}.attributes[${JSON.stringify(property.name)}] must be a data-* attribute outside data-breditor-*`);
      if(used.has(attribute))throw new TypeError(`${name}.attributes uses ${attribute} twice`);
      if(!isRecord(property.valueType)||!["boolean","integer","string"].includes(property.valueType.kind as string))throw new TypeError(`${name}: ${format} property ${JSON.stringify(property.name)} has a value type this converter cannot carry`);
      used.add(attribute);
      return Object.freeze({name:property.name,attribute,required:property.presence==="required",type:Object.freeze({...property.valueType})});
    });
    const resolved:ResolvedExtensionMark=Object.freeze({format,className,properties:Object.freeze(properties),attributes:used});
    byFormat.set(format,resolved);byClass.set(className,resolved);
  });
  return Object.freeze({byFormat,byClass});
}
function valueAdmitted(type:ValueType,value:unknown):boolean{
  switch(type.kind){
    case "boolean":return typeof value==="boolean";
    case "integer":return typeof value==="number"&&Number.isSafeInteger(value)&&(type.minimum==null||value>=type.minimum)&&(type.maximum==null||value<=type.maximum);
    case "string":{if(typeof value!=="string")return false;const length=encoder.encode(value).length;return length>=type.minimumUtf8Bytes&&length<=type.maximumUtf8Bytes;}
  }
}
/** The attributes (`data-…="raw"`, unescaped) for `literal`, or undefined when it breaks the contract. */
export function extensionMarkAttributes(mark:ResolvedExtensionMark,literal:Literal):readonly (readonly [string,string])[]|undefined{
  const properties=literal.properties;
  if(Object.keys(properties).some(key=>!mark.properties.some(property=>property.name===key)))return undefined;
  const out:[string,string][]=[];
  for(const property of mark.properties){
    const value=properties[property.name];
    if(value===undefined){if(property.required)return undefined;continue;}
    if(!valueAdmitted(property.type,value))return undefined;
    out.push([property.attribute,typeof value==="string"?value:String(value)]);
  }
  return out;
}
function parse(type:ValueType,raw:string):unknown{
  switch(type.kind){
    case "boolean":return raw==="true"?true:raw==="false"?false:undefined;
    case "integer":return /^-?(?:0|[1-9][0-9]*)$/.test(raw)?Number(raw):undefined;
    case "string":return raw;
  }
}
/** The literal an element with `mark`'s class carries, or undefined when an attribute is missing or out of contract. */
export function extensionMarkLiteral(mark:ResolvedExtensionMark,attribute:(name:string)=>string|undefined):Literal|undefined{
  const properties:Record<string,unknown>={};
  for(const property of mark.properties){
    const raw=attribute(property.attribute);
    if(raw===undefined){if(property.required)return undefined;continue;}
    const value=parse(property.type,raw);
    if(value===undefined||!valueAdmitted(property.type,value))return undefined;
    properties[property.name]=value;
  }
  return {type:mark.format,properties} as Literal;
}
/** The converters `createRichInterchange` resolved into its options (none for bare options). */
export function extensionMarksOf(options:object|undefined):ResolvedExtensionMarks{return (options as {resolvedExtensionMarks?:ResolvedExtensionMarks}|undefined)?.resolvedExtensionMarks??noExtensionMarks;}

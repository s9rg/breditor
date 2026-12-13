/** Shape-strict bounded native metadata parsing; no JavaScript text segmentation. */
import type {RichWritingToolsRead,RichWritingHeading,RichWritingCounts} from "./writing_tools_types.js";
const maximum=8*1024*1024,textMaximum=4*1024*1024,domainMaximum=8192;
// Version 2 adds `paragraphs`; version 1 reads from an earlier paired runtime remain valid.
const countKeys=["words","graphemes","unicodeScalars","utf16Units","utf8Bytes","textBlocks"] as const;
const object=(value:unknown):value is Record<string,unknown>=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const fields=(value:Record<string,unknown>,keys:readonly string[])=>Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const decimal=(value:unknown,max:bigint):value is string=>typeof value==="string"&&/^(?:0|[1-9][0-9]{0,19})$/.test(value)&&BigInt(value)<=max;
const identity=(value:unknown):value is string=>typeof value==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
const wellFormed=(text:string)=>{for(const scalar of text){const code=scalar.codePointAt(0)!;if(code>=0xd800&&code<=0xdfff)return false;}return true;};
export function parseRichWritingTools(input:string,selection?:string):RichWritingToolsRead {
 const rejected=()=>new TypeError("Invalid native writing metadata");
 if(typeof input!=="string"||input.length>maximum||new TextEncoder().encode(input).byteLength>maximum)throw rejected();
 let value:unknown;try{value=JSON.parse(input);}catch{throw rejected();}
 if(!object(value)||!fields(value,["format","formatVersion","schema","document","revision","counts","outline"])||value["format"]!=="breditor/rich-writing-tools"||value["formatVersion"]!==1&&value["formatVersion"]!==2||!object(value["schema"])||!fields(value["schema"],["name","version","fingerprint"])||typeof value["schema"]["name"]!=="string"||value["schema"]["name"].length===0||value["schema"]["name"].length>256||!Number.isInteger(value["schema"]["version"])||Number(value["schema"]["version"])<1||Number(value["schema"]["version"])>0xffffffff||typeof value["schema"]["fingerprint"]!=="string"||!/^sha256:[0-9a-f]{64}$/.test(value["schema"]["fingerprint"])||!identity(value["document"])||!decimal(value["revision"],18446744073709551615n)||!Array.isArray(value["outline"])||value["outline"].length>domainMaximum)throw rejected();
 const version=value["formatVersion"] as 1|2;
 const counts=parseCounts(value["counts"],version===2);
 if(BigInt(value["outline"].length)>BigInt(counts.textBlocks))throw rejected();
 const seen=new Set<string>();let labelBytes=0;
 const outline=value["outline"].map((entry:unknown):RichWritingHeading=>{
  if(!object(entry)||!fields(entry,["block","level","label","labelTruncated"])||!identity(entry["block"])||seen.has(entry["block"])||!Number.isInteger(entry["level"])||Number(entry["level"])<1||Number(entry["level"])>6||typeof entry["label"]!=="string"||entry["label"].length>1024||!wellFormed(entry["label"])||typeof entry["labelTruncated"]!=="boolean")throw rejected();
  const bytes=new TextEncoder().encode(entry["label"]).byteLength;if(bytes>1024)throw rejected();labelBytes+=bytes;seen.add(entry["block"]);
  return Object.freeze({block:entry["block"],level:Number(entry["level"]),label:entry["label"],labelTruncated:entry["labelTruncated"]});
 });
 if(BigInt(labelBytes)>BigInt(counts.utf8Bytes))throw rejected();
 const selectionCounts=selection===undefined?undefined:parseSelectionCounts(selection);
 return Object.freeze({format:"breditor/rich-writing-tools",formatVersion:version,schema:Object.freeze({name:value["schema"]["name"],version:Number(value["schema"]["version"]),fingerprint:value["schema"]["fingerprint"]}),document:value["document"],revision:value["revision"],counts,...(selectionCounts?{selectionCounts}:{}),outline:Object.freeze(outline)});
}

function parseCounts(value:unknown,withParagraphs:boolean):RichWritingCounts{
 const reject=()=>new TypeError("Invalid native writing metadata");
 if(!object(value)||!fields(value,withParagraphs?[...countKeys,"paragraphs"]:countKeys))throw reject();
 for(const key of countKeys)if(!decimal(value[key],BigInt(key==="textBlocks"?domainMaximum:textMaximum)))throw reject();
 const {words,graphemes,unicodeScalars,utf16Units,utf8Bytes,textBlocks}=value as unknown as RichWritingCounts;
 const scalars=BigInt(unicodeScalars),units=BigInt(utf16Units),bytes=BigInt(utf8Bytes);
 if(BigInt(words)>scalars||BigInt(graphemes)>scalars||units<scalars||units>2n*scalars||
    bytes<units||bytes>4n*scalars||textBlocks==="0"&&bytes!==0n)throw reject();
 const paragraphs=value["paragraphs"];
 if(withParagraphs&&(!decimal(paragraphs,BigInt(domainMaximum))||BigInt(paragraphs)>BigInt(textBlocks)))throw reject();
 return Object.freeze({words,graphemes,unicodeScalars,utf16Units,utf8Bytes,textBlocks,...(withParagraphs?{paragraphs:paragraphs as string}:{})});
}

function parseSelectionCounts(input:string):RichWritingCounts|undefined{
 if(input==="null")return undefined;
 if(typeof input!=="string"||input.length>512)throw new TypeError("Invalid native writing metadata");
 let raw:unknown;try{raw=JSON.parse(input);}catch{throw new TypeError("Invalid native writing metadata");}
 const counts=parseCounts(raw,true);
 if(counts.textBlocks==="0"||counts.utf8Bytes==="0")throw new TypeError("Invalid native writing metadata");
 return counts;
}

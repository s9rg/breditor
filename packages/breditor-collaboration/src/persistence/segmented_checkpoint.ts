/** Storage shape/identity admission only. Every cold open additionally requires exact native replay. */
import {SharedEditorError} from "../core.js";
import {checkCheckpoint,checkDocumentCheckpoint,MAX_CHECKPOINT_BYTES} from "./session_database.js";
import {checkSearchCheckpoint} from "./search_checkpoint.js";
import {checkReviewedCheckpoint} from "./reviewed_checkpoint.js";
import {reviewedHistoryIdentity} from "../reviewed_history_validation.js";
import {MAX_SEGMENTED_ARCHIVE_BYTES,MAX_CONTINUED_ARCHIVE_BYTES,MAX_SEGMENT_ENTRIES,type SegmentedSessionIdentity,type SegmentedFile} from "./segmented_contract.js";
const bytes=(v:string)=>new TextEncoder().encode(v).byteLength;
const fail=()=>new SharedEditorError("segmented_checkpoint","Segmented checkpoint differs from its explicit storage identity or bounds");
export function object(value:unknown,keys:string):Record<string,unknown>{if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).sort().join(",")!==keys)throw fail();return value as Record<string,unknown>;}
export function checkSegmentedIdentity(value:SegmentedSessionIdentity):void {
 object(value,"history,rangeEditing,reviewedHistory,richLanguage,room,searchHistory,selectionEditing,writer");
 if(typeof value.room!=="string"||!value.room||bytes(value.room)>200||typeof value.writer!=="string"||!/^[1-9]\d{0,19}$/.test(value.writer)||BigInt(value.writer)>=18446744073709551615n||![1,2,3,4,5,6].includes(value.richLanguage)||(value.history!=="explicit"&&value.history!=="typing-v1")||(value.rangeEditing!=="original"&&value.rangeEditing!=="general-v1")||(value.selectionEditing!=="original"&&value.selectionEditing!=="document-v1")||value.selectionEditing==="document-v1"&&value.rangeEditing!=="general-v1"||value.searchHistory!==null&&value.searchHistory!=="search-v1")throw fail();
 if(value.reviewedHistory!==null){const v=reviewedHistoryIdentity(value.reviewedHistory);if(v.effectWriter===value.writer)throw fail();}
 if(new TextDecoder("utf-8",{fatal:true}).decode(new TextEncoder().encode(value.room))!==value.room)throw fail();
}
export function familyFor(identity:SegmentedSessionIdentity){return {scope:identity.selectionEditing==="document-v1"?"document-v1" as const:identity.rangeEditing==="general-v1"?"general-v1" as const:"original" as const,natural:identity.history==="typing-v1",reviewed:identity.reviewedHistory!==null,search:identity.searchHistory!==null};}
export function checkSegmentedRoot(input:string,i:SegmentedSessionIdentity):void {
 if(i.searchHistory)checkSearchCheckpoint(input,i.room,i.writer,i.richLanguage,i.history,i.rangeEditing,i.selectionEditing,i.reviewedHistory);
 else if(i.reviewedHistory)checkReviewedCheckpoint(input,i.room,i.writer,i.reviewedHistory,i.richLanguage,i.history,i.rangeEditing,i.selectionEditing);
 else if(i.selectionEditing==="document-v1")checkDocumentCheckpoint(input,i.room,i.writer,i.richLanguage,i.history);
 else checkCheckpoint(input,i.room,i.writer,i.richLanguage,i.history,i.rangeEditing);
}
interface Archive {format:"breditor/shared-segmented-history-session";formatVersion:1|2;family:ReturnType<typeof familyFor>;rootGeneration:string;rootCheckpoint:string;sealed:string[];active:string;continuedAfter?:number}
interface Segment {generation:string;start:number;entries:number;bytes:number;parentGeneration:unknown;parentSha256:unknown}
interface ImmutableFile {generation:string;json:string;sha256?:string}
interface RootFile extends ImmutableFile {entries:number}
interface SealedFile extends ImmutableFile {segment:Segment}
interface Prefix {root:RootFile;sealed:SealedFile[]}
interface CheckedCheckpoint extends Prefix {archive:Archive;active:Segment}
function id(value:unknown):asserts value is string{if(typeof value!=="string"||!value||bytes(value)>1024)throw fail();}
export function checkSegmentedCheckpoint(input:string,identity:SegmentedSessionIdentity,version:1|2=1):Archive {
 return readCheckpoint(input,identity,version).archive;
}
function readCheckpoint(input:string,identity:SegmentedSessionIdentity,version:1|2,previous?:Prefix):CheckedCheckpoint {
 const continued=version===2;
 checkSegmentedIdentity(identity);if(typeof input!=="string"||bytes(input)>(continued?MAX_CONTINUED_ARCHIVE_BYTES:MAX_SEGMENTED_ARCHIVE_BYTES))throw fail();
 const keys=continued?"active,continuedAfter,family,format,formatVersion,rootCheckpoint,rootGeneration,sealed":"active,family,format,formatVersion,rootCheckpoint,rootGeneration,sealed";
 const a=object(JSON.parse(input),keys) as unknown as Archive;
 if(a.format!=="breditor/shared-segmented-history-session"||a.formatVersion!==version||JSON.stringify(object(a.family,"natural,reviewed,scope,search"))!==JSON.stringify(familyFor(identity))||typeof a.rootCheckpoint!=="string"||!Array.isArray(a.sealed)||a.sealed.length>(continued?254:62)||a.sealed.some(s=>typeof s!=="string")||typeof a.active!=="string")throw fail();
 if(continued&&(!Number.isSafeInteger(a.continuedAfter)||a.continuedAfter!<1||a.continuedAfter!>63||a.continuedAfter!>a.sealed.length))throw fail();
 id(a.rootGeneration);
 // The outer envelope contains strings and small closed policy fields only. Do NOT stringify
 // segment bodies: their original native effect/property numbers can exceed JS safe integers.
 if(JSON.stringify({format:a.format,formatVersion:a.formatVersion,family:familyFor(identity),rootGeneration:a.rootGeneration,rootCheckpoint:a.rootCheckpoint,sealed:a.sealed,active:a.active,...(continued?{continuedAfter:a.continuedAfter}:{})})!==input)throw fail();
 let root=previous?.root;
 if(root?.generation!==a.rootGeneration||root.json!==a.rootCheckpoint){
  if(bytes(a.rootCheckpoint)>MAX_CHECKPOINT_BYTES)throw fail();
  checkSegmentedRoot(a.rootCheckpoint,identity);
  root={generation:a.rootGeneration,json:a.rootCheckpoint,entries:rootEntries(a).length};
 }
 const sealed:SealedFile[]=[],ids=new Set([root.generation]);
 let start=root.entries;
 for(const [index,json]of a.sealed.entries()){
  let file=previous?.sealed[index];
  if(file?.json!==json){
   const segment=readSegment(json);
   file={generation:segment.generation,json,segment};
  }
  const s=file.segment;
  if(ids.has(s.generation)||s.start!==start||(index+1!==a.continuedAfter&&s.entries===0))throw fail();
  ids.add(s.generation);start+=s.entries;sealed.push(file);
 }
 const active=readSegment(a.active);
 if(ids.has(active.generation)||active.start!==start)throw fail();
 return {archive:a,root,sealed,active};
}
function rootEntries(a:Archive):unknown[]{const r=JSON.parse(a.rootCheckpoint) as Record<string,unknown>,j=(a.family.natural||a.family.reviewed||a.family.search?r["journal"]:r) as Record<string,unknown>;if(!j||!Array.isArray(j["entries"])||j["entries"].length>1000)throw fail();return j["entries"];}
function readSegment(json:string):Segment {
 if(typeof json!=="string")throw fail();
 const size=bytes(json);
 if(size>MAX_CHECKPOINT_BYTES)throw fail();
 const s=object(JSON.parse(json),"entries,format,formatVersion,generation,joins,parentGeneration,parentSha256,publication,start,ui");
 if(s["format"]!=="breditor/shared-history-segment"||s["formatVersion"]!==1||!Number.isSafeInteger(s["start"])||Number(s["start"])<0||!Array.isArray(s["entries"])||s["entries"].length>MAX_SEGMENT_ENTRIES||!Array.isArray(s["joins"])||s["joins"].length>MAX_SEGMENT_ENTRIES||typeof s["publication"]!=="string"||!/^(0|[1-9]\d{0,19})$/.test(s["publication"])||BigInt(s["publication"])>18446744073709551615n)throw fail();
 const generation=s["generation"];id(generation);
 return {generation,start:Number(s["start"]),entries:s["entries"].length,bytes:size,parentGeneration:s["parentGeneration"],parentSha256:s["parentSha256"]};
}
function checkParent(segment:Segment,parent:SegmentedFile):void{
 if(segment.parentGeneration!==parent.generation||segment.parentSha256!==parent.sha256)throw fail();
}
export async function segmentedDigest(input:string):Promise<string>{const data=new TextEncoder().encode(input);const hash=await crypto.subtle.digest("SHA-256",data);return [...new Uint8Array(hash)].map(v=>v.toString(16).padStart(2,"0")).join("");}
async function materialize(file:ImmutableFile,kind:SegmentedFile["kind"]):Promise<SegmentedFile>{
 const {generation,json}=file;
 const sha256=file.sha256??=await segmentedDigest(json);
 return {generation,sha256,kind,json};
}
async function splitCheckedCheckpoint(checkpoint:Prefix&{active:Segment}):Promise<SegmentedFile[]>{
 const files=[await materialize(checkpoint.root,"root")];
 for(const file of checkpoint.sealed){
  checkParent(file.segment,files.at(-1)!);
  files.push(await materialize(file,"sealed"));
 }
 // The active segment lives in the head and has no immutable file checksum.
 checkParent(checkpoint.active,files.at(-1)!);
 return files;
}
/** Verify exact byte hashes/links without rewriting a native record or inferring any old format. */
export async function splitSegmentedCheckpoint(input:string,identity:SegmentedSessionIdentity,version:1|2=1):Promise<{archive:Archive;files:SegmentedFile[]}> {
 const checkpoint=readCheckpoint(input,identity,version);
 return {archive:checkpoint.archive,files:await splitCheckedCheckpoint(checkpoint)};
}
/** A live writer reuses only byte-identical immutable files for its own identity and format. */
export function createSegmentedCheckpointReader(identity:SegmentedSessionIdentity,version:1|2){
 let prefix:Prefix|undefined;
 return {
  prepare(input:string){
   const checked=readCheckpoint(input,identity,version,prefix);
   const {archive,root,sealed,active}=checked;
   prefix={root,sealed};
   const work={root,sealed,active};
   return {
    archive,
    active: {generation:active.generation,entries:active.entries,bytes:active.bytes},
    sealedGenerations:sealed.map(file=>file.generation),
    files:()=>splitCheckedCheckpoint(work),
   };
  },
  clear(){prefix=undefined;},
 };
}

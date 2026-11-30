/** Explicit new native recovery capability. Metadata never supplies writer/storage authority. */
import {SharedEditorError} from "./core.js";
export interface SharedSegmentedHistoryInfo {
 readonly rootGeneration:string;readonly activeGeneration:string;readonly sealedGenerations:number;
 readonly retainedEntries:number;readonly activeEntries:number;readonly undoItems:number;readonly redoItems:number;
}
export interface SharedHistoryUsage {
 readonly used:number;
 readonly limit:number;
}
export interface SharedDocumentHistoryCapacity {
 readonly activeEntries:SharedHistoryUsage;
 readonly retainedEntries:number;
 readonly activeBytes:SharedHistoryUsage;
 readonly checkpointBytes:SharedHistoryUsage;
 readonly generationFiles:SharedHistoryUsage|null;
 readonly undoItems:number;
 readonly redoItems:number;
 readonly undoItemLimit:number;
 readonly reviewedEffects:SharedHistoryUsage|null;
}
export interface SharedSegmentedRustCapability {
 segmented_history_version?():string;segmented_history_enabled?():boolean;
 segmented_history_info_json?():string;segmented_checkpoint?():string;
 document_history_capacity_json?():string;
 continued_history_enabled?():boolean;continued_history_checkpoint?():string;
 continue_history?(observation:unknown,next:string):void;
 enable_segmented_history?(observation:unknown,root:string,active:string):void;
 seal_history_segment?(observation:unknown,next:string):void;
 observer_history_sealing_version?():string;
 seal_observer_history_segment?(observation:unknown,next:string):void;
 verify_segmented_recovery_origin?(observation:unknown,origin:SharedSegmentedRustCapability,originObservation:unknown):void;
}
function validCounter(value:unknown):value is number {
 return typeof value==="number"&&Number.isSafeInteger(value)&&value>=0;
}

function readUsage(value:unknown):SharedHistoryUsage {
 if(!value||typeof value!=="object"||!Object.hasOwn(value,"used")||!Object.hasOwn(value,"limit")||Object.keys(value).length!==2)throw invalidCapacity();
 const {used,limit}=value as Record<string,unknown>;
 if(!validCounter(used)||!validCounter(limit)||used>limit)throw invalidCapacity();
 return Object.freeze({used,limit});
}

function invalidCapacity():SharedEditorError {
 return new SharedEditorError("document_history_capacity","Invalid native document history capacity");
}

export function parseDocumentHistoryCapacity(input:string,segmented:boolean):Readonly<SharedDocumentHistoryCapacity> {
 if(typeof input!=="string"||input.length>4096)throw invalidCapacity();
 let value:unknown;
 try{value=JSON.parse(input);}catch{throw invalidCapacity();}
 if(!value||typeof value!=="object"||Object.keys(value).sort().join(",")!=="activeBytes,activeEntries,checkpointBytes,generationFiles,redoItems,retainedEntries,reviewedEffects,undoItemLimit,undoItems")throw invalidCapacity();
 const {retainedEntries,undoItems,redoItems,undoItemLimit,generationFiles,reviewedEffects,
  activeEntries:entries,activeBytes:active,checkpointBytes:checkpoint}=value as Record<string,unknown>;
 const activeEntries=readUsage(entries),activeBytes=readUsage(active),checkpointBytes=readUsage(checkpoint);
 const generations=generationFiles===null?null:readUsage(generationFiles);
 if(!validCounter(retainedEntries)||activeEntries.used>retainedEntries||activeBytes.used>checkpointBytes.used||
  !validCounter(undoItems)||!validCounter(redoItems)||!validCounter(undoItemLimit)||undoItems>undoItemLimit||redoItems>undoItemLimit||
  (generations!==null)!==segmented||generations&&generations.used<2)throw invalidCapacity();
 return Object.freeze({activeEntries,retainedEntries,activeBytes,checkpointBytes,generationFiles:generations,
  undoItems,redoItems,undoItemLimit,reviewedEffects:reviewedEffects===null?null:readUsage(reviewedEffects)});
}
/** A detached bounded native read, not a serialized admission proof or lease. */
export function parseSegmentedHistoryInfo(input:string,continued=false):Readonly<SharedSegmentedHistoryInfo>|null {
 const fail=()=>new SharedEditorError("segmented_history_read","Invalid native generation information");
 if(typeof input!=="string"||input.length>8192)throw fail();
 const value:unknown=JSON.parse(input);if(value===null)return null;
 if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).sort().join(",")!=="activeEntries,activeGeneration,redoItems,retainedEntries,rootGeneration,sealedGenerations,undoItems")throw fail();
 const v=value as SharedSegmentedHistoryInfo;
 const generations=continued?256:64,undo=continued?16000:1000;
 if(typeof v.rootGeneration!=="string"||!v.rootGeneration||typeof v.activeGeneration!=="string"||!v.activeGeneration||v.rootGeneration===v.activeGeneration||![v.sealedGenerations,v.retainedEntries,v.activeEntries,v.undoItems,v.redoItems].every(n=>Number.isSafeInteger(n)&&n>=0)||v.sealedGenerations<1||v.sealedGenerations>=generations||v.retainedEntries>generations*1000||v.activeEntries>1000||v.activeEntries>v.retainedEntries||v.undoItems>undo||v.redoItems>undo)throw fail();
 return Object.freeze({...v});
}

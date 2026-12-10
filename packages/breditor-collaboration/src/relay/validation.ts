import {SharedEditorError,SharedRichEditor} from "../core.js";
import type {SharedWriterClock} from "../types.js";
import type {SharedProfileDescriptor} from "../profile.js";
import type {SharedRelayIdentity} from "./types.js";
import {sharedProtocolLanguage} from "../protocol.js";

export class SharedRelayError extends SharedEditorError {
 /** Canonical raster IDs reported for a rejected metadata publication. */
 declare readonly requiredAssets?:readonly string[];
 constructor(code:string,requiredAssets?:readonly string[]){
  super(code,`Shared relay: ${code}`);
  this.name="SharedRelayError";
  if(requiredAssets)this.requiredAssets=Object.freeze([...requiredAssets]);
 }
}
export const MAX_RASTER_PUBLICATION_ERROR_BYTES=80*1024;
export function rasterPublicationError(reply:Record<string,unknown>):SharedRelayError|undefined{
 if(reply["kind"]!=="error"||reply["code"]!=="group_rejected"||reply["reason"]!=="asset_bytes_required")return undefined;
 const raw=reply["assets"];
 if(!Array.isArray(raw)||raw.length===0||raw.length>1024)throw new SharedRelayError("protocol_error");
 const assets=raw.map(digest);
 if(new Set(assets).size!==assets.length)throw new SharedRelayError("protocol_error");
 return new SharedRelayError("asset_bytes_required",assets);
}
/**
 * A room-authority refusal of a restricted account's change (`group_rejected` with reason `restricted`):
 * the relay judged the complete group against the account's restricted-editing policy and stored nothing.
 * Distinct from other rejected groups so a host can reopen from the room's catch-up.
 */
export function restrictedEditError(reply:Record<string,unknown>):SharedRelayError|undefined{
 return reply["kind"]==="error"&&reply["code"]==="group_rejected"&&reply["reason"]==="restricted"?new SharedRelayError("restricted_edit_refused"):undefined;
}
export function object(value:unknown):Record<string,unknown>{if(!value||typeof value!=="object"||Array.isArray(value))throw new SharedRelayError("protocol_error");return value as Record<string,unknown>;}
export function string(value:unknown,max:number):string{if(typeof value!=="string"||value.length>max)throw new SharedRelayError("protocol_error");return value;}
export function counter(value:unknown):string{const n=string(value,10);if(!/^(0|[1-9][0-9]*)$/.test(n)||BigInt(n)>2147483647n)throw new SharedRelayError("protocol_error");return n;}
export function decimal(value:unknown):string{const n=string(value,20);if(!/^(0|[1-9][0-9]*)$/.test(n)||BigInt(n)>18446744073709551615n)throw new SharedRelayError("protocol_error");return n;}
export function writer(value:unknown):string{const n=decimal(value);if(n==="0"||n==="18446744073709551615")throw new SharedRelayError("protocol_error");return n;}
export function digest(value:unknown):string{const d=string(value,71);if(!/^sha256:[0-9a-f]{64}$/.test(d))throw new SharedRelayError("protocol_error");return d;}
export function secret(value:unknown):string{const s=string(value,64);if(!/^[0-9a-f]{64}$/.test(s))throw new SharedRelayError("credential_invalid");return s;}
export function endpoint(value:string):string{let url:URL;try{url=new URL(value);}catch{throw new SharedRelayError("endpoint_invalid");}if(!["ws:","wss:"].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw new SharedRelayError("endpoint_invalid");return url.href;}
export function identity(value:SharedRelayIdentity):SharedRelayIdentity{
 const principal=string(value.principal,128),room=string(value.room,200);
 if(!principal||!room||/[\x00-\x1f\x7f]/.test(principal)||new TextEncoder().encode(principal).length>128||new TextEncoder().encode(room).length>200)throw new SharedRelayError("identity_invalid");
 const version=transportVersion(value.writerTransport);
 return Object.freeze({endpoint:endpoint(value.endpoint),principal,room,writer:writer(value.writer),credential:secret(value.credential),...(version===2?{writerTransport:"atomic-v2" as const}:{})});
}
export function transportVersion(value:unknown):1|2{if(value===undefined)return 1;if(value==="atomic-v2")return 2;throw new SharedRelayError("writer_transport_invalid");}
/** A returned capability confirms the explicitly requested contract; it never selects one. */
export function transportCapabilities(value:unknown,version:1|2,selectionPolicy:"original"|"document-v1"="original"):readonly string[]{
 const capabilities=value??[];
 if(!Array.isArray(capabilities)||capabilities.length>3||new Set(capabilities).size!==capabilities.length||capabilities.some(c=>c!=="assets"&&c!=="writerTransportV2"&&c!==(selectionPolicy==="document-v1"?"documentPresenceV1":"presence")))throw new SharedRelayError("protocol_error");
 if(capabilities.includes("writerTransportV2")!==(version===2))throw new SharedRelayError("writer_transport_mismatch");
 return capabilities as string[];
}
export function timeout(value:number|undefined):number{const n=value??10_000;if(!Number.isInteger(n)||n<100||n>30_000)throw new SharedRelayError("timeout_invalid");return n;}
export function clock(value:unknown,expectedWriter:string):SharedWriterClock{const c=object(value);if(writer(c["writer"])!==expectedWriter)throw new SharedRelayError("writer_mismatch");return{writer:expectedWriter,through:counter(c["through"]),prefixDigest:digest(c["prefixDigest"])};}
export function frame(value:unknown):string{const s=string(value,5*1024*1024);if(new TextEncoder().encode(s).length>5*1024*1024)throw new SharedRelayError("protocol_error");return s;}
export function descriptor(value:unknown):SharedProfileDescriptor{
 const d=object(JSON.parse(string(value,16*1024)));
 if(d["format"]!=="breditor/shared-rich-profile-descriptor"||d["formatVersion"]!==1||sharedProtocolLanguage(d)===undefined)throw new SharedRelayError("profile_mismatch");
 digest(d["schemaFingerprint"]);return d as unknown as SharedProfileDescriptor;
}
export type SharedTransportReader=Pick<SharedRichEditor,"descriptor"|"writerClock"|"writerClockV2"|"writerGroups"|"writerGroupsV2">&Partial<Pick<SharedRichEditor,"supportsWriterPrefixRead"|"writerClockAt">>;
export function checkDescriptor(core:SharedTransportReader,d:SharedProfileDescriptor):void{const local=core.descriptor();if(sharedProtocolLanguage(d)===undefined||d.abiVersion!==local.abiVersion||d.modelVersion!==local.modelVersion||d.journalVersion!==local.journalVersion||d.richLanguageVersion!==local.richLanguageVersion||d.schemaFingerprint!==local.schemaFingerprint||d.schema?.name!==local.schema.name||d.schema?.version!==local.schema.version)throw new SharedRelayError("profile_mismatch");}
export interface GroupMetadata {writer:string;from:string;through:string;previousDigest:string;groupDigest:string}
export function groupMetadata(raw:string,version:1|2=1):GroupMetadata{const g=object(JSON.parse(raw));if(g["format"]!=="breditor/shared-writer-group"||g["formatVersion"]!==version||g["kind"]!=="action")throw new SharedRelayError("writer_origin_invalid");return{writer:writer(g["writer"]),from:counter(g["from"]),through:counter(g["through"]),previousDigest:digest(g["previousDigest"]),groupDigest:digest(g["groupDigest"])};}
/** Read native canonical prefix proof; never rebuild or merge a JS replicated document. */
export function prefixAt(core:SharedTransportReader,id:string,through:string,version:1|2=1):string{
 writer(id);counter(through);if(version!==1&&version!==2)throw new SharedRelayError("writer_transport_invalid");const local=clock(version===2?core.writerClockV2(id):core.writerClock(id),id);if(BigInt(through)>BigInt(local.through))throw new SharedRelayError("server_ahead");
 if(through===local.through)return local.prefixDigest;
 if(core.supportsWriterPrefixRead?.()===true&&typeof core.writerClockAt==='function'){const value=clock(core.writerClockAt(id,through,version),id);if(value.through!==through)throw new SharedRelayError("protocol_error");return value.prefixDigest;}
 // Legacy group export is LOCAL-author-only. A foreign clock can be ahead of
 // the selected server cut; its numeric counter must never index our own groups.
 const batch=version===2?core.writerGroupsV2(through):core.writerGroups(through);if(batch.writer!==id)throw new SharedRelayError("writer_prefix_unavailable");const first=batch.groups[0];if(first===undefined)throw new SharedRelayError("history_fork");const group=groupMetadata(first,version);if(group.writer!==id||group.from!==through)throw new SharedRelayError("history_fork");return group.previousDigest;
}
export function checkClock(core:SharedTransportReader,c:SharedWriterClock,version:1|2=1):void{if(prefixAt(core,c.writer,c.through,version)!==c.prefixDigest)throw new SharedRelayError("history_fork");}

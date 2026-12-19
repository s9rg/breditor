import {createStandardRichInlinePresentationV1,type RichInlinePresentation} from "@breditor/experimental-rich-content";
/**
 * One recovered rich-editor startup. The native profile produced its inline catalog deterministically,
 * the JavaScript presentation validator rejected it once, and a complete second validation of the same
 * catalog then passed. Record it as browser-engine fault evidence (docs/WEBKIT_FAULT_RECOVERY.md); the
 * opened editor is fully valid.
 */
export interface RichStartupRecovery {readonly kind:"engineBoundaryRetry";readonly rejected:"rich_presentation.invalid_catalog"}
/** Optional host callback; a throwing callback never fails startup. */
export type RichStartupRecoveryListener=(recovery:RichStartupRecovery)=>void;
const recovery:RichStartupRecovery=Object.freeze({kind:"engineBoundaryRetry",rejected:"rich_presentation.invalid_catalog"});
/** Rejections whose only observed cause for a native catalog is a numeric misread in the browser engine. */
function catalogRejection(error:unknown):boolean{
 return error instanceof TypeError&&(error.message.startsWith("Rich inline presentation: ")||error.message==="Standard inline V1 requires every exact revision-one format");
}
export function checkStartupRecoveryListener(value:unknown):asserts value is RichStartupRecoveryListener|undefined{
 if(value!==undefined&&typeof value!=="function")throw new TypeError("onStartupRecovery must be a function");
}
/**
 * Validates the native inline catalog for one opening, with one independent retry.
 *
 * The catalog is an immutable string, so a correct engine rejects it again: then the original error is
 * thrown unchanged. Host-supplied manifests fail the same way twice. Nothing else is retried.
 */
export function createStartupPresentation(catalogJson:string,additional:unknown,language:1|2|3|4|5|6,listener?:RichStartupRecoveryListener):RichInlinePresentation{
 const linkPolicy=language===5||language===6?2:1;
 try{return createStandardRichInlinePresentationV1(catalogJson,additional,linkPolicy);}
 catch(first){
  if(!catalogRejection(first))throw first;
  let presentation:RichInlinePresentation;
  try{presentation=createStandardRichInlinePresentationV1(catalogJson,additional,linkPolicy);}catch{throw first;}
  try{listener?.(recovery);}catch{/* Reporting is observational only. */}
  return presentation;
 }
}

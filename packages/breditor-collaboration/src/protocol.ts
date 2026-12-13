/** Exact original protocol pairs; neither a schema name nor a version range selects a language. */
export type SharedProtocolBinding=
 |{abiVersion:1;modelVersion:11;journalVersion:12;richLanguageVersion?:never;blockLayoutVersion?:never}
 |{abiVersion:1;modelVersion:12;journalVersion:13;richLanguageVersion:2;blockLayoutVersion?:never}
 |{abiVersion:1;modelVersion:13;journalVersion:14;richLanguageVersion:3;blockLayoutVersion:1}
 |({abiVersion:1;modelVersion:14;journalVersion:15;richLanguageVersion:4;blockLayoutVersion:1;linkPolicyVersion?:never}&{readonly [K in SharedV4SliceVersion]:1})
 |({abiVersion:1;modelVersion:15;journalVersion:16;richLanguageVersion:5;blockLayoutVersion:1;linkPolicyVersion:2;listMarkerVersion?:never;mentionKindVersion?:never;documentTitleVersion?:never;tableOfContentsVersion?:never;embedVersion?:never;customBlockVersion?:never;skipItemVersion?:never;htmlCommentVersion?:never;generalHtmlVersion?:never;editableRangeVersion?:never;inlineBookmarkVersion?:never;textDirectionVersion?:never;tablePresentationVersion?:never;imageLayoutVersion?:never;layoutTablesVersion?:never}&{readonly [K in SharedV4SliceVersion]:1})
 |({abiVersion:1;modelVersion:16;journalVersion:17;richLanguageVersion:6;blockLayoutVersion:1;linkPolicyVersion:2;listMarkerVersion:1;mentionKindVersion:1;documentTitleVersion:1;tableOfContentsVersion:1;embedVersion:1;whiteboardVersion?:1;customBlockVersion:1;skipItemVersion:1;htmlCommentVersion:1;generalHtmlVersion:1;editableRangeVersion:1;inlineBookmarkVersion:1;textDirectionVersion:1;tablePresentationVersion:1;imageLayoutVersion:1;layoutTablesVersion:1}&{readonly [K in SharedV4SliceVersion]:1});
/** Explicit shared rich languages. 4 is the frozen V4 grammar with causal model 14 and journal 15;
 * 5 is V4 with the safeLinkV2 link policy, causal model 15 and journal 16; 6 is V5 plus the V1 parity grammar
 * slices (docs/RICH_LANGUAGE_V6.md), causal model 16 and journal 17. */
export type SharedRichLanguage=1|2|3|4|5|6;
/** Descriptor fields naming each frozen V4 slice; every V4 descriptor carries all of them as 1. */
export const sharedV4SliceVersions=Object.freeze(["listNumberingVersion","textLanguageVersion","imageLinkVersion","detailsVersion","mentionVersion","tableCaptionVersion","pageBreakVersion","bookmarkVersion"] as const);
export type SharedV4SliceVersion=typeof sharedV4SliceVersions[number];
/** Exact membership; never a range, so a future language is not mapped to an older one. */
export function isSharedRichLanguage(value:unknown):value is SharedRichLanguage{return value===1||value===2||value===3||value===4||value===5||value===6;}
/** Causal model selected by an explicit language. */
export function sharedModelVersion(language:SharedRichLanguage):11|12|13|14|15|16{return language===6?16:language===5?15:language===4?14:language===3?13:language===2?12:11;}
/** Original journal binding selected by an explicit language. */
export function sharedJournalVersion(language:SharedRichLanguage):12|13|14|15|16|17{return language===6?17:language===5?16:language===4?15:language===3?14:language===2?13:12;}
export function sharedProtocolLanguage(value:unknown):SharedRichLanguage|undefined {
 if(!value||typeof value!=="object"||Array.isArray(value))return undefined;
 const d=value as Record<string,unknown>;
 if(d["abiVersion"]!==1)return undefined;
 const whiteboards=d["whiteboardVersion"];
 if(whiteboards!==undefined&&(d["richLanguageVersion"]!==6||whiteboards!==1))return undefined;
 const slices=sharedV4SliceVersions.map(name=>d[name]);
 const link=d["linkPolicyVersion"],markers=d["listMarkerVersion"],kinds=d["mentionKindVersion"],title=d["documentTitleVersion"],contents=d["tableOfContentsVersion"],embeds=d["embedVersion"],custom=d["customBlockVersion"],skip=d["skipItemVersion"],comments=d["htmlCommentVersion"],general=d["generalHtmlVersion"],ranges=d["editableRangeVersion"],anchors=d["inlineBookmarkVersion"],direction=d["textDirectionVersion"],presentation=d["tablePresentationVersion"],imageLayout=d["imageLayoutVersion"],layout=d["layoutTablesVersion"],noV6=markers===undefined&&kinds===undefined&&title===undefined&&contents===undefined&&embeds===undefined&&custom===undefined&&skip===undefined&&comments===undefined&&general===undefined&&ranges===undefined&&anchors===undefined&&direction===undefined&&presentation===undefined&&imageLayout===undefined&&layout===undefined,noSlices=slices.every(version=>version===undefined)&&link===undefined&&noV6;
 if(d["modelVersion"]===11&&d["journalVersion"]===12&&d["richLanguageVersion"]===undefined&&d["blockLayoutVersion"]===undefined&&noSlices)return 1;
 if(d["modelVersion"]===12&&d["journalVersion"]===13&&d["richLanguageVersion"]===2&&d["blockLayoutVersion"]===undefined&&noSlices)return 2;
 if(d["modelVersion"]===13&&d["journalVersion"]===14&&d["richLanguageVersion"]===3&&d["blockLayoutVersion"]===1&&noSlices)return 3;
 if(d["modelVersion"]===14&&d["journalVersion"]===15&&d["richLanguageVersion"]===4&&d["blockLayoutVersion"]===1&&slices.every(version=>version===1)&&link===undefined&&noV6)return 4;
 if(d["modelVersion"]===15&&d["journalVersion"]===16&&d["richLanguageVersion"]===5&&d["blockLayoutVersion"]===1&&slices.every(version=>version===1)&&link===2&&noV6)return 5;
 if(d["modelVersion"]===16&&d["journalVersion"]===17&&d["richLanguageVersion"]===6&&d["blockLayoutVersion"]===1&&slices.every(version=>version===1)&&link===2&&markers===1&&kinds===1&&title===1&&contents===1&&embeds===1&&custom===1&&skip===1&&comments===1&&general===1&&ranges===1&&anchors===1&&direction===1&&presentation===1&&imageLayout===1&&layout===1)return 6;
 return undefined;
}

/** Capability reuse only. This never selects a compiled grammar or accepts unknown future revisions. */
export function isStructuralRichLanguage(language:unknown):language is 2|3|4|5{return language===2||language===3||language===4||language===5;}
/** Rich V4 and V5 share every V4 slice (V5 only widens the link URL policy to safeLinkV2). */
export function isRichV4Family(language:unknown):language is 4|5{return language===4||language===5;}
/** The link URL policy of an owner: 2 (safeLinkV2) for an explicit rich V5 owner, else 1. */
export function richLinkPolicyVersionOf(core:{richLanguageVersion?():number;linkPolicyVersion?():number}|undefined):1|2{
 return core?.richLanguageVersion?.()===5&&core.linkPolicyVersion?.()===2?2:1;
}

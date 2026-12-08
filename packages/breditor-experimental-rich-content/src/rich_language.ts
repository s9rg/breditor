/** Capability reuse only. This never selects a compiled grammar or accepts unknown future revisions. */
export function isStructuralRichLanguage(language:unknown):language is 2|3|4|5|6{return language===2||language===3||language===4||language===5||language===6;}
/** Rich V4, V5 and V6 share every V4 slice (V5 widens the link URL policy to safeLinkV2; V6 keeps it and adds
 * the V1 parity slices). */
export function isRichV4Family(language:unknown):language is 4|5|6{return language===4||language===5||language===6;}
/** The link URL policy of an owner: 2 (safeLinkV2) for an explicit rich V5 or V6 owner, else 1. */
export function richLinkPolicyVersionOf(core:{richLanguageVersion?():number;linkPolicyVersion?():number}|undefined):1|2{
 const language=core?.richLanguageVersion?.();return (language===5||language===6)&&core?.linkPolicyVersion?.()===2?2:1;
}

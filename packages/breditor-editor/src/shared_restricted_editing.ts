import type {RichRestrictedPolicy} from "@breditor/experimental-rich-content";

export interface SharedRestrictedEditingOptions {
 readonly policy:RichRestrictedPolicy;
}

/** Own a snapshot of host policy across asynchronous opening and watchdog retries. */
export function checkSharedRestrictedEditing(value:SharedRestrictedEditingOptions|undefined):SharedRestrictedEditingOptions|undefined {
 if(value===undefined)return undefined;
 const ids=typeof value==="object"?value?.policy?.editable:undefined;
 const editable=Array.isArray(ids)?Array.from(ids):undefined;
 if(!editable||editable.some(block=>typeof block!=="string"))throw new TypeError("restrictedEditing requires a policy with editable block ids");
 return {policy:{editable}};
}

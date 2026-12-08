/** Shared collaboration supports the explicit rich languages 1–6. Language 4 is the frozen V4
 * grammar with its own causal model 14 and journal 15; language 5 is V4 with the safeLinkV2 link
 * policy (causal model 15, journal 16); language 6 is V5 plus the V1 parity grammar slices (causal
 * model 16, journal 17). Nothing outside 1–6 is ever mapped to an existing language. */
export function checkSharedRichLanguage(value:unknown):asserts value is 1|2|3|4|5|6|undefined{
 if(value!==undefined&&value!==1&&value!==2&&value!==3&&value!==4&&value!==5&&value!==6)throw new TypeError("Expected richLanguage 1, 2, 3, 4, 5 or 6");
}

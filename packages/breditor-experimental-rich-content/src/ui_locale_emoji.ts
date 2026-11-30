/**
 * Chrome strings of the opt-in emoji tools (docs/EMOJI.md): the `:` autocomplete menu and the emoji picker.
 * Kept in a separate block so the original catalog keys and their English defaults stay byte-identical.
 * Emoji names are dataset data (English built-in data, localized through `createRichEmojiCatalog({names})`);
 * the built-in category labels and skin-tone names are chrome and live here.
 */
export interface RichEmojiUiStrings {
 readonly emojiLabel:string;readonly emojiLoading:string;readonly emojiCountOne:string;readonly emojiCount:string;readonly emojiEmpty:string;
 readonly emojiSearch:string;readonly emojiCategory:string;readonly emojiAll:string;readonly emojiGrid:string;readonly emojiSkinTone:string;
 readonly emojiToneDefault:string;readonly emojiToneLight:string;readonly emojiToneMediumLight:string;readonly emojiToneMedium:string;
 readonly emojiToneMediumDark:string;readonly emojiToneDark:string;
 readonly emojiCategoryRecent:string;readonly emojiCategorySmileys:string;readonly emojiCategoryPeople:string;readonly emojiCategoryAnimals:string;
 readonly emojiCategoryFood:string;readonly emojiCategoryTravel:string;readonly emojiCategoryActivities:string;readonly emojiCategoryObjects:string;
 readonly emojiCategorySymbols:string;readonly emojiCategoryFlags:string;
}
/** English defaults of the emoji chrome. */
export const richEmojiUiStringsEn:Readonly<RichEmojiUiStrings>=Object.freeze({
 emojiLabel:"Emoji",emojiLoading:"Loading emoji…",emojiCountOne:"1 emoji",emojiCount:"{count} emoji",emojiEmpty:"No matching emoji",
 emojiSearch:"Search emoji",emojiCategory:"Emoji category",emojiAll:"All emoji",emojiGrid:"Emoji",emojiSkinTone:"Skin tone",
 emojiToneDefault:"Default skin tone",emojiToneLight:"Light skin tone",emojiToneMediumLight:"Medium-light skin tone",emojiToneMedium:"Medium skin tone",
 emojiToneMediumDark:"Medium-dark skin tone",emojiToneDark:"Dark skin tone",
 emojiCategoryRecent:"Recently used",emojiCategorySmileys:"Smileys & emotion",emojiCategoryPeople:"People & body",emojiCategoryAnimals:"Animals & nature",
 emojiCategoryFood:"Food & drink",emojiCategoryTravel:"Travel & places",emojiCategoryActivities:"Activities",emojiCategoryObjects:"Objects",
 emojiCategorySymbols:"Symbols",emojiCategoryFlags:"Flags",
});
/** Placeholders each emoji template may use. */
export const richEmojiUiParameters:Readonly<Partial<Record<keyof RichEmojiUiStrings,readonly string[]>>>=Object.freeze({emojiCount:["count"]});
/** UI key of each built-in category id. */
export const richEmojiCategoryUiKeys=Object.freeze({
 "smileys-emotion":"emojiCategorySmileys","people-body":"emojiCategoryPeople","animals-nature":"emojiCategoryAnimals","food-drink":"emojiCategoryFood",
 "travel-places":"emojiCategoryTravel",activities:"emojiCategoryActivities",objects:"emojiCategoryObjects",symbols:"emojiCategorySymbols",flags:"emojiCategoryFlags",
} as const satisfies Record<string,keyof RichEmojiUiStrings>);
/** UI key of each skin tone. */
export const richEmojiToneUiKeys=Object.freeze({
 default:"emojiToneDefault",light:"emojiToneLight","medium-light":"emojiToneMediumLight",medium:"emojiToneMedium","medium-dark":"emojiToneMediumDark",dark:"emojiToneDark",
} as const satisfies Record<string,keyof RichEmojiUiStrings>);

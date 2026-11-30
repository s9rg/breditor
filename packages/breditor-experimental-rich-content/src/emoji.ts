/**
 * Opt-in emoji catalog (docs/EMOJI.md). Emoji are ordinary Unicode text: nothing here adds grammar,
 * formats or commands. This module is DOM-free and data-free; it validates a host- or SDK-supplied
 * versioned dataset (`breditor/emoji-dataset` version 1, for example the separate built-in English
 * entry `@breditor/editor/emoji-data`), applies optional localized names, ranks searches, applies a
 * skin-tone modifier and keeps a host-owned "recently used" list. No storage is touched implicitly.
 */

/** Fitzpatrick skin-tone choices (Unicode `Emoji_Modifier` U+1F3FB..U+1F3FF) plus the unmodified default. */
export type RichEmojiSkinTone="default"|"light"|"medium-light"|"medium"|"medium-dark"|"dark";
export const richEmojiSkinTones:readonly RichEmojiSkinTone[]=Object.freeze(["default","light","medium-light","medium","medium-dark","dark"]);
const modifiers:Readonly<Record<Exclude<RichEmojiSkinTone,"default">,string>>=Object.freeze({light:"\u{1F3FB}","medium-light":"\u{1F3FC}",medium:"\u{1F3FD}","medium-dark":"\u{1F3FE}",dark:"\u{1F3FF}"});

/** One dataset entry as supplied. `emoji` is the unmodified (fully qualified) sequence. */
export interface RichEmojiInput {
 readonly emoji:string;
 /** English (dataset-language) short name, for example the CLDR short name "grinning face". */
 readonly name:string;
 /** Extra `:shortcode:` names. The name-derived code (`grinning_face`) is added when the name yields one. */
 readonly shortcodes?:readonly string[];
 /** Search-only keywords. */
 readonly keywords?:readonly string[];
 /** True when the sequence accepts one skin-tone modifier after its first code point. */
 readonly tone?:boolean;
}
export interface RichEmojiCategoryInput {readonly id:string;readonly label:string;readonly emoji:readonly RichEmojiInput[]}
/** Versioned dataset record. `emojiVersion` names the Unicode Emoji data release its names follow. */
export interface RichEmojiDataset {
 readonly format:"breditor/emoji-dataset";readonly formatVersion:1;
 readonly id:string;readonly emojiVersion:string;readonly lang:string;
 readonly categories:readonly RichEmojiCategoryInput[];
}
/** Host-localized presentation keyed by the unmodified emoji. Names and keywords are added to search; the dataset name stays searchable. */
export type RichEmojiNames=Readonly<Record<string,Readonly<{name:string;keywords?:readonly string[]}>>>;
export interface RichEmojiCatalogOptions {
 readonly dataset:RichEmojiDataset;
 /** Optional localized names (for example from CLDR annotations for the chrome language). */
 readonly names?:RichEmojiNames;
 /** Optional localized labels of host (non built-in) category ids. Built-in ids are labelled by the UI catalog. */
 readonly categoryLabels?:Readonly<Record<string,string>>;
}
/** One admitted entry. `label` is the localized name when supplied, else `name`. */
export interface RichEmoji {
 readonly emoji:string;readonly name:string;readonly label:string;readonly category:string;
 readonly shortcodes:readonly string[];readonly keywords:readonly string[];readonly tone:boolean;
}
export interface RichEmojiCategory {readonly id:string;readonly label:string;readonly emoji:readonly RichEmoji[]}
export interface RichEmojiSearchOptions {readonly category?:string|null;readonly limit?:number}
export interface RichEmojiCatalog {
 readonly id:string;readonly emojiVersion:string;readonly lang:string;
 readonly categories:readonly RichEmojiCategory[];
 /** Entry of an unmodified emoji. */
 get(emoji:string):RichEmoji|undefined;
 /** Entry of a shortcode (without colons, lowercase). */
 shortcode(code:string):RichEmoji|undefined;
 /** Entry whose unmodified or skin-toned text is exactly `text`. */
 resolve(text:string):RichEmoji|undefined;
 /** Deterministic ranking: exact shortcode, shortcode prefix, name start, then every term prefixing a word. */
 search(query:string,options?:RichEmojiSearchOptions):readonly RichEmoji[];
}
/** Host-owned recently-used storage. Breditor never reads or writes browser storage itself. */
export interface RichEmojiRecentStore {read():readonly string[];write(emoji:readonly string[]):void}
export const RICH_EMOJI_MAX_CATEGORIES=32;
export const RICH_EMOJI_MAX_ENTRIES=4096;
export const RICH_EMOJI_MAX_RECENT=24;
/** Built-in category ids (Unicode emoji groups); their labels come from the UI catalog. */
export const richEmojiBuiltInCategories=Object.freeze(["smileys-emotion","people-body","animals-nature","food-drink","travel-places","activities","objects","symbols","flags"] as const);

const controls=/[\u0000-\u001F\u007F-\u009F\u2028\u2029]/;
const shortcodePattern=/^[a-z0-9+][a-z0-9_+-]{0,47}$/;
const wellFormed=(value:string):boolean=>(value as unknown as {isWellFormed?:()=>boolean}).isWellFormed?.()??!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(value);
type Segmenter=new(locale?:string,options?:{granularity:"grapheme"})=>{segment(input:string):Iterable<unknown>};
/** Grapheme count by `Intl.Segmenter` (UAX #29); scalar count where unavailable. */
export function richGraphemeCount(value:string):number{
 const S=(Intl as unknown as {Segmenter?:Segmenter}).Segmenter;
 if(S){let count=0;for(const _ of new S(undefined,{granularity:"grapheme"}).segment(value))count++;return count;}
 return [...value].length;
}
function plain(value:unknown,what:string):Readonly<Record<string,unknown>>{
 if(value===null||typeof value!=="object"||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw new TypeError(`Expected ${what} to be a plain object`);
 return value as Readonly<Record<string,unknown>>;
}
function only(value:Readonly<Record<string,unknown>>,keys:readonly string[],what:string):void{for(const key of Object.keys(value))if(!keys.includes(key))throw new TypeError(`Unknown ${what} key ${JSON.stringify(key)}`);}
function label(value:unknown,what:string,max:number):string{
 if(typeof value!=="string"||!value.trim()||value.length>max||controls.test(value)||!wellFormed(value))throw new TypeError(`Expected ${what} to be a nonempty string of at most ${max} characters without control characters`);
 return value;
}
function words(value:unknown,what:string,max:number):readonly string[]{
 if(value===undefined)return Object.freeze([]);
 if(!Array.isArray(value)||value.length>max)throw new TypeError(`Expected ${what} to be an array of at most ${max} strings`);
 return Object.freeze(value.map((word,index)=>label(word,`${what}[${index}]`,48)));
}
/** One emoji text: one grapheme of at most 32 UTF-16 units, well formed, no controls or white space. */
export function isRichEmojiText(value:unknown):value is string{
 return typeof value==="string"&&!!value&&value.length<=32&&!controls.test(value)&&!/\s/u.test(value)&&wellFormed(value)&&richGraphemeCount(value)===1;
}
/** The shortcode derived from a name: lowercase ASCII words joined by `_` (`"thumbs up"` → `thumbs_up`). */
export function richEmojiNameShortcode(name:string):string{
 return name.normalize("NFKD").replace(/[̀-ͯ]/g,"").toLowerCase().replace(/&/g," and ").replace(/[^a-z0-9+]+/g,"_").replace(/^_+|_+$/g,"").slice(0,48);
}
/** `text` with one skin-tone modifier after its first code point (an emoji presentation selector there is dropped). */
export function applyRichEmojiSkinTone(entry:Pick<RichEmoji,"emoji"|"tone">,tone:RichEmojiSkinTone|undefined):string{
 if(!entry.tone||tone===undefined||tone==="default")return entry.emoji;
 const modifier=modifiers[tone];if(!modifier)throw new TypeError(`Unknown skin tone ${JSON.stringify(tone)}`);
 const scalars=[...entry.emoji],rest=scalars.slice(1);if(rest[0]==="️")rest.shift();
 return scalars[0]+modifier+rest.join("");
}
export function requireRichEmojiSkinTone(value:unknown):RichEmojiSkinTone{
 if(typeof value!=="string"||!(richEmojiSkinTones as readonly string[]).includes(value))throw new TypeError("Expected skin tone default, light, medium-light, medium, medium-dark or dark");
 return value as RichEmojiSkinTone;
}
const split=(value:string):string[]=>value.toLocaleLowerCase().split(/[\s_,.:;!?'’"()&/]+/u).filter(Boolean);

/** Validate a dataset (and optional localized names) once and freeze an indexed catalog. Throws before any DOM exists. */
export function createRichEmojiCatalog(options:RichEmojiCatalogOptions):RichEmojiCatalog{
 const input=plain(options,"emoji catalog options");only(input,["dataset","names","categoryLabels"],"emoji catalog option");
 const data=plain(input["dataset"],"emoji dataset");only(data,["format","formatVersion","id","emojiVersion","lang","categories"],"emoji dataset");
 if(data["format"]!=="breditor/emoji-dataset"||data["formatVersion"]!==1)throw new TypeError("Expected a breditor/emoji-dataset version 1 record");
 const id=data["id"],version=data["emojiVersion"],lang=data["lang"];
 if(typeof id!=="string"||!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(id))throw new TypeError("Expected an emoji dataset id");
 if(typeof version!=="string"||!/^[0-9]{1,3}\.[0-9]{1,3}$/.test(version))throw new TypeError("Expected an emoji dataset emojiVersion such as 15.1");
 if(typeof lang!=="string"||!/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8}){0,7}$/.test(lang))throw new TypeError("Expected a BCP 47 emoji dataset language");
 const names=input["names"]===undefined?{}:plain(input["names"],"emoji names");
 const categoryLabels=input["categoryLabels"]===undefined?{}:plain(input["categoryLabels"],"emoji category labels");
 const list=data["categories"];
 if(!Array.isArray(list)||list.length<1||list.length>RICH_EMOJI_MAX_CATEGORIES)throw new TypeError(`Expected 1 to ${RICH_EMOJI_MAX_CATEGORIES} emoji categories`);
 const byEmoji=new Map<string,RichEmoji>(),byCode=new Map<string,RichEmoji>(),byText=new Map<string,RichEmoji>(),seenCategories=new Set<string>();
 let total=0;
 const categories=list.map((value,c)=>{
  const where=`emoji categories[${c}]`,category=plain(value,where);only(category,["id","label","emoji"],where);
  const cid=category["id"];if(typeof cid!=="string"||!/^[a-z][a-z0-9-]{0,31}$/.test(cid)||seenCategories.has(cid))throw new TypeError(`Expected ${where}.id to be a unique [a-z][a-z0-9-]{0,31} id`);
  seenCategories.add(cid);
  const own=categoryLabels[cid];
  const categoryLabel=own===undefined?label(category["label"],`${where}.label`,64):label(own,`emoji category label ${cid}`,64);
  const entries=category["emoji"];
  if(!Array.isArray(entries)||entries.length<1||entries.length>RICH_EMOJI_MAX_ENTRIES)throw new TypeError(`Expected ${where}.emoji to be a nonempty array`);
  total+=entries.length;if(total>RICH_EMOJI_MAX_ENTRIES)throw new RangeError(`An emoji catalog holds at most ${RICH_EMOJI_MAX_ENTRIES} entries`);
  const admitted=entries.map((raw,index)=>{
   const at=`${where}.emoji[${index}]`,entry=plain(raw,at);only(entry,["emoji","name","shortcodes","keywords","tone"],at);
   const emoji=entry["emoji"];if(!isRichEmojiText(emoji))throw new TypeError(`Expected ${at}.emoji to be exactly one emoji grapheme`);
   if(byEmoji.has(emoji))throw new TypeError(`Duplicate emoji ${JSON.stringify(emoji)}`);
   const name=label(entry["name"],`${at}.name`,128);
   if(entry["tone"]!==undefined&&typeof entry["tone"]!=="boolean")throw new TypeError(`Expected ${at}.tone to be a boolean`);
   const extra=words(entry["shortcodes"],`${at}.shortcodes`,8);
   const derived=richEmojiNameShortcode(name),codes:string[]=[];
   for(const code of shortcodePattern.test(derived)?[derived,...extra]:extra){
    if(!shortcodePattern.test(code))throw new TypeError(`Expected ${at} shortcode ${JSON.stringify(code)} to match [a-z0-9+][a-z0-9_+-]{0,47}`);
    if(codes.includes(code))continue;
    // A name-derived code that collides keeps the first entry; an explicit duplicate is a dataset error.
    if(byCode.has(code)){if(code===derived)continue;throw new TypeError(`Duplicate emoji shortcode ${JSON.stringify(code)}`);}
    codes.push(code);
   }
   const local=names[emoji]===undefined?undefined:plain(names[emoji],`emoji name ${emoji}`);
   if(local)only(local,["name","keywords"],`emoji name ${emoji}`);
   const localName=local?label(local["name"],`emoji name ${emoji}`,128):undefined;
   const keywords=Object.freeze([...words(entry["keywords"],`${at}.keywords`,16),...(local?words(local["keywords"],`emoji name ${emoji}.keywords`,16):[])]);
   const admittedEntry:RichEmoji=Object.freeze({emoji,name,label:localName??name,category:cid,shortcodes:Object.freeze(codes),keywords,tone:entry["tone"]===true});
   byEmoji.set(emoji,admittedEntry);for(const code of codes)byCode.set(code,admittedEntry);
   for(const tone of richEmojiSkinTones)byText.set(applyRichEmojiSkinTone(admittedEntry,tone),admittedEntry);
   return admittedEntry;
  });
  return Object.freeze({id:cid,label:categoryLabel,emoji:Object.freeze(admitted)});
 });
 for(const key of Object.keys(names))if(!byEmoji.has(key))throw new TypeError(`Localized emoji name for ${JSON.stringify(key)}, which the dataset does not contain`);
 for(const key of Object.keys(categoryLabels))if(!seenCategories.has(key))throw new TypeError(`Emoji category label for unknown category ${JSON.stringify(key)}`);
 const all=Object.freeze(categories.flatMap(category=>category.emoji));
 const haystacks=new Map(all.map(entry=>[entry,Object.freeze({label:split(entry.label),name:split(entry.name),all:[...new Set([...split(entry.label),...split(entry.name),...entry.keywords.flatMap(split),...entry.shortcodes.flatMap(split)])]})]));
 const search=(query:string,options:RichEmojiSearchOptions={}):readonly RichEmoji[]=>{
  const category=options.category??null,limit=options.limit??RICH_EMOJI_MAX_ENTRIES;
  if(typeof query!=="string")throw new TypeError("Expected an emoji search query");
  if(category!==null&&!seenCategories.has(category))throw new TypeError(`Unknown emoji category ${JSON.stringify(category)}`);
  if(!Number.isSafeInteger(limit)||limit<1)throw new TypeError("Expected a positive emoji search limit");
  const pool=category===null?all:categories.find(group=>group.id===category)!.emoji;
  const needle=query.trim().toLocaleLowerCase().slice(0,64),terms=split(needle).slice(0,8);
  if(!needle||!terms.length)return Object.freeze(pool.slice(0,limit));
  const rank=(entry:RichEmoji):number=>{
   if(entry.shortcodes.includes(needle))return 0;
   if(entry.shortcodes.some(code=>code.startsWith(needle)))return 1;
   const hay=haystacks.get(entry)!;
   if(!terms.every(term=>hay.all.some(word=>word.startsWith(term))))return -1;
   return hay.label[0]?.startsWith(terms[0]!)||hay.name[0]?.startsWith(terms[0]!)?2:3;
  };
  return Object.freeze(pool.map((entry,index)=>({entry,index,score:rank(entry)})).filter(row=>row.score>=0).sort((a,b)=>a.score-b.score||a.index-b.index).slice(0,limit).map(row=>row.entry));
 };
 return Object.freeze({id,emojiVersion:version,lang,categories:Object.freeze(categories),
  get:(emoji:string)=>byEmoji.get(emoji),shortcode:(code:string)=>byCode.get(code),resolve:(text:string)=>byText.get(text),search});
}
/** Valid, unique, known recent emoji from a host store (at most 24). Store failures read as empty and are reported. */
export function readRichEmojiRecent(catalog:RichEmojiCatalog,store:RichEmojiRecentStore|undefined,report?:(error:unknown)=>void):readonly RichEmoji[]{
 if(!store)return Object.freeze([]);
 let raw:unknown;try{raw=store.read();}catch(error){report?.(error);return Object.freeze([]);}
 if(!Array.isArray(raw))return Object.freeze([]);
 const out:RichEmoji[]=[];
 for(const value of raw.slice(0,RICH_EMOJI_MAX_RECENT*2)){if(typeof value!=="string")continue;const entry=catalog.get(value);if(entry&&!out.includes(entry))out.push(entry);if(out.length>=RICH_EMOJI_MAX_RECENT)break;}
 return Object.freeze(out);
}
/** Move one used emoji (by its unmodified text) to the front of the host store. Never throws. */
export function recordRichEmojiRecent(catalog:RichEmojiCatalog,store:RichEmojiRecentStore|undefined,entry:RichEmoji,report?:(error:unknown)=>void):void{
 if(!store)return;
 const next=[entry.emoji,...readRichEmojiRecent(catalog,store,report).map(item=>item.emoji).filter(emoji=>emoji!==entry.emoji)].slice(0,RICH_EMOJI_MAX_RECENT);
 try{store.write(Object.freeze(next));}catch(error){report?.(error);}
}
/** A skin-tone option: a fixed tone or a host callback read at each insertion. */
export type RichEmojiSkinToneOption=RichEmojiSkinTone|(()=>RichEmojiSkinTone);
export function readRichEmojiSkinTone(option:RichEmojiSkinToneOption|undefined):RichEmojiSkinTone{
 if(option===undefined)return "default";
 return requireRichEmojiSkinTone(typeof option==="function"?option():option);
}
export function requireRichEmojiCatalog(value:unknown):RichEmojiCatalog{
 const catalog=value as RichEmojiCatalog|null;
 if(!catalog||typeof catalog!=="object"||!Object.isFrozen(catalog)||typeof catalog.search!=="function"||typeof catalog.resolve!=="function"||!Array.isArray(catalog.categories))throw new TypeError("Expected an emoji catalog from createRichEmojiCatalog");
 return catalog;
}

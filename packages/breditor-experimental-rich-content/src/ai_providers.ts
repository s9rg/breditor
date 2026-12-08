/**
 * Pluggable AI and language providers (docs/AI_AND_LANGUAGE_TOOLS.md, "Provider registry and reference providers").
 *
 * A host registers named provider sets (rewrite, language review, chat, inline completion) and selects one; the
 * registry's dispatch functions call the selected set's provider at request time. A capability the selected set
 * lacks refuses the request before anything is sent. Breditor bundles no vendor: the reference providers below are
 * deterministic local stand-ins for tests, demos and offline hosts, not language models or linguistic dictionaries.
 */
import type {RichRewriteProvider,RichRewriteProviderRequest,RichRewriteOutput} from "./ai_rewrite.js";
import type {RichLanguageIssue,RichLanguageProvider,RichLanguageProviderRequest} from "./language_check.js";
import type {RichAiChatProvider,RichAiChatProviderRequest,RichAiChatChunk} from "./ai_chat.js";
import type {RichAiCompletionProvider,RichAiCompletionRequest} from "./ai_completion.js";

export type RichAiCapability="rewrite"|"language"|"chat"|"complete";
/** One named provider set. Every function is the host's own; the registry adds no transport. */
export interface RichAiProviderSet {
 readonly id:string;readonly label:string;
 readonly rewrite?:RichRewriteProvider;readonly language?:RichLanguageProvider;
 readonly chat?:RichAiChatProvider;readonly complete?:RichAiCompletionProvider;
}
export interface RichAiProviderInfo {readonly id:string;readonly label:string;readonly capabilities:readonly RichAiCapability[]}
/** Refusal of a request whose selected provider set lacks the capability (nothing was sent). */
export class RichAiProviderUnavailableError extends Error {
 readonly capability:RichAiCapability;
 constructor(capability:RichAiCapability){super(`The selected provider does not offer ${capability}`);this.name="RichAiProviderUnavailableError";this.capability=capability;}
}
export interface RichAiProviderRegistry {
 list():readonly RichAiProviderInfo[];
 selected():string|null;
 /** Select a registered set by id; throws for an unknown id. */
 select(id:string):void;
 /** Whether the selected set offers `capability`. */
 has(capability:RichAiCapability):boolean;
 subscribe(listener:()=>void):()=>void;
 /** Dispatchers for the tools' `provider` options: each calls the selected set at request time. */
 readonly rewrite:RichRewriteProvider;readonly language:RichLanguageProvider;
 readonly chat:RichAiChatProvider;readonly complete:RichAiCompletionProvider;
}
const providerId=/^[a-z0-9][a-z0-9-]{0,63}$/;
const capabilities:readonly RichAiCapability[]=["rewrite","language","chat","complete"];
/** Create a registry over host provider sets (at most 32, unique ids). The first set is selected unless `selected` names another. */
export function createRichAiProviderRegistry(sets:readonly RichAiProviderSet[],options:{readonly selected?:string}={}):RichAiProviderRegistry{
 if(!Array.isArray(sets)||sets.length>32)throw new TypeError("Expected at most 32 provider sets");
 const byId=new Map<string,RichAiProviderSet>();
 for(const set of sets){
  if(!set||typeof set!=="object"||typeof set.id!=="string"||!providerId.test(set.id)||byId.has(set.id))throw new TypeError("Expected provider sets with unique lowercase ids");
  if(typeof set.label!=="string"||!set.label.trim()||set.label.length>64)throw new TypeError("Expected a provider label of 1-64 characters");
  for(const capability of capabilities)if(set[capability]!==undefined&&typeof set[capability]!=="function")throw new TypeError(`Expected ${capability} to be a provider function`);
  byId.set(set.id,Object.freeze({...set}));
 }
 let current:string|null=options.selected??sets[0]?.id??null;
 if(current!==null&&!byId.has(current))throw new TypeError("The selected provider set is not registered");
 const listeners=new Set<()=>void>();
 const pick=<K extends RichAiCapability>(capability:K):NonNullable<RichAiProviderSet[K]>=>{const fn=current===null?undefined:byId.get(current)?.[capability];if(typeof fn!=="function")throw new RichAiProviderUnavailableError(capability);return fn as NonNullable<RichAiProviderSet[K]>;};
 return Object.freeze({
  list:()=>Object.freeze([...byId.values()].map(set=>Object.freeze({id:set.id,label:set.label,capabilities:Object.freeze(capabilities.filter(c=>typeof set[c]==="function"))}))),
  selected:()=>current,
  select(id:string){if(!byId.has(id))throw new TypeError("Unknown provider set");if(id===current)return;current=id;for(const listener of [...listeners])listener();},
  has:(capability:RichAiCapability)=>current!==null&&typeof byId.get(current)?.[capability]==="function",
  subscribe(listener:()=>void){listeners.add(listener);return()=>{listeners.delete(listener);};},
  rewrite:(request:RichRewriteProviderRequest)=>pick("rewrite")(request),
  language:(request:RichLanguageProviderRequest)=>pick("language")(request),
  chat:(request:RichAiChatProviderRequest)=>pick("chat")(request),
  complete:(request:RichAiCompletionRequest)=>pick("complete")(request),
 });
}

// ---- Reference providers: deterministic, local, no network. ----
const sentenceEnd=/[.!?…]$/u;
/** Collapse runs of spaces, capitalize each sentence start and end the text with punctuation. */
function tidy(text:string):string{
 return text.split("\n").map(line=>{
  const collapsed=line.replace(/[ \t]{2,}/g," ").trim();if(!collapsed)return collapsed;
  const capitalized=collapsed.replace(/(^|[.!?]\s+)(\p{Ll})/gu,(_,lead:string,letter:string)=>lead+letter.toLocaleUpperCase());
  return sentenceEnd.test(capitalized)?capitalized:`${capitalized}.`;
 }).join("\n");
}
function firstSentence(text:string):string{const match=/^.*?[.!?…](?=\s|$)/su.exec(text.trim());return match?match[0]:text.trim();}
const aborted=(signal:AbortSignal)=>{if(signal.aborted)throw signal.reason instanceof Error?signal.reason:Error("aborted");};
export interface RichReferenceAiOptions {
 /** Words offered by the reference inline completion, in preference order (at most 10 000). */
 readonly words?:readonly string[];
 /** Delay before each streamed chat word, in milliseconds (default 0). */
 readonly streamDelayMs?:number;
}
/**
 * A deterministic local provider set (`id: "reference"`): rewrite (tidy spacing, capitalization and punctuation;
 * `shorter` keeps the first sentence; translations are refused), a streaming chat that summarizes the shared context
 * and proposes a tidied rewrite when asked, and word completion from `words`. Formatted-scope requests are answered
 * in the same format.
 */
export function createRichReferenceAiProvider(options:RichReferenceAiOptions={}):RichAiProviderSet{
 const words=[...(options.words??[])];if(words.length>10_000||words.some(word=>typeof word!=="string"||!word||word.length>64))throw new TypeError("Expected at most 10000 completion words");
 const delay=options.streamDelayMs??0;if(!Number.isSafeInteger(delay)||delay<0||delay>10_000)throw new RangeError("Expected streamDelayMs between 0 and 10000");
 const rewrite=(request:RichRewriteProviderRequest):RichRewriteOutput=>{
  aborted(request.signal);
  if(request.action?.startsWith("translate:"))throw Error("The reference provider does not translate");
  const transform=request.action==="shorter"?firstSentence:tidy;
  if(request.formatted)return request.formatted.format==="markdown"?{markdown:transform(request.formatted.content)}:{html:request.formatted.content};
  return {text:transform(request.text)};
 };
 const chat=async function*(request:RichAiChatProviderRequest):AsyncGenerator<RichAiChatChunk>{
  const last=request.messages[request.messages.length-1]?.text??"",shared=request.context;
  const answer=shared.length?`You shared ${shared.length} excerpt${shared.length===1?"":"s"} (${shared.map(item=>`${item.label}: ${[...item.text].length} characters`).join("; ")}).`:"No document text is shared with me.";
  for(const word of `${answer} You asked: ${last}`.split(/(?<=\s)/u)){
   aborted(request.signal);
   if(delay)await new Promise<void>((resolve,reject)=>{const timer=setTimeout(resolve,delay);request.signal.addEventListener("abort",()=>{clearTimeout(timer);reject(request.signal.reason);},{once:true});});
   yield {text:word};
  }
  const target=shared[0];
  if(target&&/\b(rewrite|improve|fix|tidy)\b/iu.test(last))yield {proposal:{context:target.id,text:tidy(target.text)}};
 };
 const complete=(request:RichAiCompletionRequest):{text:string}=>{
  aborted(request.signal);
  const partial=/[\p{L}\p{N}'’-]+$/u.exec(request.prefix)?.[0]??"";if(!partial)return {text:""};
  const lower=partial.toLocaleLowerCase(),match=words.find(word=>word.length>partial.length&&word.toLocaleLowerCase().startsWith(lower));
  return {text:match?match.slice(partial.length):""};
 };
 return Object.freeze({id:"reference",label:"Reference (local)",rewrite,chat,complete});
}

export interface RichReferenceLanguageOptions {
 /** Known words per BCP 47 primary language (`en`, `de`, …). A word is checked case-insensitively. */
 readonly dictionaries:Readonly<Record<string,readonly string[]>>;
 /** Language of text without a text-language tag (default the first dictionary). */
 readonly defaultLanguage?:string;
}
function editDistanceOne(a:string,b:string):boolean{
 if(a===b||Math.abs(a.length-b.length)>1)return false;
 let i=0,j=0,edits=0;
 while(i<a.length&&j<b.length){if(a[i]===b[j]){i++;j++;continue;}if(++edits>1)return false;if(a.length>b.length)i++;else if(b.length>a.length)j++;else{i++;j++;}}
 return edits+(a.length-i)+(b.length-j)<=1;
}
/**
 * A WProofreader-style language review provider over host word lists, local and deterministic: unknown words
 * (spelling, with dictionary words one edit away as suggestions), a repeated word (grammar) and doubled spaces
 * (punctuation/style). It honours the request's per-span `languages` metadata and `defaultLanguage`; issues are
 * reported per segment with block offsets. A vendor service implements the same `RichLanguageProvider` contract.
 */
export function createRichReferenceLanguageProvider(options:RichReferenceLanguageOptions):RichLanguageProvider{
 const entries=Object.entries(options?.dictionaries??{});if(!entries.length||entries.length>32)throw new TypeError("Expected 1-32 dictionaries");
 const dictionaries=new Map<string,Set<string>>();
 for(const [language,list] of entries){if(!/^[a-z]{2,3}$/.test(language)||!Array.isArray(list)||list.length>200_000)throw new TypeError("Expected dictionaries keyed by primary language with at most 200000 words");dictionaries.set(language,new Set(list.map(word=>String(word).toLocaleLowerCase())));}
 const fallback=options.defaultLanguage??entries[0]![0];
 const primary=(tag:string|undefined)=>(tag??fallback).toLowerCase().split("-")[0]!;
 return (request:RichLanguageProviderRequest):readonly RichLanguageIssue[]=>{
  aborted(request.signal);
  const issues:RichLanguageIssue[]=[],defaultLanguage=request.defaultLanguage??fallback;
  for(const segment of request.segments){
   const languageAt=(offset:number)=>request.languages?.find(span=>span.block===segment.block&&span.start<=offset&&offset<span.end)?.language??defaultLanguage;
   const text=segment.text;let previous:{word:string;end:number}|undefined;
   for(const match of text.matchAll(/\p{L}[\p{L}\p{M}'’]*/gu)){
    const word=match[0],start=segment.start+match.index,end=start+word.length,dictionary=dictionaries.get(primary(languageAt(start)));
    const between=previous?text.slice(previous.end-segment.start,match.index):"";
    if(previous&&previous.word.toLocaleLowerCase()===word.toLocaleLowerCase()&&/^\s+$/u.test(between)){
     issues.push({range:{block:segment.block,start:previous.end,end},message:`Repeated word “${word}”.`,suggestions:[""],kind:"grammar"});
    }else if(dictionary&&!dictionary.has(word.toLocaleLowerCase())){
     const lower=word.toLocaleLowerCase(),suggestions=[...dictionary].filter(candidate=>editDistanceOne(lower,candidate)).slice(0,8);
     issues.push({range:{block:segment.block,start,end},message:`“${word}” is not in the ${primary(languageAt(start))} dictionary.`,suggestions,kind:"spelling"});
    }
    previous={word,end};
   }
   for(const match of text.matchAll(/ {2,}/g))issues.push({range:{block:segment.block,start:segment.start+match.index,end:segment.start+match.index+match[0].length},message:"Use a single space.",suggestions:[" "],kind:"style",autocorrect:true});
  }
  return issues;
 };
}

/** A host-owned custom dictionary: the words it holds are never reported. Its scope is the panels that share it. */
export interface RichLanguageDictionary {
 has(word:string):boolean;
 add(word:string):void;
 remove(word:string):void;
 words():readonly string[];
 subscribe(listener:()=>void):()=>void;
}
/** Create a custom dictionary (at most 10 000 words of 1-64 characters, compared case-insensitively). */
export function createRichLanguageDictionary(initial:readonly string[]=[]):RichLanguageDictionary{
 const words=new Map<string,string>(),listeners=new Set<()=>void>();
 const check=(word:unknown):string=>{if(typeof word!=="string"||!word.trim()||word.length>64||/[\u0000-\u001f\u007f]/.test(word))throw new TypeError("Expected a dictionary word of 1-64 characters");return word.trim();};
 const emit=()=>{for(const listener of [...listeners])listener();};
 for(const word of initial){const value=check(word);words.set(value.toLocaleLowerCase(),value);}
 if(words.size>10_000)throw new RangeError("A dictionary holds at most 10000 words");
 return Object.freeze({
  has:(word:string)=>typeof word==="string"&&words.has(word.trim().toLocaleLowerCase()),
  add(word:string){const value=check(word),key=value.toLocaleLowerCase();if(words.has(key))return;if(words.size>=10_000)throw new RangeError("A dictionary holds at most 10000 words");words.set(key,value);emit();},
  remove(word:string){if(words.delete(check(word).toLocaleLowerCase()))emit();},
  words:()=>Object.freeze([...words.values()]),
  subscribe(listener:()=>void){listeners.add(listener);return()=>{listeners.delete(listener);};},
 });
}

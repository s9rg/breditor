/**
 * Opt-in emoji input (docs/EMOJI.md): the `:` autocomplete menu and the `emoji-shortcode-v1` rule.
 *
 * The menu is the shared typed-trigger session (`suggestion_session.ts`): an accessible listbox that
 * never takes focus, Rust-read triggers, AbortSignal-cancelled providers and stale-result rejection.
 * It opens only at a block start or after white space in a paragraph or heading (never in a code block),
 * never over an inline code mark, never during composition, and stays dormant until the query reaches
 * `minQueryLength`. Choosing publishes ONE guarded text replacement of the typed `:query` by the emoji
 * (local `replaceTextRange`; shared `delete_text`+`insert_text` batch), so one Undo restores `:query`.
 *
 * `emoji-shortcode-v1` converts a just-completed `:shortcode:` the same way, after the literal closing
 * colon was accepted as ordinary typing: one Undo restores the literal text. It never runs for paste,
 * composition, remote edits or programmatic commands. Emoji are plain text; no grammar changes.
 */
import type {RichCommand,RichCommandOutcome,RichSelection} from "./core.js";
import {isProse,presentationModel,text,type ElementNode,type RichPresentationModel} from "./model.js";
import {standardInlineKindsV1} from "./standard_inline_v1.js";
import {applyRichEmojiSkinTone,readRichEmojiSkinTone,recordRichEmojiRecent,requireRichEmojiCatalog,type RichEmoji,type RichEmojiCatalog,type RichEmojiRecentStore,type RichEmojiSkinToneOption} from "./emoji.js";
import {RichSuggestionSession,type RichSuggestionContext,type RichSuggestionCancelReason,type RichSuggestionHost,type RichSuggestionProviderRequest,type RichSuggestionRun,type RichSuggestionSpec,type RichSuggestionState} from "./suggestion_session.js";
import {defaultRichUi} from "./ui_locale.js";

/** The emoji autocomplete trigger. */
export const richEmojiTrigger=":";
/** Stable id of the shortcode rule (browser rule; Rust still owns every edit and its history). */
export const richEmojiShortcodeRuleId="emoji-shortcode-v1";
/** Menu option: the unmodified emoji is the identity; `text` is what is inserted (skin tone applied at choose time). */
export interface RichEmojiOption {readonly id:string;readonly label:string;readonly description?:string;readonly entry:RichEmoji}
/** Optional host ranking: return unmodified emoji of the catalog (sync or async; aborted results are discarded). */
export type RichEmojiProvider=(query:string,request:RichSuggestionProviderRequest)=>readonly string[]|Promise<readonly string[]>;
export interface RichEmojiSuggestionOptions<E> {
 readonly catalog:RichEmojiCatalog;
 /** Optional host ranking instead of `catalog.search`. */
 readonly items?:RichEmojiProvider;
 /** Characters after `:` before the menu shows. Default 2, range 1 to 8. */
 readonly minQueryLength?:number;
 /** Default 32, maximum 64. */
 readonly maxQueryLength?:number;
 /** Displayed suggestion limit. Default 8, maximum 50. */
 readonly maxItems?:number;
 /** Host default skin tone (fixed, or read at every insertion). */
 readonly skinTone?:RichEmojiSkinToneOption;
 /** Host-owned recently-used list (updated after each insertion). */
 readonly recent?:RichEmojiRecentStore;
 /** Overrides the catalog `emojiLabel`. */
 readonly label?:string;
 /** Menu parent; defaults to the surface document body. Must be outside the editing surface. */
 readonly container?:HTMLElement;
 readonly onOpen?:(state:RichSuggestionState)=>void;
 readonly onCancel?:(reason:RichSuggestionCancelReason)=>void;
 readonly onExecute?:(execution:E)=>void;
 readonly onError?:(error:unknown)=>void;
}
export interface RichEmojiSuggestionState extends RichSuggestionState {
 /** True when the menu is shown (the session may be open but dormant below `minQueryLength`). */
 readonly visible:boolean;
}
export interface RichEmojiSuggestions<E> {
 state():RichEmojiSuggestionState;
 move(delta:number):void;
 /** Replace the typed `:query` by the chosen emoji in one guarded text command (one Undo step). */
 choose(index?:number):E;
 cancel(reason?:RichSuggestionCancelReason):void;
 dispose():void;
}
/** One local execution: `text` replaced the typed `:query` in one native command. */
export interface RichEmojiExecution {readonly emoji:string;readonly text:string;readonly outcome:RichCommandOutcome}
/** Exactly the trigger range the session checked. */
export interface RichEmojiReplacement {readonly block:string;readonly start:number;readonly end:number;readonly affinity:"before"|"after";readonly text:string;readonly revision:string;readonly rangeEditing:boolean}

const codeKind=standardInlineKindsV1.code;
/** True when the character at `offset` of a text block carries an inline code mark. */
export function richTextHasCodeAt(node:ElementNode,offset:number):boolean{
 let at=0;
 for(const child of node.children){if(child.kind!=="text")continue;const end=at+child.text.length;if(offset>=at&&offset<end)return child.formats.some(format=>format.type===codeKind);at=end;}
 return false;
}
/** Emoji input runs only in paragraphs and headings and never over inline code. */
function admitEmojiAt(model:RichPresentationModel,block:string,offsets:readonly number[]):boolean{
 const node=model.nodes.get(block);
 if(!node||!isProse(node)||model.parents.get(block)?.type==="breditor/image")return false;
 return !offsets.some(offset=>richTextHasCodeAt(node,offset));
}
const queryPattern=/^[\p{L}\p{N}_+-]*$/u;
const surfaces=new WeakSet<HTMLElement>();
const messages=Object.freeze({live:"Emoji suggestions require a live document",duplicate:"This editing surface already has emoji suggestions",limits:"Expected bounded emoji query and item limits",container:"Emoji menus must be mounted outside the editing surface",closed:"Use an open editor for emoji suggestions",
 disposed:"Emoji suggestions are disposed",none:"No emoji suggestion session is open",loading:"Emoji suggestions are still loading",choose:"Choose an available emoji",busy:"Emoji suggestions wait for the current editor operation",invalid:"The emoji trigger is no longer valid"});

function requireBounded(value:unknown,fallback:number,min:number,max:number,what:string):number{
 const n=value===undefined?fallback:value;
 if(typeof n!=="number"||!Number.isSafeInteger(n)||n<min||n>max)throw new TypeError(`Expected ${what} from ${min} to ${max}`);
 return n;
}
/**
 * Mount one `:` emoji menu over a borrowed coordinator. `replace` publishes the checked replacement
 * as one guarded command (local or shared); everything else is common.
 */
export function mountRichEmojiSuggestionSession<E>(host:RichSuggestionHost,options:RichEmojiSuggestionOptions<E>,replace:(replacement:RichEmojiReplacement,run:RichSuggestionRun)=>E):RichEmojiSuggestions<E>{
 const input=options as unknown as Record<string,unknown>;
 for(const key of Object.keys(input))if(!["catalog","items","minQueryLength","maxQueryLength","maxItems","skinTone","recent","label","container","onOpen","onCancel","onExecute","onError"].includes(key))throw new TypeError(`Unknown emoji suggestion option ${JSON.stringify(key)}`);
 const catalog=requireRichEmojiCatalog(options.catalog);
 const minQuery=requireBounded(options.minQueryLength,2,1,8,"minQueryLength");
 if(options.items!==undefined&&typeof options.items!=="function")throw new TypeError("Emoji items must be a provider function");
 if(options.recent!==undefined&&(typeof options.recent?.read!=="function"||typeof options.recent?.write!=="function"))throw new TypeError("Expected a recent store with read() and write()");
 readRichEmojiSkinTone(typeof options.skinTone==="function"?undefined:options.skinTone);
 const maxItems=requireBounded(options.maxItems,8,1,50,"maxItems");
 const report=(error:unknown)=>{try{options.onError?.(error);}catch{/* Reporting never rewinds an insertion. */}};
 const spec:RichSuggestionSpec<RichEmojiOption,E>=Object.freeze({
  trigger:richEmojiTrigger,queryPattern,minQuery,
  attributes:Object.freeze({root:"breditorEmoji",status:"emojiStatus",index:"emojiIndex",item:"emojiItem"}),idPrefix:"breditor-emoji",surfaces,
  strings:Object.freeze({label:"emojiLabel",loading:"emojiLoading",countOne:"emojiCountOne",count:"emojiCount",empty:"emojiEmpty"} as const),
  messages,
  admitTrigger:(model:RichPresentationModel,block:Readonly<{id:string;text:string}>,start:number)=>admitEmojiAt(model,block.id,[start]),
  admit(items:unknown):readonly RichEmojiOption[]{
   if(!Array.isArray(items))throw new TypeError("Emoji providers must return an array of emoji");
   const seen=new Set<string>(),out:RichEmojiOption[]=[];
   for(const value of items as unknown[]){
    const entry=typeof value==="string"?catalog.get(value):undefined;
    if(!entry)throw new TypeError(`Emoji providers may only return emoji of the catalog, not ${JSON.stringify(value)}`);
    if(seen.has(entry.emoji))continue;seen.add(entry.emoji);
    out.push(Object.freeze({id:entry.emoji,label:`${entry.emoji} ${entry.label}`,description:`:${entry.shortcodes[0]??""}:`,entry}));
   }
   return Object.freeze(out);
  },
  filter:(items:readonly RichEmojiOption[])=>items,
  enabled:(_item:RichEmojiOption,context:RichSuggestionContext)=>context.model.view.readOnly!==true,
  unavailable:(item:RichEmojiOption)=>`${item.entry.label} cannot be inserted here`,
  execute(item:RichEmojiOption,run:RichSuggestionRun):E{
   const {check,trigger}=run,emoji=applyRichEmojiSkinTone(item.entry,readRichEmojiSkinTone(options.skinTone));
   const result=replace(Object.freeze({block:trigger.block,start:trigger.start,end:check.caret,affinity:check.affinity,text:emoji,revision:check.view.revision,rangeEditing:check.view.rangeEditing==="general-v1"}),run);
   recordRichEmojiRecent(catalog,options.recent,item.entry,report);
   return result;
  },
 });
 const provider=options.items??((query:string)=>catalog.search(query.replace(/_/g," "),{limit:maxItems}).map(entry=>entry.emoji));
 const session=new RichSuggestionSession<RichEmojiOption,E>(host,{
  items:provider as never,maxItems,...(options.maxQueryLength!==undefined?{maxQueryLength:options.maxQueryLength}:{}),
  label:options.label??(host.uiLocale?.()??defaultRichUi).text("emojiLabel"),
  ...(options.container?{container:options.container}:{}),...(options.onOpen?{onOpen:options.onOpen}:{}),...(options.onCancel?{onCancel:options.onCancel}:{}),
  ...(options.onExecute?{onExecute:options.onExecute}:{}),...(options.onError?{onError:options.onError}:{}),
 },spec);
 return Object.freeze({
  state:()=>Object.freeze({...session.state(),visible:session.visible()}),
  move:(delta:number)=>session.move(delta),choose:(index?:number)=>session.choose(index),
  cancel:(reason?:RichSuggestionCancelReason)=>session.cancel(reason),dispose:()=>session.dispose(),
 });
}
/** The local text command replacing one checked range (general ranges use their own replacement command). */
export function richEmojiReplacementCommand(replacement:RichEmojiReplacement,prefix:()=>string):RichCommand{
 const {block,start,end,affinity,text}=replacement,selection:Extract<RichSelection,{kind:"text"}>={kind:"text",anchor:{block,offset:String(start),affinity:"after"},focus:{block,offset:String(end),affinity}};
 return replacement.rangeEditing?{kind:"replaceGeneralRangePlainText",data:{selection,text,prefix:prefix()}}:{kind:"replaceTextRange",data:{selection,text}};
}
/** Mount opt-in `:` emoji suggestions for a borrowed local coordinator. */
export function mountRichEmojiSuggestions(host:RichSuggestionHost,options:RichEmojiSuggestionOptions<RichEmojiExecution>):RichEmojiSuggestions<RichEmojiExecution>{
 return mountRichEmojiSuggestionSession<RichEmojiExecution>(host,options,(replacement,run)=>{
  const outcome=host.execute(richEmojiReplacementCommand(replacement,()=>run.allocate("range")),true,replacement.revision);
  if(outcome==="queued")throw Error("The emoji insertion was queued");
  return Object.freeze({emoji:replacement.text,text:replacement.text,outcome});
 });
}

// ---- emoji-shortcode-v1 ----
export interface RichEmojiShortcodeOptions<E> {
 readonly catalog:RichEmojiCatalog;
 readonly skinTone?:RichEmojiSkinToneOption;
 readonly recent?:RichEmojiRecentStore;
 /** Called after one conversion was published. */
 readonly onApply?:(execution:E)=>void;
 /** A refused conversion keeps the literal text and reports here; it is never retried. */
 readonly onError?:(error:unknown)=>void;
}
export interface RichEmojiShortcodeState {readonly disposed:boolean;readonly applied:number;readonly lastShortcode:string|null}
export interface RichEmojiShortcodes {state():RichEmojiShortcodeState;dispose():void}
type ShortcodeHost=Pick<RichSuggestionHost,"surface"|"searchState"|"subscribeSearch"|"view">;
const shortcodeTail=/(?:^|\s)(:([a-z0-9+][a-z0-9_+-]{0,47}):)$/u;
const registry=new WeakSet<HTMLElement>();
/**
 * Mount the opt-in `emoji-shortcode-v1` rule. Only a plain `beforeinput insertText ":"` at the editing surface
 * arms it; after that literal colon is accepted, a complete `:shortcode:` (at a block start or after white space,
 * outside code) known to the catalog is replaced by its emoji through `replace` as a separate guarded edit.
 */
export function mountRichEmojiShortcodeRule<E>(host:ShortcodeHost,options:RichEmojiShortcodeOptions<E>,replace:(replacement:RichEmojiReplacement)=>E):RichEmojiShortcodes{
 const input=options as unknown as Record<string,unknown>;
 for(const key of Object.keys(input))if(!["catalog","skinTone","recent","onApply","onError"].includes(key))throw new TypeError(`Unknown emoji shortcode option ${JSON.stringify(key)}`);
 const catalog=requireRichEmojiCatalog(options.catalog),surface=host.surface,document=surface.ownerDocument,window=document.defaultView;
 if(!window)throw Error("Emoji shortcodes require a live document");
 if(registry.has(surface))throw Error("This editing surface already has emoji shortcodes");
 if(host.searchState().closed)throw Error("Use an open editor for emoji shortcodes");
 readRichEmojiSkinTone(typeof options.skinTone==="function"?undefined:options.skinTone);
 const realm=window as unknown as {AbortController:typeof AbortController},abort=new realm.AbortController();
 let armed:{documentJson:string}|undefined,disposed=false,applied=0,last:string|null=null;
 const report=(error:unknown)=>{try{options.onError?.(error);}catch{/* Reporting cannot rewind a publication. */}};
 const owned=(target:EventTarget|null):boolean=>target instanceof window.Node&&(target===surface||surface.contains(target));
 document.addEventListener("beforeinput",event=>{
  const value=event as InputEvent;
  if(!owned(value.target)||value.isComposing||value.inputType!=="insertText"||value.data!==richEmojiTrigger){armed=undefined;return;}
  try{armed={documentJson:host.view().documentJson};const mine=armed;setTimeout(()=>{if(armed===mine)armed=undefined;},0);}catch{armed=undefined;}
 },{capture:true,signal:abort.signal});
 document.addEventListener("compositionstart",event=>{if(owned(event.target))armed=undefined;},{capture:true,signal:abort.signal});
 const attempt=(revision:string):void=>{
  if(disposed)return;
  try{
   const state=host.searchState();if(state.closed||state.busy||state.composing||state.readOnly)return;
   const view=host.view();if(view.revision!==revision)return;
   const selection=view.selection;
   if(selection?.kind!=="text"||selection.anchor.block!==selection.focus.block||selection.anchor.offset!==selection.focus.offset)return;
   const model=presentation(view);
   const node=model.nodes.get(selection.focus.block);if(!node)return;
   const value=text(node),caret=Number(selection.focus.offset);if(!Number.isSafeInteger(caret)||caret>value.length)return;
   const match=shortcodeTail.exec(value.slice(0,caret));if(!match)return;
   const literal=match[1]!,code=match[2]!,start=caret-literal.length,entry=catalog.shortcode(code);
   if(!entry||!admitEmojiAt(model,selection.focus.block,[start,caret-1]))return;
   const emoji=applyRichEmojiSkinTone(entry,readRichEmojiSkinTone(options.skinTone));
   const execution=replace(Object.freeze({block:selection.focus.block,start,end:caret,affinity:selection.focus.affinity,text:emoji,revision:view.revision,rangeEditing:view.rangeEditing==="general-v1"}));
   applied++;last=code;recordRichEmojiRecent(catalog,options.recent,entry,report);
   try{options.onApply?.(execution);}catch(error){report(error);}
  }catch(error){report(error);}
 };
 let unsubscribe:()=>void;
 try{
  unsubscribe=host.subscribeSearch(()=>{
   const mine=armed;if(!mine||disposed)return;
   try{
    const view=host.view();if(view.documentJson===mine.documentJson)return;
    armed=undefined;
    // Never publish from inside a publication listener: the conversion runs right after this one returns.
    const revision=view.revision;queueMicrotask(()=>attempt(revision));
   }catch(error){armed=undefined;report(error);}
  });
 }catch(error){abort.abort();throw error;}
 registry.add(surface);
 return Object.freeze({
  state:()=>Object.freeze({disposed,applied,lastShortcode:last}),
  dispose(){if(disposed)return;disposed=true;armed=undefined;abort.abort();unsubscribe();registry.delete(surface);},
 });
}
const presentation=(view:ReturnType<RichSuggestionHost["view"]>):RichPresentationModel=>presentationModel(view,view.format==="breditor/rich-document-view"?"document-v1":"original");
/** Mount `emoji-shortcode-v1` for a borrowed local coordinator: each conversion is one native text replacement. */
export function mountRichEmojiShortcodes(host:Pick<RichSuggestionHost,"surface"|"searchState"|"subscribeSearch"|"view"|"execute">,options:RichEmojiShortcodeOptions<RichEmojiExecution>):RichEmojiShortcodes{
 // `getRandomValues` (unlike `randomUUID`) is also available on plain-HTTP pages.
 let counter=0;const namespace=`br:emoji:${[...globalThis.crypto.getRandomValues(new Uint8Array(16))].map(byte=>byte.toString(16).padStart(2,"0")).join("")}`;
 return mountRichEmojiShortcodeRule<RichEmojiExecution>(host,options,replacement=>{
  const outcome=host.execute(richEmojiReplacementCommand(replacement,()=>`${namespace}:range:${counter++}`),true,replacement.revision);
  if(outcome==="queued")throw Error("The emoji shortcode conversion was queued");
  return Object.freeze({emoji:replacement.text,text:replacement.text,outcome});
 });
}

/**
 * Opt-in inline completion (docs/AI_AND_LANGUAGE_TOOLS.md, "Inline completion"). At a collapsed caret the host
 * provider receives only the caret block's text before the caret (bounded by `maxPrefixChars`). The answer is shown
 * as a preview painted outside the editing DOM; it never changes document content, selection or caret navigation.
 * Any content or caret change (typing, a peer edit, Undo) dismisses the preview and discards a pending answer.
 * Accept (Tab, or `accept()`) re-checks the captured document and caret and inserts the reviewed text with one
 * ordinary guarded plain-text replacement at the caret: one Undo step. Nothing here performs I/O or logs.
 */
import type {RichCommandOutcome} from "./core.js";
import {defaultRichUi,type RichUiLocale} from "./ui_locale.js";
import {RICH_AI_MAX_TIMEOUT_MS,RichAiAbortError,admitAiText,boundedOption,plainRecord,readAiDocument,runAiProvider,type RichAiToolsHost,type RichTextSelection} from "./ai_tools_host.js";
import {endpoint,placeViewportOverlay} from "./search_overlay.js";

/** Everything a completion provider receives: the caret block id, the caret offset and the text before it. */
export interface RichAiCompletionRequest {
 readonly kind:"completion";readonly block:string;readonly offset:number;readonly prefix:string;
 readonly revision:string;readonly signal:AbortSignal;
}
export type RichAiCompletionProvider=(request:RichAiCompletionRequest)=>Readonly<{text:string}>|Promise<Readonly<{text:string}>>;
export type RichAiCompletionPhase="idle"|"pending"|"preview"|"accepted"|"dismissed"|"failed";
export interface RichAiCompletionOptions {
 readonly provider:RichAiCompletionProvider;
 /** `manual` (default): only `request()` asks (and Ctrl+Space with `requestShortcut`); `typing`: also after a pause in typing at a caret. */
 readonly trigger?:"manual"|"typing";
 /** Bind Ctrl+Space on the editing surface to `request()` (default false: platform and IME shortcuts stay untouched). */
 readonly requestShortcut?:boolean;
 /** Pause before a typing-triggered request (default 400 ms, 50-5000). */
 readonly debounceMs?:number;
 /** UTF-16 units of text before the caret sent (default 1000, at most 8000). */
 readonly maxPrefixChars?:number;
 /** UTF-16 units of completion admitted (default 400, at most 4000); longer answers are refused. */
 readonly maxCompletionChars?:number;
 readonly timeoutMs?:number;
 readonly onAccept?:(outcome:RichCommandOutcome|"queued")=>void;
 readonly onError?:(error:unknown)=>void;
}
export interface RichAiCompletionState {readonly phase:RichAiCompletionPhase;readonly preview:string|null;readonly disposed:boolean;readonly error:string|null}
export interface RichAiInlineCompletion {
 /** Ask for a completion at the current caret. Resolves the preview text, or null (no caret, cancelled, stale, empty). */
 request():Promise<string|null>;
 /** Insert the current preview at its captured caret as one guarded edit; refuses when anything changed. */
 accept():RichCommandOutcome|"queued";
 dismiss():void;
 state():RichAiCompletionState;
 dispose():void;
}
interface Capture {readonly block:string;readonly offset:number;readonly documentJson:string;readonly revision:string}
class InlineCompletion implements RichAiInlineCompletion {
 readonly #host:RichAiToolsHost;readonly #options:RichAiCompletionOptions;readonly #ui:RichUiLocale;readonly #window:Window;readonly #abort:AbortController;
 readonly #trigger:"manual"|"typing";readonly #debounce:number;readonly #maxPrefix:number;readonly #maxCompletion:number;readonly #timeout:number;
 readonly #layer:HTMLDivElement;readonly #ghost:HTMLSpanElement;readonly #status:HTMLDivElement;readonly #unsubscribe:()=>void;
 #phase:RichAiCompletionPhase="idle";#preview:string|null=null;#capture:Capture|undefined;#error:string|null=null;#disposed=false;#generation=0;#pending:AbortController|undefined;
 #seen:string;#caret:string;#timer:ReturnType<typeof setTimeout>|undefined;
 constructor(host:RichAiToolsHost,options:RichAiCompletionOptions){
  if(typeof options?.provider!=="function")throw new TypeError("Expected a completion provider function");
  if(options.trigger!==undefined&&options.trigger!=="manual"&&options.trigger!=="typing")throw new TypeError("Expected trigger manual or typing");
  if(options.requestShortcut!==undefined&&typeof options.requestShortcut!=="boolean")throw new TypeError("Expected a Boolean requestShortcut");
  if(host.aiState().closed)throw Error("Use an open editor");
  this.#host=host;this.#options={...options};this.#ui=host.uiLocale?.()??defaultRichUi;this.#trigger=options.trigger??"manual";
  this.#debounce=boundedOption(options.debounceMs,400,5000,"debounceMs",50);this.#maxPrefix=boundedOption(options.maxPrefixChars,1000,8000,"maxPrefixChars");
  this.#maxCompletion=boundedOption(options.maxCompletionChars,400,4000,"maxCompletionChars");this.#timeout=boundedOption(options.timeoutMs,10_000,RICH_AI_MAX_TIMEOUT_MS,"timeoutMs",0);
  const d=host.surface.ownerDocument,window=d.defaultView;if(!window)throw Error("Inline completion requires a live document");this.#window=window;
  const realm=window as unknown as {AbortController:typeof AbortController};this.#abort=new realm.AbortController();
  this.#layer=d.createElement("div");this.#layer.dataset["completionOverlay"]="";this.#layer.setAttribute("aria-hidden","true");this.#layer.style.cssText="position:fixed;inset:0;pointer-events:none;z-index:11;overflow:hidden";
  this.#ghost=d.createElement("span");this.#ghost.dataset["completionPreview"]="";this.#ghost.style.cssText="position:absolute;white-space:pre;color:#6b7c75;opacity:.85;font:inherit";this.#ghost.hidden=true;this.#layer.append(this.#ghost);
  this.#status=d.createElement("div");this.#status.dataset["completionStatus"]="";this.#status.setAttribute("role","status");this.#status.style.cssText="position:fixed;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap";
  placeViewportOverlay(host.surface,this.#layer);this.#layer.after(this.#status);
  const view=host.aiView();this.#seen=view.documentJson;this.#caret=JSON.stringify(view.selection);
  // Tab accepts and Escape dismisses only while a preview is shown; other keys pass through untouched.
  host.surface.addEventListener("keydown",event=>this.#key(event),{signal:this.#abort.signal,capture:true});
  window.addEventListener("scroll",()=>this.#place(),{signal:this.#abort.signal,capture:true});
  // Follow the editor into and out of fullscreen, as the issue overlay does.
  d.addEventListener("fullscreenchange",()=>{placeViewportOverlay(host.surface,this.#layer);this.#layer.after(this.#status);this.#place();},{signal:this.#abort.signal});window.addEventListener("resize",()=>this.#place(),{signal:this.#abort.signal});
  this.#unsubscribe=host.subscribeAi(()=>queueMicrotask(()=>this.#published()));
 }
 #report(error:unknown):void{try{this.#options.onError?.(error);}catch{/* Reporting only. */}}
 #key(event:KeyboardEvent):void{
  if(event.isComposing||this.#disposed)return;
  if(this.#options.requestShortcut===true&&event.key===" "&&event.ctrlKey&&!event.metaKey&&!event.altKey){event.preventDefault();void this.request().catch(error=>this.#report(error));return;}
  if(this.#phase!=="preview")return;
  if(event.key==="Tab"&&!event.shiftKey&&!event.ctrlKey&&!event.metaKey&&!event.altKey){event.preventDefault();event.stopPropagation();try{this.accept();}catch(error){this.#report(error);}}
  else if(event.key==="Escape"){event.preventDefault();event.stopPropagation();this.dismiss();}
 }
 /** The collapsed text caret, or undefined (a range, a grid or no selection). */
 #caretOf(selection:unknown):{block:string;offset:number}|undefined{
  const s=selection as RichTextSelection|null;if(!s||s.kind!=="text"||s.anchor.block!==s.focus.block||s.anchor.offset!==s.focus.offset)return undefined;
  const offset=Number(s.focus.offset);return Number.isSafeInteger(offset)&&offset>=0?{block:s.focus.block,offset}:undefined;
 }
 #published():void{
  if(this.#disposed)return;let view;try{view=this.#host.aiView();}catch{return;}
  const contentChanged=view.documentJson!==this.#seen,caretChanged=JSON.stringify(view.selection)!==this.#caret;
  this.#seen=view.documentJson;this.#caret=JSON.stringify(view.selection);
  if(!contentChanged&&!caretChanged)return;
  // A caret move cancels a pending typing trigger: completions only follow the caret the user typed at.
  if(!contentChanged&&this.#timer!==undefined){this.#window.clearTimeout(this.#timer);this.#timer=undefined;}
  // Any content or caret change invalidates a pending or shown completion.
  if(this.#phase==="pending"||this.#phase==="preview")this.#drop("dismissed");
  if(this.#trigger==="typing"&&contentChanged&&this.#caretOf(view.selection)){
   if(this.#timer!==undefined)this.#window.clearTimeout(this.#timer);
   this.#timer=this.#window.setTimeout(()=>{this.#timer=undefined;void this.request().catch(error=>this.#report(error));},this.#debounce);
  }
 }
 #drop(phase:RichAiCompletionPhase):void{this.#generation++;this.#pending?.abort(new RichAiAbortError("cancelled"));this.#pending=undefined;this.#capture=undefined;this.#preview=null;this.#phase=phase;this.#render();}
 async request():Promise<string|null>{
  if(this.#disposed)throw Error("Inline completion is disposed");
  this.#drop("idle");this.#error=null;
  const state=this.#host.aiState();if(state.closed||state.busy||state.composing||state.readOnly)return null;
  const view=this.#host.aiView(),caret=this.#caretOf(view.selection);if(!caret)return null;
  const text=readAiDocument(view.documentJson).texts.get(caret.block);if(text===undefined||caret.offset>text.length)return null;
  let from=Math.max(0,caret.offset-this.#maxPrefix);const unit=text.charCodeAt(from);if(from>0&&unit>=0xdc00&&unit<=0xdfff)from++;
  const prefix=text.slice(from,caret.offset);if(!prefix.trim())return null;
  const capture:Capture=Object.freeze({block:caret.block,offset:caret.offset,documentJson:view.documentJson,revision:view.revision});
  const generation=this.#generation,realm=this.#window as unknown as {AbortController:typeof AbortController},controller=new realm.AbortController();
  this.#pending=controller;this.#capture=capture;this.#phase="pending";this.#render();
  let output:unknown;
  try{output=await runAiProvider(this.#window,controller,this.#timeout,signal=>this.#options.provider(Object.freeze({kind:"completion",block:caret.block,offset:caret.offset,prefix,revision:view.revision,signal})));}
  catch(error){
   if(this.#generation!==generation||this.#disposed)return null;this.#pending=undefined;this.#capture=undefined;
   if(error instanceof RichAiAbortError&&error.reason!=="timeout"){this.#phase="dismissed";this.#render();return null;}
   this.#phase="failed";this.#error=error instanceof RichAiAbortError?this.#ui.text("aiTimeout"):this.#ui.text("aiFailed",{reason:error instanceof Error&&error.message?error.message.slice(0,256):"error"});this.#render();this.#report(error);return null;
  }
  if(this.#generation!==generation||this.#disposed)return null;this.#pending=undefined;
  const record=plainRecord(output),completion=record&&Object.keys(record).length===1?admitAiText(record["text"],false):null;
  if(completion===null||completion.length>this.#maxCompletion){this.#capture=undefined;this.#phase="failed";this.#error=this.#ui.text("aiInvalidOutput");this.#render();this.#report(Error("Invalid completion"));return null;}
  if(!completion){this.#capture=undefined;this.#phase="idle";this.#render();return null;}
  // A change while the provider ran already dropped this request (generation); re-check the exact capture anyway.
  const now=this.#host.aiView(),nowCaret=this.#caretOf(now.selection);
  if(now.documentJson!==capture.documentJson||nowCaret?.block!==capture.block||nowCaret.offset!==capture.offset){this.#drop("dismissed");return null;}
  this.#preview=completion;this.#phase="preview";this.#render();return completion;
 }
 accept():RichCommandOutcome|"queued"{
  if(this.#disposed)throw Error("Inline completion is disposed");
  const capture=this.#capture,text=this.#preview;if(this.#phase!=="preview"||!capture||text===null)throw Error("There is no completion to accept");
  const state=this.#host.aiState();if(state.closed||state.busy||state.composing||state.readOnly){this.#drop("dismissed");throw Error(this.#ui.text("aiBusy"));}
  const view=this.#host.aiView(),caret=this.#caretOf(view.selection);
  if(view.documentJson!==capture.documentJson||caret?.block!==capture.block||caret.offset!==capture.offset){this.#drop("dismissed");throw Error(this.#ui.text("aiStale"));}
  const point={block:capture.block,offset:String(capture.offset),affinity:"after" as const};
  this.#generation++;this.#capture=undefined;this.#preview=null;this.#phase="accepted";this.#render();
  const outcome=this.#host.replaceAiText({kind:"text",anchor:point,focus:point},text,view.revision,true);
  // The accepted insertion is this tool's own edit: it neither dismisses nor re-triggers a completion.
  try{const after=this.#host.aiView();this.#seen=after.documentJson;this.#caret=JSON.stringify(after.selection);}catch{/* Re-read on the next notification. */}
  try{this.#options.onAccept?.(outcome);}catch(error){this.#report(error);}
  return outcome;
 }
 dismiss():void{
  if(this.#disposed)return;
  if(this.#timer!==undefined){this.#window.clearTimeout(this.#timer);this.#timer=undefined;}
  if(this.#phase==="pending"||this.#phase==="preview")this.#drop("dismissed");
 }
 #place():void{
  if(this.#phase!=="preview"||!this.#capture){this.#ghost.hidden=true;return;}
  const surface=this.#host.surface,block=[...surface.querySelectorAll<HTMLElement>("[data-rich-text]")].find(node=>node.dataset["richText"]===this.#capture!.block);
  const at=block?endpoint(block,String(this.#capture.offset)):undefined;if(!at){this.#ghost.hidden=true;return;}
  const range=surface.ownerDocument.createRange();range.setStart(...at);range.collapse(true);
  const rect=typeof range.getBoundingClientRect==="function"?range.getBoundingClientRect():undefined,style=this.#window.getComputedStyle(block!);
  this.#ghost.style.left=`${rect?.left??0}px`;this.#ghost.style.top=`${rect?.top??0}px`;this.#ghost.style.font=style.font;this.#ghost.style.lineHeight=style.lineHeight;this.#ghost.hidden=false;
 }
 #render():void{
  if(this.#disposed)return;
  this.#ghost.textContent=this.#phase==="preview"?this.#preview:"";this.#place();
  this.#status.textContent=this.#phase==="preview"&&this.#preview?this.#ui.text("completionHint",{text:this.#preview}):this.#error??"";
 }
 state():RichAiCompletionState{return Object.freeze({phase:this.#phase,preview:this.#preview,disposed:this.#disposed,error:this.#error});}
 dispose():void{if(this.#disposed)return;this.#disposed=true;this.#generation++;this.#pending?.abort(new RichAiAbortError("disposed"));if(this.#timer!==undefined)this.#window.clearTimeout(this.#timer);this.#abort.abort();this.#unsubscribe();this.#layer.remove();this.#status.remove();}
}
/** Attach opt-in inline completion to an editor's AI tools port. Dispose it before the editor. */
export function mountRichInlineCompletion(host:RichAiToolsHost,options:RichAiCompletionOptions):RichAiInlineCompletion{return new InlineCompletion(host,options);}

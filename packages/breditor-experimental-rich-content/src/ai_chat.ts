import {randomUuid} from "./random_uuid.js";
/**
 * Opt-in AI chat (docs/AI_AND_LANGUAGE_TOOLS.md, "Chat"). A conversation belongs to an explicit group of editors
 * (`sources`); the user shares context excerpts from them one at a time, and only those shared excerpts and the
 * conversation's own messages reach the host provider. Answers stream into the conversation, never into the
 * document. A proposed edit names one shared excerpt and changes nothing until the user applies it; Apply re-checks
 * that excerpt's binding (the whole document, or its target region in shared editors) and submits one ordinary
 * guarded plain-text replacement with the exact current revision: one Undo step. Nothing here performs I/O or logs.
 */
import {createRichStyleElement} from "./style_element.js";
import type {RichCommandOutcome} from "./core.js";
import {defaultRichUi,type RichUiLocale} from "./ui_locale.js";
import {RICH_AI_MAX_BYTES,RICH_AI_MAX_TIMEOUT_MS,RichAiAbortError,RichAiScopeError,admitAiText,aiTargetKey,boundedOption,plainRecord,resolveAiTarget,utf8Bytes,type RichAiSegment,type RichAiTarget,type RichAiToolsHost} from "./ai_tools_host.js";
import {diffAiText,type RichAiDiffPart} from "./ai_diff.js";
import type {RichAiLanguage} from "./ai_rewrite.js";

/** One editor (or root) of the conversation's group. Editors outside the group can never be shared from. */
export interface RichAiChatSource {readonly id:string;readonly label:string;readonly host:RichAiToolsHost}
export type RichAiChatScope="selection"|"block";
/** One excerpt the user explicitly shared with the assistant. */
export interface RichAiChatContextView {readonly id:string;readonly source:string;readonly label:string;readonly scope:RichAiChatScope;readonly text:string}
/** Everything a chat provider receives. No editor, DOM, identity, history or unshared text is included. */
export interface RichAiChatProviderRequest {
 readonly kind:"chat";
 readonly messages:readonly Readonly<{role:"user"|"assistant";text:string}>[];
 readonly context:readonly Readonly<{id:string;label:string;text:string;segments:readonly RichAiSegment[]}>[];
 /** The shortcut that started this message, and its chosen target language. */
 readonly action?:string;readonly language?:string;
 readonly signal:AbortSignal;
}
/** A streamed piece of the answer, or a proposed replacement for one shared excerpt (by context id). */
export type RichAiChatChunk=Readonly<{text:string}>|Readonly<{proposal:Readonly<{context:string;text:string}>}>;
export type RichAiChatAnswer=Readonly<{text:string;proposal?:Readonly<{context:string;text:string}>}>;
export type RichAiChatProvider=(request:RichAiChatProviderRequest)=>AsyncIterable<RichAiChatChunk>|RichAiChatAnswer|Promise<RichAiChatAnswer>;
export type RichAiChatProposalState="open"|"applied"|"discarded"|"stale";
export interface RichAiChatProposalView {
 readonly context:string;readonly source:string;readonly label:string;readonly original:string;readonly proposed:string;
 readonly diff:readonly RichAiDiffPart[];readonly state:RichAiChatProposalState;
}
export type RichAiChatMessageStatus="complete"|"streaming"|"cancelled"|"failed";
export interface RichAiChatMessageView {
 readonly id:string;readonly role:"user"|"assistant";readonly text:string;readonly status:RichAiChatMessageStatus;
 readonly proposal:RichAiChatProposalView|null;readonly error:string|null;
}
export interface RichAiConversationState {
 readonly messages:readonly RichAiChatMessageView[];readonly context:readonly RichAiChatContextView[];
 readonly pending:boolean;readonly disposed:boolean;
}
export interface RichAiConversationOptions {
 readonly provider:RichAiChatProvider;
 readonly sources:readonly RichAiChatSource[];
 /** Messages kept and sent (default 50, at most 200); characters per user message (default 8192, at most 65536). */
 readonly maxMessages?:number;readonly maxMessageChars?:number;
 /** UTF-8 bytes of all shared context (default 64 KiB) and of one answer (default 64 KiB); at most 1 MiB each. */
 readonly maxContextBytes?:number;readonly maxOutputBytes?:number;
 /** Provider deadline in milliseconds (default 120 000; 0 disables; at most 10 minutes). */
 readonly timeoutMs?:number;
}
export interface RichAiConversation {
 sources():readonly Readonly<{id:string;label:string}>[];
 /** Share the current selection (or caret block) of a group editor. Nothing is sent until the next message. */
 share(source:string,scope:RichAiChatScope):RichAiChatContextView;
 unshare(context:string):void;
 /** Send a message with the shared context; resolves the assistant message (null when superseded or disposed). */
 send(text:string,options?:Readonly<{action?:string;language?:string}>):Promise<RichAiChatMessageView|null>;
 cancel():void;
 /** Apply an open proposal as one guarded edit; refuses (and marks it stale) when its excerpt changed. */
 apply(message:string):RichCommandOutcome|"queued";
 discard(message:string):void;
 state():RichAiConversationState;
 subscribe(listener:()=>void):()=>void;
 /** The chrome locale of the group (the first source editor's). */
 uiLocale():RichUiLocale;
 dispose():void;
}
interface Context extends RichAiChatContextView {readonly host:RichAiToolsHost;readonly target:RichAiTarget;readonly key:string|null}
interface Message {id:string;role:"user"|"assistant";text:string;status:RichAiChatMessageStatus;error:string|null;proposal:{context:Context;proposed:string;state:RichAiChatProposalState}|null}
const sourceId=/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/,actionId=/^[a-z0-9][a-z0-9-]{0,63}$/,languageCode=/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8}){0,3}$/;
class Conversation implements RichAiConversation {
 readonly #sources:ReadonlyMap<string,RichAiChatSource>;readonly #provider:RichAiChatProvider;readonly #window:Window;readonly #ui:RichUiLocale;
 readonly #maxMessages:number;readonly #maxChars:number;readonly #maxContext:number;readonly #maxOutput:number;readonly #timeout:number;
 readonly #listeners=new Set<()=>void>();readonly #unsubscribe:(()=>void)[]=[];
 #messages:Message[]=[];#context:Context[]=[];#ids=0;#generation=0;#pending:AbortController|undefined;#streaming:Message|undefined;#disposed=false;
 constructor(options:RichAiConversationOptions){
  if(typeof options?.provider!=="function")throw new TypeError("Expected a chat provider function");
  if(!Array.isArray(options.sources)||!options.sources.length||options.sources.length>16)throw new TypeError("Expected 1-16 chat sources");
  const sources=new Map<string,RichAiChatSource>();
  for(const source of options.sources){
   if(!source||typeof source.id!=="string"||!sourceId.test(source.id)||sources.has(source.id))throw new TypeError("Expected chat sources with unique ids");
   if(typeof source.label!=="string"||!source.label.trim()||source.label.length>64||admitAiText(source.label,false)===null)throw new TypeError("Expected a chat source label of 1-64 characters");
   if(!source.host||typeof source.host.aiView!=="function"||typeof source.host.replaceAiText!=="function")throw new TypeError("Expected an AI tools host for each chat source");
   sources.set(source.id,Object.freeze({...source}));
  }
  this.#sources=sources;this.#provider=options.provider;
  const first=options.sources[0]!.host,window=first.surface.ownerDocument.defaultView;if(!window)throw Error("Chat requires a live document");this.#window=window;this.#ui=first.uiLocale?.()??defaultRichUi;
  this.#maxMessages=boundedOption(options.maxMessages,50,200,"maxMessages");this.#maxChars=boundedOption(options.maxMessageChars,8192,65536,"maxMessageChars");
  this.#maxContext=boundedOption(options.maxContextBytes,64*1024,RICH_AI_MAX_BYTES,"maxContextBytes");this.#maxOutput=boundedOption(options.maxOutputBytes,64*1024,RICH_AI_MAX_BYTES,"maxOutputBytes");
  this.#timeout=boundedOption(options.timeoutMs,120_000,RICH_AI_MAX_TIMEOUT_MS,"timeoutMs",0);
  for(const source of sources.values())this.#unsubscribe.push(source.host.subscribeAi(()=>queueMicrotask(()=>this.#published(source.id))));
 }
 uiLocale():RichUiLocale{return this.#ui;}
 #live():void{if(this.#disposed)throw Error("The conversation is disposed");}
 #emit():void{for(const listener of [...this.#listeners]){try{listener();}catch{/* A listener cannot break the conversation. */}}}
 /** The binding of a shared excerpt: the whole document, or its target region for `aiStaleScope:"target"` hosts. */
 #holds(context:Context):boolean{
  let view;try{if(context.host.aiState().closed)return false;view=context.host.aiView();}catch{return false;}
  if(view.documentJson===context.target.documentJson)return true;
  return context.host.aiStaleScope==="target"&&context.key!==null&&aiTargetKey(view.documentJson,context.target.segments)===context.key;
 }
 #published(source:string):void{
  if(this.#disposed)return;let changed=false;
  for(const message of this.#messages){const proposal=message.proposal;if(proposal?.state==="open"&&proposal.context.source===source&&!this.#holds(proposal.context)){proposal.state="stale";changed=true;}}
  if(changed)this.#emit();
 }
 sources(){return Object.freeze([...this.#sources.values()].map(s=>Object.freeze({id:s.id,label:s.label})));}
 share(source:string,scope:RichAiChatScope):RichAiChatContextView{
  this.#live();const entry=this.#sources.get(source);if(!entry)throw new TypeError("That editor is not part of this conversation");
  if(scope!=="selection"&&scope!=="block")throw new TypeError("Expected scope selection or block");
  const state=entry.host.aiState();if(state.closed)throw Error("The editor is closed");if(state.busy||state.composing)throw Error(this.#ui.text("aiBusy"));
  let target:RichAiTarget;try{target=resolveAiTarget(entry.host.aiView(),scope);}catch(error){if(error instanceof RichAiScopeError)throw Error(this.#ui.text("aiNoSelection"));throw error;}
  if(!target.selection||!target.text)throw Error(this.#ui.text("aiNoSelection"));
  const used=this.#context.reduce((sum,item)=>sum+utf8Bytes(item.text),0);
  if(this.#context.length>=8||used+utf8Bytes(target.text)>this.#maxContext)throw Error(this.#ui.text("aiInputTooLarge",{limit:this.#maxContext}));
  const context:Context=Object.freeze({id:`c${this.#ids++}`,source,label:entry.label,scope,text:target.text,host:entry.host,target,key:entry.host.aiStaleScope==="target"?aiTargetKey(target.documentJson,target.segments):null});
  this.#context.push(context);this.#emit();return Conversation.#contextView(context);
 }
 unshare(context:string):void{this.#live();const before=this.#context.length;this.#context=this.#context.filter(item=>item.id!==context);if(this.#context.length!==before)this.#emit();}
 static #contextView(context:Context):RichAiChatContextView{return Object.freeze({id:context.id,source:context.source,label:context.label,scope:context.scope,text:context.text});}
 async send(text:string,options:Readonly<{action?:string;language?:string}>={}):Promise<RichAiChatMessageView|null>{
  this.#live();
  const record=plainRecord(options);
  if(!record||Object.keys(record).some(key=>key!=="action"&&key!=="language")||record["action"]!==undefined&&(typeof record["action"]!=="string"||!actionId.test(record["action"]))||record["language"]!==undefined&&(typeof record["language"]!=="string"||!languageCode.test(record["language"])))throw new TypeError("Expected chat options {action?, language?}");
  const message=admitAiText(text,true);if(message===null||!message.trim()||message.length>this.#maxChars)throw new TypeError(`Expected a message of 1-${this.#maxChars} characters`);
  this.#pending?.abort(new RichAiAbortError("superseded"));
  // A superseded answer ends as cancelled (its late chunks are never observed).
  const previous=this.#streaming;if(previous?.status==="streaming"){previous.status="cancelled";previous.error=this.#ui.text("aiCancelled");previous.proposal=null;}
  const generation=++this.#generation,user:Message={id:`m${this.#ids++}`,role:"user",text:message,status:"complete",error:null,proposal:null};
  const answer:Message={id:`m${this.#ids++}`,role:"assistant",text:"",status:"streaming",error:null,proposal:null};
  this.#messages.push(user);
  const history=this.#messages.filter(m=>m.status==="complete").slice(-this.#maxMessages).map(m=>Object.freeze({role:m.role,text:m.text}));
  this.#messages.push(answer);this.#streaming=answer;this.#trim();
  const context=[...this.#context],realm=this.#window as unknown as {AbortController:typeof AbortController},controller=new realm.AbortController();this.#pending=controller;this.#emit();
  const live=()=>!this.#disposed&&this.#generation===generation;
  const request:RichAiChatProviderRequest=Object.freeze({kind:"chat",messages:Object.freeze(history),context:Object.freeze(context.map(c=>Object.freeze({id:c.id,label:c.label,text:c.text,segments:c.target.segments}))),
   ...(typeof record["action"]==="string"?{action:record["action"]}:{}),...(typeof record["language"]==="string"?{language:record["language"]}:{}),signal:controller.signal});
  try{await this.#stream(controller,request,answer,context,live);if(!live())return null;answer.status="complete";}
  catch(error){
   if(!live())return null;
   if(error instanceof RichAiAbortError&&error.reason!=="timeout"){answer.status="cancelled";answer.error=this.#ui.text("aiCancelled");answer.proposal=null;}
   else{answer.status="failed";answer.proposal=null;answer.error=error instanceof RichAiAbortError?this.#ui.text("aiTimeout"):error instanceof RangeError?this.#ui.text("aiOutputTooLarge",{limit:this.#maxOutput}):error instanceof TypeError?this.#ui.text("aiInvalidOutput"):this.#ui.text("aiFailed",{reason:error instanceof Error&&error.message?error.message.slice(0,256):"error"});}
  }finally{if(this.#generation===generation)this.#pending=undefined;}
  this.#emit();return this.#view(answer);
 }
 /** Read the provider's answer, bounded and validated chunk by chunk; abort stops observing it at once. */
 async #stream(controller:AbortController,request:RichAiChatProviderRequest,answer:Message,context:readonly Context[],live:()=>boolean):Promise<void>{
  const signal=controller.signal;let timer:ReturnType<typeof setTimeout>|undefined;
  const aborted=new Promise<never>((_,reject)=>{const fail=()=>reject(signal.reason instanceof RichAiAbortError?signal.reason:new RichAiAbortError("cancelled"));if(signal.aborted)fail();else signal.addEventListener("abort",fail,{once:true});});
  aborted.catch(()=>{/* Observed through the race below. */});
  if(this.#timeout>0)timer=this.#window.setTimeout(()=>controller.abort(new RichAiAbortError("timeout")),this.#timeout);
  const accept=(chunk:unknown):void=>{
   if(!live())return;const record=plainRecord(chunk);if(!record||Object.keys(record).length!==1)throw new TypeError("Invalid chat chunk");
   if("text" in record){const text=admitAiText(record["text"],true);if(text===null)throw new TypeError("Invalid chat text");if(utf8Bytes(answer.text)+utf8Bytes(text)>this.#maxOutput)throw new RangeError("Chat answer too large");answer.text+=text;this.#emit();return;}
   const proposal=plainRecord(record["proposal"]);if(!proposal||Object.keys(proposal).length!==2)throw new TypeError("Invalid chat proposal");
   const target=context.find(c=>c.id===proposal["context"]),text=admitAiText(proposal["text"],true);
   if(!target||text===null||utf8Bytes(text)>this.#maxOutput||answer.proposal)throw new TypeError("Invalid chat proposal");
   answer.proposal={context:target,proposed:text,state:this.#holds(target)?"open":"stale"};this.#emit();
  };
  try{
   const started=this.#provider(request);
   if(started&&typeof (started as AsyncIterable<unknown>)[Symbol.asyncIterator]==="function"){
    const iterator=(started as AsyncIterable<unknown>)[Symbol.asyncIterator]();let finished=false;
    try{for(;;){const next=await Promise.race([iterator.next(),aborted]);if(next.done){finished=true;break;}accept(next.value);}}
    finally{if(!finished)void Promise.resolve().then(()=>iterator.return?.()).catch(()=>{/* Ignored after a refusal. */});}
   }else{
    const result=await Promise.race([Promise.resolve(started as RichAiChatAnswer|Promise<RichAiChatAnswer>),aborted]),record=plainRecord(result);
    if(!record||Object.keys(record).some(key=>key!=="text"&&key!=="proposal"))throw new TypeError("Invalid chat answer");
    accept({text:record["text"]});if(record["proposal"]!==undefined)accept({proposal:record["proposal"]});
   }
  }catch(error){
   // A refused answer stops the provider too: its signal aborts and its stream is closed.
   if(!signal.aborted)controller.abort(new RichAiAbortError("cancelled"));
   throw error;
  }finally{if(timer!==undefined)this.#window.clearTimeout(timer);}
 }
 #trim():void{if(this.#messages.length>this.#maxMessages*2)this.#messages=this.#messages.slice(-this.#maxMessages*2);}
 cancel():void{if(this.#disposed||!this.#pending)return;this.#pending.abort(new RichAiAbortError("cancelled"));}
 #find(id:string):Message&{proposal:NonNullable<Message["proposal"]>}{const message=this.#messages.find(m=>m.id===id);if(!message?.proposal)throw Error("There is no proposal on that message");return message as Message&{proposal:NonNullable<Message["proposal"]>};}
 apply(id:string):RichCommandOutcome|"queued"{
  this.#live();const message=this.#find(id),proposal=message.proposal,context=proposal.context;
  if(message.status!=="complete"||proposal.state!=="open")throw Error(proposal.state==="stale"?this.#ui.text("aiStale"):"That proposal cannot be applied");
  const state=context.host.aiState();
  if(state.closed)throw Error("The editor is closed");if(state.busy||state.composing)throw Error(this.#ui.text("aiBusy"));if(state.readOnly)throw Error(this.#ui.text("aiReadOnly"));
  if(!this.#holds(context)){proposal.state="stale";this.#emit();throw Error(this.#ui.text("aiStale"));}
  const outcome=context.host.replaceAiText(context.target.selection!,proposal.proposed,context.host.aiView().revision,false);
  proposal.state="applied";this.#emit();return outcome;
 }
 discard(id:string):void{this.#live();const proposal=this.#find(id).proposal;if(proposal.state==="open"||proposal.state==="stale"){proposal.state="discarded";this.#emit();}}
 #view(message:Message):RichAiChatMessageView{
  const p=message.proposal;
  return Object.freeze({id:message.id,role:message.role,text:message.text,status:message.status,error:message.error,
   proposal:p?Object.freeze({context:p.context.id,source:p.context.source,label:p.context.label,original:p.context.text,proposed:p.proposed,diff:diffAiText(p.context.text,p.proposed),state:p.state}):null});
 }
 state():RichAiConversationState{return Object.freeze({messages:Object.freeze(this.#messages.map(m=>this.#view(m))),context:Object.freeze(this.#context.map(c=>Conversation.#contextView(c))),pending:this.#pending!==undefined,disposed:this.#disposed});}
 subscribe(listener:()=>void):()=>void{this.#listeners.add(listener);return()=>{this.#listeners.delete(listener);};}
 dispose():void{if(this.#disposed)return;this.#disposed=true;this.#generation++;this.#pending?.abort(new RichAiAbortError("disposed"));this.#pending=undefined;for(const off of this.#unsubscribe)off();this.#messages=[];this.#context=[];this.#emit();this.#listeners.clear();}
}
/** Create a conversation over an explicit group of editors. Dispose it when the group goes away. */
export function createRichAiConversation(options:RichAiConversationOptions):RichAiConversation{return new Conversation(options);}

/** A start shortcut. `language: true` asks for a target language first (cancelling sends nothing). */
export interface RichAiChatShortcut {readonly id:string;readonly label:string;readonly prompt:string;readonly language?:boolean;readonly enabled?:boolean}
export interface RichAiChatPanelOptions {
 readonly label?:string;
 /** Start shortcuts (at most 12). A shortcut with `enabled: false` is shown disabled. `{language}` in a prompt is replaced by the chosen language's label. */
 readonly shortcuts?:readonly RichAiChatShortcut[];
 /** Languages offered to shortcuts that ask for one (at most 64). */
 readonly languages?:readonly RichAiLanguage[];
 /** Start collapsed (default false). Collapsing hides the panel only; a streaming answer continues. */
 readonly collapsed?:boolean;
 readonly onError?:(error:unknown)=>void;
}
export interface RichAiChatPanel {
 /** Collapse or expand the panel; the conversation is unaffected. */
 setCollapsed(collapsed:boolean):void;
 collapsed():boolean;
 dispose():void;
}
const panels=new WeakSet<HTMLElement>();
function shortcuts(value:unknown):readonly RichAiChatShortcut[]{
 if(value===undefined)return [];if(!Array.isArray(value)||value.length>12)throw new TypeError("Expected at most 12 chat shortcuts");
 const ids=new Set<string>();
 return Object.freeze(value.map(item=>{
  const record=plainRecord(item);if(!record||Object.keys(record).some(key=>!["id","label","prompt","language","enabled"].includes(key)))throw new TypeError("Expected a chat shortcut {id, label, prompt, language?, enabled?}");
  const {id,label,prompt,language,enabled}=record as Record<string,unknown>;
  if(typeof id!=="string"||!actionId.test(id)||ids.has(id))throw new TypeError("Expected a unique chat shortcut id");
  if(typeof label!=="string"||!label.trim()||label.length>64||admitAiText(label,false)===null)throw new TypeError("Expected a chat shortcut label of 1-64 characters");
  if(typeof prompt!=="string"||!prompt.trim()||prompt.length>2048||admitAiText(prompt,true)===null)throw new TypeError("Expected a bounded chat shortcut prompt");
  if(language!==undefined&&typeof language!=="boolean"||enabled!==undefined&&typeof enabled!=="boolean")throw new TypeError("Expected Boolean shortcut flags");
  ids.add(id);return Object.freeze({id,label,prompt,...(language?{language:true}:{}),...(enabled===false?{enabled:false}:{})});
 }));
}
/** Mount a chat panel for `conversation` in `root`. Several panels (in different hosts of the group) may share one conversation. */
export function mountRichAiChat(root:HTMLElement,conversation:RichAiConversation,options:RichAiChatPanelOptions={}):RichAiChatPanel{
 for(const name of ["sources","share","unshare","send","cancel","apply","discard","state","subscribe","uiLocale"] as const)if(typeof conversation?.[name]!=="function")throw new TypeError("Expected a conversation from createRichAiConversation");
 if(panels.has(root))throw Error("This host already holds a chat panel");
 const d=root.ownerDocument,window=d.defaultView;if(!window)throw Error("Chat requires a live document");
 const ui=conversation.uiLocale(),list=shortcuts(options.shortcuts),languages=Object.freeze([...(options.languages??[])]);
 if(languages.length>64||languages.some(l=>!l||typeof l.code!=="string"||!languageCode.test(l.code)||typeof l.label!=="string"||!l.label.trim()||l.label.length>64))throw new TypeError("Expected at most 64 languages {code, label}");
 const realm=window as unknown as {AbortController:typeof AbortController},abort=new realm.AbortController(),signal=abort.signal;
 const report=(error:unknown)=>{status.textContent=error instanceof Error?error.message:String(error);status.toggleAttribute("data-chat-error",true);try{options.onError?.(error);}catch{/* Reporting only. */}};
 const element=d.createElement("section");element.dataset["breditorChat"]="";const label=options.label??ui.text("chatPanelLabel");element.setAttribute("aria-label",label);ui.applyChrome(element);
 const header=d.createElement("div");header.dataset["chatHeader"]="";const title=d.createElement("h2");title.textContent=label;
 const body=d.createElement("div");body.dataset["chatBody"]="";body.id=`breditor-chat-${randomUuid().slice(0,8)}`;
 const toggle=d.createElement("button");toggle.type="button";toggle.dataset["chatAction"]="toggle";toggle.setAttribute("aria-controls",body.id);
 header.append(title,toggle);
 const button=(name:string,text:string,run:()=>void,parent:HTMLElement)=>{const node=d.createElement("button");node.type="button";node.dataset["chatAction"]=name;node.textContent=text;node.addEventListener("click",()=>{try{run();}catch(error){report(error);}},{signal});parent.append(node);return node;};
 // Per-render controls: plain listeners, released with their elements (no panel-lifetime signal).
 const plain=(name:string,text:string,run:()=>void,parent:HTMLElement)=>{const node=d.createElement("button");node.type="button";node.dataset["chatAction"]=name;node.textContent=text;node.addEventListener("click",()=>{try{run();}catch(error){report(error);}});parent.append(node);return node;};
 const shared=d.createElement("div");shared.dataset["chatContext"]="";
 const shareControls=d.createElement("div");shareControls.dataset["chatShare"]="";
 for(const source of conversation.sources())button(`share:${source.id}`,ui.text("chatShare",{source:source.label}),()=>{conversation.share(source.id,"selection");},shareControls);
 const contextList=d.createElement("ul");contextList.dataset["chatContextList"]="";
 shared.append(contextList,shareControls);
 const shortcutGroup=d.createElement("div");shortcutGroup.dataset["chatShortcuts"]="";shortcutGroup.setAttribute("role","group");shortcutGroup.setAttribute("aria-label",ui.text("chatShortcutsLabel"));
 const chooser=d.createElement("div");chooser.dataset["chatLanguageChooser"]="";chooser.hidden=true;
 const chooserLabel=d.createElement("label"),select=d.createElement("select");select.dataset["chatField"]="language";chooserLabel.append(ui.text("chatChooseLanguage"),select);
 for(const language of languages){const option=d.createElement("option");option.value=language.code;option.textContent=language.label;option.lang=language.code;select.append(option);}
 let chosen:RichAiChatShortcut|undefined;
 const start=button("language-start",ui.text("chatSend"),()=>{const shortcut=chosen,language=languages.find(l=>l.code===select.value);chooser.hidden=true;chosen=undefined;if(shortcut&&language)send(shortcut.prompt.replaceAll("{language}",language.label),{action:shortcut.id,language:language.code});},chooser);
 const cancelChoice=button("language-cancel",ui.text("chatCancel"),()=>{chooser.hidden=true;chosen=undefined;shortcutGroup.querySelector<HTMLButtonElement>("button:not([disabled])")?.focus({preventScroll:true});},chooser);
 chooser.prepend(chooserLabel);void start;void cancelChoice;
 for(const shortcut of list){
  const node=button(`shortcut:${shortcut.id}`,shortcut.label,()=>{
   if(shortcut.enabled===false)return;
   if(shortcut.language){if(!languages.length)return;chosen=shortcut;chooser.hidden=false;select.focus({preventScroll:true});return;}
   send(shortcut.prompt,{action:shortcut.id});
  },shortcutGroup);
  // Unavailable: disabled explicitly, or a language shortcut with no languages to choose from.
  if(shortcut.enabled===false||shortcut.language&&!languages.length){node.disabled=true;node.setAttribute("aria-disabled","true");}
 }
 const log=d.createElement("ol");log.dataset["chatLog"]="";log.setAttribute("role","log");log.setAttribute("aria-live","polite");log.setAttribute("aria-label",label);
 const form=d.createElement("div");form.dataset["chatForm"]="";
 const inputLabel=d.createElement("label"),input=d.createElement("textarea");input.dataset["chatField"]="message";input.rows=2;inputLabel.append(ui.text("chatInputLabel"),input);
 const sendButton=button("send",ui.text("chatSend"),()=>send(input.value,{}),form),stop=button("stop",ui.text("aiStop"),()=>conversation.cancel(),form);
 form.prepend(inputLabel);
 const status=d.createElement("p");status.dataset["chatStatus"]="";status.setAttribute("role","status");
 body.append(shared,...(list.length?[shortcutGroup,chooser]:[]),log,form,status);
 element.append(createRichStyleElement(d,styles),header,body);
 function send(text:string,sendOptions:Readonly<{action?:string;language?:string}>):void{
  status.textContent="";status.removeAttribute("data-chat-error");
  if(!text.trim())return;
  const promise=conversation.send(text,sendOptions);if(!sendOptions.action)input.value="";
  void promise.catch(report);
 }
 input.addEventListener("keydown",event=>{if(event.key==="Enter"&&!event.shiftKey&&!event.isComposing){event.preventDefault();send(input.value,{});}},{signal});
 element.addEventListener("keydown",event=>{if(event.key!=="Escape"||event.isComposing)return;if(!chooser.hidden){event.preventDefault();chooser.hidden=true;chosen=undefined;}else if(conversation.state().pending){event.preventDefault();conversation.cancel();}},{signal});
 let collapsed=options.collapsed===true;
 const setCollapsed=(value:boolean)=>{collapsed=value;body.hidden=value;toggle.setAttribute("aria-expanded",String(!value));toggle.textContent=ui.text(value?"chatExpand":"chatCollapse");};
 toggle.addEventListener("click",()=>setCollapsed(!collapsed),{signal});
 const render=()=>{
  const state=conversation.state();
  contextList.replaceChildren(...state.context.map(item=>{
   const li=d.createElement("li");li.dataset["chatContextItem"]=item.id;const text=d.createElement("span");text.textContent=ui.text("chatContext",{context:`${item.label}: “${item.text.length>80?`${item.text.slice(0,79)}…`:item.text}”`});
   const remove=d.createElement("button");remove.type="button";remove.dataset["chatAction"]="unshare";remove.textContent=ui.text("chatUnshare");remove.addEventListener("click",()=>{try{conversation.unshare(item.id);}catch(error){report(error);}});
   li.append(text,remove);return li;
  }));
  if(!state.context.length){const li=d.createElement("li");li.dataset["chatContextNone"]="";li.textContent=ui.text("chatContextNone");contextList.append(li);}
  log.replaceChildren(...state.messages.map(message=>{
   const li=d.createElement("li");li.dataset["chatMessage"]=message.id;li.dataset["chatRole"]=message.role;li.dataset["chatStatus"]=message.status;
   const who=d.createElement("strong");who.textContent=ui.text(message.role==="user"?"chatUser":"chatAssistant");
   const text=d.createElement("p");text.textContent=message.text||(message.status==="streaming"?ui.text("chatAnswering"):"");
   li.append(who,text);
   if(message.error){const error=d.createElement("p");error.dataset["chatMessageError"]="";error.textContent=message.error;li.append(error);}
   const proposal=message.proposal;
   if(proposal&&proposal.state!=="discarded"){
    const box=d.createElement("div");box.dataset["chatProposal"]=proposal.state;box.setAttribute("role","group");box.setAttribute("aria-label",ui.text("chatProposal",{source:proposal.label}));
    const caption=d.createElement("h3");caption.textContent=ui.text("chatProposal",{source:proposal.label});
    const pane=(kinds:readonly RichAiDiffPart["kind"][],name:string)=>{const node=d.createElement("div");node.dataset[name]="";node.append(...proposal.diff.filter(part=>kinds.includes(part.kind)).map(part=>{if(part.kind==="same")return d.createTextNode(part.text);const mark=d.createElement(part.kind==="removed"?"del":"ins");mark.textContent=part.text;return mark;}));return node;};
    box.append(caption,pane(["same","removed"],"chatBefore"),pane(["same","added"],"chatAfter"));
    if(proposal.state==="open"&&message.status==="complete"){
     const actions=d.createElement("div");
     plain("apply",ui.text("chatApply"),()=>{conversation.apply(message.id);status.textContent=ui.text("chatApplied");},actions);
     plain("discard",ui.text("chatDiscard"),()=>conversation.discard(message.id),actions);box.append(actions);
    }else if(proposal.state==="stale"){const note=d.createElement("p");note.textContent=ui.text("aiStale");box.append(note);
     plain("discard",ui.text("chatDiscard"),()=>conversation.discard(message.id),box);}
    else if(proposal.state==="applied"){const note=d.createElement("p");note.textContent=ui.text("chatApplied");box.append(note);}
    li.append(box);
   }
   return li;
  }));
  sendButton.disabled=state.disposed;stop.hidden=!state.pending;element.setAttribute("aria-busy",String(state.pending));
 };
 setCollapsed(collapsed);
 const off=conversation.subscribe(render);
 panels.add(root);root.replaceChildren(element);render();
 return Object.freeze({
  setCollapsed:(value:boolean)=>{if(typeof value!=="boolean")throw new TypeError("Expected a Boolean");setCollapsed(value);},
  collapsed:()=>collapsed,
  dispose(){if(!panels.has(root))return;off();abort.abort();element.remove();panels.delete(root);},
 });
}
const styles=`[data-breditor-chat]{padding:12px;border:1px solid #bdcdc5;border-radius:8px;color:#173d37;background:#f4f7f4;font:14px system-ui,sans-serif}[data-breditor-chat] [data-chat-header]{display:flex;justify-content:space-between;align-items:center;gap:8px}[data-breditor-chat] h2{font-size:16px;margin:0}[data-breditor-chat] h3{font-size:13px;margin:6px 0 2px}[data-breditor-chat] ol,[data-breditor-chat] ul{list-style:none;padding:0;margin:6px 0}[data-breditor-chat] [data-chat-role=user] strong{color:#2f6f5e}[data-breditor-chat] p{margin:2px 0;white-space:pre-wrap;overflow-wrap:anywhere}[data-breditor-chat] label{display:flex;flex-direction:column;gap:4px;margin:4px 0}[data-breditor-chat] textarea,[data-breditor-chat] select{font:inherit;padding:6px;border:1px solid #aabbb3;border-radius:4px;background:white;color:inherit}[data-breditor-chat] [data-chat-proposal]{padding:6px;border:1px solid #d3dfd9;border-radius:4px;background:white}[data-breditor-chat] del{background:#fbe0dd;color:#8a1f11}[data-breditor-chat] ins{background:#d9f2df;color:#14532d}[data-breditor-chat] [hidden]{display:none}[data-breditor-chat] button{padding:6px 9px;margin:2px;border:1px solid #aabbb3;border-radius:4px;background:white;color:inherit}[data-breditor-chat] button:disabled{opacity:.5}[data-breditor-chat] [data-chat-status]{font-size:12px}[data-breditor-chat] [data-chat-error]{color:#8a1f11}`;

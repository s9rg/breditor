import {afterEach,expect,it,vi} from "vitest";
import {mountAiTools,mountLanguageCheck,createAiConversation,mountInlineCompletion,aiToolsHost} from "../src/ai_tools.js";
import {mountRichAiChat,createRichAiProviderRegistry,createRichReferenceAiProvider,createRichReferenceLanguageProvider,createRichLanguageDictionary,RichAiProviderUnavailableError} from "../../breditor-experimental-rich-content/src/index.js";
import type {SlashCommandEditor} from "../src/slash_commands.js";
import type {RichCommand} from "../../breditor-experimental-rich-content/src/core.js";
import type {RichAiChatChunk,RichAiChatProviderRequest} from "../../breditor-experimental-rich-content/src/ai_chat.js";
import type {RichClipboardInterchange} from "../../breditor-experimental-rich-content/src/clipboard_interchange.js";

/**
 * Formatted scopes, the provider registry and reference providers, WProofreader-style language review, chat and
 * inline completion over a fake local SDK editor (the real owner runs in the browser suite).
 */
interface Run {text:string;formats?:readonly {type:string;properties:Record<string,unknown>}[]}
type Point={block:string;offset:number};
function editor(blocks:Record<string,readonly Run[]>){
 let revision=1,selection:{anchor:Point;focus:Point}|null=null;const listeners=new Set<()=>void>(),commands:{command:RichCommand;revision:string|undefined}[]=[];
 const data=new Map(Object.entries(blocks).map(([id,runs])=>[id,runs.map(run=>({text:run.text,formats:run.formats??[]}))]));
 const surface=document.createElement("div");document.body.append(surface);
 for(const id of data.keys()){const p=document.createElement("p");p.dataset["richText"]=id;surface.append(p);}
 const text=(id:string)=>data.get(id)!.map(r=>r.text).join("");
 const documentJson=()=>JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"test/ai",version:4},schemaFingerprint:"fixture",root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children:[...data].map(([id,runs])=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:runs.filter(r=>r.text).map(r=>({kind:"text",text:r.text,formats:r.formats}))}))}});
 const notify=()=>{for(const listener of [...listeners])listener();};
 const state=()=>({revision:String(revision),closed:false,busy:false,composing:false,available:true,readOnly:false,canReplace:true});
 const point=(p:Point)=>({block:p.block,offset:String(p.offset),affinity:"after" as const});
 const sdk={surface,focus:vi.fn(),
  search:()=>({searchState:state,subscribeSearch:(listener:()=>void)=>{listeners.add(listener);return()=>listeners.delete(listener);}}),
  view:()=>({format:"breditor/rich-view",formatVersion:1,revision:String(revision),documentJson:documentJson(),selection:selection?{kind:"text",anchor:point(selection.anchor),focus:point(selection.focus)}:null,pendingFormatsJson:null,undoDepth:commands.length,redoDepth:0,historyCapacity:100,grid:null,tables:[]}),
  execute:vi.fn((command:RichCommand,_focus?:boolean,expected?:string)=>{
   commands.push({command,revision:expected});if(expected!==String(revision))throw Error("stale");
   if(command.kind==="replaceTextRange"){
    const s=command.data.selection,block=s.anchor.block,a=Number(s.anchor.offset),f=Number(s.focus.offset),value=text(block);
    data.set(block,[{text:value.slice(0,a)+command.data.text+value.slice(f),formats:[]}]);
    const caret=a+command.data.text.length;selection={anchor:{block,offset:caret},focus:{block,offset:caret}};
   }
   revision++;notify();return "content" as const;
  }),
 };
 return {sdk:sdk as unknown as SlashCommandEditor,surface,commands,text,
  select(anchor:Point,focus:Point=anchor){selection={anchor,focus};revision++;notify();},
  type(block:string,value:string){data.set(block,[{text:value,formats:[]}]);revision++;notify();}};
}
const flush=()=>new Promise<void>(resolve=>setTimeout(resolve,0));
afterEach(()=>{document.body.replaceChildren();});

it("dispatches through the selected provider set and refuses a missing capability before sending",async()=>{
 const e=editor({p:[{text:"hello  world"}]}),panel=document.createElement("aside");document.body.append(panel);
 const failing=vi.fn(()=>{throw Error("vendor unavailable");});
 const registry=createRichAiProviderRegistry([createRichReferenceAiProvider(),{id:"second",label:"Second",rewrite:failing}]);
 expect(registry.list().map(p=>[p.id,p.capabilities])).toEqual([["reference",["rewrite","chat","complete"]],["second",["rewrite"]]]);
 expect(registry.has("language")).toBe(false);
 await expect(Promise.resolve().then(()=>registry.language({kind:"language",scope:"document",segments:[],languages:[],revision:"1",signal:new AbortController().signal}))).rejects.toBeInstanceOf(RichAiProviderUnavailableError);
 const tools=mountAiTools(panel,e.sdk,{provider:registry.rewrite});
 e.select({block:"p",offset:0},{block:"p",offset:12});
 // The registered action keeps its id and default prompt; the reference set answers deterministically.
 const review=await tools.requestRewrite({scope:"selection",instruction:"Fix spelling, grammar and punctuation.",action:"fix-grammar"});
 expect(review).toMatchObject({original:"hello  world",proposed:"Hello world."});
 tools.accept();expect(e.commands).toHaveLength(1);expect(e.text("p")).toBe("Hello world.");
 // The second provider's controlled failure changes nothing.
 registry.select("second");e.select({block:"p",offset:0},{block:"p",offset:5});
 expect(await tools.requestRewrite({scope:"selection",instruction:"x"})).toBeNull();
 expect(failing).toHaveBeenCalledTimes(1);expect(tools.state().phase).toBe("failed");expect(e.commands).toHaveLength(1);expect(e.text("p")).toBe("Hello world.");
 expect(()=>registry.select("missing")).toThrow(TypeError);
});

it("sends a formatted scope only through the explicit adapter, sliced to the target",async()=>{
 const bold={type:"breditor/strong",properties:{}};
 const mention={type:"breditor/mention",properties:{"breditor/mention-id":"user:4711","breditor/mention-kind":"user","breditor/mention-label":"Ann"}};
 const e=editor({p:[{text:"Plain "},{text:"bold",formats:[bold]},{text:" tail"},{text:"@Ann",formats:[mention]}],q:[{text:"Other paragraph"}]}),panel=document.createElement("aside");document.body.append(panel);
 const exported:string[]=[];
 const adapter={importHtml:vi.fn(),importMarkdown:vi.fn(()=>({ok:true,value:{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"text",structuredJson:JSON.stringify({document:{root:{kind:"element",children:[{kind:"element",type:"breditor/paragraph",children:[{kind:"text",text:"**bold**"}]}]}}}),plainText:""},losses:[]})),
  exportHtml:vi.fn(),exportMarkdown:vi.fn((json:string)=>{exported.push(json);return {ok:true,value:"ain **bold** ta",losses:[]};})} as unknown as RichClipboardInterchange;
 const provider=vi.fn(async(request:{formatted?:{format:string;content:string};text:string})=>({markdown:request.formatted!.content}));
 const tools=mountAiTools(panel,e.sdk,{provider,interchange:adapter,inputFormat:"markdown"});
 e.select({block:"p",offset:2},{block:"p",offset:13});
 await tools.requestRewrite({scope:"selection",instruction:"keep",inputFormat:"markdown"});
 expect(provider.mock.calls[0]![0]).toMatchObject({text:"ain bold ta",formatted:{format:"markdown",content:"ain **bold** ta",losses:[]}});
 const clipboard=JSON.parse(exported[0]!);
 expect(clipboard).toMatchObject({format:"breditor/rich-clipboard",formatVersion:1,kind:"flow",document:{root:{properties:{"breditor/document-id":"breditor-clipboard"}}}});
 expect(clipboard.document.root.children).toEqual([{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:[{kind:"text",text:"ain ",formats:[]},{kind:"text",text:"bold",formats:[bold]},{kind:"text",text:" ta",formats:[]}]}]);
 expect(exported[0]).not.toContain("Other paragraph");
 // A mention's account id is withheld: only its label text is in the scope.
 e.select({block:"p",offset:0},{block:"p",offset:19});await tools.requestRewrite({scope:"selection",instruction:"keep",inputFormat:"markdown"});
 expect(exported[1]).toContain("@Ann");expect(exported[1]).not.toContain("user:4711");expect(exported[1]).not.toContain("breditor/mention");
 // Without an adapter the formatted request is refused before the provider is called.
 tools.dispose();const plain=mountAiTools(panel,e.sdk,{provider});
 await expect(plain.requestRewrite({scope:"selection",instruction:"keep",inputFormat:"markdown"})).rejects.toThrow(/could not be prepared \(no-adapter\)/);
 expect(provider).toHaveBeenCalledTimes(2);
 expect(()=>mountAiTools(document.createElement("aside"),e.sdk,{provider,inputFormat:"html"})).toThrow(TypeError);
});

it("reviews tagged languages with a custom dictionary and opt-in autocorrection",async()=>{
 const de={type:"breditor/text-language",properties:{"breditor/language-tag":"de"}};
 const e=editor({p:[{text:"The the cat  sat. "},{text:"Der Hund",formats:[de]}],q:[{text:"Breditor wrold"}]});
 const provider=vi.fn(createRichReferenceLanguageProvider({dictionaries:{en:["the","cat","sat","world"],de:["der","hund"]},defaultLanguage:"en"}));
 const dictionary=createRichLanguageDictionary();
 const one=document.createElement("aside"),two=document.createElement("aside");document.body.append(one,two);
 const check=mountLanguageCheck(one,e.sdk,{provider,decorations:false,defaultLanguage:"en-US",dictionary});
 const other=mountLanguageCheck(two,e.sdk,{provider,decorations:false,dictionary});
 const issues=(await check.check({scope:"document"}))!;
 expect(provider.mock.calls[0]![0]).toMatchObject({defaultLanguage:"en-US",languages:[{block:"p",start:18,end:26,language:"de"}]});
 expect(issues.map(i=>[i.block,i.text,i.kind,i.suggestions])).toEqual([["p"," the","grammar",[""]],["p","  ","style",[" "]],["q","Breditor","spelling",[]],["q","wrold","spelling",[]]]);
 await other.check({scope:"document"});
 // Adding a word drops it here and in the other panel sharing the dictionary; no document change.
 check.addToDictionary(issues.find(i=>i.text==="Breditor")!.key);
 expect(check.issues().some(i=>i.text==="Breditor")).toBe(false);expect(other.issues().some(i=>i.text==="Breditor")).toBe(false);
 expect(dictionary.words()).toEqual(["Breditor"]);expect(e.commands).toHaveLength(0);
 // Autocorrection applies only the provider's single-suggestion autocorrect fixes, each as one command.
 check.setAutocorrect(true);await check.check({scope:"document"});
 expect(e.commands).toHaveLength(1);expect(e.text("p")).toBe("The the cat sat. Der Hund");expect(check.state().autocorrected).toBe(1);
 check.setAutocorrect(false);e.type("p","a  b");await check.check({scope:"block",block:"p"});expect(e.commands).toHaveLength(1);
 // A provider message with markup stays inert text.
 const html=mountLanguageCheck(document.body.appendChild(document.createElement("aside")),e.sdk,{decorations:false,provider:()=>[{range:{block:"q",start:9,end:14},message:"<img src=x onerror=alert(1)>",suggestions:["world"]}]});
 await html.check({scope:"document"});expect(document.querySelector("img")).toBeNull();
 expect(document.body.textContent).toContain("<img src=x onerror=alert(1)>");
 check.dispose();other.dispose();html.dispose();
});

it("chats over approved context only, streams separately from content and applies one reviewed proposal",async()=>{
 const first=editor({a:[{text:"draft one text"}],b:[{text:"private paragraph"}]}),second=editor({c:[{text:"second editor"}]}),unrelated=editor({z:[{text:"secret"}]});
 const requests:RichAiChatProviderRequest[]=[];let release!:()=>void;
 const provider=vi.fn(async function*(request:RichAiChatProviderRequest):AsyncGenerator<RichAiChatChunk>{
  requests.push(request);yield {text:"Here is "};await new Promise<void>(resolve=>{release=resolve;});yield {text:"a rewrite."};
  if(request.context[0])yield {proposal:{context:request.context[0].id,text:"Draft one text."}};
 });
 const conversation=createAiConversation({provider,sources:[{id:"main",label:"Main",editor:first.sdk},{id:"side",label:"Side",editor:second.sdk}]});
 const panelHost=document.createElement("aside");document.body.append(panelHost);
 const panel=mountRichAiChat(panelHost,conversation,{shortcuts:[{id:"start",label:"Summarize",prompt:"Summarize"},{id:"review",label:"Review",prompt:"Review",enabled:false},{id:"translate",label:"Translate",prompt:"Translate into {language}",language:true}],languages:[{code:"de",label:"German"}]});
 expect(()=>conversation.share("unrelated","selection")).toThrow(/not part of this conversation/);void unrelated;
 first.select({block:"a",offset:0},{block:"a",offset:14});
 const shared=conversation.share("main","selection");expect(shared).toMatchObject({source:"main",text:"draft one text"});
 const answer=conversation.send("Please rewrite this");await flush();
 // Context is exactly the approved excerpt; the streamed text is not document content.
 expect(requests[0]!.context.map(c=>[c.label,c.text])).toEqual([["Main","draft one text"]]);
 expect(JSON.stringify(requests[0])).not.toContain("private paragraph");expect(JSON.stringify(requests[0])).not.toContain("second editor");
 panel.setCollapsed(true);expect(panelHost.querySelector<HTMLElement>("[data-chat-body]")!.hidden).toBe(true);
 expect(conversation.state().messages.at(-1)).toMatchObject({role:"assistant",text:"Here is ",status:"streaming"});
 release();const done=(await answer)!;
 panel.setCollapsed(false);
 expect(done).toMatchObject({text:"Here is a rewrite.",status:"complete",proposal:{state:"open",original:"draft one text",proposed:"Draft one text."}});
 expect(first.commands).toHaveLength(0);
 conversation.apply(done.id);expect(first.commands).toHaveLength(1);expect(first.text("a")).toBe("Draft one text.");
 expect(()=>conversation.apply(done.id)).toThrow();
 // A proposal whose excerpt changed is stale and cannot be applied.
 first.select({block:"a",offset:0},{block:"a",offset:5});conversation.unshare(shared.id);conversation.share("main","selection");
 const next=conversation.send("rewrite again");await flush();release();const proposal=(await next)!;
 first.type("a","edited elsewhere");await flush();
 expect(conversation.state().messages.find(m=>m.id===proposal.id)!.proposal!.state).toBe("stale");
 expect(()=>conversation.apply(proposal.id)).toThrow();expect(first.commands).toHaveLength(1);
 // Shortcuts: disabled stays disabled; cancelling the language chooser sends nothing.
 const calls=provider.mock.calls.length;
 expect(panelHost.querySelector<HTMLButtonElement>('[data-chat-action="shortcut:review"]')!.disabled).toBe(true);
 panelHost.querySelector<HTMLButtonElement>('[data-chat-action="shortcut:translate"]')!.click();
 expect(panelHost.querySelector<HTMLElement>("[data-chat-language-chooser]")!.hidden).toBe(false);
 panelHost.querySelector<HTMLButtonElement>('[data-chat-action="language-cancel"]')!.click();await flush();
 expect(provider.mock.calls.length).toBe(calls);
 panelHost.querySelector<HTMLButtonElement>('[data-chat-action="shortcut:translate"]')!.click();
 panelHost.querySelector<HTMLButtonElement>('[data-chat-action="language-start"]')!.click();await flush();
 expect(requests.at(-1)).toMatchObject({action:"translate",language:"de",messages:expect.arrayContaining([{role:"user",text:"Translate into German"}])});
 // Cancelling a streaming answer leaves the conversation and the document usable.
 conversation.cancel();await flush();
 expect(conversation.state().messages.at(-1)).toMatchObject({status:"cancelled",proposal:null});expect(first.commands).toHaveLength(1);
 // A second panel in another host reopens the same conversation.
 const again=document.createElement("aside");document.body.append(again);const reopened=mountRichAiChat(again,conversation);
 expect(again.querySelectorAll("[data-chat-message]").length).toBe(conversation.state().messages.length);
 reopened.dispose();panel.dispose();conversation.dispose();
});

it("previews completions outside the content, drops stale ones and accepts one guarded insertion",async()=>{
 const e=editor({p:[{text:"The quick brown fo"}]});
 const calls:{prefix:string;block:string;offset:number}[]=[];let answer:((value:{text:string})=>void)|undefined;
 const reference=createRichReferenceAiProvider({words:["fox","forest"]});
 const completion=mountInlineCompletion(e.sdk,{provider:request=>{calls.push({prefix:request.prefix,block:request.block,offset:request.offset});return reference.complete!(request) as {text:string};},maxPrefixChars:10});
 e.select({block:"p",offset:18});await flush();
 expect(await completion.request()).toBe("x");
 expect(calls).toEqual([{prefix:"k brown fo",block:"p",offset:18}]);
 expect(e.surface.textContent).toBe("");expect(e.commands).toHaveLength(0);
 expect(document.querySelector("[data-completion-preview]")!.textContent).toBe("x");
 expect(document.querySelector("[data-completion-status]")!.textContent).toContain("x");
 // Tab accepts as one guarded insertion at the captured caret.
 e.surface.dispatchEvent(new KeyboardEvent("keydown",{key:"Tab",bubbles:true,cancelable:true}));
 expect(e.commands).toHaveLength(1);expect(e.text("p")).toBe("The quick brown fox");
 // A caret move (or any edit) before the answer arrives discards it.
 const slow=mountInlineCompletion(e.sdk,{provider:()=>new Promise(resolve=>{answer=resolve;})});
 const pending=slow.request();e.select({block:"p",offset:4});await flush();answer!({text:"late"});
 expect(await pending).toBeNull();expect(slow.state().phase).toBe("dismissed");
 expect(()=>slow.accept()).toThrow();expect(e.commands).toHaveLength(1);
 // Escape dismisses a shown preview without editing.
 e.select({block:"p",offset:19});await flush();
 const again=slow.request();await flush();answer!({text:" jumps"});expect(await again).toBe(" jumps");
 e.surface.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
 expect(slow.state().phase).toBe("dismissed");expect(e.commands).toHaveLength(1);
 completion.dispose();slow.dispose();expect(document.querySelector("[data-completion-overlay]")).toBeNull();
 expect(aiToolsHost(e.sdk).aiState().closed).toBe(false);
});

it("ends superseded and refused chat answers, stopping the provider, and keeps unavailable shortcuts disabled",async()=>{
 const e=editor({a:[{text:"text"}]}),signals:AbortSignal[]=[];
 let step=0;
 const provider=async function*(request:RichAiChatProviderRequest):AsyncGenerator<RichAiChatChunk>{
  signals.push(request.signal);const mine=step++;
  yield {text:"partial "};
  if(mine===0)await new Promise(()=>{});
  yield {text:"x".repeat(200)};
 };
 const conversation=createAiConversation({provider,maxOutputBytes:64,sources:[{id:"main",label:"Main",editor:e.sdk}]});
 const first=conversation.send("one");await flush();
 const second=conversation.send("two");
 expect(await first).toBeNull();
 const superseded=conversation.state().messages.find(m=>m.role==="assistant")!;
 expect(superseded).toMatchObject({status:"cancelled",proposal:null});
 const refused=(await second)!;
 expect(refused.status).toBe("failed");expect(signals[1]!.aborted).toBe(true);
 const host=document.createElement("aside");document.body.append(host);
 const panel=mountRichAiChat(host,conversation,{shortcuts:[{id:"t",label:"Translate",prompt:"Translate",language:true}]});
 expect(host.querySelector<HTMLButtonElement>('[data-chat-action="shortcut:t"]')!.disabled).toBe(true);
 panel.dispose();conversation.dispose();
});

it("does not fire a typing completion after the caret moved away, and binds Ctrl+Space only on request",async()=>{
 vi.useFakeTimers();
 try{
  const e=editor({p:[{text:"fo"}],q:[{text:"other"}]}),provider=vi.fn(()=>({text:"x"}));
  const completion=mountInlineCompletion(e.sdk,{provider,trigger:"typing",debounceMs:100});
  e.select({block:"p",offset:2});await vi.advanceTimersByTimeAsync(0);
  e.type("p","fox");await vi.advanceTimersByTimeAsync(0);
  e.select({block:"q",offset:5});await vi.advanceTimersByTimeAsync(200);
  expect(provider).not.toHaveBeenCalled();
  e.surface.dispatchEvent(new KeyboardEvent("keydown",{key:" ",ctrlKey:true,bubbles:true,cancelable:true}));await vi.advanceTimersByTimeAsync(0);
  expect(provider).not.toHaveBeenCalled();completion.dispose();
  const bound=mountInlineCompletion(e.sdk,{provider,requestShortcut:true});
  const event=new KeyboardEvent("keydown",{key:" ",ctrlKey:true,bubbles:true,cancelable:true});e.surface.dispatchEvent(event);await vi.advanceTimersByTimeAsync(0);
  expect(event.defaultPrevented).toBe(true);expect(provider).toHaveBeenCalledTimes(1);bound.dispose();
 }finally{vi.useRealTimers();}
});

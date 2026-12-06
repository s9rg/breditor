// @vitest-environment jsdom
import {afterEach,describe,expect,it,vi} from "vitest";
import {render} from "../src/render.js";
import {presentationModel} from "../src/model.js";
import {restoreNative} from "../src/selection.js";
import {RichDomEditor} from "../src/controller.js";
import {defaultToolbar} from "../src/actions.js";
import {createRichSlashCommands} from "../src/slash_command_items.js";
import {mountRichSlashCommands} from "../src/slash_command_session.js";
import {encodeMentionIntent,groupMentionRuns,isRichMentionId,isRichMentionKind,isRichMentionLabel,mentionOf,requireRichMention} from "../src/mention.js";
import {filterRichMentionSuggestions,mountRichMentions,requireRichMentionFeeds,requireRichMentionSuggestions,requireRichMentionTrigger,type RichMentionOptions,type RichMentionSuggestion} from "../src/mention_session.js";
import {isRichMentionChipAttributeName,requireRichMentionRenderer,richMentionChipPresentation,richMentionDisplayStyles,richMentionDisplayStylesWithin,richMentionScopedDisplayStyles,type RichMentionRenderer} from "../src/mention_presentation.js";
import {createStandardRichInlinePresentationV1} from "../src/standard_inline_v1.js";
import type {FormatLiteral,RichCommand,RichCoreEditor,RichSelection,RichView,RichWasmModule} from "../src/core.js";
import {compileStandardRichProfileV4} from "../index.js";
import {staticInlineCatalogV4,staticMentionFormatV4,renderStaticDocument} from "../../breditor-editor/src/static_document.js";

const fingerprint=`sha256:${"cd".repeat(32)}`;
const mention=(kind:string,id:string,label:string):FormatLiteral=>({type:"breditor/mention",properties:{"breditor/mention-id":id,"breditor/mention-kind":kind,"breditor/mention-label":label}});
const ann=mention("user","u-1","Ann"),strong:FormatLiteral={type:"breditor/strong",properties:{}};
const run=(text:string,formats:FormatLiteral[]=[])=>({kind:"text",text,formats});
function documentJson(runs:unknown[]){
 const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:runs}]};
 return {format:"breditor/document",formatVersion:2,schema:{name:"breditor/rich-test",version:1},schemaFingerprint:fingerprint,root};
}
function view(runs:unknown[]):RichView{
 return {format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:JSON.stringify(documentJson(runs)),readOnly:false,selection:null,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:"100",tables:[]} as unknown as RichView;
}
const catalog=JSON.stringify({format:"breditor/inline-format-catalog",formatVersion:1,schema:{name:"breditor/rich-test",version:1,fingerprint},formats:[...staticInlineCatalogV4,staticMentionFormatV4].sort((a,b)=>a.kind<b.kind?-1:1)});
function live(runs:unknown[]):HTMLElement{
 const surface=document.createElement("div");render(surface,presentationModel(view(runs),"original"),{inlinePresentation:createStandardRichInlinePresentationV1(catalog)});return surface;
}

describe("candidate rich V4 mention grammar (mirrors Rust mention.rs)",()=>{
 it("accepts and rejects exactly the Rust domains",()=>{
  for(const kind of ["user","page","tag"])expect(isRichMentionKind(kind)).toBe(true);
  for(const kind of ["","User","users","team"])expect(isRichMentionKind(kind)).toBe(false);
  for(const id of ["a","0","u-1","A.b_c:d-e","a".repeat(128)])expect(isRichMentionId(id)).toBe(true);
  for(const id of ["","-a",".a","a b","a/b","a@b","é","a".repeat(129)])expect(isRichMentionId(id)).toBe(false);
  for(const label of ["Ann","Ann Lee","Zoë","@twice","日本","é".repeat(128),"﻿Ann"])expect(isRichMentionLabel(label)).toBe(true);
  for(const label of [""," Ann","Ann "," Ann","An\nn","An\tn","A\u007F","A\u0085","A ","A ","A‮","A⁧",`${"é".repeat(128)}a`,"A\uD800"])expect(isRichMentionLabel(label)).toBe(false);
  expect(mentionOf(ann)).toEqual({kind:"user",id:"u-1",label:"Ann"});
  expect(mentionOf({...ann,properties:{...ann.properties,"breditor/x":"y"}})).toBeUndefined();
 });
 it("snapshots intent to primitives and rejects anything else before JSON",()=>{
  const selection={kind:"text",anchor:{block:"p",offset:"3",affinity:"after"},focus:{block:"p",offset:"6",affinity:"after"}};
  expect(encodeMentionIntent({selection,mention:{kind:"user",id:"u-1",label:"Ann"}})).toEqual({selection,mention:{kind:"user",id:"u-1",label:"Ann"}});
  for(const bad of [null,[],{selection},{selection,mention:{kind:"user",id:"u-1",label:"Ann"},x:1},{selection:{...selection,kind:"node"},mention:{kind:"user",id:"u",label:"A"}},{selection,mention:{kind:"user",id:"u",label:"A",x:1}},{selection,mention:{kind:"team",id:"u",label:"A"}},{selection,mention:{kind:"user",id:"u",label:{toString:()=>"A"}}}])expect(()=>encodeMentionIntent(bad)).toThrow(TypeError);
  expect(()=>requireRichMention(Object.create({kind:"user",id:"u",label:"A"}))).toThrow(TypeError);
 });
 it("groups whole @label units into chips and refuses partial stretches in strict mode",()=>{
  const runs=[run("Hi "),run("@Ann@A",[ann]),run("nn",[ann,strong]),run("!")];
  const items=groupMentionRuns(runs,(r,text,formats)=>({...r,text,formats}));
  expect(items.map(item=>item.kind==="run"?item.run.text:item.pieces.map(piece=>`${piece.text}${piece.formats.length}`).join("|"))).toEqual(["Hi ","@Ann0","@A0|nn1","!"]);
  expect(()=>groupMentionRuns([run("@An",[ann])],(r,text,formats)=>({...r,text,formats}),true)).toThrow("whole copies");
  expect(groupMentionRuns([run("@An",[ann])],(r,text,formats)=>({...r,text,formats}))[0]!.kind).toBe("run");
 });
});

describe("live mention chips",()=>{
 it("renders an inert non-editable chip with kind/id data and the stored label as text",()=>{
  const surface=live([run("Hi "),run("@A",[ann]),run("nn",[ann,strong]),run(" and "),run("@Plan",[mention("page","p:7","Plan")])]);
  const chips=[...surface.querySelectorAll<HTMLElement>(".breditor-mention")];
  expect(chips.map(chip=>[chip.dataset["mentionKind"],chip.dataset["mentionId"],chip.textContent,chip.getAttribute("contenteditable")])).toEqual([["user","u-1","@Ann","false"],["page","p:7","@Plan","false"]]);
  expect(chips[0]!.querySelector("strong")?.textContent).toBe("nn");
  expect(chips[0]!.querySelector("[data-rich-format='breditor/mention']")).toBeNull();
  expect(chips[0]!.querySelector("a")).toBeNull();
  // Two equal adjacent mentions are two chips.
  expect(live([run("@Ann@Ann",[ann])]).querySelectorAll(".breditor-mention")).toHaveLength(2);
  // The block's text (selection offsets) is unchanged by the chip.
  expect(surface.querySelector("[data-rich-text]")!.textContent).toBe("Hi @Ann and @Plan");
 });
 it("is identical to the static renderer apart from the editing affordance",()=>{
  const runs=[run("Hi "),run("@A",[ann]),run("nn",[ann,strong]),run(" x")];
  const surface=live(runs);for(const chip of surface.querySelectorAll(".breditor-mention"))chip.removeAttribute("contenteditable");
  const host=document.createElement("div");host.innerHTML=renderStaticDocument(documentJson(runs),{fragment:true});
  expect(host.querySelector("p")!.innerHTML).toBe(surface.querySelector("p")!.innerHTML);
  expect(host.querySelector(".breditor-mention")!.outerHTML).toBe('<span class="breditor-mention" data-mention-kind="user" data-mention-id="u-1">@A<strong data-rich-format="breditor/strong">nn</strong></span>');
 });
 it("places restored carets beside a chip, never inside it",()=>{
  const surface=live([run("@Ann",[ann]),run(" x")]);document.body.append(surface);
  const caret=(offset:string):RichSelection=>({kind:"text",anchor:{block:"p",offset,affinity:"after"},focus:{block:"p",offset,affinity:"after"}});
  const paragraph=surface.querySelector("p")!,chip=surface.querySelector(".breditor-mention")!;
  restoreNative(surface,caret("0"));let native=document.getSelection()!;expect([native.anchorNode,native.anchorOffset]).toEqual([paragraph,0]);
  restoreNative(surface,caret("4"));native=document.getSelection()!;expect(native.anchorNode).toBe(paragraph);expect(paragraph.childNodes[native.anchorOffset-1]).toBe(chip);
  surface.remove();
 });
});

describe("explicit V4 Wasm factory boundary for mentions",()=>{
 function local(descriptor:Record<string,unknown>,capability:unknown="1"){
  const observation={revision:"1",blockLayoutStateJson:vi.fn(),free:vi.fn()};
  const editor={observe:()=>observation,blockLayoutVersion:()=>"1",listNumberingVersion:()=>"1",textLanguageVersion:()=>"1",imageLinkVersion:()=>"1",detailsVersion:()=>"1",mentionVersion:()=>capability,tableCaptionVersion:()=>"1",pageBreakVersion:()=>"1",bookmarkVersion:()=>"1",execute:vi.fn(()=>({status:"content",takeObservation:()=>observation,free:vi.fn()})),free:vi.fn()};
  const raw={descriptorJson:()=>({status:"value",takeValue:()=>JSON.stringify({kind:"rich",abiVersion:1,schema:{name:"t",version:1},schemaFingerprint:fingerprint,...descriptor}),free:vi.fn()}),createEditor:()=>({status:"editor",takeEditor:()=>editor,free:vi.fn()}),free:vi.fn()};
  const factory=vi.fn(()=>({status:"profile",takeProfile:()=>raw,free:vi.fn()}));
  return {wasm:{BreditorRichProfile:{fromBootstrapJsonV4:factory,fromStandardBootstrapJsonV4:factory}} as unknown as RichWasmModule,raw,editor};
 }
 const v4={richLanguageVersion:4,taskStructureVersion:1,blockLayoutVersion:1,listNumberingVersion:1,textLanguageVersion:1,imageLinkVersion:1,detailsVersion:1,mentionVersion:1,tableCaptionVersion:1,pageBreakVersion:1,bookmarkVersion:1};
 it("requires mentionVersion 1 in the descriptor and on the owner, and snapshots insertMention",()=>{
  const a=local(v4),profile=compileStandardRichProfileV4(a.wasm,"bootstrap"),core=profile.createEditor("document");
  expect(core.supportsMentions?.()).toBe(true);
  const selection={kind:"text" as const,anchor:{block:"p",offset:"0",affinity:"after" as const},focus:{block:"p",offset:"1",affinity:"after" as const}};
  core.execute({kind:"insertMention",data:{selection,mention:{kind:"user",id:"u-1",label:"Ann"}}});
  expect(JSON.parse(a.editor.execute.mock.calls[0]![1] as string)).toEqual({kind:"insertMention",data:{selection,mention:{kind:"user",id:"u-1",label:"Ann"}}});
  expect(()=>core.execute({kind:"insertMention",data:{selection,mention:{kind:"user",id:"u 1",label:"Ann"}}})).toThrow(TypeError);
  for(const bad of [{...v4,mentionVersion:undefined},{...v4,mentionVersion:2}]){const b=local(bad);expect(()=>compileStandardRichProfileV4(b.wasm,"bootstrap")).toThrow("V4 profile");expect(b.raw.free).toHaveBeenCalledOnce();}
  for(const capability of ["0",null]){const c=local(v4,capability),pr=compileStandardRichProfileV4(c.wasm,"bootstrap");expect(()=>pr.createEditor("document")).toThrow("mention");expect(c.editor.free).toHaveBeenCalledOnce();pr.dispose();}
 });
});

interface Block {id:string;text:string}
type Text=Extract<RichSelection,{kind:"text"}>;
const caret=(block:string,offset:number):Text=>({kind:"text",anchor:{block,offset:String(offset),affinity:"after"},focus:{block,offset:String(offset),affinity:"after"}});
/** Native-owner stand-in: exact revision guard, snapshot history, one history step per insertMention. */
function fakeCore(initial:readonly Block[],options:{readOnly?:boolean}={}){
 let blocks=initial.map(block=>({...block,mentions:[] as {start:number;end:number}[]})),selection:RichSelection|null=caret(initial[0]!.id,initial[0]!.text.length),revision=1;
 const undo:{blocks:typeof blocks;selection:RichSelection|null}[]=[],log:RichCommand[]=[];
 const element=(block:typeof blocks[number])=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":block.id},children:block.text?[{kind:"text",text:block.text,formats:[]}]:[]});
 const view=():RichView=>({format:"breditor/rich-view",formatVersion:1,revision:String(revision),documentJson:JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"test/mention",version:1},schemaFingerprint:"fixture",root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/block-id":"root"},children:blocks.map(element)}}),selection,pendingFormatsJson:null,undoDepth:undo.length,redoDepth:0,historyCapacity:100,grid:null,tables:[],...(options.readOnly?{readOnly:true as const}:{})} as unknown as RichView);
 const find=(id:string)=>{const block=blocks.find(value=>value.id===id);if(!block)throw Error(`unknown block ${id}`);return block;};
 const edit=(work:()=>void)=>{undo.push({blocks:blocks.map(block=>({...block,mentions:[...block.mentions]})),selection});work();revision++;return "content" as const;};
 const replace=(range:Text,text:string)=>edit(()=>{const block=find(range.anchor.block);const a=Number(range.anchor.offset),f=Number(range.focus.offset),start=Math.min(a,f),end=Math.max(a,f);block.text=block.text.slice(0,start)+text+block.text.slice(end);selection=caret(block.id,start+text.length);});
 const core={
  view,supportsGeneralRanges:()=>false,supportsMentions:()=>true,
  execute:vi.fn((command:RichCommand,expected?:string)=>{
   if(expected!==undefined&&expected!==String(revision))throw Error("stale publication");
   if(options.readOnly&&command.kind!=="setSelection")throw Error("read-only");
   log.push(command);
   switch(command.kind){
    case "setSelection":selection=command.selection;revision++;return "selection";
    case "insertPlainText":return replace(selection as Text,command.text);
    case "replaceTextRange":return replace(command.data.selection,command.data.text);
    case "insertMention":{const {selection:range,mention}=command.data;return replace(range,`@${mention.label} `);}
    case "undo":{const previous=undo.pop();if(!previous)return "unchanged";blocks=previous.blocks;selection=previous.selection;revision++;return "undo";}
    default:throw Error(`fixture does not implement ${command.kind}`);
   }
  }),
  dispose:vi.fn(),
 } as unknown as RichCoreEditor;
 return {core,log,blocks:()=>blocks};
}
const people:readonly RichMentionSuggestion[]=[{kind:"user",id:"u-1",label:"Ann Lee",description:"ann@example.com"},{kind:"user",id:"u-2",label:"Andrew"},{kind:"page",id:"p-1",label:"Annual plan"},{kind:"tag",id:"t-1",label:"Bug"}];
const mounted:(()=>void)[]=[];
afterEach(()=>{for(const release of mounted.splice(0))release();document.body.replaceChildren();});
function setup(text="",options:Partial<RichMentionOptions>&{readOnly?:boolean}={}){
 const native=fakeCore([{id:"a",text},{id:"b",text:"second"}],options);
 const host=document.createElement("div");document.body.append(host);
 const dom=new RichDomEditor(host,{core:native.core,toolbar:[]});
 const onCancel=vi.fn(),onError=vi.fn(),onExecute=vi.fn();
 const mentions=mountRichMentions(dom,{items:people,onCancel,onError,onExecute,...options});
 mounted.push(()=>{mentions.dispose();if(dom.searchState().closed===false)dom.dispose();host.remove();});
 return {...native,dom,mentions,onCancel,onError,onExecute};
}
function type(dom:RichDomEditor,text:string):void{for(const data of text)dom.surface.dispatchEvent(new InputEvent("beforeinput",{inputType:"insertText",data,bubbles:true,cancelable:true}));}
function key(dom:RichDomEditor,name:string):KeyboardEvent{const event=new KeyboardEvent("keydown",{key:name,bubbles:true,cancelable:true});dom.surface.dispatchEvent(event);return event;}
const menu=()=>document.querySelector<HTMLElement>("[data-breditor-mention]")!;

describe("@ mention suggestion session",()=>{
 it("opens on @ with an accessible listbox and inserts through one native command and one Undo step",()=>{
  const t=setup("Hi ");type(t.dom,"@an");
  const state=t.mentions.state();expect(state.open).toBe(true);expect(state.trigger).toEqual({block:"a",start:3});expect(state.query).toBe("an");
  expect(state.items.map(item=>item.label)).toEqual(["Ann Lee","Andrew","Annual plan"]);expect(state.items[0]!.id).toBe("user:u-1");
  const list=menu().querySelector("[role=listbox]")!;expect(list.getAttribute("aria-label")).toBe("Mentions");
  expect(t.dom.surface.getAttribute("aria-controls")).toBe(list.id);expect(t.dom.surface.getAttribute("aria-activedescendant")).toBe(list.querySelector("[role=option]")!.id);
  expect(menu().querySelector("[role=status]")!.textContent).toBe("3 suggestions available");
  key(t.dom,"ArrowDown");const before=t.log.length;expect(key(t.dom,"Enter").defaultPrevented).toBe(true);
  expect(t.log.slice(before)).toEqual([{kind:"insertMention",data:{selection:{kind:"text",anchor:{block:"a",offset:"3",affinity:"after"},focus:{block:"a",offset:"6",affinity:"after"}},mention:{kind:"user",id:"u-2",label:"Andrew"}}}]);
  expect(t.onExecute).toHaveBeenCalledWith({mention:{kind:"user",id:"u-2",label:"Andrew"},outcome:"content"});
  expect(t.blocks()[0]!.text).toBe("Hi @Andrew ");expect(t.mentions.state().open).toBe(false);expect(t.dom.surface.hasAttribute("aria-controls")).toBe(false);
  // Exactly one Undo restores the typed trigger.
  t.dom.execute({kind:"undo"});expect(t.blocks()[0]!.text).toBe("Hi @an");
 });
 it("aborts superseded async provider requests and rejects stale results",async()=>{
  const pending:{query:string;signal:AbortSignal;resolve:(items:readonly RichMentionSuggestion[])=>void}[]=[];
  const t=setup("",{items:(query,request)=>new Promise(resolve=>{pending.push({query,signal:request.signal,resolve});})});
  type(t.dom,"@a");expect(t.mentions.state().loading).toBe(true);expect(menu().querySelector("[role=status]")!.textContent).toBe("Loading suggestions…");
  expect(pending.map(entry=>entry.query)).toEqual(["","a"]);expect(pending[0]!.signal.aborted).toBe(true);
  expect(()=>key(t.dom,"Enter")).not.toThrow();expect(t.log.some(command=>command.kind==="insertMention")).toBe(false);
  pending[1]!.resolve(filterRichMentionSuggestions(people,"a"));pending[0]!.resolve([{kind:"tag",id:"stale",label:"Stale"}]);await Promise.resolve();await Promise.resolve();
  expect(t.mentions.state().items.map(item=>item.id)).toEqual(["user:u-1","user:u-2","page:p-1"]);
  type(t.dom,"x");const last=pending.at(-1)!;key(t.dom,"Escape");expect(last.signal.aborted).toBe(true);expect(t.onCancel).toHaveBeenCalledWith("dismissed");
  last.resolve(people);await Promise.resolve();expect(t.mentions.state().open).toBe(false);expect(t.blocks()[0]!.text).toBe("@ax");
 });
 it("validates provider output and ends on whitespace, a second @ or read-only views",async()=>{
  const onError=vi.fn();let t=setup("",{onError,items:()=>[{kind:"team",id:"x",label:"X"}] as never});type(t.dom,"@");
  expect(onError).toHaveBeenCalled();expect(()=>requireRichMentionSuggestions([{kind:"user",id:"u",label:"A"},{kind:"user",id:"u",label:"B"}])).toThrow("Duplicate");
  t=setup();type(t.dom,"@an ");expect(t.mentions.state().lastCancel).toBe("query-ended");
  t=setup();type(t.dom,"@a@");expect(t.mentions.state().lastCancel).toBe("query-ended");
  t=setup("a");type(t.dom,"@");expect(t.mentions.state().open).toBe(false);
  t=setup("",{readOnly:true});t.dom.surface.dispatchEvent(new InputEvent("beforeinput",{inputType:"insertText",data:"@",bubbles:true,cancelable:true}));expect(t.mentions.state().open).toBe(false);
  expect(()=>mountRichMentions(t.dom,{items:[]})).toThrow("already has mentions");
  expect(()=>mountRichMentions(t.dom,{items:[],core:{supportsMentions:()=>false} as unknown as RichCoreEditor})).toThrow("rich V4 owner");
 });
 it("coexists with slash commands on one surface without changing them",()=>{
  const t=setup();const slash=mountRichSlashCommands(t.dom,{items:createRichSlashCommands(defaultToolbar)});mounted.push(()=>slash.dispose());
  type(t.dom,"@");expect(t.mentions.state().open).toBe(true);expect(slash.state().open).toBe(false);key(t.dom,"Escape");
  type(t.dom," /");expect(slash.state().open).toBe(true);expect(t.mentions.state().open).toBe(false);
  expect(document.querySelector("[data-breditor-slash] [role=listbox]")!.getAttribute("aria-label")).toBe("Commands");
 });
});

const settle=async()=>{for(let i=0;i<4;i++)await Promise.resolve();};
interface Pending {query:string;token:number;session:number;signal:AbortSignal;resolve:(items:readonly RichMentionSuggestion[])=>void;reject:(error:unknown)=>void}
/** Deferred provider: every call stays pending until the test settles it, in any order. */
function deferred(){
 const calls:Pending[]=[];
 const items=(query:string,request:{signal:AbortSignal;token:number;session:number})=>new Promise<readonly RichMentionSuggestion[]>((resolve,reject)=>{calls.push({query,token:request.token,session:request.session,signal:request.signal,resolve,reject});});
 return {calls,items};
}
const optionLabels=()=>[...menu().querySelectorAll("[role=option]")].map(option=>option.firstChild!.textContent);
const status=()=>menu().querySelector("[role=status]")!;

describe("suggestion request tokens and stale-result guard",()=>{
 it("ignores a slow request that resolves after a newer, faster one (out-of-order resolution)",async()=>{
  const p=deferred(),t=setup("",{items:p.items});
  type(t.dom,"@a");type(t.dom,"n");
  expect(p.calls.map(call=>call.query)).toEqual(["","a","an"]);
  // Tokens are monotonic; every superseded request is aborted, only the newest is live.
  const tokens=p.calls.map(call=>call.token);expect(tokens.every((token,index)=>index===0||token>tokens[index-1]!)).toBe(true);
  expect(p.calls.map(call=>call.signal.aborted)).toEqual([true,true,false]);
  const [,slow,fast]=p.calls;
  fast!.resolve(filterRichMentionSuggestions(people,"an"));await settle();
  expect(t.mentions.state().items.map(item=>item.label)).toEqual(["Ann Lee","Andrew","Annual plan"]);
  // Request A (query "a") settles late with different options: dropped, the menu keeps B's result.
  slow!.resolve([{kind:"tag",id:"stale",label:"Stale A"}]);p.calls[0]!.resolve(people);await settle();
  expect(t.mentions.state().items.map(item=>item.label)).toEqual(["Ann Lee","Andrew","Annual plan"]);expect(optionLabels()).toEqual(["Ann Lee","Andrew","Annual plan"]);
  expect(t.onError).not.toHaveBeenCalled();
 });
 it("keeps the previous options (busy, not choosable) while a new query loads and announces loading and counts",async()=>{
  const p=deferred(),t=setup("",{items:p.items});
  type(t.dom,"@an");p.calls.at(-1)!.resolve(filterRichMentionSuggestions(people,"an"));await settle();
  expect(optionLabels()).toEqual(["Ann Lee","Andrew","Annual plan"]);expect(status().textContent).toBe("3 suggestions available");
  key(t.dom,"ArrowDown");key(t.dom,"ArrowDown");expect(t.mentions.state().active).toBe(2);
  type(t.dom,"d");
  // No flicker: the previous query's options stay listed until the "and" results arrive.
  expect(t.mentions.state()).toMatchObject({loading:true,query:"and"});expect(optionLabels()).toEqual(["Ann Lee","Andrew","Annual plan"]);
  expect(menu().querySelector("[role=listbox]")!.getAttribute("aria-busy")).toBe("true");expect(t.dom.surface.hasAttribute("aria-activedescendant")).toBe(false);
  expect(status().textContent).toBe("Loading suggestions…");expect(menu().hidden).toBe(false);
  // They answer the old query, so they cannot be chosen: Enter/Tab pass through, a click and choose() do nothing.
  const log=t.log.length;expect(key(t.dom,"Enter").defaultPrevented).toBe(false);expect(key(t.dom,"Tab").defaultPrevented).toBe(false);
  const click=new MouseEvent("click",{bubbles:true,cancelable:true});menu().querySelector("[role=option]")!.dispatchEvent(click);
  expect(()=>t.mentions.choose(0)).toThrow("still loading");expect(t.log.length).toBe(log);expect(t.onExecute).not.toHaveBeenCalled();expect(t.onError).not.toHaveBeenCalled();
  p.calls.at(-1)!.resolve([people[1]!,people[2]!]);await settle();
  // New results replace them and start at the first option.
  expect(optionLabels()).toEqual(["Andrew","Annual plan"]);expect(status().textContent).toBe("2 suggestions available");expect(t.mentions.state()).toMatchObject({loading:false,active:0});
  expect(menu().querySelector("[role=listbox]")!.getAttribute("aria-busy")).toBe("false");
  expect(t.dom.surface.getAttribute("aria-activedescendant")).toBe(menu().querySelector("[role=option]")!.id);
 });
 it("aborts the outstanding request and drops its result when the session closes for any reason",async()=>{
  const cases:{name:string;close:(t:ReturnType<typeof setup>)=>void;reason:string}[]=[
   {name:"Escape",close:t=>{key(t.dom,"Escape");},reason:"dismissed"},
   {name:"caret moved out of the trigger",close:t=>{t.dom.execute({kind:"setSelection",selection:caret("b",0)});},reason:"selection-left"},
   {name:"document edited before the trigger",close:t=>{t.dom.execute({kind:"replaceTextRange",data:{selection:caret("a",0),text:"X"}});},reason:"trigger-invalidated"},
   {name:"blur",close:t=>{t.dom.surface.dispatchEvent(new FocusEvent("focusout",{bubbles:true,relatedTarget:null}));},reason:"blur"},
   {name:"menu disposed",close:t=>{t.mentions.dispose();},reason:"disposed"},
  ];
  for(const {name,close,reason} of cases){
   const p=deferred(),t=setup("",{items:p.items});
   type(t.dom,"@a");const live=p.calls.at(-1)!;expect(live.signal.aborted,name).toBe(false);
   close(t);
   expect(live.signal.aborted,name).toBe(true);expect(t.mentions.state().lastCancel,name).toBe(reason);expect(t.onCancel,name).toHaveBeenCalledWith(reason);
   live.resolve(people);await settle();
   expect(t.mentions.state(),name).toMatchObject({open:false,items:[],loading:false});expect(document.querySelectorAll("[data-breditor-mention] [role=option]").length,name).toBe(0);
   expect(t.onError,name).not.toHaveBeenCalled();expect(t.log.some(command=>command.kind==="insertMention"),name).toBe(false);
   for(const release of mounted.splice(0))release();document.body.replaceChildren();
  }
 });
 it("aborts and drops results when the editor is destroyed",async()=>{
  const p=deferred(),t=setup("",{items:p.items});
  type(t.dom,"@a");const live=p.calls.at(-1)!;
  t.dom.dispose();
  live.resolve(people);await settle();
  expect(live.signal.aborted).toBe(true);expect(t.mentions.state()).toMatchObject({open:false,items:[],lastCancel:"editor-closed"});
  expect(t.onError).not.toHaveBeenCalled();
 });
 it("reports a current rejection, keeps the session usable and ignores rejections of superseded requests",async()=>{
  const calls:{query:string;signal:AbortSignal;resolve:(items:readonly RichMentionSuggestion[])=>void;reject:(error:unknown)=>void}[]=[];
  // A well-behaved host provider rejects with AbortError when its signal aborts.
  const items=(query:string,request:{signal:AbortSignal})=>new Promise<readonly RichMentionSuggestion[]>((resolve,reject)=>{request.signal.addEventListener("abort",()=>reject(new DOMException("Aborted","AbortError")));calls.push({query,signal:request.signal,resolve,reject});});
  const t=setup("",{items});
  type(t.dom,"@an");await settle();
  // The aborted "", "a" requests rejected with AbortError: not reported.
  expect(calls.map(call=>call.signal.aborted)).toEqual([true,true,false]);expect(t.onError).not.toHaveBeenCalled();
  calls.at(-1)!.reject(Error("directory offline"));await settle();
  expect(t.onError).toHaveBeenCalledOnce();expect((t.onError.mock.calls[0]![0] as Error).message).toBe("directory offline");
  expect(t.mentions.state()).toMatchObject({open:true,loading:false,items:[],error:"directory offline"});expect(status().textContent).toBe("directory offline");
  expect(key(t.dom,"Enter").defaultPrevented).toBe(false);
  // The next keystroke requests again and recovers.
  type(t.dom,"n");expect(t.mentions.state()).toMatchObject({loading:true,error:null});
  calls.at(-1)!.resolve([people[0]!,people[2]!]);await settle();
  expect(t.mentions.state().items.map(item=>item.label)).toEqual(["Ann Lee","Annual plan"]);expect(t.onError).toHaveBeenCalledOnce();
  // A late rejection of an already superseded request is ignored too.
  calls[1]!.reject(Error("late"));await settle();expect(t.onError).toHaveBeenCalledOnce();expect(t.mentions.state().error).toBeNull();
 });
 it("issues tokens that keep increasing across sessions",async()=>{
  const p=deferred(),t=setup("",{items:p.items});
  type(t.dom,"@");key(t.dom,"Escape");type(t.dom," @");
  expect(p.calls.length).toBe(2);expect(p.calls[1]!.token).toBeGreaterThan(p.calls[0]!.token);expect(p.calls[1]!.session).not.toBe(p.calls[0]!.session);
  // The first session's late result never reaches the second session.
  p.calls[0]!.resolve(people);await settle();expect(t.mentions.state()).toMatchObject({open:true,loading:true,items:[]});
 });
});

describe("suggestion menu keyboard accessibility",()=>{
 it("wraps ArrowUp/ArrowDown, leaves Home/End to the editor and mirrors the active option in ARIA",()=>{
  const t=setup("Hi ");t.dom.surface.focus();const focused=document.activeElement;
  type(t.dom,"@an");
  const list=menu().querySelector("[role=listbox]")!,options=[...list.querySelectorAll("[role=option]")];
  expect(options).toHaveLength(3);expect(menu().contains(t.dom.surface)).toBe(false);expect(t.dom.surface.contains(menu())).toBe(false);
  expect(t.dom.surface.getAttribute("aria-expanded")).toBe("true");expect(t.dom.surface.getAttribute("aria-autocomplete")).toBe("list");expect(t.dom.surface.getAttribute("aria-controls")).toBe(list.id);
  const active=()=>t.dom.surface.getAttribute("aria-activedescendant");
  const option=(index:number)=>menu().querySelectorAll("[role=option]")[index]!;
  const selected=()=>[...menu().querySelectorAll("[role=option]")].map(element=>element.getAttribute("aria-selected"));
  expect(active()).toBe(option(0).id);expect(selected()).toEqual(["true","false","false"]);
  const press=(name:string)=>{expect(key(t.dom,name).defaultPrevented,name).toBe(true);};
  press("ArrowUp");expect(active()).toBe(option(2).id);expect(selected()).toEqual(["false","false","true"]);
  press("ArrowDown");expect(active()).toBe(option(0).id);
  press("ArrowDown");press("ArrowDown");expect(t.mentions.state().active).toBe(2);press("ArrowDown");expect(t.mentions.state().active).toBe(0);
  // Home/End (with or without Shift) always belong to the editor, never to the menu.
  press("ArrowDown");expect(t.mentions.state().active).toBe(1);
  for(const name of ["Home","End"])for(const shiftKey of [false,true]){
   const event=new KeyboardEvent("keydown",{key:name,shiftKey,bubbles:true,cancelable:true});t.dom.surface.dispatchEvent(event);
   expect(event.defaultPrevented,name).toBe(false);expect(t.mentions.state().active).toBe(1);expect(active()).toBe(option(1).id);
  }
  press("ArrowUp");expect(t.mentions.state().active).toBe(0);
  // Keys never move DOM focus into the menu, and options are not focusable.
  expect(document.activeElement).toBe(focused);expect(menu().querySelector("[tabindex]")).toBeNull();
  const pointer=new Event("pointerdown",{bubbles:true,cancelable:true}),mouse=new MouseEvent("mousedown",{bubbles:true,cancelable:true});
  option(1).dispatchEvent(pointer);option(1).dispatchEvent(mouse);
  expect(pointer.defaultPrevented).toBe(true);expect(mouse.defaultPrevented).toBe(true);expect(document.activeElement).toBe(focused);
 });
 it("announces result counts through a polite live region and lets Home/End/Tab through with no options",()=>{
  const t=setup();type(t.dom,"@a");
  expect(status().getAttribute("role")).toBe("status");expect(status().getAttribute("aria-live")).toBe("polite");
  expect(status().textContent).toBe("3 suggestions available");
  type(t.dom,"nnu");expect(status().textContent).toBe("1 suggestion available");
  type(t.dom,"x");expect(status().textContent).toBe("No matching suggestions");expect(t.dom.surface.hasAttribute("aria-activedescendant")).toBe(false);
  expect(key(t.dom,"Home").defaultPrevented).toBe(false);expect(key(t.dom,"End").defaultPrevented).toBe(false);expect(key(t.dom,"Tab").defaultPrevented).toBe(false);
 });
 it("accepts with Enter or Tab and closes with Escape keeping the typed text",()=>{
  let t=setup("Hi ");type(t.dom,"@an");key(t.dom,"ArrowUp");
  expect(key(t.dom,"Tab").defaultPrevented).toBe(true);expect(t.blocks()[0]!.text).toBe("Hi @Annual plan ");expect(t.mentions.state().open).toBe(false);
  t=setup("Hi ");type(t.dom,"@an");key(t.dom,"ArrowDown");
  expect(key(t.dom,"Enter").defaultPrevented).toBe(true);expect(t.blocks()[0]!.text).toBe("Hi @Andrew ");
  t=setup("Hi ");type(t.dom,"@an");const before=t.log.length;
  expect(key(t.dom,"Escape").defaultPrevented).toBe(true);
  expect(t.mentions.state()).toMatchObject({open:false,lastCancel:"dismissed"});expect(t.blocks()[0]!.text).toBe("Hi @an");expect(t.log.slice(before)).toEqual([]);
  expect(t.dom.surface.hasAttribute("aria-expanded")).toBe(false);expect(t.dom.surface.hasAttribute("aria-activedescendant")).toBe(false);expect(t.dom.surface.hasAttribute("aria-controls")).toBe(false);
  expect(menu().hidden).toBe(true);
  // After the menu closed, the keys belong to the editor again.
  expect(key(t.dom,"ArrowDown").defaultPrevented).toBe(false);expect(key(t.dom,"Escape").defaultPrevented).toBe(false);
 });
});

describe("host-declared mention trigger feeds",()=>{
 const tags:readonly RichMentionSuggestion[]=[{kind:"tag",id:"t-1",label:"bug"},{kind:"tag",id:"t-2",label:"build"}];
 const users=people.filter(item=>item.kind!=="tag");
 it("validates feeds at mount: one grapheme, no white space, unique, never the slash trigger",()=>{
  const feed=(trigger:unknown,extra:Record<string,unknown>={})=>({trigger,kinds:["tag"],items:tags,...extra});
  expect(requireRichMentionTrigger("#")).toBe("#");expect(requireRichMentionTrigger("+")).toBe("+");
  // Multi-unit graphemes are one trigger: an astral symbol, a ZWJ emoji sequence and a combining sequence.
  for(const trigger of ["🏷","🏷️","👩‍💻","é"])expect(requireRichMentionTrigger(trigger)).toBe(trigger);
  for(const bad of ["\u0301","\u200d","\u200d👩","👩\u200d","a\u200d","","##","ab"," "," ","　","\t","\n","​"," ","\u0007","\ud800",1,null])expect(()=>requireRichMentionTrigger(bad),String(bad)).toThrow(TypeError);
  expect(()=>requireRichMentionTrigger("/")).toThrow("slash-command trigger");
  expect(()=>requireRichMentionFeeds({feeds:[feed("#"),feed("#",{kinds:["user"]})]})).toThrow("Duplicate mention trigger #");
  expect(()=>requireRichMentionFeeds({items:tags,feeds:[feed("#")]})).toThrow("either");
  expect(()=>requireRichMentionFeeds({})).toThrow("items or feeds");
  for(const bad of [[],[feed("#",{kinds:[]})],[feed("#",{kinds:["team"]})],[feed("#",{kinds:["tag","tag"]})],[feed("#",{items:"x"})],[feed("#",{label:" "})],[feed("#",{extra:1})],Array.from({length:9},(_,i)=>feed(String.fromCharCode(0x21+i)))])expect(()=>requireRichMentionFeeds({feeds:bad})).toThrow(TypeError);
  expect(requireRichMentionFeeds({items:people})).toEqual([{trigger:"@",kinds:["user","page","tag"],items:people}]);
  // Mount-time validation refuses before any listener or menu is installed.
  const t=setup();t.mentions.dispose();
  expect(()=>mountRichMentions(t.dom,{feeds:[feed("/")] as never})).toThrow("slash-command trigger");
  expect(document.querySelectorAll("[data-breditor-mention]")).toHaveLength(0);
  // A static list outside the feed's kinds is refused at mount.
  expect(()=>mountRichMentions(t.dom,{feeds:[{trigger:"#",kinds:["tag"],items:people}]})).toThrow("offers only tag");
  expect(document.querySelectorAll("[data-breditor-mention]")).toHaveLength(0);
 });
 it("opens the matching menu per trigger and inserts through one insertMention and one Undo step",()=>{
  const t=setup("Fix ",{items:undefined,feeds:[{trigger:"@",kinds:["user","page"],items:users},{trigger:"#",kinds:["tag"],items:tags,label:"Tags"}]});
  const menus=[...document.querySelectorAll<HTMLElement>("[data-breditor-mention]")];
  expect(menus.map(root=>root.dataset["mentionTrigger"])).toEqual(["@","#"]);
  type(t.dom,"#bu");
  expect(t.mentions.state()).toMatchObject({open:true,feed:"#",trigger:{block:"a",start:4},query:"bu"});
  expect(t.mentions.state().items.map(item=>item.id)).toEqual(["tag:t-1","tag:t-2"]);
  const list=menus[1]!.querySelector("[role=listbox]")!;expect(list.getAttribute("aria-label")).toBe("Tags");
  expect(t.dom.surface.getAttribute("aria-controls")).toBe(list.id);expect(menus[0]!.hidden).toBe(true);
  key(t.dom,"ArrowDown");const before=t.log.length;expect(key(t.dom,"Enter").defaultPrevented).toBe(true);
  expect(t.log.slice(before)).toEqual([{kind:"insertMention",data:{selection:{kind:"text",anchor:{block:"a",offset:"4",affinity:"after"},focus:{block:"a",offset:"7",affinity:"after"}},mention:{kind:"tag",id:"t-2",label:"build"}}}]);
  // The stored grammar is unchanged: the mention text is `@` + label for every trigger.
  expect(t.blocks()[0]!.text).toBe("Fix @build ");expect(t.mentions.state()).toMatchObject({open:false,feed:"#"});
  t.dom.execute({kind:"undo"});expect(t.blocks()[0]!.text).toBe("Fix #bu");
  // The other feed keeps its own source and kinds.
  type(t.dom," @a");expect(t.mentions.state()).toMatchObject({open:true,feed:"@",query:"a"});
  expect(t.mentions.state().items.map(item=>item.id)).toEqual(["user:u-1","user:u-2","page:p-1"]);
  key(t.dom,"Escape");expect(t.mentions.state()).toMatchObject({open:false,feed:"@",lastCancel:"dismissed"});
  // A typed `@` inside a `#` query does not open the `@` menu (it is not after white space).
  type(t.dom," #b@");expect(t.mentions.state()).toMatchObject({open:true,feed:"#",query:"b@"});
 });
 it("gives each feed its own cancellable provider and refuses suggestions outside the feed's kinds",async()=>{
  const requests:{feed:string;query:string;signal:AbortSignal;resolve:(items:readonly RichMentionSuggestion[])=>void}[]=[];
  const provider=(feed:string)=>(query:string,request:{signal:AbortSignal})=>new Promise<readonly RichMentionSuggestion[]>(resolve=>{requests.push({feed,query,signal:request.signal,resolve});});
  const onError=vi.fn();
  const t=setup("",{items:undefined,onError,feeds:[{trigger:"@",kinds:["user"],items:provider("@")},{trigger:"🏷️",kinds:["tag"],items:provider("tag")}]});
  t.dom.surface.dispatchEvent(new InputEvent("beforeinput",{inputType:"insertText",data:"🏷️",bubbles:true,cancelable:true}));type(t.dom,"b");
  expect(t.mentions.state()).toMatchObject({open:true,feed:"🏷️",trigger:{block:"a",start:0},query:"b",loading:true});
  expect(requests.map(entry=>[entry.feed,entry.query,entry.signal.aborted])).toEqual([["tag","",true],["tag","b",false]]);
  requests[1]!.resolve(tags);await Promise.resolve();await Promise.resolve();
  expect(t.mentions.state().items.map(item=>item.label)).toEqual(["bug","build"]);
  t.mentions.choose(0);expect(t.blocks()[0]!.text).toBe("@bug ");
  t.dom.execute({kind:"undo"});expect(t.blocks()[0]!.text).toBe("🏷️b");
  type(t.dom," @");requests.at(-1)!.resolve(tags);await Promise.resolve();await Promise.resolve();
  expect(onError).toHaveBeenCalledWith(expect.objectContaining({message:"The @ mention feed offers only user"}));
  expect(t.mentions.state().items).toEqual([]);
  key(t.dom,"Escape");expect(requests.at(-1)!.signal.aborted).toBe(true);
 });
 it("shares session ids and the surface ARIA owner across feeds",()=>{
  const t=setup("",{items:undefined,feeds:[{trigger:"@",kinds:["user","page"],items:users},{trigger:"#",kinds:["tag"],items:tags}]});
  t.dom.surface.setAttribute("aria-expanded","false");
  const [at,hash]=[...document.querySelectorAll<HTMLElement>("[data-breditor-mention] [role=listbox]")];
  type(t.dom,"#");const first=t.mentions.state().session;expect(t.dom.surface.getAttribute("aria-controls")).toBe(hash!.id);
  // One input that ends the # query and types @: the @ feed opens before the # feed closes, and the
  // closing # feed must not restore the surface attributes over the open @ menu.
  t.dom.surface.dispatchEvent(new InputEvent("beforeinput",{inputType:"insertText",data:" @",bubbles:true,cancelable:true}));
  expect(t.mentions.state()).toMatchObject({open:true,feed:"@"});expect(t.mentions.state().session).toBeGreaterThan(first!);
  expect(t.dom.surface.getAttribute("aria-controls")).toBe(at!.id);expect(t.dom.surface.getAttribute("aria-expanded")).toBe("true");
  key(t.dom,"Escape");
  expect(t.dom.surface.hasAttribute("aria-controls")).toBe(false);expect(t.dom.surface.getAttribute("aria-expanded")).toBe("false");
 });
 it("allows one feed set per surface and releases it on dispose",()=>{
  const t=setup();
  expect(()=>mountRichMentions(t.dom,{feeds:[{trigger:"#",kinds:["tag"],items:tags}]})).toThrow("already has mentions");
  t.mentions.dispose();expect(t.mentions.state().disposed).toBe(true);expect(()=>t.mentions.choose()).toThrow("disposed");
  const again=mountRichMentions(t.dom,{feeds:[{trigger:"#",kinds:["tag"],items:tags}]});mounted.push(()=>again.dispose());
  type(t.dom,"#");expect(again.state()).toMatchObject({open:true,feed:"#"});
 });
});

describe("mention presentation hook",()=>{
 const decorate:RichMentionRenderer=mention=>mention.kind==="tag"?{text:`#${mention.label}`,title:`Tag ${mention.label}`,classes:["tag-chip"],data:{tone:"blue"}}:{title:mention.label};
 const tagged=mention("tag","t-1","bug");
 it("sanitizes host output and fails closed to the default chip",()=>{
  const m={kind:"tag" as const,id:"t-1",label:"bug"},base=[{name:"class",value:"breditor-mention"},{name:"data-mention-kind",value:"tag"},{name:"data-mention-id",value:"t-1"}];
  expect(richMentionChipPresentation(m)).toEqual({attributes:base,display:undefined});
  expect(richMentionChipPresentation(m,decorate)).toEqual({display:"#bug",attributes:[{name:"class",value:"breditor-mention tag-chip"},base[1],base[2],{name:"data-mention-display",value:"#bug"},{name:"title",value:"Tag bug"},{name:"data-mention-host-tone",value:"blue"}]});
  const seen:unknown[]=[];richMentionChipPresentation(m,value=>{seen.push(value);(value as {label:string}).label="x";return undefined;});
  expect(seen).toEqual([{kind:"tag",id:"t-1",label:"bug"}]);expect(Object.isFrozen(seen[0])).toBe(true);
  for(const bad of [{text:""},{text:" x"},{text:"a\nb"},{title:"<‮>"},{classes:["a b"]},{classes:["\"x"]},{classes:Array(9).fill("a")},{data:{"on-click":"x","Bad":"y"}},{data:{style:"a\u0000"}},{href:"https://x"},{style:"color:red"},"text",[],Object.create({text:"x"})])
   expect(richMentionChipPresentation(m,()=>bad as never),JSON.stringify(bad)).toEqual({attributes:base,display:undefined});
  expect(richMentionChipPresentation(m,()=>{throw Error("host bug");})).toEqual({attributes:base,display:undefined});
  // Accessors and Proxies cannot answer one value to the check and another to the emitter.
  const evil="x onload=alert(1) y";
  let reads=0;const getter={get text(){return reads++?evil:"#bug";}};
  expect(richMentionChipPresentation(m,()=>getter)).toEqual({attributes:base,display:undefined});
  let flips=0;
  const flipping=new Proxy({text:"#bug",classes:["ok"],data:{tone:"blue"}},{getOwnPropertyDescriptor(target,key){const d=Reflect.getOwnPropertyDescriptor(target,key)!;return flips++>2?{...d,value:evil}:d;},get(){return evil;}});
  const proxied=richMentionChipPresentation(m,()=>flipping as never);
  expect(proxied.display).toBe("#bug");expect(JSON.stringify(proxied)).not.toContain("onload");
  const keys=new Proxy({tone:"blue"},{ownKeys(){return [evil];},getOwnPropertyDescriptor(){return {value:"v",writable:true,enumerable:true,configurable:true};}});
  expect(richMentionChipPresentation(m,()=>({data:keys}) as never)).toEqual({attributes:base,display:undefined});
  let length=0;const classes=new Proxy(["ok"],{get(target,key){if(key==="length")return length++?99:1;return key==="0"&&length>1?evil:Reflect.get(target,key);}});
  const copied=richMentionChipPresentation(m,()=>({classes}) as never);
  expect(copied.attributes[0]).toEqual({name:"class",value:"breditor-mention ok"});
  expect(renderStaticDocument(documentJson([run("@bug",[tagged])]),{fragment:true,mentionPresentation:()=>flipping as never})).not.toContain("onload");
  expect(isRichMentionChipAttributeName("data-mention-host-tone")).toBe(true);
  for(const name of [evil,"onclick","style","data-mention-host-","data-x"])expect(isRichMentionChipAttributeName(name)).toBe(false);
  expect(()=>requireRichMentionRenderer("x")).toThrow(TypeError);
 });
 it("decorates live chips without changing their text, offsets or caret placement",()=>{
  const surface=document.createElement("div");document.body.append(surface);
  render(surface,presentationModel(view([run("See "),run("@bug",[tagged]),run(" and "),run("@Ann",[ann])]),"original"),{inlinePresentation:createStandardRichInlinePresentationV1(catalog),mentionPresentation:decorate});
  const [tag,user]=[...surface.querySelectorAll<HTMLElement>(".breditor-mention")];
  expect(tag!.getAttribute("data-mention-display")).toBe("#bug");expect(tag!.title).toBe("Tag bug");expect(tag!.className).toBe("breditor-mention tag-chip");
  expect(tag!.getAttribute("contenteditable")).toBe("false");expect(tag!.dataset["mentionHostTone"]).toBe("blue");
  expect(tag!.querySelector("[data-mention-text]")!.textContent).toBe("@bug");expect(tag!.textContent).toBe("@bug");
  expect(user!.hasAttribute("data-mention-display")).toBe(false);expect(user!.title).toBe("Ann");expect(user!.querySelector("[data-mention-text]")).toBeNull();
  expect(surface.querySelector("[data-rich-text]")!.textContent).toBe("See @bug and @Ann");
  restoreNative(surface,caret("p",8));const native=document.getSelection()!;expect(native.anchorNode).toBe(surface.querySelector("p"));expect(surface.querySelector("p")!.childNodes[native.anchorOffset-1]).toBe(tag);
  expect(()=>render(surface,presentationModel(view([]),"original"),{mentionPresentation:"x" as never})).toThrow("mentionPresentation");
  surface.remove();
 });
 it("builds the page-global display stylesheet and its scoped form from the same selector parts",()=>{
  // The page-global sheet is byte-for-byte what live editors have always injected.
  expect(richMentionDisplayStyles).toBe('.breditor-mention[data-mention-display]::before{content:attr(data-mention-display)}.breditor-mention[data-mention-display]>[data-mention-text],.breditor-mention[data-mention-display]>[data-mention-text] *{font-size:0!important;letter-spacing:0!important}');
  expect(richMentionDisplayStylesWithin("")).toBe(richMentionDisplayStyles);
  expect(richMentionDisplayStylesWithin(":where(.s) ")).toBe(':where(.s) .breditor-mention[data-mention-display]::before{content:attr(data-mention-display)}:where(.s) .breditor-mention[data-mention-display]>[data-mention-text],:where(.s) .breditor-mention[data-mention-display]>[data-mention-text] *{font-size:0!important;letter-spacing:0!important}');
  // Live editors and full static documents inject the rules inside a prelude-less @scope, confined to the style's parent.
  expect(richMentionScopedDisplayStyles).toBe(`@scope{${richMentionDisplayStyles}}`);
 });
 it("matches the static renderer, which adds the display stylesheet only when used",()=>{
  const runs=[run("See "),run("@b",[tagged]),run("ug",[tagged,strong])];
  const surface=document.createElement("div");render(surface,presentationModel(view(runs),"original"),{inlinePresentation:createStandardRichInlinePresentationV1(catalog),mentionPresentation:decorate});
  for(const chip of surface.querySelectorAll(".breditor-mention"))chip.removeAttribute("contenteditable");
  const fragment=renderStaticDocument(documentJson(runs),{fragment:true,mentionPresentation:decorate});
  // The full document carries the stylesheet, so it hides the stored pieces from screen readers like the live chip.
  const host=document.createElement("div");host.innerHTML=renderStaticDocument(documentJson(runs),{mentionPresentation:decorate});expect(host.querySelector("p")!.innerHTML).toBe(surface.querySelector("p")!.innerHTML);
  expect(host.querySelector(".breditor-mention")!.outerHTML).toBe('<span class="breditor-mention tag-chip" data-mention-kind="tag" data-mention-id="t-1" data-mention-display="#bug" title="Tag bug" data-mention-host-tone="blue"><span data-mention-text="" aria-hidden="true">@b<strong data-rich-format="breditor/strong">ug</strong></span></span>');
  expect(fragment).not.toContain("<style");
  // A fragment has no stylesheet (no `::before` name), so its stored pieces stay readable.
  const bare=document.createElement("div");bare.innerHTML=fragment;
  expect(bare.querySelector("[data-mention-text]")!.hasAttribute("aria-hidden")).toBe(false);expect(bare.querySelector(".breditor-mention")!.getAttribute("data-mention-display")).toBe("#bug");
  expect(renderStaticDocument(documentJson(runs),{mentionPresentation:decorate})).toContain(`<style data-breditor-mentions="">${richMentionScopedDisplayStyles}</style>`);
  expect(renderStaticDocument(documentJson(runs),{mentionPresentation:()=>({title:"x"})})).not.toContain("data-breditor-mentions");
  // Without a hook the output is byte-for-byte the original chip.
  expect(renderStaticDocument(documentJson(runs),{fragment:true})).toBe(renderStaticDocument(documentJson(runs),{fragment:true,mentionPresentation:()=>undefined}));
  expect(()=>renderStaticDocument(documentJson(runs),{mentionPresentation:1 as never})).toThrow("mentionPresentation");
 });
 it("keeps a linked mention's stored text visible so no focusable link is aria-hidden",()=>{
  const link:FormatLiteral={type:"breditor-inline/link",properties:{"breditor-inline/href":"https://example.com/t","breditor-inline/new-window":false}};
  const runs=[run("@bug",[tagged,link])];
  const surface=document.createElement("div");render(surface,presentationModel(view(runs),"original"),{inlinePresentation:createStandardRichInlinePresentationV1(catalog),mentionPresentation:decorate});
  const chip=surface.querySelector<HTMLElement>(".breditor-mention")!;
  expect(chip.querySelector("a")).not.toBeNull();expect(chip.hasAttribute("data-mention-display")).toBe(false);
  expect(chip.querySelector("[aria-hidden]")).toBeNull();expect(chip.title).toBe("Tag bug");expect(chip.className).toBe("breditor-mention tag-chip");
  const host=document.createElement("div");host.innerHTML=renderStaticDocument(documentJson(runs),{mentionPresentation:decorate});
  const fixed=host.querySelector(".breditor-mention")!;
  expect(fixed.querySelector("a")).not.toBeNull();expect(fixed.hasAttribute("data-mention-display")).toBe(false);expect(fixed.querySelector("[aria-hidden]")).toBeNull();
  expect(host.innerHTML).not.toContain("data-breditor-mentions");
 });
});

/**
 * Opt-in emoji input over a local coordinator (docs/EMOJI.md): the built-in dataset entry, the catalog, the `:`
 * autocomplete menu, `emoji-shortcode-v1` and the picker control. The native owner is a snapshot-history stand-in;
 * the real text commands are the existing `replaceTextRange` / `insertPlainText` paths.
 */
import {afterEach,describe,expect,it,vi} from "vitest";
import {readFileSync,readdirSync} from "node:fs";
import {join} from "node:path";
import {RichDomEditor} from "../../breditor-experimental-rich-content/src/controller.js";
import type {RichCommand,RichCoreEditor,RichSelection,RichView,FormatLiteral} from "../../breditor-experimental-rich-content/src/core.js";
import {applyRichEmojiSkinTone,createRichEmojiCatalog,readRichEmojiRecent,recordRichEmojiRecent,richEmojiBuiltInCategories,type RichEmojiDataset,type RichEmojiRecentStore} from "../../breditor-experimental-rich-content/src/emoji.js";
import {mountRichEmojiShortcodes,mountRichEmojiSuggestions,type RichEmojiSuggestionOptions,type RichEmojiExecution} from "../../breditor-experimental-rich-content/src/emoji_session.js";
import {createRichEmojiToolbar} from "../../breditor-experimental-rich-content/src/emoji_picker.js";
import {mountRichSlashCommands} from "../../breditor-experimental-rich-content/src/slash_command_session.js";
import {resolveRichUi} from "../../breditor-experimental-rich-content/src/ui_locale.js";
import {emojiDatasetEn,emojiDataVersion} from "../src/emoji_data.js";
import {uiDe} from "../src/locales/de.js";

type Text=Extract<RichSelection,{kind:"text"}>;
type Kind="paragraph"|"heading"|"code-block";
interface Char {c:string;f:readonly FormatLiteral[]}
interface Block {id:string;type:Kind;chars:Char[]}
const code:FormatLiteral={type:"breditor-inline/code",properties:{}};
const caret=(block:string,offset:number):Text=>({kind:"text",anchor:{block,offset:String(offset),affinity:"after"},focus:{block,offset:String(offset),affinity:"after"}});
const chars=(text:string,f:readonly FormatLiteral[]=[]):Char[]=>[...text].flatMap(scalar=>scalar.split("").map(c=>({c,f})));
/** Snapshot-history stand-in for the native owner with per-character formats (typing inherits the previous character's formats). */
function fakeCore(initial:readonly Block[],options:{general?:boolean;readOnly?:boolean}={}){
 let blocks=initial.map(block=>({...block,chars:[...block.chars]})),selection:RichSelection|null=caret(initial[0]!.id,initial[0]!.chars.length),revision=1;
 const undo:{blocks:Block[];selection:RichSelection|null}[]=[],log:RichCommand[]=[];
 const runs=(block:Block)=>{const out:{kind:"text";text:string;formats:readonly FormatLiteral[]}[]=[];for(const ch of block.chars){const last=out.at(-1);if(last&&JSON.stringify(last.formats)===JSON.stringify(ch.f))last.text+=ch.c;else out.push({kind:"text",text:ch.c,formats:ch.f});}return out;};
 const element=(block:Block)=>({kind:"element",type:`breditor/${block.type}`,entityId:null,properties:{"breditor/block-id":block.id,...(block.type==="heading"?{"breditor/level":1}:{})},children:runs(block)});
 const view=():RichView=>({format:"breditor/rich-view",formatVersion:1,revision:String(revision),documentJson:JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"test/emoji",version:1},schemaFingerprint:"fixture",root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/block-id":"root"},children:blocks.map(element)}}),selection,pendingFormatsJson:null,undoDepth:undo.length,redoDepth:0,historyCapacity:100,grid:null,tables:[],...(options.general?{rangeEditing:"general-v1" as const}:{}),...(options.readOnly?{readOnly:true as const}:{})});
 const find=(id:string)=>{const block=blocks.find(value=>value.id===id);if(!block)throw Error(`unknown block ${id}`);return block;};
 const edit=(work:()=>void)=>{undo.push({blocks:blocks.map(block=>({...block,chars:[...block.chars]})),selection});work();revision++;return "content" as const;};
 const replace=(range:Text,text:string)=>edit(()=>{const block=find(range.anchor.block);if(range.focus.block!==block.id)throw Error("cross-block");const a=Number(range.anchor.offset),f=Number(range.focus.offset),start=Math.min(a,f),end=Math.max(a,f);const inherit=block.chars[start-1]?.f??[];block.chars.splice(start,end-start,...chars(text,inherit));selection=caret(block.id,start+text.length);});
 const core={
  view,supportsGeneralRanges:()=>options.general===true,
  execute:vi.fn((command:RichCommand,expected?:string)=>{
   if(expected!==undefined&&expected!==String(revision))throw Error("stale publication");
   if(options.readOnly&&command.kind!=="setSelection")throw Error("read-only");
   log.push(command);
   switch(command.kind){
    case "setSelection":selection=command.selection;revision++;return "selection";
    case "insertPlainText":return replace(selection as Text,command.text);
    case "replaceTextRange":case "replaceGeneralRangePlainText":return replace(command.data.selection,command.data.text);
    case "undo":{const previous=undo.pop();if(!previous)return "unchanged";blocks=previous.blocks;selection=previous.selection;revision++;return "undo";}
    default:throw Error(`fixture does not implement ${command.kind}`);
   }
  }),
  dispose:vi.fn(),
 } as unknown as RichCoreEditor;
 const textOf=(id:string)=>find(id).chars.map(ch=>ch.c).join("");
 return {core,log,textOf,undoDepth:()=>undo.length,select:(s:RichSelection)=>{selection=s;revision++;}};
}
const catalog=createRichEmojiCatalog({dataset:emojiDatasetEn});
const mounted:(()=>void)[]=[];
afterEach(()=>{for(const release of mounted.splice(0))release();document.body.replaceChildren();});
function editor(blocks:readonly Block[],options:{general?:boolean;readOnly?:boolean;toolbar?:never[];ui?:never}={}){
 const native=fakeCore(blocks,options);
 const host=document.createElement("div");document.body.append(host);
 const dom=new RichDomEditor(host,{core:native.core,toolbar:options.toolbar??[],...(options.general?{rangeEditing:"general-v1" as const}:{}),...(options.ui?{ui:options.ui}:{})});
 mounted.push(()=>{if(dom.searchState().closed===false)dom.dispose();host.remove();});
 return {...native,dom};
}
function setup(text="",options:{general?:boolean;readOnly?:boolean;suggestion?:Partial<RichEmojiSuggestionOptions<RichEmojiExecution>>;blocks?:Block[]}={}){
 const t=editor(options.blocks??[{id:"a",type:"paragraph",chars:chars(text)},{id:"b",type:"paragraph",chars:chars("second")}],options);
 const onCancel=vi.fn(),onError=vi.fn(),onExecute=vi.fn();
 const emoji=mountRichEmojiSuggestions(t.dom,{catalog,onCancel,onError,onExecute,...options.suggestion});
 mounted.unshift(()=>emoji.dispose());
 return {...t,emoji,onCancel,onError,onExecute};
}
const type=(dom:RichDomEditor,text:string)=>{for(const data of text)dom.surface.dispatchEvent(new InputEvent("beforeinput",{inputType:"insertText",data,bubbles:true,cancelable:true}));};
const key=(dom:RichDomEditor,name:string,init:KeyboardEventInit={})=>{const event=new KeyboardEvent("keydown",{key:name,bubbles:true,cancelable:true,...init});dom.surface.dispatchEvent(event);return event;};
const menu=()=>document.querySelector<HTMLElement>("[data-breditor-emoji]")!;
const memoryStore=(initial:readonly string[]=[]):RichEmojiRecentStore&{list:string[]}=>{const store={list:[...initial],read:()=>store.list,write:(value:readonly string[])=>{store.list=[...value];}};return store;};

describe("built-in emoji dataset (@breditor/editor/emoji-data)",()=>{
 it("is a versioned breditor/emoji-dataset of RGI emoji in the Unicode emoji groups",()=>{
  expect(emojiDatasetEn).toMatchObject({format:"breditor/emoji-dataset",formatVersion:1,id:`breditor-en-${emojiDataVersion}`,emojiVersion:"15.1",lang:"en"});
  expect(emojiDatasetEn.categories.map(category=>category.id)).toEqual([...richEmojiBuiltInCategories]);
  const all=catalog.categories.flatMap(category=>category.emoji);expect(all.length).toBeGreaterThan(1000);expect(all.length).toBeLessThanOrEqual(1300);
  // Every entry and every skin-toned variant is a fully qualified RGI emoji (one grapheme).
  const rgi=new RegExp("^\\p{RGI_Emoji}$","v");
  const bad=all.filter(entry=>!rgi.test(entry.emoji)),badTone=all.filter(entry=>entry.tone).flatMap(entry=>(["light","medium-light","medium","medium-dark","dark"] as const).map(tone=>applyRichEmojiSkinTone(entry,tone))).filter(text=>!rgi.test(text));
  expect(bad.map(entry=>entry.emoji)).toEqual([]);expect(badTone).toEqual([]);
  // Sequences that take a modifier are marked: no person/hand base lacks `tone` unless it is a multi-person or modifier-free sequence.
  const modifierBase=/^\p{Emoji_Modifier_Base}/u,untoned=all.filter(entry=>!entry.tone&&modifierBase.test(entry.emoji)&&rgi.test(applyRichEmojiSkinTone({...entry,tone:true},"medium")));
  // Multi-person sequences stay untoned (their RGI toned forms need one modifier per person).
  expect(untoned.map(entry=>entry.emoji)).toEqual(["🤝","👭","👫","👬","💏","💑"]);
  expect(catalog.get("👩‍💻")).toMatchObject({name:"woman technologist",tone:true});expect(applyRichEmojiSkinTone(catalog.get("👩‍💻")!,"dark")).toBe("👩🏿‍💻");
  expect(applyRichEmojiSkinTone(catalog.get("☝️")!,"light")).toBe("☝🏻");expect(catalog.resolve("☝🏻")?.emoji).toBe("☝️");
  expect(catalog.get("🏳️‍🌈")?.shortcodes).toEqual(["rainbow_flag","pride"]);
 });
 it("is a separate type-only entry that nothing else in the SDK imports",()=>{
  const root=join(process.cwd(),"src"),source=readFileSync(join(root,"emoji_data.ts"),"utf8");
  expect(source.split("\n").filter(line=>/^\s*(import|export)\b.*\bfrom\b/.test(line)).every(line=>/^import type\b/.test(line))).toBe(true);
  for(const file of readdirSync(root).filter(name=>/\.tsx?$/.test(name)&&name!=="emoji_data.ts"))expect(readFileSync(join(root,file),"utf8").includes("emoji_data"),file).toBe(false);
  const manifest=JSON.parse(readFileSync(join(process.cwd(),"package.json"),"utf8")) as {exports:Record<string,unknown>};
  expect(manifest.exports["./emoji-data"]).toEqual({types:"./dist/emoji_data.d.ts",import:"./dist/emoji_data.js"});
  expect(source).toContain("Unicode License v3");
 });
});

describe("emoji catalog",()=>{
 it("ranks exact and prefix shortcodes, then name starts, then word prefixes",()=>{
  expect(catalog.search("smile",{limit:3}).map(entry=>entry.emoji)).toEqual(["😄","😃","😺"]);
  expect(catalog.search("smi").slice(0,2).map(entry=>entry.emoji)).toEqual(["😃","😄"]);
  expect(catalog.search("thumbs up")[0]!.emoji).toBe("👍");expect(catalog.search("+1")[0]!.emoji).toBe("👍");
  expect(catalog.search("tears joy").map(entry=>entry.emoji)).toEqual(["😂","😹"]);
  expect(catalog.search("heart",{category:"smileys-emotion"}).every(entry=>entry.category==="smileys-emotion")).toBe(true);
  expect(catalog.search("zzzz-nothing")).toEqual([]);expect(catalog.shortcode("tada")?.emoji).toBe("🎉");expect(catalog.shortcode("party_popper")?.emoji).toBe("🎉");
 });
 it("adds host-localized names and keywords to search while the dataset name stays searchable",()=>{
  const local=createRichEmojiCatalog({dataset:emojiDatasetEn,names:{"😀":{name:"grinsendes Gesicht",keywords:["froh"]},"👍":{name:"Daumen hoch"}}});
  expect(local.get("😀")).toMatchObject({name:"grinning face",label:"grinsendes Gesicht"});
  expect(local.search("grins")[0]!.emoji).toBe("😀");expect(local.search("froh")[0]!.emoji).toBe("😀");expect(local.search("daumen")[0]!.emoji).toBe("👍");
  expect(local.search("grinning face")[0]!.emoji).toBe("😀");
  expect(()=>createRichEmojiCatalog({dataset:emojiDatasetEn,names:{"🦩🦩":{name:"x"}}})).toThrow(/does not contain/);
 });
 it("refuses malformed datasets before any DOM exists",()=>{
  const base=(emoji:unknown,extra:object={})=>({format:"breditor/emoji-dataset",formatVersion:1,id:"t",emojiVersion:"15.1",lang:"en",categories:[{id:"c",label:"C",emoji:[{emoji,name:"x",...extra}]}]}) as unknown as RichEmojiDataset;
  for(const value of ["ab","😀😀"," ","\u0007","\uD83D",""])expect(()=>createRichEmojiCatalog({dataset:base(value)}),JSON.stringify(value)).toThrow(TypeError);
  expect(()=>createRichEmojiCatalog({dataset:base("😀",{shortcodes:["Bad Code"]})})).toThrow(/shortcode/);
  expect(()=>createRichEmojiCatalog({dataset:{...base("😀"),formatVersion:2} as never})).toThrow(/version 1/);
  const dup={...base("😀"),categories:[{id:"c",label:"C",emoji:[{emoji:"😀",name:"a",shortcodes:["x"]},{emoji:"😃",name:"b",shortcodes:["x"]}]}]} as unknown as RichEmojiDataset;
  expect(()=>createRichEmojiCatalog({dataset:dup})).toThrow(/Duplicate emoji shortcode/);
  expect(createRichEmojiCatalog({dataset:base("👨‍👩‍👧")}).get("👨‍👩‍👧")?.shortcodes).toEqual(["x"]);
 });
 it("keeps recently used emoji only in the host store",()=>{
  const store=memoryStore(["🎉","nope","🎉","👍"]);
  expect(readRichEmojiRecent(catalog,store).map(entry=>entry.emoji)).toEqual(["🎉","👍"]);
  recordRichEmojiRecent(catalog,store,catalog.get("👍")!);expect(store.list).toEqual(["👍","🎉"]);
  const failing={read:()=>{throw Error("denied");},write:()=>{throw Error("full");}},report=vi.fn();
  expect(readRichEmojiRecent(catalog,failing,report)).toEqual([]);recordRichEmojiRecent(catalog,failing,catalog.get("👍")!,report);expect(report).toHaveBeenCalledTimes(3);
 });
});

describe(": emoji autocomplete",()=>{
 it("stays dormant below the minimum query, then shows an accessible listbox while focus stays in the editor",()=>{
  const t=setup("Hi ");type(t.dom,":");
  expect(t.emoji.state()).toMatchObject({open:true,visible:false,query:"",items:[]});expect(menu().hidden).toBe(true);
  expect(t.dom.surface.getAttribute("aria-expanded")).toBe("false");
  // Dormant sessions consume no keys.
  expect(key(t.dom,"ArrowDown").defaultPrevented).toBe(false);expect(key(t.dom,"Enter").defaultPrevented).toBe(false);
  type(t.dom,"s");expect(t.emoji.state().visible).toBe(false);type(t.dom,"mi");
  const state=t.emoji.state();expect(state).toMatchObject({open:true,visible:true,query:"smi",trigger:{block:"a",start:3}});
  expect(state.items.length).toBe(8);expect(state.items[0]).toEqual({id:"😃",label:"😃 grinning face with big eyes"});
  const list=menu().querySelector("[role=listbox]")!;expect(list.getAttribute("aria-label")).toBe("Emoji");expect(menu().hidden).toBe(false);
  expect(t.dom.surface.getAttribute("aria-controls")).toBe(list.id);expect(t.dom.surface.getAttribute("aria-expanded")).toBe("true");
  expect(t.dom.surface.getAttribute("aria-activedescendant")).toBe(list.querySelector("[role=option]")!.id);
  expect(menu().querySelector("[role=status]")!.textContent).toBe("8 emoji");
 });
 it("replaces the typed :query by the emoji in one guarded text command that one Undo reverts",()=>{
  const t=setup("Hi ");type(t.dom,":smi");const typed=t.textOf("a"),depth=t.undoDepth(),before=t.log.length;
  expect(key(t.dom,"ArrowDown").defaultPrevented).toBe(true);expect(t.emoji.state().active).toBe(1);
  expect(key(t.dom,"Enter").defaultPrevented).toBe(true);
  expect(t.log.slice(before)).toEqual([{kind:"replaceTextRange",data:{selection:{kind:"text",anchor:{block:"a",offset:"3",affinity:"after"},focus:{block:"a",offset:"7",affinity:"after"}},text:"😄"}}]);
  expect(t.textOf("a")).toBe("Hi 😄");expect(t.undoDepth()).toBe(depth+1);expect(t.onExecute).toHaveBeenCalledWith({emoji:"😄",text:"😄",outcome:"content"});
  expect(t.emoji.state().open).toBe(false);expect(t.dom.surface.hasAttribute("aria-controls")).toBe(false);
  // The caret sits after the whole surrogate pair.
  expect(t.dom.view().selection).toEqual(caret("a",5));
  t.dom.execute({kind:"undo"});expect(t.textOf("a")).toBe(typed);
 });
 it("inserts ZWJ sequences whole, applies the host default skin tone and records the host recent list",()=>{
  const recent=memoryStore();let tone:"default"|"medium-dark"="medium-dark";
  const t=setup("",{suggestion:{skinTone:()=>tone,recent}});type(t.dom,":woman_tech");
  expect(t.emoji.state().items.map(item=>item.id)).toEqual(["👩‍💻"]);t.emoji.choose();
  expect(t.textOf("a")).toBe("👩🏾‍💻");expect(recent.list).toEqual(["👩‍💻"]);expect(t.dom.view().selection).toEqual(caret("a","👩🏾‍💻".length));
  tone="default";type(t.dom," :rocket");t.emoji.choose();expect(t.textOf("a")).toBe("👩🏾‍💻 🚀");expect(recent.list).toEqual(["🚀","👩‍💻"]);
 });
 it("uses general-range replacement when the Rust view declares general-v1 routing",()=>{
  const t=setup("",{general:true});type(t.dom,":tada");t.emoji.choose();
  expect(t.log.at(-1)).toMatchObject({kind:"replaceGeneralRangePlainText",data:{selection:{anchor:{offset:"0"},focus:{offset:"5"}},text:"🎉"}});
 });
 it("never opens mid-word, for emoticons, in code blocks, over inline code, during composition or on read-only views",()=>{
  let t=setup("time12");type(t.dom,":30");expect(t.emoji.state().open).toBe(false);
  t=setup("ok ");type(t.dom,":)");expect(t.emoji.state()).toMatchObject({open:false,lastCancel:"query-ended"});
  t=setup("",{blocks:[{id:"a",type:"code-block",chars:chars("x ")}]});type(t.dom,":smi");expect(t.emoji.state().open).toBe(false);
  t=setup("",{blocks:[{id:"a",type:"paragraph",chars:chars("x ",[code])}]});type(t.dom,":smi");expect(t.emoji.state().open).toBe(false);
  t=setup("Hi ");type(t.dom,":sm");t.dom.surface.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true}));expect(t.emoji.state()).toMatchObject({open:false,lastCancel:"composition"});
  t=setup("Hi ");t.dom.surface.dispatchEvent(new InputEvent("beforeinput",{inputType:"insertText",data:":",isComposing:true,bubbles:true,cancelable:true}));expect(t.emoji.state().open).toBe(false);
  t=setup("",{readOnly:true});t.dom.surface.dispatchEvent(new InputEvent("beforeinput",{inputType:"insertText",data:":",bubbles:true,cancelable:true}));expect(t.emoji.state().open).toBe(false);
 });
 it("Escape dismisses and keeps the typed text; whitespace and a closing colon end the query",()=>{
  const t=setup("");type(t.dom,":smi");expect(key(t.dom,"Escape").defaultPrevented).toBe(true);
  expect(t.onCancel).toHaveBeenCalledWith("dismissed");expect(t.textOf("a")).toBe(":smi");
  type(t.dom," :tad:");expect(t.emoji.state()).toMatchObject({open:false,lastCancel:"query-ended"});
 });
 it("discards stale async provider results and admits only catalog emoji",async()=>{
  const pending:{query:string;token:number;signal:AbortSignal;resolve:(value:readonly string[])=>void}[]=[];
  const t=setup("",{suggestion:{items:(query,request)=>new Promise(resolve=>{pending.push({query,token:request.token,signal:request.signal,resolve});})}});
  type(t.dom,":ro");expect(pending.map(entry=>entry.query)).toEqual(["ro"]);type(t.dom,"c");
  expect(pending[0]!.signal.aborted).toBe(true);expect(pending[1]!.token).toBeGreaterThan(pending[0]!.token);expect(t.emoji.state()).toMatchObject({loading:true,items:[]});expect(()=>key(t.dom,"Enter")).not.toThrow();
  pending[0]!.resolve(["😀"]);pending[1]!.resolve(["🚀","🪨"]);await Promise.resolve();await Promise.resolve();
  expect(t.onError).toHaveBeenCalledWith(expect.objectContaining({message:expect.stringMatching(/only return emoji of the catalog/)}));expect(t.emoji.state().items).toEqual([]);
  type(t.dom,"k");pending[2]!.resolve(["🚀"]);await Promise.resolve();await Promise.resolve();
  expect(t.emoji.state().items.map(item=>item.id)).toEqual(["🚀"]);
 });
 it("coexists with slash commands on one surface and follows the chrome catalog",()=>{
  const t=editor([{id:"a",type:"paragraph",chars:[]}],{ui:resolveRichUi(uiDe) as never});
  const emoji=mountRichEmojiSuggestions(t.dom,{catalog}),slash=mountRichSlashCommands(t.dom,{items:[]});mounted.unshift(()=>{emoji.dispose();slash.dispose();});
  type(t.dom,":fire");expect(slash.state().open).toBe(false);expect(emoji.state().visible).toBe(true);
  expect(menu().querySelector("[role=listbox]")!.getAttribute("aria-label")).toBe("Emojis");expect(menu().lang).toBe("de");
  expect(()=>mountRichEmojiSuggestions(t.dom,{catalog})).toThrow(/already has emoji suggestions/);
  expect(()=>mountRichEmojiSuggestions(t.dom,{catalog,minQueryLength:0} as never)).toThrow(/minQueryLength/);
 });
});

describe("emoji-shortcode-v1",()=>{
 function rule(text="",blocks?:Block[]){
  const t=editor(blocks??[{id:"a",type:"paragraph",chars:chars(text)}]);const onApply=vi.fn(),onError=vi.fn(),recent=memoryStore();
  const shortcodes=mountRichEmojiShortcodes(t.dom,{catalog,onApply,onError,recent});mounted.unshift(()=>shortcodes.dispose());
  return {...t,shortcodes,onApply,onError,recent};
 }
 const settle=()=>Promise.resolve();
 it("converts a completed :shortcode: after the literal colon; one Undo restores the literal text",async()=>{
  const t=rule("Ship it ");type(t.dom,":rocket");await settle();expect(t.textOf("a")).toBe("Ship it :rocket");
  type(t.dom,":");expect(t.textOf("a")).toBe("Ship it :rocket:");await settle();
  expect(t.textOf("a")).toBe("Ship it 🚀");expect(t.log.at(-1)).toEqual({kind:"replaceTextRange",data:{selection:{kind:"text",anchor:{block:"a",offset:"8",affinity:"after"},focus:{block:"a",offset:"16",affinity:"after"}},text:"🚀"}});
  expect(t.onApply).toHaveBeenCalledWith({emoji:"🚀",text:"🚀",outcome:"content"});expect(t.shortcodes.state()).toEqual({disposed:false,applied:1,lastShortcode:"rocket"});expect(t.recent.list).toEqual(["🚀"]);
  t.dom.execute({kind:"undo"});expect(t.textOf("a")).toBe("Ship it :rocket:");
  // Undo does not re-run recognition.
  await settle();expect(t.textOf("a")).toBe("Ship it :rocket:");
 });
 it("keeps unknown codes, mid-word colons, code and programmatic or composed input literal",async()=>{
  let t=rule("");type(t.dom,":not_an_emoji:");await settle();expect(t.textOf("a")).toBe(":not_an_emoji:");
  t=rule("");type(t.dom,"a:tada:");await settle();expect(t.textOf("a")).toBe("a:tada:");
  t=rule("",[{id:"a",type:"paragraph",chars:chars("`",[code])}]);type(t.dom,":tada:");await settle();expect(t.textOf("a")).toBe("`:tada:");
  t=rule("",[{id:"a",type:"code-block",chars:[]}]);type(t.dom,":tada:");await settle();expect(t.textOf("a")).toBe(":tada:");
  t=rule(":tada");t.dom.execute({kind:"insertPlainText",text:":"});await settle();expect(t.textOf("a")).toBe(":tada:");
  t=rule(":tada");t.dom.surface.dispatchEvent(new InputEvent("beforeinput",{inputType:"insertText",data:":",isComposing:true,bubbles:true,cancelable:true}));await settle();expect(t.textOf("a")).not.toContain("🎉");
  expect(t.onApply).not.toHaveBeenCalled();
 });
 it("is disposable and refuses duplicate mounting",()=>{
  const t=rule("");expect(()=>mountRichEmojiShortcodes(t.dom,{catalog})).toThrow(/already has emoji shortcodes/);
  t.shortcodes.dispose();expect(t.shortcodes.state().disposed).toBe(true);expect(()=>mountRichEmojiShortcodes(t.dom,{catalog}).dispose()).not.toThrow();
 });
});

describe("emoji picker control",()=>{
 function picker(options:{recent?:RichEmojiRecentStore;onSkinTone?:(tone:string)=>void}={}){
  const native=fakeCore([{id:"a",type:"paragraph",chars:chars("Hi ")}]);
  const toolbar=createRichEmojiToolbar(native.core,{catalog,...options} as never);
  const host=document.createElement("div");document.body.append(host);
  const dom=new RichDomEditor(host,{core:native.core,toolbar:toolbar as never});mounted.push(()=>{dom.dispose();host.remove();});
  const panel=host.querySelector<HTMLDetailsElement>("details[data-rich-control=emoji]")!;
  return {...native,dom,host,panel,cells:()=>[...panel.querySelectorAll<HTMLButtonElement>("[role=gridcell]")]};
 }
 it("renders search, categories, skin tones and an ARIA grid that inserts through the ordinary text command",()=>{
  const recent=memoryStore(["🎉"]),t=picker({recent});
  expect(t.panel.querySelector("summary")!.textContent).toBe("Emoji");
  const select=t.panel.querySelector<HTMLSelectElement>("[data-emoji-category]")!;
  expect([...select.options].map(option=>option.textContent)).toEqual(["Recently used","All emoji","Smileys & emotion","People & body","Animals & nature","Food & drink","Travel & places","Activities","Objects","Symbols","Flags"]);
  expect(select.value).toBe("recent");expect(t.cells().map(cell=>cell.textContent)).toEqual(["🎉"]);
  const search=t.panel.querySelector<HTMLInputElement>("[data-emoji-search]")!;search.value="thumbs";search.dispatchEvent(new Event("input"));
  expect(select.value).toBe("");expect(t.cells().map(cell=>cell.textContent)).toEqual(["👍","👎"]);expect(t.cells()[0]!.getAttribute("aria-label")).toBe("thumbs up");
  expect(t.panel.querySelector("[role=grid]")!.getAttribute("aria-colcount")).toBe("8");expect(t.panel.querySelector("[role=status]")!.textContent).toBe("2 emoji");
  const tone=t.panel.querySelector<HTMLSelectElement>("[data-emoji-skin-tone]")!;tone.value="light";tone.dispatchEvent(new Event("change"));
  expect(t.cells().map(cell=>cell.textContent)).toEqual(["👍🏻","👎🏻"]);
  t.panel.open=true;t.cells()[0]!.click();
  expect(t.log.at(-1)).toEqual({kind:"insertPlainText",text:"👍🏻"});expect(t.textOf("a")).toBe("Hi 👍🏻");expect(recent.list).toEqual(["👍","🎉"]);
 });
 it("moves the roving tab stop with arrows, Home/End and PageUp/PageDown",()=>{
  const t=picker(),select=t.panel.querySelector<HTMLSelectElement>("[data-emoji-category]")!;select.value="smileys-emotion";select.dispatchEvent(new Event("change"));
  const cells=t.cells(),press=(name:string,init:KeyboardEventInit={})=>{(document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent("keydown",{key:name,bubbles:true,cancelable:true,...init}));return cells.indexOf(document.activeElement as HTMLButtonElement);};
  t.panel.open=true;cells[0]!.focus();
  expect(press("ArrowRight")).toBe(1);expect(press("ArrowDown")).toBe(9);expect(press("End")).toBe(15);expect(press("Home")).toBe(8);
  expect(press("PageDown")).toBe(40);expect(press("PageUp")).toBe(8);expect(press("End",{ctrlKey:true})).toBe(cells.length-1);
  expect(cells.filter(cell=>cell.tabIndex===0)).toHaveLength(1);
 });
 it("reports a chosen tone to the host and refuses text outside the catalog",()=>{
  const onSkinTone=vi.fn(),t=picker({onSkinTone});const tone=t.panel.querySelector<HTMLSelectElement>("[data-emoji-skin-tone]")!;
  tone.value="dark";tone.dispatchEvent(new Event("change"));expect(onSkinTone).toHaveBeenCalledWith("dark");
  const control=createRichEmojiToolbar(t.core,{catalog})[0]!;
  const context={core:t.core,model:{view:t.dom.view()},allocate:()=>"x",stamp:()=>({replica:"1",counter:"1",lamport:"1"})} as never;
  expect(()=>control.command(context,undefined,{value:"x"})).toThrow(/emoji catalog/);
  expect(control.command(context,undefined,{value:"🎉"})).toEqual({kind:"insertPlainText",text:"🎉"});
 });
});

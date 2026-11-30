/**
 * Opt-in emoji input over a shared coordinator (docs/EMOJI.md): every insertion is ONE guarded shared dispatch
 * (`delete_text` + `insert_text` over the typed range) or the picker's ordinary shared text input. The owner is a
 * snapshot-history stand-in: one Undo group per publication, guarded views and JSON remote frames.
 */
import {afterEach,describe,expect,it,vi} from "vitest";
import {mountSharedEditor} from "../../breditor-collaboration/src/controller.js";
import {SharedRichEditor} from "../../breditor-collaboration/src/core.js";
import {createSharedEmojiToolbar,mountSharedEmojiShortcodes,mountSharedEmojiSuggestions} from "../../breditor-collaboration/src/emoji.js";
import {sharedV4SliceVersions} from "../../breditor-collaboration/src/protocol.js";
import type {SharedRustOwner,RichSelection,SharedDispatch} from "../../breditor-collaboration/src/types.js";
import type {ActionContext} from "../../breditor-collaboration/src/actions.js";
import {createRichEmojiCatalog} from "../../breditor-experimental-rich-content/src/emoji.js";
import {presentationModel} from "@breditor/experimental-rich-content/rendering";
import {mountEmojiSuggestions} from "../src/shared_emoji.js";
import {emojiDatasetEn} from "../src/emoji_data.js";

type Run={kind:"text";text:string;formats:object[]};
type N={kind:"element";type:string;entityId:null;properties:Record<string,unknown>;children:(N|Run)[]};
type Text=Extract<RichSelection,{kind:"text"}>;
const el=(type:string,block:string,children:N["children"]=[]):N=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":block},children});
const p=(block:string,value:string,formats:object[]=[])=>el("paragraph",block,value?[{kind:"text",text:value,formats}]:[]);
const caret=(block:string,offset:number):Text=>({kind:"text",anchor:{block,offset:String(offset),affinity:"after"},focus:{block,offset:String(offset),affinity:"after"}});
const textOf=(node:N)=>node.children.map(child=>child.kind==="text"?child.text:"").join("");
const slices=Object.fromEntries(sharedV4SliceVersions.map(name=>[name,1]));
const sliceMethods=["list_numbering_version","text_language_version","image_link_version","details_version","mention_version","table_caption_version","page_break_version","bookmark_version"];
const catalog=createRichEmojiCatalog({dataset:emojiDatasetEn});

function fakeOwner(children:N[],selection:RichSelection){
 let root:N={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children},revision=0,current:RichSelection|null=selection;
 const undo:{root:string;selection:RichSelection|null}[]=[],dispatched:SharedDispatch[]=[],typed:string[]=[];
 const find=(node:N,block:string):N|undefined=>{for(const child of node.children){if(child.kind!=="element")continue;if(child.properties["breditor/block-id"]===block)return child;const hit=find(child,block);if(hit)return hit;}return undefined;};
 const need=(block:string)=>{const hit=find(root,block);if(!hit)throw Error(`unknown block ${block}`);return hit;};
 const view=()=>({format:"breditor/shared-rich-view",formatVersion:1,revision:String(revision),documentJson:JSON.stringify({schema:{name:"test/shared-v4",version:1},schemaFingerprint:"fixture",root}),selection:current,pendingFormatsJson:null,undoDepth:undo.length,redoDepth:0,historyCapacity:1000,grid:null,readOnly:false});
 const publish=(work:()=>void)=>{const saved={root:JSON.stringify(root),selection:current};try{work();}catch(error){root=JSON.parse(saved.root) as N;current=saved.selection;throw error;}undo.push(saved);revision++;return true;};
 // Formats of the first run are kept (the fixture's text is a single run).
 const setText=(node:N,value:string)=>{const formats=(node.children.find(child=>child.kind==="text") as Run|undefined)?.formats??[];node.children=value?[{kind:"text",text:value,formats}]:[];};
 const raw:Record<string,unknown>={
  descriptor_json:()=>JSON.stringify({format:"breditor/shared-rich-owner",abiVersion:1,modelVersion:14,journalVersion:15,richLanguageVersion:4,blockLayoutVersion:1,...slices}),
  observe:()=>{const frozen=JSON.stringify(view());return {view_json:()=>frozen,free:()=>{}};},free:vi.fn(),
  rich_language_version:()=>"4",block_layout_version:()=>"1",block_layout_state_json:vi.fn(()=>JSON.stringify({blocks:"0"})),change_selection_layout:vi.fn(()=>true),
  dispatch:vi.fn((_o:unknown,input:string)=>{const request=JSON.parse(input) as SharedDispatch;dispatched.push(request);return publish(()=>{
   for(const command of request.commands){
    const data=command.data as {block:string;offset:number;length?:number;text?:string},node=need(data.block),before=textOf(node);
    if(command.kind==="delete_text")setText(node,before.slice(0,data.offset)+before.slice(data.offset+data.length!));
    else if(command.kind==="insert_text")setText(node,before.slice(0,data.offset)+data.text!+before.slice(data.offset));
    else throw Error(`fixture does not implement ${command.kind}`);
   }
   if(request.selectionUpdate?.kind==="set")current=request.selectionUpdate.value;});}),
  undo_observed:vi.fn(()=>{const previous=undo.pop();if(!previous)return false;root=JSON.parse(previous.root) as N;current=previous.selection;revision++;return true;}),redo_observed:vi.fn(()=>false),
  set_selection:vi.fn((_o:unknown,input:string)=>{current=JSON.parse(input) as RichSelection|null;revision++;return true;}),
  insert_plain_text:vi.fn((_o:unknown,value:string)=>{typed.push(value);const s=current as Text,node=need(s.focus.block),offset=Number(s.focus.offset),before=textOf(node);
   undo.push({root:JSON.stringify(root),selection:current});setText(node,before.slice(0,offset)+value+before.slice(offset));current=caret(s.focus.block,offset+value.length);revision++;return true;}),
  set_pending_formats:vi.fn(),navigate_grid:vi.fn(()=>JSON.stringify({kind:"unchanged"})),copy_clipboard:vi.fn(),
  receive_frame:vi.fn((input:string)=>{const frame=JSON.parse(input) as {block:string;offset:number;text:string};const node=need(frame.block),before=textOf(node);
   setText(node,before.slice(0,frame.offset)+frame.text+before.slice(frame.offset));const s=current;if(s?.kind==="text"&&s.focus.block===frame.block&&Number(s.focus.offset)>=frame.offset)current=caret(frame.block,Number(s.focus.offset)+frame.text.length);revision++;}),
 };
 for(const name of sliceMethods)raw[name]=()=>"1";
 return {raw,dispatched,typed,root:()=>root,undoDepth:()=>undo.length,need};
}
const mounted:(()=>void)[]=[];
afterEach(()=>{for(const release of mounted.splice(0))release();document.body.replaceChildren();vi.restoreAllMocks();});
function setup(text:string,formats:object[]=[]){
 const t=fakeOwner([p("a",text,formats),p("b","second")],caret("a",text.length));
 const core=new SharedRichEditor(t.raw as unknown as SharedRustOwner),host=document.createElement("div");document.body.append(host);
 const dom=mountSharedEditor(host,{core,coreOwnership:"borrow",toolbar:[]} as never);
 mounted.push(()=>{dom.dispose();core.dispose();host.remove();});
 return {...t,core,dom};
}
const type=(dom:{surface:HTMLElement},text:string)=>{for(const data of text)dom.surface.dispatchEvent(new InputEvent("beforeinput",{inputType:"insertText",data,bubbles:true,cancelable:true}));};

describe("shared : emoji autocomplete",()=>{
 it("replaces the typed :query by one guarded delete_text+insert_text batch that one Undo reverts",()=>{
  const t=setup("Hi "),onExecute=vi.fn(),emoji=mountSharedEmojiSuggestions(t.dom,{catalog,onExecute});mounted.unshift(()=>emoji.dispose());
  type(t.dom,":tad");expect(emoji.state()).toMatchObject({open:true,visible:true,query:"tad",trigger:{block:"a",start:3}});
  const typed=JSON.stringify(t.root()),depth=t.undoDepth(),revision=t.dom.view().revision;
  const execution=emoji.choose();
  expect(t.dispatched).toEqual([{commands:[{kind:"delete_text",data:{block:"a",offset:3,length:4}},{kind:"insert_text",data:{block:"a",offset:3,text:"🎉"}}],selectionUpdate:{kind:"set",value:caret("a",5)}}]);
  expect(execution).toEqual({emoji:"🎉",request:t.dispatched[0],revision});expect(onExecute).toHaveBeenCalledWith(execution);
  expect(textOf(t.need("a"))).toBe("Hi 🎉");expect(t.undoDepth()).toBe(depth+1);
  t.core.undo();expect(JSON.stringify(t.root())).toBe(typed);
 });
 it("is invalidated by a peer edit at the trigger, never opens over inline code and works through the SDK wrapper",async()=>{
  const t=setup("Hi "),onCancel=vi.fn(),emoji=mountEmojiSuggestions({surface:t.dom.surface,search:()=>t.dom,view:()=>t.dom.view(),execute:(r,f,v)=>t.dom.execute(r,f,v),focus:()=>t.dom.focus()},{catalog,onCancel});mounted.unshift(()=>emoji.dispose());
  type(t.dom,":ro");await t.core.receiveFrame(JSON.stringify({block:"b",offset:0,text:"peer "}));expect(emoji.state()).toMatchObject({open:true,query:"ro"});
  await t.core.receiveFrame(JSON.stringify({block:"a",offset:0,text:"X"}));expect(emoji.state()).toMatchObject({open:false,lastCancel:"trigger-invalidated"});expect(onCancel).toHaveBeenCalledWith("trigger-invalidated");
  expect(t.dispatched).toEqual([]);
  const c=setup("x ",[{type:"breditor-inline/code",properties:{}}]),inCode=mountSharedEmojiSuggestions(c.dom,{catalog});mounted.unshift(()=>inCode.dispose());
  type(c.dom,":ro");expect(inCode.state().open).toBe(false);
 });
});

describe("shared emoji-shortcode-v1",()=>{
 it("converts a completed :shortcode: in one guarded batch after the literal colon; one Undo restores it",async()=>{
  const t=setup("ok "),onApply=vi.fn(),rule=mountSharedEmojiShortcodes(t.dom,{catalog,onApply,skinTone:"medium"});mounted.unshift(()=>rule.dispose());
  type(t.dom,":thumbs_up:");expect(textOf(t.need("a"))).toBe("ok :thumbs_up:");await Promise.resolve();
  expect(t.dispatched).toEqual([{commands:[{kind:"delete_text",data:{block:"a",offset:3,length:11}},{kind:"insert_text",data:{block:"a",offset:3,text:"👍🏽"}}],selectionUpdate:{kind:"set",value:caret("a",3+"👍🏽".length)}}]);
  expect(textOf(t.need("a"))).toBe("ok 👍🏽");expect(onApply).toHaveBeenCalledTimes(1);
  t.core.undo();expect(textOf(t.need("a"))).toBe("ok :thumbs_up:");
 });
});

describe("shared emoji picker control",()=>{
 it("inserts through ordinary shared text input bound to its owner",()=>{
  const t=setup("Hi "),recent={list:[] as string[],read(){return this.list;},write(value:readonly string[]){this.list=[...value];}};
  const [control]=createSharedEmojiToolbar(t.core,{catalog,recent});
  const context={core:t.core,model:presentationModel({...t.dom.view(),format:"breditor/rich-view"} as never,"original"),revision:t.dom.view().revision,allocate:()=>"x"} as unknown as ActionContext<"original">;
  expect(control!.id).toBe("emoji");expect(control!.enabled(context)).toBe(true);
  control!.run(context,undefined,{value:"🚀"});expect(t.typed).toEqual(["🚀"]);expect(textOf(t.need("a"))).toBe("Hi 🚀");expect(recent.list).toEqual(["🚀"]);
  expect(()=>control!.run(context,undefined,{value:"nope"})).toThrow(/emoji catalog/);
  const other=setup("x");expect(()=>control!.run({...context,core:other.core} as never,undefined,{value:"🚀"})).toThrow(/different Rust owner/);
 });
});

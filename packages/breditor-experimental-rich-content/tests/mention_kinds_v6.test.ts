// @vitest-environment jsdom
import {describe,expect,it} from "vitest";
import {render} from "../src/render.js";
import {presentationModel} from "../src/model.js";
import {groupMentionRuns,isRichMentionOpenKind,isRichMentionPrefix,mentionChipAttributes,mentionFormat,mentionOf,mentionText,requireRichMention,isRichMentionChipAttributeName} from "../src/mention.js";
import {requireRichMentionFeeds,richMentionFeedSpec} from "../src/mention_feeds.js";
import {richMentionChipPresentation} from "../src/mention_presentation.js";
import {richMentionUnits} from "../src/text_drag.js";
import {createStandardRichInlinePresentationV1} from "../src/standard_inline_v1.js";
import type {FormatLiteral,RichView} from "../src/core.js";
import {renderStaticDocument,staticInlineCatalogV4,staticMentionFormatV6} from "../../breditor-editor/src/static_document.js";

const fingerprint=`sha256:${"ef".repeat(32)}`;
const ticket:FormatLiteral={type:"breditor/mention",properties:{"breditor/mention-id":"t-7","breditor/mention-kind":"ticket","breditor/mention-label":"T-7","breditor/mention-prefix":"#"}};
const run=(text:string,formats:FormatLiteral[]=[])=>({kind:"text",text,formats});
function documentJson(runs:unknown[]){
 const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:runs}]};
 return {format:"breditor/document",formatVersion:2,schema:{name:"breditor/rich-test",version:1},schemaFingerprint:fingerprint,root};
}
const view=(runs:unknown[]):RichView=>({format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:JSON.stringify(documentJson(runs)),readOnly:false,selection:null,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:"100",tables:[]} as unknown as RichView);
const catalog=JSON.stringify({format:"breditor/inline-format-catalog",formatVersion:1,schema:{name:"breditor/rich-test",version:1,fingerprint},formats:[...staticInlineCatalogV4,staticMentionFormatV6].sort((a,b)=>a.kind<b.kind?-1:1)});

describe("rich V6 mention kinds and prefixes (mirrors Rust mention.rs)",()=>{
 it("admits open kind tokens and 1-4 scalar prefixes exactly like Rust",()=>{
  for(const kind of ["user","ticket","a","a-1","x".repeat(32)])expect(isRichMentionOpenKind(kind)).toBe(true);
  for(const kind of ["","Ticket","1a","-a","a_b","a b","x".repeat(33),"é"])expect(isRichMentionOpenKind(kind)).toBe(false);
  for(const prefix of ["@","#","+","::","→","💬","!!!!","¤"])expect(isRichMentionPrefix(prefix)).toBe(true);
  for(const prefix of [""," ","# ","a","1","#a","é","٣","!!!!!","\u0000","‮"," ","\uD800"])expect(isRichMentionPrefix(prefix)).toBe(false);
 });
 it("reads, writes and snapshots a V6 mention with its prefix; V4 shapes are unchanged",()=>{
  const value=mentionOf(ticket)!;
  expect(value).toEqual({kind:"ticket",id:"t-7",label:"T-7",prefix:"#"});
  expect(mentionText(value)).toBe("#T-7");
  expect(mentionFormat(value)).toEqual(ticket);
  expect(mentionText({kind:"user",id:"u",label:"Ann"})).toBe("@Ann");
  expect(mentionOf({...ticket,properties:{...ticket.properties,"breditor/mention-kind":"Ticket"}})).toBeUndefined();
  expect(mentionOf({...ticket,properties:{...ticket.properties,"breditor/mention-prefix":"x"}})).toBeUndefined();
  // A three-property literal keeps the closed kind.
  const {"breditor/mention-prefix":_prefix,...v4}=ticket.properties;
  expect(mentionOf({type:ticket.type,properties:v4})).toBeUndefined();
  expect(requireRichMention({kind:"ticket",id:"t-7",label:"T-7",prefix:"#"})).toEqual(value);
  for(const bad of [{kind:"ticket",id:"t",label:"T"},{kind:"user",id:"u",label:"U",prefix:""},{kind:"Ticket",id:"t",label:"T",prefix:"#"},{kind:"user",id:"u",label:"U",prefix:"@",x:1}])
   expect(()=>requireRichMention(bad)).toThrow(TypeError);
 });
 it("groups whole prefix units, adds data-mention-prefix to chips and sizes drag units by the prefix",()=>{
  const items=groupMentionRuns([run("x "),run("#T-7#T-7",[ticket])],(r,text,formats)=>({...r,text,formats}));
  expect(items.map(item=>item.kind)).toEqual(["run","mention","mention"]);
  expect(()=>groupMentionRuns([run("@T-7",[ticket])],(r,text,formats)=>({...r,text,formats}),true)).toThrow("whole copies");
  expect(mentionChipAttributes(mentionOf(ticket)!)).toContainEqual({name:"data-mention-prefix",value:"#"});
  expect(isRichMentionChipAttributeName("data-mention-prefix")).toBe(true);
  expect(richMentionChipPresentation(mentionOf(ticket)!,(value)=>({title:`${value.prefix}:${value.kind}`})).attributes).toContainEqual({name:"title",value:"#:ticket"});
  const surface=document.createElement("div");
  render(surface,presentationModel(view([run("See "),run("#T-7",[ticket])]),"original"),{inlinePresentation:createStandardRichInlinePresentationV1(catalog)});
  const chip=surface.querySelector(".breditor-mention")!;
  expect([chip.getAttribute("data-mention-kind"),chip.getAttribute("data-mention-prefix"),chip.textContent]).toEqual(["ticket","#","#T-7"]);
  const wide:FormatLiteral={type:"breditor/mention",properties:{...ticket.properties,"breditor/mention-prefix":"::"}};
  const node=JSON.parse(JSON.stringify(documentJson([run("a"),run("::T-7",[wide])]).root.children[0]));
  expect(richMentionUnits(node)).toEqual([[1,6]]);
 });
 it("renders static V6 chips and refuses a mention literal outside the V6 domain",()=>{
  const html=renderStaticDocument(documentJson([run("See "),run("#T-7",[ticket])]),{fragment:true});
  expect(html).toContain('data-mention-kind="ticket" data-mention-id="t-7" data-mention-prefix="#">#T-7</span>');
  const bad={type:"breditor/mention",properties:{...ticket.properties,"breditor/mention-prefix":"#a"}};
  expect(()=>renderStaticDocument(documentJson([run("#aT-7",[bad])]),{fragment:true})).toThrow();
 });
 it("prefixes every feed on a V6 owner and refuses prefixes before V6",()=>{
  const items=[{kind:"ticket",id:"t-7",label:"T-7"}];
  expect(requireRichMentionFeeds({feeds:[{trigger:"#",kinds:["ticket"],items}]},true)).toEqual([{trigger:"#",kinds:["ticket"],items,prefix:"#"}]);
  expect(requireRichMentionFeeds({feeds:[{trigger:"!",kinds:["ticket"],items,prefix:"::"}]},true)[0]!.prefix).toBe("::");
  expect(requireRichMentionFeeds({items},true)).toEqual([{trigger:"@",kinds:["user","page","tag"],items,prefix:"@"}]);
  expect(()=>requireRichMentionFeeds({feeds:[{trigger:"#",kinds:["ticket"],items}]})).toThrow("among user, page and tag");
  expect(()=>requireRichMentionFeeds({feeds:[{trigger:"#",kinds:["tag"],items,prefix:"#"}]})).toThrow("rich V6");
  expect(()=>requireRichMentionFeeds({feeds:[{trigger:"a",kinds:["tag"],items}]},true)).toThrow("prefix");
  const [feed]=requireRichMentionFeeds({feeds:[{trigger:"#",kinds:["ticket"],items}]},true);
  const spec=richMentionFeedSpec(feed!,()=>undefined);
  const [option]=spec.admit(items);
  expect(option!.mention).toEqual({kind:"ticket",id:"t-7",label:"T-7",prefix:"#"});
  expect(spec.unavailable!(option!,undefined as never)).toBe("#T-7 cannot be inserted here");
  expect(()=>spec.admit([{kind:"user",id:"u",label:"U"}])).toThrow("offers only ticket");
 });
});

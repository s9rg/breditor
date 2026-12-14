// @vitest-environment jsdom
// Rich V6 footnotes and endnotes (docs/RICH_LANGUAGE_V6.md slice 18): derived numbering (each kind in first-reference
// order, stored notes only), the live markers and notes area, the guarded-deletion key, the unreferenced-note
// announcement, the owner-bound controls and per-page print placement.
import {describe,expect,it} from "vitest";
import {render} from "../src/render.js";
import {presentationModel,type ElementNode,type RichPresentationModel} from "../src/model.js";
import {isRichNoteId,newlyUnreferencedNotes,noteDeletionGuard,noteToolbarControls,noteUnreferencedMessage,richNoteNumbering,selectedNote} from "../src/notes.js";
import {placeRichPrintFootnotes} from "../src/print.js";
import {resolveRichUi} from "../src/ui_locale.js";
import type {RichCoreEditor,RichView} from "../src/core.js";
import type {ActionContext} from "../src/actions.js";

const fingerprint=`sha256:${"cd".repeat(32)}`;
const ref=(id:string,kind=1)=>({type:"breditor/note-reference",properties:{"breditor/note-id":id,"breditor/note-kind":kind}});
const run=(text:string,formats:unknown[]=[])=>({kind:"text",text,formats});
const paragraph=(id:string,runs:unknown[])=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:runs});
const note=(id:string,kind:number,body:string)=>({kind:"element",type:"breditor/note",entityId:null,properties:{"breditor/block-id":`note-${id}`,"breditor/note-id":id,"breditor/note-kind":kind},children:[paragraph(`${id}-p`,[run(body)])]});
const notes=(...children:unknown[])=>({kind:"element",type:"breditor/notes",entityId:null,properties:{"breditor/block-id":"breditor-notes"},children});
const root=(children:unknown[])=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children});
const envelope=(children:unknown[])=>({format:"breditor/document",formatVersion:2,schema:{name:"breditor/rich-test",version:1},schemaFingerprint:fingerprint,root:root(children)});
function model(children:unknown[],selection:unknown=null):RichPresentationModel{
 return presentationModel({format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:JSON.stringify(envelope(children)),readOnly:false,selection,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:"100"} as unknown as RichView,"original");
}
const caret=(block:string,offset:number)=>({kind:"text",anchor:{block,offset:String(offset),affinity:"before"},focus:{block,offset:String(offset),affinity:"before"}});
// Body: "A¹ B* C² D¹ E?" — a (footnote), x (endnote), b (footnote), a again, dangling "gone"; "u" is unreferenced.
const doc=[
 paragraph("p",[run("A",[ref("b")]),run(" B"),run("*",[ref("x",2)]),run(" C"),run("c",[ref("a")]),run(" D"),run("d",[ref("b")]),run(" E"),run("e",[ref("gone")])]),
 notes(note("a",1,"Alpha"),note("b",1,"Beta"),note("x",2,"Ex"),note("u",1,"Unused")),
];

describe("rich V6 note numbering",()=>{
 it("numbers each kind in first-reference order, counts stored notes only and lists unreferenced notes",()=>{
  const n=richNoteNumbering(model(doc).root);
  expect([...n.numbers]).toEqual([["b",1],["x",1],["a",2]]);
  expect(n.footnotes.map(node=>node.properties["breditor/note-id"])).toEqual(["b","a"]);
  expect(n.endnotes.map(node=>node.properties["breditor/note-id"])).toEqual(["x"]);
  expect(n.unreferenced.map(node=>node.properties["breditor/note-id"])).toEqual(["u"]);
  expect(n.references.map(r=>[r.id,r.start,r.end])).toEqual([["b",0,1],["x",3,4],["a",6,7],["b",9,10],["gone",12,13]]);
  for(const ok of ["a","0","a-b",`a${"b".repeat(63)}`])expect(isRichNoteId(ok)).toBe(true);
  for(const bad of ["","-a","A","a_b",`a${"b".repeat(64)}`,1])expect(isRichNoteId(bad)).toBe(false);
 });
});

describe("rich V6 note rendering",()=>{
 it("renders markers with derived numbers, ? for a missing note and the notes area with back-links",()=>{
  const surface=document.createElement("div");render(surface,model(doc),{});
  const markers=[...surface.querySelectorAll<HTMLElement>("sup.breditor-note-ref")];
  expect(markers.map(m=>[m.dataset["richNoteRef"],m.querySelector("a")!.dataset["noteNumber"],m.getAttribute("contenteditable")])).toEqual([["b","1","false"],["x","1","false"],["a","2","false"],["b","1","false"],["gone","?","false"]]);
  expect(markers[4]!.querySelector("a")!.hasAttribute("href")).toBe(false);
  expect(markers.filter(m=>m.id).map(m=>m.id)).toEqual(["breditor-noteref-b","breditor-noteref-x","breditor-noteref-a"]);
  // The anchor text stays ordinary text: markers carry no characters.
  expect(surface.querySelector('[data-rich-text="p"],p')!.textContent).toBe("A B* Cc Dd Ee");
  const area=surface.querySelector<HTMLElement>("section[data-rich-notes]")!;
  expect(area.dataset["richBlock"]).toBe("breditor-notes");
  expect([...area.querySelectorAll("ol")].map(ol=>[ol.dataset["richNotesGroup"],ol.getAttribute("role"),[...ol.children].map(li=>(li as HTMLElement).dataset["richNote"])])).toEqual([["footnotes","doc-footnotes",["b","a"]],["endnotes","doc-endnotes",["x"]],["unreferenced",null,["u"]]]);
  const beta=area.querySelector<HTMLElement>('li[data-rich-note="b"]')!;
  expect([beta.id,beta.dataset["richBlock"],beta.querySelectorAll("[role=doc-backlink]").length,beta.querySelector("p")!.textContent]).toEqual(["breditor-note-b","note-b",2,"Beta"]);
  expect([...area.querySelectorAll("[data-rich-notes-heading]")].map(h=>h.textContent)).toEqual(["Footnotes","Endnotes","Unreferenced notes"]);
 });
});

describe("rich V6 note editing aids",()=>{
 it("guards the first Backspace after and Delete before a reference",()=>{
  const back=noteDeletionGuard(model(doc,caret("p",7)),"Backspace")!;
  expect([back.reference.id,back.number,back.selection.anchor.offset,back.selection.focus.offset]).toEqual(["a",2,"6","7"]);
  expect(noteDeletionGuard(model(doc,caret("p",6)),"Delete")!.reference.id).toBe("a");
  expect(noteDeletionGuard(model(doc,caret("p",5)),"Backspace")).toBeUndefined();
  expect(noteDeletionGuard(model(doc,caret("p",13)),"Backspace")!.number).toBeUndefined();
 });
 it("announces notes an edit left unreferenced",()=>{
  const before=model(doc).root as ElementNode;
  const after=model([paragraph("p",[run("A",[ref("b")]),run(" B"),run("*",[ref("x",2)]),run(" C D")]),doc[1]]).root as ElementNode;
  expect(newlyUnreferencedNotes(before,after)).toEqual([{id:"a",number:2}]);
  const ui=resolveRichUi();
  expect(noteUnreferencedMessage(before,after,ui)).toBe("Note 2 is no longer referenced; it is kept under Unreferenced notes.");
  expect(noteUnreferencedMessage(before,before,ui)).toBeUndefined();
  // Removing the note too (removeNote) is not an unreferenced note.
  expect(newlyUnreferencedNotes(before,model([paragraph("p",[run("x")])]).root as ElementNode)).toEqual([]);
 });
 it("offers insert, convert and remove intents on a notes owner only",()=>{
  const core={richLanguageVersion:()=>6,supportsNotes:()=>true} as unknown as RichCoreEditor;
  expect(noteToolbarControls({richLanguageVersion:()=>6} as unknown as RichCoreEditor)).toEqual([]);
  const controls=noteToolbarControls(core,{newId:()=>"n1"}),byId=new Map(controls.map(c=>[c.id,c]));
  let count=0;const context=(m:RichPresentationModel)=>({core,model:m,allocate:(k:string)=>`${k}-${++count}`,stamp:()=>({replica:"1",counter:"1",lamport:"1"})}) as unknown as ActionContext;
  const at=context(model(doc,caret("p",2)));
  expect(byId.get("insert-endnote")!.command(at,undefined,{text:" Body "})).toEqual({kind:"insertNote",data:{block:"p",start:1,end:2,kind:2,id:"n1",body:[{kind:"paragraph",block:"p-1",text:"Body",formatsJson:"[]"}]}});
  // A grapheme already carrying a reference cannot anchor a second note.
  expect(byId.get("insert-footnote")!.enabled(context(model(doc,caret("p",1))))).toBe(false);
  const onRef=context(model(doc,caret("p",4)));
  expect(selectedNote(onRef.model)).toEqual({id:"x",kind:2});
  expect(byId.get("convert-note")!.command(onRef)).toEqual({kind:"convertNote",data:{id:"x",kind:1}});
  expect(byId.get("remove-note")!.command(onRef)).toEqual({kind:"removeNote",data:{id:"x"}});
  // Inside a note body, the controls act on that note.
  expect(selectedNote(model(doc,caret("a-p",1)))).toEqual({id:"a",kind:1});
 });
});

describe("rich V6 footnotes in print",()=>{
 it("copies each footnote to the end of the page of its first reference and undoes it",()=>{
  const surface=document.createElement("div");document.body.append(surface);
  render(surface,model([paragraph("p1",[run("one",[ref("a")])]),paragraph("p2",[run("two",[ref("b")])]),notes(note("a",1,"Alpha"),note("b",1,"Beta"),note("x",2,"Ex"))]),{});
  // jsdom has no layout: give each block a fake height so p2 starts a new page (A4 normal ≈ 935 CSS px).
  const blocks=[...surface.children] as HTMLElement[];let top=0;
  for(const block of blocks){const t=top,h=block.tagName==="SECTION"?40:700;block.getBoundingClientRect=()=>({top:t,bottom:t+h,height:h,left:0,right:0,width:0,x:0,y:t,toJSON(){}}) as DOMRect;top+=h;}
  for(const li of surface.querySelectorAll("li"))(li as HTMLElement).getBoundingClientRect=()=>({top:0,bottom:20,height:20,left:0,right:0,width:0,x:0,y:0,toJSON(){}}) as DOMRect;
  const undo=placeRichPrintFootnotes(surface);
  const asides=[...surface.querySelectorAll<HTMLElement>("aside[data-breditor-print-footnotes]")];
  expect(asides.map(a=>[a.previousElementSibling?.getAttribute("data-rich-block")??a.previousElementSibling?.querySelector("[data-rich-block]")?.getAttribute("data-rich-block"),[...a.querySelectorAll("li")].map(li=>[li.value,li.textContent])])).toEqual([[blocks[0]!.dataset["richBlock"],[[1,"Alpha"]]],[blocks[1]!.dataset["richBlock"],[[2,"Beta"]]]]);
  expect(surface.hasAttribute("data-breditor-print-footnotes-placed")).toBe(true);
  expect(surface.querySelector("[role=doc-footnotes]")!.hasAttribute("data-breditor-print-footnotes-replaced")).toBe(true);
  expect(surface.querySelector("[data-rich-notes-heading=footnotes]")!.hasAttribute("data-breditor-print-footnotes-replaced")).toBe(true);
  expect(asides.every(a=>a.querySelector("[id],[role=doc-backlink]")===null)).toBe(true);
  undo();
  expect([surface.querySelectorAll("aside").length,surface.hasAttribute("data-breditor-print-footnotes-placed")]).toEqual([0,false]);
  surface.remove();
 });
 it("leaves the notes area untouched when no footnote has a body reference",()=>{
  const surface=document.createElement("div");document.body.append(surface);
  const endnote={...note("end",2,""),children:[paragraph("end-p",[run("End note",[ref("nested")])])]};
  render(surface,model([paragraph("p",[run("Body",[ref("end",2)])]),notes(endnote,note("nested",1,"Nested footnote"))]),{});
  const original=surface.innerHTML;
  const unplace=placeRichPrintFootnotes(surface);
  expect(surface.innerHTML).toBe(original);
  expect(surface.hasAttribute("data-breditor-print-footnotes-placed")).toBe(false);
  unplace();
  expect(surface.innerHTML).toBe(original);
  surface.remove();
 });
});

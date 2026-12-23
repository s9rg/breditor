import {randomUuid} from "./random_uuid.js";
// Rich V6 footnotes and endnotes (docs/RICH_LANGUAGE_V6.md slice 18): numbering, live presentation, the
// guarded-deletion key, the unreferenced-note announcement and owner-bound controls. Rust owns the grammar
// (`rich_content/notes.rs`), identities, the commands and history; this module only renders and forms intents.
//
// A reference is the `breditor/note-reference` format on its anchor grapheme. Each maximal run of one note
// identity is one reference; its marker (an empty, non-editable `<sup><a>` whose number is CSS generated
// content) follows the run. Bodies live in the trailing `breditor/notes` container and are ordinary editable
// flow. Numbers are derived, never stored: footnotes and endnotes each count their stored notes in first-reference
// order; a reference whose note is missing shows "?", and a note with no reference is listed apart.
import type {FormatLiteral,RichCoreEditor,RichPoint,RichSelectionPolicy} from "./core.js";
import type {ActionContext,ToolbarControl} from "./actions.js";
import type {RichToolbarField} from "./toolbar_control_view.js";
import type {FlowDraft,RichCommand} from "./commands.js";
import {id,isInlineText,text,type AstNode,type ElementNode,type RichPresentationModel,type TextNode} from "./model.js";
import {graphemeBefore} from "./footnote.js";
import type {RichUiLocale} from "./ui_locale.js";

export const richNoteReferenceFormat="breditor/note-reference";
export const richNoteIdProperty="breditor/note-id";
export const richNoteKindProperty="breditor/note-kind";
export const richNotesKind="breditor/notes";
export const richNoteKind="breditor/note";
/** Note kinds: 1 footnote, 2 endnote (Rust `RichNoteKind`). */
export const richNoteKinds=Object.freeze({footnote:1,endnote:2} as const);
export type RichNoteKindCode=1|2;
export const richNoteIdMaxBytes=64;
export const richNoteRefClass="breditor-note-ref";
export const richNotesClass="breditor-notes";
/** Live element id prefixes (static output uses the export's `fn-note-N` / `fn-endnote-N`). */
export const richNoteIdPrefix="breditor-note-";
export const richNoteRefIdPrefix="breditor-noteref-";

const identity=/^[a-z0-9][a-z0-9-]{0,63}$/;
/** Mirrors Rust `is_valid_note_id`. */
export function isRichNoteId(value:unknown):value is string{return typeof value==="string"&&identity.test(value);}
/** The note identity and kind of one admitted reference literal, or `undefined`. */
export function noteReferenceOf(format:FormatLiteral):{id:string;kind:RichNoteKindCode}|undefined{
 if(format.type!==richNoteReferenceFormat)return undefined;
 const note=format.properties[richNoteIdProperty],kind=format.properties[richNoteKindProperty];
 return isRichNoteId(note)&&(kind===1||kind===2)?{id:note,kind}:undefined;
}
/** The reference literal of note `id` of `kind`. */
export function noteReferenceFormat(note:string,kind:RichNoteKindCode):FormatLiteral{
 if(!isRichNoteId(note))throw new TypeError("A note id is 1-64 characters of [a-z0-9-] starting with a letter or digit");
 return {type:richNoteReferenceFormat,properties:{[richNoteIdProperty]:note,[richNoteKindProperty]:kind}};
}
export const isNotesContainer=(node:ElementNode|undefined):boolean=>node?.type===richNotesKind;
export const isNote=(node:ElementNode|undefined):boolean=>node?.type===richNoteKind;
/** A stored note's identity and kind. */
export function noteOf(node:ElementNode):{id:string;kind:RichNoteKindCode}|undefined{
 if(node.type!==richNoteKind)return undefined;
 const note=node.properties[richNoteIdProperty],kind=node.properties[richNoteKindProperty];
 return isRichNoteId(note)&&(kind===1||kind===2)?{id:note,kind}:undefined;
}
/** The stored notes, in container order. */
export function storedNotes(root:ElementNode):ElementNode[]{
 const container=root.children.find((child):child is ElementNode=>child.kind==="element"&&child.type===richNotesKind);
 return container?container.children.filter((child):child is ElementNode=>child.kind==="element"&&child.type===richNoteKind):[];
}

/** One reference in document order: UTF-16 offsets within its text block. */
export interface RichNoteReference {readonly block:string;readonly start:number;readonly end:number;readonly id:string;readonly kind:RichNoteKindCode}
const runs=(node:ElementNode):TextNode[]=>node.children.filter((child):child is TextNode=>child.kind==="text");
const referenceIn=(run:TextNode)=>{const literal=run.formats.find(format=>format.type===richNoteReferenceFormat);return literal&&noteReferenceOf(literal);};
/** References of one text block; consecutive runs of one note identity are one reference. */
export function blockNoteReferences(node:ElementNode):RichNoteReference[]{
 const out:RichNoteReference[]=[];let offset=0;
 for(const run of runs(node)){
  const reference=referenceIn(run),end=offset+run.text.length,last=out[out.length-1];
  if(reference){if(last&&last.id===reference.id&&last.end===offset)out[out.length-1]={...last,end};else out.push({block:id(node),start:offset,end,...reference});}
  offset=end;
 }
 return out;
}
/** Every reference in document order (body first, then references inside note bodies, in container order). */
export function noteReferences(root:ElementNode):RichNoteReference[]{
 const out:RichNoteReference[]=[];
 const visit=(node:ElementNode):void=>{
  if(node.children.some(child=>child.kind==="text")){out.push(...blockNoteReferences(node));return;}
  for(const child of node.children as readonly AstNode[])if(child.kind==="element")visit(child);
 };
 visit(root);return out;
}

/** Derived numbering of one document (Rust `RichNoteNumbering`). */
export interface RichNoteNumbering {
 /** The number of each referenced stored note, under its own kind. */
 readonly numbers:ReadonlyMap<string,number>;
 /** Stored notes by identity (the first of a repeated identity). */
 readonly notes:ReadonlyMap<string,ElementNode>;
 /** Referenced stored notes of each kind in number order. */
 readonly footnotes:readonly ElementNode[];readonly endnotes:readonly ElementNode[];
 /** Stored notes no reference names, in container order. */
 readonly unreferenced:readonly ElementNode[];
 /** Every reference in document order. */
 readonly references:readonly RichNoteReference[];
}
export function richNoteNumbering(root:ElementNode):RichNoteNumbering{
 const notes=new Map<string,ElementNode>();
 for(const node of storedNotes(root)){const note=noteOf(node);if(note&&!notes.has(note.id))notes.set(note.id,node);}
 const references=noteReferences(root),numbers=new Map<string,number>(),ordered:[ElementNode[],ElementNode[]]=[[],[]];
 for(const reference of references){
  const node=notes.get(reference.id);if(!node||numbers.has(reference.id))continue;
  const list=ordered[noteOf(node)!.kind-1]!;list.push(node);numbers.set(reference.id,list.length);
 }
 const unreferenced=[...notes.values()].filter(node=>!numbers.has(noteOf(node)!.id));
 return {numbers,notes,footnotes:ordered[0],endnotes:ordered[1],unreferenced,references};
}

/** Live marker after a reference's anchor: "?" when its note is missing. */
export function createNoteMarker(document:Document,note:string,kind:RichNoteKindCode,number:number|undefined,occurrence:number,ui:RichUiLocale):HTMLElement{
 const sup=document.createElement("sup");sup.className=richNoteRefClass;sup.setAttribute("contenteditable","false");sup.dataset["richNoteRef"]=note;sup.dataset["noteKind"]=String(kind);
 if(occurrence===1&&number!==undefined)sup.id=`${richNoteRefIdPrefix}${note}`;
 const link=document.createElement("a");link.setAttribute("role","doc-noteref");link.tabIndex=-1;
 const shown=number===undefined?"?":String(number);link.dataset["noteNumber"]=shown;
 if(number===undefined){sup.dataset["noteDangling"]="";link.setAttribute("aria-label",ui.text("noteMissingLabel"));}
 else{link.href=`#${richNoteIdPrefix}${note}`;link.setAttribute("aria-label",ui.text(kind===1?"noteFootnoteLabel":"noteEndnoteLabel",{number:shown}));}
 sup.append(link);return sup;
}
/**
 * The live notes area: one `<section>` carrying the container identity with a footnotes list, an endnotes list and
 * an "Unreferenced notes" list. Each note `<li>` carries its block identity and holds its editable body (rendered by
 * `body`) plus non-editable back-links to each of its references.
 */
export function createNotesElement(document:Document,container:ElementNode,numbering:RichNoteNumbering,body:(note:ElementNode)=>readonly Node[],ui:RichUiLocale):HTMLElement{
 const section=document.createElement("section");section.className=richNotesClass;section.dataset["richBlock"]=id(container);section.dataset["richNotes"]="";
 section.setAttribute("aria-label",ui.text("notesLabel"));
 const counts=new Map<string,number>();for(const r of numbering.references)counts.set(r.id,(counts.get(r.id)??0)+1);
 const group=(name:"footnotes"|"endnotes"|"unreferenced",nodes:readonly ElementNode[],role:string|undefined):void=>{
  if(!nodes.length)return;
  const heading=document.createElement("p");heading.className=`${richNotesClass}-heading`;heading.setAttribute("contenteditable","false");heading.dataset["richNotesHeading"]=name;
  heading.textContent=ui.text(name==="footnotes"?"notesFootnotes":name==="endnotes"?"notesEndnotes":"notesUnreferenced");
  const list=document.createElement("ol");list.dataset["richNotesGroup"]=name;if(role)list.setAttribute("role",role);
  for(const node of nodes){
   const note=noteOf(node)!,number=numbering.numbers.get(note.id),item=document.createElement("li");
   item.dataset["richBlock"]=id(node);item.dataset["richNote"]=note.id;item.dataset["noteNumber"]=number===undefined?"":String(number);
   if(number!==undefined)item.id=`${richNoteIdPrefix}${note.id}`;
   item.append(...body(node));
   const count=counts.get(note.id)??0;
   if(count>0){
    const back=document.createElement("p");back.className=`${richNotesClass}-back`;back.setAttribute("contenteditable","false");
    for(let k=1;k<=count;k++){const link=document.createElement("a");link.href=`#${richNoteRefIdPrefix}${note.id}`;link.setAttribute("role","doc-backlink");link.setAttribute("aria-label",ui.text("noteBackLabel",{number:String(number??"?")}));link.textContent="↩";link.tabIndex=-1;if(k===1)link.dataset["noteBack"]="";back.append(link);}
    item.append(back);
   }
   list.append(item);
  }
  section.append(heading,list);
 };
 group("footnotes",numbering.footnotes,"doc-footnotes");
 group("endnotes",numbering.endnotes,"doc-endnotes");
 group("unreferenced",numbering.unreferenced,undefined);
 return section;
}
/** Live CSS: generated marker numbers and the notes area. */
export const richNoteStyles=`sup.${richNoteRefClass}>a[data-note-number]::before{content:attr(data-note-number)}sup.${richNoteRefClass}{user-select:none;-webkit-user-select:none;line-height:0}sup.${richNoteRefClass}>a{text-decoration:none}sup.${richNoteRefClass}[data-note-dangling]{color:GrayText}`+
 `section.${richNotesClass}{border-top:1px solid #c9d8d2;margin-top:16px;padding-top:4px;font-size:.9em}section.${richNotesClass}>ol{list-style:none;padding-inline-start:0;margin:4px 0}`+
 `section.${richNotesClass}>ol>li{display:grid;grid-template-columns:2.2em 1fr;column-gap:2px}section.${richNotesClass}>ol>li::before{content:attr(data-note-number);grid-row:1/span 99;text-align:end;padding-inline-end:6px;user-select:none;-webkit-user-select:none}`+
 `section.${richNotesClass}>ol>li>*{grid-column:2;margin-block:2px}.${richNotesClass}-heading{font-weight:600;margin:6px 0 2px;user-select:none;-webkit-user-select:none}.${richNotesClass}-back{user-select:none;-webkit-user-select:none}.${richNotesClass}-back>a{text-decoration:none;margin-inline-end:4px}`+
 `section.${richNotesClass}>ol[data-rich-notes-group="unreferenced"]{opacity:.75}`+
 // Print: endnotes stay at the document end; footnotes are placed per page by `placeRichPrintFootnotes`.
 `@media print{section.${richNotesClass} [data-rich-notes-group="unreferenced"],section.${richNotesClass} [data-rich-notes-heading="unreferenced"]{display:none}}`;

/** The reference that contains a caret or ends right at it, or `undefined`. */
export function noteReferenceAt(model:RichPresentationModel,point:RichPoint):RichNoteReference|undefined{
 const node=model.nodes.get(point.block);if(!node)return undefined;
 const at=Number(point.offset),references=blockNoteReferences(node);
 return references.find(r=>r.start<at&&at<r.end)??references.find(r=>r.end===at)??references.find(r=>r.start===at);
}
/**
 * Guarded deletion (as the plain-text footnote extension): with a collapsed caret right after a reference
 * (Backspace) or right before it (Delete), the first key selects the anchor instead of deleting it.
 */
export function noteDeletionGuard(model:RichPresentationModel,key:string):{reference:RichNoteReference;number:number|undefined;selection:{kind:"text";anchor:RichPoint;focus:RichPoint}}|undefined{
 if(key!=="Backspace"&&key!=="Delete")return undefined;
 const s=model.view.selection;if(s?.kind!=="text"||s.anchor.block!==s.focus.block||s.anchor.offset!==s.focus.offset)return undefined;
 const node=model.nodes.get(s.focus.block);if(!node)return undefined;
 const at=Number(s.focus.offset),reference=blockNoteReferences(node).find(r=>key==="Backspace"?r.end===at:r.start===at);
 if(!reference)return undefined;
 return {reference,number:richNoteNumbering(model.root).numbers.get(reference.id),selection:{kind:"text",anchor:{block:reference.block,offset:String(reference.start),affinity:"after"},focus:{block:reference.block,offset:String(reference.end),affinity:"before"}}};
}
/** Notes that had a reference in `before` and have none (but still exist) in `after`. */
export function newlyUnreferencedNotes(before:ElementNode,after:ElementNode):{id:string;number:number}[]{
 if(before===after)return [];
 const old=richNoteNumbering(before);if(!old.numbers.size)return [];
 const now=richNoteNumbering(after);
 return [...old.numbers].filter(([note])=>now.notes.has(note)&&!now.numbers.has(note)).map(([note,number])=>({id:note,number}));
}
/** The polite status message for an edit that left notes unreferenced, or `undefined`. */
export function noteUnreferencedMessage(before:ElementNode,after:ElementNode,ui:RichUiLocale):string|undefined{
 const notes=newlyUnreferencedNotes(before,after);
 if(!notes.length)return undefined;
 return notes.length===1?ui.text("noteUnreferenced",{number:String(notes[0]!.number)}):ui.text("notesUnreferencedCount",{count:String(notes.length)});
}

/** The one grapheme a new note anchors: before a caret, or the last of a same-block selection. */
export function noteAnchorTarget(model:RichPresentationModel):{block:string;start:number;end:number}|undefined{
 const s=model.view.selection;if(s?.kind!=="text"||s.anchor.block!==s.focus.block)return undefined;
 const node=model.nodes.get(s.focus.block);if(!node||!isInlineText(node))return undefined;
 const value=text(node),grapheme=graphemeBefore(value,Math.max(Number(s.anchor.offset),Number(s.focus.offset)));
 if(!grapheme||value.slice(grapheme.start,grapheme.end)==="\n")return undefined;
 if(blockNoteReferences(node).some(r=>r.start<grapheme.end&&r.end>grapheme.start))return undefined;
 return {block:s.focus.block,...grapheme};
}
/** The note the selection is in or at: a reference at the caret, else the note whose body holds the focus. */
export function selectedNote(model:RichPresentationModel):{id:string;kind:RichNoteKindCode}|undefined{
 const s=model.view.selection;if(!s)return undefined;
 if(s.kind==="text"){const r=noteReferenceAt(model,s.focus);if(r)return {id:r.id,kind:richNoteNumbering(model.root).notes.has(r.id)?noteOf(richNoteNumbering(model.root).notes.get(r.id)!)!.kind:r.kind};}
 const start=s.kind==="text"?s.focus.block:s.kind==="node"?s.block:undefined;
 for(let node=start===undefined?undefined:model.nodes.get(start);node;node=model.parents.get(id(node))){const note=noteOf(node);if(note)return note;}
 return undefined;
}
const randomId=()=>`n-${randomUuid().slice(0,8)}`;
export interface RichNoteControlOptions {
 /** Identity of a new note. Default `n-` plus 8 random hex digits. Must satisfy `isRichNoteId`. */
 readonly newId?:()=>string;
}
type NotesOwner={richLanguageVersion?():number;supportsNotes?():boolean};
/** One insert intent's body: a single paragraph holding the typed text. */
function noteBody<P extends RichSelectionPolicy>(c:ActionContext<P>,value:string):readonly FlowDraft[]{
 return [{kind:"paragraph",block:c.allocate("p"),text:value,formatsJson:"[]"}];
}
/**
 * V6 controls, present only on a notes owner: **Footnote** and **Endnote** (a text field; inserts a note anchored
 * on the grapheme before the caret), **Convert note** (footnote ⇄ endnote) and **Remove note** (the note and all
 * its references). Each is one Undo step; the body is then edited in the notes area like any text.
 */
export function noteToolbarControls<P extends RichSelectionPolicy>(core:RichCoreEditor<P>&NotesOwner,options:RichNoteControlOptions={}):readonly ToolbarControl<P>[]{
 if(core.richLanguageVersion?.()!==6||core.supportsNotes?.()!==true)return Object.freeze([]);
 const bound=(c:ActionContext<P>):void=>{if(c.core!==core)throw Error("Note control belongs to a different Rust owner");};
 const newId=options.newId??randomId;
 const field:RichToolbarField={id:"text",label:"Note text",type:"text",maxLength:4096};
 const insert=(kind:RichNoteKindCode)=>(c:ActionContext<P>,_value?:string,fields:Readonly<Record<string,string>>={}):RichCommand=>{
  bound(c);const target=noteAnchorTarget(c.model);if(!target)throw new TypeError("Place the caret after the text the note refers to");
  const note=newId();if(!isRichNoteId(note))throw new TypeError("newId returned an invalid note id");
  return {kind:"insertNote",data:{block:target.block,start:target.start,end:target.end,kind,id:note,body:noteBody(c,(fields["text"]??"").trim())}};
 };
 return Object.freeze([
  {id:"insert-footnote",label:"Footnote",owner:core,fields:Object.freeze([field]),enabled:c=>noteAnchorTarget(c.model)!==undefined,command:insert(1)},
  {id:"insert-endnote",label:"Endnote",owner:core,fields:Object.freeze([field]),enabled:c=>noteAnchorTarget(c.model)!==undefined,command:insert(2)},
  {id:"convert-note",label:"Convert note",owner:core,enabled:c=>{const n=selectedNote(c.model);return n!==undefined&&richNoteNumbering(c.model.root).notes.has(n.id);},
   command:c=>{bound(c);const n=selectedNote(c.model);return n?{kind:"convertNote",data:{id:n.id,kind:n.kind===1?2:1}}:null;}},
  {id:"remove-note",label:"Remove note",owner:core,enabled:c=>selectedNote(c.model)!==undefined,
   command:c=>{bound(c);const n=selectedNote(c.model);return n?{kind:"removeNote",data:{id:n.id}}:null;}},
 ] satisfies ToolbarControl<P>[]);
}

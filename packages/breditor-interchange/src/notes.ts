/**
 * Rich V6 slice 18: footnotes and endnotes (docs/RICH_LANGUAGE_V6.md, "Rich footnotes and endnotes";
 * Rust `rich_content/export/notes.rs`). A reference is the `breditor/note-reference` format on one anchor
 * grapheme; note bodies live in the trailing `breditor/notes` container. Numbers are derived, never stored:
 * each kind counts distinct stored notes in first-reference order (main flow, then note bodies) under the
 * note's own kind; a dangling reference takes no number; adjacent runs of one reference are one reference.
 */
import {element,type Element,type Literal,type Node} from "./wire.js";
import type {Budget} from "./budget.js";

export const noteReferenceFormat="breditor/note-reference";
export const notesKind="breditor/notes",noteKind="breditor/note";
export const noteIdProperty="breditor/note-id",noteKindProperty="breditor/note-kind";
/** The fixed block identity of the notes container. */
export const notesBlockId="breditor-notes";
export type NoteKind=1|2;
export interface NoteReference {readonly id:string;readonly kind:NoteKind}

export function isNoteId(value:unknown):value is string{return typeof value==="string"&&/^[a-z0-9][a-z0-9-]{0,63}$/.test(value);}
export function noteReferenceLiteral(id:string,kind:NoteKind):Literal{return {type:noteReferenceFormat,properties:{[noteIdProperty]:id,[noteKindProperty]:kind}};}
/** A reference literal's admitted identity and kind. */
export function referenceOf(literal:Literal):NoteReference|undefined{
  if(Object.keys(literal.properties).length!==2)return undefined;
  const id=literal.properties[noteIdProperty],kind=literal.properties[noteKindProperty];
  return isNoteId(id)&&(kind===1||kind===2)?{id,kind}:undefined;
}
/** The reference carried by one inline node, if any (an inadmissible literal counts as none). */
export function referenceAt(node:Node|undefined):NoteReference|undefined{
  if(node?.kind!=="text")return undefined;
  const literal=node.formats.find(f=>f.type===noteReferenceFormat);
  return literal?referenceOf(literal):undefined;
}
export const sameReference=(a:NoteReference|undefined,b:NoteReference|undefined)=>a===undefined?b===undefined:b!==undefined&&a.id===b.id&&a.kind===b.kind;
export const hasNoteReference=(node:Node)=>node.kind==="text"&&node.formats.some(f=>f.type===noteReferenceFormat);
/** A run without its reference literal. */
export function withoutReference(node:Node):Node{return node.kind==="text"?{...node,formats:node.formats.filter(f=>f.type!==noteReferenceFormat)}:node;}
export interface StoredNote {readonly id:string;readonly kind:NoteKind;readonly note:Element}
/** The stored notes: identity, kind and body element, in container order. */
export function storedNotes(root:readonly Node[]):StoredNote[]{
  const container=root.find((n):n is Element=>n.kind==="element"&&n.type===notesKind);
  if(!container)return [];
  const out:StoredNote[]=[];
  for(const note of container.children){
    if(note.kind!=="element")continue;
    const id=note.properties[noteIdProperty],kind=note.properties[noteKindProperty];
    if(typeof id==="string"&&(kind===1||kind===2))out.push({id,kind,note});
  }
  return out;
}
function references(nodes:readonly Node[],out:NoteReference[]):void{
  let previous:NoteReference|undefined;
  for(const node of nodes){
    if(node.kind==="text"){const reference=referenceAt(node);if(reference&&!sameReference(previous,reference))out.push(reference);previous=reference;}
    else{previous=undefined;references(node.children,out);}
  }
}
/** Derived numbers and per-note reference counts of one exported root (Rust `RichNotes`). */
export class RichNotes {
  readonly #numbers=new Map<string,[NoteKind,number]>();
  readonly #counts=new Map<string,number>();
  readonly #written=new Map<string,number>();
  readonly #stored=new Map<string,NoteKind>();
  /** Referenced note identities in number order, per kind (index 0 footnotes, 1 endnotes). */
  readonly ordered:[string[],string[]]=[[],[]];
  /** Markdown: footnotes are GFM definitions, so the HTML sections hold endnotes only. */
  skipFootnotes=false;
  static of(root:readonly Node[]):RichNotes|undefined{
    const stored=storedNotes(root),all:NoteReference[]=[];references(root,all);
    if(!all.length&&!stored.length)return undefined;
    const notes=new RichNotes();
    for(const {id,kind} of stored)notes.#stored.set(id,kind);
    for(const {id} of all){
      notes.#counts.set(id,(notes.#counts.get(id)??0)+1);
      // A dangling reference shows "?" and takes no number.
      const kind=notes.#stored.get(id);if(kind===undefined||notes.#numbers.has(id))continue;
      const list=notes.ordered[kind===2?1:0];list.push(id);notes.#numbers.set(id,[kind,list.length]);
    }
    return notes;
  }
  /** The kind and number of a referenced identity. */
  number(id:string):[NoteKind,number]|undefined{return this.#numbers.get(id);}
  /** How many references name `id`. */
  count(id:string):number{return this.#counts.get(id)??0;}
  /** Record one written reference and return its 1-based occurrence. */
  occurrence(id:string):number{const k=(this.#written.get(id)??0)+1;this.#written.set(id,k);return k;}
  /** Stored notes no reference names. */
  unreferenced():number{let n=0;for(const id of this.#stored.keys())if(!this.#numbers.has(id))n++;return n;}
}
/** The fragment identity of note `n` of `kind`, and of its `k`-th reference. */
export const noteAnchor=(kind:number,n:number)=>`fn-${kind===2?"endnote":"note"}-${n}`;
export const referenceAnchor=(kind:number,n:number,k:number)=>`fnref-${kind===2?"endnote":"note"}-${n}${k===1?"":`-${k}`}`;
/** The trailing notes container around `notes` (its block identity is always `breditor-notes`). */
export function richNotesContainer(b:Budget,notes:Element[]):Element{
  const container=element(b,"notes",notes);container.properties["breditor/block-id"]=notesBlockId;return container;
}
/**
 * An imported note body as the note flow admits it: a quote's flow without tables (a table's cell blocks stand in
 * its place, `block-structure`) or contents blocks (`removed-content`); empty paragraphs a dropped back-link left at
 * either end are removed; an empty body is one empty paragraph.
 */
export function richNoteBody(b:Budget,blocks:readonly Element[]):Element[]{
  const out:Element[]=[];
  const add=(block:Element)=>{
    if(block.type==="breditor/table"){b.loss("block-structure");for(const row of block.children)if(row.kind==="element"){
      if(row.type==="breditor/paragraph"){out.push(row);continue;}
      for(const cell of row.children)if(cell.kind==="element")for(const child of cell.children)if(child.kind==="element")add(child);
    }return;}
    if(block.type==="breditor/table-of-contents"||block.type===notesKind){b.loss("removed-content");return;}
    if(block.type==="breditor/document-title"){out.push({...block,type:"breditor/heading",properties:{...block.properties,"breditor/level":1}});return;}
    out.push(block);
  };
  blocks.forEach(add);
  const empty=(block:Element|undefined)=>block?.type==="breditor/paragraph"&&!block.children.length&&Object.keys(block.properties).length===1;
  while(out.length>1&&empty(out.at(-1)))out.pop();
  while(out.length>1&&empty(out[0]))out.shift();
  return out.length?out:[element(b,"paragraph")];
}

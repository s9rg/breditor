/**
 * One global Undo/Redo order across the rooms of a shared multi-root set (docs/MULTIPLE_ROOTS.md, "Shared
 * collaboration"). Each root is an ordinary shared room with selective writer-local history; this journal keeps
 * the client's own chronological order of its committed groups across rooms, like CKEditor's per-user Undo
 * across roots. Peers' groups never enter it. Global Undo reverses this writer's newest group in whichever root
 * owns it; Redo reapplies it. The journal is client state only: nothing here is persisted or replicated.
 */
import {SharedEditorError} from "./core.js";
import type {SharedHistoryProbe,SharedPublication,SharedSelectionPolicy} from "./types.js";

/** The parts of a shared editor core the journal borrows. The core stays owned elsewhere. */
export interface SharedRootHistoryCore {
 subscribe(listener:(event:SharedPublication<SharedSelectionPolicy>)=>void):()=>void;
 historyProbe():SharedHistoryProbe;
 undo(revision?:string):boolean;
 redo(revision?:string):boolean;
}
/** One committed group of this writer: the root that owns it and its engine-owned key. */
export interface SharedRootSetHistoryEntry {readonly root:string;readonly key:string}
export interface SharedRootSetHistoryState {readonly undo:readonly SharedRootSetHistoryEntry[];readonly redo:readonly SharedRootSetHistoryEntry[];readonly roots:readonly string[]}
export interface SharedRootSetHistoryOptions {
 /** Entries kept on each stack (default 1024, at most 65536); the oldest fall off first. */
 readonly maxEntries?:number;
}
const rootId=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
interface Root {readonly core:SharedRootHistoryCore;readonly unsubscribe:()=>void;probe:SharedHistoryProbe}

export class SharedRootSetHistory {
 readonly #roots=new Map<string,Root>();readonly #listeners=new Set<()=>void>();readonly #max:number;
 #undo:SharedRootSetHistoryEntry[]=[];#redo:SharedRootSetHistoryEntry[]=[];#disposed=false;
 constructor(roots:readonly Readonly<{id:string;core:SharedRootHistoryCore}>[]=[],options:SharedRootSetHistoryOptions={}){
  const max=options.maxEntries??1024;if(!Number.isSafeInteger(max)||max<1||max>65536)throw new RangeError("Expected maxEntries between 1 and 65536");this.#max=max;
  for(const root of roots)this.add(root.id,root.core);
 }
 #live():void{if(this.#disposed)throw new SharedEditorError("closed","The root set history is disposed");}
 #emit():void{for(const listener of [...this.#listeners]){try{listener();}catch{/* Listener failures never break the journal. */}}}
 /** Track a root. Its existing history (before it joined the set) is not part of the global order. */
 add(id:string,core:SharedRootHistoryCore):void{
  this.#live();
  if(typeof id!=="string"||!rootId.test(id)||this.#roots.has(id))throw new TypeError("Expected a new root id");
  for(const name of ["subscribe","historyProbe","undo","redo"] as const)if(typeof core?.[name]!=="function")throw new TypeError("Expected a shared editor core");
  const probe=core.historyProbe();
  const unsubscribe=core.subscribe(event=>{if(event.source==="local")this.#observe(id);});
  this.#roots.set(id,{core,unsubscribe,probe});this.#emit();
 }
 /** Stop tracking a root; its entries leave both stacks. The root's own history is untouched. */
 remove(id:string):void{
  this.#live();const root=this.#roots.get(id);if(!root)return;
  root.unsubscribe();this.#roots.delete(id);
  this.#undo=this.#undo.filter(entry=>entry.root!==id);this.#redo=this.#redo.filter(entry=>entry.root!==id);this.#emit();
 }
 /** A local publication in `id`: classify it from the probe as a new group, a join, or an Undo/Redo. */
 #observe(id:string):void{
  const root=this.#roots.get(id);if(!root||this.#disposed)return;
  let next:SharedHistoryProbe;try{next=root.core.historyProbe();}catch{return;}
  const previous=root.probe;root.probe=next;
  if(next.undoTop===previous.undoTop&&next.redoTop===previous.redoTop)return; // joined typing or no history change
  const at=(stack:SharedRootSetHistoryEntry[],key:string|null)=>stack.findIndex(entry=>entry.root===id&&entry.key===key);
  if(previous.undoTop!==null&&next.redoTop===previous.undoTop){
   // An Undo in this root (from the journal, or directly in the root): its entry moves to Redo.
   const index=at(this.#undo,previous.undoTop);
   if(index>=0){const [entry]=this.#undo.splice(index,1);this.#redo.push(entry!);}
  }else if(previous.redoTop!==null&&next.undoTop===previous.redoTop){
   // A Redo in this root: its entry moves back to Undo.
   const index=at(this.#redo,previous.redoTop);
   if(index>=0){const [entry]=this.#redo.splice(index,1);this.#undo.push(entry!);}
  }else if(next.undoTop!==null&&at(this.#undo,next.undoTop)<0){
   // A new group: newest in the global order; a new edit anywhere clears the global Redo.
   this.#undo.push(Object.freeze({root:id,key:next.undoTop}));this.#redo=[];
   if(this.#undo.length>this.#max)this.#undo.splice(0,this.#undo.length-this.#max);
  }
  this.#emit();
 }
 /** Drop entries whose group no longer heads its root's stack (evicted by bounded history, or reordered). */
 #top(stack:"undo"|"redo"):SharedRootSetHistoryEntry|undefined{
  const entries=stack==="undo"?this.#undo:this.#redo;let dropped=false,found:SharedRootSetHistoryEntry|undefined;
  while(entries.length){
   const entry=entries[entries.length-1]!,root=this.#roots.get(entry.root);
   const probe=root?.core.historyProbe();
   if(probe&&(stack==="undo"?probe.undoTop:probe.redoTop)===entry.key){found=entry;break;}
   entries.pop();dropped=true;
  }
  // Subscribers see the pruned journal too.
  if(dropped)this.#emit();
  return found;
 }
 canUndo():boolean{return !this.#disposed&&this.#top("undo")!==undefined;}
 canRedo():boolean{return !this.#disposed&&this.#top("redo")!==undefined;}
 /** Reverse this writer's newest group, in the root that owns it. Returns false when there is none. */
 undo():boolean{
  this.#live();const entry=this.#top("undo");if(!entry)return false;
  const done=this.#roots.get(entry.root)!.core.undo();
  this.#observe(entry.root);return done;
 }
 /** Reapply the most recently undone group, in the root that owns it. */
 redo():boolean{
  this.#live();const entry=this.#top("redo");if(!entry)return false;
  const done=this.#roots.get(entry.root)!.core.redo();
  this.#observe(entry.root);return done;
 }
 state():SharedRootSetHistoryState{return Object.freeze({undo:Object.freeze([...this.#undo]),redo:Object.freeze([...this.#redo]),roots:Object.freeze([...this.#roots.keys()])});}
 subscribe(listener:()=>void):()=>void{this.#listeners.add(listener);return()=>{this.#listeners.delete(listener);};}
 dispose():void{if(this.#disposed)return;this.#disposed=true;for(const root of this.#roots.values())root.unsubscribe();this.#roots.clear();this.#undo=[];this.#redo=[];this.#emit();this.#listeners.clear();}
}

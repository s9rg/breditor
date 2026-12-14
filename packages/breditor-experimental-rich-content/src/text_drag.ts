// Native inline drag-and-drop for the local and shared rich editors, behind one small host port.
// The DOM is presentation only. A drag started from a selection carries the same clipboard flavors
// Copy produces; a drop inside the same editor is planned here and published by the host as ONE
// guarded native change at the planned revision: a single-block source as local `dropText` or a
// shared `replace_text_range` batch, a multi-block source as local `dropGeneralText` or shared
// `drop_general_text`. The browser never mutates the editable DOM: every drop over the surface is prevented.
// Drops from elsewhere go through the host's ordinary paste path; files keep the file path.
import {createRichStyleElement} from "./style_element.js";
import {id,isProse,isText,type ElementNode,type RichPresentationModel} from "./model.js";
import {readTarget} from "./selection.js";
import type {FormatLiteral,RichDocumentSelection,RichPoint,RichSelection} from "./core.js";

export type RichTextDropEffect="move"|"copy";
/** Why an internal drop target is refused. Nothing is published for any of them. */
export type RichTextDropRejection=
 |"read_only"     // the editor is read-only (a copy out of it is still allowed)
 |"source"        // the selection is not a nonempty text range, or a move of a multi-block range that crosses containers on an owner without cross-container moves
 |"inside_source" // the target lies strictly inside the dragged range
 |"not_editable"  // the pointer is not over editable text (an image, a checkbox, outside the surface)
 |"incompatible"; // the target cannot hold the content (formatted text into a code block, several blocks into a caption, code block or summary)
export type RichTextDropSource=Extract<RichSelection,{kind:"text"}>;
export interface RichTextDrop {readonly source:RichTextDropSource;readonly target:RichPoint;readonly effect:RichTextDropEffect}
export type RichTextDropResolution=
 |{readonly kind:"drop";readonly drop:RichTextDrop}
 |{readonly kind:"unchanged"}
 |{readonly kind:"rejected";readonly reason:RichTextDropRejection};
export interface RichTextRun {readonly text:string;readonly formats:readonly FormatLiteral[]}

const ordered=(source:RichTextDropSource):[number,number]=>{const a=Number(source.anchor.offset),f=Number(source.focus.offset);return a<=f?[a,f]:[f,a];};
/** Exact runs (text and formats) of a single-block source range in the presentation model. */
export function richTextDropRuns(model:RichPresentationModel,source:RichTextDropSource):readonly RichTextRun[]{
 const node=model.nodes.get(source.anchor.block);if(!node)return [];
 const [start,end]=ordered(source),runs:RichTextRun[]=[];let offset=0;
 for(const child of node.children){
  if(child.kind!=="text")continue;const from=Math.max(start,offset),to=Math.min(end,offset+child.text.length);
  if(from<to)runs.push({text:child.text.slice(from-offset,to-offset),formats:child.formats});
  offset+=child.text.length;
 }
 return runs;
}
/** UTF-16 [start,end) of every whole mention unit (`@` + label; V6: stored prefix + label) in one text block, as Rust admits them. */
export function richMentionUnits(node:ElementNode):readonly (readonly [number,number])[]{
 const units:[number,number][]=[];let offset=0,stretch:{key:string;start:number;width:number}|null=null;
 const close=(end:number):void=>{if(stretch&&stretch.width>0&&(end-stretch.start)%stretch.width===0)for(let at=stretch.start;at<end;at+=stretch.width)units.push([at,at+stretch.width]);stretch=null;};
 for(const child of node.children){
  if(child.kind!=="text")continue;
  const mention=child.formats.find(format=>format.type==="breditor/mention"),key=mention?JSON.stringify(mention):"";
  if(!stretch||stretch.key!==key){close(offset);if(mention)stretch={key,start:offset,width:String(mention.properties["breditor/mention-prefix"]??"@").length+String(mention.properties["breditor/mention-label"]??"").length};}
  offset+=child.text.length;
 }
 close(offset);return units;
}
const snapOffset=(units:readonly (readonly [number,number])[],at:number,snap:"down"|"up"|"nearest"):number=>{
 const unit=units.find(([start,end])=>start<at&&at<end);if(!unit)return at;
 return snap==="down"?unit[0]:snap==="up"?unit[1]:at-unit[0]<unit[1]-at?unit[0]:unit[1];
};
/** Snap a single-block source range outward so it covers whole mentions; direction is kept. */
export function snapRichTextDropSource(model:RichPresentationModel,source:RichTextDropSource):RichTextDropSource{
 const node=model.nodes.get(source.anchor.block);if(!node||source.anchor.block!==source.focus.block)return source;
 const units=richMentionUnits(node);if(!units.length)return source;
 const a=Number(source.anchor.offset),f=Number(source.focus.offset),forward=a<=f;
 return {kind:"text",anchor:{...source.anchor,offset:String(snapOffset(units,a,forward?"down":"up"))},focus:{...source.focus,offset:String(snapOffset(units,f,forward?"up":"down"))}};
}
/** Snap a drop caret out of a mention to its nearest edge. */
export function snapRichTextDropTarget(model:RichPresentationModel,target:RichPoint):RichPoint{
 const node=model.nodes.get(target.block);if(!node)return target;
 return {block:target.block,offset:String(snapOffset(richMentionUnits(node),Number(target.offset),"nearest")),affinity:"after"};
}
/** Owner capabilities the planner mirrors. */
export interface RichTextDropOptions {
 /** The owner moves multi-block ranges across containers (local `generalTextDropVersion()` or shared
  * `general_text_drop_version()` is `"2"`). Default false: such moves are refused as `source`. */
 readonly crossContainerMoves?:boolean;
}
/** True when a planned drop spans several text blocks (local `dropGeneralText`, shared `drop_general_text`). */
export const isRichMultiBlockTextDrop=(drop:RichTextDrop):boolean=>drop.source.anchor.block!==drop.source.focus.block;
const itemTypes=new Set(["breditor/list-item","breditor/task-item"]);
/**
 * Whether a multi-block range is one the native joined replacement deletes: sibling blocks of one
 * flow, or the leading blocks of sibling list or task items. Other ranges move only on owners with
 * cross-container moves (drop version 2, boundaries trimmed in place); older owners copy them.
 */
function joinedRange(model:RichPresentationModel,from:string,to:string):boolean{
 const a=model.parents.get(from),b=model.parents.get(to);if(!a||!b)return false;
 if(a===b)return true;
 const lead=(item:ElementNode,block:string):boolean=>itemTypes.has(item.type)&&item.children[0]?.kind==="element"&&id(item.children[0])===block;
 if(!lead(a,from)||!lead(b,to))return false;
 const x=model.parents.get(id(a));return x!==undefined&&x===model.parents.get(id(b));
}
/** A multi-block drop splits its target block, so only a paragraph or heading outside a caption can take it. */
const captionOwners=new Set(["breditor/image","breditor/table"]);
const splittable=(model:RichPresentationModel,node:ElementNode):boolean=>isProse(node)&&!captionOwners.has(model.parents.get(id(node))?.type??"");
/**
 * Plan one same-editor drop of `source` at the caret `target`. Rust stays the final authority
 * (grammar, mentions, restricted regions); this mirrors its rules so the drop cursor can say
 * valid/invalid while dragging.
 */
export function resolveRichTextDrop(model:RichPresentationModel,selection:RichSelection|RichDocumentSelection|null,point:RichPoint,effect:RichTextDropEffect,options:RichTextDropOptions={}):RichTextDropResolution{
 if(model.view.readOnly===true)return {kind:"rejected",reason:"read_only"};
 if(selection?.kind!=="text"||(selection.anchor.block===selection.focus.block&&selection.anchor.offset===selection.focus.offset))return {kind:"rejected",reason:"source"};
 if(selection.anchor.block!==selection.focus.block)return resolveMultiBlock(model,selection,point,effect,options.crossContainerMoves===true);
 // Mentions are atomic: the source covers whole mentions and the target rests beside one, as in Rust.
 const source=snapRichTextDropSource(model,selection),target=snapRichTextDropTarget(model,point);
 const from=model.nodes.get(source.anchor.block),into=model.nodes.get(target.block);
 if(!from||!isText(from))return {kind:"rejected",reason:"source"};
 if(!into||!isText(into))return {kind:"rejected",reason:"not_editable"};
 const [start,end]=ordered(source),at=Number(target.offset),same=target.block===source.anchor.block;
 if(same&&at>start&&at<end)return {kind:"rejected",reason:"inside_source"};
 if(effect==="move"&&same&&(at===start||at===end))return {kind:"unchanged"};
 if(code(into)&&!code(from)&&richTextDropRuns(model,source).some(run=>run.formats.length>0))return {kind:"rejected",reason:"incompatible"};
 return {kind:"drop",drop:{source,target:{block:target.block,offset:String(at),affinity:"after"},effect}};
}
/** Multi-block sources: reading order decides "inside", and the native plan merges the open ends. */
function resolveMultiBlock(model:RichPresentationModel,source:RichTextDropSource,point:RichPoint,effect:RichTextDropEffect,crossContainer:boolean):RichTextDropResolution{
 const target=snapRichTextDropTarget(model,point),into=model.nodes.get(target.block);
 const order=(p:RichPoint):[number,number]=>[model.textBlocks.findIndex(node=>id(node)===p.block),Number(p.offset)];
 const before=(x:[number,number],y:[number,number]):boolean=>x[0]<y[0]||(x[0]===y[0]&&x[1]<y[1]);
 const a=order(source.anchor),f=order(source.focus);
 if(a[0]<0||f[0]<0)return {kind:"rejected",reason:"source"};
 if(!into||!isText(into))return {kind:"rejected",reason:"not_editable"};
 const [start,end]=before(f,a)?[f,a]:[a,f],at=order(target);
 if(before(start,at)&&before(at,end))return {kind:"rejected",reason:"inside_source"};
 const edge=(p:[number,number]):boolean=>p[0]===at[0]&&p[1]===at[1];
 if(effect==="move"&&(edge(start)||edge(end)))return {kind:"unchanged"};
 if(effect==="move"&&!crossContainer&&!joinedRange(model,source.anchor.block,source.focus.block))return {kind:"rejected",reason:"source"};
 if(!splittable(model,into))return {kind:"rejected",reason:"incompatible"};
 return {kind:"drop",drop:{source,target:{block:target.block,offset:target.offset,affinity:"after"},effect}};
}
const code=(node:ElementNode):boolean=>node.type==="breditor/code-block";

/** Alt/Option on Apple platforms, Ctrl elsewhere, turns a move into a copy. */
export function richTextDropEffect(event:{altKey:boolean;ctrlKey:boolean},platform=globalThis.navigator?.platform??""):RichTextDropEffect{
 return (/Mac|iPhone|iPad|iPod/.test(platform)?event.altKey:event.ctrlKey)?"copy":"move";
}

interface Located {readonly point:RichPoint;readonly rect:{readonly left:number;readonly top:number;readonly height:number}}
type CaretDocument=Document&{caretPositionFromPoint?(x:number,y:number):{offsetNode:Node;offset:number}|null;caretRangeFromPoint?(x:number,y:number):Range|null};
/**
 * Inside the editable surface and not inside one of its non-editable islands (images, checkboxes, chips).
 * The nearest `contenteditable` ancestor decides, so editable text nested in an island (an image caption's
 * `figcaption contenteditable="true"` inside its `contenteditable="false"` figure) is a target like any text.
 */
const editable=(element:Element|null,surface:HTMLElement):boolean=>{if(!element||!surface.contains(element))return false;const host=element.closest("[contenteditable]");return !host||!surface.contains(host)||host.getAttribute("contenteditable")!=="false";};
/**
 * Map a viewport point to one logical caret through the native caret APIs and the DOM projection.
 * A point over a mention chip snaps to its nearer edge; any other non-editable island is refused.
 */
export function richTextDropPoint(surface:HTMLElement,x:number,y:number):Located|null{
 const d=surface.ownerDocument as CaretDocument;let node:Node|null=null,offset=0;
 const position=d.caretPositionFromPoint?.(x,y);
 if(position){node=position.offsetNode;offset=position.offset;}
 else{const range=d.caretRangeFromPoint?.(x,y);if(range){node=range.startContainer;offset=range.startOffset;}}
 if(!node||!surface.contains(node))return null;
 let element=node.nodeType===1?node as Element:node.parentElement;
 const chip=element?.closest<HTMLElement>("[data-mention-id],[data-inline-math-rendered],[data-rich-xref]");
 if(chip&&surface.contains(chip)&&chip.parentNode){
  const box=chip.getBoundingClientRect(),after=x>box.left+box.width/2;
  node=chip.parentNode;offset=Array.prototype.indexOf.call(node.childNodes,chip)+(after?1:0);element=chip.parentElement;
 }
 const block=element?.closest<HTMLElement>("[data-rich-text]");
 if(!block||!surface.contains(block)||!editable(element,surface))return null;
 const target=readTarget(surface,{startContainer:node,startOffset:offset,endContainer:node,endOffset:offset,collapsed:true} as StaticRange);
 if(!target||target.anchor.block!==block.dataset["richText"])return null;
 return {point:target.anchor,rect:caretRect(node,offset,block)};
}
/** Caret geometry: a collapsed range's rect, else the edge of a neighbouring character, else the block. */
function caretRect(node:Node,offset:number,block:HTMLElement):Located["rect"]{
 const d=node.ownerDocument!,measure=(start:number,end:number,edge:"left"|"right"):Located["rect"]|null=>{
  try{const range=d.createRange();range.setStart(node,start);range.setEnd(node,end);const box=range.getBoundingClientRect?.();if(box&&box.height>0)return {left:edge==="left"?box.left:box.right,top:box.top,height:box.height};}catch{/* outside node bounds */}
  return null;
 };
 const length=node.nodeType===3?(node.textContent?.length??0):node.childNodes.length;
 const found=measure(offset,offset,"left")??(node.nodeType===3&&offset<length?measure(offset,offset+1,"left"):null)??(node.nodeType===3&&offset>0?measure(offset-1,offset,"right"):null);
 if(found)return found;
 const box=block.getBoundingClientRect();return {left:box.left,top:box.top,height:box.height||16};
}

export const richTextDragStyles=`.breditor-text-drop-cursor{position:fixed;z-index:20;width:2px;margin-left:-1px;pointer-events:none;background:var(--breditor-drop-color,#2563eb)}.breditor-text-drop-cursor[data-state="invalid"]{background:var(--breditor-drop-invalid-color,#dc2626)}.breditor-text-drop-cursor[hidden]{display:none}`;

/** Host port: what an editor owner offers native inline drag-and-drop. */
export interface RichTextDragPort {
 /** Rendered editable surface carrying `[data-rich-text]` blocks. */
 readonly surface:HTMLElement;
 /** The drop cursor layer is inserted immediately before this element (normally the status line). */
 readonly anchor:HTMLElement;
 readonly signal:AbortSignal;
 /** Presentation model of the current publication. */
 model():RichPresentationModel;
 /** Drags are refused rather than queued while busy or composing. */
 state():{readonly busy:boolean;readonly composing:boolean};
 /** Write the exact clipboard flavors Copy produces for the current selection; false when it has none. */
 copy(data:DataTransfer):boolean;
 /** Close an open natural-typing group so a drop never merges into typed text. */
 closeTypingGroup():void;
 /** The owner moves multi-block ranges across containers (drop version 2). Default false. */
 crossContainerMoves?():boolean;
 /** Publish one guarded same-editor drop planned at `revision`; throw when the owner refuses it. */
 drop(drop:RichTextDrop,revision:string):void;
 /**
  * A drop from outside this editor: place the caret at `target` and run the ordinary paste path.
  * Return true when the paste changed the document; a move between editors removes the source only then.
  */
 paste(data:DataTransfer,target:RichPoint|RichTextDropGap):boolean|void;
 /** The gap cursor's gap under a pointer, if any (docs/RICH_GAP_CURSOR.md). A drop from outside this editor there
  * pastes at the gap, and dropped files go to the gap; a drag from inside this editor is refused there. */
 gapAt?(x:number,y:number):RichTextDropGap|null;
 /** Publish a same-editor drag of `source` onto `gap` (move or copy into fresh blocks there, one Undo step). Without
  * it a drag from inside this editor is refused at a gap. */
 dropAtGap?(source:Extract<RichSelection,{kind:"text"}>,gap:RichTextDropGap,effect:RichTextDropEffect,revision:string):void;
 /** Paint (or with null, clear) the gap bar as the drop indicator while a drag is over a gap. */
 showGap?(gap:RichTextDropGap|null):void;
 /**
  * Remove exactly `source` after another editor on the page accepted it as a moved drop. Refuse (return false)
  * unless this owner's document is still `documentJson`, the publication the drag started from. Without this
  * method a drag out of this editor is always a copy.
  */
 removeDragSource?(source:RichTextDropSource,documentJson:string):boolean;
 /** The existing file-drop path; `gap` first selects the gap the files were dropped at. */
 files(files:readonly File[],gap?:RichTextDropGap):void;
}
export interface RichTextDrag {readonly cursor:HTMLDivElement;dispose():void}

/** A gap target, as the gap cursor selects it. */
export type RichTextDropGap=Extract<RichSelection,{kind:"gap"}>;
/** The open drag of each mounted editor on this page, keyed by its private drag type. */
interface RichTextDragSession {readonly writable:boolean;remove():boolean}
const dragSessions=new Map<string,RichTextDragSession>();
const dragMark=/^application\/x-breditor-drag-[0-9a-f]{16}$/;

/** Mount native inline drag-and-drop on an owner through its port. Both rich DOM editors call it. */
export function mountRichTextDragPort(port:RichTextDragPort):RichTextDrag{
 const surface=port.surface,d=surface.ownerDocument;
 const layer=d.createElement("div");layer.className="breditor-text-drag";
 const style=createRichStyleElement(d,richTextDragStyles);
 const cursor=d.createElement("div");cursor.className="breditor-text-drop-cursor";cursor.hidden=true;cursor.setAttribute("aria-hidden","true");cursor.setAttribute("inert","");
 layer.append(style,cursor);port.anchor.before(layer);
 // A drag is "internal" only when its DataTransfer carries this mount's private type. A flag would
 // stick when the source node is detached mid-drag and its dragend never reaches the document.
 const mark=`application/x-breditor-drag-${Array.from(crypto.getRandomValues(new Uint8Array(8)),byte=>byte.toString(16).padStart(2,"0")).join("")}`;
 const abort=new AbortController(),signal=abort.signal;
 if(port.signal.aborted)abort.abort();else port.signal.addEventListener("abort",()=>abort.abort(),{once:true,signal});
 const hide=():void=>{port.showGap?.(null);cursor.hidden=true;delete cursor.dataset["state"];delete cursor.dataset["dropRejected"];};
 const show=(located:Located,rejected:RichTextDropRejection|null):void=>{
  cursor.hidden=false;cursor.style.left=`${located.rect.left}px`;cursor.style.top=`${located.rect.top}px`;cursor.style.height=`${located.rect.height}px`;
  cursor.dataset["state"]=rejected?"invalid":"valid";if(rejected)cursor.dataset["dropRejected"]=rejected;else delete cursor.dataset["dropRejected"];
 };
 const internal=(data:DataTransfer):boolean=>[...data.types].includes(mark);
 /** A drag that started in another Breditor editor on this page and can still be moved out of it. */
 const sibling=(data:DataTransfer):RichTextDragSession|undefined=>{for(const type of data.types)if(type!==mark&&dragMark.test(type)){const session=dragSessions.get(type);if(session?.writable)return session;}return undefined;};
 const files=(data:DataTransfer):boolean=>!internal(data)&&[...data.types].includes("Files");
 /** Claim the event with dropEffect "none" so the browser shows its no-drop cursor. */
 const refuse=(event:DragEvent,data:DataTransfer):void=>{event.preventDefault();data.dropEffect="none";};
 /** The gap under the pointer that this drag may drop onto, if any (never while read-only or composing). */
 const gapTarget=(data:DataTransfer,event:DragEvent):RichTextDropGap|null=>{
  if(port.model().view.readOnly===true||port.state().composing||(internal(data)&&!port.dropAtGap))return null;
  return port.gapAt?.(event.clientX,event.clientY)??null;
 };
 /** The dragged range of a same-editor drag: the current nonempty text selection. */
 const dragSource=():Extract<RichSelection,{kind:"text"}>|null=>{
  const s=port.model().view.selection;
  return s?.kind==="text"&&!(s.anchor.block===s.focus.block&&s.anchor.offset===s.focus.offset)?s:null;
 };
 const plan=(event:DragEvent,located:Located|null):RichTextDropResolution=>{
  if(!located)return {kind:"rejected",reason:"not_editable"};
  const model=port.model();return resolveRichTextDrop(model,model.view.selection,located.point,richTextDropEffect(event),{crossContainerMoves:port.crossContainerMoves?.()===true});
 };
 surface.addEventListener("dragstart",event=>{
  const data=event.dataTransfer,state=port.state();
  if(!data||state.busy||state.composing){event.preventDefault();return;}
  // Only a selection drags: images are not draggable, and a drag with nothing to copy (a link under
  // a collapsed caret, say) is refused rather than left to edit the surface natively.
  // The browser's own serialization of the selected DOM is replaced by exactly the Copy flavors.
  try{data.clearData();if(!port.copy(data)){event.preventDefault();return;}data.setData(mark,"1");}catch{event.preventDefault();return;}
  const model=port.model(),readOnly=model.view.readOnly===true,selection=model.view.selection,documentJson=model.view.documentJson;
  data.effectAllowed=readOnly?"copy":"copyMove";
  // Another editor on the page may accept this drag as a move; it asks this editor to remove the source afterwards.
  const remove=port.removeDragSource;
  if(remove&&!readOnly&&selection?.kind==="text"&&typeof documentJson==="string")dragSessions.set(mark,{writable:true,remove:()=>remove(selection,documentJson)});
  else dragSessions.delete(mark);
 },{signal});
 surface.addEventListener("dragover",event=>{
  const data=event.dataTransfer;if(!data)return;
  if(files(data)){event.preventDefault();return;}
  const gap=gapTarget(data,event);
  if(gap&&internal(data)){
   // A same-editor drag onto a gap moves (or copies) the dragged range into fresh blocks there.
   if(!dragSource()){hide();refuse(event,data);return;}
   hide();port.showGap?.(gap);event.preventDefault();data.dropEffect=richTextDropEffect(event);return;
  }
  if(gap){hide();port.showGap?.(gap);event.preventDefault();data.dropEffect=sibling(data)&&richTextDropEffect(event)==="move"?"move":"copy";return;}
  const located=richTextDropPoint(surface,event.clientX,event.clientY);
  if(internal(data)){
   const resolution=plan(event,located);
   if(located)show(located,resolution.kind==="rejected"?resolution.reason:null);else hide();
   if(resolution.kind==="drop"){event.preventDefault();data.dropEffect=resolution.drop.effect;}
   else if(resolution.kind==="unchanged"){event.preventDefault();data.dropEffect="move";}
   else refuse(event,data);
   return;
  }
  if(!located||port.model().view.readOnly===true||port.state().composing){hide();refuse(event,data);return;}
  show(located,null);event.preventDefault();data.dropEffect=sibling(data)&&richTextDropEffect(event)==="move"?"move":"copy";
 },{signal});
 surface.addEventListener("dragleave",event=>{const next=event.relatedTarget as Node|null;if(!next||!surface.contains(next))hide();},{signal});
 surface.addEventListener("drop",event=>{
  hide();const data=event.dataTransfer;if(!data)return;
  // The browser never edits the surface itself; every outcome below goes through the owner.
  event.preventDefault();
  const state=port.state(),gap=state.busy?null:gapTarget(data,event);
  if(files(data)){if(data.files.length)port.files([...data.files],gap??undefined);return;}
  if(state.busy||state.composing)return;
  if(gap&&internal(data)){
   port.closeTypingGroup();const source=dragSource();
   if(source)port.dropAtGap!(source,gap,richTextDropEffect(event),port.model().view.revision);
   return;
  }
  // A drop from outside this editor at a gap pastes there; a move from another editor removes its source as below.
  if(gap){const from=richTextDropEffect(event)==="move"?sibling(data):undefined;if(port.paste(data,gap)===true&&from)from.remove();return;}
  const located=richTextDropPoint(surface,event.clientX,event.clientY);if(!located)return;
  if(internal(data)){
   // Close an open typing group first, then plan against that fresh publication and its revision.
   port.closeTypingGroup();
   const resolution=plan(event,located);
   if(resolution.kind==="drop")port.drop(resolution.drop,port.model().view.revision);
   return;
  }
  if(port.model().view.readOnly===true)return;
  // A move from another editor on the page: paste here first, then that editor removes its source only when
  // its document is unchanged since the drag began. The two owners publish separately (one Undo step each);
  // when the source refuses, the drop stays a copy.
  const from=richTextDropEffect(event)==="move"?sibling(data):undefined;
  const pasted=port.paste(data,located.point);
  if(from&&pasted===true)from.remove();
 },{signal});
 d.addEventListener("dragend",()=>{hide();dragSessions.delete(mark);},{signal,capture:true});
 signal.addEventListener("abort",()=>{layer.remove();dragSessions.delete(mark);},{once:true});
 return {cursor,dispose(){abort.abort();}};
}

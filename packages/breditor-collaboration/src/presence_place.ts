/**
 * Read-only description of where a resolved peer is: what it is doing and under which heading. Reads only the
 * already rendered surface and the peer's resolved selection DTO; it never plans, dispatches or selects.
 */
import type {SharedPeerView} from "./presence.js";
import type {SharedSelectionPolicy} from "./types.js";

/** `editing`: a collapsed caret; `selecting`: a text, node or cell range; `document`: whole-document scope;
 * `here`: a live lease whose position is pending, cleared or genuinely absent. */
export type SharedPresenceActivity="editing"|"selecting"|"document"|"here";
export interface SharedPresencePlace {readonly activity:SharedPresenceActivity;readonly section:string|null}
/** One paint's view of the surface, shared by every peer so headings are collected once per paint. */
export interface SharedPresenceSurface {readonly surface:HTMLElement;readonly headings:readonly HTMLElement[]}
/** Longest heading excerpt carried into chrome, in Unicode scalars. */
export const PRESENCE_SECTION_MAX=80;

/** Quoted attribute-selector value; `CSS.escape` where the platform has it. */
function quote(value:string):string{
 const escape=(globalThis as {CSS?:{escape?:(value:string)=>string}}).CSS?.escape;
 return `"${escape?escape(value):value.replace(/[\\"]/g,"\\$&").replace(/[\n\r\f]/g,c=>`\\${c.charCodeAt(0).toString(16)} `)}"`;
}
const find=(surface:HTMLElement,attribute:string,value:string,prefix=false):HTMLElement|undefined=>
 surface.querySelector<HTMLElement>(`[${attribute}${prefix?"^=":"="}${quote(value)}]`)??undefined;
export function sharedPresenceSurface(surface:HTMLElement):SharedPresenceSurface{
 return {surface,headings:[...surface.querySelectorAll<HTMLElement>(":is(h1,h2,h3,h4,h5,h6)[data-rich-text]")]};
}
function excerpt(text:string):string|null{
 const scalars=[...text.replace(/\s+/g," ").trim()];if(!scalars.length)return null;
 return scalars.length>PRESENCE_SECTION_MAX?`${scalars.slice(0,PRESENCE_SECTION_MAX-1).join("")}…`:scalars.join("");
}
/** Text of the nearest heading at or before `target` in document order, or null before the first heading. */
function section(headings:readonly HTMLElement[],target:HTMLElement|undefined):string|null{
 if(!target)return null;let found:HTMLElement|undefined;
 for(const heading of headings){
  if(heading===target||heading.contains(target)||target.contains(heading)||(heading.compareDocumentPosition(target)&4))found=heading;else break;
 }
 return found?excerpt(found.textContent??""):null;
}
/** Describe one peer. Peers without a live lease have `resolution === null` and are not described. */
export function sharedPresencePlace<P extends SharedSelectionPolicy>(view:SharedPresenceSurface,peer:SharedPeerView<P>):SharedPresencePlace|null{
 const resolution=peer.resolution;if(resolution===null)return null;
 // Held board objects name the board by its title (its caption), else the heading before it.
 if(peer.whiteboard){const board=find(view.surface,"data-rich-block",peer.whiteboard.block);
  if(board)return {activity:"selecting",section:excerpt(board.querySelector("figcaption")?.textContent??"")??section(view.headings,board)};}
 if(resolution.kind!=="resolved"||!resolution.selection)return {activity:"here",section:null};
 const selection=resolution.selection,{surface,headings}=view;
 if(selection.kind==="document")return {activity:"document",section:null};
 if(selection.kind==="text"){
  const collapsed=selection.anchor.block===selection.focus.block&&selection.anchor.offset===selection.focus.offset;
  const block=find(surface,"data-rich-text",selection.focus.block)??find(surface,"data-rich-block",selection.focus.block);
  return {activity:collapsed?"editing":"selecting",section:section(headings,block)};
 }
 if(selection.kind==="node")return {activity:"selecting",section:section(headings,find(surface,"data-rich-block",selection.block))};
 // Peers publish a gap as its nearest atom's node selection; a gap here is never remote.
 if(selection.kind==="gap")return {activity:"editing",section:selection.before===null?null:section(headings,find(surface,"data-rich-block",selection.before))};
 // Cell keys are JSON `[table,row,column]`, so a prefix match finds a cell of the table without parsing keys.
 const table=find(surface,"data-rich-block",selection.anchor.table)??find(surface,"data-rich-cell",`[${JSON.stringify(selection.anchor.table)},`,true);
 return {activity:"selecting",section:section(headings,table)};
}

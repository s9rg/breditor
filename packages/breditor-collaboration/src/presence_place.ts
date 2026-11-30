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
/** Longest heading excerpt carried into chrome, in Unicode scalars. */
export const PRESENCE_SECTION_MAX=80;

const headingSelector=":is(h1,h2,h3,h4,h5,h6)[data-rich-text]";
function byData(surface:HTMLElement,selector:string,key:string,value:string):HTMLElement|undefined{
 for(const node of surface.querySelectorAll<HTMLElement>(selector))if(node.dataset[key]===value)return node;return undefined;
}
function tableElement(surface:HTMLElement,table:string):HTMLElement|undefined{
 const block=byData(surface,"[data-rich-block]","richBlock",table);if(block)return block;
 for(const cell of surface.querySelectorAll<HTMLElement>("[data-rich-cell]")){
  try{const key:unknown=JSON.parse(cell.dataset["richCell"]??"");if(Array.isArray(key)&&key[0]===table)return cell;}catch{/* Not a cell key. */}
 }
 return undefined;
}
function excerpt(text:string):string|null{
 const scalars=[...text.replace(/\s+/g," ").trim()];if(!scalars.length)return null;
 return scalars.length>PRESENCE_SECTION_MAX?`${scalars.slice(0,PRESENCE_SECTION_MAX-1).join("")}…`:scalars.join("");
}
/** Text of the nearest heading at or before `target` in document order, or null before the first heading. */
function section(surface:HTMLElement,target:HTMLElement|undefined):string|null{
 if(!target)return null;let found:HTMLElement|undefined;
 for(const heading of surface.querySelectorAll<HTMLElement>(headingSelector)){
  if(heading===target||heading.contains(target)||target.contains(heading)||(heading.compareDocumentPosition(target)&4))found=heading;else break;
 }
 return found?excerpt(found.textContent??""):null;
}
/** Describe one peer. Peers without a live lease have `resolution === null` and are not described. */
export function sharedPresencePlace<P extends SharedSelectionPolicy>(surface:HTMLElement,peer:SharedPeerView<P>):SharedPresencePlace|null{
 const resolution=peer.resolution;if(resolution===null)return null;
 if(resolution.kind!=="resolved"||!resolution.selection)return {activity:"here",section:null};
 const selection=resolution.selection;
 if(selection.kind==="document")return {activity:"document",section:null};
 if(selection.kind==="text"){
  const collapsed=selection.anchor.block===selection.focus.block&&selection.anchor.offset===selection.focus.offset;
  const block=byData(surface,"[data-rich-text]","richText",selection.focus.block)??byData(surface,"[data-rich-block]","richBlock",selection.focus.block);
  return {activity:collapsed?"editing":"selecting",section:section(surface,block)};
 }
 if(selection.kind==="node")return {activity:"selecting",section:section(surface,byData(surface,"[data-rich-block]","richBlock",selection.block))};
 return {activity:"selecting",section:section(surface,tableElement(surface,selection.anchor.table))};
}

/**
 * Declarative layout of a coordinator's standard toolbar (docs/TOOLBAR_LAYOUT.md).
 *
 * Presentation only: a layout arranges controls the coordinator already admitted. It never adds, removes,
 * rebinds or wraps a control, so every item keeps its widget, Rust-derived state, gating, command path and
 * Undo step. The whole layout is validated before the coordinator touches its host.
 */
import {richStandardControlCategories} from "./toolbar_categories.js";

/** Visual separator between neighbouring items (`"|"` in the string shorthand). */
export interface RichToolbarSeparator {readonly kind:"separator"}
/** Explicit row break (`"-"` in the string shorthand). Not combinable with `groupWhenFull`. */
export interface RichToolbarRowBreak {readonly kind:"break"}
/** Dropdown action group: one button that discloses admitted controls and shows their aggregated state. */
export interface RichToolbarGroup {readonly kind:"group";readonly id:string;readonly label:string;readonly items:readonly string[]}
/** A control id, `"|"`, `"-"`, or a typed separator/break/group object. */
export type RichToolbarLayoutEntry=string|RichToolbarSeparator|RichToolbarRowBreak|RichToolbarGroup;
export interface RichToolbarLayout {
 readonly items:readonly RichToolbarLayoutEntry[];
 /** Opt-in: trailing items that do not fit move into a "Show more items" button. Single row only. */
 readonly groupWhenFull?:boolean;
}
/** Maximum entries (controls, separators, breaks and groups) in one layout. */
export const RICH_TOOLBAR_LAYOUT_MAX_ENTRIES=128;
/** Maximum controls in one dropdown group. */
export const RICH_TOOLBAR_GROUP_MAX_ITEMS=32;

/** @internal Validated, frozen arrangement. Unlisted admitted controls follow the listed items. */
export type RichToolbarPlanItem=
 {readonly kind:"control";readonly id:string}|
 {readonly kind:"separator"}|
 {readonly kind:"group";readonly id:string;readonly label:string;readonly items:readonly string[]};
/** @internal */
export interface RichToolbarPlan {readonly rows:readonly (readonly RichToolbarPlanItem[])[];readonly groupWhenFull:boolean;readonly compact?:RichCompactToolbarPlan}

/**
 * Compact phone toolbar, on by default (docs/TOOLBAR_LAYOUT.md#compact-phone-toolbar). Below `breakpoint` (the toolbar's
 * own width in CSS px, not the viewport or user agent), and only when the flat toolbar's controls do not fit on one
 * row (unless `fit` is false), the `primary` controls stay in one horizontally scrollable row with an Insert group,
 * and every other admitted control moves into a "Show more items" menu grouped as Edit, Format, Table and Tools.
 * Otherwise the toolbar looks like the plain toolbar.
 */
export interface RichCompactToolbarOptions {
 /** Toolbar width in CSS px below which the compact layout may apply (default 600, 1 to 16384). */
 readonly breakpoint?:number;
 /** Control ids kept in the primary row, in this order (default `RICH_COMPACT_TOOLBAR_PRIMARY`, filtered to admitted ids). */
 readonly primary?:readonly string[];
 /**
  * True (the default): below the breakpoint, compact only while the flat toolbar's controls do not fit on one row
  * of the toolbar's width. False: compact whenever the toolbar is narrower than the breakpoint.
  */
 readonly fit?:boolean;
}
/** Default primary row: history, the most used inline formats, link, block style and lists. */
export const RICH_COMPACT_TOOLBAR_PRIMARY:readonly string[]=Object.freeze(["undo","redo","bold","italic","link","paragraph","heading","bullet","numbered"]);
/** Default compact breakpoint (toolbar width in CSS px). */
export const RICH_COMPACT_TOOLBAR_BREAKPOINT=600;
/** Category of the compact overflow; `insert` is a group in the primary row, the others sit in "Show more items". */
export type RichCompactToolbarCategory="insert"|"edit"|"format"|"table"|"tools";
/** @internal Validated compact arrangement: every admitted control is in `primary` or exactly one category. */
export interface RichCompactToolbarPlan {
 readonly breakpoint:number;readonly primary:readonly string[];readonly fit:boolean;
 readonly categories:readonly {readonly id:RichCompactToolbarCategory;readonly items:readonly string[]}[];
}
const COMPACT_ORDER:readonly RichCompactToolbarCategory[]=["insert","edit","format","table","tools"];
/** Standard rich V4 to V6 controls the menu bar does not list, placed by what they do. The rest go to Tools. */
const COMPACT_EXTRA:Readonly<Record<string,RichCompactToolbarCategory>>=Object.freeze(Object.fromEntries(([
 ["insert",["flow-before","paragraph-before","flow-after","paragraph-after","table-of-contents","html-comment","html-block","html-inline","insert-footnote","insert-endnote","media-embed","math","diagram","html-embed","inline-math","whiteboard","merge-field","template-slot"]],
 ["format",["reset-text-color","reset-background-color","reset-text-size","reset-font-family","code-language","untask","task-checked","bullet-style","list-item-value","list-legal","text-language","reset-text-language","text-direction"]],
 ["table",["clear","cell-presentation","table-presentation","table-role"]],
] as const).flatMap(([category,ids])=>ids.map(id=>[id,category]))));

/**
 * Splits admitted control ids (in admission order) into the compact primary row and categories, using the
 * standard menu categories (`richMenuBarDefaults`) and a fixed placement for the other standard V4 to V6 controls;
 * unknown controls go to Tools. Each category keeps admission order; empty ones are dropped.
 * Throws `TypeError` for malformed options and `Error` for unknown or repeated primary ids.
 */
export function planRichCompactToolbar(option:unknown,admitted:readonly string[]):RichCompactToolbarPlan{
 const fields=option===true?{}:typeof option==="object"&&option!==null&&!Array.isArray(option)?ownData(option,["breakpoint","primary","fit"],"compact toolbar"):undefined;
 if(!fields)throw new TypeError("Expected compactToolbar true or an options object");
 const breakpoint=fields["breakpoint"]??RICH_COMPACT_TOOLBAR_BREAKPOINT,fit=fields["fit"]===undefined?true:fields["fit"];
 if(typeof fit!=="boolean")throw new TypeError("Expected boolean compact toolbar fit");
 if(typeof breakpoint!=="number"||!Number.isFinite(breakpoint)||breakpoint<1||breakpoint>16384)throw new TypeError("Expected a compact toolbar breakpoint from 1 to 16384 CSS px");
 const admittedSet=new Set(admitted);let primary:readonly string[];
 if(fields["primary"]===undefined)primary=RICH_COMPACT_TOOLBAR_PRIMARY.filter(id=>admittedSet.has(id));
 else{
  const value=fields["primary"];
  if(!Array.isArray(value)||value.length>RICH_TOOLBAR_GROUP_MAX_ITEMS)throw new TypeError(`Expected 0 to ${RICH_TOOLBAR_GROUP_MAX_ITEMS} compact primary control ids`);
  const ids=value.length?list(value,RICH_TOOLBAR_GROUP_MAX_ITEMS,"compact primary control ids"):[],seen=new Set<string>();
  for(const id of ids){
   if(typeof id!=="string"||!id)throw new TypeError("Expected a nonempty toolbar control id");
   if(!admittedSet.has(id))throw Error(`Toolbar control ${id} is not admitted by this editor`);
   if(seen.has(id))throw Error(`Toolbar control ${id} appears more than once in the compact primary row`);
   seen.add(id);
  }
  primary=ids as string[];
 }
 const inPrimary=new Set(primary),category=new Map<string,RichCompactToolbarCategory>();
 for(const entry of richStandardControlCategories)for(const id of entry.controls)category.set(id,entry.id);
 const buckets=new Map<RichCompactToolbarCategory,string[]>(COMPACT_ORDER.map(id=>[id,[]]));
 for(const id of admitted)if(!inPrimary.has(id))buckets.get(category.get(id)??(Object.hasOwn(COMPACT_EXTRA,id)?COMPACT_EXTRA[id]!:"tools"))!.push(id);
 return Object.freeze({breakpoint,primary:Object.freeze([...primary]),fit,categories:Object.freeze(COMPACT_ORDER.filter(id=>buckets.get(id)!.length).map(id=>Object.freeze({id,items:Object.freeze(buckets.get(id)!)})))});
}

const GROUP_ID=/^[a-z][a-z0-9-]{0,63}$/u;
function ownData(value:object,allowed:readonly string[],what:string):Readonly<Record<string,unknown>>{
 if(Object.getPrototypeOf(value)!==Object.prototype&&Object.getPrototypeOf(value)!==null)throw new TypeError(`Expected a plain ${what} object`);
 const out:Record<string,unknown>={};
 for(const key of Reflect.ownKeys(value)){
  if(typeof key!=="string"||!allowed.includes(key))throw new TypeError(`Unknown ${what} field ${String(key)}`);
  const descriptor=Object.getOwnPropertyDescriptor(value,key);
  if(!descriptor||!("value" in descriptor))throw new TypeError(`Expected a data field ${key} in the ${what}`);
  out[key]=descriptor.value;
 }
 return out;
}
function list(value:unknown,max:number,what:string):readonly unknown[]{
 if(!Array.isArray(value)||value.length===0||value.length>max)throw new TypeError(`Expected 1 to ${max} ${what}`);
 return Array.from({length:value.length},(_,index)=>{const descriptor=Object.getOwnPropertyDescriptor(value,index);if(!descriptor||!("value" in descriptor))throw new TypeError(`Expected dense ${what}`);return descriptor.value as unknown;});
}

/**
 * Validates `layout` against the coordinator's admitted control ids (in admission order).
 * Throws `TypeError` for malformed shapes and `Error` for unknown or repeated controls; never mutates DOM.
 */
export function planRichToolbarLayout(layout:unknown,admitted:readonly string[]):RichToolbarPlan{
 return planToolbarLayout(layout,admitted);
}
/**
 * @internal Plans the coordinator toolbar from its `toolbarLayout` and `compactToolbar` options; undefined keeps the
 * flat toolbar. The compact layout is the default (owner decision 2026-12-23): an omitted `compactToolbar` means
 * `true` (compact below the breakpoint only when the flat controls do not fit on one row), unless the host supplies its own `toolbarLayout`, which then implicitly opts out. `compactToolbar: false`
 * opts out explicitly. Only an explicit `compactToolbar` together with `toolbarLayout` throws.
 */
export function planRichCoordinatorToolbar(layout:unknown,compact:unknown,admitted:readonly string[]):RichToolbarPlan|undefined{
 if(compact===false||(compact===undefined&&layout!==undefined))return layout===undefined?undefined:planToolbarLayout(layout,admitted);
 if(layout!==undefined)throw new TypeError("compactToolbar cannot be combined with toolbarLayout");
 compact??=true;
 if(!admitted.length)return undefined;
 const plan=planRichCompactToolbar(compact,admitted);
 return Object.freeze({rows:Object.freeze([Object.freeze(admitted.map(id=>Object.freeze({kind:"control" as const,id})))]),groupWhenFull:false,compact:plan});
}
function planToolbarLayout(layout:unknown,admitted:readonly string[]):RichToolbarPlan{
 if(typeof layout!=="object"||layout===null||Array.isArray(layout))throw new TypeError("Expected a toolbar layout object");
 const fields=ownData(layout,["items","groupWhenFull"],"toolbar layout");
 if(fields["groupWhenFull"]!==undefined&&typeof fields["groupWhenFull"]!=="boolean")throw new TypeError("Expected boolean groupWhenFull");
 const groupWhenFull=fields["groupWhenFull"]===true,entries=list(fields["items"],RICH_TOOLBAR_LAYOUT_MAX_ENTRIES,"toolbar layout items");
 const admittedSet=new Set(admitted),used=new Set<string>(),groups=new Set<string>();
 const control=(id:unknown):string=>{
  if(typeof id!=="string"||!id)throw new TypeError("Expected a nonempty toolbar control id");
  if(!admittedSet.has(id))throw Error(`Toolbar control ${id} is not admitted by this editor`);
  if(used.has(id))throw Error(`Toolbar control ${id} appears more than once in the toolbar layout`);
  used.add(id);return id;
 };
 const rows:RichToolbarPlanItem[][]=[[]];
 const separator=()=>{const row=rows[rows.length-1]!,last=row[row.length-1];if(!last||last.kind==="separator")throw new TypeError("A toolbar separator must follow an item");row.push(Object.freeze({kind:"separator"}));};
 const rowBreak=()=>{if(groupWhenFull)throw new TypeError("groupWhenFull cannot be combined with explicit row breaks");const row=rows[rows.length-1]!;if(!row.length)throw new TypeError("A toolbar row break must follow an item");if(row[row.length-1]!.kind==="separator")throw new TypeError("A toolbar row cannot end with a separator");rows.push([]);};
 for(const entry of entries){
  if(entry==="|"){separator();continue;}
  if(entry==="-"){rowBreak();continue;}
  if(typeof entry==="string"){rows[rows.length-1]!.push(Object.freeze({kind:"control",id:control(entry)}));continue;}
  if(typeof entry!=="object"||entry===null||Array.isArray(entry))throw new TypeError("Expected a toolbar layout entry");
  const kind=Object.getOwnPropertyDescriptor(entry,"kind")?.value;
  if(kind==="separator"){ownData(entry,["kind"],"toolbar separator");separator();continue;}
  if(kind==="break"){ownData(entry,["kind"],"toolbar row break");rowBreak();continue;}
  if(kind!=="group")throw new TypeError("Expected a toolbar layout entry kind separator, break or group");
  const group=ownData(entry,["kind","id","label","items"],"toolbar group"),id=group["id"],label=group["label"];
  if(typeof id!=="string"||!GROUP_ID.test(id))throw new TypeError("Expected a lowercase toolbar group id");
  if(groups.has(id)||admittedSet.has(id))throw Error(`Toolbar group id ${id} is not unique`);
  if(typeof label!=="string"||!label.trim()||label.length>256)throw new TypeError("Expected a nonempty bounded toolbar group label");
  groups.add(id);
  const items=Object.freeze(list(group["items"],RICH_TOOLBAR_GROUP_MAX_ITEMS,"toolbar group items").map(control));
  rows[rows.length-1]!.push(Object.freeze({kind:"group",id,label,items}));
 }
 const last=rows[rows.length-1]!;
 if(!last.length)throw new TypeError("A toolbar layout cannot end with a row break");
 if(last[last.length-1]!.kind==="separator")throw new TypeError("A toolbar row cannot end with a separator");
 const rest=admitted.filter(id=>!used.has(id));
 if(rest.length){last.push(Object.freeze({kind:"separator"}));for(const id of rest)last.push(Object.freeze({kind:"control",id:control(id)}));}
 return Object.freeze({rows:Object.freeze(rows.map(row=>Object.freeze(row))),groupWhenFull});
}

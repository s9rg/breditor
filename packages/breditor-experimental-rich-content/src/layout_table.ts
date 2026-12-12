// Rich V6 slice 5: layout and nested tables (docs/RICH_LANGUAGE_V6.md).
import type {ActionContext} from "./actions.js";
import type {RichSelectionPolicy} from "./core.js";
import type {RichToolbarField,RichToolbarReading} from "./toolbar_control_view.js";

/** The closed table roles: a data table (the default) or a layout table (no header cells, `role="presentation"`). */
export const richTableRoles=Object.freeze(["data","layout"] as const);
export type RichTableRole=(typeof richTableRoles)[number];
/** `setTableRole` intent. */
export interface RichTableRoleIntent {readonly role:RichTableRole}
/** How many tables may enclose one another: a table inside a table cell, no deeper. */
export const richTableNestingLimit=2;
/** Stored code of a layout table's `breditor/table-role`. */
export const richLayoutTableRoleCode=2;

/** Validate a `setTableRole` intent. */
export function encodeTableRoleIntent(input:unknown):RichTableRoleIntent{
 if(!input||typeof input!=="object"||Array.isArray(input))throw new TypeError("Table role intent must be an object");
 const keys=Object.keys(input),role=(input as Record<string,unknown>)["role"];
 if(keys.length!==1||keys[0]!=="role"||typeof role!=="string"||!(richTableRoles as readonly string[]).includes(role))throw new TypeError("Table role must be data or layout");
 return Object.freeze({role:role as RichTableRole});
}
/** The native role of the covered table, or `null` when no table is covered. */
export function parseTableRoleState(value:string):RichTableRole|null{
 if(value==="")return null;
 if(!(richTableRoles as readonly string[]).includes(value))throw new TypeError("Invalid native table role state");
 return value as RichTableRole;
}
/** Editor styles: a layout table's grid shows as dashed guides while editing (output has none). */
export const richLayoutTableStyles="[data-breditor-rich] table[data-rich-table-role=layout],[data-breditor-rich] table[data-rich-table-role=layout] :is(td,th){border-style:dashed;}";

interface RoleReader {supportsLayoutTables?():boolean;tableRoleState?():RichTableRole|null}
const roleField:RichToolbarField=Object.freeze({id:"role",label:"Role",type:"select" as const,options:Object.freeze([{value:"data",label:"Data table"},{value:"layout",label:"Layout table"}])});
/**
 * Toolbar adapter **Table role**: one native `setTableRole` over the selection's table coverage, one Undo
 * step. Layout also turns every header cell into a data cell. The reading is the native state.
 */
export function tableRoleToolbarControls<P extends RichSelectionPolicy>(core:RoleReader&object){
 if(core.supportsLayoutTables?.()!==true||typeof core.tableRoleState!=="function")return [];
 const state=()=>core.tableRoleState!();
 return [{
  id:"table-role",label:"Table role",fields:Object.freeze([roleField]),mixedHint:"A layout table arranges content; assistive technology does not read it as a data table, and it has no header cells.",
  read:():RichToolbarReading=>{const role=state();return role===null?{kind:"unavailable"}:{kind:"uniform",values:{role}};},
  enabled:()=>state()!==null,
  command(c:ActionContext<P>,_value?:string,fields:Readonly<Record<string,string>>={}){
   if(c.core!==core)throw Error("Table role control belongs to a different Rust owner");
   const role=fields["role"];if(!role)return null;
   return {kind:"setTableRole" as const,data:encodeTableRoleIntent({role})};
  },
 }];
}

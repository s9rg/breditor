// Rich V6 slice 5: layout and nested tables (docs/RICH_LANGUAGE_V6.md).
import {property,type Element} from "./wire.js";

/** Stored role code of a layout table (`breditor/table-role`); 1 or absent is a data table. */
export const layoutTableRole=2;
/** How many tables may enclose one another (a table inside a table cell, no deeper). */
export const tableNestingLimit=2;

/** Whether `table` stores the V6 layout role. */
export function isLayoutTable(table:Element):boolean {
  return property(table,"table-role")===layoutTableRole;
}

/** Whether an HTML table element declares itself presentational (`role="presentation"`/`"none"`, or the Breditor marker). */
export function declaresLayoutTable(element:{getAttribute(name:string):string|null}):boolean {
  const role=element.getAttribute("role")?.trim().toLowerCase();
  return role==="presentation"||role==="none"||element.getAttribute("data-breditor-table-role")==="layout";
}

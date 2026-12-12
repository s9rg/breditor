// Rich V6 slice 4: HTML import of table and cell presentation (parser side; DOCX entries never load it).
import type {Budget} from "./budget.js";
import {attribute,type HtmlElement} from "./html_tree.js";
import {rgb} from "./html_style.js";
import {code,field,paletteToken} from "./table_presentation.js";

/** CSS names a V6 owner's table import interprets on each element (structural conversion reads them). */
export function presentationCssNames(tag:string):readonly string[]{
  return tag==="td"||tag==="th"?["vertical-align","background-color","padding"]:tag==="table"?["background-color","border","caption-side"]:tag==="caption"?["caption-side"]:[];
}
/**
 * Whether a declaration on a General HTML carrier (`td` or `table`) is table presentation's: a value presentation maps
 * exactly. Anything it would only approximate stays General HTML's, so an owner with both keeps it exactly.
 */
export function presentationOwnsCss(element:string,property:string,value:string):boolean{
  const v=value.trim().toLowerCase().replace(/\s+/gu," ");
  if(element==="td")return property==="vertical-align"?["top","middle","bottom","center","initial","inherit"].includes(v):property==="padding"?v==="2px 4px"||v==="8px 12px":property==="background-color";
  if(element==="table")return property==="border"?["none","0","0px","1px solid #c8ccd0","2px solid #24292f"].includes(v):property==="background-color"||property==="caption-side";
  return false;
}
export const presentationAttributeNames=(tag:string):readonly string[]=>tag==="td"||tag==="th"?["valign","bgcolor"]:tag==="table"?["bgcolor"]:[];
const lengths=(value:string)=>{const parts=value.split(/\s+/);const px=parts.map(p=>/^(\d+(?:\.\d+)?)(px|pt)?$/.exec(p)).map(m=>m?Number(m[1])*(m[2]==="pt"?4/3:1):NaN);return parts.length>=1&&parts.length<=4&&px.every(Number.isFinite)?px:null;};
function color(raw:string|undefined,b:Budget):string|undefined{
  if(raw===undefined)return undefined;const value=raw.trim().toLowerCase();if(value==="transparent")return undefined;
  const n=rgb(value);if(n===null){b.loss("unsupported-style");return undefined;}
  return paletteToken(n,b);
}
/**
 * A cell's stored presentation from its CSS and legacy `valign`/`bgcolor` (CSS wins). Exact
 * exported values round-trip; a fill maps to the nearest palette token and anything but an exact
 * token, white or none reports `table-cell-style` (as an unsupported vertical placement does); a
 * padding other than an exported one is approximated (`style-approximation`); malformed values
 * report `unsupported-style`.
 */
export function importCellPresentation(css:ReadonlyMap<string,string>,node:HtmlElement,b:Budget):Record<string,number>{
  const valign=(css.get("vertical-align")??attribute(node,"valign"))?.trim().toLowerCase();
  let vertical:string|undefined;
  if(valign==="middle"||valign==="bottom")vertical=valign;else if(valign==="center"){vertical="middle";}else if(valign!==undefined&&valign!=="top"&&valign!=="initial"&&valign!=="inherit")b.loss("table-cell-style");
  const fill=color(css.get("background-color")??attribute(node,"bgcolor"),b);
  let padding:string|undefined;const rawPadding=css.get("padding")?.trim().toLowerCase();
  if(rawPadding!==undefined){
    const px=lengths(rawPadding);
    if(px===null)b.loss("unsupported-style");
    else{
      const average=px.reduce((x,y)=>x+y,0)/px.length;padding=average<4?"compact":average>=7?"relaxed":undefined;
      if(!(rawPadding==="2px 4px"&&padding==="compact")&&!(rawPadding==="8px 12px"&&padding==="relaxed"))b.loss("style-approximation");
    }
  }
  return {...code(field("verticalAlign"),vertical),...code(field("fill"),fill),...code(field("padding"),padding)};
}
/** A table's stored presentation from its CSS (and `bgcolor`), plus the caption's `caption-side`. */
export function importTablePresentation(css:ReadonlyMap<string,string>,node:HtmlElement,b:Budget,captionCss:ReadonlyMap<string,string>|undefined,widthFull:boolean):Record<string,number>{
  // Only a kept caption has a side: on a captionless table `caption-side` draws nothing.
  const side=captionCss===undefined?undefined:(captionCss.get("caption-side")??css.get("caption-side"))?.trim().toLowerCase();
  let caption:string|undefined;if(side==="top")caption="top";else if(side!==undefined&&side!=="bottom")b.loss("unsupported-style");
  const rawBorder=css.get("border")?.trim().toLowerCase();let border:string|undefined;
  if(rawBorder!==undefined){
    if(rawBorder==="none"||rawBorder==="0"||rawBorder==="0px")border="none";
    else if(rawBorder==="1px solid #c8ccd0")border="light";
    else if(rawBorder==="2px solid #24292f")border="strong";
    else{const width=lengths(rawBorder.split(/\s+/).find(p=>/^\d/.test(p))??"1px")?.[0]??1;border=width>=2?"strong":undefined;b.loss("style-approximation");}
  }
  const background=color(css.get("background-color")??attribute(node,"bgcolor"),b);
  return {...code(field("captionSide"),caption),...code(field("border"),border),...code(field("background"),background),...code(field("width"),widthFull?"full":undefined)};
}

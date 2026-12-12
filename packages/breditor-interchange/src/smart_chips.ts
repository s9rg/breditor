import {attribute,type HtmlElement} from "./html_tree.js";
/**
 * Google Docs smart chips on the clipboard: an inline element whose `data-rich-links` attribute holds a JSON
 * object with a `type` (`date`, `dropdown`, `first-party-link` for a file chip, `person`, and others such as
 * `place` or `event`). Breditor has no chip entities, so import keeps each chip's visible text (the date as Docs
 * displays it, the selected dropdown value, the file title), keeps a file chip's surrounding link, turns a person
 * chip with an email into a `mailto:` link under the host link policy, and reports one `smart-chip` notice per chip
 * for what is lost: the date value and format, the dropdown's options, the file's type, the person's identity.
 */
export interface SmartChip {readonly type:string;readonly email?:string}
const email=/^[^\s@<>"'()\\,;:]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
export const smartChipAttribute="data-rich-links";
export function smartChipOf(node:HtmlElement):SmartChip|undefined {
  if(node.tagName!=="span"&&node.tagName!=="a")return undefined;
  const raw=attribute(node,smartChipAttribute);
  if(raw===undefined)return undefined;
  let value:unknown;
  try{value=JSON.parse(raw);}catch{return undefined;}
  if(!value||typeof value!=="object"||Array.isArray(value))return undefined;
  const type=(value as Record<string,unknown>)["type"];
  if(typeof type!=="string"||!/^[a-z][a-z0-9-]{0,63}$/.test(type))return undefined;
  const address=(value as Record<string,unknown>)["per_e"];
  return type==="person"&&typeof address==="string"&&address.length<=254&&email.test(address)?{type,email:address}:{type};
}

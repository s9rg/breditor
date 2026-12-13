// Rich V6 slice 6: image layout (docs/RICH_LANGUAGE_V6.md).
import {property,type Element} from "./wire.js";

/** The closed image layouts, in stored-code order (1 block, the default; 2 wrap-start; 3 wrap-end; 4 inline). */
export const imageLayouts=Object.freeze(["block","wrap-start","wrap-end","inline"] as const);
export type ImageLayout=(typeof imageLayouts)[number];

/** The stored layout of an image (absent or out of range is block). */
export function imageLayoutOf(image:Element):ImageLayout {
  const code=property(image,"image-layout");
  return typeof code==="number"&&Number.isInteger(code)&&code>=1&&code<=4?imageLayouts[code-1]!:"block";
}
/** The figure declarations an exported layout writes (Rust `html.rs` `image`, byte-identical). Email clients
 * lack logical floats, so `email` output floats to the physical side its direction names as start or end. */
export function imageLayoutDeclarations(image:Element,email?:"ltr"|"rtl"):string[] {
  const physical=(start:boolean)=>{const side=start===(email!=="rtl")?"left":"right";return [`float:${side}`,`margin-${side==="left"?"right":"left"}:16px`];};
  switch(imageLayoutOf(image)){
    case "wrap-start":return email?physical(true):["float:inline-start","margin-inline-end:16px"];
    case "wrap-end":return email?physical(false):["float:inline-end","margin-inline-start:16px"];
    case "inline":return ["display:inline-block"];
    default:return [];
  }
}
/** The layout an imported figure or image declares through CSS: a start or end float wraps, and an inline block in
 * its own `style` attribute is inline (a stylesheet `display` is often a reset, never a layout choice). Physical
 * `left`/`right` map by the element's direction (`rtl` swaps them). */
export function importedImageLayout(css:ReadonlyMap<string,string>,rtl=false,ownStyle?:string):ImageLayout|undefined {
  const float=css.get("float")?.trim().toLowerCase(),display=ownStyle===undefined?undefined:ownDisplay(ownStyle);
  if(float==="inline-start"||float===(rtl?"right":"left"))return "wrap-start";
  if(float==="inline-end"||float===(rtl?"left":"right"))return "wrap-end";
  if(display==="inline-block")return "inline";
  return undefined;
}
function ownDisplay(style:string):string|undefined{
  let value:string|undefined;
  for(const declaration of style.split(";")){const colon=declaration.indexOf(":");if(colon>=0&&declaration.slice(0,colon).trim().toLowerCase()==="display")value=declaration.slice(colon+1).replace(/!important/iu,"").trim().toLowerCase();}
  return value;
}
/** The declarations a floated or inline-block image or figure consumes on import. */
export const imageLayoutCssNames:readonly string[]=Object.freeze(["float","display","margin-inline-start","margin-inline-end","margin-left","margin-right","vertical-align"]);
/** The stored code of a layout (`undefined` for the default block layout). */
export function imageLayoutCode(layout:ImageLayout):number|undefined {
  return layout==="block"?undefined:imageLayouts.indexOf(layout)+1;
}

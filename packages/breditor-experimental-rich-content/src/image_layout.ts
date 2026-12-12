// Rich V6 slice 6: image layout (docs/RICH_LANGUAGE_V6.md).
import type {ActionContext} from "./actions.js";
import type {RichSelectionPolicy} from "./core.js";
import {property,selectedImage,type ElementNode,type RichPresentationModel} from "./model.js";
import type {RichToolbarField,RichToolbarReading} from "./toolbar_control_view.js";

/** The closed image layouts, in stored-code order: 1 block (the default), 2 wrap-start, 3 wrap-end, 4 inline. */
export const richImageLayouts=Object.freeze(["block","wrap-start","wrap-end","inline"] as const);
export type RichImageLayout=(typeof richImageLayouts)[number];
/** `setImageLayout` intent: one image identity and its layout. */
export interface RichImageLayoutIntent {readonly image:string;readonly layout:RichImageLayout}
/** Native AST property of `breditor/image` (Rust `image_layout.rs`). */
export const richImageLayoutProperty="breditor/image-layout";
/** The default narrow breakpoint (CSS px) below which wrapped and inline images show as blocks. */
export const richImageLayoutDefaultBreakpoint=480;

/** The stored layout of an image node (absent or out of range is block). */
export function imageLayoutOf(node:ElementNode):RichImageLayout{
 const code=property(node,"image-layout");
 return typeof code==="number"&&Number.isInteger(code)&&code>=1&&code<=4?richImageLayouts[code-1]!:"block";
}
/** Validate a `setImageLayout` intent (Rust admission stays authoritative). */
export function encodeImageLayoutIntent(input:unknown):RichImageLayoutIntent{
 if(!input||typeof input!=="object"||Array.isArray(input)||![Object.prototype,null].includes(Object.getPrototypeOf(input)))throw new TypeError("Image layout intent must be a plain object");
 const keys=Object.keys(input).sort(),record=input as Record<string,unknown>,image=record["image"],layout=record["layout"];
 if(keys.length!==2||keys[0]!=="image"||keys[1]!=="layout")throw new TypeError("Image layout intent has exactly image and layout fields");
 if(typeof image!=="string")throw new TypeError("Image layout target must be an image identity string");
 if(typeof layout!=="string"||!(richImageLayouts as readonly string[]).includes(layout))throw new TypeError("Image layout must be block, wrap-start, wrap-end or inline");
 return Object.freeze({image,layout:layout as RichImageLayout});
}
/** Mark one rendered image figure with its layout (`data-rich-image-layout`; block writes nothing). */
export function applyImageLayout(figure:HTMLElement,node:ElementNode):void{
 const layout=imageLayoutOf(node);
 if(layout==="block")figure.removeAttribute("data-rich-image-layout");else figure.dataset["richImageLayout"]=layout;
}
/**
 * Image layout styles: a wrapped figure floats to the start or end edge of the flow (direction-aware
 * through logical `inline-start`/`inline-end`), an inline figure is an inline block. Below
 * `breakpoint` CSS pixels of viewport width every layout falls back to block. `scope` selects the
 * rendered surface (the live editor by default).
 */
export function richImageLayoutStylesFor(breakpoint=richImageLayoutDefaultBreakpoint,scope="[data-breditor-rich]"):string{
 if(!Number.isInteger(breakpoint)||breakpoint<0||breakpoint>10000)throw new RangeError("imageLayoutBreakpoint must be an integer from 0 to 10000 CSS pixels");
 const figure=(layout:string)=>`${scope} figure[data-rich-image-layout="${layout}"]`;
 const rules=[
  `${figure("wrap-start")}{float:inline-start;margin-inline-end:16px;max-inline-size:50%}`,
  `${figure("wrap-end")}{float:inline-end;margin-inline-start:16px;max-inline-size:50%}`,
  `${figure("inline")}{display:inline-block;vertical-align:top;max-inline-size:100%}`,
 ].join("");
 const fallback=`${figure("wrap-start")},${figure("wrap-end")},${figure("inline")}{float:none;display:block;margin-inline:0;max-inline-size:none}`;
 return breakpoint===0?rules:`${rules}@media (max-width:${breakpoint-0.02}px){${fallback}}`;
}
/** The live editor's image layout styles at the default breakpoint. */
export const richImageLayoutStyles=richImageLayoutStylesFor();

interface LayoutReader {supportsImageLayout?():boolean}
/** The **Image layout** control's one select field (shared by the local and shared toolbars). */
export const richImageLayoutField:RichToolbarField=Object.freeze({id:"layout",label:"Layout",type:"select" as const,options:Object.freeze([
 {value:"block",label:"On its own line"},{value:"wrap-start",label:"Wrap text, image at start"},{value:"wrap-end",label:"Wrap text, image at end"},{value:"inline",label:"Inline"},
])});
/** DOM-free reading of the selected image's layout. */
export function readImageLayout(model:RichPresentationModel):RichToolbarReading{
 const node=selectedImage(model);return node?{kind:"uniform",values:{layout:imageLayoutOf(node)}}:{kind:"unavailable"};
}
/**
 * Toolbar adapter **Image layout** on the selected image (the image node, or a caret in its
 * caption): one native `setImageLayout`, one Undo step. Wrapped images float to the start or end
 * edge so following text flows beside them; narrow screens show every image as a block.
 */
export function imageLayoutToolbarControls<P extends RichSelectionPolicy>(core:LayoutReader&object){
 if(core.supportsImageLayout?.()!==true)return [];
 return [{
  id:"image-layout",label:"Image layout",fields:Object.freeze([richImageLayoutField]),mixedHint:"Wrapped images let the following text flow beside them; on narrow screens every image shows on its own line.",
  read:(c:ActionContext<P>):RichToolbarReading=>readImageLayout(c.model),
  enabled:(c:ActionContext<P>)=>selectedImage(c.model)!==undefined,
  command(c:ActionContext<P>,_value?:string,fields:Readonly<Record<string,string>>={}){
   if(c.core!==core)throw Error("Image layout control belongs to a different Rust owner");
   const node=selectedImage(c.model),layout=fields["layout"];if(!node||!layout)return null;
   if(layout===imageLayoutOf(node))return null;
   return {kind:"setImageLayout" as const,data:encodeImageLayoutIntent({image:String(property(node,"image-id")),layout})};
  },
 }];
}

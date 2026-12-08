/** Rich V6 explicit per-run text direction (docs/RICH_LANGUAGE_V6.md slice 7): recipe, intent and control. */
import type {FormatLiteral,RichInlineFormatState,RichInlineFormatStateRead,RichSelectionFormatStateRead,RichSelectionPolicy} from "./core.js";
import type {ActionContext} from "./actions.js";
import type {RichToolbarField,RichToolbarReading} from "./toolbar_control_view.js";

/** Native V6 format kind and its single required integer property (Rust `text_direction.rs`). */
export const richTextDirectionFormat="breditor/text-direction";
export const richTextDirectionProperty="breditor/direction";
export type RichTextDirection="ltr"|"rtl";
/**
 * Inert presentation recipe: `<span class="breditor-text-direction" dir="ltr|rtl">`. It declares itself inner to
 * the language recipe (`after`), so it renders inside a language span and its explicit `dir` wins over the derived one.
 */
export const richTextDirectionRecipeV6=Object.freeze({formatKind:richTextDirectionFormat,element:"span" as const,classes:Object.freeze(["breditor-text-direction"]),after:Object.freeze(["breditor/text-language"]),attributes:Object.freeze({kind:"safeTextDirectionV1" as const,propertyName:richTextDirectionProperty})});

/** The stored direction of one admitted `breditor/text-direction` literal. */
export function textDirectionOf(format:FormatLiteral):RichTextDirection|undefined{
 const value=format.type===richTextDirectionFormat?format.properties[richTextDirectionProperty]:undefined;
 return value===1?"ltr":value===2?"rtl":undefined;
}
/** Snapshot only primitive intent before JSON; Rust admits the token again. */
export function encodeTextDirectionIntent(input:unknown):{direction:RichTextDirection|null}{
 if(!input||typeof input!=="object"||Array.isArray(input)||![Object.prototype,null].includes(Object.getPrototypeOf(input)))throw new TypeError("Expected plain text direction intent");
 const keys=Reflect.ownKeys(input);
 if(keys.length!==1||keys[0]!=="direction")throw new TypeError("Text direction intent has exactly one direction field");
 const direction=(input as Record<string,unknown>)["direction"];
 if(direction!==null&&direction!=="ltr"&&direction!=="rtl")throw new TypeError("Text direction must be \"ltr\", \"rtl\" or null");
 return {direction};
}

interface DirectionReader {
 richLanguageVersion?():1|2|3|4|5|6;supportsTextDirection?():boolean;
 inlineFormatState(kind:string):RichInlineFormatStateRead;
 supportsSelectionFormatting?():boolean;selectionFormatState?(kind:string):RichSelectionFormatStateRead;
}
export interface TextDirectionControl {
 readonly id:string;readonly label:string;readonly fields:readonly RichToolbarField[];readonly mixedHint:string;
 read():RichToolbarReading;
 /** Intent only; the native owner applies it to its own selection in one history group. */
 direction(fields:Readonly<Record<string,string>>):{direction:RichTextDirection|null}|null;
}
/**
 * Owner-bound DOM-free V6 control **Run direction**: Inherit (clear, so the language decides), Left to right or
 * Right to left. The state read is the native selection/caret format state of `breditor/text-direction`.
 */
export function textDirectionControl(core:DirectionReader):TextDirectionControl{
 if(core.richLanguageVersion?.()!==6||core.supportsTextDirection?.()!==true)throw Error("Use an explicitly selected matching rich V6 owner");
 const native=core.supportsSelectionFormatting?.()===true&&typeof core.selectionFormatState==="function";
 const state=():RichInlineFormatState=>(native?core.selectionFormatState!(richTextDirectionFormat):core.inlineFormatState(richTextDirectionFormat)).state;
 const field:RichToolbarField={id:"value",label:"Run direction",type:"select",options:[{value:"inherit",label:"Inherit"},{value:"ltr",label:"Left to right"},{value:"rtl",label:"Right to left"}]};
 return Object.freeze({id:"text-direction",label:"Run direction",fields:Object.freeze([field]),
  mixedHint:"Mixed directions: choosing one sets it on every selected character; Inherit clears it.",
  read():RichToolbarReading{const s=state();return s.kind==="uniform"?{kind:s.kind,values:{value:textDirectionOf(s.format)??"inherit"}}:s.kind==="unset"?{kind:"uniform",values:{value:"inherit"}}:{kind:s.kind};},
  direction(fields:Readonly<Record<string,string>>):{direction:RichTextDirection|null}|null{
   const value=fields["value"];if(!value)return null;
   if(value==="inherit")return {direction:null};
   if(value!=="ltr"&&value!=="rtl")throw new TypeError("Unknown run direction");
   return {direction:value};
  }});
}
/** Toolbar adapter: one native `setTextDirection` command, bound to the owner it was built for. */
export function textDirectionToolbarControls<P extends RichSelectionPolicy>(core:DirectionReader&object){
 if(core.supportsTextDirection?.()!==true)return [];
 const spec=textDirectionControl(core);
 return [{id:spec.id,label:spec.label,fields:spec.fields,mixedHint:spec.mixedHint,
  read:()=>spec.read(),
  enabled:(c:ActionContext<P>)=>Boolean(c.model.view.selection)&&spec.read().kind!=="unavailable",
  command(c:ActionContext<P>,_value?:string,fields:Readonly<Record<string,string>>={}){
   if(c.core!==core)throw Error("Run direction control belongs to a different Rust owner");
   const intent=spec.direction(fields);return intent?{kind:"setTextDirection" as const,data:intent}:null;
  }}];
}

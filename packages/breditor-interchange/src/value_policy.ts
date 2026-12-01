/**
 * Host font/size/color policy applied to foreign imports (docs/FONT_AND_COLOR_POLICY.md).
 *
 * The policy object is the validated `StandardInlineValuePolicyV1` from `@breditor/experimental-rich-content`
 * (`createStandardInlineValuePolicyV1`), whose Rust original is authoritative. This package keeps no runtime
 * dependency on it: the policy is accepted structurally, checked once, and every answer it gives is checked
 * again before it enters a native literal. CSS parsing here only produces candidate schema values; the policy
 * decides whether each is kept, adjusted (`style-approximation`) or rejected (`unsupported-style`).
 */
import type {InterchangeColorSyntax,InterchangeValueKind,InterchangeValuePolicy} from "./types.js";
export type {InterchangeColorSyntax,InterchangeValueKind,InterchangeValuePolicy};
/** Validate the option once; anything else is a host programming error. */
export function checkValuePolicy(value:unknown):InterchangeValuePolicy|undefined {
  if(value===undefined)return undefined;
  const v=value as Partial<InterchangeValuePolicy>|null;
  if(!v||typeof v!=="object"||v.format!=="breditor/standard-inline-value-policy"||v.formatVersion!==1||typeof v.admit!=="function"||typeof v.matchFontFamily!=="function"||typeof v.colorSyntaxes!=="function")
    throw new TypeError("valuePolicy must be a StandardInlineValuePolicyV1 from createStandardInlineValuePolicyV1");
  return v as InterchangeValuePolicy;
}
const domain:Readonly<Record<InterchangeValueKind,readonly [number,number]>>={"text-color":[0,0xffffff],"background-color":[0,0xffffff],"text-size":[8,96],"font-family":[1,4]};
const presetValues:Readonly<Record<string,number>>={system:1,sans:2,serif:3,mono:4};
/**
 * Admit one candidate schema value. Returns the value to store, or `null` when the format must be dropped;
 * reports `style-approximation` for an adjusted value and `unsupported-style` for a rejected one.
 */
export function admitValue(policy:InterchangeValuePolicy,kind:InterchangeValueKind,value:number,loss:(code:"style-approximation"|"unsupported-style")=>void):number|null {
  const result=policy.admit(kind,Number.isFinite(value)?Math.max(-1e9,Math.min(1e9,Math.round(value))):-1);
  const [low,high]=domain[kind];
  if(result?.kind==="rejected"){loss("unsupported-style");return null;}
  if((result?.kind!=="kept"&&result?.kind!=="adjusted")||!Number.isInteger(result.value)||result.value<low||result.value>high)throw new TypeError("valuePolicy returned an invalid admission");
  if(result.kind==="adjusted")loss("style-approximation");
  return result.value;
}
/** Policy font match as a schema integer, or `null`; validates the policy's answer. */
export function matchFont(policy:InterchangeValuePolicy,names:readonly string[]):{family:number;first:boolean}|null {
  const match=policy.matchFontFamily(names);
  if(match===null)return null;
  const family=presetValues[match?.preset as string];
  if(family===undefined||typeof match.first!=="boolean")throw new TypeError("valuePolicy returned an invalid font match");
  return {family,first:match.first};
}

// --- CSS candidates (inert strings; nothing here is evaluated) ------------------------------
/** The documented named-color subset. Others (and `currentcolor`, system colors) are unsupported. */
export const cssNamedColors:Readonly<Record<string,number>>=Object.freeze({black:0,white:0xffffff,red:0xff0000,green:0x008000,blue:0x0000ff,yellow:0xffff00,gray:0x808080,grey:0x808080,silver:0xc0c0c0,maroon:0x800000,purple:0x800080,fuchsia:0xff00ff,magenta:0xff00ff,lime:0x00ff00,olive:0x808000,navy:0x000080,teal:0x008080,aqua:0x00ffff,cyan:0x00ffff,orange:0xffa500});
export interface CssColor {readonly syntax:InterchangeColorSyntax;readonly rgb:number;readonly opaque:boolean}
const number=String.raw`[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?`;
const component=new RegExp(`^(${number})(%?)$`);
const hue=new RegExp(`^(${number})(deg|turn|rad|grad)?$`);
function alphaOf(token:string|undefined):number|null {
  if(token===undefined)return 1;
  const m=component.exec(token);if(!m)return null;
  const a=Number(m[1])/(m[2]?100:1);return Number.isFinite(a)?Math.min(1,Math.max(0,a)):null;
}
/** Split `f(a, b, c / d)` or `f(a b c / d)` into exactly three channels and an optional alpha. */
function args(value:string,names:readonly string[]):{channels:string[];alpha:string|undefined;legacy:boolean}|null {
  const m=/^([a-z]+)\(([^()]*)\)$/.exec(value);if(!m||!names.includes(m[1]!))return null;
  const body=m[2]!.trim();
  if(body.includes(",")){
    const parts=body.split(",").map(s=>s.trim());if(parts.some(s=>!s||/\s/.test(s)))return null;
    if(parts.length===3)return {channels:parts,alpha:undefined,legacy:true};
    if(parts.length===4)return {channels:parts.slice(0,3),alpha:parts[3],legacy:true};
    return null;
  }
  const [main,alpha,...rest]=body.split("/").map(s=>s.trim());
  if(rest.length||main===undefined||alpha==="")return null;
  const channels=main.split(/\s+/).filter(Boolean);
  return channels.length===3?{channels,alpha,legacy:false}:null;
}
const channel=(token:string)=>{const m=component.exec(token);if(!m)return NaN;const n=Number(m[1])*(m[2]?2.55:1);return Number.isFinite(n)?Math.min(255,Math.max(0,n)):NaN;};
/** Parse one CSS color value (already lowercased and trimmed) into RGB24 plus its syntax. */
export function cssColor(value:string):CssColor|null {
  if(Object.hasOwn(cssNamedColors,value))return {syntax:"named",rgb:cssNamedColors[value]!,opaque:true};
  const hex=/^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/.exec(value)?.[1];
  if(hex){
    const full=hex.length<=4?hex.split("").map(c=>c+c).join(""):hex;
    return {syntax:"hex",rgb:Number.parseInt(full.slice(0,6),16),opaque:full.length===6||full.slice(6)==="ff"};
  }
  const rgb=args(value,["rgb","rgba"]);
  if(rgb){
    // Channels must all be numbers or all percentages.
    const percent=rgb.channels.map(c=>c.endsWith("%"));if(percent.some(p=>p!==percent[0]))return null;
    const c=rgb.channels.map(channel),a=alphaOf(rgb.alpha);
    if(c.some(Number.isNaN)||a===null)return null;
    return {syntax:"rgb",rgb:Math.round(c[0]!)*65536+Math.round(c[1]!)*256+Math.round(c[2]!),opaque:a===1};
  }
  const hsl=args(value,["hsl","hsla"]);
  if(hsl){
    const h=hue.exec(hsl.channels[0]!),s=component.exec(hsl.channels[1]!),l=component.exec(hsl.channels[2]!),a=alphaOf(hsl.alpha);
    // Legacy comma syntax requires percentages; only the modern space syntax allows plain numbers.
    if(!h||!s||!l||a===null||hsl.legacy&&(!s[2]||!l[2]))return null;
    const unit=h[2]??"deg",turns=Number(h[1])/({deg:360,turn:1,rad:2*Math.PI,grad:400}[unit]!);
    const sat=Math.min(1,Math.max(0,Number(s[1])/100)),light=Math.min(1,Math.max(0,Number(l[1])/100));
    if(![turns,sat,light].every(Number.isFinite))return null;
    const degrees=((turns%1)+1)%1*360,f=(n:number)=>{const k=(n+degrees/30)%12;return light-sat*Math.min(light,1-light)*Math.max(-1,Math.min(k-3,9-k,1));};
    const byte=(n:number)=>Math.round(f(n)*255);
    return {syntax:"hsl",rgb:byte(0)*65536+byte(8)*256+byte(4),opaque:a===1};
  }
  return null;
}
const length=new RegExp(`^(${number})(px|pt)$`);
/** `font-size` in CSS pixels from a `px`/`pt` length; keywords, relative units, functions and negatives are null. */
export function cssPixels(value:string):number|null {
  const m=length.exec(value);if(!m)return null;
  const n=Number(m[1])*(m[2]==="pt"?4/3:1);
  return Number.isFinite(n)&&n>=0?n:Number.isNaN(n)||n<0?null:Number.MAX_VALUE;
}
/** Unquoted `font-family` names, or null when any entry is not a plain quoted string or identifier sequence. */
export function cssFontNames(value:string):string[]|null {
  const names:string[]=[];
  for(const raw of value.split(",")){
    const item=raw.trim();
    const quoted=/^"([^"\\]*)"$|^'([^'\\]*)'$/.exec(item);
    if(quoted){const name=(quoted[1]??quoted[2]!).trim();if(!name)return null;names.push(name);continue;}
    if(!/^-?[a-z_][a-z0-9_-]*(?:\s+-?[a-z0-9_][a-z0-9_-]*)*$/i.test(item))return null;
    names.push(item.replace(/\s+/g," "));
  }
  return names.length&&names.length<=64?names:null;
}

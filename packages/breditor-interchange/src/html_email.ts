/**
 * Email HTML vocabulary shared by the inline-style exporter and the importer.
 *
 * Every presentation the email exporter adds without a native meaning is a fixed, library-owned
 * declaration prefix chosen from this closed table. The importer removes exactly these prefixes
 * (and the fixed table attributes) inside a recognized email content root before ordinary
 * conversion, so the remaining semantic declarations re-import as they would from `exportHtml`.
 */
import {bytes,fail} from "./budget.js";
import {escapeAttribute,escapeText} from "./safe_url.js";
import type {HtmlPageMetadata} from "./html_page.js";
import type {ImportedAsset} from "./types.js";

/** Marker attribute and its closed values. */
export const emailMarker="data-breditor-email";
export const emailMarkerValues=Object.freeze({content:"content",wrapper:"wrapper",preheader:"preheader"} as const);
export const emailLimits=Object.freeze({preheaderBytes:512,minWidth:320,maxWidth:1200});

const font="font-family:Arial,Helvetica,sans-serif";
const monospace="font-family:Consolas,'Courier New',monospace";
const muted="color:#57606a",rule="#d0d7de",panel="background-color:#f6f8fa";
const headingSizes=[32,26,22,18,16,14] as const;
// A fluid cell wraps long words instead of widening its column. On a narrow screen its padding and text
// shrink with the viewport (`clamp` of `vw`) down to 2 px and 12 px, reaching the ordinary 6 px 8px and the
// inherited 16 px at a 600 px viewport and up; a client without `clamp` keeps the earlier `padding` and 16 px.
const wrap="word-break:break-word;overflow-wrap:anywhere;padding:clamp(2px,1vw,6px) clamp(2px,1vw,8px);font-size:clamp(12px,3.4vw,16px)";
const cell=`border:1px solid ${rule};padding:6px 8px;vertical-align:top;text-align:left`;
// A layout table's cell (V6 slice 5): the same box without the grid line, since a layout table draws no grid.
const layoutCell="padding:6px 8px;vertical-align:top;text-align:left";

/**
 * Per-tag decoration prefixes. Index 0 is the default; `p` index 1 is the compact paragraph used
 * inside list items, table cells and captions; `ul` index 1 is the task list without markers; `td`
 * indexes 2 and 3 are the cells of a layout table (see `emailCellVariant`).
 */
export const emailDecoration:Readonly<Record<string,readonly string[]>>=Object.freeze({
  div:[`${font};font-size:16px;line-height:1.5;color:#1f2328`],
  p:["margin:0 0 16px","margin:0"],
  ...Object.fromEntries(headingSizes.map((size,i)=>[`h${i+1}`,[`margin:0 0 12px;font-size:${size}px;line-height:1.25;font-weight:bold`]])),
  blockquote:[`margin:0 0 16px;padding:0 0 0 12px;border-left:4px solid ${rule};${muted}`],
  details:["margin:0 0 16px"],
  summary:["font-weight:bold"],
  pre:[`margin:0 0 16px;padding:12px;${panel};${monospace};font-size:14px;line-height:1.45`],
  code:[`padding:1px 4px;${panel};${monospace};font-size:90%`],
  hr:[`border:0;border-top:1px solid ${rule};margin:16px 0;height:0`],
  ul:["margin:0 0 16px;padding:0 0 0 28px","margin:0 0 16px;padding:0 0 0 4px;list-style-type:none"],
  ol:["margin:0 0 16px;padding:0 0 0 28px"],
  li:["margin:0 0 4px"],
  input:["margin:0 6px 0 0"],
  figure:["margin:0 0 16px"],
  img:["display:block;max-width:100%;height:auto;border:0"],
  figcaption:[`margin:8px 0 0;font-size:14px;${muted}`],
  table:["border-collapse:collapse;margin:0 0 16px"],
  caption:[`padding:6px 0;font-size:14px;${muted}`],
  // Index 1: a cell of a fluid table, which also wraps long words instead of widening the column.
  // Index 2 and 3: the same two for a layout table's cell, without the grid line.
  td:[cell,`${cell};${wrap}`,layoutCell,`${layoutCell};${wrap}`],
  th:[`${cell};font-weight:bold;${panel}`,`${cell};font-weight:bold;${panel};${wrap}`],
  a:["color:#0969da;text-decoration:underline"],
});
/**
 * Fluid tables. A table whose authored column widths add up to more than the content column (and every
 * table nested in one) is written with `table-layout:fixed` at `width:100%` up to its authored total, its
 * `<col>` widths repeated as CSS percentages of that total, and wrapping cells, so it shrinks to a phone
 * column instead of making the whole message scroll sideways. The pixel `<col width>` attributes stay:
 * Outlook's Word engine, which ignores `max-width` and `table-layout`, reads them inside its fixed-width
 * MSO column. The importer removes exactly this form (see `emailFluidColumnStyle`).
 */
export const emailFluidTableDecoration=`${emailDecoration["table"]![0]};width:100%;table-layout:fixed`;
/** The fluid table's own `style`: fixed decoration, the authored total as `max-width`, then semantic declarations. */
export function emailFluidTableStyle(total:number,semantic:readonly string[]=[]):string {
  return [emailFluidTableDecoration,`max-width:${total}px`,...semantic].join(";");
}
/** One `<col>`'s CSS width in a fluid table: its share of the authored total, at most four decimals. */
export function emailFluidColumnStyle(width:number,total:number):string {
  return `width:${Number((width*100/total).toFixed(4))}%`;
}
/** Content column width of a preset (or of the default 600 px preset when there is none): the
 * preset width less the content cell's 24 px padding on both sides. Wider tables are written fluid. */
export function emailColumnWidth(preset?:ResolvedEmailPreset):number {return (preset?.width??600)-48;}
/** The `td` decoration index of a cell: fluid cells wrap long words, layout-table cells draw no grid line. */
export function emailCellVariant(fluid:boolean,layout:boolean):number {return (layout?2:0)+(fluid?1:0);}
/**
 * The `style` of an email `<img>`. An image with a known size also repeats its `width` attribute as CSS
 * pixels: Apple Mail ignores the attribute and draws a small image at its intrinsic size. `max-width:100%`
 * still shrinks a wide image to a phone column, and `height:auto` keeps its aspect ratio. The importer
 * removes exactly this form when the width equals the `width` attribute (see `html_email_import.ts`).
 */
export function emailImageStyle(width?:number):string {
  const decoration=emailDecoration["img"]![0]!;
  return width===undefined?decoration:`${decoration};width:${width}px`;
}
/** Fixed legacy data-table attributes for clients that ignore CSS borders. */
export const emailTableAttributes=Object.freeze([["border","1"],["cellpadding","6"],["cellspacing","0"]] as const);
export const emailPreheaderStyle="display:none;max-height:0;overflow:hidden;mso-hide:all";
/**
 * Written in the head of every email page. The exported colors assume a light page; without this, Apple Mail
 * in dark mode lightens the text (an explicit color included) but keeps highlight backgrounds, so highlighted
 * text turns unreadable. It ignores the same declaration as an inline style, so a fragment cannot carry it.
 */
export const emailColorScheme='<meta name="color-scheme" content="light">';
export const emailViewport='<meta name="viewport" content="width=device-width, initial-scale=1">';

/** The `style` value for one decorated element: decoration first, then semantic declarations. */
export function emailStyle(tag:string,semantic:readonly string[]=[],variant=0):string {
  const decoration=emailDecoration[tag]?.[variant];if(decoration===undefined)fail("native-admission");
  return [decoration,...semantic].join(";");
}

/** Optional centered email layout around the content root: a column up to `width` that shrinks on narrow screens. */
export interface EmailHtmlPreset {
  /** Maximum content column width in CSS pixels, 320–1200. Default 600. */
  readonly width?:number;
  /** Page background as `#rrggbb`. Default `#f4f4f5`. */
  readonly background?:string;
  /** Content column background as `#rrggbb`. Default `#ffffff`. */
  readonly contentBackground?:string;
  /** Hidden inbox preview text, at most 512 bytes of UTF-8. */
  readonly preheader?:string;
}
/** `exportEmailHtml` options. `preset` requires `page`; both are validated before native reads. */
export interface EmailHtmlOptions {
  /** Same explicit image publication policy as `exportHtml`. */
  readonly exportImage?:(asset:ImportedAsset)=>string|undefined;
  /** Complete page metadata. Without it the result is the content root fragment. */
  readonly page?:HtmlPageMetadata;
  /** Centered fixed-width layout, preheader and backgrounds around the content root. */
  readonly preset?:EmailHtmlPreset;
  /** Rich V6 slice 17: keep stored General HTML elements and attributes (default `false`: they are removed with
   * `html-feature`, since mail clients rewrite or strip unknown markup). */
  readonly generalHtml?:boolean;
}
/** A validated preset with defaults applied; `importHtmlPage` returns this for an exact preset page. */
export interface ResolvedEmailPreset {
  readonly width:number;readonly background:string;readonly contentBackground:string;readonly preheader?:string;
}
const presetFields=new Set(["width","background","contentBackground","preheader"]);
const hexColor=/^#[0-9a-f]{6}$/;
export function emailColor(value:unknown):string|undefined {
  if(typeof value!=="string")return undefined;const lower=value.toLowerCase();return hexColor.test(lower)?lower:undefined;
}
export function emailWidth(value:unknown):number|undefined {
  return typeof value==="number"&&Number.isInteger(value)&&value>=emailLimits.minWidth&&value<=emailLimits.maxWidth?value:undefined;
}
export function emailPreheader(value:unknown):string {
  if(typeof value!=="string"||value.includes("\u0000"))fail("unsupported-content");
  if(value.length>emailLimits.preheaderBytes||bytes(value)>emailLimits.preheaderBytes)fail("resource-limit");
  return value;
}
export function resolveEmailPreset(preset:EmailHtmlPreset):ResolvedEmailPreset {
  if(!preset||typeof preset!=="object"||Array.isArray(preset)||Object.keys(preset).some(name=>!presetFields.has(name)))fail("unsupported-content");
  const width=preset.width===undefined?600:emailWidth(preset.width),background=preset.background===undefined?"#f4f4f5":emailColor(preset.background);
  const contentBackground=preset.contentBackground===undefined?"#ffffff":emailColor(preset.contentBackground);
  if(width===undefined||background===undefined||contentBackground===undefined)fail("unsupported-content");
  const preheader=preset.preheader===undefined?undefined:emailPreheader(preset.preheader);
  return Object.freeze({width,background,contentBackground,...(preheader===undefined?{}:{preheader})});
}
/**
 * Content root around the converted body. A page direction is repeated as the root's `dir`, because
 * many clients drop the `<html>` element and its attributes; the importer accepts it only when it
 * equals the page's own `dir`.
 */
export function emailContent(body:string,direction?:"ltr"|"rtl"|"auto"):string {
  return `<div ${emailMarker}="${emailMarkerValues.content}" style="${emailStyle("div")}"${direction===undefined?"":` dir="${direction}"`}>${body}</div>`;
}
export function emailBodyStyle(preset:ResolvedEmailPreset):string {return `margin:0;padding:0;background-color:${preset.background}`;}

/**
 * Attributes of the four layout elements the exact email import removes. The content column is fluid
 * (`width:100%` up to the preset width) so it shrinks on narrow screens; Outlook's Word engine ignores
 * `max-width`, so `emailGhostTable` fixes its width inside MSO conditional comments around the column.
 */
export function emailLayoutAttributes(preset:ResolvedEmailPreset,align:"left"|"right") {
  const {width,background,contentBackground}=preset;
  const table=(color:string,style:string)=>({role:"presentation",width:"100%",cellpadding:"0",cellspacing:"0",border:"0",bgcolor:color,style});
  return {
    wrapper:{[emailMarker]:emailMarkerValues.wrapper,...table(background,`background-color:${background}`)},
    outerCell:{align:"center",style:"padding:24px 12px"},
    contentTable:table(contentBackground,`width:100%;max-width:${width}px;background-color:${contentBackground}`),
    contentCell:{style:`padding:24px;text-align:${align}`},
  };
}
/** The data of the two MSO conditional comments that give Outlook a fixed-width column around the fluid one. */
export function emailGhostTable(width:number):readonly [string,string] {
  return [`[if mso]><table role="presentation" width="${width}" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]`,"[if mso]></td></tr></table><![endif]"];
}

function layoutAttributes(attributes:Readonly<Record<string,string>>):string {
  return Object.entries(attributes).map(([name,value])=>` ${name}="${escapeAttribute(value)}"`).join("");
}

/** Preheader and the two presentation tables around the content root. `align` follows the page direction. */
export function emailLayout(preset:ResolvedEmailPreset,content:string,align:"left"|"right"):string {
  const {preheader}=preset,{wrapper,outerCell,contentTable,contentCell}=emailLayoutAttributes(preset,align);
  const hidden=preheader===undefined?"":`<div ${emailMarker}="${emailMarkerValues.preheader}" style="${emailPreheaderStyle}">${escapeText(preheader)}</div>`;
  const [open,close]=emailGhostTable(preset.width);
  return hidden+`<table${layoutAttributes(wrapper)}><tr><td${layoutAttributes(outerCell)}><!--${open}-->`+
    `<table${layoutAttributes(contentTable)}><tr><td${layoutAttributes(contentCell)}>${content}</td></tr></table><!--${close}--></td></tr></table>`;
}

/**
 * The email editing profile: one validated setup helper that publishes what an email editor may author and
 * export (docs/HTML_EMAIL.md#email-profile). It never touches a document: it validates options, resolves the
 * layout preset, and returns the effective capabilities, the standard toolbar control ids to enable, and an
 * export bound to that policy. Invalid options return specific diagnostics instead of a profile.
 */
import {ConversionFailure} from "./budget.js";
import {resolveEmailPreset,type EmailHtmlPreset,type ResolvedEmailPreset} from "./html_email.js";
import type {HtmlPageMetadata} from "./html_page.js";
import type {ImportedAsset,InterchangeOwner,InterchangeResult} from "./types.js";
import {exportEmailHtml} from "./index.js";

/** Content an email profile can author, each with its default. Every one is written with inline styles only. */
export const emailProfileFeatures=Object.freeze({
  headings:true,lists:true,taskLists:true,quotes:true,codeBlocks:true,rules:true,tables:true,images:true,links:true,
  bold:true,italic:true,underline:true,strike:true,inlineCode:true,subscript:true,superscript:true,
  textColor:true,backgroundColor:true,textSize:true,fontFamily:false,alignment:true,
  // Rich V6 slice 17: stored General HTML elements and attributes (off: removed with `html-feature`).
  generalHtml:false,
} as const);
export type EmailProfileFeature=keyof typeof emailProfileFeatures;
/**
 * Content that mail clients do not render safely or at all. Enabling one is refused with `unsupported-feature`;
 * disabling one (`false`) is accepted and changes nothing.
 */
export const emailUnsupportedFeatures:readonly string[]=Object.freeze(["video","audio","iframes","embeds","scripts","forms","math","diagrams","stylesheets","webFonts","animations","comments","pageBreaks"]);
/** Standard toolbar control ids (`createStandardRichToolbarV1` and the structural defaults) each feature enables. */
const featureControls:Readonly<Record<EmailProfileFeature,readonly string[]>>=Object.freeze({
  headings:["heading"],lists:["bullet","numbered","unlist","indent","outdent"],taskLists:[],quotes:[],codeBlocks:[],rules:[],
  tables:["table","row","column","delete-row","delete-column","merge","split","header"],images:["asset","alt","decorative","caption","image-width","image-height"],
  links:["link","unlink"],bold:["bold"],italic:["italic"],underline:["underline"],strike:["strike"],inlineCode:["code"],
  subscript:["subscript"],superscript:["superscript"],textColor:["text-color","reset-text-color"],backgroundColor:["background-color","highlight","reset-background-color"],
  textSize:["text-size","reset-text-size"],fontFamily:["font-family","reset-font-family"],alignment:[],
  generalHtml:["html-block","unwrap-html-block","html-attributes","html-inline","remove-html-inline"],
});
/** CSS properties the email exporter writes inline for each enabled feature. */
const featureStyles:Readonly<Partial<Record<EmailProfileFeature,readonly string[]>>>=Object.freeze({
  textColor:["color"],backgroundColor:["background-color"],textSize:["font-size"],fontFamily:["font-family"],alignment:["text-align"],
  bold:["font-weight"],italic:["font-style"],underline:["text-decoration"],strike:["text-decoration"],subscript:["vertical-align"],superscript:["vertical-align"],
});
export interface EmailProfileOptions {
  /** Layout preset (width, backgrounds, preheader), validated like `exportEmailHtml`'s `preset`. */
  readonly preset?:EmailHtmlPreset;
  /** Turn features on or off; omitted features keep their defaults ({@link emailProfileFeatures}). */
  readonly features?:Readonly<Record<string,boolean>>;
  /** Same explicit image publication policy as `exportEmailHtml`. */
  readonly exportImage?:(asset:ImportedAsset)=>string|undefined;
}
export interface EmailProfileDiagnostic {
  /** `unknown-option`: not an option name; `unsupported-feature`: known content mail cannot carry;
   *  `invalid-value`: wrong type or out of range. */
  readonly code:"unknown-option"|"unsupported-feature"|"invalid-value";
  /** Dotted option path, for example `features.video` or `preset.width`. */
  readonly path:string;
  readonly message:string;
}
export interface EmailProfile {
  readonly format:"breditor/email-profile";readonly formatVersion:1;
  /** The resolved centered fixed-width layout. */
  readonly layout:ResolvedEmailPreset;
  /** Every feature with its effective value. */
  readonly features:Readonly<Record<EmailProfileFeature,boolean>>;
  /** CSS properties the export may write inline (no stylesheet, class, script or handler is ever written). */
  readonly safeStyles:readonly string[];
  /** Standard toolbar control ids to keep; filter the standard toolbar with them. */
  readonly controls:readonly string[];
  /** Export targets: the content fragment and the complete page with this layout. */
  readonly exports:readonly ["fragment","page"];
  /** `exportEmailHtml` with this profile's layout (when `page` is given) and image policy. */
  exportHtml(owner:InterchangeOwner,clipboardJson:string,page?:HtmlPageMetadata):InterchangeResult<string>;
}
export type EmailProfileResult=
  |Readonly<{ok:true;profile:EmailProfile;diagnostics:readonly []}>
  |Readonly<{ok:false;diagnostics:readonly EmailProfileDiagnostic[]}>;
/** Native inline formats (and the block alignment property) each feature governs on export. */
const featureFormats:Readonly<Partial<Record<EmailProfileFeature,string>>>=Object.freeze({
  bold:"breditor/strong",italic:"breditor-inline/italic",underline:"breditor-inline/underline",strike:"breditor-inline/strike",inlineCode:"breditor-inline/code",
  subscript:"breditor-inline/subscript",superscript:"breditor-inline/superscript",links:"breditor-inline/link",textColor:"breditor-inline/text-color",
  backgroundColor:"breditor-inline/background-color",textSize:"breditor-inline/text-size",fontFamily:"breditor-inline/font-family",
});
interface JsonNode {kind?:string;formats?:{type:string}[];properties?:Record<string,unknown>;children?:JsonNode[]}
/** Removes the formats and alignment of disabled features from a clipboard record; returns how many were removed. */
function withoutDisabled(clipboardJson:string,denied:ReadonlySet<string>,alignment:boolean):{json:string;removed:number}|null {
  if(!denied.size&&alignment)return null;
  let record:{document?:{root?:JsonNode}};try{record=JSON.parse(clipboardJson) as typeof record;}catch{return null;}
  let removed=0;const todo:JsonNode[]=record.document?.root?[record.document.root]:[];
  while(todo.length){
    const node=todo.pop()!;
    if(node.kind==="text"&&Array.isArray(node.formats)){const kept=node.formats.filter(f=>!denied.has(f?.type));removed+=node.formats.length-kept.length;node.formats=kept;}
    if(!alignment&&node.properties&&own(node.properties,"breditor/block-align")){delete node.properties["breditor/block-align"];removed++;}
    if(Array.isArray(node.children))todo.push(...node.children);
  }
  return {json:JSON.stringify(record),removed};
}
const optionNames=new Set(["preset","features","exportImage"]);
const presetNames:Readonly<Record<string,string>>={width:"an integer from 320 to 1200",background:"a #rrggbb color",contentBackground:"a #rrggbb color",preheader:"text of at most 512 UTF-8 bytes"};
const own=(value:object,key:string)=>Object.prototype.hasOwnProperty.call(value,key);
/** Validate email profile options and publish the effective capabilities. Pure: no document is read or changed. */
export function createEmailProfile(options:EmailProfileOptions={}):EmailProfileResult {
  const diagnostics:EmailProfileDiagnostic[]=[];
  const report=(code:EmailProfileDiagnostic["code"],path:string,message:string)=>{diagnostics.push(Object.freeze({code,path,message}));};
  if(!options||typeof options!=="object"||Array.isArray(options))return Object.freeze({ok:false,diagnostics:Object.freeze([Object.freeze({code:"invalid-value" as const,path:"",message:"Expected an options object"})])});
  for(const name of Object.keys(options))if(!optionNames.has(name))report("unknown-option",name,`"${name}" is not an email profile option`);
  if(options.exportImage!==undefined&&typeof options.exportImage!=="function")report("invalid-value","exportImage","Expected a function");
  const features:Record<string,boolean>={...emailProfileFeatures};
  if(options.features!==undefined){
    if(!options.features||typeof options.features!=="object"||Array.isArray(options.features))report("invalid-value","features","Expected an object of feature names to booleans");
    else for(const [name,value] of Object.entries(options.features)){
      const path=`features.${name}`;
      if(typeof value!=="boolean"){report("invalid-value",path,"Expected true or false");continue;}
      if(own(emailProfileFeatures,name)){features[name]=value;continue;}
      if(emailUnsupportedFeatures.includes(name)){if(value)report("unsupported-feature",path,`Email clients do not render ${name}; the email profile cannot enable it`);continue;}
      report("unknown-option",path,`"${name}" is not an email content feature`);
    }
  }
  let layout:ResolvedEmailPreset|undefined;
  const preset=options.preset??{};
  if(!preset||typeof preset!=="object"||Array.isArray(preset))report("invalid-value","preset","Expected a preset object");
  else{
    let valid=true;
    for(const name of Object.keys(preset))if(!own(presetNames,name)){valid=false;report("unknown-option",`preset.${name}`,`"${name}" is not an email layout option`);}
    if(valid)for(const name of Object.keys(presetNames)){
      if(!own(preset,name))continue;
      try{resolveEmailPreset({[name]:(preset as Record<string,unknown>)[name]} as EmailHtmlPreset);}
      catch(error){if(!(error instanceof ConversionFailure))throw error;valid=false;report("invalid-value",`preset.${name}`,`Expected ${presetNames[name]}`);}
    }
    if(valid)layout=resolveEmailPreset(preset);
  }
  if(diagnostics.length||!layout)return Object.freeze({ok:false,diagnostics:Object.freeze(diagnostics)});
  const enabled=(Object.keys(emailProfileFeatures) as EmailProfileFeature[]).filter(name=>features[name]);
  const controls=[...new Set(["undo","redo","paragraph","clear-inline",...enabled.flatMap(name=>featureControls[name])])];
  const safeStyles=[...new Set(["font-family","color","line-height","margin","padding","border","background-color",...enabled.flatMap(name=>featureStyles[name]??[])])].sort();
  const exportImage=options.exportImage,resolved=layout;
  const denied=new Set((Object.keys(featureFormats) as EmailProfileFeature[]).filter(name=>!features[name]).map(name=>featureFormats[name]!));
  const profile:EmailProfile=Object.freeze({
    format:"breditor/email-profile",formatVersion:1,layout:resolved,
    features:Object.freeze(Object.fromEntries(Object.keys(emailProfileFeatures).map(name=>[name,features[name]!]))) as Readonly<Record<EmailProfileFeature,boolean>>,
    safeStyles:Object.freeze(safeStyles),controls:Object.freeze(controls),exports:Object.freeze(["fragment","page"] as const),
    exportHtml:(owner:InterchangeOwner,clipboardJson:string,page?:HtmlPageMetadata)=>{
      // Disabled features are output policy too: their formats are removed (and reported) before export.
      const filtered=typeof clipboardJson==="string"?withoutDisabled(clipboardJson,denied,features["alignment"]!):null;
      const result=exportEmailHtml(owner,filtered?.json??clipboardJson,{
        ...(exportImage?{exportImage}:{}),...(features["generalHtml"]?{generalHtml:true}:{}),...(page?{page,preset:{width:resolved.width,background:resolved.background,contentBackground:resolved.contentBackground,...(resolved.preheader!==undefined?{preheader:resolved.preheader}:{})}}:{})});
      if(!filtered?.removed)return result;
      const counts=new Map(result.losses.map(l=>[l.code,l.count] as const));counts.set("unsupported-style",(counts.get("unsupported-style")??0)+filtered.removed);
      const losses=Object.freeze([...counts].sort(([a],[b])=>a<b?-1:1).map(([code,count])=>Object.freeze({code,count,effect:"loss" as const})));
      return Object.freeze({...result,losses}) as InterchangeResult<string>;
    },
  });
  return Object.freeze({ok:true,profile,diagnostics:Object.freeze([]) as readonly []});
}

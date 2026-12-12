import {inlineElementFormats} from "./html_element_policy.js";
import {generate,lexer,parse,type Declaration} from "css-tree";
import {Budget,boundedBytes} from "./budget.js";
import {asciiLowercase,attribute,type HtmlElement} from "./html_tree.js";
import {format,type Literal} from "./wire.js";
import {safeUrl,type LinkPolicyVersion} from "./safe_url.js";
import {fontNamePresets} from "./font_names.js";
import {admitValue,cssColor,cssFontNames,cssPixels,matchFont,type InterchangeValuePolicy} from "./value_policy.js";
export interface StyleState {formats:Map<string,Literal>;layout:Record<string,unknown>;whiteSpace:"normal"|"pre"|"pre-line"}
export const initialStyle=():StyleState=>({formats:new Map(),layout:{},whiteSpace:"normal"});
const freeTags:Readonly<Record<string,string>>={b:"strong",strong:"strong",i:"italic",em:"italic",u:"underline",s:"strike",strike:"strike",del:"strike",code:"code",sub:"subscript",sup:"superscript"};
const colors:Readonly<Record<string,number>>={black:0,white:0xffffff,red:0xff0000,green:0x008000,blue:0x0000ff,yellow:0xffff00,gray:0x808080,grey:0x808080,silver:0xc0c0c0,maroon:0x800000,purple:0x800080,fuchsia:0xff00ff,lime:0x00ff00,olive:0x808000,navy:0x000080,teal:0x008080,aqua:0x00ffff,orange:0xffa500};
export function rgb(value:string):number|null {
  value=value.toLowerCase();if(typeof colors[value]==="number")return colors[value]!;
  if(/^#[\da-f]{3}$/.test(value))return Number.parseInt(value.slice(1).split("").map(c=>c+c).join(""),16);
  if(/^#[\da-f]{6}$/.test(value))return Number.parseInt(value.slice(1),16);
  const parts=/^rgba?\((.*)\)$/.exec(value)?.[1]?.trim().split(/\s*[,/]\s*|\s+/);
  if(!parts||parts.length<3||parts.length>4||parts[3]!==undefined&&!['1','100%'].includes(parts[3]))return null;
  const channels=parts.slice(0,3).map(p=>/^\d+(?:\.\d+)?%?$/.test(p)?Number.parseFloat(p)*(p.endsWith("%")?2.55:1):NaN);
  if(channels.some(c=>!Number.isFinite(c)||c<0||c>255+1e-8))return null;
  return Math.round(channels[0]!)*65536+Math.round(channels[1]!)*256+Math.round(channels[2]!);
}
const fontLonghands = [
  ["font-style", "normal"], ["font-variant", "normal"], ["font-weight", "normal"],
  ["font-stretch", "normal"], ["line-height", "normal"], ["font-size", ""], ["font-family", ""],
] as const;
const matchedFontParts = [
  ["font-style", "font-style"], ["font-variant-css2", "font-variant"], ["font-weight", "font-weight"],
  ["font-width-css3", "font-stretch"], ["line-height", "line-height"],
  ["font-size", "font-size"], ["font-family", "font-family"],
] as const;
const decorationLonghands = [
  ["text-decoration-line", "none"], ["text-decoration-style", "solid"],
  ["text-decoration-color", "currentcolor"], ["text-decoration-thickness", "auto"],
] as const;

/** Expand before the cascade so shorthand and longhand share ordering and !important. */
export function declarationValues({property,value}:Declaration): Array<[string,string]> {
  const name=property.startsWith("--")?property:property.toLowerCase(), source=generate(value);
  const unexpanded: Array<[string,string]> = [[name,source]];
  if(name==="text-decoration"&&value.type==="Value"){
    const matched=lexer.matchProperty(name,value);
    if(matched.error!==null)return unexpanded;
    const keyword=source.toLowerCase();
    if(["inherit","initial","unset","revert","revert-layer"].includes(keyword)){
      return decorationLonghands.map(([key])=>[key,keyword]);
    }
    const parts=new Map<string,string[]>();
    for(const node of value.children){
      const key=decorationLonghands.find(([part])=>matched.isProperty(node,part))?.[0];
      if(key===undefined)return unexpanded;
      const items=parts.get(key)??[];
      items.push(generate(node));
      parts.set(key,items);
    }
    return decorationLonghands.map(([key,reset])=>[key,parts.get(key)?.join(" ")??reset]);
  }
  // A `background` that only paints a color (author sheets and Chromium/WebKit copies write it) is that color.
  if(name==="background"&&value.type==="Value"){
    const keyword=source.trim().toLowerCase();
    if(keyword==="none"||keyword==="transparent")return [["background-color","transparent"]];
    const only=value.children.first;
    if(value.children.size===1&&only&&lexer.matchType("color",only).error===null)return [["background-color",generate(only)]];
    return unexpanded;
  }
  if(name!=="font"||value.type!=="Value")return unexpanded;
  if(["inherit","unset"].includes(source.toLowerCase())){
    return fontLonghands.map(([key])=>[key,"inherit"]);
  }
  const matched=lexer.matchProperty("font",value);
  if(matched.error!==null)return unexpanded;
  const parts=new Map<string,string[]>();
  for(const node of value.children){
    const token=generate(node);
    const key=matchedFontParts.find(([part])=>matched.isProperty(node,part)||matched.isType(node,part))?.[1];
    if(key!==undefined){
      const items=parts.get(key)??[];
      items.push(token);
      parts.set(key,items);
    }else if(node.type==="Operator"&&token===","){
      parts.get("font-family")?.push(token);
    }else if(node.type!=="Operator"||token!=="/"){
      return unexpanded;
    }
  }
  if(!parts.has("font-size")||!parts.has("font-family"))return unexpanded;
  return fontLonghands.map(([key,reset])=>[key,parts.get(key)?.join(" ")??reset]);
}
const legacyFontSizes=["x-small","small","medium","large","x-large","xx-large","xxx-large"] as const;
const genericFamilies:ReadonlySet<string>=new Set(["serif","sans-serif","monospace","cursive","fantasy","system-ui","ui-serif","ui-sans-serif","ui-monospace","ui-rounded"]);
/**
 * The presentational hints of a legacy `<font>` element as CSS declarations: `color`, `face` (a comma-separated
 * family list) and `size` (HTML's "rules for parsing a legacy font size": optional sign, digits, relative to 3,
 * clamped to 1..7, mapped to the CSS keywords x-small..xxx-large). Inline `style` declarations override them.
 */
function legacyFontHints(node:HtmlElement):string {
  if(node.tagName!=="font")return "";
  const hints:string[]=[];
  const color=attribute(node,"color")?.trim();
  if(color)hints.push(`color:${/^[0-9a-f]{6}$/iu.test(color)?`#${color}`:color}`);
  const face=attribute(node,"face");
  if(face){
    const names=face.split(",").map(name=>name.trim()).filter(Boolean)
      .map(name=>{const lower=asciiLowercase(name)??name;return genericFamilies.has(lower)?lower:`"${name.replace(/["\\]/gu,"")}"`;});
    if(names.length)hints.push(`font-family:${names.join(",")}`);
  }
  const size=/^[\t\n\f\r ]*([+-]?)([0-9]+)/u.exec(attribute(node,"size")??"");
  if(size){
    const digits=Math.min(Number(size[2]!.slice(0,3)),99),value=size[1]==="+"?3+digits:size[1]==="-"?3-digits:digits;
    hints.push(`font-size:${legacyFontSizes[Math.min(Math.max(value,1),7)-1]}`);
  }
  return hints.join(";");
}
/** A mark whose whole content is one `<span>` declaring a parseable, non-transparent background colour. */
function carriesHighlight(mark:HtmlElement):boolean {
  if(mark.childNodes.length!==1)return false;
  const child=mark.childNodes[0]!;
  if(!("tagName" in child)||child.tagName!=="span")return false;
  const match=/(?:^|;)\s*background-color\s*:\s*([^;]*)/i.exec(attribute(child,"style")??"");
  // Only a colour import can read: otherwise the span sets nothing and the mark keeps its default highlight.
  return match!==null&&match[1]!.trim().toLowerCase()!=="transparent"&&rgb(match[1]!.replace(/!important\s*$/i,"").trim())!==null;
}
/** Parse CSS as inert data. Only individually recognized bounded values enter native literals. */
export function declarations(node:HtmlElement,b:Budget,important?:Set<string>):Map<string,string> {
  const hints=legacyFontHints(node),style=attribute(node,"style");
  const raw=hints&&style?`${hints};${style}`:hints||style;if(!raw)return new Map();
  // `htmlTree` already drops oversized style attributes; this guards trees built elsewhere.
  if(boundedBytes(raw,b.html.styleAttributeBytes)>b.html.styleAttributeBytes){b.truncated("styleAttributeBytes");return new Map();}
  const values=new Map<string,{value:string;important:boolean}>();
  try{
    const tree=parse(raw,{context:"declarationList",positions:false,onParseError(){b.loss("unsupported-style");}});
    if(tree.type!=="DeclarationList")return new Map();
    tree.children.forEach(entry=>{
      if(entry.type!=="Declaration"){b.loss("unsupported-style");return;}
      for(const [key,value]of declarationValues(entry)){
        if(!values.get(key)?.important||entry.important)values.set(key,{value,important:Boolean(entry.important)});
      }
    });
  }catch{b.loss("unsupported-style");}
  for(const [key,value]of values)if(value.important)important?.add(key);
  return new Map([...values].map(([key,v])=>[key,v.value]));
}
/**
 * Table structure. Rich V4 tables have no cell vertical alignment or fill (docs/RICH_TABLES.md): on these
 * elements `vertical-align`/`valign` describe the cell box, never a sub/superscript run, and anything but
 * `top` (how Breditor lays cells out) reports `table-cell-style`. A CSS cell/row/table background keeps the
 * established approximation, a text highlight over the cell's runs, and reports `table-cell-style` too. The
 * legacy `bgcolor` attribute is reported and dropped: layout tables in email and newsletter HTML set it on
 * every table, and a highlight on every run would paint boxes (for example white ones in dark mode).
 */
export const tableStructure:ReadonlySet<string>=new Set(["table","thead","tbody","tfoot","tr","td","th"]);
const cellVerticalAlign:ReadonlySet<string>=new Set(["top","middle","bottom","baseline"]);
const olListStyles:ReadonlySet<string>=new Set(["lower-alpha","lower-latin","upper-alpha","upper-latin","lower-roman","upper-roman"]);
const align:Readonly<Record<string,number>>={start:1,center:2,end:3,justify:4,left:5,right:6};
const direction:Readonly<Record<string,number>>={ltr:1,rtl:2,auto:3};

/**
 * The policy path of `color`, `background-color`, `font-size` and `font-family` (docs/FONT_AND_COLOR_POLICY.md).
 * Malformed values and disallowed syntaxes report `unsupported-style`; the policy then keeps, adjusts
 * (`style-approximation`) or rejects (`unsupported-style`) each candidate. Returns the literal to set, or null.
 */
function policyStyle(policy:InterchangeValuePolicy,name:string,value:string,b:Budget):{format:string;properties:Record<string,number>}|null {
  const loss=(code:"style-approximation"|"unsupported-style")=>b.loss(code);
  if(name==="color"||name==="background-color"){
    const channel=name==="color"?"text":"background",parsed=cssColor(value);
    if(!parsed||!parsed.opaque||!policy.colorSyntaxes(channel).includes(parsed.syntax)){loss("unsupported-style");return null;}
    const rgb=admitValue(policy,name==="color"?"text-color":"background-color",parsed.rgb,loss);
    return rgb===null?null:{format:name==="color"?"text-color":"background-color",properties:{"breditor-inline/rgb24":rgb}};
  }
  if(name==="font-size"){
    const pixels=cssPixels(value);if(pixels===null){loss("unsupported-style");return null;}
    const rounded=Math.round(Math.min(pixels,1e9));
    const size=admitValue(policy,"text-size",rounded,loss);if(size===null)return null;
    if(size===rounded&&rounded!==pixels)loss("style-approximation");
    return {format:"text-size",properties:{"breditor-inline/pixels":size}};
  }
  const names=cssFontNames(value);if(names===null){loss("unsupported-style");return null;}
  const matched=matchFont(policy,names),fallback=names.map(n=>fontNamePresets.get(n.toLowerCase())).find(v=>typeof v==="number");
  const candidate=matched?.family??fallback;if(candidate===undefined){loss("unsupported-style");return null;}
  const family=admitValue(policy,"font-family",candidate,loss);if(family===null)return null;
  if(family===candidate&&!matched?.first)loss("style-approximation");
  return {format:"font-family",properties:{"breditor-inline/family":family}};
}
/**
 * Declarations that draw nothing different from the initial rendering of imported text, or that only
 * describe interaction or pagination: browsers write them on every element they copy (Chromium and
 * WebKit serialize computed style), so they are not presentation loss (docs/HTML_CSS_POLICY.md).
 */
const initialValues:Readonly<Record<string,readonly string[]>>={
  "letter-spacing":["normal","0","0px"],"word-spacing":["normal","0","0px"],"text-indent":["0","0px"],"text-transform":["none"],
  "font-variant-ligatures":["normal"],"font-variant-caps":["normal"],"font-variant-numeric":["normal"],"font-variant-east-asian":["normal"],
  "font-variant-position":["normal"],"font-variant-alternates":["normal"],"font-kerning":["auto"],"font-optical-sizing":["auto"],
  "font-feature-settings":["normal"],"font-variation-settings":["normal"],"font-synthesis":["weight style","weight style small-caps"],
  "-webkit-text-stroke-width":["0","0px"],"-webkit-text-stroke":["0","0px"],"text-shadow":["none"],"text-rendering":["auto"],
  "white-space-collapse":["collapse"],"text-wrap":["wrap"],"text-wrap-mode":["wrap"],"text-wrap-style":["auto"],
  "float":["none"],"clear":["none"],"margin":["0","0px"],"margin-top":["0","0px"],"margin-right":["0","0px"],"margin-bottom":["0","0px"],
  "margin-left":["0","0px"],"padding":["0","0px"],"padding-top":["0","0px"],"padding-right":["0","0px"],"padding-bottom":["0","0px"],"padding-left":["0","0px"],
  "border":["none","0","0px"],"outline":["none","0","0px"],"box-shadow":["none"],"opacity":["1"],"transform":["none"],
  "font-size-adjust":["none"],"font-stretch":["normal","100%"],
};
/** Interaction, rendering-hint and pagination properties: never content presentation. */
const nonPresentational:ReadonlySet<string>=new Set(["orphans","widows","caret-color","cursor","user-select","-webkit-user-select","-moz-user-select","-webkit-tap-highlight-color",
  "-webkit-font-smoothing","-moz-osx-font-smoothing","-webkit-user-modify","-webkit-line-break","-webkit-nbsp-mode","overflow-wrap","word-wrap","word-break","line-break",
  "hyphens","-webkit-hyphens","pointer-events","touch-action","scroll-behavior","will-change","box-sizing","-webkit-print-color-adjust","print-color-adjust"]);
function noVisibleEffect(name:string,value:string):boolean {
  return nonPresentational.has(name)||Object.hasOwn(initialValues,name)&&initialValues[name]!.includes(value);
}
/** CSS absolute font-size keywords in CSS pixels (CSS Fonts 4, medium = 16px). */
const fontSizeKeywords:Readonly<Record<string,number>>={"xx-small":9,"x-small":10,small:13,medium:16,large:18,"x-large":24,"xx-large":32,"xxx-large":48};
export function styleFor(node:HtmlElement,parent:StyleState,b:Budget,css:Map<string,string>,policy?:InterchangeValuePolicy,linkPolicy:LinkPolicyVersion=1):StyleState {
  const state:StyleState={formats:new Map(parent.formats),layout:{...parent.layout},whiteSpace:parent.whiteSpace};
  const set=(name:string,properties:Record<string,unknown>={})=>{const f=format(name,properties);state.formats.set(f.type,f);};
  const remove=(name:string)=>state.formats.delete(format(name).type);
  /** Exactly one script (or none) after this element; the other is removed in the same step. */
  const script=(value:string):boolean=>{
    if(value==="super"){remove("subscript");set("superscript");}else if(value==="sub"){remove("superscript");set("subscript");}
    else if(value==="baseline"){remove("superscript");remove("subscript");}else return false;
    return true;
  };
  const initial=freeTags[node.tagName]??inlineElementFormats[node.tagName];if(typeof initial==="string")set(initial);
  // Scripts are mutually exclusive: the innermost `<sub>`/`<sup>` (or vertical-align) wins.
  if(node.tagName==="sub")remove("superscript");else if(node.tagName==="sup")remove("subscript");
  // Breditor's own highlight is `<mark><span style="background-color:…">` (the span keeps the colour through
  // producers that ignore `<mark>` styles, such as LibreOffice): the span sets the colour, so the mark adds no default.
  if(node.tagName==="mark"&&!carriesHighlight(node)){
    // The default highlight is yellow; under a host value policy it is admitted like any other color, unless
    // the mark's own background-color declaration (admitted below) replaces it anyway.
    if(!policy)set("background-color",{"breditor-inline/rgb24":0xffff00});
    else if(!css.has("background-color")||css.get("background-color")!.trim().toLowerCase()==="transparent"){const rgb=admitValue(policy,"background-color",0xffff00,code=>b.loss(code));if(rgb!==null)set("background-color",{"breditor-inline/rgb24":rgb});}
  }
  if(node.tagName==="a"){
    const target=attribute(node,"target")?.toLowerCase(),newWindow=target==="_blank",rel=(attribute(node,"rel")??"").toLowerCase().split(/\s+/).filter(Boolean);
    if(target!==undefined&&!['_blank','_self'].includes(target)||rel.some(v=>!['noopener','noreferrer'].includes(v))||rel.includes("noreferrer")&&!newWindow)b.loss("unsupported-attribute");
    const raw=attribute(node,"href");
    // URL length is a truncating limit, reported apart from scheme policy (`unsafe-link`).
    if(raw!==undefined&&boundedBytes(raw,b.html.urlBytes)>b.html.urlBytes){remove("link");b.truncated("urlBytes");}
    else if(raw!==undefined){const href=safeUrl(raw,linkPolicy);if(href)set("link",{"breditor-inline/href":href,"breditor-inline/new-window":newWindow});else{remove("link");b.loss("unsafe-link");}}
  }
  const rawAlign=attribute(node,"align"),rawDir=asciiLowercase(attribute(node,"dir"));
  if(rawAlign){if(typeof align[rawAlign]==="number")state.layout["breditor/block-align"]=align[rawAlign];else b.loss("unsupported-attribute");}
  if(rawDir){if(typeof direction[rawDir]==="number")state.layout["breditor/block-direction"]=direction[rawDir];else b.loss("unsupported-attribute");}
  const table=tableStructure.has(node.tagName);
  if(table){
    // Presentational hints lose to any CSS for the same property.
    const valign=attribute(node,"valign")?.trim().toLowerCase(),bgcolor=attribute(node,"bgcolor")?.trim();
    if(valign!==undefined&&!css.has("vertical-align")){if(!cellVerticalAlign.has(valign))b.loss("unsupported-attribute");else if(valign!=="top")b.loss("table-cell-style");}
    if(bgcolor!==undefined&&!css.has("background-color"))b.loss(rgb(bgcolor)===null?"unsupported-attribute":"table-cell-style");
  }
  const centered=node.tagName==="center";
  if(centered)state.layout["breditor/block-align"]=align["center"]!;
  let decorationLoss=false;
  for(const [name,source]of css){
    const value=source.trim().toLowerCase();
    if(noVisibleEffect(name,value))continue;
    // Word's automatic text color is written as `color:black;mso-color-alt:windowtext`: it follows the theme.
    if(name==="mso-color-alt"&&(value==="windowtext"||value==="auto"))continue;
    if(name==="color"&&["windowtext","auto"].includes(css.get("mso-color-alt")?.trim().toLowerCase()??""))continue;
    if(value==="inherit"||centered&&name==="text-align"&&value==="unset"){
      // Font longhands override the element's intrinsic emphasis and weight.
      if(name==="font-weight"&&!parent.formats.has("breditor/strong"))remove("strong");
      if(name==="font-style"&&!parent.formats.has("breditor-inline/italic"))remove("italic");
      if(name==="vertical-align"&&!table)script(parent.formats.has("breditor-inline/superscript")?"super":parent.formats.has("breditor-inline/subscript")?"sub":"baseline");
      if(centered&&name==="text-align"){
        const inherited=parent.layout["breditor/block-align"];
        if(inherited===undefined)delete state.layout["breditor/block-align"];
        else state.layout["breditor/block-align"]=inherited;
      }
      continue;
    }
    if(policy&&["color","background-color","font-size","font-family"].includes(name)){
      // Transparent paints nothing; an inherited highlight still shows through, so keep it.
      if(name==="background-color"&&value==="transparent")continue;
      const literal=policyStyle(policy,name,value,b);
      if(literal){set(literal.format,literal.properties);if(name==="background-color"&&!["span","mark","font","b","strong","i","em","u","s","a"].includes(node.tagName))b.loss("style-approximation");}
      continue;
    }
    switch(name){
      case "font-weight":if(value==="bold"||value==="bolder"||/^([6-9]00|1000)$/.test(value))set("strong");else if(value==="normal"||/^[1-5]00$/.test(value))remove("strong");else b.loss("unsupported-style");break;
      // Initial/no-op values Office and Docs write on every run are not presentation loss.
      case "font-variant":case "font-stretch":if(value!=="normal")b.loss("unsupported-style");break;
      case "vertical-align":
        if(table){if(value!=="top")b.loss("table-cell-style");break;}
        // `initial`/`unset` compute to `baseline` (vertical-align is not inherited).
        if(!script(value==="initial"||value==="unset"?"baseline":value))b.loss("unsupported-style");break;
      case "list-style-type":
        if(!["ul","ol","li"].includes(node.tagName))b.loss("unsupported-style");
        // An `<ol>` marker family is decided by list conversion, which knows the target owner's capability.
        // `decimal-leading-zero` on an `<ol>` is stored by a rich V6 owner and reported by list conversion otherwise.
        else if(!["disc","circle","square","decimal"].includes(value)&&!(node.tagName==="ol"&&(olListStyles.has(value)||value==="decimal-leading-zero")))b.loss("list-numbering");break;
      // Excel/Sheets: a <br> stays inside its cell, which is the only native meaning.
      case "mso-data-placement":if(node.tagName!=="br"||value!=="same-cell")b.loss("unsupported-style");break;
      case "font-style":if(value==="italic"||value==="oblique")set("italic");else if(value==="normal")remove("italic");else b.loss("unsupported-style");break;
      case "text-decoration":case "text-decoration-line":{
        // CSS-wide resets can leave decoration painted by an ancestor.
        const words=value.split(/\s+/);
        if(words.includes("none")){remove("underline");remove("strike");}
        if(words.includes("underline"))set("underline");if(words.includes("line-through"))set("strike");
        if(words.some(v=>!["none","underline","line-through"].includes(v)))decorationLoss=true;break;
      }
      case "text-decoration-style":case "text-decoration-color":case "text-decoration-thickness":{
        const reset=decorationLonghands.find(([key])=>key===name)?.[1];
        if(value!==reset&&value!=="initial"&&value!=="unset")decorationLoss=true;
        break;
      }
      // Transparent paints nothing; an inherited highlight still shows through, so keep it.
      case "color":case "background-color":{if(name==="background-color"&&value==="transparent")break;const n=rgb(value);if(n!==null){set(name==="color"?"text-color":"background-color",{"breditor-inline/rgb24":n});if(name==="background-color"&&table)b.loss("table-cell-style");else if(name==="background-color"&&!["span","mark","font","b","strong","i","em","u","s","a"].includes(node.tagName))b.loss("style-approximation");}else b.loss("unsupported-style");break;}
      case "font-size":{
        const match=/^(\d+(?:\.\d+)?)(px|pt)$/.exec(value),pixels=match?Number(match[1])*(match[2]==="pt"?4/3:1):(Object.hasOwn(fontSizeKeywords,value)?fontSizeKeywords[value]!:NaN);
        if(pixels>=8&&pixels<=96){if(!Number.isInteger(pixels))b.loss("style-approximation");set("text-size",{"breditor-inline/pixels":Math.round(pixels)});}else b.loss("unsupported-style");break;
      }
      case "font-family":{
        const names=value.split(",").map(v=>v.trim().replace(/^['"]|['"]$/g,""));
        const first=names[0]??"",family=names.map(v=>fontNamePresets.get(v.toLowerCase())).find(v=>typeof v==="number")??null;
        if(family){set("font-family",{"breditor-inline/family":family});if(!["system-ui","sans-serif","serif","monospace"].includes(first))b.loss("style-approximation");}else b.loss("unsupported-style");break;
      }
      case "white-space":if(["pre","pre-wrap","break-spaces"].includes(value)){state.whiteSpace="pre";if(value==="break-spaces")b.loss("style-approximation");}else if(value==="pre-line")state.whiteSpace="pre-line";else if(value==="normal"||value==="nowrap"){state.whiteSpace="normal";if(value==="nowrap")b.loss("style-approximation");}else b.loss("unsupported-style");break;
      case "text-align":if(typeof align[value]==="number")state.layout["breditor/block-align"]=align[value];else if(centered&&value==="initial")state.layout["breditor/block-align"]=align["start"]!;else b.loss("unsupported-style");break;
      case "direction":if(typeof direction[value]==="number")state.layout["breditor/block-direction"]=direction[value];else b.loss("unsupported-style");break;
      case "line-height":{const percent=/^\d+(?:\.\d+)?%?$/.test(value)?Number.parseFloat(value)*(value.endsWith("%")?1:100):NaN;if(percent>=100&&percent<=300){state.layout["breditor/line-height-percent"]=Math.round(percent);if(!Number.isInteger(percent))b.loss("style-approximation");}else if(value==="normal")delete state.layout["breditor/line-height-percent"];else b.loss("unsupported-style");break;}
      case "margin-inline-start":{const n=/^\d+(?:\.\d+)?em$/.test(value)?Number.parseFloat(value)/2:NaN;if(Number.isInteger(n)&&n>=0&&n<=12)state.layout["breditor/block-indent"]=n;else b.loss("unsupported-style");break;}
      // Interpreted by structural conversion, not emitted as arbitrary style.
      case "mso-list":break;
      // Block and inline formatting contexts are honored by structural conversion (`blockLevel`).
      case "display":if(!["block","inline","inline-block","flex","inline-flex","grid","inline-grid","flow-root","list-item","table","contents"].includes(value))b.loss("unsupported-style");break;
      case "width":if(!["table","colgroup","col","td","th","img"].includes(node.tagName))b.loss("unsupported-style");break;
      case "height":if(node.tagName!=="img")b.loss("unsupported-style");break;
      // V4 lays every table caption out below the rows: `bottom` (inherited from the table, too) is exact.
      case "caption-side":if(!["caption","table"].includes(node.tagName)||value!=="bottom")b.loss("unsupported-style");break;
      default:b.loss("unsupported-style");
    }
  }
  if(decorationLoss)b.loss("unsupported-style");
  // Browsers add a nested element's shift to its ancestor's, so a reset or contradictory script inside
  // a raised/lowered run still draws offset; the single-script run approximates it.
  const shift=(f:Map<string,Literal>)=>f.has("breditor-inline/superscript")?"super":f.has("breditor-inline/subscript")?"sub":"";
  const outer=shift(parent.formats);if(outer!==""&&shift(state.formats)!==outer)b.loss("style-approximation");
  return state;
}

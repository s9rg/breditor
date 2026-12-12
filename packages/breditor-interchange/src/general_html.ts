// Rich V6 General HTML Support (docs/RICH_LANGUAGE_V6.md slice 17): the sealed laws and canonical forms, ported
// exactly from Rust `general_html.rs` and `html_policy.rs`, plus the export helpers shared with Rust
// `export/html.rs` (`carrier_tag`, `merge_start_tag`). Rust admission stays authoritative.
import {isCanonicalLanguageTagV1} from "./language_tag.js";
import {isSafeLinkHrefV2} from "./safe_link_href.js";
import {property,type Element,type Literal,type Node} from "./wire.js";

export const htmlBlockKind="breditor/html-block";
export const htmlInlineFormat="breditor/html-inline";
export const htmlStackProperty="breditor/html-stack";
export const htmlAttributesProperty="breditor/html-attributes";
export const htmlNameProperty="breditor/html-name";
export const generalHtmlLimits=Object.freeze({attributes:32,attributeBytes:4096,stackBytes:2048,stackDepth:4});
export const generalHtmlBlockElements:readonly string[]=Object.freeze(["address","article","aside","center","dd","details","div","dl","dt","figure","footer","header","hgroup","main","section","summary"]);
export const generalHtmlInlineElements:readonly string[]=Object.freeze(["abbr","acronym","bdi","big","cite","data","del","dfn","font","ins","kbd","q","s","samp","small","span","time","u","var"]);
export const generalHtmlAttributes:readonly string[]=Object.freeze(["cite","class","colspan","datetime","id","lang","open","role","rowspan","style","title","translate","value"]);
/** EPUB drops these obsolete elements (`html-feature`). */
export const obsoleteGeneralHtmlElements:ReadonlySet<string>=new Set(["center","big","acronym","font"]);
const ariaIdReferences=new Set(["aria-activedescendant","aria-controls","aria-describedby","aria-details","aria-errormessage","aria-flowto","aria-labelledby","aria-owns"]);
const styleProperties=new Set(["border","border-bottom","border-collapse","border-color","border-left","border-radius","border-right","border-spacing","border-style","border-top","border-width","clear","float","height","letter-spacing","line-height","margin","margin-bottom","margin-left","margin-right","margin-top","max-height","max-width","min-height","min-width","padding","padding-bottom","padding-left","padding-right","padding-top","text-indent","text-transform","vertical-align","width","word-spacing"]);
const styleFunctions=new Set(["calc","hsl","hsla","rgb","rgba"]);
/** Elements the slice 17 sanitizer policy knows (Rust `RICH_GENERAL_HTML_POLICY`). */
const policyElements=new Set([...generalHtmlBlockElements,...generalHtmlInlineElements,"h1","h2","h3","h4","h5","h6","img","li","ol","p","pre","table","td","ul"]);
const encoder=new TextEncoder();
const bytes=(value:string):number=>encoder.encode(value).length;
// eslint-disable-next-line no-control-regex
const printable=(value:string):boolean=>!/[\u0000-\u0008\u000b-\u001f\u007f]/u.test(value);

/** The sealed attribute law (Rust `general_attribute_admitted`). */
export function generalAttributeAdmitted(element:string,attribute:string,value:string):boolean{
 if(!printable(value))return false;
 if(attribute.startsWith("aria-"))return attribute.length>5&&!ariaIdReferences.has(attribute)&&bytes(value)<=1024;
 if(attribute.startsWith("data-")){
  const family=attribute.slice(5);
  return family!==""&&!family.startsWith("breditor-")&&!family.startsWith("rich-")&&family!=="breditor"&&family!=="rich"&&bytes(value)<=1024;
 }
 const token=(max:number,ok:RegExp):boolean=>value!==""&&bytes(value)<=max&&value.split(" ").every(part=>part!==""&&ok.test(part));
 switch(attribute){
  // The exporter's own anchor prefixes stay reserved, so a stored id never retargets a bookmark,
  // contents or footnote link.
  case "id":return /^[A-Za-z][A-Za-z0-9\-_:.]{0,127}$/u.test(value)&&!/^(?:bm|toc|fn|fnref)-/u.test(value);
  case "class":return token(1024,/^[A-Za-z0-9_-]+$/u);
  case "title":return bytes(value)<=1024;
  case "lang":return isCanonicalLanguageTagV1(value);
  case "translate":return value==="yes"||value==="no";
  case "role":return token(128,/^[a-z-]+$/u);
  case "style":return isCanonicalStyle(value);
  case "datetime":return ["time","del","ins"].includes(element)&&/^[A-Za-z0-9:+\-. ]{1,64}$/u.test(value);
  case "value":return (element==="data"||element==="li")&&bytes(value)>=1&&bytes(value)<=256;
  case "cite":return ["q","blockquote","del","ins"].includes(element)&&isSafeLinkHrefV2(value);
  case "open":return element==="details"&&value==="";
  case "colspan":case "rowspan":return element==="td"&&/^[1-9][0-9]{0,3}$/u.test(value)&&Number(value)<=1000;
  default:return false;
 }
}
/** Rust `is_canonical_style`. */
export function isCanonicalStyle(value:string):boolean{
 if(value===""||bytes(value)>2048)return false;
 const seen=new Set<string>();
 for(const declaration of value.split("; ")){
  const split=declaration.indexOf(": ");if(split<0)return false;
  const name=declaration.slice(0,split),body=declaration.slice(split+2);
  if(!styleProperties.has(name)||seen.has(name))return false;seen.add(name);
  if(!styleValue(body))return false;
 }
 return seen.size<=32;
}
function styleValue(value:string):boolean{
 if(value===""||value.length>256||value.startsWith(" ")||value.endsWith(" ")||value.includes("  ")||!/^[A-Za-z0-9 #%.,()+\-/]+$/u.test(value))return false;
 let rest=value,open:number;
 while((open=rest.indexOf("("))>=0){
  const name=/[A-Za-z0-9-]*$/u.exec(rest.slice(0,open))![0];
  if(!styleFunctions.has(name))return false;rest=rest.slice(open+1);
 }
 return (value.match(/\(/gu)??[]).length===(value.match(/\)/gu)??[]).length;
}
const attributeName=/^[a-z][a-z0-9-]{0,63}$/u;
function escapedAttribute(raw:string):boolean{return /^(?:[^&<>" \0\r]|&(?:amp|quot|lt|gt|nbsp);)*$/u.test(raw);}
export function unescapeAttribute(raw:string):string{return raw.replaceAll("&quot;","\"").replaceAll("&lt;","<").replaceAll("&gt;",">").replaceAll("&nbsp;"," ").replaceAll("&amp;","&");}
export function escapeAttributeValue(value:string):string{return value.replace(/&/gu,"&amp;").replace(/</gu,"&lt;").replace(/>/gu,"&gt;").replace(/ /gu,"&nbsp;").replace(/"/gu,"&quot;");}
/** The `[name, escaped value]` pairs of a canonical attribute list (Rust `attribute_pairs`). */
export function attributePairs(list:string):[string,string][]{
 const out:[string,string][]=[];let rest=list;
 for(;;){
  if(rest.startsWith(" "))rest=rest.slice(1);
  const equals=rest.indexOf("=\"");if(equals<0)return out;
  const name=rest.slice(0,equals),tail=rest.slice(equals+2),close=tail.indexOf("\"");if(close<0)return out;
  out.push([name,tail.slice(0,close)]);rest=tail.slice(close+1);
 }
}
/** Whether `list` is a canonical sealed attribute list that `element` may carry (Rust `is_valid_html_attributes`). */
export function isValidHtmlAttributes(element:string,list:string):boolean{
 if(list===""||bytes(list)>generalHtmlLimits.attributeBytes||list.normalize("NFC")!==list||!policyElements.has(element))return false;
 if(!/^[a-z][a-z0-9-]*="[^"]*"(?: [a-z][a-z0-9-]*="[^"]*")*$/u.test(list))return false;
 const pairs=attributePairs(list);if(pairs.length>generalHtmlLimits.attributes)return false;
 let previous="";
 for(const [name,raw] of pairs){
  if(name<=previous||!attributeName.test(name)||!escapedAttribute(raw)||!generalAttributeAdmitted(element,name,unescapeAttribute(raw)))return false;
  previous=name;
 }
 return true;
}
export const isHtmlBlockName=(name:unknown):name is string=>typeof name==="string"&&generalHtmlBlockElements.includes(name);
export const isHtmlInlineName=(name:string):boolean=>generalHtmlInlineElements.includes(name);
/** The `[element, attribute list]` entries of a valid stack, outer to inner (Rust `html_stack_entries`). */
export function htmlStackEntries(stack:string):[string,string][]|undefined{
 if(stack===""||bytes(stack)>generalHtmlLimits.stackBytes)return undefined;
 const entries:[string,string][]=[];let rest=stack;
 while(rest!==""){
  if(!rest.startsWith("<"))return undefined;
  const tag=rest.slice(1),end=tag.indexOf(">");if(end<0)return undefined;
  const inner=tag.slice(0,end);rest=tag.slice(end+1);
  const space=inner.indexOf(" "),name=space<0?inner:inner.slice(0,space),list=space<0?"":inner.slice(space+1);
  if(space>=0&&list==="")return undefined;
  if(!isHtmlInlineName(name)||(list!==""&&!isValidHtmlAttributes(name,list))||entries.length===generalHtmlLimits.stackDepth)return undefined;
  entries.push([name,list]);
 }
 return entries;
}
export const isValidHtmlStack=(stack:unknown):stack is string=>typeof stack==="string"&&stack.normalize("NFC")===stack&&htmlStackEntries(stack)!==undefined;
export const htmlStackClose=(stack:string):string=>(htmlStackEntries(stack)??[]).reverse().map(([name])=>`</${name}>`).join("");
/** The admitted stack of one inline node: exactly one property, a valid stack. */
export function stackAt(node:Node):string|undefined{
 if(node.kind!=="text")return undefined;
 const literal=node.formats.find((f:Literal)=>f.type===htmlInlineFormat);
 if(!literal||Object.keys(literal.properties).length!==1)return undefined;
 const stack=literal.properties[htmlStackProperty];
 return isValidHtmlStack(stack)?stack:undefined;
}
export const hasHtmlInline=(nodes:readonly Node[]):boolean=>nodes.some(node=>node.kind==="text"&&node.formats.some(f=>f.type===htmlInlineFormat));
/** The checked start tag and element of a carrier (Rust `carrier_tag`). */
export function carrierTag(node:Element):[string,string]|undefined{
 switch(node.type){
  case "breditor/paragraph":return ["p","p"];
  case "breditor/heading":{const level=property(node,"level");return [`h${typeof level==="number"&&Number.isInteger(level)&&level>=1&&level<=6?level:1}`,"p"];}
  case "breditor/code-block":return ["pre","p"];
  case "breditor/bullet-list":case "breditor/task-list":return ["ul","ul"];
  case "breditor/ordered-list":return ["ol","ol"];
  case "breditor/list-item":case "breditor/task-item":return ["li","li"];
  case "breditor/table":return ["table","table"];
  case "breditor/image":return ["img","img"];
  case htmlBlockKind:{const name=property(node,"html-name");return typeof name==="string"?[name,name]:undefined;}
  default:return undefined;
 }
}
/** `markup` with `stored` merged into its first `<tag` start tag, and how many stored attributes were skipped (Rust `merge_start_tag`). */
export function mergeStartTag(markup:string,tag:string,stored:string):[string,number]{
 const open=`<${tag}`;let start=-1;
 for(let index=markup.indexOf(open);index>=0;index=markup.indexOf(open,index+1)){const next=markup[index+open.length];if(next===" "||next===">"){start=index;break;}}
 if(start<0)return [markup,0];
 const headStart=start+open.length,end=markup.indexOf(">",headStart);if(end<0)return [markup,0];
 const native:[string,string|undefined][]=[];let rest=markup.slice(headStart,end);
 while(rest.startsWith(" ")){
  const after=rest.slice(1),stop=after.search(/[= ]/u),nameEnd=stop<0?after.length:stop,name=after.slice(0,nameEnd),tail=after.slice(nameEnd);
  if(tail.startsWith("=\"")){const value=tail.slice(2),close=value.indexOf("\"");const cut=close<0?value.length:close;native.push([name,value.slice(0,cut)]);rest=value.slice(cut+1);}
  else{native.push([name,undefined]);rest=tail;}
 }
 const nativeStyle=native.some(([name,value])=>name==="style"&&value!==undefined);
 let skipped=0,style:string|undefined;const extra:[string,string][]=[];
 for(const [name,value] of attributePairs(stored)){
  if(name==="style"&&nativeStyle)style=value;
  else if(native.some(([other])=>other===name))skipped++;
  else extra.push([name,value]);
 }
 // Native meaning wins: a stored declaration of a property the native style already sets is dropped (reported).
 const nativeNames=new Set(native.filter(([name,value])=>name==="style"&&value!==undefined).flatMap(([,value])=>value!.split(";")).map(d=>d.split(":")[0]!.trim()).filter(Boolean));
 if(style!==undefined){const kept=style.split(";").map(d=>d.trim()).filter(Boolean).filter(d=>{const drop=nativeNames.has(d.split(":")[0]!.trim());if(drop)skipped++;return !drop;});style=kept.length?kept.join("; "):undefined;}
 let out=markup.slice(0,headStart);
 for(const [name,value] of native){
  if(name==="style"&&value!==undefined&&style!==undefined)out+=` style="${value};${style}"`;
  else out+=value===undefined?` ${name}`:` ${name}="${value}"`;
 }
 for(const [name,value] of extra)out+=` ${name}="${value}"`;
 return [out+markup.slice(end),skipped];
}
/** Whether a block (a list with its direct items, a table anywhere) holds stored attributes (Rust `holds_general_html`). */
export function holdsGeneralHtml(node:Element):boolean{
 const own=(element:Element):boolean=>property(element,"html-attributes")!==undefined;
 const any=(element:Element):boolean=>own(element)||element.children.some(child=>child.kind==="element"&&any(child));
 return own(node)
  ||(["breditor/bullet-list","breditor/ordered-list","breditor/task-list"].includes(node.type)&&node.children.some(child=>child.kind==="element"&&own(child)))
  ||(node.type==="breditor/table"&&any(node));
}

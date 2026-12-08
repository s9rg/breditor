import {generate,parse,type CssNode,type Selector as CssSelector} from "css-tree";
import {Budget,ConversionFailure,boundedBytes,failLimit,limits} from "./budget.js";
import {declarationValues} from "./html_style.js";
import {attribute,isElement,plainText,type HtmlElement,type HtmlNode} from "./html_tree.js";
import {originalTagName} from "./html_element_policy.js";

/**
 * Bounded author stylesheets over the inert HTML tree (docs/HTML_CSS_POLICY.md).
 *
 * Selectors: type, universal, class, ID and attribute selectors (`[a]`, `=`, `~=`, `|=`, `^=`, `$=`, `*=`,
 * with the `i`/`s` flags); the descendant, child, next-sibling and subsequent-sibling combinators; the
 * structural pseudo-classes (`:root`, `:empty`, `:first-child` … `:nth-last-of-type(An+B [of S])`), `:not()`, `:is()`, `:matches()` and `:where()`. User-action and other state pseudo-classes
 * (`:hover`, `:focus`, `:link`, `:visited`, `:checked` …) never match the static content, so their rules are skipped
 * without a notice; any other selector (pseudo-elements, namespaces, unknown pseudo-classes) drops its
 * rule and reports `unsupported-style`.
 *
 * At-rules: `@media` blocks apply when one query matches the fixed reference medium below; `@font-face`,
 * `@page`, `@keyframes`, `@charset` and `@namespace` describe nothing the content keeps and are skipped
 * silently; every other at-rule (`@import` is never fetched) reports `unsupported-style`.
 *
 * Custom properties (`--name`) cascade and inherit, and `var(--name, fallback)` is substituted in every
 * declaration, with cycles, missing names and oversized results treated as invalid (`unsupported-style`).
 */
interface Value {value:string;important:boolean}
type Relation=" "|">"|"+"|"~";
type Simple=
  |{kind:"type";name:string}
  |{kind:"id";name:string}
  |{kind:"class";name:string}
  |{kind:"attr";name:string;matcher:string|null;value:string;insensitive:boolean}
  |{kind:"nth";a:number;b:number;ofType:boolean;last:boolean;of:Complex[]|undefined}
  |{kind:"root"}|{kind:"empty"}|{kind:"never"}
  |{kind:"not"|"is";list:Complex[]};
interface Complex {parts:Simple[][];relations:Relation[];specificity:number}
interface Rule {selector:Complex;declarations:Map<string,Value>;order:number}
/** A computed custom property: its substituted value, or `null` when it is guaranteed-invalid. */
type Customs=ReadonlyMap<string,string|null>;
export interface CascadedStyle {readonly values:Map<string,string>;readonly customs:Customs}

/** At most this many compound selectors per complex selector, and nested `:not()`/`:is()` levels. */
const maxCompounds=8,maxNesting=2;
/** `var()` bounds: substitution depth, and the size of any substituted value or custom property. */
const maxSubstitutionDepth=16,maxSubstitutedBytes=4096;
const xhtml="http://www.w3.org/1999/xhtml";
/**
 * The fixed reference medium `@media` queries are evaluated against: a desktop screen, as a paste in a
 * desktop browser would render it. Viewport-dependent rules for narrow screens therefore never apply.
 */
export const referenceMedium=Object.freeze({type:"screen",width:1280,height:800,resolution:1,colorBits:8,
  orientation:"landscape",hover:"hover",pointer:"fine",prefersColorScheme:"light",prefersReducedMotion:"no-preference",prefersContrast:"no-preference"});
/** State pseudo-classes: the static imported content is never hovered, focused, visited or targeted. */
const statePseudoClasses=new Set(["hover","active","focus","focus-visible","focus-within","visited","target","target-within","current","past","future",
  "playing","paused","seeking","buffering","stalled","muted","volume-locked","fullscreen","modal","picture-in-picture","popover-open","open","closed",
  "checked","indeterminate","default","enabled","disabled","read-only","read-write","placeholder-shown","autofill","required","optional","valid","invalid",
  "user-valid","user-invalid","in-range","out-of-range","blank","defined","host","scope","local-link","state"]);
/** Pseudo-elements that style browser UI, not content: their rules are skipped without a notice. */
const uiPseudoElements=new Set(["selection","placeholder","backdrop","file-selector-button","target-text","spelling-error","grammar-error","highlight","cue","cue-region","part","slotted","view-transition"]);
/** At-rules that hold nothing the imported content can keep or lose. */
const silentAtRules=new Set(["font-face","page","keyframes","-webkit-keyframes","-moz-keyframes","charset","namespace","font-feature-values","property","view-transition"]);

class UnsupportedSelector extends Error {constructor(readonly silent=false){super("selector");}}
function unsupported(silent=false):never{throw new UnsupportedSelector(silent);}
const specificityOf=(ids:number,classes:number,types:number)=>Math.min(ids,99)*1_000_000+Math.min(classes,999)*1_000+Math.min(types,999);
function nth(node:CssNode):{a:number;b:number}{
  if(node.type==="AnPlusB"){
    const coefficient=node.a===null?0:node.a==="-"?-1:node.a==="+"||node.a===""?1:Number(node.a);
    const offset=node.b===null?0:Number(node.b);
    if(!Number.isSafeInteger(coefficient)||!Number.isSafeInteger(offset))unsupported();
    return {a:coefficient,b:offset};
  }
  if(node.type==="Identifier"){const name=node.name.toLowerCase();if(name==="odd")return{a:2,b:1};if(name==="even")return{a:2,b:0};}
  return unsupported();
}
function complexList(list:CssNode|null|undefined,depth:number):Complex[] {
  if(!list||list.type!=="SelectorList"||depth>maxNesting)unsupported();
  const out:Complex[]=[];list.children.forEach(s=>{if(s.type!=="Selector")unsupported();out.push(complex(s,depth));});
  if(!out.length)unsupported();return out;
}
function simple(node:CssNode,depth:number,count:{ids:number;classes:number;types:number}):Simple {
  switch(node.type){
    case "TypeSelector":{
      if(node.name.includes("|"))unsupported();
      if(node.name==="*")return {kind:"is",list:[]};
      count.types++;return {kind:"type",name:node.name.toLowerCase()};
    }
    case "IdSelector":count.ids++;return {kind:"id",name:node.name};
    case "ClassSelector":count.classes++;return {kind:"class",name:node.name};
    case "AttributeSelector":{
      if(node.name.type!=="Identifier"||node.name.name.includes("|"))unsupported();
      count.classes++;
      const flags=node.flags?.toLowerCase()??null;if(flags!==null&&flags!=="i"&&flags!=="s")unsupported();
      const value=node.value===null?"":node.value.type==="String"?node.value.value:node.value.name;
      return {kind:"attr",name:node.name.name.toLowerCase(),matcher:node.matcher,value,insensitive:flags==="i"};
    }
    case "PseudoClassSelector":{
      const name=node.name.toLowerCase(),argument=node.children?.first;
      if(statePseudoClasses.has(name)||name.startsWith("-webkit-")&&name!=="-webkit-any-link"||name.startsWith("-moz-")&&name!=="-moz-any-link")return {kind:"never"};
      // Link-state styling (`a:link{color:…}` in every Word and LibreOffice clipboard) is the source
      // application's link appearance; the native link format is drawn by the destination's own theme.
      if(["link","any-link","-webkit-any-link","-moz-any-link"].includes(name))return {kind:"never"};
      if(name==="root"||name==="empty"){count.classes++;return {kind:name};}
      const structural=/^(first|last|only)-(child|of-type)$/.exec(name);
      if(structural){
        count.classes++;const ofType=structural[2]==="of-type";
        if(structural[1]==="only")return {kind:"is",list:[{parts:[[{kind:"nth",a:0,b:1,ofType,last:false,of:undefined},{kind:"nth",a:0,b:1,ofType,last:true,of:undefined}]],relations:[],specificity:0}]};
        return {kind:"nth",a:0,b:1,ofType,last:structural[1]==="last",of:undefined};
      }
      const nthMatch=/^nth-(last-)?(child|of-type)$/.exec(name);
      if(nthMatch){
        if(!argument||argument.type!=="Nth")unsupported();
        const {a,b}=nth(argument.nth),of=argument.selector?complexList(argument.selector,depth+1):undefined;
        if(of&&nthMatch[2]==="of-type")unsupported();
        count.classes++;
        // `:nth-child(An+B of S)` adds the specificity of the most specific selector in S.
        if(of){const top=Math.max(...of.map(s=>s.specificity));count.ids+=Math.floor(top/1_000_000);count.classes+=Math.floor(top/1_000)%1_000;count.types+=top%1_000;}
        return {kind:"nth",a,b,ofType:nthMatch[2]==="of-type",last:nthMatch[1]!==undefined,of};
      }
      if(["not","is","matches","where","-webkit-any","-moz-any"].includes(name)){
        const list=complexList(argument,depth+1);
        if(name!=="where"){const top=Math.max(...list.map(s=>s.specificity));count.ids+=Math.floor(top/1_000_000);count.classes+=Math.floor(top/1_000)%1_000;count.types+=top%1_000;}
        return {kind:name==="not"?"not":"is",list};
      }
      return unsupported();
    }
    case "PseudoElementSelector":{
      const name=node.name.toLowerCase();
      return unsupported(uiPseudoElements.has(name)||name.startsWith("-webkit-")||name.startsWith("-moz-")||name.startsWith("-ms-"));
    }
    default:return unsupported();
  }
}
function complex(source:CssSelector,depth=0):Complex {
  const parts:Simple[][]=[[]],relations:Relation[]=[],count={ids:0,classes:0,types:0};
  source.children.forEach(node=>{
    if(node.type==="Combinator"){
      const name=node.name.trim()||" ";
      if(name!==" "&&name!==">"&&name!=="+"&&name!=="~")unsupported();
      if(!parts.at(-1)!.length||parts.length>=maxCompounds)unsupported();
      relations.push(name);parts.push([]);return;
    }
    parts.at(-1)!.push(simple(node,depth,count));
  });
  // A trailing combinator, or a universal-only compound, still needs one simple selector to anchor on.
  if(!parts.at(-1)!.length&&parts.length>1)unsupported();
  return {parts,relations,specificity:specificityOf(count.ids,count.classes,count.types)};
}
/** Media query evaluation against `referenceMedium`: true, false, or null when a feature is not understood. */
function mediaFeature(node:CssNode):boolean|null {
  if(node.type==="Feature"){
    const name=node.name.toLowerCase(),value=node.value;
    const length=():number|null=>value?.type==="Dimension"&&["px","em","rem"].includes(value.unit.toLowerCase())?Number(value.value)*(value.unit.toLowerCase()==="px"?1:16):value?.type==="Number"&&Number(value.value)===0?0:null;
    const ident=value?.type==="Identifier"?value.name.toLowerCase():undefined;
    const range=(actual:number):boolean|null=>{const n=length();return n===null?null:name.startsWith("min-")?actual>=n:name.startsWith("max-")?actual<=n:actual===n;};
    // `-webkit-min-device-pixel-ratio` is `min-resolution` in dppx.
    const prefixed=/^-webkit-(min-|max-)?device-pixel-ratio$/.exec(name);
    if(prefixed)return mediaFeature({...node,name:`${prefixed[1]??""}resolution`,value:value?.type==="Number"?{type:"Dimension",value:value.value,unit:"dppx"}:value} as CssNode);
    const base=name.replace(/^(min|max)-/,"");
    if(!value)return ["width","height","color","hover","pointer","any-hover","any-pointer","grid"].includes(base)?base!=="grid":["prefers-reduced-motion","prefers-contrast","inverted-colors","forced-colors","monochrome","update"].includes(base)?base==="update":null;
    switch(base){
      case "width":case "device-width":return range(referenceMedium.width);
      case "height":case "device-height":return range(referenceMedium.height);
      case "orientation":return ident===undefined?null:ident===referenceMedium.orientation;
      case "hover":case "any-hover":return ident===undefined?null:ident===referenceMedium.hover;
      case "pointer":case "any-pointer":return ident===undefined?null:ident===referenceMedium.pointer;
      case "prefers-color-scheme":return ident===undefined?null:ident===referenceMedium.prefersColorScheme;
      case "prefers-reduced-motion":return ident===undefined?null:ident===referenceMedium.prefersReducedMotion;
      case "prefers-contrast":return ident===undefined?null:ident===referenceMedium.prefersContrast;
      case "color":{if(value.type!=="Number")return null;const n=Number(value.value);return name.startsWith("min-")?referenceMedium.colorBits>=n:name.startsWith("max-")?referenceMedium.colorBits<=n:referenceMedium.colorBits===n;}
      case "resolution":case "-webkit-device-pixel-ratio":case "device-pixel-ratio":{
        const ratio=value.type==="Number"?Number(value.value):value.type==="Dimension"?{dppx:1,x:1,dpi:1/96,dpcm:2.54/96}[value.unit.toLowerCase()]!==undefined?Number(value.value)*{dppx:1,x:1,dpi:1/96,dpcm:2.54/96}[value.unit.toLowerCase() as "dppx"]!:NaN:NaN;
        if(!Number.isFinite(ratio))return null;
        return name.startsWith("min-")||name.startsWith("-webkit-min-")?referenceMedium.resolution>=ratio:name.startsWith("max-")||name.startsWith("-webkit-max-")?referenceMedium.resolution<=ratio:referenceMedium.resolution===ratio;
      }
      default:return null;
    }
  }
  if(node.type==="FeatureRange"){
    const feature=node.left.type==="Identifier"?node.left.name.toLowerCase():node.middle.type==="Identifier"?node.middle.name.toLowerCase():"";
    const actual=feature==="width"?referenceMedium.width:feature==="height"?referenceMedium.height:null;if(actual===null)return null;
    const number=(n:CssNode|null):number|null=>n?.type==="Dimension"&&n.unit.toLowerCase()==="px"?Number(n.value):n?.type==="Dimension"&&["em","rem"].includes(n.unit.toLowerCase())?Number(n.value)*16:n?.type==="Number"&&Number(n.value)===0?0:null;
    const compare=(l:number,op:string,r:number)=>op==="<"?l<r:op==="<="?l<=r:op===">"?l>r:op===">="?l>=r:op==="="?l===r:null;
    if(node.left.type==="Identifier"){const r=number(node.middle);return r===null?null:compare(actual,node.leftComparison,r);}
    const l=number(node.left);if(l===null)return null;
    const first=compare(l,node.leftComparison,actual);if(first===null||!node.right)return first;
    const r=number(node.right);if(r===null)return null;const second=compare(actual,node.rightComparison??"",r);return second===null?null:first&&second;
  }
  if(node.type==="Condition")return condition(node);
  return null;
}
function condition(node:CssNode):boolean|null {
  if(node.type!=="Condition")return mediaFeature(node);
  let result:boolean|null|undefined,operator:"and"|"or"|undefined,negate=false;
  for(const child of node.children){
    if(child.type==="Identifier"){const word=child.name.toLowerCase();if(word==="not")negate=true;else if(word==="and"||word==="or")operator=word;else return null;continue;}
    let value=mediaFeature(child);if(value===null)return null;if(negate){value=!value;negate=false;}
    result=result===undefined?value:operator==="or"?result||value:result&&value;
  }
  return result??null;
}
function mediaMatches(prelude:CssNode|null):boolean|null {
  if(!prelude)return true;
  let unknown=false;
  const queries:CssNode[]=[];
  if(prelude.type==="AtrulePrelude")prelude.children.forEach(child=>{if(child.type==="MediaQueryList")child.children.forEach(q=>{queries.push(q);});else queries.push(child);});
  for(const query of queries){
    if(query.type!=="MediaQuery"){unknown=true;continue;}
    const type=query.mediaType?.toLowerCase()??"all";
    let value:boolean|null=type==="all"||type===referenceMedium.type?true:["print","speech","tty","tv","projection","handheld","braille","embossed","aural"].includes(type)?false:null;
    if(value&&query.condition)value=condition(query.condition);
    if(value!==null&&query.modifier?.toLowerCase()==="not")value=!value;
    if(value===true)return true;if(value===null)unknown=true;
  }
  return unknown?null:false;
}
/** `var()` substitution with bounded depth and size; returns null for a guaranteed-invalid result. */
function substitute(value:string,lookup:(name:string)=>string|null|undefined,depth=0):string|null {
  if(!/var\(/i.test(value))return value;
  if(depth>maxSubstitutionDepth)return null;
  let out="",i=0;
  const pattern=/var\(/gi;
  while(i<value.length){
    pattern.lastIndex=i;const at=pattern.exec(value)?.index??-1;
    if(at<0||at>0&&/[\w-]/.test(value[at-1]!)){if(at<0){out+=value.slice(i);break;}out+=value.slice(i,at+4);i=at+4;continue;}
    out+=value.slice(i,at);
    let level=1,j=at+4,comma=-1,quote:string|undefined;
    for(;j<value.length&&level;j++){const c=value[j]!;if(quote){if(c==="\\")j++;else if(c===quote)quote=undefined;continue;}if(c==='"'||c==="'")quote=c;else if(c==="(")level++;else if(c===")")level--;else if(c===","&&level===1&&comma<0)comma=j;}
    if(level)return null;
    const name=value.slice(at+4,comma<0?j-1:comma).trim(),fallback=comma<0?undefined:value.slice(comma+1,j-1).trim();
    if(!name.startsWith("--"))return null;
    let replacement=lookup(name);
    if(replacement===null||replacement===undefined)replacement=fallback===undefined?null:substitute(fallback,lookup,depth+1);
    else replacement=substitute(replacement,lookup,depth+1);
    if(replacement===null)return null;
    out+=replacement;if(out.length>maxSubstitutedBytes)return null;i=j;
  }
  return boundedBytes(out,maxSubstitutedBytes)>maxSubstitutedBytes?null:out;
}
const customName=(name:string)=>name.startsWith("--");
/** Re-expand a shorthand whose value came from `var()`: `font: var(--f)` can only be split once substituted. */
function expand(name:string,value:string):Array<[string,string]>|null {
  try{
    const node=parse(`${name}:${value}`,{context:"declaration",positions:false});
    return node.type==="Declaration"?declarationValues(node):null;
  }catch{return null;}
}

export class Stylesheets {
  #rules:Rule[]=[];#styleNodes=new WeakSet<HtmlElement>();#declarations=0;
  #classes=new WeakMap<HtmlElement,Set<string>>();#siblings=new WeakMap<object,HtmlElement[]>();#positions=new WeakMap<HtmlElement,{index:number;typeIndex:number;typeKey:string;typeCount?:number}>();#matchChecks=0;#ruleChecks=0;
  #b:Budget;
  constructor(nodes:readonly HtmlNode[],b:Budget){
    this.#b=b;
    const todo=[...nodes].reverse(),bound=b.html;let total=0,elements=0;
    while(todo.length){const node=todo.pop()!;if(!isElement(node))continue;
      if(node.namespaceURI!==xhtml||["script","template","noscript","svg","math","iframe","object","embed","canvas","audio","video"].includes(node.tagName))continue;
      if(node.tagName!=="style"){todo.push(...[...node.childNodes].reverse());continue;}
      this.#styleNodes.add(node);
      const type=attribute(node,"type"),media=attribute(node,"media");
      if(type!==undefined&&type.trim().toLowerCase()!=="text/css"&&type.trim()!==""){b.loss("unsupported-style");continue;}
      // Truncating limits, checked before css-tree sees the text: a style element past `styleElements`,
      // or one whose text would take the total past `stylesheetBytes`, is dropped whole with a loss.
      if(++elements>bound.styleElements){b.truncated("styleElements");continue;}
      const source=node.childNodes.map(plainText).join(""),size=boundedBytes(source,bound.stylesheetBytes);
      if(total+size>bound.stylesheetBytes){b.truncated("stylesheetBytes");continue;}
      total+=size;
      try{
        if(media!==undefined&&media.trim()!==""){
          const sheet=parse(`@media ${media}{}`,{context:"stylesheet",positions:false,onParseError(){/* An unparsable query matches nothing. */}});
          const first=sheet.type==="StyleSheet"?sheet.children.first:null,matched=first?.type==="Atrule"?mediaMatches(first.prelude):null;
          if(matched!==true){if(matched===null)b.loss("unsupported-style");continue;}
        }
        const ast=parse(source,{context:"stylesheet",positions:false,onParseError(){b.loss("unsupported-style");}});if(ast.type!=="StyleSheet")continue;
        this.#block(ast.children.toArray(),0);
      }catch(error){if(error instanceof ConversionFailure)throw error;b.loss("unsupported-style");}
    }
  }
  #block(items:readonly CssNode[],depth:number):void {
    const b=this.#b,bound=b.html;
    for(const item of items){
      // Legacy `<!-- … -->` hiding tokens (Word/Excel/Sheets wrap every sheet) carry no rules.
      if(item.type==="CDO"||item.type==="CDC")continue;
      if(item.type==="Atrule"){
        const name=item.name.toLowerCase();
        if(silentAtRules.has(name))continue;
        if(name==="media"&&item.block&&depth<4){
          const matched=mediaMatches(item.prelude);
          if(matched===null)b.loss("unsupported-style");
          if(matched===true)this.#block(item.block.children.toArray(),depth+1);
          continue;
        }
        b.loss("unsupported-style");continue;
      }
      if(item.type!=="Rule"||item.prelude?.type!=="SelectorList"){b.loss("unsupported-style");continue;}
      const declarations=new Map<string,Value>();item.block.children.forEach(d=>{
        if(d.type!=="Declaration"){b.loss("unsupported-style");return;}if(++this.#declarations>bound.cssDeclarations){b.truncated("cssDeclarations");return;}
        for(const [name,value]of declarationValues(d)){
          if(!declarations.get(name)?.important||d.important)declarations.set(name,{value,important:Boolean(d.important)});
        }
      });
      item.prelude.children.forEach(s=>{
        let parsed:Complex;
        try{if(s.type!=="Selector")unsupported();parsed=complex(s);}
        catch(error){if(!(error instanceof UnsupportedSelector))throw error;if(!error.silent)b.loss("unsupported-style");return;}
        if(this.#rules.length>=bound.cssRules){b.truncated("cssRules");return;}
        this.#rules.push({selector:parsed,declarations,order:this.#rules.length});
      });
    }
  }
  consumed(node:HtmlElement):boolean{return this.#styleNodes.has(node);}
  #classesOf(node:HtmlElement):Set<string>{
    let classes=this.#classes.get(node);
    if(!classes){
      const tokens=(attribute(node,"class")??"").split(/[\t\n\f\r ]+/).filter(Boolean);if(tokens.length>64)failLimit("classTokens");
      classes=new Set(tokens);this.#classes.set(node,classes);
    }
    return classes;
  }
  #check():void{if(++this.#matchChecks>8*limits.parsedNodes)failLimit("selectorMatching");}
  #element(node:object|null|undefined):node is HtmlElement{return !!node&&"tagName" in node&&(node as HtmlElement).namespaceURI===xhtml;}
  #elementSiblings(node:HtmlElement):HtmlElement[]{
    const parent=node.parentNode;if(!parent)return [node];
    let siblings=this.#siblings.get(parent);
    if(!siblings){
      // One pass per parent records every child's element and same-type positions, so structural
      // pseudo-classes and sibling combinators never rescan the sibling list (linear, not quadratic).
      siblings=parent.childNodes.filter(isElement);this.#siblings.set(parent,siblings);
      const types=new Map<string,number>();
      for(const [index,sibling] of siblings.entries()){const key=`${sibling.namespaceURI} ${sibling.tagName}`,typeIndex=types.get(key)??0;types.set(key,typeIndex+1);this.#positions.set(sibling,{index,typeIndex,typeKey:key});}
      for(const sibling of siblings){const p=this.#positions.get(sibling)!;p.typeCount=types.get(p.typeKey)!;}
    }
    return siblings;
  }
  #position(node:HtmlElement):{index:number;typeIndex:number;typeKey:string;typeCount?:number}{
    this.#elementSiblings(node);
    return this.#positions.get(node)??{index:0,typeIndex:0,typeKey:"",typeCount:1};
  }
  #nth(node:HtmlElement,s:Extract<Simple,{kind:"nth"}>):boolean{
    const siblings=this.#elementSiblings(node),own=this.#position(node);
    let index:number,count:number;
    if(s.of){
      if(!s.of.some(c=>this.#matchesComplex(node,c)))return false;
      // `of S` filters the siblings by a selector: every sibling test is counted matching work.
      const matching=siblings.filter(e=>{this.#check();return s.of!.some(c=>this.#matchesComplex(e,c));});
      index=matching.indexOf(node);count=matching.length;
    }else if(s.ofType){index=own.typeIndex;count=own.typeCount??1;}
    else{index=own.index;count=siblings.length;}
    const position=s.last?count-index:index+1;
    if(s.a===0)return position===s.b;
    const steps=(position-s.b)/s.a;return Number.isInteger(steps)&&steps>=0;
  }
  #simple(node:HtmlElement,s:Simple):boolean{
    switch(s.kind){
      case "type":return node.tagName===s.name||originalTagName(node)===s.name;
      case "id":return attribute(node,"id")===s.name;
      case "class":return this.#classesOf(node).has(s.name);
      case "attr":{
        let actual=attribute(node,s.name);if(actual===undefined)return false;
        if(s.matcher===null)return true;
        let expected=s.value;if(s.insensitive){actual=actual.toLowerCase();expected=expected.toLowerCase();}
        switch(s.matcher){
          case "=":return actual===expected;
          case "~=":return expected!==""&&!/[\t\n\f\r ]/.test(expected)&&actual.split(/[\t\n\f\r ]+/).includes(expected);
          case "|=":return actual===expected||actual.startsWith(expected+"-");
          case "^=":return expected!==""&&actual.startsWith(expected);
          case "$=":return expected!==""&&actual.endsWith(expected);
          case "*=":return expected!==""&&actual.includes(expected);
          default:return false;
        }
      }
      case "nth":return this.#nth(node,s);
      case "root":return !this.#element(node.parentNode);
      case "empty":return node.childNodes.every(n=>!isElement(n)&&(n.nodeName!=="#text"||plainText(n)===""));
      case "never":return false;
      case "not":return !s.list.some(c=>this.#matchesComplex(node,c));
      case "is":return s.list.length===0||s.list.some(c=>this.#matchesComplex(node,c));
    }
  }
  #compound(node:HtmlElement,parts:readonly Simple[]):boolean{return parts.every(s=>this.#simple(node,s));}
  /** Whether `node` matches compound `index` of `selector` and everything to its left. */
  #matchesAt(node:HtmlElement,selector:Complex,index:number):boolean{
    if(!this.#compound(node,selector.parts[index]!))return false;
    if(index===0)return true;
    const relation=selector.relations[index-1]!;
    if(relation===">"||relation===" "){
      for(let ancestor=node.parentNode;this.#element(ancestor);ancestor=ancestor.parentNode){
        // Only relational steps count: the subject test per rule and element is bounded by `#ruleChecks`.
        this.#check();
        if(this.#matchesAt(ancestor,selector,index-1))return true;
        if(relation===">")break;
      }
      return false;
    }
    const siblings=this.#elementSiblings(node);
    for(let i=this.#position(node).index-1;i>=0;i--){
      this.#check();
      if(this.#matchesAt(siblings[i]!,selector,index-1))return true;
      if(relation==="+")break;
    }
    return false;
  }
  #matchesComplex(node:HtmlElement,selector:Complex):boolean{return this.#matchesAt(node,selector,selector.parts.length-1);}
  /**
   * The cascaded declarations of one element: matching rules by importance, specificity and order, then
   * its inline style. Custom properties inherit from `parent` and are substituted into every other value.
   */
  apply(node:HtmlElement,inline:Map<string,string>,inlineImportant:ReadonlySet<string>,parent?:Customs):CascadedStyle {
    this.#classesOf(node);
    const values=new Map<string,Value&{specificity:number;order:number}>();
    // Fixed work bound: raised host limits (more rules, more nodes) cannot multiply into unbounded matching.
    if((this.#ruleChecks+=this.#rules.length)>512*limits.parsedNodes)failLimit("selectorMatching");
    for(const rule of this.#rules){const s=rule.selector;if(!this.#matchesComplex(node,s))continue;
      for(const [name,value]of rule.declarations){const prior=values.get(name),replace=!prior||value.important&&!prior.important||value.important===prior.important&&(s.specificity>prior.specificity||s.specificity===prior.specificity&&rule.order>prior.order);if(replace)values.set(name,{...value,specificity:s.specificity,order:rule.order});}
    }
    const cascaded=new Map([...values].map(([name,v])=>[name,v.value]));for(const [name,value]of inline){if(!values.get(name)?.important||inlineImportant.has(name))cascaded.set(name,value);}
    // Custom properties: inherited, then this element's own, each resolved against the others (cycles are invalid).
    const own=new Map([...cascaded].filter(([name])=>customName(name)));
    let customs:Customs=parent??new Map();
    if(own.size){
      const resolved=new Map(customs),stack:string[]=[],cyclic=new Set<string>(),done=new Set<string>();
      const resolve=(name:string):string|null|undefined=>{
        if(!own.has(name)||done.has(name))return resolved.get(name);
        const at=stack.indexOf(name);
        if(at>=0){for(const member of stack.slice(at))cyclic.add(member);return null;}
        // A reference chain deeper than the substitution bound is invalid, like an over-deep var() nesting.
        if(stack.length>=maxSubstitutionDepth){for(const member of stack)cyclic.add(member);return null;}
        stack.push(name);
        const raw=own.get(name)!.trim(),keyword=raw.toLowerCase();
        let value=keyword==="initial"?null:keyword==="inherit"||keyword==="unset"?customs.get(name)??null:substitute(raw,resolve);
        stack.pop();
        if(cyclic.has(name)||value!==null&&boundedBytes(value,maxSubstitutedBytes)>maxSubstitutedBytes)value=null;
        done.add(name);resolved.set(name,value);return value;
      };
      for(const name of own.keys())resolve(name);
      customs=resolved;
    }
    const result=new Map<string,string>();
    for(const [name,raw]of cascaded){
      if(customName(name))continue;
      if(!raw.toLowerCase().includes("var(")){result.set(name,raw);continue;}
      const value=substitute(raw,key=>customs.get(key));
      // Invalid at computed-value time: the declaration is dropped and reported.
      if(value===null){this.#b.loss("unsupported-style");continue;}
      const expanded=expand(name,value);
      if(expanded===null){this.#b.loss("unsupported-style");continue;}
      for(const [key,v]of expanded)result.set(key,v);
    }
    return {values:result,customs};
  }
}

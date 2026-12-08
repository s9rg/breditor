/**
 * Whole-set HTML interchange for multi-root editors (docs/MULTIPLE_ROOTS.md#whole-set-interchange).
 *
 * A root set exports as one HTML fragment: each root, in set order, is a `<section data-breditor-root="id">`
 * holding that root's ordinary bounded semantic HTML export, with its accessible label as `aria-label` and
 * its attributes as one JSON object in `data-breditor-root-attributes`. Import reads the same shape back:
 * each section's content is admitted as one native flow transfer through the owner, with the root's id,
 * label and attributes validated by the root-set rules. Nothing outside a root section is content.
 */
import {Budget,bytes,ConversionFailure,fail,failureResult,limits,resolveHtmlImportLimits} from "./budget.js";
import {createRichInterchange} from "./index.js";
import {importHtmlTree} from "./html_import.js";
import {attribute,htmlTree,isElement,type HtmlElement,type HtmlNode} from "./html_tree.js";
import type {ResolvedInterchangeOptions} from "./safe_url.js";
import type {ClipboardTransfer,InterchangeLoss,InterchangeOptions,InterchangeOwner,InterchangeResult} from "./types.js";

/** Root-set bounds shared with the native set (docs/MULTIPLE_ROOTS.md). */
export const rootSetInterchangeLimits=Object.freeze({roots:64,labelBytes:256,attributes:32,attributeValueBytes:1024} as const);
const rootId=/^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
// C0 and C1 controls and DEL, as the native root label rule refuses them.
const controls=/[\u0000-\u001f\u007f-\u009f]/;

export interface RootSetExportRoot {
  readonly id:string;
  readonly label?:string|null;
  readonly attributes?:Readonly<Record<string,string>>;
  /** The root's clipboard JSON (for example `owner.documentJson()` read through a document selection). */
  readonly clipboardJson:string;
}
export interface ImportedRoot {
  readonly id:string;readonly label:string|null;readonly attributes:Readonly<Record<string,string>>;
  /** Native flow transfer for this root: paste it into the root's editor (or a new empty root). */
  readonly transfer:ClipboardTransfer;
  /** Losses of this root's import alone. */
  readonly losses:readonly InterchangeLoss[];
}
export interface ImportedRootSet {readonly roots:readonly ImportedRoot[]}

function checkMeta(id:unknown,label:unknown,attributes:unknown):{id:string;label:string|null;attributes:Readonly<Record<string,string>>} {
  if(typeof id!=="string"||!rootId.test(id))fail("invalid-source");
  if(label!==undefined&&label!==null&&(typeof label!=="string"||bytes(label)>rootSetInterchangeLimits.labelBytes||controls.test(label)))fail("invalid-source");
  const kept:Record<string,string>={};
  if(attributes!==undefined){
    if(!attributes||typeof attributes!=="object"||Array.isArray(attributes))fail("invalid-source");
    const entries=Object.entries(attributes as Record<string,unknown>);
    if(entries.length>rootSetInterchangeLimits.attributes)fail("invalid-source");
    for(const [key,value] of entries){
      if(!rootId.test(key)||typeof value!=="string"||bytes(value)>rootSetInterchangeLimits.attributeValueBytes)fail("invalid-source");
      kept[key]=value;
    }
  }
  return {id,label:typeof label==="string"?label:null,attributes:Object.freeze(kept)};
}
const escapeAttribute=(value:string)=>value.replace(/&/g,"&amp;").replace(/"/g,"&quot;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
function mergeLosses(lists:readonly (readonly InterchangeLoss[])[]):readonly InterchangeLoss[] {
  const counts=new Map<string,InterchangeLoss>();
  for(const list of lists)for(const loss of list){const seen=counts.get(loss.code);counts.set(loss.code,seen?{...seen,count:seen.count+loss.count}:loss);}
  return Object.freeze([...counts.values()].sort((a,b)=>a.code<b.code?-1:1).map(loss=>Object.freeze({...loss})));
}

/**
 * Export every root, in the given (set) order, as one HTML fragment. Each root uses the ordinary semantic HTML
 * export of `owner` (all roots share one compiled profile); losses are summed across roots.
 */
export function exportRootSetHtml(owner:InterchangeOwner,roots:readonly RootSetExportRoot[],options:Pick<InterchangeOptions,"exportImage">={}):InterchangeResult<string> {
  // An owner without native interchange is a programming error and throws, as createRichInterchange does.
  const interchange=createRichInterchange(owner,options),lists:(readonly InterchangeLoss[])[]=[];
  try{
    if(!Array.isArray(roots)||roots.length===0||roots.length>rootSetInterchangeLimits.roots)fail("invalid-source");
    const seen=new Set<string>(),parts:string[]=[];
    for(const root of roots){
      if(!root||typeof root!=="object")fail("invalid-source");
      const meta=checkMeta(root.id,root.label,root.attributes);
      if(seen.has(meta.id))fail("invalid-source");seen.add(meta.id);
      const exported=interchange.exportHtml(root.clipboardJson);
      if(!exported.ok)return Object.freeze({ok:false,error:exported.error,losses:mergeLosses([...lists,exported.losses])});
      lists.push(exported.losses);
      const label=meta.label===null?"":` aria-label="${escapeAttribute(meta.label)}"`;
      const attributes=Object.keys(meta.attributes).length?` data-breditor-root-attributes="${escapeAttribute(JSON.stringify(meta.attributes))}"`:"";
      parts.push(`<section data-breditor-root="${meta.id}"${label}${attributes}>${exported.value}</section>`);
    }
    const value=parts.join("\n");
    if(value.length>limits.outputBytes||bytes(value)>limits.outputBytes)fail("resource-limit");
    return Object.freeze({ok:true,value,losses:mergeLosses(lists)});
  }catch(error){return Object.freeze({ok:false,error:error instanceof ConversionFailure?error.code:"native-admission",losses:mergeLosses(lists)});}
}

/** Root sections of the parsed source in document order; content outside them is reported, never imported. */
function rootSections(nodes:readonly HtmlNode[],b:Budget):HtmlElement[] {
  const sections:HtmlElement[]=[];let outside=false;
  const visit=(list:readonly HtmlNode[])=>{
    for(const node of list){
      if(!isElement(node)){if(node.nodeName==="#text"&&/\S/.test((node as {value:string}).value))outside=true;continue;}
      if(node.tagName==="section"&&attribute(node,"data-breditor-root")!==undefined){sections.push(node);continue;}
      // Document scaffolding around the sections (html/head/body, a wrapper div) is transparent.
      if(["html","head","body","div","main","article"].includes(node.tagName)){visit(node.childNodes);continue;}
      if(["meta","title","link","style","script","template"].includes(node.tagName))continue;
      outside=true;
    }
  };
  visit(nodes);
  if(outside)b.loss("removed-content");
  return sections;
}

/**
 * Import a whole-set HTML fragment (the shape {@link exportRootSetHtml} writes). Each root section is admitted as
 * one native flow transfer through `owner`; ids must be unique root ids and labels/attributes follow the root-set
 * bounds. A source with no root section fails with `empty`.
 */
export function importRootSetHtml(owner:InterchangeOwner,source:string,options:Pick<InterchangeOptions,"resolveImage"|"htmlImportLimits">={}):InterchangeResult<ImportedRootSet> {
  const admit=owner.admitClipboardRoot;
  if(owner.supportsClipboardInterchange?.()!==true||typeof admit!=="function"||typeof owner.validateClipboard!=="function")throw new TypeError("Matching native clipboard interchange version 1 is required");
  const htmlLimits=resolveHtmlImportLimits(options?.htmlImportLimits),parse=new Budget(htmlLimits),lists:(readonly InterchangeLoss[])[]=[];
  try{
    const policy:ResolvedInterchangeOptions=Object.freeze({...options,linkPolicyVersion:owner.linkPolicyVersion?.()===2?2:1});
    const capabilities=Object.freeze({listNumbering:owner.supportsListNumbering?.()===true,listMarkers:owner.supportsListMarkers?.()===true,textLanguage:owner.supportsTextLanguage?.()===true,
      imageLinks:owner.supportsImageLinks?.()===true,details:owner.supportsDetails?.()===true,mentions:owner.supportsMentions?.()===true,mentionKinds:owner.supportsMentionKinds?.()===true,
      tableCaptions:owner.supportsTableCaptions?.()===true,pageBreaks:owner.supportsPageBreaks?.()===true,bookmarks:owner.supportsBookmarks?.()===true,ruby:owner.supportsRubyAnnotations?.()===true,footnotes:owner.supportsFootnotes?.()===true});
    const sections=rootSections(htmlTree(source,parse),parse);
    if(sections.length===0)fail("empty");
    if(sections.length>rootSetInterchangeLimits.roots)fail("resource-limit");
    const seen=new Set<string>(),roots:ImportedRoot[]=[];
    for(const section of sections){
      let attributes:unknown;
      const raw=attribute(section,"data-breditor-root-attributes");
      if(raw!==undefined){try{attributes=JSON.parse(raw);}catch{fail("invalid-source");}}
      const meta=checkMeta(attribute(section,"data-breditor-root"),attribute(section,"aria-label"),attributes);
      if(seen.has(meta.id))fail("invalid-source");seen.add(meta.id);
      // Each root has its own conversion budget and loss report; the parse bounds cover the whole source.
      const b=new Budget(htmlLimits);
      try{
        const content=importHtmlTree(section.childNodes,b,policy,capabilities);
        const transfer=Object.freeze(admit.call(owner,"flow",content.root));
        const losses=b.losses();lists.push(losses);
        roots.push(Object.freeze({...meta,transfer,losses}));
      }catch(error){lists.push(b.losses());throw error;}
    }
    return Object.freeze({ok:true,value:Object.freeze({roots:Object.freeze(roots)}),losses:mergeLosses([parse.losses(),...lists])});
  }catch(error){
    const failed=failureResult(error,parse.losses());
    return Object.freeze({...failed,losses:mergeLosses([failed.losses,...lists])});
  }
}

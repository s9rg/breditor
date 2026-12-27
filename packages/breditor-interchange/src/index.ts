export type * from "./types.js";
export {htmlPageMetadataLimits,type HtmlPageMetadata,type ImportedHtmlPage} from "./html_page.js";
export {limits as interchangeLimits,htmlImportLimitBounds} from "./budget.js";
export {markdownContentsLimits} from "./markdown_contents.js";
export {type PageRunningContent} from "./page_running.js";
export {emailLimits as emailHtmlLimits,type EmailHtmlOptions,type EmailHtmlPreset,type ResolvedEmailPreset} from "./html_email.js";
export {exportRootSetHtml,exportRootSetMarkdown,importRootSetHtml,importRootSetMarkdown,rootSetInterchangeLimits,type ImportedRoot,type ImportedRootSet,type RootSetExportRoot} from "./root_set.js";
export {createEmailProfile,emailProfileFeatures,emailUnsupportedFeatures,type EmailProfile,type EmailProfileDiagnostic,type EmailProfileFeature,type EmailProfileOptions,type EmailProfileResult} from "./email_profile.js";
/** Conversion grammar revision, independent of native document/history/synchronization protocols. */
export const interchangeContractV1=Object.freeze({version:1,html:"bounded-semantic-html-v1",markdown:"commonmark-tables-strike-tasks-and-sanitized-html-v1",markdownAutolinks:"opt-in-gfm-autolink-literals-autolink-v1",markdownGfm:"opt-in-gfm-0.29-extensions",cellPartitionVersion:1} as const);
import {checkImageReferencePolicy} from "./image_reference.js";
import {withoutEditableRanges} from "./editable_range.js";
import {Budget,bytes,ConversionFailure,fail,failureResult,limits,resolveHtmlImportLimits,sourceWithinBudget} from "./budget.js";
import {documentRoot} from "./docx/convert.js";
import {pageRunningCss,pageRunningOf,type PageRunningContent} from "./page_running.js";
import {importHtmlContent,importHtmlTree} from "./html_import.js";
import {htmlTree,withinImportDepth} from "./html_tree.js";
import {exportEmailRoot,exportHtmlRoot} from "./html_export.js";
import {projectHeadingReferences} from "./heading_cross_references.js";
import {responsiveImageSourceSet} from "./responsive_images.js";
import type {ResolvedInterchangeOptions} from "./safe_url.js";
import type {GeneralHtmlImportPolicy} from "./html_import.js";
import {emailBodyStyle,emailColorScheme,emailColumnWidth,emailContent,emailLayout,emailViewport,resolveEmailPreset,type EmailHtmlOptions} from "./html_email.js";
import {unwrapEmailPresentation} from "./html_email_import.js";
import {htmlPageOpening,readHtmlPageMetadata,type HtmlPageMetadata,type ImportedHtmlPage} from "./html_page.js";
import {exportMarkdownRoot,markdownHtml} from "./markdown.js";
import {resolveMarkdownExport} from "./markdown_contents.js";
import type {Node} from "./wire.js";
import {checkValuePolicy} from "./value_policy.js";
import {resolveExtensionMarks} from "./extension_marks.js";
import type {MarkdownExportOptions,ClipboardTransfer,ImportedAsset,InterchangeImportOptions,InterchangeOptions,InterchangeOwner,InterchangeResult,InterchangeLoss,RichInterchange} from "./types.js";
function nativeInterchange(owner:InterchangeOwner){
  const admit=owner.admitClipboardRoot,validate=owner.validateClipboard;
  if(owner.supportsClipboardInterchange?.()!==true||typeof admit!=="function"||typeof validate!=="function")throw new TypeError("Matching native clipboard interchange version 1 is required");
  return {admit,validate};
}
function ownerCapabilities(owner:InterchangeOwner){
  // Read once: an owner's compiled language never changes. Native admission still decides validity.
  return Object.freeze({listNumbering:owner.supportsListNumbering?.()===true,listMarkers:owner.supportsListMarkers?.()===true,textLanguage:owner.supportsTextLanguage?.()===true,textDirection:owner.supportsTextDirection?.()===true,tableOfContents:owner.supportsTableOfContents?.()===true,htmlComments:owner.supportsHtmlComments?.()===true,embeds:owner.supportsEmbeds?.()===true,customBlocks:owner.supportsCustomBlocks?.()===true,imageLinks:owner.supportsImageLinks?.()===true,details:owner.supportsDetails?.()===true,mentions:owner.supportsMentions?.()===true,mentionKinds:owner.supportsMentionKinds?.()===true,documentTitle:owner.supportsDocumentTitle?.()===true,skipItems:owner.supportsSkipItems?.()===true,generalHtml:():GeneralHtmlImportPolicy|null=>owner.supportsGeneralHtml?.()===true?owner.generalHtmlPolicy?.()??null:null,inlineBookmarks:owner.supportsInlineBookmarks?.()===true,templates:owner.supportsTemplates?.()===true,crossReferences:owner.supportsCrossReferences?.()===true,crossReferenceTargets:owner.supportsCrossReferenceTargets?.()===true,tablePresentation:owner.supportsTablePresentation?.()===true,whiteboards:owner.supportsWhiteboards?.()===true,imageLayout:owner.supportsImageLayout?.()===true,imageReferences:owner.supportsImageReferences?.()===true,notes:owner.supportsNotes?.()===true,layoutTables:owner.supportsLayoutTables?.()===true,tableCaptions:owner.supportsTableCaptions?.()===true,pageBreaks:owner.supportsPageBreaks?.()===true,bookmarks:owner.supportsBookmarks?.()===true,ruby:owner.supportsRubyAnnotations?.()===true,footnotes:owner.supportsFootnotes?.()===true});
}
/** Separate explicit dependency: importing/mounting the editor never enables foreign clipboard admission. */
export function createRichInterchange(owner:InterchangeOwner,options:InterchangeOptions={}):RichInterchange {
  checkValuePolicy(options.valuePolicy);
  // The owner (never host options) selects the link policy: safeLinkV2 for an explicit rich V5 owner.
  const linkPolicyVersion=owner.linkPolicyVersion?.()===2?2 as const:1 as const;
  const {admit,validate}=nativeInterchange(owner),policy:ResolvedInterchangeOptions=Object.freeze({...options,linkPolicyVersion,resolvedExtensionMarks:resolveExtensionMarks(options.extensionMarks,typeof owner.inlineCatalogJson==="function"?()=>owner.inlineCatalogJson!():undefined)}),capabilities=ownerCapabilities(owner);
  if(options.equationNumbers!==undefined&&typeof options.equationNumbers!=="boolean")throw new TypeError("equationNumbers must be a boolean");
  checkImageReferencePolicy(options.imageReferencePolicy);
  const {imageRenditions}=policy;
  const imageSourceSet=imageRenditions?(binding:ImportedAsset,width:unknown)=>responsiveImageSourceSet(imageRenditions,binding,width):undefined;
  const htmlLimits=resolveHtmlImportLimits(options?.htmlImportLimits);
  const run=<T>(work:(b:Budget)=>T,importing=false):InterchangeResult<T>=>{
    const b=new Budget(htmlLimits);try{return Object.freeze({ok:true,value:work(b),losses:b.losses()});}catch(error){return failureResult(error,b.losses(),importing);}
  };
  const importSource=(source:string,b:Budget,target:InterchangeImportOptions={},html=true):ClipboardTransfer=>{const content=importHtmlContent(source,b,policy,html?capabilities:{...capabilities,crossReferences:false}),kind=target.kind??"auto";if(!['auto','flow','grid'].includes(kind))fail("unsupported-content");return Object.freeze(admit.call(owner,kind==="auto"?content.kind:kind,content.root));};
  const exportSource=(source:string):{nodes:Node[];kind:ClipboardTransfer["kind"]}=>{
    sourceWithinBudget(source);const admitted=validate.call(owner,source),record=JSON.parse(admitted.structuredJson) as {document:{root:{children:Node[]}}};return{nodes:record.document.root.children.map(withoutEditableRanges),kind:admitted.kind};
  };
  return Object.freeze({
    importHtml:(source:string,target?:InterchangeImportOptions)=>run(b=>importSource(source,b,target),true),
    importMarkdown:(source:string,target?:InterchangeImportOptions)=>run(b=>{
      const autolinks=target?.autolinks,gfm=target?.gfm;
      if(autolinks!==undefined&&typeof autolinks!=="boolean"||gfm!==undefined&&typeof gfm!=="boolean")fail("unsupported-content");
      return importSource(markdownHtml(source,b,autolinks===true,capabilities.footnotes||capabilities.notes,gfm===true,capabilities.listMarkers,capabilities.htmlComments),b,target,false);
    },true),
    exportHtml:(source:string)=>run(b=>{const sourceContent=exportSource(source);return exportHtmlRoot(sourceContent.nodes,b,policy,sourceContent.kind,capabilities.bookmarks,undefined,imageSourceSet,capabilities.crossReferences?projectHeadingReferences:undefined);}),
    exportMarkdown:(source:string,target?:MarkdownExportOptions)=>run(b=>{
      const contents=resolveMarkdownExport(target);
      const content=exportSource(source);if(content.kind==="text")b.loss("block-structure");return exportMarkdownRoot(content.nodes,b,policy,capabilities.bookmarks,contents,capabilities.crossReferences);
    }),
  });
}

/**
 * Serialize an admitted clipboard snapshot as a complete page with host-supplied metadata. On a rich
 * V6 owner an empty host `title` takes the document title (`breditor/document-title`), if any.
 */
export function exportHtmlPage(owner:InterchangeOwner,clipboardJson:string,metadata:HtmlPageMetadata,
  options:Pick<InterchangeOptions,"exportImage"|"imageRenditions">&HtmlPageExportOptions={}):InterchangeResult<string> {
  let losses:readonly InterchangeLoss[]=Object.freeze([]);
  try{
    const page=metadata?.title===""&&owner.supportsDocumentTitle?.()===true?{...metadata,title:documentTitleOf(owner,clipboardJson)}:metadata;
    const {pageContent,...rest}=options;
    // Rich V6 slice 10: clipboard records never carry the root's running content, so the host passes it.
    const running=pageContent===undefined?"":`<style>${pageRunningCss(checkedPageRunning(pageContent))}</style>`;
    const viewport=rest.imageRenditions?'<meta name="viewport" content="width=device-width, initial-scale=1">':"";
    const opening=htmlPageOpening(page,viewport||running?{head:viewport+running}:{});
    const fragment=createRichInterchange(owner,rest).exportHtml(clipboardJson);
    if(!fragment.ok)return fragment;
    losses=fragment.losses;
    const value=opening+fragment.value+"</body></html>";
    if(value.length>limits.outputBytes||bytes(value)>limits.outputBytes)fail("resource-limit");
    return Object.freeze({ok:true,value,losses});
  }catch(error){return Object.freeze({ok:false,error:error instanceof ConversionFailure?error.code:"native-admission",losses});}
}

/** Options of {@link exportHtmlPage} beyond the interchange image options. */
export interface HtmlPageExportOptions {
  /**
   * Rich V6 running header and footer (`pageRunningContentOf(documentJson)` or the editor's stored content),
   * written as `@page` margin boxes with `counter(page)` and `counter(pages)`. Only Chromium prints them.
   */
  readonly pageContent?:PageRunningContent;
}
/** A document's stored rich V6 running header and footer (`docs/RICH_LANGUAGE_V6.md` slice 10), or `undefined`. */
export function pageRunningContentOf(documentJson:string):PageRunningContent|undefined{
  try{return pageRunningOf(documentRoot(documentJson));}catch{return undefined;}
}
function checkedPageRunning(value:unknown):PageRunningContent{
  if(!value||typeof value!=="object"||Array.isArray(value))fail("unsupported-content");
  const record=value as Record<string,unknown>,keys=["header","footer","firstPageDifferent","firstHeader","firstFooter"];
  if(Object.keys(record).some(key=>!keys.includes(key)))fail("unsupported-content");
  const properties:Record<string,unknown>={};
  for(const [key,local] of [["header","page-header"],["footer","page-footer"],["firstPageDifferent","page-first-different"],["firstHeader","page-first-header"],["firstFooter","page-first-footer"]] as const)if(record[key]!==undefined)properties[`breditor/${local}`]=record[key];
  let invalid=false;const content=pageRunningOf({properties},()=>{invalid=true;});
  if(invalid)fail("unsupported-content");
  return content??{};
}

/** The admitted snapshot's V6 document title text, or "" without one. */
function documentTitleOf(owner:InterchangeOwner,clipboardJson:string):string{
  sourceWithinBudget(clipboardJson);
  const record=JSON.parse(nativeInterchange(owner).validate.call(owner,clipboardJson).structuredJson) as {document:{root:{children:Node[]}}},first=record.document.root.children[0];
  return first?.kind==="element"&&first.type==="breditor/document-title"?first.children.map(run=>run.kind==="text"?run.text:"").join(""):"";
}

const emailOptionFields=new Set(["exportImage","page","preset","generalHtml"]);
/**
 * Serialize an admitted clipboard snapshot as email HTML: every presentation is an inline `style`
 * (no `<style>`, class-based styling, script or event handler). With `page` the result is a
 * complete page, and `preset` adds the centered fixed-width layout and preheader.
 */
export function exportEmailHtml(owner:InterchangeOwner,clipboardJson:string,options:EmailHtmlOptions={}):InterchangeResult<string> {
  const budget=new Budget();
  try{
    if(!options||typeof options!=="object"||Array.isArray(options)||Object.keys(options).some(name=>!emailOptionFields.has(name)))fail("unsupported-content");
    const {exportImage,page,preset,generalHtml}=options;
    if(generalHtml!==undefined&&typeof generalHtml!=="boolean"||exportImage!==undefined&&typeof exportImage!=="function"||preset!==undefined&&page===undefined)fail("unsupported-content");
    const layout=preset===undefined?undefined:resolveEmailPreset(preset);
    const opening=page===undefined?"":htmlPageOpening(page,layout?{head:emailColorScheme+emailViewport,bodyStyle:emailBodyStyle(layout)}:{head:emailColorScheme});
    const {validate}=nativeInterchange(owner);
    sourceWithinBudget(clipboardJson);
    const admitted=validate.call(owner,clipboardJson),record=JSON.parse(admitted.structuredJson) as {document:{root:{children:Node[]}}};
    // The page direction (validated by `htmlPageOpening`) is the base direction of every block.
    const raw=page?.direction,direction=raw==="ltr"||raw==="rtl"||raw==="auto"?raw:undefined;
    const body=emailContent(exportEmailRoot(record.document.root.children.map(withoutEditableRanges),budget,Object.freeze({...(exportImage?{exportImage}:{}),linkPolicyVersion:owner.linkPolicyVersion?.()===2?2:1} as ResolvedInterchangeOptions),admitted.kind,owner.supportsBookmarks?.()===true,direction??"ltr",generalHtml===true,emailColumnWidth(layout)),direction);
    const value=page===undefined?body:opening+(layout?emailLayout(layout,body,direction==="rtl"?"right":"left"):body)+"</body></html>";
    if(value.length>limits.outputBytes||bytes(value)>limits.outputBytes)fail("resource-limit");
    // Import depth bound only: the content root and preset tables add element levels, so
    // output deeper than the import depth bound fails here instead of on re-import.
    withinImportDepth(value);
    return Object.freeze({ok:true,value,losses:budget.losses()});
  }catch(error){return Object.freeze({ok:false,error:error instanceof ConversionFailure?error.code:"native-admission",losses:budget.losses()});}
}

/** Stage a complete page's host metadata and admit its body as ordinary native flow. */
export function importHtmlPage(owner:InterchangeOwner,source:string,
  options:Pick<InterchangeOptions,"resolveImage"|"htmlImportLimits">={}):InterchangeResult<ImportedHtmlPage> {
  const budget=new Budget(resolveHtmlImportLimits(options?.htmlImportLimits));
  try{
    const {admit}=nativeInterchange(owner),policy:ResolvedInterchangeOptions=Object.freeze({...options,linkPolicyVersion:owner.linkPolicyVersion?.()===2?2:1}),capabilities=ownerCapabilities(owner);
    const nodes=htmlTree(source,budget),email=unwrapEmailPresentation(nodes),metadata=readHtmlPageMetadata(nodes,budget);
    const body=Object.freeze(admit.call(owner,"flow",importHtmlTree(nodes,budget,policy,capabilities).root));
    return Object.freeze({ok:true,value:Object.freeze({metadata,body,...(email?{email}:{})}),losses:budget.losses()});
  }catch(error){return failureResult(error,budget.losses());}
}

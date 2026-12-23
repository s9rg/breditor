/**
 * `@breditor/interchange/docx`: explicit, self-contained DOCX (ECMA-376 WordprocessingML) export of
 * a native rich document. Separate entry point: it imports no HTML/Markdown parser, performs no
 * network or storage access, and never loads unless a host imports it. See docs/DOCUMENT_CONVERSION.md.
 */
import {ConversionFailure} from "./budget.js";
import {MediaContentIndex} from "./media_content.js";
import {loadWhiteboardImages,type WhiteboardImageHook,type WhiteboardImageLoader} from "./whiteboard_fallback.js";
import {isCanonicalLanguageTagV1} from "./language_tag.js";
import {collectImageBindings,documentRoot,docxLimits,DocxWriter,esc,LossLedger,type DocxImageBinding,type DocxLoss,type JsonElement} from "./docx/convert.js";
import {rootIdPattern,rootSetInterchangeLimits} from "./root_set_limits.js";
import {appXml,contentTypes,coreXml,documentRels,documentXml,docxContentType,footnotesXml,ns,numberingXml,packageRels,pageMargin,pageSizes,relType,settingsXml,stylesXml,xmlDeclaration} from "./docx/parts.js";
import {docxRunningParts,pageRunningOf} from "./page_running.js";
import {listQuoteStyle,listQuoteStylesXml} from "./docx/quote_style.js";
import {zipStore,type ZipEntry} from "./docx/zip.js";
import {ContentsCollector,docxContentsLimits,resolveContents,type DocxContentsOptions,type ResolvedContents} from "./docx/contents.js";
export type {DocxImageBinding,DocxLoss,DocxLossCode} from "./docx/convert.js";
export type {DocxContentsOptions} from "./docx/contents.js";
export type {WhiteboardImageHook,WhiteboardImageLoader} from "./whiteboard_fallback.js";
export {docxLimits,docxContentType,docxContentsLimits};
/** Contract revision of the DOCX writer's fidelity map (independent of interchange HTML/Markdown). */
export const docxContractV1=Object.freeze({version:1,format:"ecma-376-transitional-wordprocessingml",zip:"store-only-fixed-timestamp-v1"} as const);
export type DocxErrorCode="invalid-source"|"resource-limit"|"asset-policy";
export type DocxResult<T>=Readonly<{ok:true;value:T;losses:readonly DocxLoss[]}>|Readonly<{ok:false;error:DocxErrorCode;losses:readonly DocxLoss[]}>;
export interface DocxExportOptions {
  /** Synchronous host lookup of image bytes for one immutable native asset binding. `undefined`
   * reports `image-reference` and keeps the alt text; PNG, JPEG and GIF are embedded, any other
   * signature reports `image-format`. The library never fetches. Throwing fails with `asset-policy`. */
  readonly image?:(binding:DocxImageBinding)=>Uint8Array|undefined;
  /** Rich V6 slice 21: rasterize a board's SVG to PNG, JPEG or GIF bytes, placed as a picture above its text list
   * (Office SVG needs a raster fallback and Breditor ships no rasterizer). `undefined` keeps the text only;
   * throwing fails with `asset-policy`. */
  readonly exportWhiteboardImage?:WhiteboardImageHook;
  /** Optional `dc:title` (at most 1,024 characters). */
  readonly title?:string;
  /** Canonical BCP 47 tag for the document default language (`w:lang` in docDefaults). */
  readonly language?:string;
  /** Page geometry with 1-inch margins; default `letter`. */
  readonly pageSize?:"letter"|"a4";
  /** Opt-in table of contents as a Word `TOC` field whose cached result already lists hyperlinked
   * headings. `true` uses the defaults. Validated before the document is read: any malformed value
   * fails with `invalid-source`. Omitted or `false` keeps the original output byte for byte. */
  readonly contents?:boolean|DocxContentsOptions;
}
export interface DocxAsyncExportOptions extends Omit<DocxExportOptions,"image"|"exportWhiteboardImage"> {
  /** {@link DocxExportOptions.exportWhiteboardImage}, which may also be asynchronous; called once per distinct board. */
  readonly exportWhiteboardImage?:WhiteboardImageLoader;
  /** Called once per distinct binding, in document order. Returned bytes are copied before the next lookup. */
  readonly loadImage?:(binding:DocxImageBinding)=>Promise<Uint8Array|ArrayBuffer|Blob|undefined>|Uint8Array|ArrayBuffer|Blob|undefined;
}
const failure=(error:unknown,losses:readonly DocxLoss[]):DocxResult<never>=>{
  if(error instanceof ConversionFailure&&["invalid-source","resource-limit","asset-policy"].includes(error.code))return Object.freeze({ok:false,error:error.code as DocxErrorCode,losses});
  if(error instanceof RangeError)return Object.freeze({ok:false,error:"resource-limit",losses});
  return Object.freeze({ok:false,error:"invalid-source",losses});
};
function validatePageOptions(title:unknown,pageSize:unknown,contents:unknown):ResolvedContents|undefined {
  const resolved=resolveContents(contents);
  if(title!==undefined&&(typeof title!=="string"||title.length>1024))throw new ConversionFailure("invalid-source");
  if(pageSize!=="letter"&&pageSize!=="a4")throw new ConversionFailure("invalid-source");
  return resolved;
}
/** Distinct image bindings in document order, so a host can preload bytes before `exportDocx`. */
export function docxImageBindings(documentJson:string):DocxResult<readonly DocxImageBinding[]> {
  try{return Object.freeze({ok:true,value:Object.freeze(collectImageBindings(documentRoot(documentJson))),losses:Object.freeze([])});}
  catch(error){return failure(error,Object.freeze([]));}
}
/**
 * Convert native document JSON (an editor view's `documentJson`, a `breditor/document` record, a
 * clipboard `structuredJson` or the root element itself) into DOCX bytes. Deterministic: identical
 * input and image bytes give identical output bytes.
 */
export function exportDocx(documentJson:string,options:DocxExportOptions={}):DocxResult<Uint8Array> {
  return writePackage(options,()=>{const root=documentRoot(documentJson);return {roots:[root],body:writer=>writer.body(root)};});
}
/** One whole-set root for {@link exportRootSetDocx}: its root id and its native document JSON. */
export interface DocxRootSetRoot {
  readonly id:string;
  /** Native document JSON of the root, in any shape {@link exportDocx} accepts. */
  readonly documentJson:string;
}
export interface DocxRootSetOptions extends DocxExportOptions {
  /** `"page"` starts every root after the first on a new page; default `"none"`. */
  readonly rootBreak?:"none"|"page";
}
/**
 * Convert a whole root set (docs/MULTIPLE_ROOTS.md#whole-set-interchange), in the given set order, into one DOCX
 * package. Each root's blocks sit inside a hidden bookmark `_BreditorRoot<n>` (1-based set position); numbering,
 * styles, images and footnotes are shared, internal links resolve within their own root, and an opt-in or V6
 * contents block lists the headings of every root. Root ids follow the set rules (unique, at most 64), and the roots'
 * document JSON together stays within one document's bound (`docxLimits.documentChars`). Labels and attributes are
 * not part of a Word document and are not written; the first V6 document title fills an absent `title`.
 * Deterministic, like {@link exportDocx}.
 */
export function exportRootSetDocx(roots:readonly DocxRootSetRoot[],options:DocxRootSetOptions={}):DocxResult<Uint8Array> {
  return writePackage(options,()=>{
    const rootBreak=options.rootBreak??"none";
    if(rootBreak!=="none"&&rootBreak!=="page")throw new ConversionFailure("invalid-source");
    if(!Array.isArray(roots)||roots.length===0||roots.length>rootSetInterchangeLimits.roots)throw new ConversionFailure("invalid-source");
    const seen=new Set<string>();let chars=0;
    for(const root of roots){
      if(!root||typeof root!=="object"||typeof root.id!=="string"||!rootIdPattern.test(root.id)||seen.has(root.id)||typeof root.documentJson!=="string")throw new ConversionFailure("invalid-source");
      seen.add(root.id);
      // The whole set shares one document's source bound.
      if((chars+=root.documentJson.length)>docxLimits.documentChars)throw new ConversionFailure("resource-limit");
    }
    const parsed=roots.map(root=>documentRoot(root.documentJson));
    return {roots:parsed,body:writer=>writer.rootSetBody(parsed,rootBreak==="page")};
  });
}
function writePackage(options:DocxExportOptions,read:()=>{roots:readonly JsonElement[];body:(writer:DocxWriter)=>string}):DocxResult<Uint8Array> {
  let ledger=new LossLedger();
  try{
    const title=options.title,language=options.language,pageSize=options.pageSize??"letter";
    const resolved=validatePageOptions(title,pageSize,options.contents),contents=resolved&&new ContentsCollector(resolved);
    const image=options.image,board=options.exportWhiteboardImage;
    if(image!==undefined&&typeof image!=="function"||board!==undefined&&typeof board!=="function")return failure(new ConversionFailure("asset-policy"),ledger.list());
    const source=read(),page=pageSizes[pageSize];
    // Rich V6 contents blocks list the headings through the same collector (the opt-in one when present).
    const blockContents=source.roots.some(root=>hasContentsBlock(root,0))?contents??new ContentsCollector({title:"",minLevel:1,maxLevel:6,updateFields:false}):undefined;
    const writer=new DocxWriter({
      image:image===undefined?undefined:binding=>Reflect.apply(image,options,[binding]),
      whiteboardImage:board===undefined?undefined:svg=>Reflect.apply(board,options,[svg]),
      contentWidthTwips:page.width-2*pageMargin,
      listQuoteStyleId:level=>listQuoteStyle(level).id,
      contents,
      blockContents,
    });ledger=writer.losses;
    let lang:string|undefined;
    if(language!==undefined){if(isCanonicalLanguageTagV1(language))lang=language;else ledger.add("unsupported-attribute");}
    const body=source.body(writer);
    const encoder=new TextEncoder(),xml=(name:string,text:string):ZipEntry=>({name,data:encoder.encode(text)});
    const extensions=new Map<string,string>();for(const m of writer.media)extensions.set(m.image.extension,m.image.contentType);
    // A V6 document title fills an absent host `title` (`dc:title`).
    const coreTitle=title??writer.documentTitle;
    const titleXml=coreTitle!==undefined?esc(coreTitle.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,"")):undefined;
    const footnotes=writer.footnotes.length>0,endnotes=writer.endnotes.length>0,rich=writer.footnotes.some(entry=>"note" in entry);
    // Rich V6 slice 10: a single document's stored running header and footer become header/footer parts.
    const running=source.roots.length===1?pageRunningOf(source.roots[0]!,()=>ledger.add("unsupported-attribute")):undefined;
    const runningParts=running?docxRunningParts(running,ns.w,ns.r,xmlDeclaration):[];
    const references=runningParts.map(part=>{
      const id=`rId${writer.rels.length+1}`;writer.rels.push({id,type:relType[part.kind],target:part.name,external:false});
      return `<w:${part.kind}Reference w:type="${part.type}" r:id="${id}"/>`;
    });
    const entries:ZipEntry[]=[
      xml("[Content_Types].xml",contentTypes([...extensions].sort(([a],[b])=>a<b?-1:1).map(([extension,contentType])=>({extension,contentType})),footnotes,endnotes,runningParts.map(part=>[part.kind,part.name] as const))),
      xml("_rels/.rels",packageRels),
      xml("docProps/core.xml",coreXml(titleXml,lang)),
      xml("docProps/app.xml",appXml),
      xml("word/document.xml",documentXml(body,page,references.join(""),running?.firstPageDifferent===true,endnotes)),
      ...runningParts.map(part=>xml(`word/${part.name}`,part.xml)),
      xml("word/styles.xml",stylesXml(lang,contents!==undefined||writer.blockContents!==undefined,listQuoteStylesXml(writer.listQuoteLevels),writer.documentTitle!==undefined,writer.tableSeparator,writer.explicitTableCaption,writer.layoutTable)),
      xml("word/numbering.xml",numberingXml(writer.abstracts,writer.nums)),
      xml("word/settings.xml",settingsXml(resolved?.updateFields===true,footnotes,endnotes)),
      ...(footnotes?[xml("word/footnotes.xml",footnotesXml(writer.footnoteBodies(),"footnote",rich))]:[]),
      // Rich V6 notes: endnotes, and the relationships of links and images inside note bodies.
      ...(endnotes?[xml("word/endnotes.xml",footnotesXml(writer.endnoteBodies(),"endnote",true))]:[]),
      ...(writer.noteRels.footnotes.length?[xml("word/_rels/footnotes.xml.rels",documentRels(writer.noteRels.footnotes))]:[]),
      ...(writer.noteRels.endnotes.length?[xml("word/_rels/endnotes.xml.rels",documentRels(writer.noteRels.endnotes))]:[]),
      xml("word/_rels/document.xml.rels",documentRels(writer.rels)),
      ...writer.media.map(m=>({name:`word/media/${m.name}`,data:m.data})),
    ];
    return Object.freeze({ok:true,value:zipStore(entries),losses:ledger.list()});
  }catch(error){return failure(error,ledger.list());}
}
/** Load every distinct image binding through an asynchronous host loader, then `exportDocx`. */
export async function exportDocxWithImages(documentJson:string,options:DocxAsyncExportOptions={}):Promise<DocxResult<Uint8Array>> {
  const {loadImage,...rest}=options;
  try{validatePageOptions(rest.title,rest.pageSize??"letter",rest.contents);}catch(error){return failure(error,Object.freeze([]));}
  const bindings=docxImageBindings(documentJson);if(!bindings.ok)return bindings;
  const loaded=await loadImages(bindings.value,loadImage,options);if(!(loaded instanceof Map))return loaded;
  const {exportWhiteboardImage:boards,...plain}=rest;let board:WhiteboardImageHook|undefined;
  if(boards!==undefined){try{board=await loadWhiteboardImages(documentRoot(documentJson),boards,options,docxLimits);}catch(error){return failure(error,Object.freeze([]));}}
  return exportDocx(documentJson,{...plain,...(board?{exportWhiteboardImage:board}:{}),image:binding=>loaded.get(`${binding.asset}\u0000${binding.generation}`)});
}
/** {@link exportRootSetDocx} with an asynchronous image loader, called once per distinct binding across the set. */
export async function exportRootSetDocxWithImages(roots:readonly DocxRootSetRoot[],options:Omit<DocxRootSetOptions,"image">&Pick<DocxAsyncExportOptions,"loadImage">={}):Promise<DocxResult<Uint8Array>> {
  const {loadImage,...rest}=options;
  try{validatePageOptions(rest.title,rest.pageSize??"letter",rest.contents);}catch(error){return failure(error,Object.freeze([]));}
  if(!Array.isArray(roots)||roots.length===0||roots.length>rootSetInterchangeLimits.roots)return failure(new ConversionFailure("invalid-source"),[]);
  const seen=new Set<string>(),all:DocxImageBinding[]=[];let chars=0;
  for(const root of roots){
    if(!root||typeof root!=="object"||typeof root.documentJson!=="string")return failure(new ConversionFailure("invalid-source"),[]);
    if((chars+=root.documentJson.length)>docxLimits.documentChars)return failure(new ConversionFailure("resource-limit"),[]);
    const bindings=docxImageBindings(root.documentJson);if(!bindings.ok)return bindings;
    for(const binding of bindings.value){const key=`${binding.asset}\u0000${binding.generation}`;if(!seen.has(key)){seen.add(key);all.push(binding);}}
  }
  const loaded=await loadImages(all,loadImage,options);if(!(loaded instanceof Map))return loaded;
  const {exportWhiteboardImage:boards,...plain}=rest as typeof rest&{exportWhiteboardImage?:WhiteboardImageLoader};let board:WhiteboardImageHook|undefined;
  if(boards!==undefined){
    const hooks:WhiteboardImageHook[]=[];
    try{for(const root of roots)hooks.push(await loadWhiteboardImages(documentRoot(root.documentJson),boards,options,docxLimits));}catch(error){return failure(error,Object.freeze([]));}
    board=svg=>{for(const hook of hooks){const bytes=hook(svg);if(bytes!==undefined)return bytes;}return undefined;};
  }
  return exportRootSetDocx(roots,{...plain,...(board?{exportWhiteboardImage:board}:{}),image:binding=>loaded.get(`${binding.asset}\u0000${binding.generation}`)});
}
async function loadImages(bindings:readonly DocxImageBinding[],loadImage:DocxAsyncExportOptions["loadImage"],options:unknown):Promise<Map<string,Uint8Array|undefined>|DocxResult<never>> {
  const loaded=new Map<string,Uint8Array|undefined>();
  if(loadImage!==undefined){
    if(typeof loadImage!=="function")return failure(new ConversionFailure("asset-policy"),[]);
    let total=0;const seen=new MediaContentIndex<{data:Uint8Array}>();
    for(const binding of bindings){
      let value:Uint8Array|ArrayBuffer|Blob|undefined;
      try{value=await Reflect.apply(loadImage,options,[binding]);}catch{return failure(new ConversionFailure("asset-policy"),[]);}
      try{
        let bytes:Uint8Array|undefined;
        if(value===undefined)bytes=undefined;
        else if(value instanceof Uint8Array)bytes=value;
        else if(value instanceof ArrayBuffer)bytes=new Uint8Array(value);
        else if(typeof Blob!=="undefined"&&value instanceof Blob){
          if(value.size>docxLimits.imageBytes)return failure(new ConversionFailure("resource-limit"),[]);
          bytes=new Uint8Array(await value.arrayBuffer());
        }else return failure(new ConversionFailure("asset-policy"),[]);
        if(bytes&&bytes.length>docxLimits.imageBytes)return failure(new ConversionFailure("resource-limit"),[]);
        // Bytes another binding already loaded count once (the writer packages them as one part).
        const same=bytes&&seen.find(bytes);if(same){loaded.set(`${binding.asset}\u0000${binding.generation}`,same.data);continue;}
        if(bytes&&(total+=bytes.length)>docxLimits.totalImageBytes)return failure(new ConversionFailure("resource-limit"),[]);
        loaded.set(`${binding.asset}\u0000${binding.generation}`,bytes===undefined?undefined:seen.add({data:new Uint8Array(bytes)}).data);
      }catch{return failure(new ConversionFailure("asset-policy"),[]);}
    }
  }
  return loaded;
}

/** Whether a rich V6 contents block occurs in `node` (bounded like the converter's depth limit). */
function hasContentsBlock(node:unknown,depth:number):boolean {
  if(depth>64||typeof node!=="object"||node===null)return false;
  const record=node as {kind?:unknown;type?:unknown;children?:unknown};
  if(record.kind!=="element")return false;
  if(record.type==="breditor/table-of-contents")return true;
  return Array.isArray(record.children)&&record.children.some(child=>hasContentsBlock(child,depth+1));
}

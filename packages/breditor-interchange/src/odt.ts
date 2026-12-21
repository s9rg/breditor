/**
 * `@breditor/interchange/odt`: explicit, self-contained OpenDocument Text (ODF 1.3) export of a native rich
 * document. Separate entry point: it imports no HTML/Markdown parser, performs no network or storage access,
 * and never loads unless a host imports it. See docs/DOCUMENT_CONVERSION.md#odt-export.
 */
import {ConversionFailure} from "./budget.js";
import {MediaContentIndex} from "./media_content.js";
import {loadWhiteboardImages,type WhiteboardImageHook,type WhiteboardImageLoader} from "./whiteboard_fallback.js";
import {isCanonicalLanguageTagV1} from "./language_tag.js";
import {collectImageBindings,documentRoot,esc,type DocxImageBinding,type DocxLoss,type DocxLossCode} from "./docx/convert.js";
import {zipStore,type ZipEntry} from "./docx/zip.js";
import {OdtWriter,odtLimits} from "./odt/convert.js";
import {contentXml,manifestXml,metaXml,odtContentType,pageMarginInches,pageSizes,stylesXml} from "./odt/parts.js";
import {odtRunningMasterContent,pageRunningOf} from "./page_running.js";
export {odtLimits,odtContentType};
/** Contract revision of the ODT writer's fidelity map. */
export const odtContractV1=Object.freeze({version:1,format:"odf-1.3-text",zip:"store-only-fixed-timestamp-v1"} as const);
export type OdtImageBinding=DocxImageBinding;
export type OdtLossCode=Exclude<DocxLossCode,"contents-entry">;
export type OdtLoss=DocxLoss&{readonly code:OdtLossCode};
export type OdtErrorCode="invalid-source"|"resource-limit"|"asset-policy";
export type OdtResult<T>=Readonly<{ok:true;value:T;losses:readonly OdtLoss[]}>|Readonly<{ok:false;error:OdtErrorCode;losses:readonly OdtLoss[]}>;
export interface OdtExportOptions {
  /** Synchronous host lookup of image bytes for one immutable native asset binding. `undefined` reports
   * `image-reference` and keeps the alt text; PNG, JPEG and GIF are embedded under `Pictures/`, any other
   * signature reports `image-format`. The library never fetches. Throwing fails with `asset-policy`. */
  readonly image?:(binding:OdtImageBinding)=>Uint8Array|undefined;
  /** Rich V6 slice 21: rasterize a board's SVG (see `DocxExportOptions.exportWhiteboardImage`). */
  readonly exportWhiteboardImage?:WhiteboardImageHook;
  /** Optional `dc:title` (at most 1,024 characters). */
  readonly title?:string;
  /** Canonical BCP 47 tag for the document default language. */
  readonly language?:string;
  /** Page geometry with 1-inch margins; default `letter`. */
  readonly pageSize?:"letter"|"a4";
}
export interface OdtAsyncExportOptions extends Omit<OdtExportOptions,"image"|"exportWhiteboardImage"> {
  /** {@link OdtExportOptions.exportWhiteboardImage}, which may also be asynchronous; called once per distinct board. */
  readonly exportWhiteboardImage?:WhiteboardImageLoader;
  /** Called once per distinct binding, in document order. Returned bytes are copied before the next lookup. */
  readonly loadImage?:(binding:OdtImageBinding)=>Promise<Uint8Array|ArrayBuffer|Blob|undefined>|Uint8Array|ArrayBuffer|Blob|undefined;
}
const failure=(error:unknown,losses:readonly OdtLoss[]):OdtResult<never>=>{
  if(error instanceof ConversionFailure&&["invalid-source","resource-limit","asset-policy"].includes(error.code))return Object.freeze({ok:false,error:error.code as OdtErrorCode,losses});
  if(error instanceof RangeError)return Object.freeze({ok:false,error:"resource-limit",losses});
  return Object.freeze({ok:false,error:"invalid-source",losses});
};
function validate(title:unknown,pageSize:unknown):void {
  if(title!==undefined&&(typeof title!=="string"||title.length>1024))throw new ConversionFailure("invalid-source");
  if(pageSize!=="letter"&&pageSize!=="a4")throw new ConversionFailure("invalid-source");
}
/** Distinct image bindings in document order, so a host can preload bytes before `exportOdt`. */
export function odtImageBindings(documentJson:string):OdtResult<readonly OdtImageBinding[]> {
  try{return Object.freeze({ok:true,value:Object.freeze(collectImageBindings(documentRoot(documentJson))),losses:Object.freeze([])});}
  catch(error){return failure(error,Object.freeze([]));}
}
/**
 * Convert native document JSON (a view's `documentJson`, a `breditor/document` record, a clipboard
 * `structuredJson` or the root element) into ODT bytes: `mimetype` first and uncompressed, then the
 * manifest, `content.xml`, `styles.xml`, `meta.xml` and pictures. Deterministic: identical input and
 * image bytes give identical output bytes.
 */
export function exportOdt(documentJson:string,options:OdtExportOptions={}):OdtResult<Uint8Array> {
  let writer:OdtWriter|undefined;
  const losses=()=>(writer?.losses.list()??Object.freeze([])) as readonly OdtLoss[];
  try{
    const title=options.title,language=options.language,pageSize=options.pageSize??"letter";
    validate(title,pageSize);
    const image=options.image,board=options.exportWhiteboardImage;
    if(image!==undefined&&typeof image!=="function"||board!==undefined&&typeof board!=="function")return failure(new ConversionFailure("asset-policy"),[]);
    const root=documentRoot(documentJson),page=pageSizes[pageSize];
    writer=new OdtWriter({image:image===undefined?undefined:binding=>Reflect.apply(image,options,[binding]),whiteboardImage:board===undefined?undefined:svg=>Reflect.apply(board,options,[svg]),contentWidthInches:page.width-2*pageMarginInches});
    let lang:string|undefined;
    if(language!==undefined){if(isCanonicalLanguageTagV1(language))lang=language;else writer.losses.add("unsupported-attribute");}
    const body=writer.body(root);
    // Rich V6 slice 10: the stored running header and footer become the master page's header and footer.
    const ledger=writer.losses,running=pageRunningOf(root,()=>ledger.add("unsupported-attribute"));
    const encoder=new TextEncoder(),xml=(name:string,text:string):ZipEntry=>({name,data:encoder.encode(text)});
    const titleXml=title!==undefined?esc(title.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g,"")):undefined;
    const entries:ZipEntry[]=[
      xml("mimetype",odtContentType),
      xml("META-INF/manifest.xml",manifestXml(writer.pictures.map(p=>({name:p.name,contentType:p.image.contentType})))),
      xml("content.xml",contentXml(writer.automaticStyles(),body)),
      xml("styles.xml",stylesXml(page,lang,writer.endnotes>0,running?odtRunningMasterContent(running):"")),
      xml("meta.xml",metaXml(titleXml,lang)),
      ...writer.pictures.map(p=>({name:p.name,data:p.data})),
    ];
    return Object.freeze({ok:true,value:zipStore(entries),losses:losses()});
  }catch(error){return failure(error,losses());}
}
/** Load every distinct image binding through an asynchronous host loader, then `exportOdt`. */
export async function exportOdtWithImages(documentJson:string,options:OdtAsyncExportOptions={}):Promise<OdtResult<Uint8Array>> {
  const {loadImage,...rest}=options;
  try{validate(rest.title,rest.pageSize??"letter");}catch(error){return failure(error,[]);}
  const bindings=odtImageBindings(documentJson);if(!bindings.ok)return bindings;
  const loaded=new Map<string,Uint8Array|undefined>();
  if(loadImage!==undefined){
    if(typeof loadImage!=="function")return failure(new ConversionFailure("asset-policy"),[]);
    let total=0;const seen=new MediaContentIndex<{data:Uint8Array}>();
    for(const binding of bindings.value){
      let value:Uint8Array|ArrayBuffer|Blob|undefined;
      try{value=await Reflect.apply(loadImage,options,[binding]);}catch{return failure(new ConversionFailure("asset-policy"),[]);}
      try{
        let bytes:Uint8Array|undefined;
        if(value===undefined)bytes=undefined;
        else if(value instanceof Uint8Array)bytes=value;
        else if(value instanceof ArrayBuffer)bytes=new Uint8Array(value);
        else if(typeof Blob!=="undefined"&&value instanceof Blob){if(value.size>odtLimits.imageBytes)return failure(new ConversionFailure("resource-limit"),[]);bytes=new Uint8Array(await value.arrayBuffer());}
        else return failure(new ConversionFailure("asset-policy"),[]);
        if(bytes&&bytes.length>odtLimits.imageBytes)return failure(new ConversionFailure("resource-limit"),[]);
        // Bytes another binding already loaded count once (the writer packages them as one part).
        const same=bytes&&seen.find(bytes);if(same){loaded.set(`${binding.asset}\u0000${binding.generation}`,same.data);continue;}
        if(bytes&&(total+=bytes.length)>odtLimits.totalImageBytes)return failure(new ConversionFailure("resource-limit"),[]);
        loaded.set(`${binding.asset}\u0000${binding.generation}`,bytes===undefined?undefined:seen.add({data:new Uint8Array(bytes)}).data);
      }catch{return failure(new ConversionFailure("asset-policy"),[]);}
    }
  }
  const {exportWhiteboardImage:boards,...plain}=rest;let board:WhiteboardImageHook|undefined;
  if(boards!==undefined){try{board=await loadWhiteboardImages(documentRoot(documentJson),boards,options,odtLimits);}catch(error){return failure(error,[]);}}
  return exportOdt(documentJson,{...plain,...(board?{exportWhiteboardImage:board}:{}),image:binding=>loaded.get(`${binding.asset}\u0000${binding.generation}`)});
}

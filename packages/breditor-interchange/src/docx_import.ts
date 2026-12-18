/**
 * `@breditor/interchange/docx-import`: explicit, self-contained DOCX (ECMA-376 transitional
 * WordprocessingML) import into a native rich clipboard transfer. Separate opt-in entry point: it
 * imports neither the HTML/Markdown parser graph nor the DOCX writer, performs no network or
 * storage access and never loads unless a host imports it. See docs/DOCUMENT_CONVERSION.md.
 *
 * The archive is read with a bounded ZIP reader (STORE/DEFLATE through the platform
 * `DecompressionStream`), parts with a bounded non-validating XML reader that refuses DTDs, and the
 * mapped node records are admitted by the owner's native `admitClipboardRoot` exactly as HTML
 * import results are. Every unrepresentable feature is reported as an aggregated loss.
 */
import {Budget,ConversionFailure,fail} from "./budget.js";
import {rootJson} from "./wire.js";
import {sniffImage} from "./docx/image.js";
import {DocxPackage,NS,REL,resolvePart} from "./docx_import/package.js";
import {docxZipLimits} from "./docx_import/zip.js";
import {child,children,elements,isEl,attr,docxXmlLimits,type XmlElement} from "./docx_import/xml.js";
import {Numbering,Styles} from "./docx_import/styles.js";
import {DocxConverter,ImportLosses,type DocxImportLoss,type DocxNotePart,type ImportCapabilities,type ResolvedImage,type TrackedChangePolicy} from "./docx_import/convert.js";
import type {ClipboardTransfer,ImportedAsset,InterchangeOwner} from "./types.js";
import {checkValuePolicy,type InterchangeValuePolicy} from "./value_policy.js";
export type {DocxImportLoss,DocxImportLossCode,TrackedChangePolicy} from "./docx_import/convert.js";
export type {InterchangeValuePolicy} from "./value_policy.js";
export type {PageRunningContent} from "./page_running.js";
export {readDocxPageContent} from "./docx_import/page_running.js";

/** Contract revision of the DOCX reader's fidelity map (independent of interchange HTML/Markdown). */
export const docxImportContractV1=Object.freeze({version:1,format:"ecma-376-transitional-wordprocessingml",zip:"store-deflate-raw-bounded-v1",xml:"no-dtd-bounded-v1"} as const);
export const docxImportLimits=Object.freeze({
  ...docxZipLimits,
  xmlPartChars:docxXmlLimits.partChars,xmlElements:docxXmlLimits.elements,xmlDepth:docxXmlLimits.depth,
  /** Distinct images offered to the host, bytes per image and across images (the DOCX export bounds). */
  images:256,imageBytes:10*1024*1024,totalImageBytes:64*1024*1024,
});
export type DocxImportErrorCode="invalid-source"|"resource-limit"|"empty"|"unsupported-content"|"asset-policy"|"native-admission";
export type DocxImportResult<T>=Readonly<{ok:true;value:T;losses:readonly DocxImportLoss[]}>|Readonly<{ok:false;error:DocxImportErrorCode;losses:readonly DocxImportLoss[]}>;
/** One embedded image offered to the host. Bytes are a private copy; the type comes from the signature. */
export interface DocxImportImage {
  readonly bytes:Uint8Array;
  readonly contentType:"image/png"|"image/jpeg"|"image/gif";
  /** Intrinsic pixel size from the image header. */
  readonly width:number;readonly height:number;
}
export interface DocxImportOptions {
  /** Host image admission, called once per distinct embedded PNG/JPEG/GIF part in document order.
   * Return the immutable asset binding the host stored the bytes under, or `undefined` to keep the
   * alternative text instead (`image-reference`). Other formats report `image-format` without a
   * call. Without this option no image bytes are read. Throwing fails with `asset-policy`. */
  readonly image?:(image:DocxImportImage)=>ImportedAsset|undefined|Promise<ImportedAsset|undefined>;
  /** Tracked changes: `accept` (default) keeps insertions and drops deletions, `reject` does the
   * reverse, `refuse` fails with `unsupported-content`. Both kept forms report `tracked-change`. */
  readonly trackedChanges?:TrackedChangePolicy;
  /** Optional host font/size/color policy (`createStandardInlineValuePolicyV1`; docs/FONT_AND_COLOR_POLICY.md):
   * run colors, highlights/shading, sizes and fonts outside it are adjusted (`style-approximation`) or dropped
   * (`unsupported-style`). A malformed policy object fails with `invalid-source`. */
  readonly valuePolicy?:InterchangeValuePolicy;
}
const optionNames=new Set(["image","trackedChanges","valuePolicy"]);

function capabilitiesOf(owner:InterchangeOwner):ImportCapabilities {
  // Read once: an owner's compiled language never changes. Native admission still decides validity.
  return Object.freeze({listNumbering:owner.supportsListNumbering?.()===true,listMarkers:owner.supportsListMarkers?.()===true,textLanguage:owner.supportsTextLanguage?.()===true,textDirection:owner.supportsTextDirection?.()===true,tableOfContents:owner.supportsTableOfContents?.()===true,htmlComments:owner.supportsHtmlComments?.()===true,imageLinks:owner.supportsImageLinks?.()===true,tableCaptions:owner.supportsTableCaptions?.()===true,pageBreaks:owner.supportsPageBreaks?.()===true,bookmarks:owner.supportsBookmarks?.()===true,ruby:owner.supportsRubyAnnotations?.()===true,documentTitle:owner.supportsDocumentTitle?.()===true,skipItems:owner.supportsSkipItems?.()===true,inlineBookmarks:owner.supportsInlineBookmarks?.()===true,tablePresentation:owner.supportsTablePresentation?.()===true,imageLayout:owner.supportsImageLayout?.()===true,notes:owner.supportsNotes?.()===true,layoutTables:owner.supportsLayoutTables?.()===true,templates:owner.supportsTemplates?.()===true,crossReferences:owner.supportsCrossReferences?.()===true,crossReferenceTargets:owner.supportsCrossReferenceTargets?.()===true});
;
}
class AdmissionFailure extends Error {}

/** Embedded image relationship ids in document order, following the tracked-change policy. */
function imageIds(body:XmlElement,policy:TrackedChangePolicy):string[] {
  const out:string[]=[],pending:XmlElement[]=[body];
  while(pending.length){
    const node=pending.pop()!;
    if(node.ns===NS.w&&(((node.local==="del"||node.local==="moveFrom")&&policy!=="reject")||((node.local==="ins"||node.local==="moveTo")&&policy==="reject")))continue;
    if(isEl(node,NS.mc,"Choice")||isEl(node,NS.w,"txbxContent")||isEl(node,NS.v,"textbox"))continue;
    if(isEl(node,NS.a,"blip")){const id=attr(node,NS.r,"embed");if(id!==undefined)out.push(id);continue;}
    if(isEl(node,NS.v,"imagedata")){const id=attr(node,NS.r,"id");if(id!==undefined)out.push(id);continue;}
    const kids=elements(node);for(let i=kids.length-1;i>=0;i--)pending.push(kids[i]!);
  }
  return out;
}

/**
 * Read a `.docx` package and admit its body as one native flow clipboard transfer through the
 * owner's `admitClipboardRoot`. Deterministic: identical bytes, options and host bindings give
 * identical output.
 */
export async function importDocx(owner:InterchangeOwner,source:Uint8Array|ArrayBuffer|Blob,options:DocxImportOptions={}):Promise<DocxImportResult<ClipboardTransfer>> {
  let losses=new ImportLosses();
  try{
    if(!options||typeof options!=="object"||Array.isArray(options)||Object.keys(options).some(k=>!optionNames.has(k)))fail("invalid-source");
    const {image}=options,policy=options.trackedChanges??"accept";
    if(image!==undefined&&typeof image!=="function")fail("asset-policy");
    if(!["accept","reject","refuse"].includes(policy))fail("invalid-source");
    let valuePolicy:InterchangeValuePolicy|undefined;try{valuePolicy=checkValuePolicy(options.valuePolicy);}catch{fail("invalid-source");}
    const admit=owner?.admitClipboardRoot;
    if(owner?.supportsClipboardInterchange?.()!==true||typeof admit!=="function")fail("native-admission");
    const capabilities=capabilitiesOf(owner);
    // Bytes.
    let bytes:Uint8Array;
    if(source instanceof Uint8Array)bytes=source;
    else if(source instanceof ArrayBuffer)bytes=new Uint8Array(source);
    else if(typeof Blob!=="undefined"&&source instanceof Blob){if(source.size>docxZipLimits.archiveBytes)fail("resource-limit");bytes=new Uint8Array(await source.arrayBuffer());}
    else fail("invalid-source");
    const pkg=await DocxPackage.open(bytes);
    const document=await pkg.xml(pkg.main);if(!document)fail("invalid-source");
    if(document.ns===NS.wStrict)fail("unsupported-content");
    if(document.ns!==NS.w||document.local!=="document")fail("invalid-source");
    const body=child(document,NS.w,"body");if(!body)fail("invalid-source");
    const stylesPart=await pkg.related(pkg.main,REL.styles),numberingPart=await pkg.related(pkg.main,REL.numbering);
    const styles=new Styles(stylesPart?await pkg.xml(stylesPart):undefined);
    const numbering=new Numbering(numberingPart?await pkg.xml(numberingPart):undefined,styles);
    const rels=await pkg.relationships(pkg.main);
    const imageParts=(source:string,relationships:ReadonlyMap<string,{readonly id:string;readonly type:string;readonly target:string;readonly external:boolean}>)=>{
      const out=new Map<string,string>();
      for(const rel of relationships.values())if(rel.type===REL.image&&!rel.external){const name=resolvePart(source,rel.target);if(name&&pkg.has(name))out.set(rel.id,name);}
      return out;
    };
    const parts=imageParts(pkg.main,rels);
    // Rich V6 notes: the footnotes and endnotes parts (separator notes are layout, not content).
    const noteParts:{part:DocxNotePart;xml:XmlElement;images:ReadonlyMap<string,string>}[]=[];
    const notesPart=async(type:string,local:"footnote"|"endnote")=>{
      if(!capabilities.notes)return undefined;
      const name=await pkg.related(pkg.main,type);if(!name)return undefined;
      const xml=await pkg.xml(name);if(!xml||xml.ns!==NS.w)return undefined;
      const notes=new Map<string,XmlElement>();
      for(const note of children(xml,NS.w,local)){const kind=attr(note,NS.w,"type"),id=attr(note,NS.w,"id");if((kind===undefined||kind==="normal")&&id!==undefined&&!notes.has(id))notes.set(id,note);}
      const noteRels=await pkg.relationships(name),images=imageParts(name,noteRels);
      const part:DocxNotePart={notes,rels:noteRels,imagePart:id=>images.get(id)};noteParts.push({part,xml,images});return part;
    };
    const footnotes=await notesPart(REL.footnotes,"footnote"),endnotes=await notesPart(REL.endnotes,"endnote");
    // Host image admission, once per distinct part, in document order.
    const images=new Map<string,ResolvedImage|"image-format"|"image-reference">();
    let total=0;
    const used=[...imageIds(body,policy).map(id=>parts.get(id)),...noteParts.flatMap(notes=>imageIds(notes.xml,policy).map(id=>notes.images.get(id)))];
    for(const part of used){if(part===undefined||images.has(part))continue;
      if(image===undefined){images.set(part,"image-reference");continue;}
      if(images.size>=docxImportLimits.images)fail("resource-limit");
      const data=await pkg.bytes(part,docxImportLimits.imageBytes);if(!data)continue;
      if((total+=data.length)>docxImportLimits.totalImageBytes)fail("resource-limit");
      const sniffed=sniffImage(data);
      if(!sniffed){images.set(part,"image-format");continue;}
      let binding:unknown;
      try{binding=await Reflect.apply(image,options,[Object.freeze({bytes:new Uint8Array(data),contentType:sniffed.contentType as DocxImportImage["contentType"],width:sniffed.width,height:sniffed.height})]);}
      catch{fail("asset-policy");}
      if(binding===undefined){images.set(part,"image-reference");continue;}
      if(binding===null||typeof binding!=="object")fail("asset-policy");
      const {asset,generation}=binding as Record<string,unknown>;
      if(typeof asset!=="string"||typeof generation!=="string")fail("asset-policy");
      images.set(part,Object.freeze({asset,generation}));
    }
    const budget=new Budget();
    const converter=new DocxConverter(budget,{styles,numbering,rels,imagePart:id=>parts.get(id),images,capabilities,trackedChanges:policy,valuePolicy,linkPolicy:owner.linkPolicyVersion?.()===2?2:1,notes:footnotes||endnotes?{footnotes,endnotes}:undefined});
    losses=converter.losses;
    const root=rootJson(budget,converter.body(body));
    let transfer:ClipboardTransfer;
    try{transfer=admit.call(owner,"flow",root);}catch{throw new AdmissionFailure();}
    if(!transfer||transfer.format!=="breditor/rich-clipboard-transfer"||transfer.formatVersion!==1)throw new AdmissionFailure();
    return Object.freeze({ok:true,value:Object.freeze(transfer),losses:losses.list()});
  }catch(error){
    const code:DocxImportErrorCode=error instanceof ConversionFailure?(error.code==="malformed-table"?"invalid-source":error.code):error instanceof AdmissionFailure?"native-admission":error instanceof RangeError?"resource-limit":"invalid-source";
    return Object.freeze({ok:false,error:code,losses:losses.list()});
  }
}

/**
 * Rich V6 slice 10: read a DOCX package's running header and footer back into stored page content.
 *
 * Only the final (body) section is read: its default and first-page `w:headerReference` /
 * `w:footerReference` parts and `w:titlePg`. A part becomes one line of running text: paragraphs join
 * with a space, `PAGE` and `NUMPAGES` / `SECTIONPAGES` fields become `{page}` and `{pages}`, literal
 * braces are escaped, and other fields keep their cached result. Anything else (drawings, tables, tabs
 * and breaks, other sections, even-page headers, text past 256 characters) is reported as a loss.
 */
import type {DocxImportResult} from "../docx_import.js";
import {ImportLosses} from "./convert.js";
import {DocxPackage,NS,REL,resolvePart} from "./package.js";
import {child,children,elements,attr,type XmlElement} from "./xml.js";
import {runningSegments,runningText,runningTextMaxChars,type PageRunningContent,type RunningSegment} from "../page_running.js";

const W=NS.w;
const forbidden=/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/gu;

/** Collects one header or footer part as running segments. */
class Line {
  readonly segments:RunningSegment[]=[];
  #field:{instr:string;phase:"instr"|"result";result:string}|undefined;
  constructor(readonly losses:ImportLosses){}
  text(value:string):void{
    if(this.#field?.phase==="result"){this.#field.result+=value;return;}
    if(this.#field)return;
    const clean=value.replace(forbidden," ");if(clean!==value)this.losses.add("removed-content");
    const last=this.segments.at(-1);
    if(last?.kind==="text")this.segments[this.segments.length-1]={kind:"text",text:last.text+clean};else if(clean)this.segments.push({kind:"text",text:clean});
  }
  field(instr:string,result:string):void{
    const name=instr.trim().split(/\s+/)[0]?.toUpperCase();
    if(name==="PAGE"){this.segments.push({kind:"page"});return;}
    if(name==="NUMPAGES"||name==="SECTIONPAGES"){this.segments.push({kind:"pages"});return;}
    this.losses.add("field");this.text(result);
  }
  walk(node:XmlElement):void{
    for(const el of elements(node)){
      if(el.ns!==W){continue;}
      switch(el.local){
        case "t":this.text(el.children.filter((c):c is string=>typeof c==="string").join(""));break;
        case "instrText":if(this.#field?.phase==="instr")this.#field.instr+=el.children.filter((c):c is string=>typeof c==="string").join("");break;
        case "fldChar":{
          const type=attr(el,W,"fldCharType");
          if(type==="begin")this.#field={instr:"",phase:"instr",result:""};
          else if(type==="separate"&&this.#field)this.#field.phase="result";
          else if(type==="end"&&this.#field){const field=this.#field;this.#field=undefined;this.field(field.instr,field.result);}
          break;
        }
        case "fldSimple":{const line=new Line(this.losses);line.walk(el);this.field(attr(el,W,"instr")??"",runningText(line.segments).replace(/\{\{/g,"{").replace(/\}\}/g,"}"));break;}
        case "tab":case "br":case "cr":this.losses.add("page-layout");this.text(" ");break;
        case "drawing":case "pict":case "object":case "tbl":case "sdt":case "footnoteReference":case "endnoteReference":this.losses.add("removed-content");break;
        case "del":case "moveFrom":case "pPr":case "rPr":case "sectPr":break;
        default:this.walk(el);
      }
    }
  }
}

/** One header or footer part as running text, or `undefined` when it has none. */
function partText(part:XmlElement,losses:ImportLosses):string|undefined{
  const lines:string[]=[];
  for(const node of elements(part)){
    if(node.ns===W&&node.local==="p"){const line=new Line(losses);line.walk(node);const text=runningText(line.segments).trim();if(text)lines.push(text);}
    else losses.add("removed-content");
  }
  if(lines.length>1)losses.add("block-structure");
  let text=lines.join(" ");
  if(!text)return undefined;
  if([...text].length>runningTextMaxChars){
    losses.add("removed-content");
    // Cut by code points, then drop a trailing partial escape or token.
    text=[...text].slice(0,runningTextMaxChars).join("");
    while(text&&runningSegments(text)===undefined)text=text.slice(0,-1);
  }
  return runningSegments(text)===undefined?undefined:text;
}


/**
 * Read the running header and footer of a DOCX package's last section as rich V6 page content (`value` is
 * `null` without any). DOCX import returns a clipboard record, which never carries root content, so a host
 * applies this with `setPageRunningContent` after the import.
 */
export async function readDocxPageContent(source:Uint8Array|ArrayBuffer|Blob):Promise<DocxImportResult<PageRunningContent|null>>{
  const losses=new ImportLosses();
  try{
    let bytes:Uint8Array;
    if(source instanceof Uint8Array)bytes=source;
    else if(source instanceof ArrayBuffer)bytes=new Uint8Array(source);
    else if(typeof Blob!=="undefined"&&source instanceof Blob)bytes=new Uint8Array(await source.arrayBuffer());
    else return Object.freeze({ok:false,error:"invalid-source",losses:losses.list()});
    const pkg=await DocxPackage.open(bytes);
    const document=await pkg.xml(pkg.main);
    if(!document||document.ns!==W||document.local!=="document")return Object.freeze({ok:false,error:"invalid-source",losses:losses.list()});
    const body=child(document,W,"body"),section=children(body,W,"sectPr").at(-1);
    // Earlier sections' headers are not read.
    for(const p of children(body,W,"p"))if(child(child(p,W,"pPr"),W,"sectPr"))losses.add("page-layout");
    if(!section)return Object.freeze({ok:true,value:null,losses:losses.list()});
    const rels=await pkg.relationships(pkg.main);
    const read=async(local:"headerReference"|"footerReference",type:"default"|"first")=>{
      const ref=children(section,W,local).find(el=>(attr(el,W,"type")??"default")===type);if(!ref)return undefined;
      const rel=rels.get(attr(ref,NS.r,"id")??"");
      if(!rel||rel.external||rel.type!==(local==="headerReference"?REL.header:REL.footer)){losses.add("page-layout");return undefined;}
      const name=resolvePart(pkg.main,rel.target),xml=name?await pkg.xml(name):undefined;
      if(!xml||xml.ns!==W||xml.local!==(local==="headerReference"?"hdr":"ftr")){losses.add("page-layout");return undefined;}
      return partText(xml,losses);
    };
    for(const local of ["headerReference","footerReference"] as const)if(children(section,W,local).some(el=>attr(el,W,"type")==="even"))losses.add("page-layout");
    const first=child(section,W,"titlePg")!==undefined&&attr(child(section,W,"titlePg"),W,"val")!=="false"&&attr(child(section,W,"titlePg"),W,"val")!=="0";
    const header=await read("headerReference","default"),footer=await read("footerReference","default");
    const firstHeader=first?await read("headerReference","first"):undefined,firstFooter=first?await read("footerReference","first"):undefined;
    const content:PageRunningContent={...(header!==undefined?{header}:{}),...(footer!==undefined?{footer}:{}),
      ...(first?{firstPageDifferent:true,...(firstHeader!==undefined?{firstHeader}:{}),...(firstFooter!==undefined?{firstFooter}:{})}:{})};
    const empty=[header,footer,firstHeader,firstFooter].every(text=>text===undefined);
    return Object.freeze({ok:true,value:empty?null:Object.freeze(content),losses:losses.list()});
  }catch(error){
    const failure=(error as {code?:unknown})?.code;
    const code=error instanceof RangeError||failure==="resource-limit"?"resource-limit":failure==="unsupported-content"?"unsupported-content":"invalid-source";
    return Object.freeze({ok:false,error:code,losses:losses.list()});
  }
}

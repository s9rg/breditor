/**
 * Rich V6 running header, footer and page fields (docs/RICH_LANGUAGE_V6.md slice 10) for interchange.
 *
 * The package has no runtime dependency on `@breditor/experimental-rich-content`, so the running-text law
 * is an identical copy of its `page_running.ts` (a parity test compares both). The content lives on the
 * document root, so only whole-document exports (DOCX, ODT and the HTML page) can write it; clipboard
 * records never carry it.
 */
/** Stored running content of a V6 document root; texts use the `{page}` and `{pages}` fields. */
export interface PageRunningContent {
  readonly header?:string;
  readonly footer?:string;
  readonly firstPageDifferent?:boolean;
  readonly firstHeader?:string;
  readonly firstFooter?:string;
}
export type RunningSegment=Readonly<{kind:"text";text:string}>|Readonly<{kind:"page"}>|Readonly<{kind:"pages"}>;
export const runningTextMaxChars=256;
const forbidden=/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;

/** The segments of a running text, or `undefined` when it breaks the running-text law. */
export function runningSegments(text:string):readonly RunningSegment[]|undefined{
  if(typeof text!=="string"||text===""||forbidden.test(text)||/[\ud800-\udfff]/u.test(text))return;
  if([...text].length>runningTextMaxChars)return;
  const out:RunningSegment[]=[];let literal="";
  for(let at=0;at<text.length;){
    const rest=text.slice(at);
    if(rest.startsWith("{{")){literal+="{";at+=2;continue;}
    if(rest.startsWith("}}")){literal+="}";at+=2;continue;}
    const token=rest.startsWith("{pages}")?"pages":rest.startsWith("{page}")?"page":undefined;
    if(token){if(literal){out.push(Object.freeze({kind:"text",text:literal}));literal="";}out.push(Object.freeze({kind:token}));at+=token.length+2;continue;}
    const c=text[at]!;if(c==="{"||c==="}")return;
    literal+=c;at+=1;
  }
  if(literal)out.push(Object.freeze({kind:"text",text:literal}));
  return Object.freeze(out);
}
/** Running text for segments (literal braces escaped). */
export function runningText(segments:readonly RunningSegment[]):string{
  return segments.map(segment=>segment.kind==="text"?segment.text.replace(/[{}]/g,c=>c+c):`{${segment.kind}}`).join("");
}

/**
 * The running content stored on a native root (`{kind:"element",type:"breditor/document",properties}`), or
 * `undefined` when none is stored. `invalid` is called once for each stored value outside the law (dropped).
 */
export function pageRunningOf(root:{readonly properties:Readonly<Record<string,unknown>>},invalid:()=>void=()=>{}):PageRunningContent|undefined{
  const read=(local:string):string|undefined=>{
    const value=root.properties[`breditor/${local}`];if(value===undefined)return undefined;
    if(typeof value==="string"&&runningSegments(value)!==undefined)return value;
    invalid();return undefined;
  };
  const flag=root.properties["breditor/page-first-different"];
  if(flag!==undefined&&flag!==true)invalid();
  const first=flag===true,header=read("page-header"),footer=read("page-footer");
  const firstHeader=read("page-first-header"),firstFooter=read("page-first-footer");
  if(!first&&(firstHeader!==undefined||firstFooter!==undefined))invalid();
  const content:PageRunningContent={...(header!==undefined?{header}:{}),...(footer!==undefined?{footer}:{}),
    ...(first?{firstPageDifferent:true,...(firstHeader!==undefined?{firstHeader}:{}),...(firstFooter!==undefined?{firstFooter}:{})}:{})};
  return Object.keys(content).length?Object.freeze(content):undefined;
}

/** CSS `@page` margin boxes for the HTML page export (the same rules as rich print). */
export function pageRunningCss(content:PageRunningContent):string{
  const value=(text:string|undefined)=>{
    if(text===undefined)return "none";
    const quote=(literal:string)=>`"${literal.replace(/["\\<]/g,c=>`\\${c.charCodeAt(0).toString(16)} `)}"`;
    return (runningSegments(text)??[]).map(segment=>segment.kind==="text"?quote(segment.text):`counter(${segment.kind})`).join(" ")||"none";
  };
  const box=(name:string,text:string|undefined)=>`@${name}{content:${value(text)};font:9pt system-ui;white-space:pre}`;
  const boxes=(content.header!==undefined?box("top-center",content.header):"")+(content.footer!==undefined?box("bottom-center",content.footer):"");
  const first=content.firstPageDifferent===true?`@page :first{${box("top-center",content.firstHeader)}${box("bottom-center",content.firstFooter)}}`:"";
  return (boxes?`@page{${boxes}}`:"")+first;
}

/** One DOCX header or footer part. */
export interface DocxRunningPart {readonly kind:"header"|"footer";readonly type:"default"|"first";readonly name:string;readonly xml:string}
const xmlText=(s:string)=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
/**
 * DOCX `w:hdr` / `w:ftr` parts: one centred paragraph whose `{page}` and `{pages}` are `PAGE` and
 * `NUMPAGES` simple fields. With `firstPageDifferent` a first-page part is written for each present
 * first-page text (`w:titlePg` leaves the other first-page box blank).
 */
export function docxRunningParts(content:PageRunningContent,w:string,r:string,declaration:string):readonly DocxRunningPart[]{
  const paragraph=(text:string)=>`<w:p><w:pPr><w:jc w:val="center"/></w:pPr>${(runningSegments(text)??[]).map(segment=>segment.kind==="text"
    ?`<w:r><w:t xml:space="preserve">${xmlText(segment.text)}</w:t></w:r>`
    :`<w:fldSimple w:instr=" ${segment.kind==="page"?"PAGE":"NUMPAGES"} "><w:r><w:t>1</w:t></w:r></w:fldSimple>`).join("")}</w:p>`;
  const parts:DocxRunningPart[]=[];
  const add=(kind:"header"|"footer",type:"default"|"first",text:string|undefined)=>{
    if(text===undefined)return;
    const local=kind==="header"?"hdr":"ftr",name=`${kind}${parts.filter(part=>part.kind===kind).length+1}.xml`;
    parts.push(Object.freeze({kind,type,name,xml:`${declaration}<w:${local} xmlns:w="${w}" xmlns:r="${r}">${paragraph(text)}</w:${local}>`}));
  };
  add("header","default",content.header);add("footer","default",content.footer);
  if(content.firstPageDifferent===true){add("header","first",content.firstHeader);add("footer","first",content.firstFooter);}
  return Object.freeze(parts);
}

/** ODF `style:header` / `style:footer` (and `-first`) children of the master page; fields as `text:page-number` / `text:page-count`. */
export function odtRunningMasterContent(content:PageRunningContent):string{
  const paragraph=(text:string|undefined)=>`<text:p text:style-name="BreditorRunning">${(runningSegments(text??"")??[]).map(segment=>segment.kind==="text"
    ?xmlText(segment.text).replace(/ {2,}/g,spaces=>` <text:s text:c="${spaces.length-1}"/>`)
    :segment.kind==="page"?'<text:page-number text:select-page="current">1</text:page-number>':"<text:page-count>1</text:page-count>").join("")}</text:p>`;
  const first=content.firstPageDifferent===true;
  return (content.header!==undefined||first?`<style:header${content.header===undefined?' style:display="false"':""}>${paragraph(content.header)}</style:header>`:"")
    +(first?`<style:header-first>${paragraph(content.firstHeader)}</style:header-first>`:"")
    +(content.footer!==undefined||first?`<style:footer${content.footer===undefined?' style:display="false"':""}>${paragraph(content.footer)}</style:footer>`:"")
    +(first?`<style:footer-first>${paragraph(content.firstFooter)}</style:footer-first>`:"");
}

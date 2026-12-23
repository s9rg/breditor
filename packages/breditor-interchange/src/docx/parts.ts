/** Fixed OOXML package parts (ECMA-376 transitional WordprocessingML). Everything here is library-owned text. */
import {bulletMarker,type BulletMarker} from "../bullet_markers.js";
import {docxLayoutTableStyle,docxTableCaptionStyles} from "../table_presentation.js";

export const ns={
  w:"http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  r:"http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  wp:"http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
  a:"http://schemas.openxmlformats.org/drawingml/2006/main",
  pic:"http://schemas.openxmlformats.org/drawingml/2006/picture",
  rel:"http://schemas.openxmlformats.org/package/2006/relationships",
  ct:"http://schemas.openxmlformats.org/package/2006/content-types",
} as const;
export const relType={
  officeDocument:"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument",
  core:"http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
  app:"http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties",
  styles:"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles",
  numbering:"http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering",
  settings:"http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings",
  image:"http://schemas.openxmlformats.org/officeDocument/2006/relationships/image",
  hyperlink:"http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink",
  footnotes:"http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes",
  endnotes:"http://schemas.openxmlformats.org/officeDocument/2006/relationships/endnotes",
  header:"http://schemas.openxmlformats.org/officeDocument/2006/relationships/header",
  footer:"http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer",
} as const;
export const docxContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const xmlDeclaration='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
/** `running` lists rich V6 header and footer parts (`word/header1.xml`, …) as `[kind, part name]`. */
export function contentTypes(media:readonly {extension:string;contentType:string}[],footnotes=false,endnotes=false,running:readonly (readonly ["header"|"footer",string])[]=[]):string {
  const defaults=[["rels","application/vnd.openxmlformats-package.relationships+xml"],["xml","application/xml"],...media.map(m=>[m.extension,m.contentType])];
  const overrides=[
    ["/word/document.xml","application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"],
    ["/word/styles.xml","application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"],
    ["/word/numbering.xml","application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"],
    ["/word/settings.xml","application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"],
    ["/docProps/core.xml","application/vnd.openxmlformats-package.core-properties+xml"],
    ["/docProps/app.xml","application/vnd.openxmlformats-officedocument.extended-properties+xml"],
    ...(footnotes?[["/word/footnotes.xml","application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"]]:[]),
    ...(endnotes?[["/word/endnotes.xml","application/vnd.openxmlformats-officedocument.wordprocessingml.endnotes+xml"]]:[]),
    ...running.map(([kind,name])=>[`/word/${name}`,`application/vnd.openxmlformats-officedocument.wordprocessingml.${kind}+xml`]),
  ];
  return `${xmlDeclaration}<Types xmlns="${ns.ct}">${defaults.map(([e,t])=>`<Default Extension="${e}" ContentType="${t}"/>`).join("")}${overrides.map(([p,t])=>`<Override PartName="${p}" ContentType="${t}"/>`).join("")}</Types>`;
}
export const packageRels=`${xmlDeclaration}<Relationships xmlns="${ns.rel}"><Relationship Id="rId1" Type="${relType.officeDocument}" Target="word/document.xml"/><Relationship Id="rId2" Type="${relType.core}" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${relType.app}" Target="docProps/app.xml"/></Relationships>`;
export const appXml=`${xmlDeclaration}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Breditor</Application></Properties>`;
/** No timestamps or authors: identical input must give identical bytes. */
export function coreXml(title:string|undefined,language:string|undefined):string {
  return `${xmlDeclaration}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">${title!==undefined?`<dc:title>${title}</dc:title>`:""}${language!==undefined?`<dc:language>${language}</dc:language>`:""}</cp:coreProperties>`;
}
/** `updateFields` (CT_Settings order: after `characterSpacingControl`, before `compat`) asks Word to refresh fields on open. */
/** Rich V6 endnotes number in decimal, as Breditor shows them (Word's default is lower Roman). */
export const settingsXml=(updateFields=false,footnotes=false,endnotes=false)=>`${xmlDeclaration}<w:settings xmlns:w="${ns.w}"><w:defaultTabStop w:val="720"/><w:characterSpacingControl w:val="doNotCompress"/>${updateFields?'<w:updateFields w:val="true"/>':""}${footnotes?'<w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr>':""}${endnotes?'<w:endnotePr><w:numFmt w:val="decimal"/><w:endnote w:id="-1"/><w:endnote w:id="0"/></w:endnotePr>':""}<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`;
/** Paragraph/character styles referenced by document.xml. Built-in names map to Word's own styles. */
export function stylesXml(language:string|undefined,contents=false,listQuoteStyles="",title=false,tableSeparator=false,explicitTableCaption=false,layoutTable=false):string {
  const heading=(n:number,size:number)=>`<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="${n-1}"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`;
  const mono='<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/>';
  return `${xmlDeclaration}<w:styles xmlns:w="${ns.w}">`
    +`<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/>${language!==undefined?`<w:lang w:val="${language}"/>`:""}</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
    +`<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>`
    +`<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/><w:unhideWhenUsed/></w:style>`
    +`<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>`
    +(layoutTable?`<w:style w:type="table" w:customStyle="1" w:styleId="${docxLayoutTableStyle}"><w:name w:val="Breditor Layout Table"/><w:basedOn w:val="TableNormal"/></w:style>`:"")
    +`<w:style w:type="numbering" w:default="1" w:styleId="NoList"><w:name w:val="No List"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/></w:style>`
    +[[1,32],[2,28],[3,26],[4,24],[5,22],[6,22]].map(([n,s])=>heading(n!,s!)).join("")
    // V6 document title: Word's built-in "Title" style, only when a title is written (other output stays byte-identical).
    +(title?`<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="10"/><w:qFormat/><w:pPr><w:spacing w:after="160" w:line="240" w:lineRule="auto"/><w:contextualSpacing/></w:pPr><w:rPr><w:kern w:val="28"/><w:sz w:val="56"/><w:szCs w:val="56"/></w:rPr></w:style>`:"")
    +`<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="29"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="A6A6A6"/></w:pBdr></w:pPr><w:rPr><w:color w:val="404040"/></w:rPr></w:style>`
    +listQuoteStyles
    +`<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="35"/><w:unhideWhenUsed/><w:qFormat/><w:pPr><w:spacing w:after="200" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:i/><w:iCs/><w:color w:val="44546A"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:style>`
    +(explicitTableCaption?([1,2] as const).map(side=>`<w:style w:type="paragraph" w:customStyle="1" w:styleId="${docxTableCaptionStyles[side]}"><w:name w:val="Breditor Table Caption ${side===1?"Above":"Below"}"/><w:basedOn w:val="Caption"/><w:next w:val="Normal"/></w:style>`).join(""):"")
    +`<w:style w:type="paragraph" w:customStyle="1" w:styleId="BreditorCodeBlock"><w:name w:val="Breditor Code Block"/><w:basedOn w:val="Normal"/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F3F3F3"/><w:spacing w:after="160" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr>${mono}<w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>`
    +`<w:style w:type="paragraph" w:customStyle="1" w:styleId="BreditorHorizontalRule"><w:name w:val="Breditor Horizontal Rule"/><w:basedOn w:val="Normal"/><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="auto"/></w:pBdr></w:pPr></w:style>`
    +(tableSeparator?`<w:style w:type="paragraph" w:customStyle="1" w:styleId="BreditorTableSeparator"><w:name w:val="Breditor Table Separator"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr><w:rPr><w:sz w:val="2"/><w:szCs w:val="2"/></w:rPr></w:style>`:"")
    +`<w:style w:type="paragraph" w:customStyle="1" w:styleId="BreditorSectionSummary"><w:name w:val="Breditor Section Summary"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/></w:pPr><w:rPr><w:b/><w:bCs/></w:rPr></w:style>`
    // Opt-in contents: Word's built-in "TOC Heading" (outline level 9 keeps it out of the list) and "toc 1"–"toc 6".
    +(contents?`<w:style w:type="paragraph" w:styleId="TOCHeading"><w:name w:val="TOC Heading"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="39"/><w:unhideWhenUsed/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="9"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:style>`
      +[1,2,3,4,5,6].map(n=>`<w:style w:type="paragraph" w:styleId="TOC${n}"><w:name w:val="toc ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="39"/><w:unhideWhenUsed/><w:pPr><w:spacing w:after="100"/>${n>1?`<w:ind w:left="${220*(n-1)}"/>`:""}</w:pPr></w:style>`).join(""):"")
    +`<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:basedOn w:val="DefaultParagraphFont"/><w:uiPriority w:val="99"/><w:unhideWhenUsed/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>`
    +`</w:styles>`;
}
export type AbstractKind="bullet"|"decimal"|"lowerLetter"|"upperLetter"|"lowerRoman"|"upperRoman"|"decimalZero"|"legal"|"taskOpen"|"taskDone";
const bulletGlyphs:Record<BulletMarker,string>={disc:"•",circle:"◦",square:"▪"};
export interface NumAbstract {readonly id:number;readonly kind:AbstractKind;readonly bulletOffset:number}
/** One abstract definition per marker kind and bullet cycle offset, indented by Word level. */
function abstractNumXml({id,kind,bulletOffset}:NumAbstract):string {
  const levels=Array.from({length:9},(_,i)=>{
    const ind=`<w:pPr><w:ind w:left="${720*(i+1)}" w:hanging="360"/></w:pPr>`;
    if(kind==="bullet")return `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="${bulletGlyphs[bulletMarker(i+bulletOffset)]}"/><w:lvlJc w:val="left"/>${ind}</w:lvl>`;
    // Rich V6 legal numbering: one instance per chain, decimal `%b.%…%n.` from the chain's first Word level
    // (`bulletOffset` carries that base level for this kind) and `w:isLgl`, as Word writes legal lists.
    if(kind==="legal")return `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:isLgl/><w:lvlText w:val="${Array.from({length:Math.max(1,i-bulletOffset+1)},(_,k)=>`%${Math.min(i,bulletOffset)+k+1}.`).join("")}"/><w:lvlJc w:val="left"/>${ind}</w:lvl>`;
    if(kind==="taskOpen"||kind==="taskDone")return `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="${kind==="taskOpen"?"☐":"☒"}"/><w:lvlJc w:val="left"/>${ind}<w:rPr><w:rFonts w:ascii="Segoe UI Symbol" w:hAnsi="Segoe UI Symbol" w:cs="Segoe UI Symbol" w:hint="default"/></w:rPr></w:lvl>`;
    return `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${kind}"/><w:lvlText w:val="%${i+1}."/><w:lvlJc w:val="left"/>${ind}</w:lvl>`;
  }).join("");
  return `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>${levels}</w:abstractNum>`;
}
export interface NumInstance {readonly numId:number;readonly abstractId:number;readonly level:number;readonly start:number|null}
export function numberingXml(abstracts:readonly NumAbstract[],nums:readonly NumInstance[]):string {
  return `${xmlDeclaration}<w:numbering xmlns:w="${ns.w}">${abstracts.map(abstractNumXml).join("")}${nums.map(n=>`<w:num w:numId="${n.numId}"><w:abstractNumId w:val="${n.abstractId}"/>${n.start!==null?`<w:lvlOverride w:ilvl="${n.level}"><w:startOverride w:val="${n.start}"/></w:lvlOverride>`:""}</w:num>`).join("")}</w:numbering>`;
}
export const pageSizes={letter:{width:12240,height:15840},a4:{width:11906,height:16838}} as const;
export const pageMargin=1440;
/** `references` are rich V6 `w:headerReference`/`w:footerReference` elements (CT_SectPr puts them first); `titlePg` follows `w:pgMar`.
 * With `endnotes` the section also numbers endnotes 1, 2, 3: Word takes the format from the section (where its
 * default is i, ii, iii), not from the settings-level `w:endnotePr` (Word 16.118 showed and referenced "i"). */
export function documentXml(body:string,page:{width:number;height:number},references="",titlePg=false,endnotes=false):string {
  return `${xmlDeclaration}<w:document xmlns:w="${ns.w}" xmlns:r="${ns.r}" xmlns:wp="${ns.wp}" xmlns:a="${ns.a}" xmlns:pic="${ns.pic}"><w:body>${body}<w:sectPr>${references}${endnotes?'<w:endnotePr><w:numFmt w:val="decimal"/></w:endnotePr>':""}<w:pgSz w:w="${page.width}" w:h="${page.height}"/><w:pgMar w:top="${pageMargin}" w:right="${pageMargin}" w:bottom="${pageMargin}" w:left="${pageMargin}" w:header="720" w:footer="720" w:gutter="0"/>${titlePg?"<w:titlePg/>":""}</w:sectPr></w:body></w:document>`;
}
export function documentRels(rels:readonly {id:string;type:string;target:string;external:boolean}[]):string {
  return `${xmlDeclaration}<Relationships xmlns="${ns.rel}">${rels.map(r=>`<Relationship Id="${r.id}" Type="${r.type}" Target="${r.target}"${r.external?' TargetMode="External"':""}/>`).join("")}</Relationships>`;
}

/** Footnotes (or rich V6 endnotes): the separator (-1) and continuation separator (0) notes Word expects, then notes 1…N.
 * Rich note bodies may hold drawings, so the drawing namespaces are declared too when `rich`. */
export function footnotesXml(bodies:readonly string[],local:"footnote"|"endnote"="footnote",rich=false):string {
  const separator=(type:string,id:number,mark:string)=>`<w:${local} w:type="${type}" w:id="${id}"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r>${mark}</w:r></w:p></w:${local}>`;
  const drawing=rich?` xmlns:wp="${ns.wp}" xmlns:a="${ns.a}" xmlns:pic="${ns.pic}"`:"";
  return `${xmlDeclaration}<w:${local}s xmlns:w="${ns.w}" xmlns:r="${ns.r}"${drawing}>${separator("separator",-1,"<w:separator/>")}${separator("continuationSeparator",0,"<w:continuationSeparator/>")}${bodies.map((body,i)=>`<w:${local} w:id="${i+1}">${body}</w:${local}>`).join("")}</w:${local}s>`;
}

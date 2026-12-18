/**
 * Fixed OpenDocument (ODF 1.3) package parts. Everything here is constant or a pure function of
 * validated options, so identical documents give identical bytes.
 */
export const odtContentType="application/vnd.oasis.opendocument.text";
const ns='xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"';
const declaration='<?xml version="1.0" encoding="UTF-8"?>\n';
export const pageSizes=Object.freeze({letter:{width:8.5,height:11},a4:{width:8.27,height:11.69}} as const);
export const pageMarginInches=1;
export function manifestXml(pictures:readonly {name:string;contentType:string}[]):string {
  return declaration+'<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3">'+
    `<manifest:file-entry manifest:full-path="/" manifest:version="1.3" manifest:media-type="${odtContentType}"/>`+
    ["content.xml","styles.xml","meta.xml"].map(path=>`<manifest:file-entry manifest:full-path="${path}" manifest:media-type="text/xml"/>`).join("")+
    pictures.map(p=>`<manifest:file-entry manifest:full-path="${p.name}" manifest:media-type="${p.contentType}"/>`).join("")+
    "</manifest:manifest>";
}
export function contentXml(automaticStyles:string,body:string):string {
  return `${declaration}<office:document-content ${ns} office:version="1.3"><office:automatic-styles>${automaticStyles}</office:automatic-styles><office:body><office:text>${body}</office:text></office:body></office:document-content>`;
}
/** `title` is already XML-escaped; `language` is a canonical BCP 47 tag or undefined. */
export function metaXml(title:string|undefined,language:string|undefined):string {
  return `${declaration}<office:document-meta ${ns} office:version="1.3"><office:meta><meta:generator>Breditor</meta:generator>${title!==undefined?`<dc:title>${title}</dc:title>`:""}${language!==undefined?`<dc:language>${language}</dc:language>`:""}</office:meta></office:document-meta>`;
}
const heading=(level:number,size:number)=>`<style:style style:name="Heading_20_${level}" style:display-name="Heading ${level}" style:family="paragraph" style:parent-style-name="Heading" style:next-style-name="Text_20_body" style:default-outline-level="${level}" style:class="text"><style:text-properties fo:font-size="${size}pt" fo:font-weight="bold" style:font-size-asian="${size}pt" style:font-weight-asian="bold" style:font-size-complex="${size}pt" style:font-weight-complex="bold"/></style:style>`;
/** Named paragraph and character styles, the default language and the page layout. */
/** `running` is the rich V6 master-page header/footer content (`odtRunningMasterContent`), empty for none. */
export function stylesXml(page:{width:number;height:number},language:string|undefined,endnotes=false,running=""):string {
  const parts=language?.split("-"),region=parts?.find((part,i)=>i>0&&/^(?:[A-Z]{2}|\d{3})$/.test(part));
  const lang=parts?` fo:language="${parts[0]}"${region?` fo:country="${region}"`:""}`:"";
  return `${declaration}<office:document-styles ${ns} office:version="1.3"><office:styles>`+
    `<style:default-style style:family="paragraph"><style:paragraph-properties fo:margin-top="0in" fo:margin-bottom="0.08in"/><style:text-properties fo:font-size="12pt"${lang}/></style:default-style>`+
    '<style:style style:name="Standard" style:family="paragraph" style:class="text"/>'+
    '<style:style style:name="Text_20_body" style:display-name="Text body" style:family="paragraph" style:parent-style-name="Standard" style:class="text"/>'+
    '<style:style style:name="Heading" style:family="paragraph" style:parent-style-name="Standard" style:next-style-name="Text_20_body" style:class="text"><style:paragraph-properties fo:margin-top="0.17in" fo:margin-bottom="0.08in" fo:keep-with-next="always"/></style:style>'+
    [26,20,16,14,12,11].map((size,i)=>heading(i+1,size)).join("")+
    '<style:style style:name="Quotations" style:family="paragraph" style:parent-style-name="Standard" style:class="html"><style:paragraph-properties fo:margin-left="0.39in" fo:margin-right="0.39in"/><style:text-properties fo:font-style="italic"/></style:style>'+
    `<style:style style:name="Preformatted_20_Text" style:display-name="Preformatted Text" style:family="paragraph" style:parent-style-name="Standard" style:class="html"><style:paragraph-properties fo:background-color="#f6f8fa"/><style:text-properties fo:font-family="'Courier New'" style:font-family-generic="modern" style:font-pitch="fixed" fo:font-size="10pt"/></style:style>`+
    '<style:style style:name="Horizontal_20_Line" style:display-name="Horizontal Line" style:family="paragraph" style:parent-style-name="Standard" style:class="html"><style:paragraph-properties fo:padding="0in" fo:border-bottom="0.75pt solid #808080"/></style:style>'+
    '<style:style style:name="Caption" style:family="paragraph" style:parent-style-name="Standard" style:class="extra"><style:text-properties fo:font-size="10pt" fo:font-style="italic"/></style:style>'+
    '<style:style style:name="Table" style:family="paragraph" style:parent-style-name="Caption" style:class="extra"/>'+
    '<style:style style:name="Footnote" style:family="paragraph" style:parent-style-name="Standard" style:class="extra"><style:text-properties fo:font-size="10pt"/></style:style>'+
    '<style:style style:name="Breditor_20_Section_20_Summary" style:display-name="Breditor Section Summary" style:family="paragraph" style:parent-style-name="Standard"><style:text-properties fo:font-weight="bold"/></style:style>'+
    '<style:style style:name="Numbering_20_Symbols" style:display-name="Numbering Symbols" style:family="text"/>'+
    '<style:style style:name="Bullet_20_Symbols" style:display-name="Bullet Symbols" style:family="text"/>'+
    '<text:notes-configuration text:note-class="footnote" style:num-format="1" text:start-value="0" text:footnotes-position="page" text:start-numbering-at="document"/>'+
    // Rich V6 endnotes number in decimal, as Breditor shows them (written only when the document has one).
    (endnotes?'<text:notes-configuration text:note-class="endnote" style:num-format="1" text:start-value="0"/>':"")+
    (running?'<style:style style:name="BreditorRunning" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:text-align="center"/><style:text-properties fo:font-size="9pt"/></style:style>':"")+
    `</office:styles><office:automatic-styles><style:page-layout style:name="pm1"><style:page-layout-properties fo:page-width="${page.width}in" fo:page-height="${page.height}in" style:print-orientation="portrait" fo:margin-top="1in" fo:margin-bottom="1in" fo:margin-left="1in" fo:margin-right="1in"/></style:page-layout></office:automatic-styles>`+
    (running?`<office:master-styles><style:master-page style:name="Standard" style:page-layout-name="pm1">${running}</style:master-page></office:master-styles></office:document-styles>`:'<office:master-styles><style:master-page style:name="Standard" style:page-layout-name="pm1"/></office:master-styles></office:document-styles>');
}

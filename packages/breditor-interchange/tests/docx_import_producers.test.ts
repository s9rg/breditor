/**
 * Small hand-built packages in the shape of Microsoft Word, LibreOffice Writer and Google Docs
 * output, written as XML strings (no binary fixtures to license).
 */
import {describe,it,expect} from "vitest";
import {importDocx,type DocxImportImage} from "../src/docx_import.js";
import {docx,para,rootOf,run,semantic,stagingOwner} from "./docx_import_support.js";
import {PNG} from "./docx_import_png.js";

const texts=(node:any):string[]=>node.kind==="text"?[node.text]:node.children.flatMap(texts);
const blocks=(root:any)=>root.children.map((c:any)=>({type:c.type.slice(9),text:texts(c).join("")}));
const lossMap=(result:{losses:readonly {code:string;count:number}[]})=>Object.fromEntries(result.losses.map(l=>[l.code,l.count]));
const host=()=>{const seen:DocxImportImage[]=[];return{seen,image:(image:DocxImportImage)=>{seen.push(image);return{asset:`asset-${seen.length}`,generation:"g1"};}};};
const listLevels=(abstractId:number,levels:readonly [string,string][])=>`<w:abstractNum w:abstractNumId="${abstractId}"><w:multiLevelType w:val="hybridMultilevel"/>${levels.map(([fmt,text],i)=>`<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720*(i+1)}" w:hanging="360"/></w:pPr></w:lvl>`).join("")}</w:abstractNum>`;
const numbered=(text:string,numId:number,ilvl=0,style="ListParagraph")=>para(run(text),`<w:pStyle w:val="${style}"/><w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr>`);
const drawing=(id:string,cx:number,cy:number,descr:string,extra="")=>`<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="1" name="Picture 1" descr="${descr}">${extra}</wp:docPr><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="image.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr/></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;

/** Microsoft Word desktop: theme fonts, rsids, w14 ids, Normal/Heading/ListParagraph styles, Symbol
 * bullets, tracked changes, a comment, a footnote, fields, a TOC, a text box and a header. */
function wordFixture():Uint8Array {
  const rsid='w:rsidR="00A1B2C3" w:rsidRDefault="00A1B2C3" w14:paraId="1A2B3C4D" w14:textId="77777777"';
  const p=(content:string,pPr="")=>`<w:p ${rsid}>${pPr?`<w:pPr>${pPr}</w:pPr>`:""}${content}</w:p>`;
  const r=(text:string,rPr="")=>`<w:r w:rsidRPr="00B2C3D4">${rPr?`<w:rPr>${rPr}</w:rPr>`:""}<w:t xml:space="preserve">${text}</w:t></w:r>`;
  const styles=`<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:asciiTheme="minorHAnsi" w:hAnsiTheme="minorHAnsi" w:eastAsiaTheme="minorHAnsi" w:cstheme="minorBidi"/><w:kern w:val="2"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="en-US" w:eastAsia="en-US" w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="278" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
    +`<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>`
    +`<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:link w:val="Heading1Char"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="360" w:after="80"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:rFonts w:asciiTheme="majorHAnsi" w:hAnsiTheme="majorHAnsi"/><w:color w:val="0F4761" w:themeColor="accent1" w:themeShade="BF"/><w:sz w:val="40"/><w:szCs w:val="40"/></w:rPr></w:style>`
    +`<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:rPr><w:sz w:val="56"/></w:rPr></w:style>`
    +`<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:uiPriority w:val="34"/><w:qFormat/><w:pPr><w:ind w:left="720"/><w:contextualSpacing/></w:pPr></w:style>`
    +`<w:style w:type="paragraph" w:styleId="TOC1"><w:name w:val="toc 1"/><w:basedOn w:val="Normal"/></w:style>`
    +`<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/></w:style>`
    +`<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="467886"/><w:u w:val="single"/></w:rPr></w:style>`
    +`<w:style w:type="character" w:styleId="Strong"><w:name w:val="Strong"/><w:rPr><w:b/><w:bCs/></w:rPr></w:style>`;
  const numbering=`<w:abstractNum w:abstractNumId="0" w15:restartNumberingAfterBreak="0" xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"><w:nsid w:val="12345678"/><w:multiLevelType w:val="hybridMultilevel"/><w:tmpl w:val="ABCDEF01"/><w:lvl w:ilvl="0" w:tplc="04090001"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val=""/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr><w:rPr><w:rFonts w:ascii="Symbol" w:hAnsi="Symbol" w:hint="default"/></w:rPr></w:lvl><w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="o"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="1440" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>`
    +listLevels(1,[["decimal","%1."],["lowerLetter","%2."]])
    +`<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="3"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`;
  const body=
    // TOC field (instruction, cached hyperlinked entries, end): dropped as generated content.
    p(`<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-3" \\h \\z \\u </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:hyperlink w:anchor="_Toc1" w:history="1"><w:r><w:t>Overview</w:t></w:r></w:hyperlink>`,'<w:pStyle w:val="TOC1"/>')
    +p(`<w:r><w:fldChar w:fldCharType="end"/></w:r>`)
    +p(r("Annual report"),'<w:pStyle w:val="Title"/>')
    +p(`<w:bookmarkStart w:id="0" w:name="_Toc1"/><w:bookmarkStart w:id="1" w:name="Overview"/>${r("Overview")}<w:bookmarkEnd w:id="0"/><w:bookmarkEnd w:id="1"/>`,'<w:pStyle w:val="Heading1"/>')
    +p(`${r("Plain ")}${r("bold","<w:b/><w:bCs/>")}${r(" strong",'<w:rStyle w:val="Strong"/>')}${r(" ")}<w:hyperlink r:id="rIdLink" w:history="1"><w:r><w:rPr><w:rStyle w:val="Hyperlink"/></w:rPr><w:t>site</w:t></w:r></w:hyperlink>${r(" ")}<w:hyperlink w:anchor="Overview" w:history="1"><w:r><w:rPr><w:rStyle w:val="Hyperlink"/></w:rPr><w:t>back</w:t></w:r></w:hyperlink><w:bookmarkStart w:id="2" w:name="_GoBack"/><w:bookmarkEnd w:id="2"/>`)
    +p(`${r("Kept ")}<w:ins w:id="10" w:author="A" w:date="2026-01-01T00:00:00Z">${r("inserted ")}</w:ins><w:del w:id="11" w:author="A" w:date="2026-01-01T00:00:00Z"><w:r><w:delText>deleted </w:delText></w:r></w:del>${r("text")}`)
    +p(`<w:commentRangeStart w:id="0"/>${r("Commented")}<w:commentRangeEnd w:id="0"/><w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="0"/></w:r>${r(" with note")}<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="1"/></w:r>`)
    +p(`${r("Page ")}<w:fldSimple w:instr=" PAGE   \\* MERGEFORMAT "><w:r><w:t>1</w:t></w:r></w:fldSimple>`)
    +numbered("Bullet A",1)+numbered("Bullet A.1",1,1)+numbered("Bullet B",1)
    +p(r("Between lists"))
    +numbered("Step one",2)+numbered("Step two",2)+numbered("Sub step",2,1)+numbered("Step three",2)
    +numbered("Restarted",3)
    +`<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid>`
    +`<w:tr w:rsidR="00A1B2C3"><w:trPr><w:tblHeader/></w:trPr><w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr>${p(r("Name"))}</w:tc><w:tc><w:tcPr><w:tcW w:w="6000" w:type="dxa"/><w:gridSpan w:val="2"/></w:tcPr>${p(r("Detail"))}</w:tc></w:tr>`
    +`<w:tr><w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr>${p(r("Tall"))}</w:tc><w:tc>${p(r("x"))}</w:tc><w:tc>${p(r("y"))}</w:tc></w:tr>`
    +`<w:tr><w:tc><w:tcPr><w:vMerge/></w:tcPr>${p("")}</w:tc><w:tc>${p(r("z"))}</w:tc><w:tc>${p(r("w"))}</w:tc></w:tr></w:tbl>`
    +p("")
    +p(drawing("rIdImg",952500,476250,"Revenue chart",'<a:hlinkClick xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" r:id="rIdImageLink"/>'))
    // A text box (DrawingML choice, VML fallback): reported, not imported.
    +p(`<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing/></mc:Choice><mc:Fallback><w:pict><v:shape id="Text Box 1" style="width:100pt;height:50pt"><v:textbox><w:txbxContent>${p(r("boxed"))}</w:txbxContent></v:textbox></v:shape></w:pict></mc:Fallback></mc:AlternateContent></w:r>${r("After box")}`)
    +p(`${r("Before break")}<w:r><w:br w:type="page"/></w:r>${r("After break")}`)
    +`<w:sectPr w:rsidR="00A1B2C3"><w:headerReference w:type="default" r:id="rIdHeader"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/><w:cols w:space="708"/><w:docGrid w:linePitch="360"/></w:sectPr>`;
  return docx({styles,numbering,body,rels:[["rIdLink","hyperlink","https://example.com/report",true],["rIdImageLink","hyperlink","https://example.com/chart",true],["rIdImg","image","media/image1.png"],["rIdHeader","header","header1.xml"]],media:{"image1.png":PNG},extraParts:{"word/header1.xml":'<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>'}});
}

/** LibreOffice Writer: named styles (Text Body, Quotations, Preformatted Text, Source Text, Strong
 * Emphasis), OpenSymbol bullets, a complex HYPERLINK field, a horizontal-line paragraph and VML image. */
function libreOfficeFixture():Uint8Array {
  const styles=`<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Liberation Serif" w:hAnsi="Liberation Serif" w:eastAsia="Noto Serif CJK SC" w:cs="Lohit Devanagari"/><w:kern w:val="2"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="en-GB" w:eastAsia="zh-CN" w:bidi="hi-IN"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:widowControl/><w:suppressAutoHyphens w:val="true"/></w:pPr></w:pPrDefault></w:docDefaults>`
    +`<w:style w:type="paragraph" w:styleId="Normal" w:default="1"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:widowControl/><w:bidi w:val="0"/></w:pPr><w:rPr><w:rFonts w:ascii="Liberation Serif" w:hAnsi="Liberation Serif"/><w:color w:val="auto"/><w:sz w:val="24"/></w:rPr></w:style>`
    +`<w:style w:type="paragraph" w:styleId="Heading"><w:name w:val="Heading"/><w:basedOn w:val="Normal"/><w:next w:val="TextBody"/><w:qFormat/><w:pPr><w:keepNext w:val="true"/><w:spacing w:before="240" w:after="120"/></w:pPr><w:rPr><w:rFonts w:ascii="Liberation Sans" w:hAnsi="Liberation Sans"/><w:sz w:val="28"/></w:rPr></w:style>`
    +`<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Heading"/><w:next w:val="TextBody"/><w:qFormat/><w:pPr><w:spacing w:before="200" w:after="120"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="32"/></w:rPr></w:style>`
    +`<w:style w:type="paragraph" w:styleId="TextBody"><w:name w:val="Body Text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="0" w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:style>`
    +`<w:style w:type="paragraph" w:styleId="Quotations"><w:name w:val="Quotations"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="0" w:after="283"/><w:ind w:left="567" w:right="567" w:hanging="0"/></w:pPr></w:style>`
    +`<w:style w:type="paragraph" w:styleId="PreformattedText"><w:name w:val="Preformatted Text"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr><w:rPr><w:rFonts w:ascii="Liberation Mono" w:hAnsi="Liberation Mono"/><w:sz w:val="20"/></w:rPr></w:style>`
    +`<w:style w:type="paragraph" w:styleId="HorizontalLine"><w:name w:val="Horizontal Line"/><w:basedOn w:val="Normal"/><w:pPr><w:pBdr><w:bottom w:val="double" w:sz="2" w:space="0" w:color="808080"/></w:pBdr></w:pPr></w:style>`
    +`<w:style w:type="character" w:styleId="SourceText"><w:name w:val="Source Text"/><w:qFormat/><w:rPr><w:rFonts w:ascii="Liberation Mono" w:hAnsi="Liberation Mono" w:eastAsia="Liberation Mono" w:cs="Liberation Mono"/></w:rPr></w:style>`
    +`<w:style w:type="character" w:styleId="StrongEmphasis"><w:name w:val="Strong Emphasis"/><w:qFormat/><w:rPr><w:b/><w:bCs/></w:rPr></w:style>`
    +`<w:style w:type="character" w:styleId="InternetLink"><w:name w:val="Internet Link"/><w:rPr><w:color w:val="000080"/><w:u w:val="single"/></w:rPr></w:style>`;
  const numbering=`<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:tabs><w:tab w:val="num" w:pos="0"/></w:tabs><w:ind w:left="720" w:hanging="360"/></w:pPr><w:rPr><w:rFonts w:ascii="OpenSymbol" w:hAnsi="OpenSymbol" w:cs="OpenSymbol" w:hint="default"/></w:rPr></w:lvl></w:abstractNum>`
    +listLevels(2,[["upperRoman","%1."],["decimal","%2)"]])
    +`<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="2"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="4"/></w:lvlOverride></w:num>`;
  const textBody='<w:pStyle w:val="TextBody"/><w:rPr></w:rPr>';
  const body=
    para(run("Chapter"),'<w:pStyle w:val="Heading2"/><w:numPr><w:ilvl w:val="1"/><w:numId w:val="0"/></w:numPr>')
    +para(`${run("Body with ")}<w:r><w:rPr><w:rStyle w:val="StrongEmphasis"/></w:rPr><w:t>strong emphasis</w:t></w:r>${run(" and ")}<w:r><w:rPr><w:rStyle w:val="SourceText"/></w:rPr><w:t>source()</w:t></w:r>${run(" in ")}${run("Liberation Sans",'<w:rFonts w:ascii="Liberation Sans" w:hAnsi="Liberation Sans"/>')}${run(".")}`,textBody)
    +para(`${run("A ")}<w:r><w:fldChar w:fldCharType="begin"></w:fldChar></w:r><w:r><w:instrText> HYPERLINK "https://www.libreoffice.org/" \\t "_blank"</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:rPr><w:rStyle w:val="InternetLink"/></w:rPr><w:t>field link</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>${run(" and a ")}<w:hyperlink w:anchor="target"><w:r><w:rPr><w:rStyle w:val="InternetLink"/></w:rPr><w:t>jump</w:t></w:r></w:hyperlink>`,textBody)
    +para(run("Quoted words"),'<w:pStyle w:val="Quotations"/>')
    +para(run("line 1"),'<w:pStyle w:val="PreformattedText"/>')+para(run("  line 2"),'<w:pStyle w:val="PreformattedText"/>')
    +para("",'<w:pStyle w:val="HorizontalLine"/>')
    +numbered("Point",1,0,"TextBody")+numbered("Fourth",2,0,"TextBody")+numbered("Nested",2,1,"TextBody")+numbered("Fifth",2,0,"TextBody")
    +para(`<w:bookmarkStart w:id="0" w:name="target"/>${run("Target")}<w:bookmarkEnd w:id="0"/>`,textBody)
    +para(`<w:r><w:pict><v:shape id="Image1" style="width:60pt;height:30pt" alt="Logo"><v:imagedata r:id="rIdLogo" o:title=""/></v:shape></w:pict></w:r>`)
    +`<w:sectPr><w:type w:val="nextPage"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:left="1134" w:right="1134" w:header="0" w:top="1134" w:footer="0" w:bottom="1134" w:gutter="0"/><w:pgNumType w:fmt="decimal"/><w:formProt w:val="false"/><w:textDirection w:val="lrTb"/></w:sectPr>`;
  return docx({styles,numbering,body,rels:[["rIdLogo","image","media/image1.png"]],media:{"image1.png":PNG}});
}

/** Google Docs: Arial defaults, Title/Heading styles, per-run colours and link styling, "●" bullets,
 * a page break run and an inline image without alt text. */
function googleDocsFixture():Uint8Array {
  const styles=`<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:cs="Arial" w:eastAsia="Arial" w:hAnsi="Arial"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
    +`<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="normal"/><w:qFormat/></w:style>`
    +`<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext w:val="1"/><w:spacing w:after="60" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="52"/></w:rPr></w:style>`
    +`<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext w:val="1"/><w:spacing w:before="400" w:after="120" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="40"/></w:rPr></w:style>`
    +`<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:rPr><w:color w:val="434343"/><w:sz w:val="28"/></w:rPr></w:style>`;
  const numbering=`<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="●"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr><w:rPr><w:u w:val="none"/></w:rPr></w:lvl><w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="○"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="1440" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>`
    +`<w:abstractNum w:abstractNumId="2"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>`
    +`<w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>`;
  const g=(text:string,rPr="")=>`<w:r><w:rPr><w:rtl w:val="0"/>${rPr}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
  const gp=(content:string,pPr="")=>`<w:p><w:pPr>${pPr}<w:rPr/></w:pPr>${content}</w:p>`;
  const body=
    gp(g("Project plan"),'<w:pStyle w:val="Title"/><w:rPr/>')
    +gp(`<w:bookmarkStart w:colFirst="0" w:colLast="0" w:name="_heading=h.abc123" w:id="0"/>${g("Goals")}<w:bookmarkEnd w:id="0"/>`,'<w:pStyle w:val="Heading1"/>')
    +gp(`${g("Visit ")}<w:hyperlink r:id="rId9"><w:r><w:rPr><w:color w:val="1155cc"/><w:u w:val="single"/><w:rtl w:val="0"/></w:rPr><w:t xml:space="preserve">our site</w:t></w:r></w:hyperlink>${g(" in ")}${g("red","<w:color w:val=\"ff0000\"/>")}${g(" or ")}${g("highlighted","<w:highlight w:val=\"yellow\"/>")}${g(" at 14pt","<w:sz w:val=\"28\"/><w:szCs w:val=\"28\"/>")}${g(".")}`)
    +gp(g("first"),'<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:ind w:left="720" w:hanging="360"/>')
    +gp(g("nested"),'<w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr><w:ind w:left="1440" w:hanging="360"/>')
    +gp(g("one"),'<w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr><w:ind w:left="720" w:hanging="360"/>')
    +gp(g("Section"),'<w:pStyle w:val="Heading3"/>')
    +gp(`${g("Centered")}`,'<w:jc w:val="center"/>')
    +gp(`<w:r><w:br w:type="page"/></w:r>`)
    +gp(drawing("rId7",2857500,1428750,""))
    +`<w:sectPr><w:pgSz w:h="15840" w:w="12240" w:orient="portrait"/><w:pgMar w:bottom="1440" w:top="1440" w:left="1440" w:right="1440" w:header="720" w:footer="720"/><w:pgNumType w:start="1"/></w:sectPr>`;
  return docx({styles,numbering,body,rels:[["rId9","hyperlink","https://www.google.com/url?q=https://example.com&sa=D",true],["rId7","image","media/image1.png"]],media:{"image1.png":PNG}});
}

describe("DOCX import producer fixtures",()=>{
  it("maps Word desktop output and reports its review state, notes, fields and page furniture",async()=>{
    const images=host(),result=await importDocx(stagingOwner().owner,wordFixture(),{image:images.image}),root=rootOf(result);
    expect(blocks(root)).toEqual([
      {type:"heading",text:"Annual report"},{type:"heading",text:"Overview"},{type:"paragraph",text:"Plain bold strong site back"},
      {type:"paragraph",text:"Kept inserted text"},{type:"paragraph",text:"Commented with note"},{type:"paragraph",text:"Page 1"},
      {type:"bullet-list",text:"Bullet ABullet A.1Bullet B"},{type:"paragraph",text:"Between lists"},
      {type:"ordered-list",text:"Step oneStep twoSub stepStep three"},{type:"ordered-list",text:"Restarted"},
      {type:"table",text:"NameDetailTallxyzw"},{type:"paragraph",text:""},{type:"image",text:""},{type:"paragraph",text:"After box"},
      {type:"paragraph",text:"Before break"},{type:"page-break",text:""},{type:"paragraph",text:"After break"},
    ]);
    const [title,overview,inline]=root.children;
    expect(title.properties["breditor/level"]).toBe(1);
    // Heading styles' presentation (theme colour, size) belongs to the heading, not to text formats.
    expect(overview.children[0].formats).toEqual([]);expect(overview.properties["breditor/bookmark"]).toBe("Overview");
    const formats=(text:string)=>inline.children.find((n:any)=>n.text===text)?.formats.map((f:any)=>f.type);
    // Direct bold and the Strong character style are one native format, so the runs merge.
    expect(formats("bold strong")).toEqual(["breditor/strong"]);
    expect(inline.children.find((n:any)=>n.text==="site").formats).toEqual([{type:"breditor-inline/link",properties:{"breditor-inline/href":"https://example.com/report","breditor-inline/new-window":false}}]);
    expect(inline.children.find((n:any)=>n.text==="back").formats[0].properties["breditor-inline/href"]).toBe("#Overview");
    // Lists: nesting, continued numbering across a shared abstract definition, and a restart.
    const bullets=root.children[6];expect(bullets.children).toHaveLength(2);expect(bullets.children[0].children[1].type).toBe("breditor/bullet-list");
    const steps=root.children[8];expect(steps.properties["breditor/start"]).toBe(1);expect(steps.children).toHaveLength(3);
    expect(steps.children[1].children[1]).toMatchObject({type:"breditor/ordered-list",properties:{"breditor/start":1,"breditor/list-style":2}});
    expect(root.children[9].properties["breditor/start"]).toBe(1);
    // Table: header row, horizontal and vertical merges, grid widths (twips / 15).
    const table=root.children[10];
    expect(semantic(table).props).toEqual({"breditor/columns":[200,200,200],"breditor/merges":[[0,0,1,2],[1,2,0,0]]});
    expect(table.children.map((row:any)=>row.children.map((c:any)=>c.properties["breditor/header"]))).toEqual([[true,true,true],[false,false,false],[false,false,false]]);
    // Image: host binding, alt text, extent in pixels and the DrawingML click link.
    expect(root.children[12].properties).toMatchObject({"breditor/asset-id":"asset-1","breditor/alt-text":"Revenue chart","breditor/width":100,"breditor/height":50,"breditor/image-href":"https://example.com/chart"});
    expect(images.seen).toHaveLength(1);
    expect(lossMap(result)).toEqual({comment:1,field:2,note:1,"page-layout":1,"style-approximation":1,"tracked-change":2,"unsupported-element":1});
  });
  it("maps LibreOffice Writer output",async()=>{
    const images=host(),result=await importDocx(stagingOwner().owner,libreOfficeFixture(),{image:images.image}),root=rootOf(result);
    expect(blocks(root)).toEqual([
      {type:"heading",text:"Chapter"},{type:"paragraph",text:"Body with strong emphasis and source() in Liberation Sans."},
      {type:"paragraph",text:"A field link and a jump"},{type:"blockquote",text:"Quoted words"},{type:"code-block",text:"line 1\n  line 2"},
      {type:"horizontal-rule",text:""},{type:"bullet-list",text:"Point"},{type:"ordered-list",text:"FourthNestedFifth"},{type:"paragraph",text:"Target"},{type:"image",text:""},
    ]);
    expect(root.children[0].properties["breditor/level"]).toBe(2);
    const body=root.children[1].children.map((n:any)=>[n.text,n.formats.map((f:any)=>f.type)]);
    expect(body).toEqual([["Body with ",[]],["strong emphasis",["breditor/strong"]],[" and ",[]],["source()",["breditor-inline/code"]],[" in ",[]],["Liberation Sans",["breditor-inline/font-family"]],[".",[]]]);
    const links=root.children[2].children;
    expect(links[1]).toMatchObject({text:"field link",formats:[{type:"breditor-inline/link",properties:{"breditor-inline/href":"https://www.libreoffice.org/","breditor-inline/new-window":true}}]});
    expect(links[3].formats[0].properties["breditor-inline/href"]).toBe("#target");
    expect(root.children[8].properties["breditor/bookmark"]).toBe("target");
    const ordered=root.children[7];
    expect(ordered.properties).toMatchObject({"breditor/start":4,"breditor/list-style":5});
    expect(ordered.children[0].children[1].properties["breditor/start"]).toBe(1);
    expect(root.children[9].properties).toMatchObject({"breditor/alt-text":"Logo","breditor/width":80,"breditor/height":40});
    // Liberation Sans → sans-serif. Semantic styles (Quotations, Preformatted Text, Horizontal Line)
    // contribute no layout or run formatting of their own, so their indents and fonts are not reported.
    expect(root.children[1].properties["breditor/line-height-percent"]).toBe(115);
    expect(lossMap(result)).toEqual({"style-approximation":1});
  });
  it("maps Google Docs output",async()=>{
    const images=host(),result=await importDocx(stagingOwner().owner,googleDocsFixture(),{image:images.image}),root=rootOf(result);
    expect(blocks(root)).toEqual([
      {type:"heading",text:"Project plan"},{type:"heading",text:"Goals"},{type:"paragraph",text:"Visit our site in red or highlighted at 14pt."},
      {type:"bullet-list",text:"firstnested"},{type:"ordered-list",text:"one"},{type:"heading",text:"Section"},{type:"paragraph",text:"Centered"},
      {type:"page-break",text:""},{type:"image",text:""},
    ]);
    const runs=root.children[2].children.map((n:any)=>[n.text,n.formats.map((f:any)=>[f.type,Object.values(f.properties)[0]??null])]);
    expect(runs).toEqual([["Visit ",[]],["our site",[["breditor-inline/link","https://www.google.com/url?q=https://example.com&sa=D"]]],[" in ",[]],["red",[["breditor-inline/text-color",0xff0000]]],[" or ",[]],["highlighted",[["breditor-inline/background-color",0xffff00]]],[" at 14pt",[["breditor-inline/text-size",19]]],[".",[]]]);
    expect(root.children[5].properties["breditor/level"]).toBe(3);expect(root.children[5].children[0].formats).toEqual([]);
    expect(root.children[6].properties["breditor/block-align"]).toBe(2);
    expect(root.children[8].properties).toMatchObject({"breditor/alt-text":"Image","breditor/width":300,"breditor/height":150});
    // Title → heading 1, 14pt = 18.67px, and the missing alt text.
    expect(lossMap(result)).toEqual({"image-alt":1,"style-approximation":2});
  });
});

import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
// @ts-expect-error -- dependency-free .mjs fixture source shared with the capture script
import {wordInlineDocument} from "../../../scripts/office-fixture-document.mjs";
/**
 * CAPTURED (not reconstructed) desktop Word clipboard for inline formatting: scripts/capture-office-clipboard-fixtures.mjs
 * exports wordInlineDocument() (scripts/office-fixture-document.mjs) to DOCX, opens it in Microsoft Word for Mac,
 * selects all and copies; word-desktop-inline-macos.json keeps the pasteboard HTML. The import is compared with that
 * SAME source document, so a loss cannot hide behind import/export symmetry. Owner decision (2026-12-12): desktop Word
 * stands in for the Word for the web sample, which needs a Microsoft online account.
 */
const capture=JSON.parse(readFileSync(new URL("./fixtures/captured/word-desktop-inline-macos.json",import.meta.url),"utf8")) as {format:string;producer:{application:string;version:string};capturedAt:string;html:string};
function staging(){
  const owner={supportsClipboardInterchange:()=>true,
    admitClipboardRoot(kind:string,root:string){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
    validateClipboard(source:string){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}} as unknown as InterchangeOwner;
  return createRichInterchange(owner);
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J=any;
const value=(f:J)=>{const v=Object.values(f.properties)[0];return v===undefined?"":`=${typeof v==="number"&&f.type.endsWith("color")?`#${v.toString(16).padStart(6,"0")}`:v}`;};
/**
 * Each paragraph as merged runs of `[text, formats]`. Word's body default (Aptos 11 pt, which imports as the sans
 * preset at 15 px) is on every imported run; it is dropped on both sides, so only formatting the source sets is compared.
 * (The source's explicit Arial is the same sans preset, so its family is not separately visible after the drop.)
 */
function paragraphs(root:J):[string,string[]][][]{
  const isDefault=(f:J)=>f.type==="breditor-inline/font-family"&&f.properties["breditor-inline/family"]===2||f.type==="breditor-inline/text-size"&&f.properties["breditor-inline/pixels"]===15;
  return root.children.map((p:J)=>{
    const out:[string,string[]][]=[];
    for(const r of p.children){
      const formats=r.formats.filter((f:J)=>!isDefault(f)).map((f:J)=>f.type.split("/")[1]+value(f)).sort();
      const last=out.at(-1);
      if(last&&last[1].join()===formats.join())last[0]+=r.text;else out.push([r.text,formats]);
    }
    return out;
  });
}

describe("captured desktop Word inline formatting",()=>{
  it("records real producer output with its provenance",()=>{
    expect(capture.format).toBe("breditor/captured-clipboard");
    expect(capture.producer.application).toBe("microsoft-word");
    expect(capture.producer.version).toMatch(/^16\./);
    expect(capture.capturedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(capture.html).not.toMatch(/\/Users\/(?!owner\/)/);
  });
  it("imports scripts, strike, highlights, colour, sizes and families exactly as the source document has them",()=>{
    const result=staging().importHtml(capture.html);if(!result.ok)throw Error(result.error);
    const imported=paragraphs(JSON.parse(result.value.structuredJson).document.root);
    const source=paragraphs(JSON.parse(wordInlineDocument()).root);
    expect(imported).toEqual(source);
    // Spot checks against Word's own markup: <sub>/<sup>, <s>, background:yellow, #C6EFCE on #1F4E79,
    // 18 pt and 7.5 pt, and "Times New Roman"/"Courier New".
    expect(imported[0]).toContainEqual(["2",["subscript"]]);expect(imported[0]).toContainEqual(["2",["superscript"]]);
    expect(imported[1]).toEqual([["Footnote marker",[]],["1",["superscript"]],[" and index x",[]],["i",["subscript"]],[".",[]]]);
    expect(imported[2]).toContainEqual(["highlighted",["background-color=#ffff00"]]);
    expect(imported[2]).toContainEqual(["blue on green",["background-color=#c6efce","text-color=#1f4e79"]]);
    expect(imported[3]).toEqual([["Large",["text-size=24"]],[" and ",[]],["small",["text-size=10"]],[" text.",[]]]);
    expect(imported[4]).toContainEqual(["Times",["font-family=3"]]);expect(imported[4]).toContainEqual(["Courier",["font-family=4"]]);
    // Only Word's presentation is reported (mso-* properties, line-height, the Aptos/Calibri defaults); no content loss.
    expect(result.losses.map(l=>l.code).sort()).toEqual(["style-approximation","unsupported-style"]);
  });
});

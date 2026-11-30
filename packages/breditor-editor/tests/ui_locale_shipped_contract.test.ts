/**
 * Contract for the shipped chrome translations (`@breditor/editor/locales/*`). Every shipped catalog must
 * translate every English key with exactly the English placeholders, label every standard toolbar control
 * (with all of its fields and select options), every standard slash item, every interchange notice code and
 * every built-in special-character category, and validate through `resolveUiLocale`. Adding an English key,
 * control, field, option, slash item or notice code without translating it in every shipped locale fails here.
 */
import {describe,expect,it} from "vitest";
import {readFileSync,readdirSync} from "node:fs";
import {join} from "node:path";
import {createStandardRichInlinePresentationV1 as createSharedPresentation} from "@breditor/experimental-rich-content";
import {richUiStringsEn,resolveRichUi,richUiNoticeCodes,type RichUiOptions,type RichUiStrings} from "../../breditor-experimental-rich-content/src/ui_locale.js";
import {standardRichSlashPicks} from "../../breditor-experimental-rich-content/src/slash_command_items.js";
import {richSpecialCharacterCategories} from "../../breditor-experimental-rich-content/src/special_characters.js";
import {defaultToolbar} from "../../breditor-experimental-rich-content/src/actions.js";
import {createStandardRichToolbarV1} from "../../breditor-experimental-rich-content/src/standard_toolbar.js";
import {createStructuralRichToolbarV2} from "../../breditor-experimental-rich-content/src/structural_controls_v2.js";
import {createLayoutRichToolbarV3} from "../../breditor-experimental-rich-content/src/layout_toolbar_v3.js";
import {createRichToolbarV4} from "../../breditor-experimental-rich-content/src/rich_toolbar_v4.js";
import {createSelectionRichToolbarV1} from "../../breditor-experimental-rich-content/src/selection_toolbar.js";
import {createFormattingProductivityToolbar} from "../../breditor-experimental-rich-content/src/formatting_productivity.js";
import {rubyControls} from "../../breditor-experimental-rich-content/src/ruby.js";
import {footnoteControls} from "../../breditor-experimental-rich-content/src/footnote.js";
import {createStandardRichInlinePresentationV1} from "../../breditor-experimental-rich-content/src/standard_inline_v1.js";
import {defaultSharedToolbar} from "../../breditor-collaboration/src/toolbar.js";
import {createStandardSharedToolbarV1} from "../../breditor-collaboration/src/standard_toolbar.js";
import {createStructuralSharedToolbarV2} from "../../breditor-collaboration/src/structural_controls_v2.js";
import {createLayoutSharedToolbarV3} from "../../breditor-collaboration/src/layout_toolbar_v3.js";
import {createRichSharedToolbarV4} from "../../breditor-collaboration/src/rich_toolbar_v4.js";
import {richImageUrlControlSpec} from "../../breditor-experimental-rich-content/src/image_url_control.js";
import {createRichEmojiToolbar} from "../../breditor-experimental-rich-content/src/emoji_picker.js";
import {createRichEmojiCatalog} from "../../breditor-experimental-rich-content/src/emoji.js";
import {emojiDatasetEn} from "../src/emoji_data.js";
import {defaultRichUi} from "../../breditor-experimental-rich-content/src/ui_locale.js";
import {staticInlineCatalogV4} from "../src/static_document.js";
import {uiDe} from "../src/locales/de.js";
import {uiFr} from "../src/locales/fr.js";
import {uiEs} from "../src/locales/es.js";
import {uiUk} from "../src/locales/uk.js";
import {uiAr} from "../src/locales/ar.js";

const shipped:readonly [string,RichUiOptions,"ltr"|"rtl"][]=[["de",uiDe,"ltr"],["fr",uiFr,"ltr"],["es",uiEs,"ltr"],["uk",uiUk,"ltr"],["ar",uiAr,"rtl"]];

/** Sorted placeholder names of one template. */
const placeholders=(text:string)=>[...text.matchAll(/\{([A-Za-z]+)\}/g)].map(match=>match[1]!).sort();
/** Every way a translated string set can drift from English: missing keys, extra keys and placeholder differences. */
function stringGaps(english:Readonly<Record<string,string>>,translated:Readonly<Record<string,string>>):string[]{
 const gaps:string[]=[];
 for(const [key,text] of Object.entries(english)){
  const local=translated[key];
  if(typeof local!=="string"){gaps.push(`missing ${key}`);continue;}
  if(placeholders(local).join()!==placeholders(text).join())gaps.push(`placeholders ${key}: {${placeholders(local).join()}} vs {${placeholders(text).join()}}`);
 }
 for(const key of Object.keys(translated))if(!Object.prototype.hasOwnProperty.call(english,key))gaps.push(`unknown ${key}`);
 return gaps;
}

// Presentation-only owner stub: the toolbar factories read capabilities and labels, never run commands here.
const fingerprint=`sha256:${"ef".repeat(32)}`;
const catalogJson=JSON.stringify({format:"breditor/inline-format-catalog",formatVersion:1,schema:{name:"breditor/rich-test",version:1,fingerprint},formats:[...staticInlineCatalogV4].sort((a,b)=>a.kind<b.kind?-1:1)});
const state=(format:string)=>(kind:string)=>({format,formatVersion:1,formatKind:kind,schema:{name:"breditor/rich-test",version:1,fingerprint},state:{kind:"unset"}});
const owner=(language:1|2|3|4)=>({supportsStandardInlineControls:()=>true,caretFormats:()=>[],inlineFormatState:state("breditor/rich-inline-format-state"),
 supportsSelectionFormatting:()=>true,selectionFormatState:state("breditor/rich-selection-format-state"),supportsCaseChange:()=>true,
 selectionPolicy:()=>"original",supportsRichLanguageV4:()=>language===4,supportsInlineCommandsV4:()=>language===4,supportsSharedStructureV4:()=>language===4,
 richLanguageVersion:()=>language,supportsListNumbering:()=>language===4,supportsTextLanguage:()=>language===4,supportsImageLinks:()=>language===4,supportsDetails:()=>language===4,
 supportsTableCaptions:()=>language===4,supportsPageBreaks:()=>language===4,supportsBookmarks:()=>language===4,supportsAtomEditing:()=>true,supportsBlockLayout:()=>language>=3,
 blockLayoutState:()=>({format:"breditor/rich-block-layout-state",formatVersion:1,schema:{name:"t",version:1,fingerprint},blocks:"0",alignment:{kind:"unavailable"},direction:{kind:"unavailable"},indent:{kind:"unavailable"},lineHeightPercent:{kind:"unavailable"}})}) as never;
type Presentation={readonly id:string;readonly label:string;readonly mixedHint?:string;readonly fields?:readonly {readonly id:string;readonly label:string;readonly options?:readonly {readonly value:string;readonly label:string}[]}[]};
const presentation=()=>createStandardRichInlinePresentationV1(catalogJson);
const sharedPresentation=()=>createSharedPresentation(catalogJson);
const toolbars:readonly [string,readonly Presentation[]][]=[
 ["default",defaultToolbar],["V1",createStandardRichToolbarV1(owner(1),presentation())],["V2",createStructuralRichToolbarV2(owner(2),presentation())],
 ["V3",createLayoutRichToolbarV3(owner(3),presentation())],["V4",createRichToolbarV4(owner(4),presentation())],["selection",createSelectionRichToolbarV1(owner(4),presentation())],
 ["productivity",createFormattingProductivityToolbar(owner(4),presentation(),{caseChange:{}})],["ruby",rubyControls(owner(4),true)],["footnote",footnoteControls(owner(4),true)],["shared",defaultSharedToolbar as unknown as readonly Presentation[]],
 ["shared V1",createStandardSharedToolbarV1(owner(1),sharedPresentation())],["shared V2",createStructuralSharedToolbarV2(owner(2),sharedPresentation())],
 ["shared V3",createLayoutSharedToolbarV3(owner(3),sharedPresentation())],["shared V4",createRichSharedToolbarV4(owner(4),sharedPresentation())],
 // Opt-in "Image from URL" form (added to the standard local and shared toolbars by the `imageUrl` option).
 ["image-url",[richImageUrlControlSpec({check(){},insert:async()=>undefined,announce(){},report(){},ui:()=>defaultRichUi})]],
 // Opt-in emoji picker (docs/EMOJI.md).
 ["emoji",createRichEmojiToolbar({},{catalog:createRichEmojiCatalog({dataset:emojiDatasetEn})})],
];

describe("shipped UI translations",()=>{
 it("detects a missing key, an extra key and placeholder drift",()=>{
  const english={a:"Apply {label}",b:"{count} items",c:"Plain"};
  expect(stringGaps(english,{a:"Anwenden: {label}",b:"Elemente: {count}",c:"Einfach"})).toEqual([]);
  expect(stringGaps({...english,d:"New key"},{a:"Anwenden: {label}",b:"Elemente: {count}",c:"Einfach"})).toEqual(["missing d"]);
  expect(stringGaps(english,{a:"Anwenden",b:"Elemente: {count} {label}",c:"Einfach",z:"x"})).toEqual(["placeholders a: {} vs {label}","placeholders b: {count,label} vs {count}","unknown z"]);
 });
 it("covers the toolbars this contract measures",()=>{
  for(const [name,list] of toolbars)expect(list.length,name).toBeGreaterThan(0);
  const ids=new Set(toolbars.flatMap(([,list])=>list.map(control=>control.id)));
  for(const id of ["bold","link","block-alignment","list-numbering","bookmark","case-title","format-painter","ruby","footnote","remove-footnote","add-caption"])expect(ids.has(id),id).toBe(true);
 });
 for(const [lang,ui,direction] of shipped)describe(lang,()=>{
  it("names its chrome language and direction and validates",()=>{
   expect(ui.lang).toBe(lang);expect(ui.direction).toBe(direction);
   const locale=resolveRichUi(ui);expect(locale.lang).toBe(lang);expect(locale.direction).toBe(direction);
   const node=document.createElement("div");locale.applyChrome(node);expect(node.dir).toBe(direction);expect(node.lang).toBe(lang);
  });
  it("translates every English string with exactly the English placeholders",()=>{
   expect(stringGaps(richUiStringsEn,ui.strings as Readonly<Record<string,string>>)).toEqual([]);
   const strings=ui.strings as RichUiStrings;
   // Untranslated copies are allowed only for format-only templates and keyboard key names.
   const formatOnly=(text:string)=>!/[A-Za-z]{2,}/.test(text.replace(/\{[A-Za-z]+\}/g,""));
   const same=Object.keys(richUiStringsEn).filter(key=>strings[key as keyof RichUiStrings]===richUiStringsEn[key as keyof RichUiStrings]&&!formatOnly(richUiStringsEn[key as keyof RichUiStrings])&&!key.startsWith("key"));
   expect(same.length,same.join()).toBeLessThanOrEqual(8);
  });
  it("labels every standard toolbar control, field and option",()=>{
   const locale=resolveRichUi(ui);
   for(const [name,list] of toolbars){
    expect(()=>locale.checkControls(list),name).not.toThrow();
    for(const control of list){
     const entry=ui.controls?.[control.id],localized=locale.control(control);
     expect(entry?.label,`${name} ${control.id}`).toBeTruthy();
     expect(localized.label).toBe(entry!.label);
     if(control.mixedHint)expect(entry?.mixedHint,`${name} ${control.id} mixedHint`).toBeTruthy();
     for(const field of control.fields??[]){
      const local=entry?.fields?.[field.id];expect(local?.label,`${name} ${control.id}.${field.id}`).toBeTruthy();
      const rendered=localized.fields?.find(candidate=>candidate.id===field.id);
      for(const option of field.options??[]){
       const key=option.value==="reject_formatted"?"rejectFormatted":option.value==="remove_formats"?"removeFormats":option.value;
       const label=local?.options?.[key];
       expect(label,`${name} ${control.id}.${field.id}=${option.value}`).toBeTruthy();
       expect(rendered?.options?.find(candidate=>candidate.value===option.value)?.label).toBe(label);
      }
     }
    }
   }
  });
  it("labels every standard slash item, notice code and special-character category",()=>{
   const locale=resolveRichUi(ui);
   expect(Object.keys(ui.slashItems??{}).sort()).toEqual(standardRichSlashPicks.map(pick=>pick.id).sort());
   for(const pick of standardRichSlashPicks){
    const item=locale.slashItem({id:pick.id,label:pick.label??pick.id,keywords:pick.keywords??[]});
    expect(item.label).toBe(ui.slashItems![pick.id as keyof typeof ui.slashItems]!.label);expect(item.keywords!.length).toBeGreaterThan(0);
   }
   expect(Object.keys(ui.notices??{}).sort()).toEqual([...richUiNoticeCodes].sort());
   for(const code of richUiNoticeCodes)expect(locale.notice(code)).toBe(ui.notices![code]);
   for(const category of richSpecialCharacterCategories)expect(locale.specialCharacterLabel!("category",category.id,"\u0000")).toBe(ui.specialCharacters!.categories![category.id]);
  });
 });
 it("are separate type-only modules that nothing else in the SDK imports",()=>{
  // Vitest runs this package from its own directory (see vitest.config.ts).
  const root=join(process.cwd(),"src"),locales=join(root,"locales");
  const files=readdirSync(locales).sort();expect(files).toEqual(shipped.map(([lang])=>`${lang}.ts`).sort());
  for(const file of files){
   const imports=readFileSync(join(locales,file),"utf8").split("\n").filter(line=>/^\s*(import|export)\b.*\bfrom\b/.test(line));
   expect(imports.every(line=>/^import type\b/.test(line)),file).toBe(true);
  }
  for(const file of readdirSync(root).filter(name=>/\.tsx?$/.test(name)))expect(readFileSync(join(root,file),"utf8").includes("locales/"),file).toBe(false);
  const manifest=JSON.parse(readFileSync(join(process.cwd(),"package.json"),"utf8")) as {exports:Record<string,{types:string;import:string}>};
  for(const [lang] of shipped)expect(manifest.exports[`./locales/${lang}`]).toEqual({types:`./dist/locales/${lang}.d.ts`,import:`./dist/locales/${lang}.js`});
 });
});

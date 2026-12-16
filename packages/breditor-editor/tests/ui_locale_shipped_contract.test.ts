/**
 * Contract for the shipped chrome translations (`@breditor/editor/locales/*`). Every shipped catalog must
 * translate every English key with exactly the English placeholders, label every standard toolbar control
 * (with all of its fields and select options), every standard slash item, every interchange notice code and
 * every built-in special-character category and every native (Rust/Wasm and wrapper) refusal code, and validate through
 * `resolveUiLocale`. Adding an English key, control, field, option, slash item, notice code or native refusal code
 * without translating it in every shipped locale fails here.
 */
import {describe,expect,it} from "vitest";
import {readFileSync,readdirSync,statSync} from "node:fs";
import {join} from "node:path";
import {createStandardRichInlinePresentationV1 as createSharedPresentation} from "@breditor/experimental-rich-content";
import {richUiStringsEn,resolveRichUi,richUiNoticeCodes,type RichUiOptions,type RichUiStrings} from "../../breditor-experimental-rich-content/src/ui_locale.js";
import {standardRichSlashPicks} from "../../breditor-experimental-rich-content/src/slash_command_items.js";
import {richSpecialCharacterCategories,createSpecialCharacterCatalog,filterSpecialCharacters} from "../../breditor-experimental-rich-content/src/special_characters.js";
import {defaultToolbar} from "../../breditor-experimental-rich-content/src/actions.js";
import {createStandardRichToolbarV1} from "../../breditor-experimental-rich-content/src/standard_toolbar.js";
import {createStructuralRichToolbarV2} from "../../breditor-experimental-rich-content/src/structural_controls_v2.js";
import {createLayoutRichToolbarV3} from "../../breditor-experimental-rich-content/src/layout_toolbar_v3.js";
import {createRichToolbarV4} from "../../breditor-experimental-rich-content/src/rich_toolbar_v4.js";
import {templateControlDefinitions} from "../../breditor-experimental-rich-content/src/template_controls.js";
import {crossReferenceToolbarControls} from "../../breditor-experimental-rich-content/src/cross_references.js";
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

/**
 * Every stable native refusal code, read from the sources that mint them so the list cannot drift: the Rust source
 * of `breditor-wasm` (the crate whose `BreditorError` carries `code`) and the package JavaScript/TypeScript that
 * throws `RichCommandError` itself (for example `breditor_rich.boundary` in the rich-content wrapper). Comment lines
 * are skipped; every remaining two-part `"breditor_rich.*"` / `"breditor_wasm.*"` string literal is a code. Tests
 * and the locale catalogs themselves are not sources.
 */
/**
 * Native codes the shipped catalogs deliberately leave out of `refusals`, so the status line shows
 * `refusalUnknown` with the code: `breditor_rich.boundary` is the SDK's own invariant check (a missing or
 * malformed native result, a bug), and the visible code is what a bug report needs.
 */
const codeVisibleRefusals=["breditor_rich.boundary"];
function nativeRefusalCodes():string[]{
 // Vitest runs this package from its own directory (see vitest.config.ts).
 const repository=join(process.cwd(),"../.."),codes=new Set<string>();
 const scan=(path:string):void=>{
  for(const line of readFileSync(path,"utf8").split("\n")){
   if(/^\s*(?:\/\/|\*|\/\*)/.test(line))continue;
   for(const match of line.matchAll(/["'`](breditor_(?:rich|wasm|shared)\.[a-z0-9_]+)["'`]/g))codes.add(match[1]!);
  }
 };
 const walk=(directory:string,accept:(name:string)=>boolean):void=>{
  for(const name of readdirSync(directory).sort()){
   const path=join(directory,name);
   if(statSync(path).isDirectory()){if(name!=="locales"&&name!=="node_modules"&&name!=="dist")walk(path,accept);continue;}
   if(accept(name))scan(path);
  }
 };
 walk(join(repository,"crates/breditor-wasm/src"),name=>name.endsWith(".rs"));
 for(const pkg of readdirSync(join(repository,"packages")).sort()){
  const root=join(repository,"packages",pkg);
  for(const entry of ["index.js","rendering.js"])try{scan(join(root,entry));}catch{/* not every package has a wrapper */}
  try{statSync(join(root,"src"));}catch{continue;}
  walk(join(root,"src"),name=>/\.(?:ts|tsx|js|mjs)$/.test(name)&&!/\.test\.|\.d\.ts$/.test(name));
 }
 return [...codes].sort();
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
 ["templates",templateControlDefinitions()],
 ["heading cross-references",crossReferenceToolbarControls({supportsCrossReferences:()=>true} as never)],
 ["cross-reference targets",crossReferenceToolbarControls({supportsCrossReferences:()=>true,crossReferenceVersion:()=>2} as never)],
];

describe("shipped UI translations",()=>{
 it("detects a missing key, an extra key and placeholder drift",()=>{
  const english={a:"Apply {label}",b:"{count} items",c:"Plain"};
  expect(stringGaps(english,{a:"Anwenden: {label}",b:"Elemente: {count}",c:"Einfach"})).toEqual([]);
  expect(stringGaps({...english,d:"New key"},{a:"Anwenden: {label}",b:"Elemente: {count}",c:"Einfach"})).toEqual(["missing d"]);
  expect(stringGaps(english,{a:"Anwenden",b:"Elemente: {count} {label}",c:"Einfach",z:"x"})).toEqual(["placeholders a: {} vs {label}","placeholders b: {count,label} vs {count}","unknown z"]);
 });
 it("reads the native refusal codes from the Rust and wrapper sources",()=>{
  const codes=nativeRefusalCodes();
  // A broken extraction (moved crate, changed literal style) must not pass vacuously.
  expect(codes.length).toBeGreaterThan(130);
  // Rust-minted and wrapper-minted codes are both found.
  for(const code of ["breditor_rich.read_only","breditor_rich.stale_observation","breditor_rich.search_query","breditor_wasm.unknown_action","breditor_rich.boundary","breditor_rich.search_unavailable","breditor_rich.text_language_runtime"])expect(codes).toContain(code);
 });
 it("covers the toolbars this contract measures",()=>{
  for(const [name,list] of toolbars)expect(list.length,name).toBeGreaterThan(0);
  const ids=new Set(toolbars.flatMap(([,list])=>list.map(control=>control.id)));
  for(const id of ["bold","link","block-alignment","list-numbering","bookmark","case-title","format-painter","ruby","footnote","remove-footnote","add-caption","merge-field","template-slot","remove-template-slot","cross-reference","cross-reference-target","update-cross-references"])expect(ids.has(id),id).toBe(true);
 });
 for(const [lang,ui,direction] of shipped)describe(lang,()=>{
  it("names its chrome language and direction and validates",()=>{
   expect(ui.lang).toBe(lang);expect(ui.direction).toBe(direction);
   const locale=resolveRichUi(ui);expect(locale.lang).toBe(lang);expect(locale.direction).toBe(direction);
   const node=document.createElement("div");locale.applyChrome(node);expect(node.dir).toBe(direction);expect(node.lang).toBe(lang);
  });
  it("localizes the starter control and keeps catalog labels from the host",()=>{
   const locale=resolveRichUi(ui);
   const control={id:"insert-template",label:"Insert template",fields:[{id:"template",label:"Template",type:"select" as const,options:[{value:"project",label:"Project outline"}]}]};
   expect(()=>locale.checkControls([control])).not.toThrow();
   const rendered=locale.control(control);
   expect(rendered.label).toBe(ui.controls?.[control.id]?.label);
   expect(rendered.fields[0]?.label).toBe(ui.controls?.[control.id]?.fields?.["template"]?.label);
   expect(rendered.fields[0]?.options[0]?.label).toBe("Project outline");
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
   // Every built-in character has exactly one translated name; search finds it by the translated name.
   const builtIn=richSpecialCharacterCategories.flatMap(category=>category.characters);
   expect(Object.keys(ui.specialCharacters!.characters??{}).sort()).toEqual(builtIn.map(item=>item.character).sort());
   const catalog=createSpecialCharacterCatalog(),translated=builtIn.filter(item=>ui.specialCharacters!.characters![item.character]!==item.name);
   // Most names differ from English; a few international terms (Nabla, Integral, …) may coincide.
   expect(translated.length).toBeGreaterThan(builtIn.length*0.9);
   for(const item of builtIn){
    const name=locale.specialCharacterLabel!("character",item.character,"\u0000");
    expect(name,item.name).toBe(ui.specialCharacters!.characters![item.character]);
    expect(name.length,item.name).toBeLessThanOrEqual(128);expect(name.trim(),item.name).toBe(name);expect(/[\u0000-\u001f\u007f]/.test(name),item.name).toBe(false);
    const found=filterSpecialCharacters(catalog,name,null,locale);
    expect(found.map(match=>match.character),item.name).toContain(item.character);
    expect(found.find(match=>match.character===item.character)!.name).toBe(name);
   }
  });
  it("translates every native refusal code and keeps unknown native codes visible",()=>{
   const locale=resolveRichUi(ui),all=nativeRefusalCodes(),codes=all.filter(code=>!codeVisibleRefusals.includes(code));
   // Exactly the native codes: a missing one fails, and so does an entry for a code Rust no longer returns.
   expect(Object.keys(ui.refusals??{}).sort()).toEqual(codes);
   for(const code of codeVisibleRefusals){
    expect(all).toContain(code);
    const text=locale.describe(Object.assign(Error("the rich editor request was rejected"),{code}),"x");
    expect(text,code).toBe(locale.text("refusalUnknown",{code}));expect(text,code).toContain(code);
   }
   const english="the rich editor request was rejected";
   for(const code of codes){
    const text=locale.describe(Object.assign(Error(english),{code}),"x");
    expect(text,code).toBe(ui.refusals![code]);expect(text,code).not.toBe(english);
   }
   const unknown=locale.describe(Object.assign(Error(english),{code:"breditor_rich.from_a_newer_runtime"}),"x");
   expect(unknown).toBe(locale.text("refusalUnknown",{code:"breditor_rich.from_a_newer_runtime"}));expect(unknown).toContain("breditor_rich.from_a_newer_runtime");
   // Non-native codes and plain errors keep their developer message, as before.
   expect(locale.describe(Object.assign(Error("Relay said no"),{code:"permission_denied"}),"x")).toBe("Relay said no");
   expect(locale.describe(Error("plain developer text"),"x")).toBe("plain developer text");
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

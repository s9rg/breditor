import {describe,expect,it,vi} from "vitest";
import * as uiLocale from "../../breditor-experimental-rich-content/src/ui_locale.js";
import {render,structuralBlockStylesV2} from "../../breditor-experimental-rich-content/src/render.js";
import {presentationModel} from "../../breditor-experimental-rich-content/src/model.js";
import {RICH_TASK_LABEL_MAX_CODE_POINTS,richTaskCheckLabel} from "../../breditor-experimental-rich-content/src/task_check_label.js";
import type {RichView} from "../../breditor-experimental-rich-content/src/core.js";
import {renderStaticDocument} from "../src/static_document.js";
import {el,envelope,p,text,type Json} from "./static_document_fixture.js";
import {arabicUi} from "./ui_locale_ar.js";
import {uiDe} from "../src/locales/de.js";

// Count catalog resolutions made by the live renderer while keeping the real implementation.
vi.mock("../../breditor-experimental-rich-content/src/ui_locale.js",async importOriginal=>{
 const actual=await importOriginal<typeof import("../../breditor-experimental-rich-content/src/ui_locale.js")>();
 return {...actual,resolveRichUi:vi.fn(actual.resolveRichUi)};
});

// Live (`render.ts`) and static (`renderStaticDocument`) task checkboxes must carry the same accessible name.
const a=(count:number)=>"a".repeat(count);
const family="\u{1F468}\u200D\u{1F469}\u200D\u{1F467}",flag="\u{1F1E8}\u{1F1E6}",acute="e\u0301";
const leads:readonly string[]=[
 "Write 🙂 draft",
 a(RICH_TASK_LABEL_MAX_CODE_POINTS),
 a(RICH_TASK_LABEL_MAX_CODE_POINTS+1),
 // An astral character straddling the cut is kept whole or dropped, never split into half a surrogate pair.
 `${a(RICH_TASK_LABEL_MAX_CODE_POINTS-2)}🙂🙂🙂`,
 // Whitespace before the cut is trimmed before the ellipsis.
 `${a(RICH_TASK_LABEL_MAX_CODE_POINTS-3)}   tail of a long task`,
 `  ${"Long task text ".repeat(40)}  `,
 // Grapheme clusters straddling the cut (ZWJ sequence: 5 code points, flag: 2, letter + combining mark: 2) are
 // dropped whole rather than split.
 `${a(116)}${family}`,
 `${a(118)}${flag}x`,
 `${a(118)}${acute}x`,
 // One cluster longer than the limit has no whole cluster to keep, so it alone is cut on code points.
 `e${"\u0301".repeat(200)}`,
 "",
 "   ",
];
function document_():Json{
 return envelope([el("task-list",{"block-id":"tasks"},leads.map((lead,index)=>el("task-item",{"block-id":`t${index}`,checked:index%2===0},[p(`t${index}p`,lead?[text(lead)]:[])])))]);
}
function live(options:Parameters<typeof render>[2]={}):string[]{
 const surface=document.createElement("div");
 const view={format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:JSON.stringify(document_()),selection:null,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:1,grid:null,tables:[]} as unknown as RichView;
 render(surface,presentationModel(view,"original"),options);
 return [...surface.querySelectorAll("input[data-task-check]")].map(check=>check.getAttribute("aria-label")!);
}
function statics(options:Parameters<typeof renderStaticDocument>[1]={}):string[]{
 const container=document.createElement("div");
 container.innerHTML=renderStaticDocument(document_(),{fragment:true,...options}) as unknown as string;
 return [...container.querySelectorAll("input[data-task-check]")].map(check=>check.getAttribute("aria-label")!);
}

describe("task checkbox names",()=>{
 it("are the trimmed task text, cut to the documented limit with an ellipsis",()=>{
  expect(RICH_TASK_LABEL_MAX_CODE_POINTS).toBe(120);
  const keep=RICH_TASK_LABEL_MAX_CODE_POINTS-1;
  expect(leads.map(lead=>richTaskCheckLabel(lead,"fallback"))).toEqual([
   "Write 🙂 draft",
   a(120),
   `${a(keep)}…`,
   `${a(118)}🙂…`,
   `${a(117)}…`,
   `${"Long task text ".repeat(8).slice(0,keep).trimEnd()}…`,
   `${a(116)}…`,
   `${a(118)}…`,
   `${a(118)}…`,
   `e${"\u0301".repeat(118)}…`,
   "fallback",
   "fallback",
  ]);
  for(const label of leads.map(lead=>richTaskCheckLabel(lead,"x")))expect(Array.from(label).length).toBeLessThanOrEqual(RICH_TASK_LABEL_MAX_CODE_POINTS);
  expect(richTaskCheckLabel(`${a(118)}🙂🙂🙂`,"x")).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
 });

 it("cut on code points, never inside a surrogate pair, where Intl.Segmenter is missing",()=>{
  const intl=Intl as unknown as {Segmenter?:unknown},segmenter=intl.Segmenter;
  expect(segmenter).toBeTypeOf("function");
  delete intl.Segmenter;
  try{
   expect(richTaskCheckLabel(`${a(116)}${family}`,"x")).toBe(`${a(116)}\u{1F468}\u200D\u{1F469}…`);
   expect(richTaskCheckLabel(`${a(118)}${flag}x`,"x")).toBe(`${a(118)}\u{1F1E8}…`);
   expect(richTaskCheckLabel(`${a(118)}${acute}x`,"x")).toBe(`${a(118)}e…`);
   expect(richTaskCheckLabel(`${a(118)}🙂🙂🙂`,"x")).toBe(`${a(118)}🙂…`);
   expect(richTaskCheckLabel(a(121),"x")).toBe(`${a(119)}…`);
  }finally{intl.Segmenter=segmenter;}
 });

 it("match between the live and the static renderer, with the empty-task name from the UI catalog",()=>{
  const english=live();
  expect(english).toHaveLength(leads.length);
  expect(english).toEqual(leads.map(lead=>richTaskCheckLabel(lead,"Task completed")));
  expect(statics()).toEqual(english);
  // A host catalog renames only the empty-task fallback; task text is never translated.
  const custom=live({ui:{strings:{taskCheckFallbackLabel:"Done?"}}});
  expect(custom.slice(-2)).toEqual(["Done?","Done?"]);expect(custom.slice(0,-2)).toEqual(english.slice(0,-2));
  expect(statics({taskCheckFallbackLabel:"Done?"})).toEqual(custom);
  const arabic=live({ui:arabicUi});
  expect(arabic.slice(-2)).toEqual(["مهمة مكتملة","مهمة مكتملة"]);
  expect(statics({taskCheckFallbackLabel:"مهمة مكتملة"})).toEqual(arabic);
  // The shipped catalogs translate the fallback.
  const german=live({ui:uiDe});
  expect(german.slice(-2)).toEqual(["Aufgabe erledigt","Aufgabe erledigt"]);
  expect(statics({taskCheckFallbackLabel:uiDe.strings!.taskCheckFallbackLabel!})).toEqual(german);
 });

 it("resolve the default UI catalog once per live render, not once per task",()=>{
  const resolve=vi.mocked(uiLocale.resolveRichUi);
  resolve.mockClear();
  expect(live()).toHaveLength(leads.length);
  expect(resolve).toHaveBeenCalledTimes(1);
 });

 it("keep the 18px fine-pointer checkbox in its 24px column and grow both to 44px for coarse pointers",()=>{
  const rules=structuralBlockStylesV2.split("\n");
  expect(rules).toContain("[data-breditor-rich] [data-rich-task]{display:grid;grid-template-columns:var(--breditor-task-control-size,24px) minmax(0,1fr);gap:8px;margin:8px 0}");
  expect(rules).toContain("[data-breditor-rich] input[data-task-check]{inline-size:var(--breditor-task-control-size,18px);block-size:var(--breditor-task-control-size,18px);margin:4px 0}");
  expect(rules).toContain("@media (pointer:coarse){[data-breditor-rich] [data-rich-task]{--breditor-task-control-size:44px}}");
 });

 it("reject a malformed static fallback name",()=>{
  for(const taskCheckFallbackLabel of ["","  ","a\u0007b","x".repeat(513),7])
   expect(()=>renderStaticDocument(document_(),{fragment:true,taskCheckFallbackLabel} as never)).toThrow(TypeError);
 });
});

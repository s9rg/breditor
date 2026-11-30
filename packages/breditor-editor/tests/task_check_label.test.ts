import {describe,expect,it} from "vitest";
import {render,structuralBlockStylesV2} from "../../breditor-experimental-rich-content/src/render.js";
import {presentationModel} from "../../breditor-experimental-rich-content/src/model.js";
import {RICH_TASK_LABEL_MAX_CODE_POINTS,richTaskCheckLabel} from "../../breditor-experimental-rich-content/src/task_check_label.js";
import type {RichView} from "../../breditor-experimental-rich-content/src/core.js";
import {renderStaticDocument} from "../src/static_document.js";
import {el,envelope,p,text,type Json} from "./static_document_fixture.js";
import {arabicUi} from "./ui_locale_ar.js";

// Live (`render.ts`) and static (`renderStaticDocument`) task checkboxes must carry the same accessible name.
const a=(count:number)=>"a".repeat(count);
const leads:readonly string[]=[
 "Write 🙂 draft",
 a(RICH_TASK_LABEL_MAX_CODE_POINTS),
 a(RICH_TASK_LABEL_MAX_CODE_POINTS+1),
 // An astral character straddling the cut is kept whole or dropped, never split into half a surrogate pair.
 `${a(RICH_TASK_LABEL_MAX_CODE_POINTS-2)}🙂🙂🙂`,
 // Whitespace before the cut is trimmed before the ellipsis.
 `${a(RICH_TASK_LABEL_MAX_CODE_POINTS-3)}   tail of a long task`,
 `  ${"Long task text ".repeat(40)}  `,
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
   "fallback",
   "fallback",
  ]);
  for(const label of leads.map(lead=>richTaskCheckLabel(lead,"x")))expect(Array.from(label).length).toBeLessThanOrEqual(RICH_TASK_LABEL_MAX_CODE_POINTS);
  expect(richTaskCheckLabel(`${a(118)}🙂🙂🙂`,"x")).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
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

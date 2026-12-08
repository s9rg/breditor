// Coded shared-owner refusals (docs/UI_LOCALIZATION.md): the shared Rust owner throws payload-free display strings;
// the facade turns each into a SharedEditorError with the same message and a stable breditor_shared.* code, which
// every shipped catalog translates. The exact messages are pinned by the Rust test over the same fixture.
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {describe,expect,it,vi} from "vitest";
import {SharedRichEditor,SharedEditorError} from "../../breditor-collaboration/src/core.js";
import {sharedNativeErrorCode,sharedNativeErrorCodes,sharedNativeError} from "../../breditor-collaboration/src/shared_native_error.js";
import type {SharedRustOwner} from "../../breditor-collaboration/src/types.js";
import {resolveRichUi} from "../../breditor-experimental-rich-content/src/ui_locale.js";
import uiDe from "../src/locales/de.js";
import uiAr from "../src/locales/ar.js";

type Entry={variant:string;message:string;code:string};
const fixture=JSON.parse(readFileSync(join(process.cwd(),"../../crates/breditor-collaboration/tests/fixtures/shared-error-messages.json"),"utf8")) as {messages:Entry[]};

function owner(failure:unknown){
 let revision=1;
 const raw={descriptor_json:()=>JSON.stringify({format:"breditor/shared-rich-owner",abiVersion:1,modelVersion:12,journalVersion:13,richLanguageVersion:2}),
  observe:()=>({view_json:()=>JSON.stringify({format:"breditor/shared-rich-view",formatVersion:1,revision:String(revision)}),free:vi.fn()}),
  free:vi.fn(),dispatch:vi.fn(()=>{if(failure!==undefined)throw failure;revision++;return true;})};
 return {raw,core:new SharedRichEditor(raw as unknown as SharedRustOwner)};
}

describe("sharedNativeErrorCode",()=>{
 it("codes every pinned Rust message as the fixture says",()=>{
  for(const entry of fixture.messages)expect(sharedNativeErrorCode(entry.message),entry.variant).toBe(entry.code);
  // Every code the classifier can return is pinned by at least one message, except the unknown fallback.
  expect(new Set(fixture.messages.map(entry=>entry.code))).toEqual(new Set(sharedNativeErrorCodes.filter(code=>code!=="breditor_shared.refused")));
 });
 it("keeps payloads out of the code: variable details and unknown strings fall back by prefix",()=>{
  expect(sharedNativeErrorCode("move_block rejected (item_lead): item `x` would no longer start with a paragraph or heading")).toBe("breditor_shared.move_block");
  expect(sharedNativeErrorCode("feasibility budget exceeded: anything")).toBe("breditor_shared.limit");
  expect(sharedNativeErrorCode("contract violation: anything else")).toBe("breditor_shared.request");
  expect(sharedNativeErrorCode("rich search match count exceeds its limit")).toBe("breditor_shared.search_query");
  expect(sharedNativeErrorCode("an engine message from a newer runtime")).toBe("breditor_shared.refused");
  const error=new Error("not native");expect(sharedNativeError(error)).toBe(error);
 });
});

describe("shared facade refusals",()=>{
 it("a native string refusal becomes a coded SharedEditorError with the same message and publishes nothing",()=>{
  const {core,raw}=owner("shared change touches content outside the editable regions"),listener=vi.fn();core.subscribe(listener);
  let thrown:unknown;try{core.dispatch({commands:[]} as never);}catch(error){thrown=error;}
  expect(thrown).toBeInstanceOf(SharedEditorError);
  expect(thrown).toMatchObject({code:"breditor_shared.restricted",message:"shared change touches content outside the editable regions"});
  expect(raw.dispatch).toHaveBeenCalledTimes(1);expect(listener).not.toHaveBeenCalled();expect(core.view().revision).toBe("1");
  // The status line shows the catalog's text for the code.
  expect(resolveRichUi(uiDe).describe(thrown,"x")).toBe(uiDe.refusals!["breditor_shared.restricted"]);
  expect(resolveRichUi(uiAr).describe(thrown,"x")).toBe(uiAr.refusals!["breditor_shared.restricted"]);
  core.dispose();
 });
 it("SDK errors and non-string native failures pass through unchanged",()=>{
  const own=new SharedEditorError("custom","Host failure"),a=owner(own);
  expect(()=>a.core.dispatch({commands:[]} as never)).toThrow(own);a.core.dispose();
  const trap=new RangeError("unreachable"),b=owner(trap);
  expect(()=>b.core.dispatch({commands:[]} as never)).toThrow(trap);b.core.dispose();
 });
 it("an unknown shared message is described by the generic translated text, not English",()=>{
  const {core}=owner("an engine message from a newer runtime");
  let thrown:unknown;try{core.dispatch({commands:[]} as never);}catch(error){thrown=error;}
  expect(thrown).toMatchObject({code:"breditor_shared.refused"});
  const text=resolveRichUi(uiDe).describe(thrown,"x");expect(text).toBe(uiDe.refusals!["breditor_shared.refused"]);expect(text).not.toContain("newer runtime");
  core.dispose();
 });
});

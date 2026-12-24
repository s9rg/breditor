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
const fixture=JSON.parse(readFileSync(join(process.cwd(),"../../crates/breditor-collaboration/tests/fixtures/shared-error-messages.json"),"utf8")) as {messages:Entry[];limits:Record<string,string>;reviewLimits:Record<string,string>};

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
 it("gives every shared limit the Rust owner can report its pinned typed limit code",()=>{
  const entries=Object.entries(fixture.limits);expect(entries.length).toBeGreaterThan(100);
  for(const [limit,code] of entries)expect(sharedNativeErrorCode(`feasibility budget exceeded: ${limit}`),limit).toBe(code);
  // Each typed limit code is reachable, and internal work budgets keep the generic code.
  expect(new Set(Object.values(fixture.limits))).toEqual(new Set(["breditor_shared.document_limit","breditor_shared.table_limit","breditor_shared.image_limit","breditor_shared.history_limit","breditor_shared.payload_limit","breditor_shared.limit"]));
  expect(fixture.limits["rich document limit"]).toBe("breditor_shared.document_limit");
  expect(fixture.limits["rich table limit"]).toBe("breditor_shared.table_limit");
  expect(fixture.limits["rich document image count"]).toBe("breditor_shared.image_limit");
  expect(fixture.limits["rich journal entries"]).toBe("breditor_shared.history_limit");
  expect(fixture.limits["rich journal bytes"]).toBe("breditor_shared.history_limit");
  expect(fixture.limits["rich action JSON bytes"]).toBe("breditor_shared.payload_limit");
  expect(fixture.limits["causal clock"]).toBe("breditor_shared.limit");
 });
 it("gives every comment (review) limit its pinned code",()=>{
  const entries=Object.entries(fixture.reviewLimits);expect(entries.length).toBeGreaterThan(10);
  for(const [limit,code] of entries)expect(sharedNativeErrorCode(`review resource limit: ${limit}`),limit).toBe(code);
  // The supported comment limits (docs/SUPPORTED_HISTORY_LIMITS.md): 8,192 review events and a 16 MiB checkpoint.
  expect(fixture.reviewLimits["events"]).toBe("breditor_shared.history_limit");
  expect(fixture.reviewLimits["checkpoint bytes"]).toBe("breditor_shared.history_limit");
  expect(fixture.reviewLimits["message bytes"]).toBe("breditor_shared.payload_limit");
  expect(sharedNativeErrorCode("review resource limit: anything")).toBe("breditor_shared.limit");
 });
 it("codes a native refusal from reading or capturing a document version",()=>{
  const versions={document_versions_version:()=>"1",capture_document_version:vi.fn(()=>{throw "feasibility budget exceeded: document version bytes";}),
   read_document_version:vi.fn(()=>{throw "feasibility budget exceeded: document version bytes";}),compare_document_version:vi.fn(),
   prepare_document_version_restore:vi.fn(),apply_document_version_restore:vi.fn()};
  const {raw,core}=owner(undefined);Object.assign(raw,versions);
  for(const action of [()=>core.readVersion("x".repeat(16)),()=>core.captureVersion("Name","author","1")]){
   let thrown:unknown;try{action();}catch(error){thrown=error;}
   expect(thrown).toBeInstanceOf(SharedEditorError);
   expect(thrown).toMatchObject({code:"breditor_shared.history_limit",message:"feasibility budget exceeded: document version bytes"});
  }
  core.dispose();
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
 it("a typed shared limit refusal is translated, and a catalog with only the generic limit code still describes it",()=>{
  for(const [message,code] of [["feasibility budget exceeded: rich journal entries","breditor_shared.history_limit"],["feasibility budget exceeded: rich document limit","breditor_shared.document_limit"],
   ["feasibility budget exceeded: rich table limit","breditor_shared.table_limit"],["feasibility budget exceeded: rich document image count","breditor_shared.image_limit"],
   ["feasibility budget exceeded: rich action JSON bytes","breditor_shared.payload_limit"]] as const){
   const {core}=owner(message);
   let thrown:unknown;try{core.dispatch({commands:[]} as never);}catch(error){thrown=error;}
   expect(thrown).toBeInstanceOf(SharedEditorError);expect(thrown).toMatchObject({code,message});
   expect(resolveRichUi(uiDe).describe(thrown,"x")).toBe(uiDe.refusals![code]);
   expect(resolveRichUi(uiAr).describe(thrown,"x")).toBe(uiAr.refusals![code]);
   // A host catalog written when every shared limit was `breditor_shared.limit` keeps its text.
   expect(resolveRichUi({refusals:{"breditor_shared.limit":"Too big"}}).describe(thrown,"x")).toBe("Too big");
   core.dispose();
  }
  expect(uiDe.refusals!["breditor_shared.history_limit"]).not.toBe(uiDe.refusals!["breditor_shared.limit"]);
  // The fallback is only for typed shared limit codes.
  expect(resolveRichUi({refusals:{"breditor_shared.limit":"Too big"}}).describe(new SharedEditorError("breditor_shared.stale","stale"),"x")).not.toBe("Too big");
 });
 it("an unknown shared message is described by the generic translated text, not English",()=>{
  const {core}=owner("an engine message from a newer runtime");
  let thrown:unknown;try{core.dispatch({commands:[]} as never);}catch(error){thrown=error;}
  expect(thrown).toMatchObject({code:"breditor_shared.refused"});
  const text=resolveRichUi(uiDe).describe(thrown,"x");expect(text).toBe(uiDe.refusals!["breditor_shared.refused"]);expect(text).not.toContain("newer runtime");
  core.dispose();
 });
});

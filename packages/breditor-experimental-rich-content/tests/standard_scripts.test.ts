import {describe,expect,it} from "vitest";
import {createStandardRichInlinePresentationV1,standardInlineKindsV1 as k} from "../src/standard_inline_v1.js";
import {pendingStandardFormats,selectionFormatChanges,standardInlineControls,standardSelectionInlineControls,type StandardInlineChange} from "../src/standard_inline_controls.js";
import type {FormatLiteral,RichInlineFormatState,RichStandardScriptState} from "../src/core.js";
import {staticInlineCatalogV4} from "../../breditor-editor/src/static_document.js";

const fingerprint=`sha256:${"ab".repeat(32)}`,schema={name:"breditor/rich-test",version:1,fingerprint};
const presentation=createStandardRichInlinePresentationV1(JSON.stringify({format:"breditor/inline-format-catalog",formatVersion:1,schema,formats:[...staticInlineCatalogV4].sort((a,b)=>a.kind<b.kind?-1:1)}));
const sub:FormatLiteral={type:k.subscript,properties:{}},sup:FormatLiteral={type:k.superscript,properties:{}},strong:FormatLiteral={type:k.strong,properties:{}};
/** Rust-shaped reads only: per-kind selection state and the exact caret formats. */
function owner(states:Record<string,RichInlineFormatState>,caret:readonly FormatLiteral[]=[]){
 return {supportsStandardInlineControls:()=>true,supportsSelectionFormatting:()=>true,caretFormats:()=>caret,
  selectionFormatState:(kind:string)=>({format:"breditor/rich-selection-format-state" as const,formatVersion:1 as const,formatKind:kind,schema,state:states[kind]??{kind:"unset" as const}})};
}
const control=(o:ReturnType<typeof owner>,id:string)=>standardSelectionInlineControls(o,presentation).find(c=>c.id===id)!;
const uniform=(format:FormatLiteral):RichInlineFormatState=>({kind:"uniform",format});
const brief=(changes:readonly StandardInlineChange[])=>changes.map(c=>`${c.kind} ${c.kind==="remove"?c.format:c.format.type}`);

describe("command-level subscript/superscript exclusion",()=>{
 it("applying one script removes the other in the same intent, in either direction",()=>{
  expect(brief(control(owner({[k.subscript]:uniform(sub)}),"superscript").changes({}))).toEqual([`remove ${k.subscript}`,`set ${k.superscript}`]);
  expect(brief(control(owner({[k.superscript]:uniform(sup)}),"subscript").changes({}))).toEqual([`remove ${k.superscript}`,`set ${k.subscript}`]);
  expect(brief(control(owner({[k.subscript]:{kind:"mixed",presentEverywhere:false}}),"superscript").changes({}))).toEqual([`remove ${k.subscript}`,`set ${k.superscript}`]);
  // Nothing to remove: only the requested script is set; an active script toggles off alone.
  expect(brief(control(owner({}),"superscript").changes({}))).toEqual([`set ${k.superscript}`]);
  expect(brief(control(owner({[k.superscript]:uniform(sup)}),"superscript").changes({}))).toEqual([`remove ${k.superscript}`]);
  // One native intent: the removal and the set are a single changeInlineFormats batch (one Undo group).
  expect(selectionFormatChanges(control(owner({[k.subscript]:uniform(sub)}),"superscript").changes({})).map(c=>c.kind)).toEqual(["remove","set"]);
 });
 it("reports any selection carrying both scripts as mixed and normalizes it on activation",()=>{
  const both=owner({[k.subscript]:uniform(sub),[k.superscript]:uniform(sup)});
  for(const id of ["subscript","superscript"])expect(control(both,id).read()).toEqual({kind:"mixed",pressed:"mixed"});
  // Activation never toggles the conflict away into the other script: it applies the chosen one exclusively.
  expect(brief(control(both,"superscript").changes({}))).toEqual([`remove ${k.subscript}`,`set ${k.superscript}`]);
  expect(brief(control(both,"subscript").changes({}))).toEqual([`remove ${k.superscript}`,`set ${k.subscript}`]);
  const partial=owner({[k.subscript]:uniform(sub),[k.superscript]:{kind:"mixed",presentEverywhere:false}});
  expect(control(partial,"subscript").read()).toEqual({kind:"mixed",pressed:"mixed"});
  // Independent scripts on different characters stay ordinary partial reads.
  const apart=owner({[k.subscript]:{kind:"mixed",presentEverywhere:false},[k.superscript]:{kind:"mixed",presentEverywhere:false}});
  expect(control(apart,"subscript").read().pressed).toBe("mixed");
  expect(control(owner({[k.subscript]:uniform(sub)}),"subscript").read()).toEqual({kind:"uniform",pressed:true});
 });
 it("caret pending formats follow the same rule and keep unrelated formats",()=>{
  const caret=owner({[k.subscript]:uniform(sub),[k.strong]:uniform(strong)},[strong,sub]);
  expect(pendingStandardFormats(caret,control(caret,"superscript").changes({}))).toEqual([sup,strong]);
  const conflicted=owner({[k.subscript]:uniform(sub),[k.superscript]:uniform(sup)},[sub,sup]);
  expect(pendingStandardFormats(conflicted,control(conflicted,"subscript").changes({}))).toEqual([sub]);
  const plain=owner({},[strong]);
  expect(pendingStandardFormats(plain,control(plain,"subscript").changes({}))).toEqual([sub,strong]);
 });
});

/** Rust-shaped combined read (`inspect_standard_script_v1`), plus the per-kind reads it replaces for the script controls. */
type Script=RichStandardScriptState;
function combinedOwner(script:Script,states:Record<string,RichInlineFormatState>={},caret:readonly FormatLiteral[]=[],binding=schema){
 const calls:string[]=[];
 return {calls,supportsStandardInlineControls:()=>true,supportsSelectionFormatting:()=>true,supportsStandardScriptState:()=>true,caretFormats:()=>caret,
  standardScriptState:()=>({format:"breditor/standard-script-state" as const,formatVersion:1 as const,schema:binding,state:script}),
  selectionFormatState:(kind:string)=>{calls.push(kind);return {format:"breditor/rich-selection-format-state" as const,formatVersion:1 as const,formatKind:kind,schema,state:states[kind]??{kind:"unset" as const}};}};
}
const scriptControl=(o:ReturnType<typeof combinedOwner>,id:string)=>standardSelectionInlineControls(o,presentation).find(c=>c.id===id)!;
const mixed=(subscript:boolean,superscript:boolean,conflicting=false):Script=>({kind:"mixed",conflicting,subscript,superscript});
const partial:RichInlineFormatState={kind:"mixed",presentEverywhere:false};
/** The same selection seen by the combined read and by the two per-kind reads of an older owner. */
const scenarios:readonly [string,Script,Record<string,RichInlineFormatState>][]=[
 ["baseline",{kind:"baseline"},{}],
 ["subscript",{kind:"subscript"},{[k.subscript]:uniform(sub)}],
 ["superscript",{kind:"superscript"},{[k.superscript]:uniform(sup)}],
 ["partly sub, partly super, partly neither",mixed(true,true),{[k.subscript]:partial,[k.superscript]:partial}],
 ["partly sub, partly neither",mixed(true,false),{[k.subscript]:partial}],
 ["partly super, partly neither",mixed(false,true),{[k.superscript]:partial}],
 ["sub everywhere, super somewhere (one stored conflict)",mixed(true,true,true),{[k.subscript]:uniform(sub),[k.superscript]:partial}],
 ["stored conflict everywhere",mixed(true,true,true),{[k.subscript]:uniform(sub),[k.superscript]:uniform(sup)}],
 ["unavailable",{kind:"unavailable"},{[k.subscript]:{kind:"unavailable"},[k.superscript]:{kind:"unavailable"}}],
];

describe("subscript/superscript controls over the combined Rust script state",()=>{
 it("read and change from one combined read, never the per-kind script reads",()=>{
  const o=combinedOwner(mixed(true,true));
  for(const id of ["subscript","superscript"]){scriptControl(o,id).read();scriptControl(o,id).changes({});}
  expect(o.calls.filter(kind=>kind===k.subscript||kind===k.superscript)).toEqual([]);
 });
 it("a selection partly sub, partly super and partly neither reads mixed on both controls and switches exclusively",()=>{
  const o=combinedOwner(mixed(true,true));
  for(const id of ["subscript","superscript"])expect(scriptControl(o,id).read()).toEqual({kind:"mixed",pressed:"mixed"});
  expect(brief(scriptControl(o,"subscript").changes({}))).toEqual([`remove ${k.superscript}`,`set ${k.subscript}`]);
  expect(brief(scriptControl(o,"superscript").changes({}))).toEqual([`remove ${k.subscript}`,`set ${k.superscript}`]);
 });
 it("a script absent from a partial selection reads unset, and applying it removes only what is present",()=>{
  const o=combinedOwner(mixed(true,false));
  expect(scriptControl(o,"subscript").read()).toEqual({kind:"mixed",pressed:"mixed"});
  expect(scriptControl(o,"superscript").read()).toEqual({kind:"unset",pressed:false});
  expect(brief(scriptControl(o,"subscript").changes({}))).toEqual([`set ${k.subscript}`]);
  expect(brief(scriptControl(o,"superscript").changes({}))).toEqual([`remove ${k.subscript}`,`set ${k.superscript}`]);
 });
 it("an exclusive script toggles off alone; a stored conflict normalizes to the requested script",()=>{
  expect(scriptControl(combinedOwner({kind:"superscript"}),"superscript").read()).toEqual({kind:"uniform",pressed:true});
  expect(brief(scriptControl(combinedOwner({kind:"superscript"}),"superscript").changes({}))).toEqual([`remove ${k.superscript}`]);
  const conflict=combinedOwner(mixed(true,true,true));
  for(const id of ["subscript","superscript"])expect(scriptControl(conflict,id).read()).toEqual({kind:"mixed",pressed:"mixed"});
  expect(brief(scriptControl(conflict,"subscript").changes({}))).toEqual([`remove ${k.superscript}`,`set ${k.subscript}`]);
 });
 it("a collapsed caret with a pending script switches the pending formats exactly",()=>{
  // Rust reads the caret's effective formats, pending override included: here a pending subscript plus bold.
  const caret=combinedOwner({kind:"subscript"},{},[strong,sub]);
  expect(scriptControl(caret,"subscript").read()).toEqual({kind:"uniform",pressed:true});
  expect(scriptControl(caret,"superscript").read()).toEqual({kind:"unset",pressed:false});
  expect(pendingStandardFormats(caret,scriptControl(caret,"superscript").changes({}))).toEqual([sup,strong]);
  expect(pendingStandardFormats(caret,scriptControl(caret,"subscript").changes({}))).toEqual([strong]);
  // A pending set carrying both literals reads as a conflict and normalizes on activation.
  const both=combinedOwner(mixed(true,true,true),{},[sub,sup]);
  expect(scriptControl(both,"superscript").read()).toEqual({kind:"mixed",pressed:"mixed"});
  expect(pendingStandardFormats(both,scriptControl(both,"superscript").changes({}))).toEqual([sup]);
  // An explicit empty pending override inside a script run reads as baseline.
  const plain=combinedOwner({kind:"baseline"},{},[]);
  expect(pendingStandardFormats(plain,scriptControl(plain,"subscript").changes({}))).toEqual([sub]);
 });
 it.each(scenarios)("matches the two per-kind reads of an older owner: %s",(_name,script,states)=>{
  const now=combinedOwner(script,states),before=owner(states);
  for(const id of ["subscript","superscript"]){
   expect(scriptControl(now,id).read()).toEqual(control(before,id).read());
   expect(scriptControl(now,id).changes({})).toEqual(control(before,id).changes({}));
  }
 });
 it("rejects a combined read bound to another schema",()=>{
  const o=combinedOwner({kind:"baseline"},{},[],{...schema,fingerprint:`sha256:${"cd".repeat(32)}`});
  expect(()=>scriptControl(o,"subscript").read()).toThrow(/schema bindings differ/);
 });
 it("keeps the original inline family unavailable where its own read is unavailable",()=>{
  const inline={supportsStandardInlineControls:()=>true,supportsStandardScriptState:()=>true,caretFormats:()=>[],
   standardScriptState:()=>({format:"breditor/standard-script-state" as const,formatVersion:1 as const,schema,state:{kind:"subscript" as const}}),
   inlineFormatState:(kind:string)=>({format:"breditor/rich-inline-format-state" as const,formatVersion:1 as const,formatKind:kind,schema,state:kind===k.strong?{kind:"unset" as const}:{kind:"unavailable" as const}})};
  expect(standardInlineControls(inline,presentation).find(c=>c.id==="subscript")!.read()).toEqual({kind:"unavailable",pressed:false});
 });
});

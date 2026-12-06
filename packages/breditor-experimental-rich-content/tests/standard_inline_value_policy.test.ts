// Font/size/color host policy (docs/FONT_AND_COLOR_POLICY.md): the TypeScript mirror runs the exact fixture
// file the authoritative Rust record runs (crates/breditor-core/tests/standard_inline_value_policy_v1.rs).
import {readFileSync} from "node:fs";
import {describe,expect,it} from "vitest";
import {admitStandardInlineClipboard,admitStandardInlineFormats,applyStandardInlineValuePolicyToCommand,createStandardInlineValuePolicyV1,StandardInlineValuePolicyError,
 StandardInlineValueRejectedError,standardInlineStylesForPolicyV1,standardInlineValuePolicySchemaDefaultV1,type StandardInlineValueKind} from "../src/standard_inline_value_policy.js";
import {standardInlineKindsV1 as k,standardInlinePropertiesV1 as p} from "../src/standard_inline_v1.js";
import type {RichCommand} from "../src/commands.js";
import {createStandardRichInlinePresentationV1} from "../src/standard_inline_v1.js";
import {standardInlineControls,type StandardInlineControlOptions} from "../src/standard_inline_controls.js";
import {createNamedFormatPresetRegistry} from "../src/named_format_presets.js";
import type {RichInlineFormatState} from "../src/core.js";
import {staticInlineCatalogV4} from "../../breditor-editor/src/static_document.js";

const fixture=JSON.parse(readFileSync(new URL("../../../crates/breditor-core/tests/fixtures/standard-inline-value-policy-v1.json",import.meta.url),"utf8"));
const policy=(name:string)=>createStandardInlineValuePolicyV1(fixture.policies[name]);
function patch(value:any,operations:readonly {path:(string|number)[];value?:unknown;delete?:boolean}[]):any{
 const copy=structuredClone(value);
 for(const op of operations){let target=copy;for(const key of op.path.slice(0,-1))target=target[key];const last=op.path[op.path.length-1]!;if(op.delete)delete target[last];else target[last]=op.value;}
 return copy;
}
const code=(run:()=>unknown)=>{try{run();return null;}catch(error){if(error instanceof StandardInlineValuePolicyError)return error.code;throw error;}};

describe("standard inline value policy V1 fixture parity",()=>{
 it("canonicalizes every valid policy exactly as Rust does",()=>{
  for(const name of ["narrow","strict","schema","unicode"]){
   expect(JSON.parse(JSON.stringify(policy(name))),name).toEqual(fixture.canonical[name]);
   expect(createStandardInlineValuePolicyV1(JSON.stringify(fixture.policies[name])).record).toEqual(fixture.canonical[name]);
  }
  expect(JSON.parse(JSON.stringify(standardInlineValuePolicySchemaDefaultV1()))).toEqual(fixture.canonical.schema);
 });
 it("refuses every malformed record with the Rust error code",()=>{
  for(const c of fixture.invalid){
   const run=c.inputText!==undefined?()=>createStandardInlineValuePolicyV1(c.inputText):c.input!==undefined?()=>createStandardInlineValuePolicyV1(c.input)
    :()=>createStandardInlineValuePolicyV1(JSON.stringify(patch(fixture.policies[c.base],c.patch)));
   expect(code(run),c.name).toBe(c.error);
   // The plain-object path agrees with the JSON-text path.
   if(c.base)expect(code(()=>createStandardInlineValuePolicyV1(patch(fixture.policies[c.base],c.patch))),c.name).toBe(c.error);
  }
 });
 it("admits values and matches font stacks exactly as Rust does",()=>{
  for(const c of fixture.admissions)expect(policy(c.policy).admit(c.kind as StandardInlineValueKind,c.value),JSON.stringify(c)).toEqual(c.result);
  for(const c of fixture.fontMatches)expect(policy(c.policy).matchFontFamily(c.names),JSON.stringify(c)).toEqual(c.result);
 });
 it("rejects non-plain input and oversized text, and is immutable",()=>{
  class Fake{}
  expect(code(()=>createStandardInlineValuePolicyV1(new Fake()))).toBe("shape");
  expect(code(()=>createStandardInlineValuePolicyV1({...fixture.policies.narrow,get textSize(){return fixture.policies.narrow.textSize;}}))).toBe("shape");
  expect(code(()=>createStandardInlineValuePolicyV1({...fixture.policies.narrow,extra:undefined}))).toBe("shape");
  expect(code(()=>createStandardInlineValuePolicyV1(" ".repeat(70*1024)+"{}"))).toBe("shape");
  const narrow=policy("narrow");expect(Object.isFrozen(narrow)&&Object.isFrozen(narrow.record.textSize)).toBe(true);
 });
});

describe("policy-derived CSS and format admission",()=>{
 it("renders each configured stack with quoted names and bare generics",()=>{
  expect(standardInlineStylesForPolicyV1(policy("narrow"))).toBe(
   '.breditor-inline-font-family[data-breditor-integer-token="sans"]{font-family:"Inter","Helvetica Neue","Arial",sans-serif}'+
   '.breditor-inline-font-family[data-breditor-integer-token="serif"]{font-family:"Source Serif 4","Georgia",serif}'+
   '.breditor-inline-font-family[data-breditor-integer-token="mono"]{font-family:"JetBrains Mono",ui-monospace,monospace}');
 });
 it("rewrites adjusted values and drops rejected formats with existing loss codes",()=>{
  const result=admitStandardInlineFormats(policy("narrow"),[{type:k.strong,properties:{}},{type:k.textSize,properties:{[p.pixels]:96}},{type:k.backgroundColor,properties:{[p.rgb24]:0xffff00}},{type:k.textColor,properties:{[p.rgb24]:0x1f2933}}]);
  expect(result.formats).toEqual([{type:k.strong,properties:{}},{type:k.textSize,properties:{[p.pixels]:40}},{type:k.textColor,properties:{[p.rgb24]:0x1f2933}}]);
  expect(result.notices).toEqual([{code:"style-approximation",count:1,effect:"loss",kind:"text-size",value:96,admitted:40},{code:"unsupported-style",count:1,effect:"loss",kind:"background-color",value:0xffff00,admitted:null}]);
 });
 it("guards API commands: clamps with a notice, refuses rejected values, never inspects removals",()=>{
  const narrow=policy("narrow");
  const set:RichCommand={kind:"changeSelectionFormats",data:{changes:[{kind:"set",formatsJson:JSON.stringify([{type:k.textSize,properties:{[p.pixels]:1e9}}])},{kind:"remove",formatsJson:JSON.stringify([{type:k.fontFamily,properties:{[p.family]:1}}])}]}};
  const guarded=applyStandardInlineValuePolicyToCommand(narrow,set);
  expect(JSON.parse((guarded.command as any).data.changes[0].formatsJson)).toEqual([{type:k.textSize,properties:{[p.pixels]:40}}]);
  expect((guarded.command as any).data.changes[1]).toEqual((set as any).data.changes[1]);
  expect(guarded.notices).toEqual([{code:"style-approximation",count:1,effect:"loss",kind:"text-size",value:1e9,admitted:40}]);
  const pending:RichCommand={kind:"setPendingFormats",formats:[{type:k.fontFamily,properties:{[p.family]:1}}]};
  expect((applyStandardInlineValuePolicyToCommand(narrow,pending).command as any).formats).toEqual([{type:k.fontFamily,properties:{[p.family]:2}}]);
  const highlight:RichCommand={kind:"setInlineFormat",data:{change:{kind:"set",formatsJson:JSON.stringify([{type:k.backgroundColor,properties:{[p.rgb24]:0xffff00}}])},targets:[]}};
  expect(()=>applyStandardInlineValuePolicyToCommand(narrow,highlight)).toThrow(StandardInlineValueRejectedError);
  // A value already in the document (the caller passes its keys) is carried, never re-admitted.
  expect(applyStandardInlineValuePolicyToCommand(narrow,highlight,new Set(["background-color:16776960"])).notices).toEqual([]);
  const plain:RichCommand={kind:"insertPlainText",text:"x"};
  expect(applyStandardInlineValuePolicyToCommand(narrow,plain)).toEqual({command:plain,notices:[]});
 });
 it("gives positional commands no selection or caret exemption",()=>{
  const narrow=policy("narrow"),yellow=JSON.stringify([{type:k.backgroundColor,properties:{[p.rgb24]:0xffff00}}]);
  const draft={kind:"paragraph",block:"p1",text:"x",formatsJson:yellow};
  // Every key is "already at the caret": a selection-scoped literal is carried, a positional one is not.
  const everywhere=()=>true;
  const selectionScoped:RichCommand={kind:"insertFormattedText",data:{text:"x",formatsJson:yellow}};
  expect(applyStandardInlineValuePolicyToCommand(narrow,selectionScoped,everywhere).command).toEqual(selectionScoped);
  // A command carrying its own data.selection is judged against that selection, never the editor's (null).
  const general:RichCommand={kind:"replaceGeneralRangeText",data:{selection:{kind:"text",anchor:{block:"q",offset:"0",affinity:"after"},focus:{block:"q",offset:"3",affinity:"after"}} as never,runs:[{text:"x",formatsJson:yellow}],prefix:"g"}};
  const scopes:unknown[]=[];
  expect(()=>applyStandardInlineValuePolicyToCommand(narrow,general,(key,targets)=>{scopes.push(targets);return targets!==null;})).not.toThrow();
  expect(scopes).toEqual([{selection:{anchor:{block:"q",offset:"0"},focus:{block:"q",offset:"3"}}}]);
  expect(()=>applyStandardInlineValuePolicyToCommand(narrow,general,(_key,targets)=>targets===null)).toThrow(StandardInlineValueRejectedError);
  const positional:RichCommand[]=[
   {kind:"insertBlocks",data:{position:{kind:"end"} as never,blocks:[draft as never]}},
   {kind:"replaceBlocks",data:{first:"a",last:"b",blocks:[draft as never]}},
   {kind:"setImageCaption",data:{image:"i",caption:{block:"c",text:"x",formatsJson:yellow}}},
   {kind:"deleteImage",data:{image:"i",replacement:draft as never}},
   {kind:"insertTable",data:{position:{kind:"end"} as never,table:{rows:[{cells:[{body:[draft]}]}]} as never}},
   {kind:"insertTableRow",data:{table:"t",before:null,row:{cells:[{body:[draft]}]} as never}},
   {kind:"insertTableColumn",data:{table:"t",before:null,column:{} as never,cells:[{row:"r",cell:{body:[draft]} as never}]}},
   {kind:"insertImage",data:{position:{kind:"end"} as never,image:{caption:{block:"c",text:"x",formatsJson:yellow}} as never}},
   // Through a trigger composite, the positional follow-up still has no exemption.
   {kind:"replaceTriggerThen",data:{command:{kind:"insertTable",data:{position:{kind:"end"},table:{rows:[{cells:[{body:[draft]}]}]}}}}} as never,
   // Nested inside a group, the positional step still has no exemption.
   {kind:"commandGroup",data:{commands:[{kind:"insertBlocks",data:{position:{kind:"end"} as never,blocks:[draft as never]}}]}} as never,
  ];
  for(const command of positional){
   const seen:unknown[]=[];
   expect(()=>applyStandardInlineValuePolicyToCommand(narrow,command,(key,targets)=>{seen.push(targets);return true;}),command.kind).toThrow(StandardInlineValueRejectedError);
   // Not even consulted: a positional literal is admitted like a new value.
   expect(seen,command.kind).toEqual([]);
   expect(()=>applyStandardInlineValuePolicyToCommand(narrow,command,new Set(["background-color:16776960"])),command.kind).toThrow(StandardInlineValueRejectedError);
  }
 });
 it("keeps untouched clipboard bytes, and never loses a __proto__ key when it re-serializes",()=>{
  // The core's decoder wants sorted keys and refuses duplicates; JSON.stringify would move "10" ahead of "9".
  const untouched='{"kind":"flow","properties":{"10":1,"9":2},"blocks":[]}';
  expect(admitStandardInlineClipboard(policy("narrow"),untouched)).toEqual({clipboardJson:untouched,notices:[]});
  const run='{"kind":"text","text":"x","__proto__":{"polluted":true},"formats":[{"type":"'+k.backgroundColor+'","properties":{"'+p.rgb24+'":16776960}}]}';
  const admitted=JSON.parse(admitStandardInlineClipboard(policy("narrow"),run).clipboardJson);
  expect(admitted.formats).toEqual([]);
  expect(Object.getOwnPropertyNames(admitted)).toContain("__proto__");
  expect(({} as Record<string,unknown>)["polluted"]).toBeUndefined();
 });
});

describe("toolbar controls and named presets only offer configured values",()=>{
 const fingerprint=`sha256:${"ab".repeat(32)}`,schema={name:"breditor/standard-test",version:1,fingerprint};
 const presentation=createStandardRichInlinePresentationV1(JSON.stringify({format:"breditor/inline-format-catalog",formatVersion:1,schema,formats:[...staticInlineCatalogV4].sort((a,b)=>a.kind<b.kind?-1:1)}));
 const owner=(states:Record<string,RichInlineFormatState>={})=>({supportsStandardInlineControls:()=>true,caretFormats:()=>[],
  inlineFormatState:((kind:string)=>({format:"breditor/rich-inline-format-state",formatVersion:1,formatKind:kind,schema,state:states[kind]??{kind:"unset"}})) as never});
 const controls=(options:StandardInlineControlOptions,states?:Record<string,RichInlineFormatState>)=>standardInlineControls(owner(states),presentation,options);
 const control=(list:ReturnType<typeof controls>,id:string)=>list.find(c=>c.id===id)!;
 it("narrows Font family, Text size and both color fields to the policy",()=>{
  const list=controls({valuePolicy:policy("narrow")});
  expect(control(list,"font-family").fields![0]!.options).toEqual([{value:"2",label:"Inter"},{value:"3",label:"Source Serif"},{value:"4",label:"Code"}]);
  const sizes=control(list,"text-size").fields![0]!;
  expect(sizes.type).toBe("select");expect(sizes.options!.map(o=>o.value)).toEqual(["10","12","14","16","18","20","22","24","26","28","30","32","34","36","38","40"]);
  expect(control(list,"text-color").fields![0]!.options).toEqual([{value:"#1f2933",label:"Ink"},{value:"#d92d20",label:"Red"},{value:"#175cd3",label:"Blue"}]);
  expect(control(list,"background-color").fields![0]!.options).toEqual([{value:"#fef08a",label:"Yellow"},{value:"#bbf7d0",label:"Green"}]);
  expect(()=>control(list,"text-size").changes({value:"11"})).toThrow(/10 through 40 in steps of 2/);
  expect(()=>control(list,"font-family").changes({value:"1"})).toThrow(/configured font family/);
  expect(()=>control(list,"text-color").changes({value:"#ff0000"})).toThrow(/configured text color/);
  expect(control(list,"text-size").changes({value:"12"})).toEqual([{kind:"set",format:{type:k.textSize,properties:{[p.pixels]:12}}}]);
  // One-click highlight falls back from the default yellow to the first admitted palette entry.
  expect(control(list,"highlight").changes({})).toEqual([{kind:"set",format:{type:k.backgroundColor,properties:{[p.rgb24]:0xfef08a}}}]);
 });
 it("reads an off-policy current value as blank instead of a wrong entry",()=>{
  const list=controls({valuePolicy:policy("narrow")},{[k.fontFamily]:{kind:"uniform",format:{type:k.fontFamily,properties:{[p.family]:1}}},[k.textSize]:{kind:"uniform",format:{type:k.textSize,properties:{[p.pixels]:11}}}});
  expect(control(list,"font-family").read().values).toEqual({value:""});
  expect(control(list,"text-size").read().values).toEqual({value:""});
 });
 it("refuses highlight options the background policy does not keep",()=>{
  expect(()=>controls({valuePolicy:policy("narrow"),highlight:{color:"#ffff00"}})).toThrow(/default highlight color/);
  expect(()=>controls({valuePolicy:policy("narrow"),highlight:{colors:[{label:"Y",color:"#ffff00"}]}})).toThrow(/background color policy/);
  expect(()=>controls({valuePolicy:{} as never})).toThrow(StandardInlineValuePolicyError);
  // Without a policy the original schema-wide controls are unchanged.
  expect(control(controls({}),"text-size").fields![0]).toMatchObject({type:"number",min:8,max:96});
 });
 it("rejects named presets outside the policy at registry construction",()=>{
  expect(()=>createNamedFormatPresetRegistry({styles:[{id:"big",label:"Big",textSize:96}],valuePolicy:policy("narrow")})).toThrow(/"big" uses a text-size value outside/);
  expect(createNamedFormatPresetRegistry({styles:[{id:"ok",label:"OK",textSize:12,fontFamily:"serif"}],valuePolicy:policy("narrow")}).styles).toHaveLength(1);
 });
 it("renders non-ASCII family names as quoted CSS strings and matches them exactly",()=>{
  const css=standardInlineStylesForPolicyV1(policy("unicode"));
  expect(css).toContain('font-family:"Noto Sans JP","游ゴシック","Hiragino Kaku Gothic ProN",sans-serif');
  expect(css).toContain('font-family:"Минион Про","明朝体","Times New Roman",serif');
  // Case folding stays ASCII-only, like Rust `eq_ignore_ascii_case`.
  expect(policy("unicode").matchFontFamily(["МИНИОН ПРО"])).toBeNull();
  expect(policy("unicode").matchFontFamily([" 明朝体 "])).toEqual({preset:"serif",first:true});
 });
});

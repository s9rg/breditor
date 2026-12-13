import {test,expect} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
// Rich extension SDK conformance over the real Rust/Wasm V4 owner (docs/EXTENSION_SDK.md): the resolved extension
// manifest and diagnostics, keymap admission before mount, isolated presentation decorations and the read-only
// developer inspector. None of them publishes or changes stored content.
const bootstrap=extensions=>JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:9,schema:{name:"example/sdk",version:4},extensions});
const extension=(name,dependencies=[],format=`${name}-mark`)=>({id:{name,version:1},dependencies:dependencies.map(n=>({name:n,version:1})),conflicts:[],inlineFormats:[{kind:format,revision:1}],inlineFormatPropertyContracts:[],inlineFormatToggles:[],inlineFormatSets:[]});
let interchange="";
test.beforeAll(async()=>{
 const value=await rolldown({input:fileURLToPath(new URL("../../packages/breditor-interchange/src/index.ts",import.meta.url)),platform:"browser",logLevel:"silent"});
 interchange=(await value.generate({format:"esm"})).output[0].code;await value.close();
});
test.beforeEach(async({page})=>{
 await page.route("**/interchange.js",route=>route.fulfill({status:200,contentType:"text/javascript; charset=utf-8",body:interchange}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready",{timeout:20_000});
 await page.evaluate(async()=>{
  const api=await import("/rich.js");
  const text=value=>value?[{kind:"text",text:value,formats:[]}]:[];
  const node=(type,id,children=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id},children});
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[node("paragraph","a",text("First line")),node("paragraph","b"),node("paragraph","c",text("Third line"))]};
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const profile=api.compileStandardRichProfileV4(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:9,schema:{name:"example/sdk",version:4},extensions:[]}));
  const presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson()),binding=profile.descriptor();
  const create=()=>profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(root)}));
  const host=document.createElement("main");host.style.cssText="max-width:640px;margin:40px";document.body.prepend(host);window.errors=[];
  const core=create(),editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV4(core,presentation),onError:error=>window.errors.push(String(error))});
  window.sdk={api,core,editor,create,presentation,host};
 });
});

test("the extension manifest resolves dependencies and diagnostics name the rejected declaration",async({page})=>{
 const result=await page.evaluate(({ok,missing})=>{const {api}=window.sdk;return {ok:api.diagnoseRichProfileExtensions(window.rich.wasm,ok),missing:api.diagnoseRichProfileExtensions(window.rich.wasm,missing)};},
  {ok:bootstrap([extension("example/child",["example/base"]),extension("example/base")]),missing:bootstrap([extension("example/child",["example/base"])])});
 expect(result.ok).toEqual({ok:true,extensions:[{id:"example/base@1",dependencies:[],conflicts:[],inlineFormats:["example/base-mark"],options:{},authoringFormats:["example/base-mark"]},{id:"example/child@1",dependencies:["example/base@1"],conflicts:[],inlineFormats:["example/child-mark"],options:{},authoringFormats:["example/child-mark"]}]});
 expect(result.missing).toMatchObject({ok:false,code:"breditor_wasm.profile_compilation",declaration:0});
 expect(result.missing.message).toContain("example/child@1");expect(result.missing.message).toContain("example/base@1");
});

test("an option override changes only the advertised configuration and an invalid one fails before any profile",async({page})=>{
 const result=await page.evaluate(()=>{const {api}=window.sdk;
  const levels={id:{name:"example/levels",version:1},dependencies:[{name:"example/base",version:1}],conflicts:[],
   inlineFormats:[{kind:"example/level-mark",revision:1,enabledBy:"example/editable"},{kind:"example/flag-mark",revision:1}],
   inlineFormatPropertyContracts:[],inlineFormatToggles:[],inlineFormatSets:[],
   options:[{name:"example/editable",valueType:{kind:"boolean"},default:true},{name:"example/style",valueType:{kind:"enum",values:["plain","badge"]},default:"plain"}]};
  const base={id:{name:"example/base",version:1},dependencies:[],conflicts:[],inlineFormats:[{kind:"example/base-mark",revision:1}],inlineFormatPropertyContracts:[],inlineFormatToggles:[],inlineFormatSets:[]};
  const v11=extensionOptions=>JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:11,schema:{name:"example/options",version:1},extensions:[levels,base],...(extensionOptions?{extensionOptions}:{})});
  const override=v11([{extension:{name:"example/levels",version:1},values:[{name:"example/editable",value:false},{name:"example/style",value:"badge"}]}]);
  const invalid=v11([{extension:{name:"example/levels",version:1},values:[{name:"example/style",value:"loud"}]}]);
  const entry=json=>api.diagnoseRichProfileExtensions(window.rich.wasm,json).extensions.find(extension=>extension.id==="example/levels@1");
  const fingerprint=json=>{const profile=api.compileStandardRichProfileV6(window.rich.wasm,json);const value=profile.descriptor().schemaFingerprint;profile.dispose();return value;};
  let compiled=true;try{api.compileStandardRichProfileV6(window.rich.wasm,invalid).dispose();}catch{compiled=false;}
  return {defaults:entry(v11()),override:entry(override),sameGrammar:fingerprint(v11())===fingerprint(override),invalid:api.diagnoseRichProfileExtensions(window.rich.wasm,invalid),compiled};
 });
 expect(result.defaults).toMatchObject({dependencies:["example/base@1"],options:{"example/editable":true,"example/style":"plain"},authoringFormats:["example/level-mark","example/flag-mark"]});
 expect(result.override).toMatchObject({options:{"example/editable":false,"example/style":"badge"},authoringFormats:["example/flag-mark"]});
 expect(result.sameGrammar).toBe(true);
 expect(result.invalid).toMatchObject({ok:false,declaration:0});expect(result.invalid.message).toContain("example/style");
 expect(result.compiled).toBe(false);
});

test("duplicate control chords are refused before the editor mounts anything",async({page})=>{
 const result=await page.evaluate(()=>{const {api,create,presentation}=window.sdk,core=create(),host=document.createElement("div");document.body.append(host);
  const shout={id:"x-shout",label:"Shout",shortcut:"shift+j",command:()=>null};
  try{api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:[shout,{...shout,id:"x-other"}]});return "mounted";}catch(error){return {message:String(error.message),children:host.childNodes.length};}});
 expect(result).toEqual({message:'Toolbar controls "x-shout" and "x-other" both bind the shortcut "shift+j"',children:0});
});

test("decorations follow the document on an inert overlay; a throwing decorator is isolated",async({page})=>{
 await page.evaluate(()=>{const {api,editor}=window.sdk;window.decorationErrors=[];
  window.placeholders=api.mountRichDecorations(editor,{decorate:state=>state.blocks.filter(block=>!block.text).map(block=>({block:block.id,kind:"placeholder",label:"Write something"}))});
  window.broken=api.mountRichDecorations(editor,{onError:error=>window.decorationErrors.push(String(error)),decorate:()=>{throw new Error("decorator failure");}});});
 const placeholder=page.locator('[data-breditor-decorations] [data-decoration=placeholder][data-decoration-block="b"]');
 await expect(placeholder).toHaveText("Write something");
 // Painted over the empty block, not inside the editable surface.
 const [box,line]=await Promise.all([placeholder.boundingBox(),page.locator('[data-rich-text="b"]').boundingBox()]);
 expect(Math.abs(box.y-line.y)).toBeLessThan(2);expect(Math.abs(box.x-line.x)).toBeLessThan(2);
 expect(await page.locator('.breditor-rich-surface [data-breditor-decorations]').count()).toBe(0);
 expect(await page.evaluate(()=>window.decorationErrors)).toEqual(["Error: decorator failure"]);
 const before=await page.evaluate(()=>window.sdk.core.view().documentJson);
 // Typing into the empty block is an ordinary edit; the placeholder goes away on the next publication.
 await page.locator('[data-rich-text="b"]').click();await page.keyboard.type("Hi");
 await expect(placeholder).toHaveCount(0);
 const after=await page.evaluate(()=>({doc:window.sdk.core.view().documentJson,errors:window.errors,reports:window.decorationErrors.length,broken:window.broken.state().failed}));
 expect(after.doc).not.toBe(before);expect(after.doc).toContain('"text":"Hi"');expect(after.errors).toEqual([]);
 expect(after.broken).toBe(true);expect(after.reports).toBeGreaterThanOrEqual(2);
 await page.evaluate(()=>{window.placeholders.dispose();window.broken.dispose();});
 await expect(page.locator("[data-breditor-decorations]")).toHaveCount(0);
});

test("the inspector projects revision, selection, rendered text and command state, then detaches without publishing",async({page})=>{
 await page.evaluate(()=>{const {api,editor}=window.sdk;window.updates=[];window.inspector=api.attachRichInspector(editor,{onUpdate:snapshot=>window.updates.push(snapshot.revision)});});
 const first=await page.evaluate(()=>window.inspector.snapshot());
 expect(first.differences).toEqual([]);expect(first.blocks.map(block=>block.id)).toEqual(["a","b","c"]);
 expect(first.controls.find(control=>control.id==="bold")).toMatchObject({rendered:true});
 await page.locator('[data-rich-text="a"]').click();await page.keyboard.press("End");await page.keyboard.type("!");
 await expect.poll(()=>page.evaluate(()=>window.inspector.snapshot().blocks[0].model)).toBe("First line!");
 const second=await page.evaluate(()=>window.inspector.snapshot());
 expect(second.revision).not.toBe(first.revision);expect(second.differences).toEqual([]);expect(second.selection).toMatchObject({kind:"text",anchor:{block:"a"}});
 const revision=await page.evaluate(()=>{window.inspector.detach();return window.sdk.core.view().revision;});
 const count=await page.evaluate(()=>window.updates.length);
 await page.keyboard.type("?");
 expect(await page.evaluate(()=>window.updates.length)).toBe(count);
 expect(await page.evaluate(r=>window.sdk.core.view().revision!==r,revision)).toBe(true);
 expect(await page.evaluate(()=>window.errors)).toEqual([]);
});

test("a declared HTML converter carries a typed extension mark through export and native import",async({page})=>{
 const result=await page.evaluate(async()=>{
  const {api}=window.sdk,{createRichInterchange}=await import("/interchange.js");
  const level={id:{name:"example/levels",version:1},dependencies:[],conflicts:[],inlineFormats:[{kind:"example/level",revision:1}],
   inlineFormatPropertyContracts:[{formatKind:"example/level",properties:[
    {name:"example/level",presence:"required",valueType:{kind:"integer",minimum:1,maximum:3}},
    {name:"example/note",presence:"optional",valueType:{kind:"string",minimumUtf8Bytes:1,maximumUtf8Bytes:16}}]}],
   inlineFormatToggles:[],inlineFormatSets:[]};
  const profile=api.compileStandardRichProfileV4(window.rich.wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:9,schema:{name:"example/sdk-marks",version:4},extensions:[level]}));
  const binding=profile.descriptor(),mark={type:"example/level",properties:{"example/level":2,"example/note":"<b>&"}};
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:[{kind:"text",text:"Plain ",formats:[]},{kind:"text",text:"levelled",formats:[mark]}]}]};
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const core=profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(root)}));
  const converters=[{format:"example/level",className:"x-level",attributes:{"example/level":"data-level","example/note":"data-note"}}];
  const interchange=createRichInterchange(core,{extensionMarks:converters}),plain=createRichInterchange(core);
  const source=core.admitClipboardRoot("flow",JSON.stringify(canonical({...root,properties:{"breditor/document-id":"breditor-clipboard"}}))).structuredJson;
  const html=interchange.exportHtml(source),without=plain.exportHtml(source);
  // Import goes through the owner's native clipboard admission: a converted run must be admitted.
  const back=interchange.importHtml(html.ok?html.value:""),runs=back.ok?JSON.parse(back.value.structuredJson).document.root.children[0].children:null;
  const outside=interchange.importHtml('<p><span class="x-level" data-level="9">high</span></p>');
  let refused="";try{createRichInterchange(core,{extensionMarks:[{format:"example/missing",className:"x"}]});}catch(error){refused=String(error.message);}
  const out={html:html.ok?html.value:html.error,htmlLosses:html.losses,without:without.ok?without.losses:without.error,runs,backLosses:back.losses,
   outside:outside.ok?[JSON.parse(outside.value.structuredJson).document.root.children[0].children,outside.losses]:outside.error,refused};
  core.dispose();profile.dispose();return out;
 });
 expect(result.html).toContain('<span class="x-level" data-level="2" data-note="&lt;b&gt;&amp;">levelled</span>');
 expect(result.htmlLosses).toEqual([]);
 expect(result.without).toEqual([{code:"unsupported-style",count:1,effect:"loss"}]);
 expect(result.runs).toEqual([{kind:"text",text:"Plain ",formats:[]},{kind:"text",text:"levelled",formats:[{type:"example/level",properties:{"example/level":2,"example/note":"<b>&"}}]}]);
 expect(result.backLosses).toEqual([]);
 expect(result.outside).toEqual([[{kind:"text",text:"high",formats:[]}],[{code:"unsupported-attribute",count:1,effect:"loss"}]]);
 expect(result.refused).toContain("not in the owner's inline catalog");
});

test("a V6 profile can hide an authoring format and still reopen and convert its saved mark",async({page})=>{
 const result=await page.evaluate(async()=>{
  const {api}=window.sdk,{createRichInterchange}=await import("/interchange.js");
  const name="example/levels",format="example/level",option="example/editable";
  const id={name,version:1};
  const bootstrap={
   format:"breditor/profile-bootstrap",formatVersion:11,schema:{name:"example/sdk-retained-marks",version:1},
   extensions:[{
    id,dependencies:[],conflicts:[],inlineFormats:[{kind:format,revision:1,enabledBy:option}],
    inlineFormatPropertyContracts:[{formatKind:format,properties:[
     {name:"example/value",presence:"required",valueType:{kind:"integer",minimum:1,maximum:3}},
    ]}],
    inlineFormatToggles:[],inlineFormatSets:[],options:[{name:option,valueType:{kind:"boolean"},default:true}],
   }],
  };
  const disable=JSON.stringify({...bootstrap,extensionOptions:[{extension:id,values:[{name:option,value:false}]}]});
  const normal=api.compileStandardRichProfileV6(window.rich.wasm,JSON.stringify(bootstrap));
  try{
   const hidden=api.compileStandardRichProfileV6(window.rich.wasm,disable);
   try{
    const {schema,schemaFingerprint}=normal.descriptor();
    const root={
     kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[
      {kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},
       children:[{kind:"text",text:"Retained",formats:[]}]},
     ],
    };
    const editor=normal.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root}));
    try{
     const original=editor.documentJson();
     const mark={type:format,properties:{"example/value":2}};
     editor.execute({kind:"setInlineFormat",data:{change:{kind:"set",formatsJson:JSON.stringify([mark])},
      targets:[{block:"p",start:"0",end:"8"}]}});
     const authored=editor.documentJson(),saved=editor.checkpointJson();
     const reopened=hidden.restoreEditor(saved);
     try{
      const exact=reopened.checkpointJson()===saved;
      reopened.execute({kind:"undo"});
      const undo=reopened.documentJson()===original;
      reopened.execute({kind:"redo"});
      const redo=reopened.documentJson()===authored;
      const converters=[{format,className:"x-level",attributes:{"example/value":"data-value"}}];
      const interchange=createRichInterchange(reopened,{extensionMarks:converters});
      const projected=JSON.parse(reopened.documentJson()).root;
      const source=reopened.admitClipboardRoot("flow",JSON.stringify({...projected,properties:{"breditor/document-id":"breditor-clipboard"}}));
      const html=interchange.exportHtml(source.structuredJson);
      if(!html.ok)throw Error(html.error);
      const imported=interchange.importHtml(html.value);
      if(!imported.ok)throw Error(imported.error);
      const runs=JSON.parse(imported.value.structuredJson).document.root.children[0].children;
      return {exact,undo,redo,html:html.value,runs,losses:[...html.losses,...imported.losses],
       sameFingerprint:hidden.descriptor().schemaFingerprint===schemaFingerprint,
       manifest:api.diagnoseRichProfileExtensions(window.rich.wasm,disable),
      };
     }finally{reopened.dispose();}
    }finally{editor.dispose();}
   }finally{hidden.dispose();}
  }finally{normal.dispose();}
 });
 expect(result).toMatchObject({exact:true,undo:true,redo:true,sameFingerprint:true,losses:[],
  manifest:{ok:true,extensions:[{options:{"example/editable":false},authoringFormats:[]}]},
  runs:[{kind:"text",text:"Retained",formats:[{type:"example/level",properties:{"example/value":2}}]}],
 });
 expect(result.html).toContain('<span class="x-level" data-value="2">Retained</span>');
});

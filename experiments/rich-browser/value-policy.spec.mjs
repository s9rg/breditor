// Browser-level enforcement of the opt-in standard inline value policy (docs/FONT_AND_COLOR_POLICY.md)
// against the real generated Rust/Wasm core. The JSDOM tests use recording stub cores; this spec
// applies the same cases to a real owner, checks the stored document, Undo/Redo and exact restore,
// and that the TypeScript mirror and the Wasm admission agree on the shared Rust fixture.
import {test,expect} from "@playwright/test";
import {readFileSync} from "node:fs";
import {dirname,resolve} from "node:path";
import {fileURLToPath} from "node:url";

const fixture=JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)),"../../crates/breditor-core/tests/fixtures/standard-inline-value-policy-v1.json"),"utf8"));

test.beforeEach(async({page})=>{
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready",{timeout:30_000});
 await page.evaluate(async narrowRecord=>{
  const api=await import("/rich.js"),wasm=window.rich.wasm;
  const profile=api.compileStandardRichProfileV1(wasm,JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:6,schema:{name:"example/value-policy",version:1},extensions:[]}));
  const descriptor=profile.descriptor(),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson());
  const family=v=>({type:"breditor-inline/font-family",properties:{"breditor-inline/family":v}});
  const size=v=>({type:"breditor-inline/text-size",properties:{"breditor-inline/pixels":v}});
  const color=v=>({type:"breditor-inline/text-color",properties:{"breditor-inline/rgb24":v}});
  const highlight=v=>({type:"breditor-inline/background-color",properties:{"breditor-inline/rgb24":v}});
  const paragraph=(id,children)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children});
  // Existing text carries values the narrow policy does not list: family 1 (system) and a yellow highlight.
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const documentJson=JSON.stringify({format:"breditor/document",formatVersion:2,schema:descriptor.schema,schemaFingerprint:descriptor.schemaFingerprint,
   root:canonical({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"policy"},children:[
    paragraph("p",[{kind:"text",text:"abc",formats:[family(1)]},{kind:"text",text:"def",formats:[highlight(0xffff00)]}]),
    paragraph("q",[{kind:"text",text:"xyz",formats:[]}])]})});
  const policy=api.createStandardInlineValuePolicyV1(narrowRecord),owner=profile.createEditor(documentJson);
  const host=document.createElement("main");document.body.append(host);
  const notices=[],errors=[];
  const editor=api.mountRichEditor(host,{core:owner,inlinePresentation:presentation,valuePolicy:policy,
   onValuePolicy:n=>notices.push(n),onError:e=>errors.push(String(e)),
   toolbar:api.createStandardRichToolbarV1(owner,presentation,{valuePolicy:policy})});
  const range=(block,from,to)=>({kind:"text",anchor:{block,offset:String(from),affinity:"after"},focus:{block,offset:String(to),affinity:"after"}});
  const runs=()=>JSON.parse(window.policyTest.owner.documentJson()).root.children.map(block=>block.children.map(run=>[run.text,run.formats.map(f=>[f.type.split("/")[1],Object.values(f.properties)[0]])]));
  window.policyTest={api,wasm,profile,owner,editor,host,policy,notices,errors,range,runs,family,size,color,highlight,documentJson,
   paint:formats=>({kind:"changeSelectionFormats",data:{changes:[{kind:"set",formatsJson:JSON.stringify(formats)}]}}),
   select:(block,from,to)=>editor.execute({kind:"setSelection",selection:range(block,from,to)})};
 },fixture.policies.narrow);
});

test("the TypeScript mirror and the real Wasm admission agree on every shared fixture case",async({page})=>{
 const result=await page.evaluate(fixture=>{
  const {api,wasm}=window.policyTest,read=r=>r.status==="value"?JSON.parse(r.value):{error:true};
  const mismatches=[];
  for(const [name,record] of Object.entries(fixture.policies)){
   const canonical=read(wasm.richStandardInlineValuePolicyJson(JSON.stringify(record)));
   const mirror=api.createStandardInlineValuePolicyV1(record).toJSON();
   if(JSON.stringify(canonical)!==JSON.stringify(mirror)||JSON.stringify(canonical)!==JSON.stringify(fixture.canonical[name]))mismatches.push({policy:name,canonical,mirror});
  }
  for(const c of fixture.admissions){
   const record=JSON.stringify(fixture.policies[c.policy]);
   const native=read(wasm.richStandardInlineValueAdmissionJson(record,JSON.stringify({kind:c.kind,value:c.value})));
   const mirror=api.createStandardInlineValuePolicyV1(fixture.policies[c.policy]).admit(c.kind,c.value);
   const plain=mirror.kind==="rejected"?{kind:"rejected"}:{kind:mirror.kind,value:mirror.value};
   if(JSON.stringify(native)!==JSON.stringify(c.result)||JSON.stringify(plain)!==JSON.stringify(c.result))mismatches.push({case:c,native,mirror:plain});
  }
  return {cases:fixture.admissions.length,policies:Object.keys(fixture.policies).length,mismatches};
 },fixture);
 expect(result.mismatches).toEqual([]);
 expect(result.cases).toBeGreaterThan(20);
});

test("a policy-bound editor over the real core clamps, refuses and carries values with exact history and restore",async({page})=>{
 const result=await page.evaluate(()=>{
  const t=window.policyTest,original=t.runs();
  // A new out-of-range size is clamped to the policy maximum before the core applies it.
  t.select("q",0,3);const clamp=t.editor.execute(t.paint([t.size(1e9)]));
  const clamped=t.runs()[1],clampNotice=t.notices.at(-1);
  // A new highlight outside the reject palette is refused before reaching the core.
  const before=t.owner.documentJson();let refused=null;
  try{t.editor.execute(t.paint([t.highlight(0xffff00)]));}catch(error){refused={name:error.constructor.name,kind:error.kind,rejected:error instanceof t.api.StandardInlineValueRejectedError};}
  const unchanged=t.owner.documentJson()===before;
  // An off-palette text color is moved to the nearest palette entry (Red #d92d20).
  t.select("q",0,1);t.editor.execute(t.paint([t.color(0xff0000)]));const nearest=t.runs()[1][0];
  // Re-applying the yellow already carried by p[3..6] to that same range is admitted (a no-op), not refused.
  t.select("p",3,6);const carried=t.editor.execute(t.paint([t.highlight(0xffff00)]));
  // Exact native history: Undo returns to the stored document; Redo and restore are exact.
  const edited=t.owner.documentJson();
  t.editor.execute({kind:"undo"});t.editor.execute({kind:"undo"});
  const undone=JSON.stringify(t.runs())===JSON.stringify(original);
  t.editor.execute({kind:"redo"});t.editor.execute({kind:"redo"});const redone=t.owner.documentJson()===edited;
  const checkpoint=t.owner.checkpointJson();t.editor.dispose();
  const restored=t.profile.restoreEditor(checkpoint),exactRestore=restored.documentJson()===edited&&restored.checkpointJson()===checkpoint;restored.dispose();
  return {original,clamp,clamped,clampNotice,refused,unchanged,nearest,carried,undone,redone,exactRestore,errors:t.errors};
 });
 expect(result).toMatchObject({clamp:"content",refused:{kind:"background-color",rejected:true},unchanged:true,
  carried:"unchanged",undone:true,redone:true,exactRestore:true,errors:[]});
 // Off-policy values already in the document load and stay untouched.
 expect(result.original).toEqual([[["abc",[["font-family",1]]],["def",[["background-color",0xffff00]]]],[["xyz",[]]]]);
 expect(result.clamped).toEqual([["xyz",[["text-size",40]]]]);
 expect(result.clampNotice).toEqual([{code:"style-approximation",count:1,effect:"loss",kind:"text-size",value:1e9,admitted:40}]);
 expect(result.nearest).toEqual(["x",[["text-color",0xd92d20],["text-size",40]]]);
});

test("native paste into the real core rewrites adjusted values and drops rejected ones",async({page})=>{
 const result=await page.evaluate(async()=>{
  const t=window.policyTest;
  // Copy real clipboard data from an unrestricted editor of the same profile.
  const source=JSON.parse(t.documentJson);
  source.root.children[1].children=[{formats:[t.highlight(0xffff00),t.size(11)].sort((x,y)=>x.type<y.type?-1:1),kind:"text",text:"x"},{formats:[t.family(3)],kind:"text",text:"y"}];
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const sourceOwner=t.profile.createEditor(JSON.stringify(canonical(source))),sourceHost=document.createElement("section");document.body.append(sourceHost);
  const presentation=t.api.createStandardRichInlinePresentationV1(t.profile.inlineCatalogJson());
  const sourceEditor=t.api.mountRichEditor(sourceHost,{core:sourceOwner,inlinePresentation:presentation,toolbar:[]});
  sourceEditor.execute({kind:"setSelection",selection:t.range("q",0,2)});
  // Firefox copies an event's init DataTransfer, so read what the editor wrote from the event itself.
  const copy=new ClipboardEvent("copy",{clipboardData:new DataTransfer(),bubbles:true,cancelable:true});
  sourceEditor.surface.dispatchEvent(copy);
  const copied=Object.fromEntries([...copy.clipboardData.types].map(type=>[type,copy.clipboardData.getData(type)]));
  sourceEditor.dispose();sourceHost.remove();
  const data=new DataTransfer();for(const [type,value] of Object.entries(copied))data.setData(type,value);
  t.select("q",3,3);t.editor.surface.focus();
  const event=new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true});
  if(event.clipboardData!==data)for(const type of data.types)event.clipboardData.setData(type,data.getData(type));
  t.editor.surface.dispatchEvent(event);
  await new Promise(resolve=>setTimeout(resolve,100));
  return {prevented:event.defaultPrevented,q:t.runs()[1],notices:t.notices.at(-1),errors:t.errors,copied:Object.keys(copied).sort()};
 });
 expect(result.copied).toContain("application/x-breditor-rich+json");
 expect(result.prevented).toBe(true);
 expect(result.q).toEqual([["xyz",[]],["x",[["text-size",12]]],["y",[["font-family",3]]]]);
 expect(result.notices).toEqual([
  {code:"style-approximation",count:1,effect:"loss",kind:"text-size",value:11,admitted:12},
  {code:"unsupported-style",count:1,effect:"loss",kind:"background-color",value:0xffff00,admitted:null}]);
 expect(result.errors).toEqual([]);
});

test("the policy-bound toolbar offers only configured families, sizes and colors",async({page})=>{
 const toolbar=page.locator("main [role=toolbar]").first();
 const families=await toolbar.getByLabel("Font family",{exact:true}).evaluate(select=>[...select.options].map(o=>o.textContent.trim()));
 expect(families).toEqual(["Choose…","Inter","Source Serif","Code"]);
 const options=label=>toolbar.getByLabel(label,{exact:true}).evaluate(select=>[...select.options].map(o=>o.textContent.trim()));
 expect(await options("Text size (px)")).toEqual(["Choose…",...Array.from({length:16},(_,i)=>String(10+2*i))]);
 expect(await options("Text color")).toEqual(["Choose…","Ink","Red","Blue"]);
 expect(await options("Highlight color")).toEqual(["Choose…","Yellow","Green"]);
});

// The SDK's stock toolbars are built without the policy; their actions still pass through the
// policy-bound editor's execute, so a value the toolbar offers but the policy excludes is narrowed.
test("an unnarrowed toolbar under a policy-bound editor still has its choices clamped by the real core",async({page})=>{
 await page.evaluate(()=>{
  const t=window.policyTest;t.editor.dispose();t.host.remove();
  const owner=t.profile.createEditor(t.documentJson),host=document.createElement("main");host.id="unnarrowed";document.body.append(host);
  const presentation=t.api.createStandardRichInlinePresentationV1(t.profile.inlineCatalogJson());
  t.owner=owner;t.editor=t.api.mountRichEditor(host,{core:owner,inlinePresentation:presentation,valuePolicy:t.policy,
   onValuePolicy:n=>t.notices.push(n),onError:e=>t.errors.push(String(e)),toolbar:t.api.createStandardRichToolbarV1(owner,presentation)});
  t.editor.execute({kind:"setSelection",selection:t.range("q",0,3)});
 });
 const toolbar=page.locator("#unnarrowed [role=toolbar]").first();
 await toolbar.locator("summary",{hasText:"Text size"}).click();
 const size=toolbar.getByLabel("Text size (px)",{exact:true});
 // The policy-free control accepts 96, outside the policy's 10..40.
 if(await size.evaluate(e=>e.tagName)==="SELECT")await size.selectOption("96");else await size.fill("96");
 await toolbar.getByRole("button",{name:"Apply Text size",exact:true}).click();
 const result=await page.evaluate(()=>({q:window.policyTest.runs()[1],notice:window.policyTest.notices.at(-1),errors:window.policyTest.errors}));
 expect(result).toEqual({q:[["xyz",[["text-size",40]]]],
  notice:[{code:"style-approximation",count:1,effect:"loss",kind:"text-size",value:96,admitted:40}],errors:[]});
});

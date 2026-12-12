import {test,expect} from "@playwright/test";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
/**
 * The shared link URL policy tables (docs/LINK_URL_POLICY.md) in a real browser over the real Rust/Wasm owner:
 * safe_link_href_v1_cases.json through a rich V4 owner (safeLinkV1) and safe_link_href_v2_cases.json through a
 * rich V5 owner (safeLinkV2). Rust and vitest/jsdom already run every row; this runs the same rows through the
 * browser-only paths: stored-document admission and the rendered <a>, the real Link control (Ctrl+K, typed URL,
 * Enter), foreign HTML paste (interchange import, then native paste admission), and a real Breditor copy/paste
 * round trip between two mounted editors.
 */
const table=name=>JSON.parse(readFileSync(new URL(`../../crates/breditor-core/src/rich_content/safe_link_href_${name}_cases.json`,import.meta.url),"utf8")).cases;
const TABLES={v1:{language:4,cases:table("v1")},v2:{language:5,cases:table("v2")}};

let interchange;
test.beforeAll(async()=>{
 const graph=await rolldown({input:fileURLToPath(new URL("../../packages/breditor-interchange/src/index.ts",import.meta.url)),platform:"browser",logLevel:"silent"});
 interchange=(await graph.generate({format:"esm"})).output[0].code;await graph.close();
});

/** Mount one standard editor of rich language 4 or 5 whose paragraphs `p0…` hold `paragraphs` (text, href|null). */
async function install(page,language){
 await page.route("**/link-cases-interchange.js",route=>route.fulfill({body:interchange,contentType:"text/javascript"}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready",{timeout:30_000});
 await page.evaluate(async language=>{
  const api=await import("/rich.js"),{createRichInterchange}=await import("/link-cases-interchange.js");
  const bootstrap=JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:language===5?10:9,schema:{name:"breditor-editor/standard",version:language},extensions:[]});
  const profile=language===5?api.compileStandardRichProfileV5(window.rich.wasm,bootstrap):api.compileStandardRichProfileV4(window.rich.wasm,bootstrap);
  const binding=profile.descriptor();
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const link=href=>({type:"breditor-inline/link",properties:{"breditor-inline/href":href,"breditor-inline/new-window":false}});
  /** A document of one paragraph per entry: [text, href|null]. */
  const documentJson=paragraphs=>JSON.stringify(canonical({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,
   root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"links"},children:paragraphs.map(([text,href],i)=>(
    {kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":`p${i}`},children:text===""?[]:[{kind:"text",text,formats:href===null?[]:[link(href)]}]}))}}));
  const links=core=>JSON.parse(core.documentJson()).root.children.map(block=>{const hrefs=block.children.flatMap(run=>run.formats.filter(f=>f.type==="breditor-inline/link").map(f=>f.properties["breditor-inline/href"]));return hrefs.length?hrefs[0]:null;});
  const mount=(core,id)=>{
   const presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,core.linkPolicyVersion());
   const host=document.createElement("main"),errors=[];if(id)host.id=id;document.body.append(host);
   const toolbar=language===5?api.createRichToolbarV5(core,presentation):api.createRichToolbarV4(core,presentation);
   const editor=api.mountDocumentRichEditor(host,{core,selectionEditing:"document-v1",inlinePresentation:presentation,toolbar,onError:error=>errors.push(String(error))});
   return {editor,host,errors};
  };
  window.cases={api,profile,binding,documentJson,links,mount,createRichInterchange,language};
 },language);
}

for(const [name,{language,cases}] of Object.entries(TABLES)){
 /** Stored admission accepts the raw value exactly when it is already canonical, or stored-only (frozen check).
  * A `#name` target is a V4+ internal bookmark link, admitted by its own typed grammar, not by the URL policy. */
 const bookmark=row=>/^#[A-Za-z][A-Za-z0-9_-]*$/.test(row.input);
 const storedAccepts=row=>row.admitted===row.input||row.stored===true||bookmark(row);

 test(`${name}: stored documents admit exactly the table's stored values and render each as the table says`,async({page})=>{
  await install(page,language);
  const result=await page.evaluate(cases=>{
   const t=window.cases,accepted=[];
   for(const row of cases){
    let ok=true;try{t.profile.createDocumentEditor(t.documentJson([["link",row.input]])).dispose();}catch{ok=false;}
    accepted.push(ok);
   }
   // Render every accepted row in one mounted editor.
   const rendered=cases.map((row,i)=>[row,i]).filter(([row,i])=>accepted[i]&&!/^#/.test(row.input));
   const core=t.profile.createDocumentEditor(t.documentJson(rendered.map(([row])=>["link",row.input])));
   const {editor,host,errors}=t.mount(core);
   const anchors=rendered.map((_,j)=>{const a=host.querySelector(`[data-rich-text="p${j}"] a[href]`);return a?a.getAttribute("href"):null;});
   editor.dispose();host.remove();core.dispose();
   return {accepted,anchors,renderedRows:rendered.map(([,i])=>i),errors};
  },cases);
  expect(result.accepted.length).toBe(cases.length);
  for(const [i,row] of cases.entries())expect(result.accepted[i],`${row.group}: ${row.note} ${JSON.stringify(row.input)}`).toBe(storedAccepts(row));
  // A canonical target renders as that exact href; a stored-only value (frozen check only) renders inert, without href.
  for(const [j,i] of result.renderedRows.entries()){const row=cases[i];expect(result.anchors[j],`${row.note} ${JSON.stringify(row.input)}`).toBe(row.admitted===row.input?row.input:null);}
  expect(result.renderedRows.length).toBeGreaterThan(10);
  expect(result.errors).toEqual([]);
 });

 test(`${name}: the real Link control stores each row's canonical target or refuses it`,async({page})=>{
  test.setTimeout(240_000);
  await install(page,language);
  // An empty field means "keep the existing target"; it is not a target (as in the jsdom control test).
  const rows=cases.filter(row=>row.input!=="");
  await page.evaluate(count=>{
   const t=window.cases,core=t.profile.createDocumentEditor(t.documentJson(Array.from({length:count},()=>["link",null])));
   window.cases.control={core,...t.mount(core)};
  },rows.length);
  const field=page.locator('[data-rich-field="link-href"]'),skipped=[];
  for(const [i,row] of rows.entries()){
   await page.evaluate(i=>window.cases.control.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:`p${i}`,offset:"0",affinity:"after"},focus:{block:`p${i}`,offset:"4",affinity:"after"}}},true),i);
   await page.keyboard.press("Control+k");
   await expect(field).toBeFocused();
   await field.fill(row.input);
   // A text field strips line breaks from its value; such rows cannot be typed and are covered by the other paths.
   if(await field.inputValue()!==row.input){skipped.push(row.note);await field.press("Escape");continue;}
   await field.press("Enter");
   if(await field.isVisible())await field.press("Escape");
  }
  const after=await page.evaluate(()=>{const c=window.cases.control;return {links:window.cases.links(c.core),errors:c.errors};});
  for(const [i,row] of rows.entries()){
   if(skipped.includes(row.note))continue;
   expect(after.links[i],`${row.group}: ${row.note} ${JSON.stringify(row.input)}`).toBe(row.admitted);
  }
  expect(skipped.length).toBeLessThan(rows.length/10);
  test.info().annotations.push({type:"untypeable rows",description:String(skipped.length)});
 });

 test(`${name}: foreign HTML paste admits exactly each row's canonical target`,async({page})=>{
  await install(page,language);
  const escape=value=>value.replace(/&/g,"&amp;").replace(/"/g,"&quot;").replace(/</g,"&lt;");
  // Interchange refuses a whole HTML source holding NUL or a lone surrogate (`invalid-source`) before any link
  // policy runs; those rows are pasted one by one and must be refused, never admitted.
  const unreadable=row=>/\u0000|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(row.html??row.input);
  const readable=cases.filter(row=>!unreadable(row)),refused=cases.filter(unreadable);
  const html=readable.map((row,i)=>`<p><a href="${row.html??escape(row.input)}">row ${i}</a></p>`).join("");
  const result=await page.evaluate(({html,refused})=>{
   const t=window.cases,core=t.profile.createDocumentEditor(t.documentJson([["seed",null]]));
   try{
    const singles=refused.map(source=>{const r=t.createRichInterchange(core).importHtml(`<p><a href="${source}">x</a></p>`);return r.ok?"admitted":r.error;});
    const imported=t.createRichInterchange(core).importHtml(html);
    if(!imported.ok)return {error:imported.error};
    core.selectDocument();core.pasteDocumentClipboard(imported.value.structuredJson,"link-cases",core.view().revision);
    const blocks=JSON.parse(core.documentJson()).root.children;
    return {texts:blocks.map(b=>b.children.map(r=>r.text).join("")),links:t.links(core),singles};
   }finally{core.dispose();}
  },{html,refused:refused.map(row=>row.html??escape(row.input))});
  expect(result.error).toBeUndefined();
  expect(result.singles).toEqual(refused.map(()=>"invalid-source"));
  for(const row of refused)expect(row.admitted,row.note).toBeNull();
  // A rich paste over the whole document adds one trailing empty paragraph (docs/SELECT_ALL.md).
  expect(result.texts).toEqual([...readable.map((_,i)=>`row ${i}`),""]);
  // `#name` imports as a V4+ internal bookmark link (its own typed path, docs/LINK_URL_POLICY.md), never an external URL.
  for(const [i,row] of readable.entries())expect(result.links[i],`${row.group}: ${row.note} ${JSON.stringify(row.input)}`).toBe(bookmark(row)?row.input:row.admitted);
  expect(readable.length).toBeGreaterThan(cases.length-5);
 });

 test(`${name}: a real copy and paste between editors keeps every canonical target`,async({page})=>{
  await install(page,language);
  const canonical=cases.filter(row=>row.admitted!==null&&row.admitted===row.input);
  await page.evaluate(hrefs=>{
   const t=window.cases;
   const sourceCore=t.profile.createDocumentEditor(t.documentJson(hrefs.map(href=>["link",href]))),targetCore=t.profile.createDocumentEditor(t.documentJson([["seed",null]]));
   window.cases.pair={sourceCore,targetCore,source:t.mount(sourceCore,"source"),target:t.mount(targetCore,"target")};
  },canonical.map(row=>row.input));
  const selected=async id=>{await page.locator(`#${id} [data-rich-text="p0"]`).click();await page.keyboard.press("ControlOrMeta+a");
   await expect.poll(()=>page.evaluate(id=>window.cases.pair[id].editor.view().selection?.kind,id)).toBe("document");};
  await selected("source");
  const copied=await page.evaluate(()=>{
   const copy=new ClipboardEvent("copy",{clipboardData:new DataTransfer(),bubbles:true,cancelable:true});
   window.cases.pair.source.editor.surface.dispatchEvent(copy);
   // Firefox copies an event's init DataTransfer, so read what the editor wrote from the event itself.
   return Object.fromEntries([...copy.clipboardData.types].map(type=>[type,copy.clipboardData.getData(type)]));
  });
  await selected("target");
  const result=await page.evaluate(async copied=>{
   const t=window.cases,{targetCore,source,target}=t.pair;
   const data=new DataTransfer();for(const [type,value] of Object.entries(copied))data.setData(type,value);
   const paste=new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true});
   if(paste.clipboardData!==data)for(const type of data.types)paste.clipboardData.setData(type,data.getData(type));
   target.editor.surface.dispatchEvent(paste);
   await new Promise(resolve=>setTimeout(resolve,100));
   const rendered=[...target.host.querySelectorAll("a[href]")].map(a=>a.getAttribute("href"));
   return {types:Object.keys(copied).sort(),links:t.links(targetCore),rendered,errors:[...source.errors,...target.errors]};
  },copied);
  expect(result.types).toContain("application/x-breditor-rich+json");
  // A rich paste over the whole document adds one trailing empty paragraph (docs/SELECT_ALL.md).
  expect(result.links).toEqual([...canonical.map(row=>row.input),null]);
  expect(result.rendered).toEqual(canonical.map(row=>row.input));
  expect(result.errors).toEqual([]);
 });
}

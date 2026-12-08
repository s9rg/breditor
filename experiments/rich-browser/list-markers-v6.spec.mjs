import {test,expect} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
// Rich V6 list markers and stored legal numbering over the actual Rust/Wasm owner (docs/RICH_LANGUAGE_V6.md): a stored bullet marker,
// `decimal-leading-zero` and explicit item ordinals. Computed markers, one Undo group per change, exact
// checkpoint restore, internal copy/paste, HTML export/re-import, and V4 refusal.
let interchange="";
test.beforeAll(async()=>{
 const bundle=await rolldown({input:fileURLToPath(new URL("../../packages/breditor-interchange/src/index.ts",import.meta.url)),platform:"browser",logLevel:"silent"});
 interchange=(await bundle.generate({format:"esm"})).output[0].code;await bundle.close();
});
test.beforeEach(async({page})=>{
 await page.route("**/interchange.js",route=>route.fulfill({status:200,contentType:"text/javascript; charset=utf-8",body:interchange}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js"),{createRichInterchange}=await import("/interchange.js");
  const bootstrap=(formatVersion,version)=>JSON.stringify({format:"breditor/profile-bootstrap",formatVersion,schema:{name:"example/list-markers",version},extensions:[]});
  const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==="object"?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
  const element=(type,id,children=[],extra={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children});
  const paragraph=(id,text)=>element("paragraph",id,[{kind:"text",text,formats:[]}]);
  const item=(id,children=[])=>element("list-item",id,[paragraph(`${id}-p`,id),...children]);
  // Ordered list (a, b, c, d) from 4; a bullet list (x) with a nested bullet list (y, z); a tail paragraph.
  const root=()=>{const r=element("document","unused",[element("ordered-list","num",[item("a"),item("b"),item("c"),item("d")],{"breditor/start":4}),
   element("bullet-list","bul",[item("x",[element("bullet-list","inner",[item("y"),item("z")])])]),paragraph("tail","tail")]);r.properties={"breditor/document-id":"room"};return canonical(r);};
  const open=profile=>{const binding=profile.descriptor();return profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:root()}));};
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,bootstrap(11,6)),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const core=open(profile),host=document.createElement("main"),errors=[];document.body.append(host);
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV6(core,presentation),onError:error=>errors.push(String(error))});
  const caret=block=>({kind:"setSelection",selection:{kind:"text",anchor:{block,offset:"0",affinity:"after"},focus:{block,offset:"0",affinity:"after"}}});
  const props=id=>(function find(n){if(n.properties?.["breditor/block-id"]===id)return n.properties;for(const c of n.children??[]){const r=find(c);if(r)return r;}})(JSON.parse(core.documentJson()).root);
  // The engine's computed marker family per list and each item's authored `value` (null counts on).
  const markers=()=>[...host.querySelectorAll("ol,ul")].map(list=>[list.dataset.richBlock,getComputedStyle(list).listStyleType,[...list.children].map(li=>li.getAttribute("value"))]);
  window.t={api,bootstrap,open,profile,presentation,core,editor,host,errors,caret,props,markers,createRichInterchange};
 });
});

test("V6 reports the list-marker capability and V4 and V5 refuse every marker",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t,out={v6:[t.core.richLanguageVersion(),t.core.linkPolicyVersion(),t.core.supportsListMarkers(),t.profile.descriptor().listMarkerVersion]};
  for(const [name,profile] of [["v4",t.api.compileStandardRichProfileV4(window.rich.wasm,t.bootstrap(9,4))],["v5",t.api.compileStandardRichProfileV5(window.rich.wasm,t.bootstrap(10,5))]]){
   const old=t.open(profile);let refused=0;
   for(const command of [{kind:"setBulletStyle",data:{list:"bul",style:"square"}},{kind:"setListItemValue",data:{item:"b",value:9}},{kind:"setListNumbering",data:{list:"num",style:"decimal-leading-zero"}},{kind:"setListNumbering",data:{list:"num",legal:true}}])try{old.execute(command);}catch{refused++;}
   out[name]=[old.supportsListMarkers(),profile.descriptor().listMarkerVersion??null,refused,old.view().undoDepth];old.dispose();profile.dispose();
  }
  // The V6 fingerprint is its own: a V5 profile refuses a V6 checkpoint.
  const v5=t.api.compileStandardRichProfileV5(window.rich.wasm,t.bootstrap(10,5));let crossed=false;try{v5.restoreEditor(t.core.checkpointJson());}catch{crossed=true;}v5.dispose();
  return {...out,crossed};});
 expect(result).toEqual({v6:[6,2,true,1],v4:[false,null,4,0],v5:[false,null,4,0],crossed:true});
});

test("stored legal numbering renders multi-level markers for its chain only, with one Undo step",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t,before=t.core.documentJson();
  t.editor.execute({kind:"setListNumbering",data:{list:"num",legal:true}});
  const markers=[...t.host.querySelectorAll('[data-rich-block="num"] > li')].map(li=>li.getAttribute("data-rich-legal-marker"));
  // Engines report the generated marker either resolved ("4.") or as its attr() source; both mean it is drawn.
  const content=["\"4.\"","attr(data-rich-legal-marker)"].includes(getComputedStyle(t.host.querySelector('[data-rich-block="a"]'),"::before").content);
  const legal=t.host.querySelector('[data-rich-block="num"]').hasAttribute("data-rich-legal");
  t.editor.execute({kind:"undo"});
  return {markers,content,legal,undone:t.core.documentJson()===before,cleared:!t.host.querySelector("[data-rich-legal]"),errors:t.errors};});
 expect(result).toEqual({markers:["4.","5.","6.","7."],content:true,legal:true,undone:true,cleared:true,errors:[]});
});

test("markers render natively, change one list or item, and undo/redo/restore exactly",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t,before=t.core.documentJson(),initial=t.markers();
  t.editor.execute({kind:"setBulletStyle",data:{list:"inner",style:"square"}});
  t.editor.execute({kind:"setListNumbering",data:{list:"num",style:"decimal-leading-zero"}});
  t.editor.execute({kind:"setListItemValue",data:{item:"c",value:20}});
  const set=t.markers(),after=t.core.documentJson(),depth=t.core.view().undoDepth;
  for(let i=0;i<3;i++)t.editor.execute({kind:"undo"});const undone=t.core.documentJson()===before;
  for(let i=0;i<3;i++)t.editor.execute({kind:"redo"});const redone=t.core.documentJson()===after;
  const restored=t.profile.restoreEditor(t.core.checkpointJson()),same=restored.documentJson()===after;restored.dispose();
  return {initial,set,depth,undone,redone,same,errors:t.errors};
 });
 expect(result.initial).toEqual([["num","decimal",[null,null,null,null]],["bul","disc",[null]],["inner","circle",[null,null]]]);
 // The parent bullet list keeps its derived marker; the item's ordinal restarts the count (HTML `<li value>`).
 expect(result.set).toEqual([["num","decimal-leading-zero",[null,null,"20",null]],["bul","disc",[null]],["inner","square",[null,null]]]);
 expect(result).toMatchObject({depth:3,undone:true,redone:true,same:true,errors:[]});
});

test("toolbar controls read the caret's list and item and apply one native change each",async({page})=>{
 await page.evaluate(()=>{const t=window.t;t.editor.execute(t.caret("y-p"));});
 await page.locator('[data-rich-control="bullet-style"] summary').click();
 await expect(page.locator('[data-rich-field="bullet-style-style"]')).toHaveValue("default");
 await page.locator('[data-rich-field="bullet-style-style"]').selectOption("circle");
 await page.locator('[data-rich-action="bullet-style"]').click();
 expect(await page.evaluate(()=>window.t.props("inner")["breditor/bullet-style"])).toBe(2);
 await page.evaluate(()=>{const t=window.t;t.editor.execute(t.caret("b-p"));});
 await page.locator('[data-rich-control="list-item-value"] summary').click();
 await page.locator('[data-rich-field="list-item-value-value"]').fill("9");
 await page.locator('[data-rich-action="list-item-value"]').click();
 await expect(page.locator('li[data-rich-block="b"]')).toHaveAttribute("value","9");
 expect(await page.evaluate(()=>window.t.core.view().undoDepth)).toBe(2);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("internal copy/paste and HTML export/re-import keep the admitted markers",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t;
  t.editor.execute({kind:"setBulletStyle",data:{list:"inner",style:"square"}});
  t.editor.execute({kind:"setListNumbering",data:{list:"num",style:"decimal-leading-zero"}});
  t.editor.execute({kind:"setListItemValue",data:{item:"b",value:10}});
  const marked=t.core.documentJson();
  // Copy each whole list (a node selection is a flow record) and paste it into a fresh V6 editor.
  const fresh=t.open(t.profile),copies=[];
  for(const [index,list] of ["num","bul"].entries()){
   t.core.execute({kind:"setSelection",selection:{kind:"node",block:list}});const copy=t.core.clipboard();copies.push(copy);
   fresh.execute({kind:"pasteFlowClipboard",data:{clipboardJson:copy.structuredJson,position:{parent:{kind:"document"},before:null},allocation:{prefix:`paste${index}`,replica:"1",counter:String(index+1),lamport:String(index+1)}}});
  }
  const pasted=fresh.documentJson();fresh.dispose();const copy=copies[0];
  // HTML export from the real owner, then admission of the re-import by a fresh V6 owner.
  const adapter=t.createRichInterchange(t.core),exportedLists=copies.map(c=>adapter.exportHtml(c.structuredJson).value),exported={value:exportedLists.join("")},back=adapter.importHtml(exported.value);
  const exportedAgain=adapter.exportHtml(back.value.structuredJson).value;
  const v4=t.api.compileStandardRichProfileV4(window.rich.wasm,t.bootstrap(9,4)),old=t.open(v4),downgraded=t.createRichInterchange(old).importHtml(exported.value);old.dispose();v4.dispose();
  return {marked:[marked.includes('"breditor/bullet-style":3'),marked.includes('"breditor/list-style":6'),marked.includes('"breditor/list-item-value":10')],
   pasted:[pasted.includes('"breditor/bullet-style":3'),pasted.includes('"breditor/list-style":6'),pasted.includes('"breditor/list-item-value":10')],
   exported:[exported.value.includes('style="list-style-type:decimal-leading-zero"'),exported.value.includes('<li value="10">'),exported.value.includes('<ul style="list-style-type:square">')],
   back:{ok:back.ok,losses:back.losses,stable:exportedAgain===exported.value},downgraded:{ok:downgraded.ok,codes:downgraded.losses.map(loss=>loss.code)}};
 });
 expect(result).toEqual({marked:[true,true,true],pasted:[true,true,true],exported:[true,true,true],back:{ok:true,losses:[],stable:true},downgraded:{ok:true,codes:["list-numbering"]}});
});

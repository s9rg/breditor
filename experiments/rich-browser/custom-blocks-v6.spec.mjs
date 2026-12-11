import {test,expect} from "@playwright/test";
// Rich V6 custom block kinds over the actual Rust/Wasm owner (docs/RICH_LANGUAGE_V6.md slice 15): a host registry
// with an option override generates one control per kind, which inserts and edits one block per Undo step; a host
// renderer draws a registered kind while an unregistered one shows its opaque card; authoring outside the registry is
// refused natively; nothing in the document runs; and V5 refuses the block.
const REGISTRY=JSON.stringify({format:"breditor/custom-block-registry",formatVersion:1,kinds:[{kind:"acme/callout",revision:2,label:"Callout",
 attributes:{tone:{type:"enum",values:["info","warning","danger"],required:true,allowedBy:"tones",label:"Tone"},title:{type:"string",maxBytes:40,label:"Title"},open:{type:"boolean",label:"Open"}},
 options:{tones:{type:"enum-set",values:["info","warning","danger"],default:["info","warning","danger"]}}}],overrides:{"acme/callout":{tones:["info","danger"]}}});
test.beforeEach(async({page})=>{
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async registry=>{
  const api=await import("/rich.js");
  const bootstrap=(formatVersion,version)=>JSON.stringify({format:"breditor/profile-bootstrap",formatVersion,schema:{name:"example/custom-blocks",version},extensions:[]});
  const paragraph=(id,text)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:[{kind:"text",text,formats:[]}]});
  const custom=(id,kind,attributes,fallback)=>({kind:"element",type:"breditor/custom-block",entityId:null,properties:{"breditor/block-id":id,"breditor/custom-attributes":attributes,"breditor/custom-kind":kind,"breditor/custom-revision":1,...(fallback?{"breditor/custom-fallback":fallback}:{})},children:[]});
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const root=children=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children});
  const plain=[paragraph("lead","Lead"),paragraph("tail","Tail")];
  const open=(profile,children=plain)=>{const binding=profile.descriptor();return profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(root(children))}));};
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,bootstrap(11,6)),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const errors=[];
  const mount=(core,options={})=>{const host=document.createElement("main");document.body.prepend(host);return api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV6(core,presentation),onError:error=>errors.push(String(error)),...options});};
  const select=(block,offset=0)=>({kind:"setSelection",selection:{kind:"text",anchor:{block,offset:String(offset),affinity:"after"},focus:{block,offset:String(offset),affinity:"after"}}});
  const children=core=>JSON.parse(core.documentJson()).root.children;
  window.fired=0;
  window.t={api,bootstrap,open,profile,mount,select,children,errors,custom,paragraph,registry};
 },REGISTRY);
});

test("V6 reports custom blocks; V5 refuses the block and its commands",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t,v5=t.api.compileStandardRichProfileV5(window.rich.wasm,t.bootstrap(10,5));
  try{const core=t.open(t.profile),old=t.open(v5);let refused=false,admitted=true;
   try{old.execute({kind:"insertCustomBlock",data:{position:{parent:{kind:"document"},before:null},block:"c",kind:"acme/callout",attributes:{tone:"info"}}});}catch{refused=true;}
   try{t.open(v5,[t.custom("c","acme/callout","{}")]).dispose();}catch{admitted=false;}
   const out={v6:[core.supportsCustomBlocks(),t.profile.descriptor().customBlockVersion],v5:[old.supportsCustomBlocks(),v5.descriptor().customBlockVersion??null],refused,admitted};core.dispose();old.dispose();return out;}finally{v5.dispose();}});
 expect(result).toEqual({v6:[true,1],v5:[false,null],refused:true,admitted:false});
});

test("the generated control inserts and edits one block per Undo step under the option override",async({page})=>{
 const depth=await page.evaluate(()=>{const t=window.t;t.core=t.open(t.profile);
  t.manifest=t.core.setCustomBlockRegistry(t.registry);
  t.editor=t.mount(t.core,{embeds:{customBlocks:{"acme/callout":(value,target)=>{const p=document.createElement("p");p.className="callout";p.textContent=`${value.attributes.tone}: ${value.attributes.title??""}`;target.append(p);}}}});
  t.editor.execute(t.select("lead",2));return t.core.view().undoDepth;});
 expect(await page.evaluate(()=>window.t.manifest[0].options)).toEqual({tones:["info","danger"]});
 const control='[data-rich-control="custom-block:acme/callout"]';
 await page.locator(`${control} summary`).click();
 // The override narrows the tone choices to info and danger.
 expect(await page.locator('[data-rich-field="custom-block:acme/callout-tone"] option').evaluateAll(options=>options.map(option=>option.value))).toEqual(["","info","danger"]);
 await page.locator('[data-rich-field="custom-block:acme/callout-tone"]').selectOption("danger");
 await page.locator('[data-rich-field="custom-block:acme/callout-title"]').fill("Heads up");
 await page.locator('[data-rich-field="custom-block:acme/callout-__fallback"]').fill("Danger: Heads up");
 await page.locator('[data-rich-action="custom-block:acme/callout"]').click();
 const stored=await page.evaluate(()=>{const t=window.t;return {types:t.children(t.core).map(n=>n.type),block:t.children(t.core)[1].properties,depth:t.core.view().undoDepth};});
 expect(stored.types).toEqual(["breditor/paragraph","breditor/custom-block","breditor/paragraph"]);
 expect(stored.block).toMatchObject({"breditor/custom-kind":"acme/callout","breditor/custom-revision":2,"breditor/custom-attributes":'{"title":"Heads up","tone":"danger"}',"breditor/custom-fallback":"Danger: Heads up"});
 expect(stored.depth).toBe(depth+1);
 const block=page.locator(".breditor-custom-block");
 await expect(block).toHaveAttribute("contenteditable","false");
 await expect(block).toHaveAttribute("data-custom-state","ready");
 await expect(block.locator(".callout")).toHaveText("danger: Heads up");
 // Double-click opens the control with the stored values; the edit keeps the block identity.
 const id=stored.block["breditor/block-id"];
 await page.evaluate(id=>window.t.editor.execute({kind:"setSelection",selection:{kind:"node",block:id}}),id);
 await block.dblclick();
 await expect(page.locator('[data-rich-field="custom-block:acme/callout-title"]')).toHaveValue("Heads up");
 await page.locator('[data-rich-field="custom-block:acme/callout-tone"]').selectOption("info");
 await page.locator('[data-rich-action="custom-block:acme/callout"]').click();
 const edited=await page.evaluate(()=>{const t=window.t;return {ids:t.children(t.core).map(n=>n.properties["breditor/block-id"]),attributes:t.children(t.core)[1].properties["breditor/custom-attributes"],depth:t.core.view().undoDepth};});
 expect(edited).toEqual({ids:["lead",id,"tail"],attributes:'{"title":"Heads up","tone":"info"}',depth:depth+2});
 await expect(block.locator(".callout")).toHaveText("info: Heads up");
 await page.evaluate(()=>{const t=window.t;t.editor.execute({kind:"undo"});t.editor.execute({kind:"undo"});});
 expect(await page.evaluate(()=>window.t.children(window.t.core).map(n=>n.properties["breditor/block-id"]))).toEqual(["lead","tail"]);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("an unregistered kind shows an inert opaque card, is kept byte for byte and is deletable",async({page})=>{
 const before=await page.evaluate(()=>{const t=window.t;
  t.core=t.open(t.profile,[t.paragraph("lead","Lead"),t.custom("chart","vendor/chart",'{"series":[1,2]}','<img src=x onerror="window.fired++">Sales\nby month'),t.paragraph("tail","Tail")]);
  t.editor=t.mount(t.core);return t.children(t.core)[1];});
 const card=page.locator(".breditor-custom-block");
 await expect(card).toHaveAttribute("data-custom-state","opaque");
 await expect(card.locator(".breditor-custom-block-kind")).toHaveText("vendor/chart");
 await expect(card.locator(".breditor-custom-block-fallback")).toHaveText('<img src=x onerror="window.fired++">Sales\nby month');
 expect(await card.evaluate(element=>element.querySelectorAll("img,script,[onerror]").length)).toBe(0);
 // Editing text elsewhere keeps the block exactly.
 await page.evaluate(()=>{const t=window.t;t.editor.execute(t.select("tail",4));t.editor.focus();});
 await page.keyboard.type("!");
 await expect(page.locator('[data-rich-text="tail"]')).toHaveText("Tail!");
 expect(await page.evaluate(()=>window.t.children(window.t.core)[1])).toEqual(before);
 // Without a registry it cannot be edited or inserted, but it can be deleted in one Undo step.
 const refused=await page.evaluate(()=>{const t=window.t,out=[];
  for(const command of [{kind:"setCustomBlock",data:{block:"chart",attributes:{}}},{kind:"insertCustomBlock",data:{position:{parent:{kind:"document"},before:null},block:"new",kind:"vendor/chart",attributes:{}}}]){try{t.core.execute(command);out.push(false);}catch{out.push(true);}}
  t.core.setCustomBlockRegistry(t.registry);
  for(const command of [{kind:"setCustomBlock",data:{block:"chart",attributes:{}}},{kind:"insertCustomBlock",data:{position:{parent:{kind:"document"},before:null},block:"new",kind:"acme/callout",attributes:{tone:"warning"}}}]){try{t.core.execute(command);out.push(false);}catch{out.push(true);}}
  return out;});
 expect(refused).toEqual([true,true,true,true]);
 await page.evaluate(()=>{const t=window.t;t.editor.execute({kind:"setSelection",selection:{kind:"node",block:"chart"}});});
 await page.keyboard.press("Delete");
 expect(await page.evaluate(()=>window.t.children(window.t.core).map(n=>n.type))).toEqual(["breditor/paragraph","breditor/paragraph"]);
 await page.evaluate(()=>window.t.editor.execute({kind:"undo"}));
 expect(await page.evaluate(()=>window.t.children(window.t.core)[1])).toEqual(before);
 expect(await page.evaluate(()=>[window.fired,window.t.errors])).toEqual([0,[]]);
});

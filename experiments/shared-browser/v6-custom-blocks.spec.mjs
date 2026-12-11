import {test,expect} from "@playwright/test";
// Shared rich V6 custom blocks over two real Rust/Wasm writers (docs/RICH_LANGUAGE_V6.md slice 15): writer A's
// generated control publishes one insert_custom_block that both panes show; writer B, without the registry, keeps the
// block and shows its opaque card but cannot edit it; once B installs the registry its edit replaces the value as one
// register; deletion needs no registry; Undo is per writer.
const REGISTRY=JSON.stringify({format:"breditor/custom-block-registry",formatVersion:1,kinds:[{kind:"acme/callout",revision:2,label:"Callout",
 attributes:{tone:{type:"enum",values:["info","warning"],required:true,label:"Tone"},title:{type:"string",maxBytes:40,label:"Title"}},options:{}}],overrides:{}});
async function install(page){
 await page.evaluate(async registry=>{
  const shared=await import("/shared.js"),{createStandardRichInlinePresentationV1}=await import("/rich.js"),tools=window.sharedTools;
  const configuration={format:"breditor/shared-rich-profile",formatVersion:6,schema:{name:"example/shared-v6-custom-blocks",version:1},extensions:[]};
  const profile=shared.compileStandardRichSharedProfileV6(tools.wasm,configuration),descriptor=JSON.parse(profile.descriptor_json());
  const node=(type,id,runs)=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id},children:runs});
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[node("paragraph","lead",[{kind:"text",text:"Lead",formats:[]}]),node("paragraph","tail",[{kind:"text",text:"Tail",formats:[]}])]};
  const a=new shared.SharedRichEditor(profile.create(JSON.stringify({format:"breditor/document",formatVersion:2,schema:descriptor.schema,schemaFingerprint:descriptor.schemaFingerprint,root}),"101"));
  const b=new shared.SharedRichEditor(profile.join_frame("room","202",a.updateFrame())),errors=[];
  a.setCustomBlockRegistry(registry);
  const presentation=createStandardRichInlinePresentationV1(profile.inline_catalog_json(),undefined,a.linkPolicyVersion());
  const renderers={customBlocks:{"acme/callout":(value,target)=>{const p=document.createElement("p");p.className="callout";p.textContent=`${value.attributes.tone}: ${value.attributes.title??""}`;target.append(p);}}};
  const mount=(core,name,embeds)=>shared.mountSharedEditor(document.querySelector(`#${name}`),{core,inlinePresentation:presentation,toolbar:shared.createRichSharedToolbarV6(core,presentation,{embeds}),label:`Writer ${name}`,embeds,onError:error=>errors.push(String(error))});
  const da=mount(a,"a",renderers),db=mount(b,"b",{});
  const synchronize=async()=>{const x=a.updateFrame(),y=b.updateFrame();await Promise.all([a.receiveFrame(y),b.receiveFrame(x)]);if(a.documentJson()!==b.documentJson())throw Error("replicas differ");};
  const children=core=>JSON.parse(core.documentJson()).root.children;
  window.v6={a,b,da,db,errors,synchronize,children,registry};
 },REGISTRY);
}
test.beforeEach(async({page})=>{await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");await install(page);});

test("a registered writer inserts through the generated control; a peer without the registry keeps an opaque card",async({page})=>{
 expect(await page.evaluate(()=>[window.v6.a.supportsCustomBlocks(),window.v6.b.supportsCustomBlocks(),window.v6.a.customBlockManifest().length,window.v6.b.customBlockManifest().length])).toEqual([true,true,1,0]);
 await expect(page.locator('#b [data-shared-control^="custom-block:"]')).toHaveCount(0);
 await page.evaluate(()=>{const point={block:"lead",offset:"2",affinity:"after"};window.v6.a.select({kind:"text",anchor:point,focus:point});});
 await page.locator('#a [data-shared-control="custom-block:acme/callout"] summary').click();
 await page.locator('#a [data-shared-field="custom-block:acme/callout-tone"]').selectOption("warning");
 await page.locator('#a [data-shared-field="custom-block:acme/callout-title"]').fill("Heads up");
 await page.locator('#a [data-shared-field="custom-block:acme/callout-__fallback"]').fill("Warning: Heads up");
 await page.locator('#a [data-shared-action="custom-block:acme/callout"]').click();
 await page.evaluate(()=>window.v6.synchronize());
 const stored=await page.evaluate(()=>window.v6.children(window.v6.b).map(n=>[n.type,n.properties["breditor/custom-attributes"]??null,n.properties["breditor/custom-revision"]??null]));
 expect(stored).toEqual([["breditor/paragraph",null,null],["breditor/custom-block",'{"title":"Heads up","tone":"warning"}',2],["breditor/paragraph",null,null]]);
 await expect(page.locator("#a .breditor-custom-block .callout")).toHaveText("warning: Heads up");
 await expect(page.locator("#b .breditor-custom-block")).toHaveAttribute("data-custom-state","opaque");
 await expect(page.locator("#b .breditor-custom-block-fallback")).toHaveText("Warning: Heads up");
 // B cannot edit without the registry; after installing it, B's edit replaces the whole value for both panes.
 const id=await page.evaluate(()=>window.v6.children(window.v6.b)[1].properties["breditor/block-id"]);
 const refused=await page.evaluate(id=>{try{window.v6.b.setCustomBlock(id,{tone:"info"});return false;}catch{return true;}},id);
 expect(refused).toBe(true);
 await page.evaluate(async id=>{const t=window.v6;t.b.setCustomBlockRegistry(t.registry);t.b.setCustomBlock(id,{tone:"info",title:"Note"});await t.synchronize();},id);
 await expect(page.locator("#a .breditor-custom-block .callout")).toHaveText("info: Note");
 expect(await page.evaluate(()=>window.v6.children(window.v6.a)[1].properties["breditor/custom-fallback"]??null)).toBe(null);
 // Writer A's Undo removes only its insert.
 await page.evaluate(async()=>{const t=window.v6;t.a.undo();await t.synchronize();});
 expect(await page.evaluate(()=>window.v6.children(window.v6.b).map(n=>n.properties["breditor/block-id"]))).toEqual(["lead","tail"]);
 expect(await page.evaluate(()=>window.v6.errors)).toEqual([]);
});

test("deletion needs no registry and a peer's delete is one Undo step for that peer",async({page})=>{
 const id=await page.evaluate(async()=>{const t=window.v6;t.a.insertCustomBlock("callout",null,"tail","acme/callout",{tone:"info"},"Info");await t.synchronize();return "callout";});
 expect(await page.evaluate(()=>window.v6.children(window.v6.b).map(n=>n.type))).toEqual(["breditor/paragraph","breditor/custom-block","breditor/paragraph"]);
 await page.evaluate(async id=>{const t=window.v6;t.b.deleteCustomBlock(id,null);await t.synchronize();},id);
 expect(await page.evaluate(()=>window.v6.children(window.v6.a).map(n=>n.type))).toEqual(["breditor/paragraph","breditor/paragraph"]);
 await page.evaluate(async()=>{const t=window.v6;t.b.undo();await t.synchronize();});
 expect(await page.evaluate(()=>window.v6.children(window.v6.a)[1].properties["breditor/custom-fallback"])).toBe("Info");
 // A forged insert of an unregistered kind, or attributes outside the schema, is refused natively.
 const refused=await page.evaluate(()=>{const t=window.v6,out=[];
  for(const run of [()=>t.a.insertCustomBlock("x",null,null,"vendor/chart",{}),()=>t.a.insertCustomBlock("y",null,null,"acme/callout",{tone:"danger"}),()=>t.a.setCustomBlockRegistry("{}")]){try{run();out.push(false);}catch{out.push(true);}}
  return out;});
 expect(refused).toEqual([true,true,true]);
 expect(await page.evaluate(()=>window.v6.errors)).toEqual([]);
});

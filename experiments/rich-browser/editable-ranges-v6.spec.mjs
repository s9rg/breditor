import {test,expect} from "@playwright/test";
// Rich V6 inline editable exceptions over the actual Rust/Wasm owner (docs/RICH_LANGUAGE_V6.md slice 9): under a host
// policy naming a `breditor/editable-range`, typing replaces the placeholder inside a protected sentence, typing at the
// span's edge extends it inward, protected text refuses edits with nothing changed, the span is outlined while
// restricted, the policy JSON carries `ranges`, and V5 refuses the format and a policy with ranges.
test.beforeEach(async({page})=>{
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js");
  const bootstrap=(formatVersion,version)=>JSON.stringify({format:"breditor/profile-bootstrap",formatVersion,schema:{name:"example/editable-ranges",version},extensions:[]});
  const range={type:"breditor/editable-range",properties:{"breditor/range-id":"r1"}};
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[
   {kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"intro"},children:[{kind:"text",text:"Intro",formats:[]}]},
   {kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:[
    {kind:"text",text:"Dear ",formats:[]},{kind:"text",text:"name",formats:[range]},{kind:"text",text:", welcome.",formats:[]}]}]};
  const open=(profile,value=root)=>{const binding=profile.descriptor();return profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:value}));};
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,bootstrap(11,6)),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const core=open(profile),host=document.createElement("main"),errors=[];document.body.append(host);
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV6(core,presentation),onError:error=>errors.push(String(error))});
  // Hosts add the default restricted marking themselves.
  const style=document.createElement("style");style.textContent=api.richRestrictedEditingStyles;document.head.append(style);
  editor.setRestrictedEditing({editable:[],ranges:["r1"]});
  const select=(offset,end=offset)=>editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"p",offset:String(offset),affinity:"after"},focus:{block:"p",offset:String(end),affinity:"after"}}});
  const runs=()=>JSON.parse(core.documentJson()).root.children[1].children.map(r=>[r.text,r.formats.some(f=>f.type==="breditor/editable-range")]);
  window.t={api,bootstrap,open,profile,core,editor,host,errors,select,runs,root};
 });
});

test("V6 reports editable ranges; V5 refuses the format and a policy with ranges",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t,v5=t.api.compileStandardRichProfileV5(window.rich.wasm,t.bootstrap(10,5));
  try{let format=false,policy=false;try{t.open(v5);}catch{format=true;}
   const plain=t.open(v5,{...t.root,children:[t.root.children[0]]});try{plain.setRestrictedEditing({editable:[],ranges:["r1"]});}catch{policy=true;}plain.dispose();
   return {v6:[t.core.supportsEditableRanges(),t.profile.descriptor().editableRangeVersion,t.core.view().restricted],v5:[v5.descriptor().editableRangeVersion??null,format,policy]};}finally{v5.dispose();}});
 expect(result).toEqual({v6:[true,1,{editable:[],selectionEditable:false,ranges:["r1"]}],v5:[null,true,true]});
});

test("typing replaces the placeholder and extends the span inward; protected text refuses edits",async({page})=>{
 await expect(page.locator(".breditor-editable-range")).toHaveText("name");
 expect(await page.locator(".breditor-editable-range").evaluate(span=>getComputedStyle(span).outlineStyle)).toBe("dashed");
 await page.evaluate(()=>{window.t.select(5,9);window.t.editor.focus();});
 await page.keyboard.type("Ada");
 await page.evaluate(()=>window.t.select(8));
 await page.keyboard.type(" L.");
 expect(await page.evaluate(()=>window.t.runs())).toEqual([["Dear ",false],["Ada L.",true],[", welcome.",false]]);
 // Protected text: typing and deletion are refused, nothing changes.
 const before=await page.evaluate(()=>window.t.core.documentJson());
 await page.evaluate(()=>window.t.select(1));
 await page.keyboard.type("x");
 await page.evaluate(()=>window.t.select(3,7));
 await page.keyboard.press("Backspace");
 expect(await page.evaluate(()=>window.t.core.documentJson())).toBe(before);
 expect(await page.evaluate(()=>window.t.core.view().restricted.selectionEditable)).toBe(false);
});

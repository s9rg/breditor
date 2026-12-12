import {test,expect} from "@playwright/test";
// Rich V6 inline bookmarks over the actual Rust/Wasm owner (docs/RICH_LANGUAGE_V6.md slice 8): `setBookmarkAnchor`
// marks the selection, the first stretch renders the `bm-` id, the bookmark index lists the inline name, a rename
// rewrites the anchor and its links, a block bookmark's name is refused, and V5 refuses the format.
test.beforeEach(async({page})=>{
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js");
  const bootstrap=(formatVersion,version)=>JSON.stringify({format:"breditor/profile-bootstrap",formatVersion,schema:{name:"example/inline-bookmarks",version},extensions:[]});
  const link={type:"breditor-inline/link",properties:{"breditor-inline/href":"#world","breditor-inline/new-window":false}};
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[
   {kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"intro","breditor/bookmark":"intro"},children:[{kind:"text",text:"Intro",formats:[]}]},
   {kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:[{kind:"text",text:"Hello world",formats:[]}]},
   {kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"q"},children:[{kind:"text",text:"Go ",formats:[]},{kind:"text",text:"there",formats:[link]}]}]};
  const open=(profile,value=root)=>{const binding=profile.descriptor();return profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:value}));};
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,bootstrap(11,6)),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const core=open(profile),host=document.createElement("main"),errors=[];document.body.append(host);
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV6(core,presentation),onError:error=>errors.push(String(error))});
  const select=(offset,end)=>editor.execute({kind:"setSelection",selection:{kind:"text",anchor:{block:"p",offset:String(offset),affinity:"after"},focus:{block:"p",offset:String(end),affinity:"after"}}});
  const anchors=()=>JSON.parse(core.documentJson()).root.children[1].children.map(r=>[r.text,r.formats.find(f=>f.type==="breditor/bookmark-anchor")?.properties["breditor/name"]??null]);
  window.t={api,bootstrap,open,profile,core,editor,host,errors,select,anchors,root};
 });
});

test("V6 reports inline bookmarks; V5 refuses the format",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t,v5=t.api.compileStandardRichProfileV5(window.rich.wasm,t.bootstrap(10,5));
  const anchored={...t.root,children:[{...t.root.children[1],children:[{kind:"text",text:"x",formats:[{type:"breditor/bookmark-anchor",properties:{"breditor/name":"x"}}]}]}]};
  try{let refused=false;try{t.open(v5,anchored);}catch{refused=true;}
   return {v6:[t.core.supportsInlineBookmarks(),t.profile.descriptor().inlineBookmarkVersion],v5:[v5.descriptor().inlineBookmarkVersion??null,refused]};}finally{v5.dispose();}});
 expect(result).toEqual({v6:[true,1],v5:[null,true]});
});

test("marks the selection, renders the anchor id, renames with its links, and refuses a block bookmark's name",async({page})=>{
 await page.evaluate(()=>{window.t.select(6,11);window.t.editor.execute({kind:"setBookmarkAnchor",data:{name:"world"}});});
 expect(await page.evaluate(()=>window.t.anchors())).toEqual([["Hello ",null],["world","world"]]);
 await expect(page.locator('#bm-world')).toHaveText("world");
 await expect(page.locator('a[data-rich-internal-link="world"]')).not.toHaveAttribute("data-rich-link-broken");
 expect(await page.evaluate(()=>window.t.core.bookmarkIndex().inline)).toEqual(["world"]);
 await page.evaluate(()=>window.t.editor.execute({kind:"renameBookmark",data:{from:"world",to:"globe"}}));
 expect(await page.evaluate(()=>window.t.anchors())).toEqual([["Hello ",null],["world","globe"]]);
 expect(await page.evaluate(()=>window.t.core.documentJson())).toContain('"#globe"');
 const refused=await page.evaluate(()=>{window.t.select(0,5);try{window.t.editor.execute({kind:"setBookmarkAnchor",data:{name:"intro"}});return false;}catch{return true;}});
 expect(refused||await page.evaluate(()=>window.t.errors.length>0)).toBe(true);
 expect(await page.evaluate(()=>window.t.anchors())).toEqual([["Hello ",null],["world","globe"]]);
 await page.evaluate(()=>{window.t.select(6,11);window.t.editor.execute({kind:"setBookmarkAnchor",data:{name:null}});});
 expect(await page.evaluate(()=>window.t.anchors())).toEqual([["Hello world",null]]);
});

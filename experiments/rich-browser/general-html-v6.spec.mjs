import {test,expect} from "@playwright/test";
// Rich V6 General HTML Support over the actual Rust/Wasm owner (docs/RICH_LANGUAGE_V6.md slice 17): under a host
// allowlist the HTML element control wraps the selected blocks in one outlined HTML block (one Undo step), HTML
// attributes stores a canonical list on the selected block (only title/lang/translate reach the editing surface),
// the inline HTML element control wraps a range in a stack that typing at its end never extends, Remove clears
// each, and anything outside the allowlist (an empty one included) is refused natively with the policy code.
test.beforeEach(async({page})=>{
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js");
  const bootstrap=(formatVersion,version)=>JSON.stringify({format:"breditor/profile-bootstrap",formatVersion,schema:{name:"example/general-html",version},extensions:[]});
  const text=value=>value?[{kind:"text",text:value,formats:[]}]:[];
  const node=(type,id,children,extra={})=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...extra},children});
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[
   node("paragraph","lead",text("Lead")),node("paragraph","body",text("Body text")),node("paragraph","tail",text("Tail"))]};
  const open=profile=>{const binding=profile.descriptor();return profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root}));};
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,bootstrap(11,6)),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const core=open(profile);
  core.setGeneralHtmlPolicy({elements:["section","aside","abbr","span"],attributes:["class","title","data-*"]});
  const host=document.createElement("main"),errors=[];document.body.prepend(host);
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV6(core,presentation),onError:error=>errors.push(String(error))});
  const range=(block,from,to)=>({kind:"setSelection",selection:{kind:"text",anchor:{block,offset:String(from),affinity:"after"},focus:{block,offset:String(to),affinity:"after"}}});
  const doc=()=>JSON.parse(core.documentJson()).root;
  window.t={api,bootstrap,profile,core,editor,host,errors,range,doc};
 });
});

test("V6 reports General HTML with an empty default policy and V5 refuses it",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t,v5=t.api.compileStandardRichProfileV5(window.rich.wasm,t.bootstrap(10,5));
  try{const binding=v5.descriptor(),old=v5.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:{kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:[]}]}}));
   let refused=false;try{old.execute({kind:"setHtmlAttributes",data:{block:"p",attributes:'class="a"'}});}catch{refused=true;}
   const fresh=t.profile.createEditor(t.core.documentJson());
   const out={v6:[t.core.supportsGeneralHtml(),t.profile.descriptor().generalHtmlVersion,fresh.generalHtmlPolicy()],v5:[old.supportsGeneralHtml(),binding.generalHtmlVersion??null],refused};
   fresh.dispose();old.dispose();return out;}finally{v5.dispose();}});
 expect(result).toEqual({v6:[true,1,null],v5:[false,null],refused:true});
});

test("the HTML element control wraps the selected block in one outlined element; Remove unwraps it",async({page})=>{
 const depth=await page.evaluate(()=>{const t=window.t;t.editor.execute(t.range("body",0,4));return t.core.view().undoDepth;});
 await page.locator('[data-rich-control="html-block"] summary').click();
 await page.locator('[data-rich-field="html-block-name"]').selectOption("section");
 await page.locator('[data-rich-field="html-block-attributes"]').fill('title="Note" class=box');
 await page.locator('[data-rich-action="html-block"]').click();
 const block=page.locator("section.breditor-html-block");
 await expect(block).toHaveCount(1);
 await expect(block).toHaveAttribute("role","group");
 await expect(block).toHaveAttribute("aria-roledescription","HTML element section");
 await expect(block).toHaveAttribute("title","Note");
 // Behaviour-changing attributes never reach the editing surface.
 expect(await block.evaluate(element=>[...element.classList])).toEqual(["breditor-html-block"]);
 const stored=await page.evaluate(()=>({kinds:window.t.doc().children.map(n=>n.type),wrapper:window.t.doc().children[1],depth:window.t.core.view().undoDepth}));
 expect(stored.kinds).toEqual(["breditor/paragraph","breditor/html-block","breditor/paragraph"]);
 expect(stored.wrapper.properties).toMatchObject({"breditor/html-name":"section","breditor/html-attributes":'class="box" title="Note"'});
 expect(stored.wrapper.children.map(n=>n.properties["breditor/block-id"])).toEqual(["body"]);
 expect(stored.depth).toBe(depth+1);
 await page.evaluate(()=>window.t.editor.execute(window.t.range("body",1,1)));
 await page.locator('[data-rich-control="unwrap-html-block"] button, button[data-rich-control="unwrap-html-block"]').first().click();
 await expect(block).toHaveCount(0);
 expect(await page.evaluate(()=>window.t.doc().children.map(n=>n.properties["breditor/block-id"]))).toEqual(["lead","body","tail"]);
 await page.evaluate(()=>window.t.editor.execute({kind:"undo"}));
 await expect(block).toHaveCount(1);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("HTML attributes are canonical on the block, and an inline element stack is not extended by typing",async({page})=>{
 const depth=await page.evaluate(()=>{const t=window.t;t.editor.execute({kind:"setHtmlAttributes",data:{block:"lead",attributes:'class="intro" title="Hello"'}});return t.core.view().undoDepth;});
 const lead=page.locator('[data-rich-text="lead"]');
 await expect(lead).toHaveAttribute("title","Hello");
 expect(await lead.getAttribute("class")??"").not.toContain("intro");
 await page.evaluate(()=>{const t=window.t;t.editor.execute(t.range("body",0,4));});
 await page.locator('[data-rich-control="html-inline"] summary').click();
 await page.locator('[data-rich-field="html-inline-name"]').selectOption("abbr");
 await page.locator('[data-rich-field="html-inline-attributes"]').fill('title="Body text"');
 await page.locator('[data-rich-action="html-inline"]').click();
 const abbr=page.locator('[data-rich-text="body"] abbr.breditor-html-inline');
 await expect(abbr).toHaveText("Body");
 await expect(abbr).toHaveAttribute("title","Body text");
 expect(await page.evaluate(()=>window.t.core.view().undoDepth)).toBe(depth+1);
 // Typing at the element's end stays outside it.
 await page.evaluate(()=>{const t=window.t;t.editor.execute(t.range("body",4,4));t.editor.focus();});
 await page.keyboard.type("X");
 await expect(abbr).toHaveText("Body");
 const runs=await page.evaluate(()=>window.t.doc().children[1].children.map(r=>[r.text,r.formats.find(f=>f.type==="breditor/html-inline")?.properties["breditor/html-stack"]??null]));
 expect(runs).toEqual([["Body",'<abbr title="Body text">'],["X text",null]]);
 await page.evaluate(()=>{const t=window.t;t.editor.execute(t.range("body",0,4));});
 await page.locator('[data-rich-control="remove-html-inline"] button, button[data-rich-control="remove-html-inline"]').first().click();
 await expect(abbr).toHaveCount(0);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("names outside the host allowlist and an empty policy are refused natively",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t,before=t.core.documentJson(),codes=[];
  const attempt=command=>{try{t.core.execute(command);codes.push("ok");}catch(error){codes.push(String(error?.code??error));}};
  attempt({kind:"wrapHtmlBlock",data:{first:"lead",last:"lead",wrapper:"w1",name:"div",attributes:null}});
  attempt({kind:"setHtmlAttributes",data:{block:"lead",attributes:'id="x"'}});
  attempt({kind:"setHtmlAttributes",data:{block:"lead",attributes:'onclick="x"'}});
  t.editor.execute(t.range("body",0,2));attempt({kind:"setHtmlInline",data:{stack:"<kbd>"}});
  t.core.setGeneralHtmlPolicy(null);
  attempt({kind:"wrapHtmlBlock",data:{first:"lead",last:"lead",wrapper:"w2",name:"section",attributes:null}});
  let invalid=false;try{t.core.setGeneralHtmlPolicy({elements:["script"],attributes:[]});}catch{invalid=true;}
  return {codes,same:t.core.documentJson()===before,invalid,policy:t.core.generalHtmlPolicy()};});
 expect(result.same).toBe(true);
 expect(result.invalid).toBe(true);
 expect(result.policy).toBeNull();
 expect(result.codes.every(code=>code!=="ok")).toBe(true);
 expect(result.codes.filter(code=>code==="breditor_rich.general_html_policy").length).toBeGreaterThanOrEqual(4);
});

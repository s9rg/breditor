import {test,expect} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
// Rich V6 table and cell presentation over the actual Rust/Wasm owner (docs/RICH_LANGUAGE_V6.md slice 4): the
// Cell and Table controls set closed tokens over native coverage in one Undo step each, the presentation lays out
// through the scoped stylesheet (no inline style), inserted rows copy their neighbour, checkpoints restore exactly,
// HTML round trips, and V5 refuses the commands.
let interchange="";
test.beforeAll(async()=>{
 const bundle=await rolldown({input:fileURLToPath(new URL("../../packages/breditor-interchange/src/index.ts",import.meta.url)),platform:"browser",logLevel:"silent"});
 interchange=(await bundle.generate({format:"esm"})).output[0].code;await bundle.close();
});
test.beforeEach(async({page})=>{
 await page.route("**/interchange.js",route=>route.fulfill({status:200,contentType:"text/javascript; charset=utf-8",body:interchange}));
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready",{timeout:20_000});
 await page.evaluate(async()=>{
  const api=await import("/rich.js"),{createRichInterchange}=await import("/interchange.js");
  const bootstrap=(formatVersion,version)=>JSON.stringify({format:"breditor/profile-bootstrap",formatVersion,schema:{name:"example/table-presentation",version},extensions:[]});
  const paragraph=(id,text)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:text?[{kind:"text",text,formats:[]}]:[]});
  const cell=(r,c)=>({kind:"element",type:"breditor/table-cell",entityId:null,properties:{"breditor/block-id":`cell-${r}-${c}`,"breditor/column-id":c,"breditor/header":false},children:[paragraph(`p-${r}-${c}`,`${r}${c}`)]});
  const row=r=>({kind:"element",type:"breditor/table-row",entityId:null,properties:{"breditor/block-id":`row-${r}`,"breditor/row-id":r},children:["a","b"].map(c=>cell(r,c))});
  const root=()=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[paragraph("p","Before"),
   {kind:"element",type:"breditor/table",entityId:null,properties:{"breditor/block-id":"tbl","breditor/table-id":"t","breditor/columns":[{id:"a",width:120},{id:"b",width:120}],"breditor/merges":[],"breditor/retracted-merges":[]},children:[row("r1"),row("r2"),paragraph("cap","Legend")]},paragraph("q","After")]});
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const open=profile=>{const binding=profile.descriptor();return profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(root())}));};
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,bootstrap(11,6)),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const core=open(profile),host=document.createElement("main"),errors=[];document.body.append(host);
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV6(core,presentation),onError:error=>errors.push(String(error))});
  const grid=(r0,c0,r1,c1)=>({kind:"setSelection",selection:{kind:"grid",anchor:{table:"t",row:r0,column:c0},focus:{table:"t",row:r1,column:c1}}});
  const caret=block=>({kind:"setSelection",selection:{kind:"text",anchor:{block,offset:"0",affinity:"after"},focus:{block,offset:"0",affinity:"after"}}});
  const look=()=>{const table=JSON.parse(core.documentJson()).root.children[1],pick=props=>Object.fromEntries(Object.entries(props).filter(([k])=>/cell-|table-(border|background|width)|caption-side/.test(k)).map(([k,v])=>[k.slice(9),v]));
   return {table:pick(table.properties),cells:table.children.filter(n=>n.type==="breditor/table-row").map(r=>r.children.map(c=>pick(c.properties)))};};
  window.t={api,bootstrap,open,profile,core,editor,host,errors,grid,caret,look,createRichInterchange};
 });
});

test("V6 reports table presentation and V5 refuses it",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t,v5=t.api.compileStandardRichProfileV5(window.rich.wasm,t.bootstrap(10,5));
  try{const old=t.open(v5),before=old.checkpointJson();let refused=false;
   try{old.execute(t.caret("p-r1-a"));old.execute({kind:"setTablePresentation",data:{border:"strong"}});}catch{refused=true;}
   const out={v6:[t.core.supportsTablePresentation(),t.profile.descriptor().tablePresentationVersion],v5:[old.supportsTablePresentation(),v5.descriptor().tablePresentationVersion??null],refused,unchanged:JSON.parse(old.checkpointJson()).document===JSON.parse(before).document};old.dispose();return out;}finally{v5.dispose();}});
 expect(result).toEqual({v6:[true,1],v5:[false,null],refused:true,unchanged:true});
});

test("the Cell control sets a column's fill and alignment in one Undo step and lays out through the stylesheet",async({page})=>{
 const depth=await page.evaluate(()=>{const t=window.t;t.editor.execute(t.grid("r1","a","r2","a"));return t.core.view().undoDepth;});
 const control=page.locator('[data-rich-control="cell-presentation"]');
 await control.locator("summary").click();
 await page.locator('[data-rich-field="cell-presentation-fill"]').selectOption("blue");
 await page.locator('[data-rich-field="cell-presentation-verticalAlign"]').selectOption("bottom");
 await page.locator('[data-rich-action="cell-presentation"]').click();
 await expect.poll(()=>page.evaluate(()=>window.t.look().cells)).toEqual([[{"cell-vertical-align":3,"cell-fill":6},{}],[{"cell-vertical-align":3,"cell-fill":6},{}]]);
 expect(await page.evaluate(()=>window.t.core.view().undoDepth)).toBe(depth+1);
 const first=page.locator('td[data-rich-cell][data-rich-cell-fill="blue"]').first();
 await expect(first).toHaveAttribute("data-rich-cell-valign","bottom");
 const styled=await first.evaluate(td=>({fill:getComputedStyle(td).backgroundColor,align:getComputedStyle(td).verticalAlign,inline:td.getAttribute("style")??""}));
 expect(styled.align).toBe("bottom");expect(styled.fill).not.toBe("rgba(0, 0, 0, 0)");expect(styled.inline).not.toContain("background");
 // An inserted row copies its neighbour's cell presentation.
 await page.evaluate(()=>{const t=window.t;const draft=c=>({block:`cell-r3-${c}`,column:c,header:false,body:[{kind:"paragraph",block:`p-r3-${c}`,text:"",formatsJson:"[]"}]});
  t.editor.execute(t.caret("p-r2-a"));t.editor.execute({kind:"insertTableRow",data:{table:"t",before:null,row:{block:"row-r3",id:"r3",cells:["a","b"].map(draft)}}});});
 expect((await page.evaluate(()=>window.t.look().cells)).at(-1)).toEqual([{"cell-vertical-align":3,"cell-fill":6},{}]);
 // Checkpoint restore is exact; Undo removes the row, then the presentation.
 const exact=await page.evaluate(()=>{const t=window.t,copy=t.profile.restoreEditor(t.core.checkpointJson());const same=copy.documentJson()===t.core.documentJson();copy.dispose();return same;});
 expect(exact).toBe(true);
 await page.evaluate(()=>{window.t.editor.execute({kind:"undo"});window.t.editor.execute({kind:"undo"});});
 expect(await page.evaluate(()=>window.t.look().cells)).toEqual([[{},{}],[{},{}]]);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("the Table command moves the caption above and full width; HTML round trips",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t;t.editor.execute(t.caret("p-r1-b"));
  t.editor.execute({kind:"setTablePresentation",data:{captionSide:"top",width:"full",border:"light"}});
  const caption=getComputedStyle(t.host.querySelector("caption")).captionSide,width=t.host.querySelector("table").getAttribute("data-rich-table-width");
  const adapter=t.createRichInterchange(t.core),whole=t.profile.createDocumentEditor(t.core.documentJson());whole.selectDocument();
  const exported=adapter.exportHtml(whole.copyDocument().structuredJson);whole.dispose();const back=exported.ok?adapter.importHtml(exported.value):null;
  const table=back?.ok?JSON.parse(back.value.structuredJson).document.root.children.find(n=>n.type==="breditor/table"):null;
  return {look:t.look().table,caption,width,html:exported.ok?exported.value:exported.error,back:table?[table.properties["breditor/caption-side"],table.properties["breditor/table-width"],table.properties["breditor/table-border"]]:null,errors:t.errors};});
 expect(result.look).toEqual({"caption-side":1,"table-border":2,"table-width":2});
 expect(result.caption).toBe("top");expect(result.width).toBe("full");
 expect(result.html).toContain('<table style="border:1px solid #c8ccd0;width:100%"><caption style="caption-side:top">');
 expect(result.back).toEqual([1,2,2]);
 expect(result.errors).toEqual([]);
});

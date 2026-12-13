import {test,expect} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
// Rich V6 layout and nested tables over the actual Rust/Wasm owner (docs/RICH_LANGUAGE_V6.md slice 5): the Table
// role control marks a table as a layout table in one Undo step (header cells become data cells), the table renders
// role="presentation", Insert table nests a table inside a cell (and no deeper), the nested table edits and exports to
// HTML inside its cell, checkpoints restore exactly, and V5 refuses both.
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
  const bootstrap=(formatVersion,version)=>JSON.stringify({format:"breditor/profile-bootstrap",formatVersion,schema:{name:"example/layout-tables",version},extensions:[]});
  const paragraph=(id,text)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:text?[{kind:"text",text,formats:[]}]:[]});
  const cell=(r,c)=>({kind:"element",type:"breditor/table-cell",entityId:null,properties:{"breditor/block-id":`cell-${r}-${c}`,"breditor/column-id":c,"breditor/header":r==="r1"},children:[paragraph(`p-${r}-${c}`,`${r}${c}`)]});
  const row=r=>({kind:"element",type:"breditor/table-row",entityId:null,properties:{"breditor/block-id":`row-${r}`,"breditor/row-id":r},children:["a","b"].map(c=>cell(r,c))});
  const root=()=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[paragraph("p","Before"),
   {kind:"element",type:"breditor/table",entityId:null,properties:{"breditor/block-id":"tbl","breditor/table-id":"t","breditor/columns":[{id:"a",width:160},{id:"b",width:160}],"breditor/merges":[],"breditor/retracted-merges":[]},children:[row("r1"),row("r2")]},paragraph("q","After")]});
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const open=profile=>{const binding=profile.descriptor();return profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(root())}));};
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,bootstrap(11,6)),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const core=open(profile),host=document.createElement("main"),errors=[];document.body.append(host);
  const editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV6(core,presentation),onError:error=>errors.push(String(error))});
  const caret=block=>({kind:"setSelection",selection:{kind:"text",anchor:{block,offset:"0",affinity:"after"},focus:{block,offset:"0",affinity:"after"}}});
  const outer=()=>JSON.parse(core.documentJson()).root.children[1];
  const tables=node=>[...(node.type==="breditor/table"?[node]:[]),...(node.children??[]).flatMap(tables)];
  window.t={api,bootstrap,open,profile,core,editor,host,errors,caret,outer,tables,createRichInterchange};
 });
});

test("V6 reports layout tables and V5 refuses the role",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t,v5=t.api.compileStandardRichProfileV5(window.rich.wasm,t.bootstrap(10,5));
  try{const old=t.open(v5),before=old.checkpointJson();let refused=false;
   try{old.execute(t.caret("p-r1-a"));old.execute({kind:"setTableRole",data:{role:"layout"}});}catch{refused=true;}
   const out={v6:[t.core.supportsLayoutTables(),t.profile.descriptor().layoutTablesVersion],v5:[old.supportsLayoutTables(),v5.descriptor().layoutTablesVersion??null],refused,unchanged:JSON.parse(old.checkpointJson()).document===JSON.parse(before).document};old.dispose();return out;}finally{v5.dispose();}});
 expect(result).toEqual({v6:[true,1],v5:[false,null],refused:true,unchanged:true});
});

test("the Table role control makes a layout table in one Undo step",async({page})=>{
 const depth=await page.evaluate(()=>{const t=window.t;t.editor.execute(t.caret("p-r2-b"));return [t.core.view().undoDepth,t.core.tableRoleState()];});
 expect(depth[1]).toBe("data");
 await page.locator('[data-rich-control="table-role"] summary').click();
 await page.locator('[data-rich-field="table-role-role"]').selectOption("layout");
 await page.locator('[data-rich-action="table-role"]').click();
 await expect.poll(()=>page.evaluate(()=>window.t.outer().properties["breditor/table-role"])).toBe(2);
 const state=await page.evaluate(()=>{const t=window.t,o=t.outer();return {undo:t.core.view().undoDepth,role:t.core.tableRoleState(),headers:o.children.flatMap(r=>r.children.map(c=>c.properties["breditor/header"]))};});
 expect(state).toEqual({undo:depth[0]+1,role:"layout",headers:[false,false,false,false]});
 const table=page.locator('table[data-rich-table="t"]');
 await expect(table).toHaveAttribute("role","presentation");
 expect(await page.locator('table[data-rich-table="t"] th').count()).toBe(0);
 const exact=await page.evaluate(()=>{const t=window.t,copy=t.profile.restoreEditor(t.core.checkpointJson());const same=copy.documentJson()===t.core.documentJson();copy.dispose();return same;});
 expect(exact).toBe(true);
 await page.evaluate(()=>window.t.editor.execute({kind:"undo"}));
 expect(await page.evaluate(()=>[window.t.outer().properties["breditor/table-role"]??null,window.t.outer().children[0].children[0].properties["breditor/header"]])).toEqual([null,true]);
 await expect(table).not.toHaveAttribute("role","presentation");
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("Insert table nests a table inside a cell, no deeper, and HTML keeps it inside its cell",async({page})=>{
 await page.evaluate(()=>{const t=window.t;t.editor.execute(t.caret("p-r2-a"));});
 const insert=page.locator('[data-rich-action="table"]');
 await expect(insert).toBeEnabled();
 await insert.click();
 await expect.poll(()=>page.evaluate(()=>window.t.tables(JSON.parse(window.t.core.documentJson()).root).length)).toBe(2);
 const inner=await page.evaluate(()=>{const t=window.t,all=t.tables(JSON.parse(t.core.documentJson()).root),nested=all[1],id=nested.properties["breditor/table-id"];
  const cellText=nested.children[0].children[0].children[0].properties["breditor/block-id"];
  return {id,cellText,nextColumn:nested.properties["breditor/columns"][1].id,outerCell:t.host.querySelector(`table[data-rich-table="${id}"]`)?.parentElement?.closest("td")?.closest("table")?.dataset.richTable};});
 expect(inner.outerCell).toBe("t");
 const grid=page.locator(`table[data-rich-table="${inner.id}"]`);
 await grid.locator("[data-select-cell]").first().click();
 await page.keyboard.press("Tab");
 await expect.poll(()=>page.evaluate(()=>window.t.core.view().selection?.focus)).toMatchObject({table:inner.id,column:inner.nextColumn});
 // Typing in the nested table edits it; Insert table is disabled there (a third level is refused).
 await page.evaluate(id=>{const t=window.t;t.editor.execute(t.caret(id));t.editor.execute({kind:"insertPlainText",text:"Deep"});},inner.cellText);
 await expect(insert).toBeDisabled();
 const history=await page.evaluate(()=>{const t=window.t,edited=t.core.documentJson();
  t.editor.execute({kind:"undo"});const undone=t.core.documentJson();t.editor.execute({kind:"redo"});
  const restored=t.profile.restoreEditor(t.core.checkpointJson());
  try{return {retainedTable:t.tables(JSON.parse(undone).root).length,removedEdit:!undone.includes("Deep"),redone:t.core.documentJson()===edited,restored:restored.documentJson()===edited};}
  finally{restored.dispose();}});
 expect(history).toEqual({retainedTable:2,removedEdit:true,redone:true,restored:true});
 const html=await page.evaluate(()=>{const t=window.t,adapter=t.createRichInterchange(t.core),whole=t.profile.createDocumentEditor(t.core.documentJson());whole.selectDocument();
  const exported=adapter.exportHtml(whole.copyDocument().structuredJson);whole.dispose();
  const back=exported.ok?adapter.importHtml(exported.value):null;
  return {html:exported.ok?exported.value:exported.error,tables:back?.ok?t.tables(JSON.parse(back.value.structuredJson).document.root).length:back?.error};});
 expect(html.html).toMatch(/<td><p[^>]*>r2a<\/p><table>.*Deep.*<\/table><\/td>/su);
 expect(html.tables).toBe(2);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

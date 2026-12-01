import {test,expect} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
// Rich V4 cell alignment over the actual Rust/Wasm owner (docs/RICH_TABLES.md "Cell alignment and fill"):
// horizontal alignment is block-align on every text block of the selected cells; vertical alignment
// and fills have no V4 field, so HTML import reports them and V4 admission refuses them.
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
  const bootstrap=JSON.stringify({format:"breditor/profile-bootstrap",formatVersion:9,schema:{name:"example/cells",version:4},extensions:[]});
  const paragraph=(id,text)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:text?[{kind:"text",text,formats:[]}]:[]});
  const cell=(r,c,extra={})=>({kind:"element",type:"breditor/table-cell",entityId:null,properties:{"breditor/block-id":`cell-${r}-${c}`,"breditor/column-id":c,"breditor/header":false,...extra},children:[paragraph(`p-${r}-${c}`,`${r}${c}`)]});
  const row=(r,extra)=>({kind:"element",type:"breditor/table-row",entityId:null,properties:{"breditor/block-id":`row-${r}`,"breditor/row-id":r},children:["a","b","c"].map(c=>cell(r,c,r==="r1"&&c==="b"?extra:{}))});
  const root=extra=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[paragraph("p","Before"),{kind:"element",type:"breditor/table",entityId:null,properties:{"breditor/block-id":"tbl","breditor/table-id":"t","breditor/columns":["a","b","c"].map(id=>({id,width:140})),"breditor/merges":[],"breditor/retracted-merges":[]},children:[row("r1",extra),row("r2",{})]}]});
  const canonical=value=>Array.isArray(value)?value.map(canonical):value!==null&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const profile=api.compileStandardRichProfileV4(window.rich.wasm,bootstrap),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson());
  const open=(extra={})=>{const binding=profile.descriptor();return profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(root(extra))}));};
  const host=document.createElement("main"),errors=[];document.body.append(host);
  const core=open(),editor=api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV4(core,presentation),onError:error=>errors.push(String(error))});
  const align=()=>{const out={};const walk=n=>{if(n.type==="breditor/paragraph")out[n.properties["breditor/block-id"]]=n.properties["breditor/block-align"]??null;for(const c of n.children??[])if(c.kind==="element")walk(c);};walk(JSON.parse(core.documentJson()).root);return out;};
  const grid=(r0,c0,r1,c1)=>({kind:"setSelection",selection:{kind:"grid",anchor:{table:"t",row:r0,column:c0},focus:{table:"t",row:r1,column:c1}}});
  window.dt={api,core,editor,host,errors,open,align,grid,createRichInterchange};
 });
});
const none={p:null,"p-r1-a":null,"p-r1-b":null,"p-r1-c":null,"p-r2-a":null,"p-r2-b":null,"p-r2-c":null};

test("a multi-cell grid selection aligns every selected cell with the shortcut, one Undo step each",async({page})=>{
 const before=await page.evaluate(()=>{const t=window.dt;t.editor.execute(t.grid("r1","b","r2","c"));t.editor.surface.focus();return t.core.documentJson();});
 await expect(page.locator("[data-selected]")).toHaveCount(4);
 await page.keyboard.press("ControlOrMeta+Shift+E");
 const centered={...none,"p-r1-b":2,"p-r1-c":2,"p-r2-b":2,"p-r2-c":2};
 expect(await page.evaluate(()=>window.dt.align())).toEqual(centered);
 // Presentation through CSSOM on the rendered cell paragraphs only.
 const computed=()=>page.evaluate(()=>Object.fromEntries(["p-r1-a","p-r1-b","p-r2-c"].map(id=>[id,getComputedStyle(window.dt.host.querySelector(`[data-rich-text="${id}"]`)).textAlign])));
 expect(await computed()).toEqual({"p-r1-a":"start","p-r1-b":"center","p-r2-c":"center"});
 const result=await page.evaluate(()=>{const t=window.dt,depth=[t.core.view().undoDepth];
  // The command form of the same intent; the selection stays the grid.
  t.editor.execute({kind:"changeSelectionLayout",data:{alignment:"right"}});depth.push(t.core.view().undoDepth);
  const right=t.align(),selection=t.core.view().selection;
  t.editor.execute({kind:"undo"});const back=t.align();t.editor.execute({kind:"undo"});
  return {depth,right,selection,back,original:t.core.view().undoDepth,errors:t.errors};});
 expect(result).toEqual({depth:[1,2],right:{...none,"p-r1-b":6,"p-r1-c":6,"p-r2-b":6,"p-r2-c":6},selection:{kind:"grid",anchor:{table:"t",row:"r1",column:"b"},focus:{table:"t",row:"r2",column:"c"}},back:centered,original:0,errors:[]});
 expect(await page.evaluate(()=>window.dt.core.documentJson())).toBe(before);
 expect(await computed()).toEqual({"p-r1-a":"start","p-r1-b":"start","p-r2-c":"start"});
});

test("V4 refuses a cell vertical alignment or fill; HTML import keeps alignment and reports the rest",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.dt,refused=[];
  for(const [key,value] of [["breditor/cell-vertical-align",2],["breditor/cell-fill",1],["breditor/block-align",2],["breditor/background-color",0xd9ead3]]){
   try{t.open({[key]:value}).dispose();refused.push(false);}catch{refused.push(true);}
  }
  const adapter=t.createRichInterchange(t.core),before=t.core.checkpointJson();
  const imported=adapter.importHtml('<table><tr><td style="text-align:center;vertical-align:bottom;background-color:#d9ead3">A</td><td align="right" valign="top">B</td></tr></table>');
  const root=JSON.parse(imported.value.structuredJson).document.root,cells=root.children[0].children[0].children;
  const exported=adapter.exportHtml(imported.value.structuredJson),back=adapter.importHtml(exported.value);
  return {refused,losses:imported.losses,align:cells.map(c=>c.children[0].properties["breditor/block-align"]),
   highlight:cells[0].children[0].children[0].formats.map(f=>f.type),
   td:[...exported.value.matchAll(/<td[^>]*>/g)].map(m=>m[0]),backLosses:back.losses,unchanged:t.core.checkpointJson()===before};});
 expect(result).toEqual({refused:[true,true,true,true],losses:[{code:"table-cell-style",count:2,effect:"loss"}],align:[2,6],
  highlight:["breditor-inline/background-color"],td:['<td style="text-align:center">','<td style="text-align:right">'],backLosses:[],unchanged:true});
});

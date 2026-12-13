import {test,expect} from "@playwright/test";
import {fileURLToPath} from "node:url";
import {rolldown} from "rolldown";
import {axeForSingleDocument} from "./axe-single-document.mjs";
// Exercise native admission, editing and exact recovery through the local Rust/Wasm owner.
const BOARD={kind:"element",type:"breditor/whiteboard",entityId:null,properties:{"breditor/block-id":"wb","breditor/board-height":360,"breditor/title":"Release plan"},children:[
 {kind:"element",type:"breditor/whiteboard-object",entityId:null,properties:{"breditor/block-id":"o-a","breditor/geometry":[0,0,160,120,0],"breditor/object-id":"idea","breditor/object-kind":"sticky","breditor/z":"h"},children:[{kind:"text",text:"Idea",formats:[]}]},
 {kind:"element",type:"breditor/whiteboard-object",entityId:null,properties:{"breditor/block-id":"o-b","breditor/geometry":[300,0,120,80,0],"breditor/object-id":"plan","breditor/object-kind":"shape","breditor/shape":"ellipse","breditor/z":"i"},children:[{kind:"text",text:"Plan",formats:[]}]},
 {kind:"element",type:"breditor/whiteboard-object",entityId:null,properties:{"breditor/arrow-end":{anchor:"left",object:"plan",x:300,y:40},"breditor/arrow-start":{anchor:"right",object:"idea",x:160,y:60},"breditor/block-id":"o-c","breditor/object-id":"link","breditor/object-kind":"arrow","breditor/z":"j"},children:[]},
]};
test.beforeEach(async({page})=>{
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async board=>{
  const api=await import("/rich.js");
  const bootstrap=(formatVersion,version)=>JSON.stringify({format:"breditor/profile-bootstrap",formatVersion,schema:{name:"example/whiteboards",version},extensions:[]});
  const paragraph=(id,text)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:[{kind:"text",text,formats:[]}]});
  const root=children=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children});
  const open=(profile,children)=>{const binding=profile.descriptor();return profile.createEditor(JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:root(children)}));};
  const profile=api.compileStandardRichProfileV6(window.rich.wasm,bootstrap(11,6)),presentation=api.createStandardRichInlinePresentationV1(profile.inlineCatalogJson(),undefined,2);
  const errors=[];
  const mount=core=>{const host=document.createElement("main");document.body.prepend(host);return api.mountRichEditor(host,{core,inlinePresentation:presentation,toolbar:api.createRichToolbarV6(core,presentation),onError:error=>errors.push(String(error))});};
  window.t={api,bootstrap,open,profile,mount,paragraph,board,errors};
 },BOARD);
});

test("V6 admits a board and reports whiteboardVersion; V5 refuses the document",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t,v5=t.api.compileStandardRichProfileV5(window.rich.wasm,t.bootstrap(10,5));
  try{
   const core=t.open(t.profile,[t.paragraph("lead","Lead"),t.board]);const stored=JSON.parse(core.documentJson()).root.children[1];core.dispose();
   let refused=false;try{t.open(v5,[t.board]).dispose();}catch{refused=true;}
   // A board outside the law (a duplicate object id) never reaches the document.
   const twice={...t.board,children:[t.board.children[0],{...t.board.children[0],properties:{...t.board.children[0].properties,"breditor/block-id":"o-z"}}]};
   let law=false;try{t.open(t.profile,[twice]).dispose();}catch{law=true;}
   return {version:[t.profile.descriptor().whiteboardVersion,v5.descriptor().whiteboardVersion??null],objects:stored.children.length,refused,law};
  }finally{v5.dispose();}});
 expect(result).toEqual({version:[1,null],objects:3,refused:true,law:true});
});

test("the live editor shows a node-selectable figure; deleting it is one Undo step that restores it exactly",async({page})=>{
 const before=await page.evaluate(()=>{const t=window.t;t.core=t.open(t.profile,[t.paragraph("lead","Lead"),t.board,t.paragraph("tail","Tail")]);t.core.setReadOnly(true);t.editor=t.mount(t.core);
  return {json:t.core.documentJson(),depth:t.core.view().undoDepth};});
 const figure=page.locator('figure.breditor-whiteboard[data-rich-block="wb"]');
 await expect(figure).toHaveAttribute("contenteditable","false");
 await expect(figure.locator("figcaption")).toHaveText("Release plan");
 await expect(figure.locator("svg g[data-breditor-object]")).toHaveCount(3);
 await expect(figure.locator("svg title")).toHaveText("Release plan");
 await expect(figure.locator("svg desc")).toHaveText("Sticky note, yellow: Idea\nShape (ellipse), blue: Plan\nArrow from Idea to Plan");
 // No script, foreign object, link or event attribute is ever written into the drawing.
 expect(await figure.evaluate(f=>[...f.querySelectorAll("*")].some(e=>["script","foreignObject","a"].includes(e.localName)||[...e.attributes].some(a=>/^on|href$/i.test(a.name))))).toBe(false);
 await expect(figure.locator(".breditor-whiteboard-frame")).toHaveCount(0);
 await page.evaluate(()=>window.t.editor.setReadOnly(false));
 await figure.locator("figcaption").click();
 expect(await page.evaluate(()=>window.t.core.view().selection)).toMatchObject({kind:"node",block:"wb"});
 await page.keyboard.press("Delete");
 expect(await page.evaluate(()=>JSON.parse(window.t.core.documentJson()).root.children.map(n=>n.type))).toEqual(["breditor/paragraph","breditor/paragraph"]);
 await expect(figure).toHaveCount(0);
 expect(await page.evaluate(()=>window.t.core.view().undoDepth)).toBe(before.depth+1);
 await page.evaluate(()=>window.t.editor.execute({kind:"undo"}));
 expect(await page.evaluate(()=>window.t.core.documentJson())).toBe(before.json);
 await expect(figure.locator("svg g[data-breditor-object]")).toHaveCount(3);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("V6 commands move attachments atomically, refuse invalid batches and restore exact history",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t;const core=t.open(t.profile,[t.paragraph("lead","Lead")]);
  try{
   const v5=t.api.compileStandardRichProfileV5(window.rich.wasm,t.bootstrap(10,5)),older=t.open(v5,[t.paragraph("lead","Lead")]);
   const insert={kind:"insertWhiteboard",data:{position:{parent:{kind:"document"},before:null},block:"wb",title:"New",height:480}};
   let refusedOlder=false;
   try{older.execute(insert);}catch{refusedOlder=true;}finally{older.dispose();v5.dispose();}
   core.execute(insert);
   const [sticky,,arrow]=t.board.children.map(child=>{
    const fields=Object.fromEntries(Object.entries(child.properties).map(([key,value])=>[key.slice(9),value]));
    const {"object-id":id,"object-kind":kind,...rest}=fields;
    return {id,kind,fields:rest,text:child.children.map(text=>text.text).join("")};
   });
   arrow.fields["arrow-end"]={x:400,y:50};
   core.execute({kind:"addWhiteboardObjects",data:{block:"wb",objects:[sticky,arrow]}});
   const revision=core.view().revision,initial=core.documentJson();
   core.execute({kind:"updateWhiteboardObjects",data:{block:"wb",patches:[{object:"idea",fields:{geometry:[32,48,160,120,0]}}]}});
   const moved=core.documentJson(),start=json=>JSON.parse(json).root.children[1].children.at(-1).properties["breditor/arrow-start"];
   const checkpoint=core.checkpointJson();
   const refusals=[
    ()=>core.execute({kind:"updateWhiteboardObjects",data:{block:"wb",patches:[{object:"idea",fields:{geometry:[99,48,160,120,0]}},{object:"unknown",fields:{color:"blue"}}]}}),
    ()=>core.execute({kind:"updateWhiteboardObjects",data:{block:"wb",patches:[{object:"idea",fields:{"block-id":"reused"}}]}}),
    ()=>core.execute({kind:"setWhiteboard",data:{block:"wb",height:10}}),
    ()=>core.execute({kind:"setWhiteboardObjectText",data:{block:"wb",object:"idea",text:"stale"}},revision),
   ].map(attempt=>{try{attempt();return false;}catch{return core.checkpointJson()===checkpoint;}});
   core.execute({kind:"deleteWhiteboardObjects",data:{block:"wb",ids:["idea"]}});
   const detached=core.documentJson(),saved=core.checkpointJson(),copy=t.profile.restoreEditor(saved);
   const exact=copy.checkpointJson()===saved;
   copy.execute({kind:"undo"});const undo=copy.documentJson()===moved;
   copy.execute({kind:"undo"});const undoMove=copy.documentJson()===initial;
   copy.execute({kind:"redo"});copy.execute({kind:"redo"});const redo=copy.documentJson()===detached;
   copy.dispose();
   return {refusedOlder,supports:core.supportsWhiteboards(),refusals,depth:core.view().undoDepth,
    attached:start(moved),detached:start(detached),exact,undo,undoMove,redo};
  }finally{core.dispose();}});
 expect(result).toEqual({refusedOlder:true,supports:true,refusals:[true,true,true,true],depth:4,
  attached:{x:192,y:108,object:"idea",anchor:"right"},detached:{x:192,y:108},exact:true,undo:true,undoMove:true,redo:true});
});

test("the toolbar and drawing surface author a board and keep native Undo focus",async({page})=>{
 await page.evaluate(()=>{const t=window.t;
  t.core=t.open(t.profile,[t.paragraph("lead","Lead"),t.paragraph("tail","Tail")]);t.editor=t.mount(t.core);
  const caret={block:"lead",offset:"0",affinity:"after"};t.editor.execute({kind:"setSelection",selection:{kind:"text",anchor:caret,focus:caret}});
 });
 await page.locator('[data-rich-control="whiteboard"] summary').click();
 await page.locator('[data-rich-field="whiteboard-title"]').fill("Release plan");
 await page.locator('[data-rich-action="whiteboard"]').click();
 const board=page.locator(".breditor-whiteboard"),frame=board.getByRole("group",{name:"Release plan"});
 await expect(frame).toBeVisible();
 await board.getByRole("button",{name:"Sticky note",exact:true}).click();
 await frame.click({position:{x:120,y:95}});
 await board.getByRole("button",{name:"Shape",exact:true}).click();
 await frame.click({position:{x:400,y:110}});
 await board.getByRole("button",{name:"Arrow",exact:true}).click();
 const draw=async(from,to)=>{
  await frame.scrollIntoViewIfNeeded();
  const box=await frame.boundingBox();
  await page.mouse.move(box.x+from[0],box.y+from[1]);await page.mouse.down();
  await page.mouse.move(box.x+to[0],box.y+to[1],{steps:8});await page.mouse.up();
 };
 await draw([190,95],[335,105]);
 await board.getByRole("button",{name:"Pen",exact:true}).click();
 await draw([70,230],[240,275]);
 await board.getByRole("button",{name:"Select",exact:true}).click();
 await frame.dblclick({position:{x:120,y:95}});
 const textbox=board.locator(".breditor-whiteboard-text");
 await textbox.fill("Prepare release\nRun checks");
 await textbox.press("Control+Enter");
 await frame.press("ArrowRight");
 await expect(frame).toBeFocused();
 const stored=await page.evaluate(()=>{const {core}=window.t;return {json:core.documentJson(),depth:core.view().undoDepth};});
 expect(stored.depth).toBe(7);
 const document=JSON.parse(stored.json),objects=document.root.children[1].children;
 expect(objects.map(o=>o.properties["breditor/object-kind"])).toEqual(["sticky","shape","arrow","stroke"]);
 expect(objects[0].children[0].text).toBe("Prepare release\nRun checks");
 expect(objects[2].properties["breditor/arrow-start"].object).toBe(objects[0].properties["breditor/object-id"]);
 expect(objects[2].properties["breditor/arrow-end"].object).toBe(objects[1].properties["breditor/object-id"]);
 await frame.press("Control+z");
 await expect(frame).toBeFocused();
 expect(await page.evaluate(()=>window.t.core.view().undoDepth)).toBe(6);
 await frame.press("Control+Shift+z");
 expect(await page.evaluate(()=>window.t.core.documentJson())).toBe(stored.json);
 await board.getByRole("button",{name:"Zoom in"}).click();
 expect(await page.evaluate(()=>window.t.core.documentJson())).toBe(stored.json);
 await board.locator("details summary").press("Enter");
 await board.getByRole("combobox",{name:"From",exact:true}).selectOption(objects[1].properties["breditor/object-id"]);
 await board.getByRole("combobox",{name:"To",exact:true}).selectOption(objects[0].properties["breditor/object-id"]);
 await board.getByRole("button",{name:"Add arrow"}).press("Enter");
 expect(await page.evaluate(()=>window.t.core.view().undoDepth)).toBe(8);
 const axe=await axeForSingleDocument(page).include(".breditor-whiteboard").analyze();
 expect(axe.violations.map(({id})=>id)).toEqual([]);
 expect(await page.evaluate(()=>window.t.errors)).toEqual([]);
});

test("native HTML paste keeps the board drawing and rekeys both copies",async({page})=>{
 const bundle=await rolldown({input:fileURLToPath(new URL("../../packages/breditor-interchange/src/index.ts",import.meta.url)),platform:"browser",logLevel:"silent"});
 const interchange=(await bundle.generate({format:"esm"})).output[0].code;
 await bundle.close();
 await page.route("**/interchange.js",route=>route.fulfill({status:200,contentType:"text/javascript; charset=utf-8",body:interchange}));
 const result=await page.evaluate(async()=>{
  const t=window.t,{createRichInterchange}=await import("/interchange.js");
  const owner=t.open(t.profile,[t.paragraph("lead","Lead"),t.board]);
  try{
   owner.execute({kind:"setSelection",selection:{kind:"node",block:"wb"}});
   const adapter=createRichInterchange(owner),html=adapter.exportHtml(owner.clipboard().structuredJson);
   if(!html.ok)throw Error(html.error);
   const imported=adapter.importHtml(html.value);
   if(!imported.ok)throw Error(imported.error);
   for(const prefix of ["first-board","second-board"])owner.execute({kind:"pasteFlowClipboard",data:{
    clipboardJson:imported.value.structuredJson,position:{parent:{kind:"document"},before:null},
    allocation:{prefix,replica:"1",counter:"1",lamport:"1"},
   }});
   const boards=JSON.parse(owner.documentJson()).root.children.filter(n=>n.type==="breditor/whiteboard");
   const addresses=new Set(),objectIds=new Set();
   const drawings=boards.map(board=>{
    addresses.add(board.properties["breditor/block-id"]);
    for(const child of board.children){addresses.add(child.properties["breditor/block-id"]);objectIds.add(child.properties["breditor/object-id"]);}
    const drawing=t.api.readWhiteboard(board),[a,b,arrow]=drawing.objects;
    return {title:drawing.title,text:[a.text,b.text],first:arrow.start.object===a.id,last:arrow.end.object===b.id};
   });
   return {addresses:addresses.size,objectIds:objectIds.size,drawings,depth:owner.view().undoDepth,
    htmlLosses:html.losses,importLosses:imported.losses};
  }finally{owner.dispose();}
 });
 expect(result).toEqual({addresses:12,objectIds:9,depth:2,htmlLosses:[],importLosses:[],
  drawings:Array.from({length:3},()=>({title:"Release plan",text:["Idea","Plan"],first:true,last:true}))});
});

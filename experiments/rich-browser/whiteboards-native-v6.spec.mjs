import {test,expect} from "@playwright/test";
// Rich V6 whiteboards over the actual Rust/Wasm owner (docs/RICH_LANGUAGE_V6.md slice 21): the native law admits a
// board (V5 refuses it), the live editor shows it as a non-editable, node-selectable figure with the board drawing
// and title, deleting the selected board is one Undo step that restores it exactly, and a board outside the law never
// reaches the document. Creating and editing boards arrive with the native commands (slice 21B).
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
 const before=await page.evaluate(()=>{const t=window.t;t.core=t.open(t.profile,[t.paragraph("lead","Lead"),t.board,t.paragraph("tail","Tail")]);t.editor=t.mount(t.core);
  return {json:t.core.documentJson(),depth:t.core.view().undoDepth};});
 const figure=page.locator('figure.breditor-whiteboard[data-rich-block="wb"]');
 await expect(figure).toHaveAttribute("contenteditable","false");
 await expect(figure.locator("figcaption")).toHaveText("Release plan");
 await expect(figure.locator("svg g[data-breditor-object]")).toHaveCount(3);
 await expect(figure.locator("svg title")).toHaveText("Release plan");
 await expect(figure.locator("svg desc")).toHaveText("Sticky note, yellow: Idea\nShape (ellipse), blue: Plan\nArrow from Idea to Plan");
 // No script, foreign object, link or event attribute is ever written into the drawing.
 expect(await figure.evaluate(f=>[...f.querySelectorAll("*")].some(e=>["script","foreignObject","a"].includes(e.localName)||[...e.attributes].some(a=>/^on|href$/i.test(a.name))))).toBe(false);
 await figure.click();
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

test("until the native commands land, no control or command can create or edit a board",async({page})=>{
 const result=await page.evaluate(()=>{const t=window.t;const core=t.open(t.profile,[t.paragraph("lead","Lead")]);
  try{
   const controls=t.api.whiteboardToolbarControls(core).length,toolbar=t.api.createRichToolbarV6(core,t.api.createStandardRichInlinePresentationV1(t.profile.inlineCatalogJson(),undefined,2)).filter(c=>/whiteboard/i.test(c.id)).length;
   let refused=false;try{core.execute({kind:"insertWhiteboard",data:{position:{parent:{kind:"document"},before:null},block:"wb",title:"New",height:480}});}catch{refused=true;}
   return {supports:core.supportsWhiteboards?.()??null,controls,toolbar,refused,types:JSON.parse(core.documentJson()).root.children.map(n=>n.type)};
  }finally{core.dispose();}});
 expect(result).toEqual({supports:null,controls:0,toolbar:0,refused:true,types:["breditor/paragraph"]});
});

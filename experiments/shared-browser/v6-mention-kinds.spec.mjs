import {test,expect} from "@playwright/test";
// Shared rich V6 mention kinds and stored prefixes over two real Rust/Wasm writers (docs/RICH_LANGUAGE_V6.md slice 14,
// V1 catalog case mention-identity-trigger-and-output): a host `#` feed of an open kind stores `#` + label through one
// guarded insert_mention, two candidates with the same label keep distinct identities, a label containing markup is
// shown as text, the peer converges on the same prefixed chip, and per-writer Undo restores the typed query.
async function install(page){
 await page.evaluate(async()=>{
  const shared=await import("/shared.js"),{createStandardRichInlinePresentationV1}=await import("/rich.js"),tools=window.sharedTools;
  const configuration={format:"breditor/shared-rich-profile",formatVersion:6,schema:{name:"example/shared-v6-mentions",version:1},extensions:[]};
  const profile=shared.compileStandardRichSharedProfileV6(tools.wasm,configuration),descriptor=JSON.parse(profile.descriptor_json());
  const paragraph=(id,text)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:text?[{kind:"text",text,formats:[]}]:[]});
  const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[paragraph("p","Fix "),paragraph("q","Peer line")]};
  const input={format:"breditor/document",formatVersion:2,schema:descriptor.schema,schemaFingerprint:descriptor.schemaFingerprint,root};
  const a=new shared.SharedRichEditor(profile.create(JSON.stringify(input),"101"));
  const b=new shared.SharedRichEditor(profile.join_frame("room","202",a.updateFrame())),errors=[],executions=[];
  const presentation=createStandardRichInlinePresentationV1(profile.inline_catalog_json(),undefined,a.linkPolicyVersion());
  const mount=(core,name)=>shared.mountSharedEditor(document.querySelector(`#${name}`),{core,inlinePresentation:presentation,toolbar:shared.createRichSharedToolbarV6(core,presentation),label:`Writer ${name}`,onError:error=>errors.push(String(error))});
  const da=mount(a,"a"),db=mount(b,"b");
  const synchronize=async()=>{const x=a.updateFrame(),y=b.updateFrame();await Promise.all([a.receiveFrame(y),b.receiveFrame(x)]);if(a.documentJson()!==b.documentJson())throw Error("replicas differ");};
  const tickets=[{kind:"ticket",id:"t-7",label:"T-7"},{kind:"ticket",id:"t-70",label:"T-7"},{kind:"ticket",id:"t-x",label:"<b>T-x</b>"}];
  const mentions=shared.mountSharedMentions(da,{core:a,feeds:[{trigger:"#",kinds:["ticket"],label:"Tickets",items:tickets},{trigger:"@",kinds:["user"],items:[{kind:"user",id:"u-1",label:"Ann"}]}],
   onError:error=>errors.push(String(error)),onExecute:execution=>executions.push(execution.request.commands.map(command=>command.kind))});
  const runs=(core,block="p")=>JSON.parse(core.documentJson()).root.children.find(node=>node.properties["breditor/block-id"]===block).children
   .map(run=>[run.text,run.formats.find(format=>format.type==="breditor/mention")?.properties??null]);
  window.v6={a,b,da,db,errors,executions,synchronize,mentions,runs};
 });
}
const menu=page=>page.locator("[data-breditor-mention][data-mention-trigger='#']");
const ticket=(id,label)=>({"breditor/mention-id":id,"breditor/mention-kind":"ticket","breditor/mention-label":label,"breditor/mention-prefix":"#"});
test.beforeEach(async({page})=>{await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");await install(page);});

test("a # feed stores the prefixed open kind once; same labels keep distinct identities and the peer converges",async({page})=>{
 expect(await page.evaluate(()=>[window.v6.a.supportsMentionKinds(),window.v6.b.supportsMentionKinds()])).toEqual([true,true]);
 await page.locator('#a [data-rich-text="p"]').click();await page.keyboard.press("End");
 await page.keyboard.type("#T-7");
 await expect(menu(page).locator("[role=option]")).toHaveText(["T-7","T-7"]);
 const depth=await page.evaluate(()=>window.v6.a.view().undoDepth);
 // A concurrent peer edit in another block arrives while the menu is open; the menu stays usable.
 await page.evaluate(async()=>{const t=window.v6;t.b.dispatch({commands:[{kind:"replace_text_range",data:{anchor:{block:"q",offset:"0",affinity:"after"},focus:{block:"q",offset:"4",affinity:"after"},runs:[{text:"Remote",formats:[]}]}}]});await t.synchronize();});
 await expect(menu(page)).toBeVisible();
 await page.keyboard.press("ArrowDown");await page.keyboard.press("Enter");
 await expect(menu(page)).toBeHidden();
 const chosen=await page.evaluate(async()=>{const t=window.v6;await t.synchronize();return {a:t.runs(t.a),b:t.runs(t.b),q:t.runs(t.b,"q"),depth:t.a.view().undoDepth,executions:t.executions,errors:t.errors};});
 expect(chosen).toEqual({a:[["Fix ",null],["#T-7",ticket("t-70","T-7")],[" ",null]],b:[["Fix ",null],["#T-7",ticket("t-70","T-7")],[" ",null]],q:[["Remote line",null]],depth:depth+1,executions:[["insert_mention"]],errors:[]});
 for(const pane of ["#a","#b"]){
  const chip=page.locator(`${pane} [data-rich-text="p"] .breditor-mention`);
  await expect(chip).toHaveText("#T-7");await expect(chip).toHaveAttribute("data-mention-id","t-70");
  await expect(chip).toHaveAttribute("data-mention-kind","ticket");await expect(chip).toHaveAttribute("data-mention-prefix","#");
  await expect(chip).toHaveAttribute("contenteditable","false");
 }
 // Writer A's one Undo restores the typed trigger and query; writer B's edit stays.
 const undone=await page.evaluate(async()=>{const t=window.v6;t.a.undo();await t.synchronize();return {p:t.runs(t.b),q:t.runs(t.b,"q")};});
 expect(undone).toEqual({p:[["Fix #T-7",null]],q:[["Remote line",null]]});
});

test("a label containing markup is stored and shown as text; @ stays a separate prefixed feed",async({page})=>{
 await page.locator('#a [data-rich-text="p"]').click();await page.keyboard.press("End");
 await page.keyboard.type("#<b");
 await expect(menu(page).locator("[role=option]")).toHaveText(["<b>T-x</b>"]);
 await page.keyboard.press("Enter");
 await page.keyboard.type("@an");
 await expect(page.locator("[data-breditor-mention][data-mention-trigger='@'] [role=option]")).toHaveText(["Ann"]);
 await page.keyboard.press("Enter");
 const result=await page.evaluate(async()=>{const t=window.v6;await t.synchronize();return {runs:t.runs(t.b),markup:document.querySelectorAll("#a [data-rich-text] b,#b [data-rich-text] b").length,errors:t.errors};});
 expect(result).toEqual({runs:[["Fix ",null],["#<b>T-x</b>",ticket("t-x","<b>T-x</b>")],[" ",null],["@Ann",{"breditor/mention-id":"u-1","breditor/mention-kind":"user","breditor/mention-label":"Ann","breditor/mention-prefix":"@"}],[" ",null]],markup:0,errors:[]});
 await expect(page.locator('#b [data-rich-text="p"] .breditor-mention').first()).toHaveText("#<b>T-x</b>");
});

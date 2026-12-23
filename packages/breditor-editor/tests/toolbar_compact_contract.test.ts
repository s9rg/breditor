import {afterEach,describe,expect,it,vi} from "vitest";
import {RichDomEditor} from "../../breditor-experimental-rich-content/src/controller.js";
import {planRichCompactToolbar,planRichCoordinatorToolbar,RICH_COMPACT_TOOLBAR_BREAKPOINT,RICH_COMPACT_TOOLBAR_PRIMARY} from "../../breditor-experimental-rich-content/src/toolbar_layout.js";
import {richMenuBarDefaults} from "../../breditor-experimental-rich-content/src/editor_shell.js";
import type {ToolbarControl} from "../../breditor-experimental-rich-content/src/actions.js";
import type {RichCoreEditor,RichView,RichSelection,RichCommand} from "../../breditor-experimental-rich-content/src/core.js";
import {SharedDomEditor} from "../../breditor-collaboration/src/controller.js";
import {SharedRichEditor} from "../../breditor-collaboration/src/core.js";
import type {SharedToolbarControl} from "../../breditor-collaboration/src/actions.js";
import type {SharedRustOwner} from "../../breditor-collaboration/src/types.js";

// Compact phone toolbar (docs/TOOLBAR_LAYOUT.md#compact-phone-toolbar): grouping logic and the coordinator contract.

describe("compact toolbar grouping",()=>{
 const admitted=["undo","redo","bold","italic","underline","link","unlink","paragraph","heading","h1","bullet","numbered","table","row","column","merge","edit-inside","chart","whiteboard","text-language","table-role","image-width","toc"];
 it("keeps the default primary controls and groups the rest by the standard menu categories",()=>{
  const plan=planRichCompactToolbar(true,admitted);
  expect(plan.breakpoint).toBe(RICH_COMPACT_TOOLBAR_BREAKPOINT);
  expect(plan.primary).toEqual(["undo","redo","bold","italic","link","paragraph","heading","bullet","numbered"]);
  expect(plan.categories.map(category=>[category.id,category.items])).toEqual([
   ["insert",["unlink","table","whiteboard"]],["edit",["edit-inside"]],["format",["underline","h1","text-language"]],["table",["row","column","merge","table-role"]],["tools",["chart","image-width","toc"]],
  ]);
  // Every admitted control is reachable exactly once.
  expect([...plan.primary,...plan.categories.flatMap(category=>category.items)].sort()).toEqual([...admitted].sort());
  expect(Object.isFrozen(plan)&&Object.isFrozen(plan.primary)&&plan.categories.every(category=>Object.isFrozen(category)&&Object.isFrozen(category.items))).toBe(true);
 });
 it("follows the menu bar categories exactly",()=>{
  const ids=richMenuBarDefaults.flatMap(menu=>menu.controls),plan=planRichCompactToolbar({primary:[]},ids);
  expect(plan.primary).toEqual([]);
  expect(plan.categories.map(category=>[category.id,category.items])).toEqual(["insert","edit","format","table"].map(id=>[id,richMenuBarDefaults.find(menu=>menu.id===id)!.controls]));
 });
 it("filters default primary ids to admitted controls and drops empty categories",()=>{
  const plan=planRichCompactToolbar({breakpoint:480},["bold","chart","redo"]);
  expect(plan).toEqual({breakpoint:480,primary:["redo","bold"],categories:[{id:"tools",items:["chart"]}]});
  expect(RICH_COMPACT_TOOLBAR_PRIMARY).toContain("undo");expect(Object.isFrozen(RICH_COMPACT_TOOLBAR_PRIMARY)).toBe(true);
 });
 it("uses an explicit primary order",()=>{
  expect(planRichCompactToolbar({primary:["table","bold"]},["bold","italic","table"])).toEqual({breakpoint:600,primary:["table","bold"],categories:[{id:"format",items:["italic"]}]});
 });
 it("rejects malformed options with typed errors",()=>{
  for(const option of [false,null,1,"yes",[],{breakpoint:0},{breakpoint:16385},{breakpoint:Number.NaN},{breakpoint:"600"},{other:1},{primary:"bold"},{primary:[1]},{primary:[""]},{primary:Array.from({length:33},(_,index)=>`c${index}`)}])
   expect(()=>planRichCompactToolbar(option,["bold"]),JSON.stringify(option)).toThrow(TypeError);
  expect(()=>planRichCompactToolbar({primary:["missing"]},["bold"])).toThrow(/not admitted/u);
  expect(()=>planRichCompactToolbar({primary:["bold","bold"]},["bold"])).toThrow(/more than once/u);
 });
 it("is the default, opts out with false, and an explicit compactToolbar is exclusive with toolbarLayout",()=>{
  expect(planRichCoordinatorToolbar(undefined,undefined,["bold"])?.compact?.primary).toEqual(["bold"]);
  expect(planRichCoordinatorToolbar(undefined,false,["bold"])).toBeUndefined();
  expect(planRichCoordinatorToolbar({items:["bold"]},undefined,["bold"])?.compact).toBeUndefined();
  expect(planRichCoordinatorToolbar(undefined,true,[])).toBeUndefined();
  expect(planRichCoordinatorToolbar({items:["bold"]},false,["bold"])?.compact).toBeUndefined();
  expect(()=>planRichCoordinatorToolbar({items:["bold"]},true,["bold"])).toThrow(TypeError);
  const plan=planRichCoordinatorToolbar(undefined,{breakpoint:400},["italic","bold"])!;
  expect(plan.rows).toEqual([[{kind:"control",id:"italic"},{kind:"control",id:"bold"}]]);expect(plan.compact?.breakpoint).toBe(400);
 });
});

const point=(block:string,offset:string)=>({block,offset,affinity:"after" as const});
const range:RichSelection={kind:"text",anchor:point("a","0"),focus:point("a","3")};
const element=(type:string,block:string,children:unknown[]=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":block},children});
const documentJson=JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"test/toolbar-compact",version:1},schemaFingerprint:"native fixture",root:element("document","root",[element("paragraph","a",[{kind:"text",text:"seed",formats:[]}])])});
type Spec={id:string;label:string;shortcut?:string;fields?:{id:string;label:string;type:"text"}[];enabled:()=>boolean};
const specs:Spec[]=[
 {id:"undo",label:"Undo",enabled:()=>true},{id:"redo",label:"Redo",enabled:()=>true},
 {id:"bold",label:"Bold",enabled:()=>true},{id:"strike",label:"Strikethrough",enabled:()=>true},
 {id:"link",label:"Link",shortcut:"k",fields:[{id:"href",label:"Link URL",type:"text"}],enabled:()=>true},
 {id:"table",label:"Insert table",enabled:()=>true},{id:"bullet",label:"Bulleted list",enabled:()=>true},
 {id:"row",label:"Select row",enabled:()=>false},{id:"chart",label:"Chart",enabled:()=>true},
];
function fixture(mode:"local"|"shared",compactToolbar:unknown){
 const host=document.createElement("div");document.body.append(host);
 let revision=1,selection:RichSelection|null=range;const calls:string[]=[],errors:unknown[]=[];
 const view=()=>({format:"breditor/rich-view",formatVersion:1,revision:String(revision),documentJson,selection,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,grid:null,tables:[]} as unknown as RichView);
 const shape=(spec:Spec)=>({id:spec.id,label:spec.label,...(spec.shortcut?{shortcut:spec.shortcut}:{}),...(spec.fields?{fields:spec.fields}:{}),read:()=>({kind:"unset" as const})});
 const options={compactToolbar,onError:(e:unknown)=>errors.push(e)} as {compactToolbar:never;onError:(e:unknown)=>void};
 if(mode==="local"){
  const core={view,execute:vi.fn((command:RichCommand&{id?:string})=>{if(command.kind==="setSelection"){selection=command.selection;revision++;return "selection";}calls.push(command.id!);revision++;return "content";}),dispose:vi.fn()} as unknown as RichCoreEditor;
  const toolbar=specs.map(spec=>({...shape(spec),enabled:()=>spec.enabled(),command:()=>({kind:"compactTest",id:spec.id}) as unknown as RichCommand}) satisfies ToolbarControl);
  const dom=new RichDomEditor(host,{core,toolbar,...options});focusable(dom.surface);return {dom,calls,errors};
 }
 const raw={descriptor_json:()=>JSON.stringify({format:"breditor/shared-rich-owner",abiVersion:1,modelVersion:11,journalVersion:12}),observe:()=>({view_json:()=>JSON.stringify({...view(),format:"breditor/shared-rich-view"}),free:()=>{}}),free:vi.fn(),
  read_only_version:()=>"1",set_read_only:()=>true,set_selection:(_o:unknown,json:string)=>{selection=JSON.parse(json);revision++;return true;},
  dispatch:(_o:unknown,json:string)=>{const batch=JSON.parse(json) as {commands:{data:{id:string}}[]};calls.push(batch.commands[0]!.data.id);revision++;return true;}};
 const core=new SharedRichEditor(raw as unknown as SharedRustOwner);
 const toolbar=specs.map(spec=>({...shape(spec),enabled:()=>spec.enabled(),run:c=>{c.core.dispatch({commands:[{kind:"compact_test",data:{id:spec.id}} as never]},c.revision);}}) satisfies SharedToolbarControl);
 const dom=new SharedDomEditor(host,{core,toolbar,...options});focusable(dom.surface);return {dom,calls,errors};
}
function focusable(surface:HTMLElement):void{const remove=surface.removeAttribute.bind(surface);surface.removeAttribute=(name:string)=>{if(name!=="tabindex")remove(name);};surface.tabIndex=0;}
const key=(target:Element,init:KeyboardEventInit)=>{const event=new KeyboardEvent("keydown",{bubbles:true,cancelable:true,...init});target.dispatchEvent(event);return event;};
const action=(root:Element,id:string)=>root.querySelector<HTMLButtonElement>(`[data-rich-action="${id}"],[data-shared-action="${id}"]`)!;
const control=(root:Element,id:string)=>root.querySelector<HTMLElement>(`[data-rich-control="${id}"],[data-shared-control="${id}"]`)!;
const group=(root:Element,id:string)=>root.querySelector<HTMLButtonElement>(`[data-breditor-toolbar-group-button="compact-${id}"]`)!;
const more=(root:Element)=>root.querySelector<HTMLButtonElement>("[data-breditor-toolbar-more]")!;
const tabStops=(toolbar:Element)=>[...toolbar.querySelectorAll<HTMLElement>("button,summary,input,select")].filter(node=>node.tabIndex===0&&!(node as HTMLButtonElement).disabled&&!node.closest("[hidden]")&&(node.tagName==="SUMMARY"||!node.closest("details:not([open])")));
const rowOrder=(toolbar:Element)=>[...toolbar.querySelectorAll<HTMLElement>(":scope>.breditor-toolbar-row>*")].filter(child=>!child.hidden).map(child=>child.dataset["breditorToolbarGroup"]??child.dataset["richControl"]??child.dataset["sharedControl"]);
/** The toolbar is `width` CSS px wide; everything else has no layout. */
function stubWidth(width:{value:number}):void{
 vi.spyOn(HTMLElement.prototype,"getBoundingClientRect").mockImplementation(function(this:HTMLElement){
  const right=this.getAttribute("role")==="toolbar"?width.value:0;
  return {left:0,right,top:0,bottom:40,x:0,y:0,width:right,height:40,toJSON:()=>({})} as DOMRect;
 });
}
afterEach(()=>{document.getSelection()?.removeAllRanges();document.body.replaceChildren();vi.restoreAllMocks();});

describe("compact standard toolbar keeps the one control contract",()=>{
 for(const mode of ["local","shared"] as const){
  it(`${mode}: wide toolbars keep the plain order; narrow ones show a primary row, Insert and a grouped menu`,()=>{
   const width={value:1024};stubWidth(width);
   const f=fixture(mode,true),toolbar=f.dom.toolbar;
   expect(toolbar.getAttribute("role")).toBe("toolbar");expect(toolbar.dataset["breditorToolbarLayout"]).toBe("compact");
   expect(f.dom.toolbarLayoutState()).toMatchObject({compact:false,overflow:[],open:null});
   expect(rowOrder(toolbar)).toEqual(specs.map(spec=>spec.id));expect(more(toolbar).closest<HTMLElement>(".breditor-toolbar-overflow")!.hidden).toBe(true);
   width.value=375;window.dispatchEvent(new Event("resize"));
   expect(toolbar.hasAttribute("data-breditor-toolbar-compact")).toBe(true);
   expect(f.dom.toolbarLayoutState()).toMatchObject({compact:true,overflow:["table","strike","row","chart"]});
   expect(rowOrder(toolbar)).toEqual(["undo","redo","bold","link","bullet","compact-insert"]);
   const button=more(toolbar),popup=document.getElementById(button.getAttribute("aria-controls")!)!;
   expect([button.getAttribute("aria-label"),button.getAttribute("aria-haspopup"),button.getAttribute("aria-expanded"),popup.getAttribute("role"),popup.getAttribute("aria-labelledby")]).toEqual(["Show more items","dialog","false","dialog",button.id]);
   expect(button.closest(".breditor-toolbar-row")).toBeNull();
   expect([...popup.querySelectorAll<HTMLButtonElement>(":scope>.breditor-toolbar-group>button")].map(node=>node.textContent)).toEqual(["Format","Table","Tools"]);
   expect(group(toolbar,"insert").getAttribute("aria-haspopup")).toBe("dialog");
   // A category whose members are all disabled is skipped, like any disabled group.
   expect(group(toolbar,"table").getAttribute("aria-disabled")).toBe("true");
   expect(tabStops(toolbar)).toHaveLength(1);
   expect(f.errors).toEqual([]);
  });
  it(`${mode}: keyboard reaches every control through the menu button, and Escape returns focus`,()=>{
   const width={value:375};stubWidth(width);
   const f=fixture(mode,true),toolbar=f.dom.toolbar,button=more(toolbar),popup=document.getElementById(button.getAttribute("aria-controls")!)!;
   action(toolbar,"bullet").focus();
   key(action(toolbar,"bullet"),{key:"ArrowRight"});expect(document.activeElement).toBe(group(toolbar,"insert"));
   key(group(toolbar,"insert"),{key:"ArrowRight"});expect(document.activeElement).toBe(button);
   key(button,{key:"ArrowRight"});expect(document.activeElement).toBe(action(toolbar,"undo"));
   key(action(toolbar,"undo"),{key:"End"});expect(document.activeElement).toBe(button);
   key(button,{key:"ArrowDown"});expect([button.getAttribute("aria-expanded"),popup.hidden,document.activeElement]).toEqual(["true",false,group(popup,"format")]);
   // Up/Down rove the categories; the disabled Table category is skipped; Home/End jump.
   key(group(popup,"format"),{key:"ArrowDown"});expect(document.activeElement).toBe(group(popup,"tools"));
   key(group(popup,"tools"),{key:"ArrowDown"});expect(document.activeElement).toBe(group(popup,"format"));
   key(group(popup,"format"),{key:"End"});expect(document.activeElement).toBe(group(popup,"tools"));
   key(group(popup,"tools"),{key:"ArrowUp"});expect(document.activeElement).toBe(group(popup,"format"));
   // Enter or Space (a keyboard click) and the forward arrow open a category onto its first item.
   key(group(popup,"format"),{key:"ArrowRight"});expect(document.activeElement).toBe(action(popup,"strike"));
   key(action(popup,"strike"),{key:"Escape"});expect(document.activeElement).toBe(group(popup,"format"));
   key(group(popup,"format"),{key:"End"});group(popup,"tools").click();expect(document.activeElement).toBe(action(popup,"chart"));
   key(action(popup,"chart"),{key:"Escape"});expect(document.activeElement).toBe(group(popup,"tools"));expect(popup.hidden).toBe(false);
   key(group(popup,"tools"),{key:"Escape"});expect([popup.hidden,button.getAttribute("aria-expanded"),document.activeElement]).toEqual([true,"false",button]);
   key(button,{key:"Escape"});expect(document.activeElement).toBe(f.dom.surface);
   // Running a grouped control is one command and returns focus to the editor.
   button.focus();key(button,{key:"ArrowDown"});group(popup,"format").click();action(popup,"strike").click();
   expect(f.calls).toEqual(["strike"]);expect(popup.hidden).toBe(true);expect(document.activeElement).toBe(f.dom.surface);
   expect(f.errors).toEqual([]);
  });
  it(`${mode}: pointer opening keeps the editor focus and selection; Mod+K reveals the primary link form`,()=>{
   const width={value:375};stubWidth(width);
   const f=fixture(mode,true),toolbar=f.dom.toolbar,button=more(toolbar),popup=document.getElementById(button.getAttribute("aria-controls")!)!;
   f.dom.focus();
   for(const target of [button,group(toolbar,"insert")]){
    for(const type of ["pointerdown","mousedown"]){const event=new (type==="pointerdown"?PointerEvent:MouseEvent)(type,{bubbles:true,cancelable:true,button:0});target.dispatchEvent(event);expect(event.defaultPrevented).toBe(true);}
   }
   const down=new PointerEvent("pointerdown",{bubbles:true,cancelable:true,button:0});action(toolbar,"bold").parentElement!.dispatchEvent(down);expect(down.defaultPrevented).toBe(true);
   // A tap: WebKit drops the click of a cancelled touch pointerdown, so only the compatibility mousedown is cancelled.
   for(const target of [button,action(toolbar,"bold")]){
    const touch=new PointerEvent("pointerdown",{bubbles:true,cancelable:true,button:0,pointerType:"touch"});target.dispatchEvent(touch);expect(touch.defaultPrevented).toBe(false);
    const compat=new MouseEvent("mousedown",{bubbles:true,cancelable:true,button:0});target.dispatchEvent(compat);expect(compat.defaultPrevented).toBe(true);
   }
   button.dispatchEvent(new MouseEvent("click",{bubbles:true,cancelable:true,detail:1}));expect(popup.hidden).toBe(false);expect(document.activeElement).toBe(f.dom.surface);
   f.dom.surface.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,cancelable:true,button:0}));expect(popup.hidden).toBe(true);
   expect(key(f.dom.surface,{key:"k",ctrlKey:true}).defaultPrevented).toBe(true);
   const details=control(toolbar,"link") as HTMLDetailsElement;expect(details.open).toBe(true);expect(document.activeElement).toBe(details.querySelector("input"));
   expect(f.errors).toEqual([]);
  });
  it(`${mode}: widening restores the plain order and keeps keyboard focus in the toolbar`,()=>{
   const width={value:375};stubWidth(width);
   const f=fixture(mode,{breakpoint:500,primary:["bold","table"]}),toolbar=f.dom.toolbar;
   expect(rowOrder(toolbar)).toEqual(["bold","table","compact-insert"]);
   // Insert holds the remaining insert control (link); a wide toolbar puts it back where it was admitted.
   const insert=group(toolbar,"insert");insert.focus();key(insert,{key:"ArrowDown"});expect(document.activeElement).toBe(control(toolbar,"link").querySelector("summary"));
   width.value=500;window.dispatchEvent(new Event("resize"));
   expect(f.dom.toolbarLayoutState()).toMatchObject({compact:false,overflow:[],open:null});
   expect(rowOrder(toolbar)).toEqual(specs.map(spec=>spec.id));expect(document.activeElement).toBe(control(toolbar,"link").querySelector("summary"));
   expect(tabStops(toolbar)).toEqual([control(toolbar,"link").querySelector("summary")]);
   // Narrowing again moves the focused control back into Insert and focus to the Insert button.
   width.value=499;window.dispatchEvent(new Event("resize"));expect(document.activeElement).toBe(group(toolbar,"insert"));
   expect(f.errors).toEqual([]);
  });
  it(`${mode}: compactToolbar cannot be combined with toolbarLayout`,()=>{
   const host=document.createElement("div");document.body.append(host);
   const core={view:()=>({revision:"1",documentJson,selection:null,format:"breditor/rich-view",formatVersion:1,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,grid:null,tables:[]}),execute:vi.fn(),dispose:vi.fn()} as unknown as RichCoreEditor;
   if(mode==="local")expect(()=>new RichDomEditor(host,{core,toolbar:[{id:"bold",label:"Bold",enabled:()=>true,command:()=>null}],toolbarLayout:{items:["bold"]},compactToolbar:true})).toThrow(TypeError);
   else expect(()=>planRichCoordinatorToolbar({items:["bold"]},{},["bold"])).toThrow(/cannot be combined/u);
   expect(host.childElementCount).toBe(0);
  });
  it(`${mode}: compact is the default, false opts out, and a host toolbarLayout implicitly opts out`,()=>{
   const width={value:375};stubWidth(width);
   const byDefault=fixture(mode,undefined);
   expect(byDefault.dom.toolbar.dataset["breditorToolbarLayout"]).toBe("compact");
   expect(byDefault.dom.toolbarLayoutState()).toMatchObject({compact:true});
   const off=fixture(mode,false);
   expect(off.dom.toolbar.dataset["breditorToolbarLayout"]).toBeUndefined();expect(off.dom.toolbarLayoutState()).toBeNull();
   expect(byDefault.errors).toEqual([]);expect(off.errors).toEqual([]);
   const ids=specs.map(spec=>spec.id);
   expect(planRichCoordinatorToolbar(undefined,undefined,ids)?.compact?.breakpoint).toBe(600);
   expect(planRichCoordinatorToolbar(undefined,false,ids)).toBeUndefined();
   expect(planRichCoordinatorToolbar(undefined,undefined,[])).toBeUndefined();
   const laid=planRichCoordinatorToolbar({items:["bold"]},undefined,ids);
   expect(laid?.compact).toBeUndefined();expect(laid?.rows[0]?.[0]).toEqual({kind:"control",id:"bold"});
   expect(planRichCoordinatorToolbar({items:["bold"]},false,ids)?.compact).toBeUndefined();
   expect(()=>planRichCoordinatorToolbar({items:["bold"]},true,ids)).toThrow(/cannot be combined/u);
  });
 }
});

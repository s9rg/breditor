import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {RichDomEditor} from "../../breditor-experimental-rich-content/src/controller.js";
import {render} from "../../breditor-experimental-rich-content/src/render.js";
import {presentationModel} from "../../breditor-experimental-rich-content/src/model.js";
import {mountRichEditingAids,mountRichEditingAidsControls,richBlockLabel,richColorLuminance,richEditingAidsScheme,richFocusedBlockAttribute,richInvisibleKindAt,type RichEditingAids} from "../../breditor-experimental-rich-content/src/editing_aids.js";
import {richActiveShortcuts} from "../../breditor-experimental-rich-content/src/shortcut_registry.js";
import {richMinimapBlockKind,richMinimapScale,RICH_MINIMAP_REBUILD_INTERVAL} from "../../breditor-experimental-rich-content/src/editing_aids_minimap.js";
import {resolveRichUi,richUiStringsEn} from "../../breditor-experimental-rich-content/src/ui_locale.js";
import type {RichCoreEditor,RichView,RichSelection,RichCommand} from "../../breditor-experimental-rich-content/src/core.js";
import {arabicUi} from "./ui_locale_ar.js";

// The aids are presentation only, so a stubbed owner is enough to prove that nothing reaches it. Real Wasm
// history, clipboard and caret behavior with the aids on and off: experiments/rich-browser/editing-aids.spec.mjs.
type N={kind:"element";type:string;entityId:null;properties:Record<string,unknown>;children:(N|{kind:"text";text:string;formats:[]})[]};
const el=(type:string,block:string,children:N["children"]=[],extra:Record<string,unknown>={}):N=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":block,...Object.fromEntries(Object.entries(extra).map(([k,v])=>[`breditor/${k}`,v]))},children});
const t=(text:string)=>({kind:"text" as const,text,formats:[] as []});
/** Spaces, a no-break space, a tab, a mid-text hard break and a trailing hard break across the block kinds. */
function tree():N{
 const root=el("document","root",[
  el("heading","h",[t("Title one")],{level:2}),
  el("paragraph","p",[t("a b\u00a0c\td\ne")]),
  el("bullet-list","L",[el("list-item","li",[el("paragraph","lp",[t("Item")])])]),
  el("blockquote","Q",[el("paragraph","qp",[t("Quoted")])]),
  el("code-block","code",[t("x y")]),
  el("paragraph","tail",[t("end\n")]),
  el("paragraph","empty"),
 ]);
 root.properties={"breditor/document-id":"room"};return root;
}
const caret=(block:string,offset=0):RichSelection=>({kind:"text",anchor:{block,offset:String(offset),affinity:"after"},focus:{block,offset:String(offset),affinity:"after"}});
function fixture(){
 const root=tree();let revision=1,selection:RichSelection|null=caret("p");
 const view=():RichView=>({format:"breditor/rich-view",formatVersion:1,revision:String(revision),documentJson:JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"test/editing-aids",version:1},schemaFingerprint:"fixture",root}),selection,pendingFormatsJson:null,undoDepth:3,redoDepth:0,historyCapacity:100,historyGrouping:"typing-v1",grid:null,tables:[]}) as unknown as RichView;
 const closeTypingGroup=vi.fn(()=>false);
 const execute=vi.fn((command:RichCommand)=>{if(command.kind==="setSelection"){selection=command.selection;revision++;return "selection";}throw Error(`unexpected ${command.kind}`);});
 const core={view,supportsTypingHistory:()=>true,closeTypingGroup,execute,clipboard:vi.fn(()=>({plainText:"a b",structuredJson:"{\"opaque\":1}"})),dispose:vi.fn()} as unknown as RichCoreEditor;
 const host=document.createElement("div");document.body.append(host);
 const dom=new RichDomEditor(host,{core,toolbar:[]});
 return {core,dom,host,execute,closeTypingGroup,contentCommands:()=>execute.mock.calls.filter(([command])=>command.kind!=="setSelection")};
}
const frames:FrameRequestCallback[]=[];
const flush=()=>{while(frames.length)frames.shift()!(0);};
const rect=(left:number,top:number,width:number,height:number)=>({left,top,width,height,right:left+width,bottom:top+height,x:left,y:top,toJSON(){return this;}}) as DOMRect;
beforeEach(()=>{
 frames.length=0;vi.spyOn(window,"requestAnimationFrame").mockImplementation(callback=>{frames.push(callback);return frames.length;});
 // jsdom has no layout: give every element a box and every range one 6×16 rectangle per character.
 vi.spyOn(Element.prototype,"getBoundingClientRect").mockImplementation(function(this:Element){return this.classList.contains("breditor-rich-surface")?rect(0,0,800,600):rect(10,10,400,20);});
 Object.assign(Range.prototype,{getClientRects(this:Range){return [rect(20+this.startOffset*6,12,6,16)];},getBoundingClientRect(){return rect(20,12,60,16);}});
});
afterEach(()=>{document.body.replaceChildren();document.head.replaceChildren();vi.restoreAllMocks();});
const markers=(aids:RichEditingAids,kind?:string)=>[...aids.overlay.querySelectorAll<HTMLElement>(kind?`.breditor-aid-char[data-aid-kind="${kind}"]`:".breditor-aid-char")];
const copy=(surface:HTMLElement)=>{const values=new Map<string,string>(),event=new Event("copy",{bubbles:true,cancelable:true});Object.defineProperty(event,"clipboardData",{value:{get types(){return [...values.keys()];},setData:(type:string,value:string)=>values.set(type,value),getData:(type:string)=>values.get(type)??""}});surface.dispatchEvent(event);return JSON.stringify([...values]);};

describe("editing aids",()=>{
 it("toggling never reaches the owner and leaves the editable DOM, view, history and Copy unchanged",()=>{
  const f=fixture();const before={html:f.dom.surface.innerHTML,view:JSON.stringify(f.core.view()),copy:copy(f.dom.surface)},closes=f.closeTypingGroup.mock.calls.length;
  const aids=mountRichEditingAids(f.dom);flush();
  expect(aids.overlay.childElementCount).toBe(0);
  for(let round=0;round<3;round++){aids.toggleShowBlocks();aids.toggleInvisibles();flush();aids.toggleShowBlocks();aids.toggleInvisibles();flush();}
  aids.setShowBlocks(true);aids.setInvisibles(true);flush();
  expect(aids.overlay.querySelectorAll(".breditor-aid-block").length).toBeGreaterThan(0);expect(markers(aids).length).toBeGreaterThan(0);
  expect(f.contentCommands()).toEqual([]);expect(f.closeTypingGroup).toHaveBeenCalledTimes(closes);
  expect(f.dom.surface.innerHTML).toBe(before.html);expect(JSON.stringify(f.core.view())).toBe(before.view);expect(f.core.view().undoDepth).toBe(3);
  expect(copy(f.dom.surface)).toBe(before.copy);
  // The layer is outside the editable surface, hidden from assistive technology and inert to the pointer.
  expect(f.dom.surface.contains(aids.overlay)).toBe(false);expect(aids.overlay.getAttribute("aria-hidden")).toBe("true");
  expect(document.head.querySelector("[data-breditor-editing-aids-styles]")!.textContent).toContain("pointer-events:none");
  expect(f.dom.surface.querySelector("[data-breditor-focused]")).toBeNull();
  aids.dispose();expect(aids.overlay.isConnected).toBe(false);expect(document.querySelector("[data-breditor-editing-aids-styles]")).toBeNull();
  expect(f.dom.surface.innerHTML).toBe(before.html);
  mountRichEditingAids(f.dom).dispose();
 });

 it("outlines and labels every rendered block kind through the catalog",()=>{
  const f=fixture(),aids=mountRichEditingAids(f.dom,{showBlocks:true});flush();
  const labels=Object.fromEntries([...aids.overlay.querySelectorAll<HTMLElement>(".breditor-aid-label")].map(label=>[label.dataset["aidLabel"],label.textContent]));
  expect(labels).toEqual({h:"Heading 2",p:"Paragraph",L:"Bulleted list",li:"List item",lp:"Paragraph",Q:"Quote",qp:"Paragraph",code:"Code block",tail:"Paragraph",empty:"Paragraph"});
  expect(aids.overlay.querySelectorAll(".breditor-aid-block")).toHaveLength(10);
  aids.dispose();
  const arabic=mountRichEditingAids(f.dom,{showBlocks:true,ui:arabicUi});flush();
  expect(arabic.overlay.querySelector('[data-aid-label="h"]')!.textContent).toBe("عنوان 2");
  arabic.dispose();
  // Every other rendered kind, read from real render() output (local and shared editors share the renderer).
  const surface=document.createElement("div"),ui=resolveRichUi();
  const doc=el("document","r",[el("ordered-list","ol",[el("list-item","oi",[el("paragraph","op",[t("1")])])],{start:1}),el("task-list","tl",[el("task-item","ti",[el("paragraph","tp",[t("todo")])],{checked:false})]),el("horizontal-rule","hr"),el("details","d",[el("details-summary","s",[t("More")]),el("paragraph","dp",[t("Body")])],{"details-open":true}),el("page-break","pb")]);
  doc.properties={"breditor/document-id":"room"};
  const value=presentationModel({format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"s",version:1},schemaFingerprint:"f",root:doc}),selection:null,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:1,grid:null,tables:[]} as unknown as RichView,"original");
  render(surface,value,{});
  const read=(block:string)=>richBlockLabel(surface.querySelector(`[data-rich-block="${block}"]`)!,ui);
  expect(["ol","oi","tl","ti","hr","d","s","pb"].map(read)).toEqual(["Numbered list","List item","Task list","Task","Horizontal line","Collapsible section","Section summary","Page break"]);
  const table=document.createElement("table"),caption=document.createElement("caption"),p=document.createElement("p");caption.append(p);table.append(caption);
  expect([richBlockLabel(table,ui),richBlockLabel(p,ui),richBlockLabel(document.createElement("figure"),ui),richBlockLabel(document.createElement("div"),ui)]).toEqual(["Table","Caption","Image","Block"]);
  expect(richUiStringsEn.aidsShowBlocks).toBe("Show blocks");
 });

 it("marks spaces, no-break spaces, tabs, hard breaks and block ends with configurable glyphs",()=>{
  const f=fixture(),aids=mountRichEditingAids(f.dom,{invisibles:true});flush();
  const count=(kind:string)=>markers(aids,kind).length;
  // "Title one", "a b c\td\ne", "x y": three spaces; one NBSP; one tab; the mid-text and trailing hard breaks.
  expect([count("space"),count("nbsp"),count("tab"),count("hardBreak")]).toEqual([3,1,1,2]);
  // One paragraph mark per text block (h, p, lp, qp, code, tail, empty).
  expect(count("blockEnd")).toBe(7);
  expect(markers(aids,"space")[0]!.textContent).toBe("·");expect(markers(aids,"nbsp")[0]!.textContent).toBe("°");expect(markers(aids,"blockEnd")[0]!.textContent).toBe("¶");
  aids.dispose();
  const custom=mountRichEditingAids(f.dom,{invisibles:true,kinds:["nbsp","blockEnd"],glyphs:{blockEnd:"⏎"}});flush();
  expect(markers(custom).map(marker=>marker.dataset["aidKind"]).sort()).toEqual(["blockEnd","blockEnd","blockEnd","blockEnd","blockEnd","blockEnd","blockEnd","nbsp"]);
  expect(markers(custom,"blockEnd")[0]!.textContent).toBe("⏎");
  // Composition suspends glyph painting so an IME never races repositioned markers.
  f.dom.surface.dispatchEvent(new Event("compositionstart"));flush();expect(markers(custom)).toHaveLength(0);
  f.dom.surface.dispatchEvent(new Event("compositionend"));flush();expect(markers(custom).length).toBe(8);
  custom.dispose();
  const bounded=mountRichEditingAids(f.dom,{invisibles:true,maxMarkers:4});flush();expect(markers(bounded)).toHaveLength(4);bounded.dispose();
 });

 it("marks zero-width characters, soft hyphens and Unicode line separators but not emoji joiners",()=>{
  const surface=document.createElement("div"),p=document.createElement("p");
  surface.className="breditor-rich-surface";p.dataset["richText"]="p";
  // ZWSP, soft hyphen, line separator, an emoji ZWJ sequence (one glyph), a bare ZWJ, word joiner, BOM, paragraph separator, ZWNJ.
  p.textContent="a\u200bb\u00adc\u2028d👩\u200d💻e\u200dx\u2060y\ufeffz\u2029w\u200cv";surface.append(p);document.body.append(surface);
  const kindsAt=(text:string)=>Array.from({length:text.length},(_,index)=>richInvisibleKindAt(text,index)).filter(Boolean);
  expect(kindsAt("a\u200bb")).toEqual(["zeroWidth"]);expect(richInvisibleKindAt("👩\u200d💻",2)).toBeUndefined();
  expect(richInvisibleKindAt("👍🏽\u200d",4)).toBeUndefined();expect(richInvisibleKindAt("❤\ufe0f\u200d",2)).toBeUndefined();
  expect(richInvisibleKindAt("e\u200d",1)).toBe("zeroWidth");expect(richInvisibleKindAt("\u200d",0)).toBe("zeroWidth");
  expect([richInvisibleKindAt("\u00ad",0),richInvisibleKindAt("\u2028",0),richInvisibleKindAt("\u2029",0),richInvisibleKindAt("x",0)]).toEqual(["softHyphen","softBreak","softBreak",undefined]);
  // Zero-advance characters get a narrow glyph centered on their position; others keep their own box.
  vi.spyOn(Range.prototype,"getClientRects").mockImplementation(function(this:Range){const text=(this.startContainer as Text).data??"",unit=text[this.startOffset]??"";return [rect(20+this.startOffset*6,12,/[\u200b-\u200d\u2060\ufeff\u00ad]/.test(unit)?0:6,16)] as unknown as DOMRectList;});
  const aids=mountRichEditingAids(surface,{invisibles:true});flush();
  const count=(kind:string)=>markers(aids,kind).length;
  expect([count("zeroWidth"),count("softHyphen"),count("softBreak"),count("blockEnd")]).toEqual([5,1,2,1]);
  expect(markers(aids,"zeroWidth").map(marker=>marker.textContent)).toEqual(["¦","¦","¦","¦","¦"]);
  expect([markers(aids,"softHyphen")[0]!.textContent,markers(aids,"softBreak")[0]!.textContent]).toEqual(["¬","↲"]);
  const zwsp=markers(aids,"zeroWidth")[0]!.style,width=16*0.4;
  expect([zwsp.left,zwsp.width]).toEqual([`${20+1*6-width/2}px`,`${width}px`]);
  // The surface text, and so every offset, is untouched.
  expect(p.textContent).toBe("a\u200bb\u00adc\u2028d👩\u200d💻e\u200dx\u2060y\ufeffz\u2029w\u200cv");expect(p.childNodes).toHaveLength(1);
  aids.dispose();
  const only=mountRichEditingAids(surface,{invisibles:true,kinds:["softHyphen"],glyphs:{softHyphen:"-"}});flush();
  expect(markers(only).map(marker=>[marker.dataset["aidKind"],marker.textContent])).toEqual([["softHyphen","-"]]);only.dispose();
 });

 it("picks a light or dark palette from the surface background",()=>{
  expect(richColorLuminance("rgb(255, 255, 255)")).toBeCloseTo(1);expect(richColorLuminance("rgb(0, 0, 0)")).toBe(0);
  expect(richColorLuminance("rgba(0, 0, 0, 0)")).toBeUndefined();expect(richColorLuminance("transparent")).toBeUndefined();
  expect(richColorLuminance("rgb(30 30 30 / 90%)")).toBeCloseTo(0.0129,3);
  const f=fixture(),aids=mountRichEditingAids(f.dom,{invisibles:true});flush();
  expect(aids.overlay.dataset["aidScheme"]).toBe("light");expect(richEditingAidsScheme(f.dom.surface)).toBe("light");
  // A host dark theme restyles the (default white) surface.
  f.dom.surface.style.backgroundColor="rgb(24, 26, 27)";aids.refresh();flush();
  expect(aids.overlay.dataset["aidScheme"]).toBe("dark");
  f.dom.surface.style.backgroundColor="rgb(250, 250, 250)";aids.refresh();flush();expect(aids.overlay.dataset["aidScheme"]).toBe("light");
  // A transparent surface takes the nearest opaque ancestor background.
  const outer=document.createElement("div"),bare=document.createElement("div");outer.style.backgroundColor="rgb(18, 18, 18)";outer.append(bare);document.body.append(outer);
  expect(richEditingAidsScheme(bare)).toBe("dark");outer.style.backgroundColor="rgba(18, 18, 18, 0.2)";expect(richEditingAidsScheme(bare)).toBe("light");
  const css=document.head.querySelector("[data-breditor-editing-aids-styles]")!.textContent!;
  for(const variable of ["--breditor-aid-ink","--breditor-aid-dark-ink","--breditor-aid-label-background","--breditor-aid-dark-label-background","--breditor-aid-outline","--breditor-aid-special-ink"])expect(css).toContain(variable);
  expect(css).toContain("forced-colors:active");expect(css).not.toContain("opacity");
  aids.dispose();
 });

 it("reads modern color spaces as browsers report them for dark themes",()=>{
  // Tailwind v4 neutral-900 and neutral-50, and the same darks in every other computed form.
  const dark=["oklch(0.205 0 0)","oklch(20.5% 0 0deg)","oklab(0.2 0.01 -0.02)","lab(10 0 0)","lch(12% 4 260)","color(srgb 0.1 0.1 0.12)","color(display-p3 0.1 0.1 0.12)","color(srgb-linear 0.01 0.01 0.01)","color(xyz-d65 0.01 0.012 0.02)","color(rec2020 0.1 0.1 0.1)","color(a98-rgb 0.1 0.1 0.1)","color(prophoto-rgb 0.1 0.1 0.1)","hsl(220 13% 9%)","hsl(220deg, 13%, 9%)","hwb(220 5% 90%)","oklch(0.2 0.02 260 / 0.9)"];
  for(const color of dark)expect(richColorLuminance(color),color).toBeLessThan(0.18);
  const light=["oklch(0.985 0 0)","lab(97 0 0)","color(srgb 0.98 0.98 0.98)","color(display-p3 1 1 1)","hsl(0 0% 98%)","hwb(0 95% 0%)","oklab(0.95 0 0)"];
  for(const color of light)expect(richColorLuminance(color),color).toBeGreaterThan(0.18);
  // Exact anchors: white and black in each space, and OKLab/sRGB agreement.
  expect(richColorLuminance("oklch(1 0 0)")).toBeCloseTo(1,4);expect(richColorLuminance("lab(100 0 0)")).toBeCloseTo(1,4);
  expect(richColorLuminance("color(srgb 1 1 1)")).toBeCloseTo(1,6);expect(richColorLuminance("oklab(0 0 0)")).toBe(0);
  expect(richColorLuminance("oklch(0.6279 0.2577 29.23)")).toBeCloseTo(richColorLuminance("rgb(255 0 0)")!,2);
  expect(richColorLuminance("hsl(120 100% 25%)")).toBeCloseTo(richColorLuminance("rgb(0 127.5 0)")!,6);
  // Mostly transparent, malformed or unresolved values are unknown, so the next ancestor decides.
  for(const color of ["oklch(0.2 0 0 / 0.2)","color(srgb 0 0 0 / 10%)","color(unknown 0 0 0)","oklch(0.2 0)","lab(x 0 0)","color-mix(in oklab, currentcolor, black)","none"])expect(richColorLuminance(color),color).toBeUndefined();
  expect(richColorLuminance("oklch(none 0 0)")).toBe(0);
 });

 it("repaints with the matching palette when the host theme or OS scheme changes",async()=>{
  // An OS scheme query the test can flip.
  const query=Object.assign(new EventTarget(),{matches:false,media:"(prefers-color-scheme: dark)"});
  const original=window.matchMedia;window.matchMedia=(()=>query) as unknown as typeof window.matchMedia;
  try{
   const f=fixture();f.dom.surface.style.background="transparent";
   const aids=mountRichEditingAids(f.dom,{invisibles:true});flush();
   expect(aids.overlay.dataset["aidScheme"]).toBe("light");
   // A host theme switch restyles an ancestor; no explicit aids.refresh() is needed.
   const painted=aids.overlay.firstElementChild;
   f.host.style.backgroundColor="oklch(0.205 0 0)";await Promise.resolve();flush();
   expect(aids.overlay.dataset["aidScheme"]).toBe("dark");
   // Only the palette attribute changed: the overlay was not rebuilt.
   expect(aids.overlay.firstElementChild).toBe(painted);
   f.host.style.backgroundColor="";await Promise.resolve();flush();
   expect(aids.overlay.dataset["aidScheme"]).toBe("light");
   // With every background transparent, a dark color-scheme root follows the OS preference as it changes.
   document.documentElement.style.colorScheme="light dark";await Promise.resolve();flush();
   expect(aids.overlay.dataset["aidScheme"]).toBe("light");
   query.matches=true;query.dispatchEvent(new Event("change"));flush();
   expect(aids.overlay.dataset["aidScheme"]).toBe("dark");
   aids.dispose();
   // Disposed aids no longer listen.
   query.matches=false;query.dispatchEvent(new Event("change"));f.host.style.backgroundColor="rgb(1, 1, 1)";await Promise.resolve();
   expect(frames.length).toBe(0);
  }finally{window.matchMedia=original;document.documentElement.style.colorScheme="";}
 });

 it("lists its toggle chords in the shortcut help registry while mounted",()=>{
  const f=fixture(),entries=()=>richActiveShortcuts({surface:f.dom.surface}).filter(entry=>entry.id.startsWith("ui:aids-"));
  const aids=mountRichEditingAids(f.dom,{ui:arabicUi});
  expect(entries().map(entry=>[entry.id,entry.group,entry.label,entry.keys])).toEqual([
   ["ui:aids-show-blocks","interface","إظهار الكتل",[{key:"B",primary:true,alt:true,shift:true}]],
   ["ui:aids-invisibles","interface",resolveRichUi(arabicUi).text("aidsInvisibles"),[{key:"P",primary:true,alt:true,shift:true}]],
  ]);
  aids.dispose();expect(entries()).toEqual([]);
  const quiet=mountRichEditingAids(f.dom,{shortcuts:false});expect(entries()).toEqual([]);quiet.dispose();
 });

 it("charges ordinary visible text to the character scan budget",()=>{
  const surface=document.createElement("div"),long=document.createElement("p"),later=document.createElement("p");
  surface.className="breditor-rich-surface";long.dataset["richText"]="long";later.dataset["richText"]="later";
  long.textContent=` ${"x".repeat(200_000)} `;later.textContent="a b";
  surface.append(long,later);document.body.append(surface);
  // Give late characters a visible box too, so geometry cannot hide an unbounded scan.
  const measure=vi.spyOn(Range.prototype,"getClientRects").mockReturnValue([rect(20,12,6,16)] as unknown as DOMRectList);
  const aids=mountRichEditingAids(surface,{invisibles:true,kinds:["space"]});flush();
  expect(measure).toHaveBeenCalledTimes(1);expect(markers(aids,"space")).toHaveLength(1);
  long.textContent="a b";aids.refresh();flush();
  expect(markers(aids,"space")).toHaveLength(2);
  aids.dispose();
 });

 it("rejects malformed options before mounting anything",()=>{
  const f=fixture();
  for(const options of [{kinds:["zero-width"]},{glyphs:{space:""}},{glyphs:{space:"12345"}},{glyphs:{tab:"\u0007"}},{glyphs:{other:"x"}},{maxMarkers:0},{maxMarkers:70000},{showBlocks:"yes"},{shortcuts:1},{nonce:""}])
   expect(()=>mountRichEditingAids(f.dom,options as never)).toThrow();
  expect(document.querySelector("[data-breditor-editing-aids]")).toBeNull();
  const aids=mountRichEditingAids(f.dom);expect(()=>mountRichEditingAids(f.dom)).toThrow("already mounted");aids.dispose();
  expect(()=>aids.setShowBlocks(true)).toThrow("disposed");
 });

 it("captures the toggle shortcuts before the editor so they never close a typing group",()=>{
  const f=fixture(),changes:unknown[]=[],aids=mountRichEditingAids(f.dom,{onChange:state=>changes.push(state)});
  const key=(code:string,init:KeyboardEventInit)=>{const event=new KeyboardEvent("keydown",{code,key:code.slice(3).toLowerCase(),bubbles:true,cancelable:true,...init});f.dom.surface.dispatchEvent(event);return event;};
  const toggled=key("KeyB",{ctrlKey:true,altKey:true,shiftKey:true});
  expect(toggled.defaultPrevented).toBe(true);expect(aids.state().showBlocks).toBe(true);
  key("KeyP",{metaKey:true,altKey:true,shiftKey:true});expect(aids.state().invisibles).toBe(true);
  expect(f.closeTypingGroup).not.toHaveBeenCalled();expect(f.contentCommands()).toEqual([]);
  expect(changes).toEqual([{showBlocks:true,invisibles:false,focus:false,minimap:false,disposed:false},{showBlocks:true,invisibles:true,focus:false,minimap:false,disposed:false}]);
  // Without Shift (or without Alt) the chord is the editor's, as before.
  key("KeyB",{ctrlKey:true,altKey:true});expect(aids.state().showBlocks).toBe(true);expect(f.closeTypingGroup).toHaveBeenCalled();
  aids.dispose();
  const off=mountRichEditingAids(f.dom,{shortcuts:false});key("KeyB",{ctrlKey:true,altKey:true,shiftKey:true});expect(off.state().showBlocks).toBe(false);off.dispose();
 });

 it("mounts accessible toggle buttons in the editor toolbar",()=>{
  const f=fixture(),aids=mountRichEditingAids(f.dom,{ui:arabicUi});
  expect(()=>mountRichEditingAidsControls(f.dom.surface,aids)).toThrow("outside editable content");
  const controls=mountRichEditingAidsControls(f.dom.toolbar,aids);
  const [blocks,invisibles]=[...controls.element.querySelectorAll("button")];
  expect(controls.element.getAttribute("role")).toBe("group");expect(controls.element.getAttribute("aria-label")).toBe("أدوات مساعدة للتحرير");expect(controls.element.dir).toBe("rtl");
  expect([blocks!.textContent,blocks!.getAttribute("aria-pressed"),blocks!.getAttribute("aria-keyshortcuts")]).toEqual(["إظهار الكتل","false","Control+Alt+Shift+B Meta+Alt+Shift+B"]);
  const down=new Event("pointerdown",{bubbles:true,cancelable:true});invisibles!.dispatchEvent(down);expect(down.defaultPrevented).toBe(true);
  invisibles!.click();expect(invisibles!.getAttribute("aria-pressed")).toBe("true");expect(aids.state().invisibles).toBe(true);
  aids.setShowBlocks(true);expect(blocks!.getAttribute("aria-pressed")).toBe("true");
  expect(f.contentCommands()).toEqual([]);
  controls.dispose();expect(f.dom.toolbar.contains(controls.element)).toBe(false);expect(aids.state().invisibles).toBe(true);
  aids.dispose();
 });

 it("marks only the innermost focused block with an attribute and never its text",()=>{
  const f=fixture(),text=f.dom.surface.textContent,aids=mountRichEditingAids(f.dom,{focus:true});
  const focusIn=(block:string)=>{const node=f.dom.surface.querySelector(`[data-rich-block="${block}"]`)!.firstChild!;document.getSelection()!.collapse(node,0);document.dispatchEvent(new Event("selectionchange"));};
  focusIn("lp");
  expect([...f.dom.surface.querySelectorAll(`[${richFocusedBlockAttribute}]`)].map(element=>(element as HTMLElement).dataset["richBlock"])).toEqual(["lp"]);
  focusIn("qp");
  expect([...f.dom.surface.querySelectorAll(`[${richFocusedBlockAttribute}]`)].map(element=>(element as HTMLElement).dataset["richBlock"])).toEqual(["qp"]);
  expect(f.dom.surface.textContent).toBe(text);
  aids.setFocus(false);expect(f.dom.surface.querySelector(`[${richFocusedBlockAttribute}]`)).toBeNull();
  aids.setFocus(true);expect(f.dom.surface.querySelectorAll(`[${richFocusedBlockAttribute}]`)).toHaveLength(1);
  aids.dispose();expect(f.dom.surface.querySelector(`[${richFocusedBlockAttribute}]`)).toBeNull();
  expect(f.contentCommands()).toEqual([]);
 });

 it("paints an inert, aria-hidden minimap of block boxes that scrolls the editor and nothing else",async()=>{
  const f=fixture(),surface=f.dom.surface,container=document.createElement("aside");document.body.append(container);
  // A 2000px-tall scrolled surface showing 600px; the minimap root measures 100×400.
  let scrollTop=0;
  Object.defineProperties(surface,{scrollHeight:{configurable:true,get:()=>2000},clientHeight:{configurable:true,get:()=>600},clientWidth:{configurable:true,get:()=>800},scrollTop:{configurable:true,get:()=>scrollTop,set:(value:number)=>{scrollTop=Math.max(0,Math.min(1400,value));}}});
  const before={html:surface.innerHTML,view:JSON.stringify(f.core.view()),copy:copy(surface)},closes=f.closeTypingGroup.mock.calls.length;
  for(const minimap of [null,{},{container:surface},{container:surface.firstElementChild},{container,maxBlocks:0},{container,visible:"yes"},{container,scroller:container}])
   expect(()=>mountRichEditingAids(f.dom,{minimap} as never)).toThrow();
  expect(container.childElementCount).toBe(0);expect(document.querySelector("[data-breditor-editing-aids]")).toBeNull();
  const plain=mountRichEditingAids(f.dom);expect(plain.minimap).toBeUndefined();expect(()=>plain.setMinimap(true)).toThrow("No minimap");plain.dispose();
  const changes:unknown[]=[];
  const aids=mountRichEditingAids(f.dom,{minimap:{container,scroller:surface},onChange:state=>changes.push(state)});
  const root=aids.minimap!;
  Object.defineProperties(root,{clientWidth:{configurable:true,get:()=>100},clientHeight:{configurable:true,get:()=>400}});
  for(const element of [root,root.firstElementChild!])Object.defineProperty(element,"getBoundingClientRect",{configurable:true,value:()=>rect(900,0,100,400)});
  flush();
  expect(aids.state()).toEqual({showBlocks:false,invisibles:false,focus:false,minimap:true,disposed:false});
  // Outside the surface, hidden from assistive technology, no text, ids, focusable or editable descendants.
  expect(container.contains(root)).toBe(true);expect(surface.contains(root)).toBe(false);expect(root.getAttribute("aria-hidden")).toBe("true");
  expect(root.textContent).toBe("");expect(root.querySelector("[id],[tabindex],[contenteditable],button,a,input")).toBeNull();
  // One box per rendered block (10 in the fixture), scaled by min(100/800, 400/2000) = 0.125.
  const boxes=[...root.querySelectorAll<HTMLElement>(".breditor-minimap-block")];
  expect(boxes).toHaveLength(surface.querySelectorAll("[data-rich-block]").length);expect(boxes).toHaveLength(10);
  expect(boxes[0]!.style.cssText).toBe("left: 1.25px; top: 1.25px; width: 50px; height: 2.5px;");
  expect(boxes.map(box=>box.dataset["minimapKind"])).toEqual(["heading","text","container","container","text","container","text","text","text","text"]);
  const indicator=root.querySelector<HTMLElement>(".breditor-minimap-viewport")!;
  expect([indicator.style.top,indicator.style.height]).toEqual(["0px","75px"]);
  // Pointer down below the indicator centers the viewport there; dragging follows; nothing reaches the owner.
  const pointer=(type:string,clientY:number,button=0)=>{const event=new MouseEvent(type,{bubbles:true,cancelable:true,clientY,button,buttons:type==="pointerup"||type==="pointercancel"?0:1});Object.defineProperty(event,"pointerId",{value:1});root.dispatchEvent(event);return event;};
  const down=pointer("pointerdown",200);expect(down.defaultPrevented).toBe(true);
  expect(scrollTop).toBe(1600-300);
  window.dispatchEvent(new Event("scroll"));flush();expect(indicator.style.top).toBe(`${1300*0.125}px`);
  pointer("pointermove",100);expect(scrollTop).toBe(500);pointer("pointerup",100);
  pointer("pointermove",300);expect(scrollTop).toBe(500);
  // Pressing inside the indicator keeps the grab offset (no jump).
  pointer("pointerdown",500*0.125+10);expect(scrollTop).toBe(500);pointer("pointermove",500*0.125+20);expect(scrollTop).toBe(580);pointer("pointercancel",0);
  const mouse=new MouseEvent("mousedown",{bubbles:true,cancelable:true});root.dispatchEvent(mouse);expect(mouse.defaultPrevented).toBe(true);
  expect(f.contentCommands()).toEqual([]);expect(f.closeTypingGroup).toHaveBeenCalledTimes(closes);
  expect(surface.innerHTML).toBe(before.html);expect(JSON.stringify(f.core.view())).toBe(before.view);expect(copy(surface)).toBe(before.copy);
  // DOM changes (local or peer renders) rebuild at most once per interval.
  const extra=document.createElement("p");extra.dataset["richBlock"]="x";extra.dataset["richText"]="x";surface.append(extra);await Promise.resolve();
  await new Promise(resolve=>setTimeout(resolve,RICH_MINIMAP_REBUILD_INTERVAL+20));flush();
  expect(root.querySelectorAll(".breditor-minimap-block")).toHaveLength(11);expect(root.dataset["minimapBlocks"]).toBe("11");
  extra.remove();
  // Hiding is presentation state only; the minimap is bounded by maxBlocks.
  aids.toggleMinimap();expect(root.hidden).toBe(true);expect(root.querySelectorAll(".breditor-minimap-block")).toHaveLength(0);
  expect(changes.at(-1)).toMatchObject({minimap:false});
  aids.setMinimap(true);flush();expect(root.querySelectorAll(".breditor-minimap-block")).toHaveLength(10);
  aids.dispose();expect(root.isConnected).toBe(false);expect(container.childElementCount).toBe(0);
  const bounded=mountRichEditingAids(f.dom,{minimap:{container,scroller:surface,maxBlocks:3,visible:false}});
  expect(bounded.state().minimap).toBe(false);
  Object.defineProperties(bounded.minimap!,{clientWidth:{get:()=>100},clientHeight:{get:()=>400}});
  bounded.setMinimap(true);flush();expect(bounded.minimap!.querySelectorAll(".breditor-minimap-block")).toHaveLength(3);
  bounded.dispose();
  expect(f.contentCommands()).toEqual([]);expect(surface.innerHTML).toBe(before.html);
  expect([richMinimapBlockKind(document.createElement("table")),richMinimapBlockKind(document.createElement("figure")),richMinimapBlockKind(document.createElement("hr")),richMinimapBlockKind(document.createElement("blockquote"))]).toEqual(["table","image","rule","container"]);
 });

 it("scales the minimap by width and scrolls the overview with a long document",()=>{
  const f=fixture(),surface=f.dom.surface,container=document.createElement("aside");document.body.append(container);
  // Scale: the container width, capped so the indicator is at most half the container; short content fits whole.
  expect(richMinimapScale(100,400,800,8000,600)).toBe(0.125);
  expect(richMinimapScale(100,100,200,8000,600)).toBeCloseTo(100/1200);
  expect(richMinimapScale(400,100,800,1000,600)).toBe(0.1);
  expect(richMinimapScale(0,400,800,8000,600)).toBe(0);
  // An 8000px-tall surface showing 600px in a 100×400 minimap: 0.125 by width (fitting the height would be 0.05),
  // so the 1000px overview overflows the container by 600px and scrolls over the 7400px editor scroll range.
  let scrollTop=0;
  Object.defineProperties(surface,{scrollHeight:{configurable:true,get:()=>8000},clientHeight:{configurable:true,get:()=>600},clientWidth:{configurable:true,get:()=>800},scrollTop:{configurable:true,get:()=>scrollTop,set:(value:number)=>{scrollTop=Math.max(0,Math.min(7400,value));}}});
  const before={html:surface.innerHTML,view:JSON.stringify(f.core.view())};
  const aids=mountRichEditingAids(f.dom,{minimap:{container,scroller:surface}}),root=aids.minimap!;
  Object.defineProperties(root,{clientWidth:{configurable:true,get:()=>100},clientHeight:{configurable:true,get:()=>400}});
  Object.defineProperty(root,"getBoundingClientRect",{configurable:true,value:()=>rect(900,0,100,400)});
  flush();
  const content=root.querySelector<HTMLElement>(".breditor-minimap-content")!,indicator=root.querySelector<HTMLElement>(".breditor-minimap-viewport")!;
  expect(root.querySelector<HTMLElement>(".breditor-minimap-block")!.style.cssText).toBe("left: 1.25px; top: 1.25px; width: 50px; height: 2.5px;");
  expect([content.style.width,content.style.height,content.style.top]).toEqual(["100px","1000px","0px"]);
  expect([indicator.style.top,indicator.style.height]).toEqual(["0px","75px"]);
  const px=(value:string)=>Number.parseFloat(value);
  // The overview offset is proportional to the scroll position: its bottom meets the container bottom at the end.
  scrollTop=3700;window.dispatchEvent(new Event("scroll"));flush();
  expect(content.style.top).toBe("-300px");expect(root.dataset["minimapOffset"]).toBe("300");expect(px(indicator.style.top)).toBeCloseTo(3700*0.125-300);
  scrollTop=7400;window.dispatchEvent(new Event("scroll"));flush();
  expect(content.style.top).toBe("-600px");expect(px(indicator.style.top)+px(indicator.style.height)).toBeCloseTo(400);
  // A press maps through the offset: at container y 200 with the overview at -600, content y (200+600)/0.125.
  const pointer=(type:string,clientY:number,id=1,buttons=type==="pointerup"?0:1)=>{const event=new MouseEvent(type,{bubbles:true,cancelable:true,clientY,button:0,buttons});Object.defineProperty(event,"pointerId",{value:id});root.dispatchEvent(event);return event;};
  pointer("pointerdown",200);expect(scrollTop).toBe(6400-300);
  // Dragging keeps the indicator under the grab point although the overview scrolls under the pointer.
  const grabbed=px(indicator.style.top);
  pointer("pointermove",150);expect(px(indicator.style.top)).toBeCloseTo(grabbed-50);
  pointer("pointermove",-1000);expect(scrollTop).toBe(0);expect(content.style.top).toBe("0px");
  pointer("pointermove",1000);expect(scrollTop).toBe(7400);pointer("pointerup",1000);
  expect(f.contentCommands()).toEqual([]);expect(surface.innerHTML).toBe(before.html);expect(JSON.stringify(f.core.view())).toBe(before.view);
  aids.dispose();
 });

 it("ends a stale minimap drag on the next press or a buttonless move, but not while another pointer holds capture",()=>{
  const f=fixture(),surface=f.dom.surface,container=document.createElement("aside");document.body.append(container);
  let scrollTop=0;
  Object.defineProperties(surface,{scrollHeight:{configurable:true,get:()=>2000},clientHeight:{configurable:true,get:()=>600},clientWidth:{configurable:true,get:()=>800},scrollTop:{configurable:true,get:()=>scrollTop,set:(value:number)=>{scrollTop=Math.max(0,Math.min(1400,value));}}});
  const aids=mountRichEditingAids(f.dom,{minimap:{container,scroller:surface}}),root=aids.minimap!;
  Object.defineProperties(root,{clientWidth:{configurable:true,get:()=>100},clientHeight:{configurable:true,get:()=>400}});
  Object.defineProperty(root,"getBoundingClientRect",{configurable:true,value:()=>rect(900,0,100,400)});
  // Pointer capture as the browser keeps it; `refuse` makes setPointerCapture fail as for an already released pointer.
  const captured=new Set<number>();let refuse=false;
  Object.assign(root,{setPointerCapture:(id:number)=>{if(refuse)throw new DOMException("gone","NotFoundError");captured.add(id);},hasPointerCapture:(id:number)=>captured.has(id),releasePointerCapture:(id:number)=>{captured.delete(id);}});
  flush();
  const pointer=(type:string,clientY:number,id:number,buttons=type==="pointerup"?0:1)=>{const event=new MouseEvent(type,{bubbles:true,cancelable:true,clientY,button:0,buttons});Object.defineProperty(event,"pointerId",{value:id});root.dispatchEvent(event);return event;};
  // A second pointer cannot take over a drag whose pointer still holds capture.
  pointer("pointerdown",200,1);expect(scrollTop).toBe(1300);expect(captured.has(1)).toBe(true);
  const ignored=pointer("pointerdown",20,2);expect(ignored.defaultPrevented).toBe(true);expect(scrollTop).toBe(1300);
  pointer("pointermove",20,2);expect(scrollTop).toBe(1300);
  pointer("pointermove",100,1);expect(scrollTop).toBe(500);pointer("pointerup",100,1);
  expect(root.hasAttribute("data-dragging")).toBe(false);expect(captured.size).toBe(0);
  // Without capture the release happens outside the minimap and never reaches it: the next press, from a new
  // pen or touch pointer, ends that drag and starts its own.
  refuse=true;
  pointer("pointerdown",300,3);expect(scrollTop).toBe(1400);expect(root.hasAttribute("data-dragging")).toBe(true);
  pointer("pointerdown",40,4);expect(scrollTop).toBe(20);expect(root.hasAttribute("data-dragging")).toBe(true);
  pointer("pointermove",300,3);expect(scrollTop).toBe(20);
  pointer("pointermove",80,4);expect(scrollTop).toBe(340);
  // The same pointer pressing again restarts too, and a move with no button held ends the missed drag.
  pointer("pointerdown",200,4);expect(scrollTop).toBe(1300);
  pointer("pointermove",100,4,0);expect(root.hasAttribute("data-dragging")).toBe(false);expect(scrollTop).toBe(1300);
  pointer("pointermove",20,4);expect(scrollTop).toBe(1300);
  expect(f.contentCommands()).toEqual([]);
  aids.dispose();
 });
});

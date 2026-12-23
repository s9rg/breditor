/**
 * DOM arrangement for a validated toolbar layout (docs/TOOLBAR_LAYOUT.md): rows, separators, dropdown
 * groups and the opt-in "Show more items" overflow, with one WAI-ARIA toolbar roving tab stop.
 *
 * It only moves and focuses the widgets `mountToolbarControl` built. Commands, readings, gating and focus
 * return stay with each widget and its coordinator; a group's state is aggregated from its members' last
 * Rust-derived readings, never computed independently.
 */
import {richChromeIsRtl,type RichUiLocale} from "./ui_locale.js";
import type {RichControlView} from "./toolbar_control_view.js";
import type {RichCompactToolbarCategory,RichToolbarPlan} from "./toolbar_layout.js";
import type {RichUiStringKey} from "./ui_locale.js";
/** Room (CSS px) a compact toolbar needs beyond its one-row width before it returns to the flat layout. */
const FIT_SLACK=16;
const compactCategoryLabels:Readonly<Record<RichCompactToolbarCategory,RichUiStringKey>>={insert:"menuInsert",edit:"menuEdit",format:"menuFormat",table:"menuTable",tools:"menuTools"};

/** Aggregated activation of a dropdown group, derived from its members. */
export type RichToolbarGroupActivation="active"|"mixed"|"inactive"|"stateless";
export interface RichToolbarLayoutState {
 /** Open popup: a group id, `"more"` for the overflow menu, or null. */
 readonly open:string|null;
 /** Top-level item keys (control ids, group ids) currently moved into the overflow menu, in order. In the
  * compact phone layout: every control id outside the primary row (Insert group and "Show more items"). */
 readonly overflow:readonly string[];
 /** True while the compact phone layout is active (default `compactToolbar`: toolbar narrower than its breakpoint and its controls too wide for one row). */
 readonly compact:boolean;
 readonly groups:Readonly<Record<string,Readonly<{enabled:boolean;activation:RichToolbarGroupActivation}>>>;
}
/** @internal Owned by one coordinator; listeners end with the coordinator's abort signal. */
export interface RichToolbarLayoutView {
 /** Re-applies roving tab stops and group state after the coordinator refreshed its controls. */
 update():void;
 /** Re-measures the single row and moves trailing items into or out of the overflow menu. */
 arrange():void;
 /** Opens every popup that holds control `id` (outermost first) without moving focus; false if none needed. */
 reveal(id:string):boolean;
 /** The current top-level roving stop (a control's own stop, or a group / "Show more items" button), if any is enabled. */
 stop():HTMLElement|undefined;
 state():RichToolbarLayoutState;
}
/** Scoped to laid-out coordinator toolbars. */
export const richToolbarLayoutStyles=`:is([data-breditor-rich],[data-breditor-shared]) [data-breditor-toolbar-layout]{display:block}:is([data-breditor-rich],[data-breditor-shared]) [data-breditor-toolbar-measure]{display:block;height:0;overflow:hidden}:is([data-breditor-rich],[data-breditor-shared]) .breditor-toolbar-row{display:flex;flex-wrap:wrap;align-items:end;gap:6px;min-width:0}:is([data-breditor-rich],[data-breditor-shared]) .breditor-toolbar-row+.breditor-toolbar-row{margin-top:6px}:is([data-breditor-rich],[data-breditor-shared]) [data-breditor-toolbar-layout=group-when-full]>.breditor-toolbar-row{flex-wrap:nowrap}:is([data-breditor-rich],[data-breditor-shared]) [data-breditor-toolbar-layout=group-when-full]>.breditor-toolbar-row>*{flex:none}:is([data-breditor-rich],[data-breditor-shared]) .breditor-toolbar-separator{align-self:stretch;width:1px;min-height:1.5em;background:#a5b9af;margin:0 2px}:is([data-breditor-rich],[data-breditor-shared]) .breditor-toolbar-popup>.breditor-toolbar-separator{width:auto;min-height:0;height:1px;margin:2px 0}:is([data-breditor-rich],[data-breditor-shared]) .breditor-toolbar-popup>.breditor-toolbar-separator:first-child{display:none}:is([data-breditor-rich],[data-breditor-shared]) :is(.breditor-toolbar-group,.breditor-toolbar-overflow){position:relative}:is([data-breditor-rich],[data-breditor-shared]) .breditor-toolbar-overflow[hidden]{display:none}:is([data-breditor-rich],[data-breditor-shared]) .breditor-toolbar-popup{position:absolute;top:100%;inset-inline-start:0;z-index:20;display:flex;flex-direction:column;align-items:stretch;gap:4px;margin-top:4px;padding:6px;min-width:max-content;background:#fff;color:#173d37;border:1px solid #a5b9af;border-radius:6px;box-shadow:0 4px 14px rgba(23,61,55,.18)}:is([data-breditor-rich],[data-breditor-shared]) .breditor-toolbar-overflow>.breditor-toolbar-popup{inset-inline-start:auto;inset-inline-end:0}:is([data-breditor-rich],[data-breditor-shared]) .breditor-toolbar-popup .breditor-toolbar-popup{position:static;margin:4px 0 0;box-shadow:none}:is([data-breditor-rich],[data-breditor-shared]) .breditor-toolbar-popup[hidden]{display:none}:is([data-breditor-rich],[data-breditor-shared]) .breditor-toolbar-popup .breditor-inline-control>button{flex:1;text-align:start}:is([data-breditor-rich],[data-breditor-shared]) [data-breditor-group-state=active]{background:#cde9dd}:is([data-breditor-rich],[data-breditor-shared]) [data-breditor-group-state=mixed]{border-style:dashed}:is([data-breditor-rich],[data-breditor-shared]) [data-breditor-toolbar-group-button]::after,:is([data-breditor-rich],[data-breditor-shared]) [data-breditor-toolbar-more]::after{content:" \\25BE"}:is([data-breditor-rich],[data-breditor-shared]) [data-breditor-toolbar-layout=compact]{position:relative}:is([data-breditor-rich],[data-breditor-shared]) [data-breditor-toolbar-layout=compact]>[data-breditor-toolbar-measure]{position:absolute;inset-inline:0;top:0}:is([data-breditor-rich],[data-breditor-shared]) [data-breditor-toolbar-compact]{display:flex;flex-wrap:nowrap;align-items:center;gap:6px;position:sticky;top:var(--breditor-compact-toolbar-top,0px);z-index:20}:is([data-breditor-rich],[data-breditor-shared]) [data-breditor-toolbar-compact]>.breditor-toolbar-row{flex:1 1 auto;min-width:0;flex-wrap:nowrap;align-items:center;overflow-x:auto;overscroll-behavior-x:contain;scrollbar-width:thin}:is([data-breditor-rich],[data-breditor-shared]) [data-breditor-toolbar-compact]>.breditor-toolbar-row>*{flex:none}:is([data-breditor-rich],[data-breditor-shared]) [data-breditor-toolbar-compact]>.breditor-toolbar-overflow{flex:none}:is([data-breditor-rich],[data-breditor-shared]) [data-breditor-toolbar-compact] :is(.breditor-toolbar-group,.breditor-toolbar-overflow){position:static}:is([data-breditor-rich],[data-breditor-shared]) [data-breditor-toolbar-compact] .breditor-toolbar-popup,:is([data-breditor-rich],[data-breditor-shared]) [data-breditor-toolbar-compact]>.breditor-toolbar-row>details.breditor-inline-control[open]{position:absolute;top:100%;inset-inline:0;z-index:21;margin-top:4px;min-width:0;max-height:var(--breditor-compact-popup-max-height,60vh);overflow-y:auto;overscroll-behavior:contain;box-sizing:border-box}:is([data-breditor-rich],[data-breditor-shared]) [data-breditor-toolbar-compact]>.breditor-toolbar-row>details.breditor-inline-control[open]{padding:6px 8px;box-shadow:0 4px 14px rgba(23,61,55,.18)}:is([data-breditor-rich],[data-breditor-shared]) [data-breditor-toolbar-compact]>.breditor-toolbar-overflow>.breditor-toolbar-popup{inset-inline:0}:is([data-breditor-rich],[data-breditor-shared]) [data-breditor-toolbar-compact] .breditor-toolbar-popup .breditor-toolbar-popup{position:static;max-height:none;overflow:visible;margin:4px 0 0;box-shadow:none}:is([data-breditor-rich],[data-breditor-shared]) [data-breditor-toolbar-compact] .breditor-toolbar-popup .breditor-inline-control{max-width:none}:is([data-breditor-rich],[data-breditor-shared]) [data-breditor-toolbar-compact] :is(button,summary,select,input:not([type=checkbox],[type=radio]),textarea){min-block-size:44px;min-inline-size:44px;box-sizing:border-box}:is([data-breditor-rich],[data-breditor-shared]) [data-breditor-toolbar-compact] summary{line-height:44px}`;

function controlStop(element:HTMLElement):HTMLElement|undefined{
 if(element.tagName==="DETAILS")return element.querySelector<HTMLElement>(":scope>summary")??undefined;
 const field=element.querySelector<HTMLElement>(":scope>label>input,:scope>label>select");if(field)return field;
 const button=element.querySelector<HTMLButtonElement>(":scope>button");return button&&!button.hidden?button:undefined;
}
function toolbarStopEnabled(stop:HTMLElement):boolean{
 return !(stop as HTMLButtonElement).disabled&&stop.getAttribute("aria-disabled")!=="true";
}

/** @internal Rove across direct widgets without changing a toolbar's default arrangement. */
export function wireFlatRichToolbar(toolbar:HTMLElement,signal:AbortSignal):{update():void;stop():HTMLElement|undefined}{
 const entries=[...toolbar.children].flatMap(element=>{
  const widget=element as HTMLElement,stop=controlStop(widget);
  if(!stop)return [];
  // Enter already applies an inline field. Its separate Apply button remains pointer-accessible.
  if(stop.tagName==="INPUT"||stop.tagName==="SELECT"){
   const apply=widget.querySelector<HTMLButtonElement>(":scope>button");if(apply)apply.tabIndex=-1;
  }
  return [{widget,stop}];
 });
 const enabledStops=()=>entries.filter(({widget,stop})=>!widget.hidden&&!stop.hidden&&toolbarStopEnabled(stop)).map(({stop})=>stop);
 let current:HTMLElement|undefined;
 const stop=(enabled=enabledStops())=>current&&enabled.includes(current)?current:enabled[0];
 const update=()=>{
  const selected=stop();
  for(const entry of entries){const tabIndex=entry.stop===selected?0:-1;if(entry.stop.tabIndex!==tabIndex)entry.stop.tabIndex=tabIndex;}
 };
 toolbar.addEventListener("focusin",event=>{
  const target=event.target as Node;
  const entry=entries.find(({widget})=>widget.contains(target));
  if(entry&&toolbarStopEnabled(entry.stop)){current=entry.stop;update();}
 },{signal});
 toolbar.addEventListener("keydown",event=>{
  if(event.defaultPrevented||event.isComposing||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
  const enabled=enabledStops(),target=event.target as HTMLElement,index=enabled.indexOf(target);
  if(index<0)return;
  const rtl=richChromeIsRtl(toolbar),forward=rtl?"ArrowLeft":"ArrowRight",backward=rtl?"ArrowRight":"ArrowLeft";
  let next:HTMLElement|undefined;
  if(target.tagName==="SELECT")return;
  if(target.tagName==="INPUT"&&(target as HTMLInputElement).type==="text"){
   // Preserve horizontal arrows for the field's caret. Up and Down continue through the toolbar.
   if(event.key==="ArrowDown")next=enabled[(index+1)%enabled.length];
   if(event.key==="ArrowUp")next=enabled[(index-1+enabled.length)%enabled.length];
  }else{
   // Native number inputs retain their Up/Down value controls.
   if(event.key===forward)next=enabled[(index+1)%enabled.length];
   if(event.key===backward)next=enabled[(index-1+enabled.length)%enabled.length];
   if(target.tagName!=="INPUT"&&event.key==="Home")next=enabled[0];
   if(target.tagName!=="INPUT"&&event.key==="End")next=enabled[enabled.length-1];
  }
  if(next){event.preventDefault();next.focus({preventScroll:true});}
 },{signal});
 return {update,stop};
}

interface Popup {readonly key:string;readonly wrapper:HTMLElement;readonly button:HTMLButtonElement;readonly popup:HTMLElement;readonly members:readonly RichControlView<unknown>[]}
let instances=0;

/** @internal Builds the laid-out toolbar inside `toolbar` (the coordinator's `role="toolbar"` element). */
export function arrangeRichToolbar<C>(o:{
 toolbar:HTMLElement;plan:RichToolbarPlan;ui:RichUiLocale;signal:AbortSignal;
 /** `layout` must be handed to `mountToolbarControl` so the widget leaves roving to the layout and reveals itself. */
 mount:(container:HTMLElement,id:string,layout:{reveal():void})=>RichControlView<C>;
 focusEditor:()=>void;
}):RichToolbarLayoutView{
 const {toolbar,plan,ui,signal}=o,d=toolbar.ownerDocument,realm=d.defaultView,prefix=`breditor-toolbar-${++instances}`;
 const keys=new Map<HTMLElement,string>(),popups:Popup[]=[],rows:HTMLElement[]=[];
 // Late-bound: widgets are mounted before the popup machinery below exists.
 const revealer=(id:string)=>({reveal:()=>{reveal(id);}});
 const compact=plan.compact,elements=new Map<string,HTMLElement>(),views=new Map<string,RichControlView<unknown>>();
 toolbar.dataset["breditorToolbarLayout"]=compact?"compact":plan.groupWhenFull?"group-when-full":"rows";toolbar.setAttribute("aria-orientation","horizontal");
 const measure=d.createElement("div");measure.dataset["breditorToolbarMeasure"]="";measure.setAttribute("aria-hidden","true");toolbar.append(measure);
 const disclosure=(key:string,label:string,kind:"group"|"more"):{wrapper:HTMLElement;button:HTMLButtonElement;popup:HTMLElement}=>{
  const wrapper=d.createElement("div"),button=d.createElement("button"),popup=d.createElement("div"),id=`${prefix}-${kind}-${key}`;
  button.type="button";button.id=id;button.textContent=label;button.setAttribute("aria-expanded","false");button.setAttribute("aria-controls",`${id}-popup`);
  popup.id=`${id}-popup`;popup.className="breditor-toolbar-popup";popup.setAttribute("role","group");popup.setAttribute("aria-labelledby",id);popup.hidden=true;
  wrapper.append(button,popup);return {wrapper,button,popup};
 };
 const separator=()=>{const element=d.createElement("span");element.className="breditor-toolbar-separator";element.setAttribute("role","separator");element.setAttribute("aria-orientation","vertical");return element;};
 for(const items of plan.rows){
  const row=d.createElement("div");row.className="breditor-toolbar-row";rows.push(row);toolbar.append(row);
  for(const item of items){
   if(item.kind==="separator"){row.append(separator());continue;}
   if(item.kind==="control"){const view=o.mount(row,item.id,revealer(item.id)),element=view.button.parentElement as HTMLElement;keys.set(element,item.id);elements.set(item.id,element);views.set(item.id,view as RichControlView<unknown>);continue;}
   const {wrapper,button,popup}=disclosure(item.id,item.label,"group");
   wrapper.className="breditor-toolbar-group";wrapper.dataset["breditorToolbarGroup"]=item.id;button.dataset["breditorToolbarGroupButton"]=item.id;row.append(wrapper);keys.set(wrapper,item.id);
   const members=item.items.map(id=>{const view=o.mount(popup,id,revealer(id));keys.set(view.button.parentElement as HTMLElement,id);return view as RichControlView<unknown>;});
   // The combined member state is also an accessible description, so assistive technology hears it on the button.
   const note=d.createElement("span");note.id=`${button.id}-state`;note.hidden=true;note.dataset["breditorToolbarGroupState"]="";wrapper.append(note);
   popups.push({key:item.id,wrapper,button,popup,members});
  }
 }
 let more:Popup|undefined;
 if(plan.groupWhenFull||compact){
  const label=ui.text("toolbarShowMoreItems"),{wrapper,button,popup}=disclosure("more",label,"more");
  wrapper.className="breditor-toolbar-overflow";wrapper.hidden=true;button.dataset["breditorToolbarMore"]="";
  // The compact menu sits after the scrolling primary row, so it stays in view however far that row scrolls. On a
  // phone it shows only an ellipsis; its accessible name stays the catalog label.
  if(compact){toolbar.append(wrapper);button.textContent="\u22EF";button.setAttribute("aria-label",label);button.title=label;}else rows[0]!.append(wrapper);
  more={key:"more",wrapper,button,popup,members:[]};popups.push(more);
 }
 // Compact categories: Insert is a group in the primary row, the others are disclosure sections inside "more".
 const categories:Popup[]=[];
 if(compact&&more)for(const category of compact.categories){
  const key=`compact-${category.id}`,{wrapper,button,popup}=disclosure(category.id,ui.text(compactCategoryLabels[category.id]),"group");
  wrapper.className="breditor-toolbar-group";wrapper.hidden=true;wrapper.dataset["breditorToolbarGroup"]=key;button.dataset["breditorToolbarGroupButton"]=key;
  if(category.id==="insert")rows[0]!.append(wrapper);else more.popup.append(wrapper);
  keys.set(wrapper,key);
  const note=d.createElement("span");note.id=`${button.id}-state`;note.hidden=true;note.dataset["breditorToolbarGroupState"]="";wrapper.append(note);
  const entry={key,wrapper,button,popup,members:category.items.map(id=>views.get(id)!)};popups.push(entry);categories.push(entry);
 }
 // Top-level compact popups hold form fields as well as buttons, so they are non-modal dialogs, not menus.
 for(const popup of compact?[more!,...categories.filter(category=>category.key==="compact-insert")]:[]){popup.button.setAttribute("aria-haspopup","dialog");popup.popup.setAttribute("role","dialog");}
 const popupOf=(wrapper:Element):Popup|undefined=>popups.find(item=>item.wrapper===wrapper);
 /** The one focusable element that represents an item in a roving sequence. */
 const stopOf=(element:Element):HTMLElement|undefined=>{
  if(!(element instanceof HTMLElement)||element.hidden)return undefined;
  const popup=popupOf(element);if(popup)return popup.button;
  return keys.has(element)?controlStop(element):undefined;
 };
 const enabled=toolbarStopEnabled;
 const stopsIn=(parent:Element)=>[...parent.children].map(stopOf).filter((stop):stop is HTMLElement=>stop!==undefined);
 const topStops=()=>{const stops=rows.flatMap(stopsIn);if(compact&&more){const stop=stopOf(more.wrapper);if(stop)stops.push(stop);}return stops;};
 let current:HTMLElement|undefined;
 const open=new Set<Popup>();
 const ancestors=(popup:Popup)=>popups.filter(other=>other!==popup&&other.popup.contains(popup.wrapper));
 const close=(popup:Popup,focus:"button"|"editor"|"none")=>{
  for(const inner of popups)if(inner!==popup&&popup.popup.contains(inner.wrapper)&&open.has(inner))close(inner,"none");
  if(open.delete(popup)){for(const panel of popup.popup.querySelectorAll<HTMLDetailsElement>(":scope>details[open]"))panel.open=false;popup.popup.hidden=true;popup.button.setAttribute("aria-expanded","false");settle();}
  if(focus==="button")popup.button.focus({preventScroll:true});else if(focus==="editor")o.focusEditor();
 };
 const closeAll=()=>{for(const popup of [...open])close(popup,"none");};
 const openPopup=(popup:Popup,focus:"first"|"last"|"none")=>{
  if(!enabled(popup.button))return;
  const keep=new Set(ancestors(popup));for(const other of [...open])if(other!==popup&&!keep.has(other))close(other,"none");
  open.add(popup);popup.popup.hidden=false;popup.button.setAttribute("aria-expanded","true");update();
  fitCompact();
  const list=stopsIn(popup.popup).filter(enabled),target=focus==="first"?list[0]:focus==="last"?list[list.length-1]:undefined;
  if(target){target.focus({preventScroll:true});scrollToStop(target);}
 };
 const activation=(members:readonly RichControlView<unknown>[]):{enabled:boolean;activation:RichToolbarGroupActivation}=>{
  const states=members.map(view=>view.state());
  return {enabled:states.some(state=>state.enabled),activation:states.some(state=>state.pressed===true)?"active":states.some(state=>state.pressed==="mixed")?"mixed":states.some(state=>state.pressed===false)?"inactive":"stateless"};
 };
 // The last item the user focused keeps the stop while enabled; otherwise the first enabled item has it.
 function currentStop(live=topStops().filter(enabled)):HTMLElement|undefined{return current&&live.includes(current)?current:live[0];}
 function update():void{
  if(signal.aborted)return;
  for(const popup of popups){
   if(popup===more)continue;
   const state=activation(popup.members);
   popup.button.setAttribute("aria-disabled",String(!state.enabled));popup.button.dataset["breditorGroupState"]=state.activation;
   const note=popup.wrapper.querySelector<HTMLElement>(":scope>[data-breditor-toolbar-group-state]"),said=state.activation==="active"?o.ui.text("toolbarGroupActive"):state.activation==="mixed"?o.ui.text("toolbarGroupMixed"):"";
   if(note){if(note.textContent!==said)note.textContent=said;if(said)popup.button.setAttribute("aria-describedby",note.id);else popup.button.removeAttribute("aria-describedby");}
   if(!state.enabled&&open.has(popup))close(popup,popup.wrapper.contains(d.activeElement)?"button":"none");
  }
  for(const element of toolbar.querySelectorAll<HTMLElement>(".breditor-toolbar-separator"))element.setAttribute("aria-orientation",element.parentElement?.classList.contains("breditor-toolbar-popup")?"horizontal":"vertical");
  const stops=topStops(),live=stops.filter(enabled);
  const focused=d.activeElement as HTMLElement|null;if(focused&&live.includes(focused))current=focused;
  const stop=currentStop(live);
  for(const candidate of stops)candidate.tabIndex=candidate===stop?0:-1;
  // Compact popups are non-modal dialogs: while one is open, Tab also walks its items (and the menu keeps a
  // keyboard-reachable scroll region). Elsewhere popup items are reached with the arrow keys only.
  for(const popup of popups)for(const stop of stopsIn(popup.popup))stop.tabIndex=compact&&open.has(popup)?0:-1;
  // A single-field control's stop is its field (Enter applies); its Apply button is not a second tab stop.
  for(const element of keys.keys())if(element.tagName!=="DETAILS"&&element.querySelector(":scope>label>input,:scope>label>select")){const apply=element.querySelector<HTMLButtonElement>(":scope>button");if(apply)apply.tabIndex=-1;}
 }
 const overflows=(row:HTMLElement):boolean=>{
  const box=row.getBoundingClientRect(),rtl=richChromeIsRtl(toolbar);
  return [...row.children].some(child=>{if((child as HTMLElement).hidden)return false;const rect=child.getBoundingClientRect();return rtl?rect.left<box.left-0.5:rect.right>box.right+0.5;});
 };
 let narrow=false,natural:number|undefined,stale=true,pending=false;
 /** One-row width of the flat toolbar's controls; valid only while the flat layout is shown. */
 const measureNatural=():number=>{
  const row=rows[0]!,px=(value:string|undefined)=>Number.parseFloat(value??"")||0;
  let sum=0,count=0;
  for(const child of row.children){
   if((child as HTMLElement).hidden)continue;
   const style=realm?.getComputedStyle(child);
   sum+=child.getBoundingClientRect().width+px(style?.marginLeft)+px(style?.marginRight);count++;
  }
  return sum+px(realm?.getComputedStyle(row).columnGap)*Math.max(0,count-1);
 };
 const contentWidth=(width:number):number=>{const style=realm?.getComputedStyle(toolbar),px=(value:string|undefined)=>Number.parseFloat(value??"")||0;return width-px(style?.paddingLeft)-px(style?.paddingRight)-px(style?.borderLeftWidth)-px(style?.borderRightWidth);};
 // An open popup or form keeps the current layout; the deferred fit decision runs once it closes.
 const busy=()=>open.size>0||!!toolbar.querySelector("details[open]");
 const settle=()=>{if(!pending||busy()||signal.aborted)return;pending=false;realm?.setTimeout(()=>{if(!signal.aborted&&compact&&more)arrangeCompact(compact,more,false);},0);};
 function arrangeCompact(layout:NonNullable<typeof compact>,menu:Popup,invalidate:boolean):void{
  if(invalidate)stale=true;
  const width=toolbar.getBoundingClientRect().width,below=width>0&&width<layout.breakpoint;
  let next=below;
  if(below&&layout.fit){
   if(busy()){pending=true;next=narrow;}
   else{
    const active=d.activeElement as HTMLElement|null,scroll=rows[0]!.scrollLeft,wasNarrow=narrow;
    // Measuring needs the flat layout: when the cached width is stale, switch to it within this task (nothing
    // paints in between), measure, and switch back if the controls still do not fit.
    if(narrow&&(stale||natural===undefined))switchCompact(layout,menu,false,active);
    if(!narrow){natural=measureNatural();stale=false;}
    // Compact to flat needs FIT_SLACK px of spare room, so the layout cannot oscillate at the boundary.
    const room=contentWidth(width);
    next=natural!>room+0.5||(wasNarrow&&natural!>room-FIT_SLACK);
    if(next&&wasNarrow&&!narrow){switchCompact(layout,menu,true,active);rows[0]!.scrollLeft=scroll;}
   }
  }
  if(next!==narrow)switchCompact(layout,menu,next,d.activeElement as HTMLElement|null);
  fitCompact();
 }
 function switchCompact(layout:NonNullable<typeof compact>,menu:Popup,next:boolean,active:HTMLElement|null):void{
  if(next===narrow)return;
  const inside=!!active&&toolbar.contains(active);
  closeAll();
  const row=rows[0]!;
  if(next){
   for(const id of layout.primary)row.append(elements.get(id)!);
   for(const [index,category] of layout.categories.entries()){
    const popup=categories[index]!;
    if(category.id==="insert")row.append(popup.wrapper);
    for(const id of category.items)popup.popup.append(elements.get(id)!);
    popup.wrapper.hidden=false;
   }
  }else{
   for(const item of plan.rows[0]!)if(item.kind==="control")row.append(elements.get(item.id)!);
   for(const popup of categories)popup.wrapper.hidden=true;
  }
  menu.wrapper.hidden=!next||!categories.some(popup=>menu.popup.contains(popup.wrapper));
  // Firefox makes a scrolling element a tab stop of its own; the row's roving stop already reaches its items.
  if(next)row.tabIndex=-1;else row.removeAttribute("tabindex");
  narrow=next;toolbar.toggleAttribute("data-breditor-toolbar-compact",next);
  update();
  // Moving a focused widget into a closed popup (or hiding the menu button) blurs it: keep keyboard users on the
  // button that now holds it, or on the toolbar's roving stop.
  if(inside&&active){
   const holder=popups.find(popup=>!popup.wrapper.hidden&&popup.popup.contains(active)&&!popups.some(outer=>outer!==popup&&outer.popup.contains(popup.wrapper)));
   const target=holder?.button??(active.isConnected&&!active.closest("[hidden]")?active:currentStop());
   if(target){if(d.activeElement!==target)target.focus({preventScroll:true});current=target;update();}
  }
 }
 /** Keeps open compact popups and forms inside the visual viewport, which shrinks under an on-screen keyboard. */
 function fitCompact():void{
  if(!compact||signal.aborted)return;
  const viewport=realm?.visualViewport;
  if(!narrow){toolbar.style.removeProperty("--breditor-compact-popup-max-height");toolbar.style.removeProperty("--breditor-compact-toolbar-top");return;}
  const top=viewport?viewport.offsetTop:0,bottom=viewport?viewport.offsetTop+viewport.height:realm?.innerHeight??0;
  toolbar.style.setProperty("--breditor-compact-toolbar-top",`${Math.max(0,Math.round(top))}px`);
  const available=Math.floor(bottom-toolbar.getBoundingClientRect().bottom-8);
  toolbar.style.setProperty("--breditor-compact-popup-max-height",`${Math.max(132,available)}px`);
 }
 /** Compact popups and the primary row scroll; reveal the focused item there without scrolling the page. */
 const scrollToStop=(stop:HTMLElement):void=>{if(narrow)stop.scrollIntoView?.({block:"nearest",inline:"nearest"});};
 function arrange(invalidate=true):void{
  if(signal.aborted||!more)return;
  if(compact){arrangeCompact(compact,more,invalidate);return;}
  const row=rows[0]!,active=d.activeElement as HTMLElement|null,inside=!!active&&toolbar.contains(active);
  const before=[...more.popup.children],wasOpen=[...open];
  for(const element of [...more.popup.children])row.insertBefore(element,more.wrapper);
  more.wrapper.hidden=true;
  if(overflows(row)){
   more.wrapper.hidden=false;
   while(overflows(row)){const last=more.wrapper.previousElementSibling;if(!last)break;more.popup.insertBefore(last,more.popup.firstChild);}
   for(let last=more.wrapper.previousElementSibling;last?.classList.contains("breditor-toolbar-separator");last=more.wrapper.previousElementSibling)more.popup.insertBefore(last,more.popup.firstChild);
  }
  more.wrapper.hidden=more.popup.childElementCount===0;
  // An open overflow menu stays open (with its nested groups and forms) unless its contents changed.
  const after=[...more.popup.children];
  if(wasOpen.length&&(after.length!==before.length||after.some((element,index)=>element!==before[index])))closeAll();
  else for(const popup of wasOpen){popup.popup.hidden=false;popup.button.setAttribute("aria-expanded","true");}
  update();
  // Moving a focused widget blurs it: keep keyboard users in the toolbar.
  if(inside&&active){if(more.popup.contains(active)&&(!open.has(more)||active.closest("[hidden]"))){current=more.button;update();more.button.focus({preventScroll:true});}else if(d.activeElement!==active)active.focus({preventScroll:true});}
 }
 toolbar.addEventListener("keydown",event=>{
  if(event.isComposing||event.defaultPrevented||event.ctrlKey||event.metaKey)return;
  const target=event.target as HTMLElement,rtl=richChromeIsRtl(toolbar),next=rtl?"ArrowLeft":"ArrowRight",previous=rtl?"ArrowRight":"ArrowLeft";
  const go=(stop:HTMLElement|undefined)=>{if(!stop)return;event.preventDefault();stop.focus({preventScroll:true});scrollToStop(stop);update();};
  const owner=popups.filter(popup=>open.has(popup)&&popup.popup.contains(target)).sort((a,b)=>a.popup.contains(b.popup)?1:-1)[0];
  const disclosed=popups.find(popup=>popup.button===target);
  // Alt+Down/Up is the menu-button chord on a disclosure button; everywhere else Alt keys stay native.
  if(event.altKey&&!(disclosed&&(event.key==="ArrowDown"||event.key==="ArrowUp")))return;
  // Compact menu sections rove with Up/Down like the menu's other items; Enter, Space or the forward arrow open one.
  const section=disclosed&&more&&compact&&categories.includes(disclosed)&&more.popup.contains(disclosed.wrapper)?disclosed:undefined;
  if(section&&!event.shiftKey&&!event.altKey&&event.key===next){event.preventDefault();openPopup(section,"first");return;}
  if(disclosed&&!event.shiftKey&&!(section&&!event.altKey&&(event.key==="ArrowDown"||event.key==="ArrowUp"))){
   if(event.key==="ArrowDown"){event.preventDefault();openPopup(disclosed,"first");return;}
   if(event.key==="ArrowUp"){event.preventDefault();openPopup(disclosed,"last");return;}
   if(event.key==="Escape"){event.preventDefault();if(open.has(disclosed))close(disclosed,"button");else{closeAll();o.focusEditor();}return;}
  }
  if(event.shiftKey)return;
  if(owner){
   // Fields keep Up/Down/Home/End: a select or number field for its value, a text field for its caret.
   if(target.tagName==="SELECT"||target.tagName==="INPUT"||target.tagName==="TEXTAREA")return;
   const list=stopsIn(owner.popup).filter(enabled),index=list.indexOf(target);if(index<0)return;
   if(event.key==="ArrowDown")go(list[(index+1)%list.length]);else if(event.key==="ArrowUp")go(list[(index-1+list.length)%list.length]);
   else if(event.key==="Home")go(list[0]);else if(event.key==="End")go(list[list.length-1]);
   return;
  }
  // As in the flat toolbar, a top-level text field keeps Left/Right for its caret, and Up/Down continue along the row.
  if(target.tagName==="INPUT"&&(target as HTMLInputElement).type==="text"&&(event.key==="ArrowDown"||event.key==="ArrowUp")){
   const list=topStops().filter(enabled),index=list.indexOf(target);
   if(index>=0)go(event.key==="ArrowDown"?list[(index+1)%list.length]:list[(index-1+list.length)%list.length]);
   return;
  }
  if(target.tagName==="INPUT"||target.tagName==="SELECT")return;
  const list=topStops().filter(enabled),index=list.indexOf(target);if(index<0)return;
  if(event.key===next)go(list[(index+1)%list.length]);else if(event.key===previous)go(list[(index-1+list.length)%list.length]);
  else if(event.key==="Home")go(list[0]);else if(event.key==="End")go(list[list.length-1]);
 },{signal});
 for(const popup of popups){
  // On a popup item, Escape belongs to the popup (back to its button) before the widget's own Escape,
  // which returns focus to the editor. Inside an open field form the widget keeps Escape.
  popup.popup.addEventListener("keydown",event=>{
   const target=event.target as HTMLElement,nested=popups.find(other=>other.button===target);
   if(event.key!=="Escape"||event.isComposing||!open.has(popup)||nested&&open.has(nested)||!stopsIn(popup.popup).includes(target))return;
   event.preventDefault();event.stopPropagation();close(popup,"button");
  },{capture:true,signal});
  // Mouse opening keeps the editor focus and native selection, exactly like a plain toolbar button. A touch
  // pointerdown is left alone: WebKit drops the tap's click when it is cancelled. The tap's compatibility
  // mousedown is cancelled below instead, which keeps the focus and selection in every engine.
  popup.button.addEventListener("pointerdown",event=>{if(event.button===0&&event.pointerType!=="touch")event.preventDefault();},{signal});
  popup.button.addEventListener("mousedown",event=>{if(event.button===0)event.preventDefault();},{signal});
  popup.button.addEventListener("click",event=>{
   if(!enabled(popup.button))return;
   if(open.has(popup)){close(popup,event.detail===0?"button":"none");return;}
   openPopup(popup,event.detail===0?"first":"none");
  },{signal});
  // A plain command closes its popups after the widget ran it and returned focus to the editor; forms stay open.
  popup.popup.addEventListener("click",event=>{
   const target=event.target as HTMLElement;
   if(target.tagName!=="BUTTON"||!keys.has(target.parentElement as HTMLElement)||target.closest("details")||popups.some(other=>other.button===target))return;
   for(const other of [...open])if(other.popup.contains(target))close(other,"none");
  },{signal});
 }
 toolbar.addEventListener("focusout",event=>{
  const related=event.relatedTarget as Node|null;if(related&&toolbar.contains(related))return;
  realm?.setTimeout(()=>{if(signal.aborted)return;const active=d.activeElement;for(const popup of [...open])if(!active||!popup.wrapper.contains(active))close(popup,"none");},0);
 },{signal});
 d.addEventListener("pointerdown",event=>{
  // A disclosure button's own click opens or closes popups; closing them here first would move that button
  // (a section of the compact menu) before the click lands.
  if(popups.some(popup=>popup.button.contains(event.target as Node)))return;
  for(const popup of [...open])if(!popup.wrapper.contains(event.target as Node))close(popup,"none");
 },{capture:true,signal});
 if(more){
  const Observer=(realm as (Window&{ResizeObserver?:typeof ResizeObserver})|null)?.ResizeObserver;
  if(Observer){
   // The zero-height sentinel changes size only with the toolbar's width, so arranging (which can change
   // the toolbar's height) never re-triggers the observer within one frame.
   let width=-1;const observer=new Observer(entries=>{const next=entries[entries.length-1]?.contentRect.width??-1;if(next===width)return;width=next;arrange(false);});
   observer.observe(measure);signal.addEventListener("abort",()=>observer.disconnect(),{once:true});
  }else realm?.addEventListener("resize",()=>{arrange(false);},{signal});
  if(compact){
   const viewport=realm?.visualViewport;
   if(viewport){viewport.addEventListener("resize",fitCompact,{signal});viewport.addEventListener("scroll",fitCompact,{signal});}
   // A primary-row form opens below the toolbar; size it to the visible viewport too.
   toolbar.addEventListener("toggle",()=>{fitCompact();settle();},{capture:true,signal});
   // Web fonts change the controls' widths, so the cached one-row width is measured again.
   d.fonts?.addEventListener("loadingdone",()=>{arrange();},{signal});
  }
 }
 function reveal(id:string):boolean{
  if(signal.aborted)return false;
  const element=[...keys].find(([,key])=>key===id)?.[0];if(!element)return false;
  const chain=popups.filter(popup=>popup.popup.contains(element)).sort((a,b)=>a.popup.contains(b.popup)?-1:1);
  for(const popup of chain)if(!open.has(popup))openPopup(popup,"none");
  return chain.length>0;
 }
 return {update,arrange,reveal,stop:()=>signal.aborted?undefined:currentStop(),state(){
  const groups:Record<string,Readonly<{enabled:boolean;activation:RichToolbarGroupActivation}>>={};
  for(const popup of popups)if(popup!==more)groups[popup.key]=Object.freeze(activation(popup.members));
  const overflow=compact?(narrow?compact.categories.flatMap(category=>category.items):[]):more?[...more.popup.children].flatMap(element=>{const key=keys.get(element as HTMLElement);return key===undefined?[]:[key];}):[];
  return Object.freeze({open:[...open].pop()?.key??null,overflow:Object.freeze([...overflow]),groups:Object.freeze(groups),compact:narrow});
 }};
}

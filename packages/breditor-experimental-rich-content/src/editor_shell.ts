/**
 * Opt-in editor shell (docs/EDITOR_SHELL.md): a WAI-ARIA menu bar, a keyboard shortcut help dialog and an empty-line
 * block menu. Like the selection toolbar and context menu, every command item is an admitted toolbar control borrowed
 * through RichContextUiHost (one widget, one Rust-derived state, one command path). Nothing here edits document DOM,
 * copies selection or format state, or publishes; the shell only shows, positions and focuses presentation.
 */
import {createRichStyleElement} from "./style_element.js";
import {defaultRichUi,richChromeIsRtl,type RichUiLocale,type RichUiStringKey} from "./ui_locale.js";
import {contextUiMounted,enabledView,itemOf,liveRange,owned,prepare,rove,mountRichSelectionToolbar,richMenuItemRole} from "./context_ui.js";
import type {RichContextControlView,RichContextUiHost,RichSelectionToolbar} from "./context_ui_types.js";
import {detectRichShortcutPlatform,formatRichShortcut,matchesRichShellShortcut,parseRichShellShortcut,registerRichPresentationShortcut,richActiveShortcuts,richShortcutGroups,type RichShortcutChord,type RichShortcutEntry,type RichShortcutGroup,type RichShortcutPlatform} from "./shortcut_registry.js";
import type {RichBalloonBlockLayout,RichBalloonBlockLayoutOptions,RichBlockToolbar,RichBlockToolbarOptions,RichFloatingMenu,RichFloatingMenuOptions,RichMenuBar,RichMenuBarMenu,RichMenuBarOptions,RichShortcutHelp,RichShortcutHelpOptions} from "./editor_shell_types.js";

/** Standard menus, filtered to what the editor's toolbar admits; empty menus are dropped. */
export const richMenuBarDefaults:readonly RichMenuBarMenu[]=Object.freeze([
 {id:"edit",controls:["undo","redo","edit-inside","delete-node","remove-node"]},
 {id:"insert",controls:["link","unlink","table","horizontal-rule","page-break","details","table-caption","bookmark","link-bookmark","remove-bookmark"]},
 {id:"format",controls:["bold","italic","underline","strike","code","subscript","superscript","highlight","text-color","background-color","text-size","font-family","clear-inline","paragraph","heading","h1","h2","h3","blockquote","unquote","code-block","bullet","numbered","tasks","unlist","indent","outdent","list-numbering","block-alignment","block-direction","block-indent","block-line-height","reset-block-layout"]},
 {id:"table",controls:["row","add-row","row-up","row-down","column","add-column","column-left","column-right","delete-row","delete-column","merge","split","header","column-width"]},
].map(menu=>Object.freeze({...menu,controls:Object.freeze(menu.controls)})));
/** Block insert controls offered at an empty paragraph, when admitted. */
export const richFloatingMenuDefaults:readonly string[]=Object.freeze(["heading","h1","h2","h3","bullet","numbered","tasks","blockquote","code-block","table","horizontal-rule","page-break","details"]);
const menuLabels:Readonly<Record<string,RichUiStringKey>>={edit:"menuEdit",insert:"menuInsert",format:"menuFormat",table:"menuTable",tools:"menuTools",help:"menuHelp"};
export const richEditorShellStyles=`[data-breditor-menubar]{display:flex;flex-wrap:wrap;gap:2px;align-items:center;padding:2px 4px;margin-bottom:4px;border-bottom:1px solid #a5b9af;background:#f7faf8;color:#173d37}[data-breditor-menubar]>.breditor-menubar-menu{position:relative}[data-breditor-menubar] [aria-haspopup=menu]{background:none;border:0;border-radius:4px;padding:4px 10px;font:inherit;color:inherit;cursor:pointer}[data-breditor-menubar] [aria-haspopup=menu]:hover,[data-breditor-menubar] [aria-expanded=true]{background:#e1eee8}[data-breditor-menubar] :focus-visible{outline:2px solid #2f7d68;outline-offset:1px}[data-breditor-menubar] [role=menu]{position:absolute;top:100%;inset-inline-start:0;z-index:1000;box-sizing:border-box;display:flex;flex-direction:column;align-items:stretch;gap:2px;min-width:200px;max-height:70vh;overflow:auto;padding:4px;background:#fff;border:1px solid #a5b9af;border-radius:6px;box-shadow:0 4px 14px rgba(23,61,55,.18)}[data-breditor-menubar] [role=menu][hidden]{display:none}[data-breditor-menubar] [role=menu] .breditor-inline-control{display:flex}[data-breditor-menubar] [role=menu] .breditor-inline-control[hidden]{display:none}[data-breditor-menubar] [role=menu] button{flex:1;text-align:start}[data-breditor-menubar] [role=menu] [aria-disabled=true]{opacity:.55}[data-breditor-shortcut-help]>dialog[open]{position:fixed;inset:0;box-sizing:border-box;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:0;border:0;background:transparent;color:inherit;display:flex;align-items:center;justify-content:center;outline:none}[data-breditor-shortcut-help]>dialog::backdrop{background:rgba(23,61,55,.35)}.breditor-shortcut-help-backdrop{position:absolute;inset:0}.breditor-shortcut-help-panel{position:relative;box-sizing:border-box;display:flex;flex-direction:column;gap:8px;width:min(640px,calc(100vw - 32px));max-height:calc(100vh - 32px);padding:16px;background:#fff;color:#173d37;border-radius:8px;box-shadow:0 8px 28px rgba(23,61,55,.3)}[data-breditor-shortcut-help] h2{margin:0;font-size:1.25em}[data-breditor-shortcut-help] h3{margin:12px 0 4px;font-size:1em}[data-breditor-shortcut-help] p{margin:0}.breditor-shortcut-help-body{overflow:auto}[data-breditor-shortcut-help] table{border-collapse:collapse;width:100%}[data-breditor-shortcut-help] th{text-align:start;font-weight:normal;padding:3px 8px 3px 0}[data-breditor-shortcut-help] td{text-align:end;white-space:nowrap}[data-breditor-shortcut-help] kbd{font:12px ui-monospace,SFMono-Regular,Menlo,monospace;border:1px solid #a5b9af;border-radius:4px;padding:1px 5px;background:#f2f5ef}[data-breditor-shortcut-help] [data-close]{align-self:flex-end;padding:6px 12px}
[data-breditor-shortcut-help] [data-shortcut-spoken]{position:absolute;inline-size:1px;block-size:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}`;

let sequence=0;
const leases=new WeakMap<HTMLElement,Set<string>>();
function lease(surface:HTMLElement,kind:string,what:string):()=>void{
 const used=leases.get(surface)??new Set<string>();if(used.has(kind))throw Error(`This editor already has a ${what}`);
 used.add(kind);leases.set(surface,used);let held=true;return ()=>{if(held){held=false;used.delete(kind);}};
}
function editorRoot(host:RichContextUiHost):HTMLElement|null{return host.surface.closest<HTMLElement>("[data-breditor-rich],[data-breditor-shared]")??host.surface.parentElement;}
function shellContainer(host:RichContextUiHost,container:HTMLElement|undefined,what:string):HTMLElement{
 const surface=host.surface,d=surface.ownerDocument;if(host.contextUiState().closed||!d.defaultView)throw Error(`${what} requires an open editor in a browsing context`);
 const root=container??editorRoot(host);
 if(!root||root.ownerDocument!==d||root===surface||surface.contains(root))throw Error(`${what} needs a container outside editable content in the editor document`);
 return root;
}
const only=(value:object,allowed:readonly string[],what:string)=>{for(const key of Object.keys(value))if(!allowed.includes(key))throw new TypeError(`Unknown ${what} option ${JSON.stringify(key)}`);};
const label=(value:unknown,what:string):string|undefined=>{if(value===undefined)return undefined;if(typeof value!=="string"||!value.trim()||value.length>256)throw new TypeError(`Expected ${what} to be a nonempty string of at most 256 characters`);return value;};
const reporter=(onError:((error:unknown)=>void)|undefined)=>(error:unknown)=>{try{onError?.(error);}catch{/* A host reporter cannot change editor ownership. */}};
/** Menu-role decoration of a borrowed widget. The shared widget keeps ownership of disabled and its toggle state. */
function decorateItem(view:RichContextControlView,hideDisabled:boolean):void{
 const item=itemOf(view),enabled=enabledView(view);view.element.hidden=hideDisabled&&!enabled;view.element.setAttribute("role","none");item.tabIndex=-1;
 if(item!==view.button){item.setAttribute("role","menuitem");return;}
 richMenuItemRole(item);
 if(enabled)item.removeAttribute("aria-disabled");else item.setAttribute("aria-disabled","true");
}
/** First-character typeahead with a short multi-character buffer, as in the WAI-ARIA menu patterns. */
function typeahead(realm:Window){
 let buffer="",timer=0,scope:HTMLElement|undefined;
 return (event:KeyboardEvent,list:readonly HTMLElement[],current:number,focus:(item:HTMLElement)=>void):boolean=>{
  if([...event.key].length!==1||event.key===" "||event.ctrlKey||event.metaKey||event.altKey||!list.length)return false;
  // A buffer never carries over from the menu bar into a menu (or between menus).
  if(scope!==list[0]){scope=list[0];buffer="";}
  realm.clearTimeout(timer);buffer+=event.key.toLocaleLowerCase();timer=realm.setTimeout(()=>{buffer="";},500);
  const start=buffer.length===1?current+1:Math.max(current,0);
  for(let step=0;step<list.length;step++){const item=list[(start+step)%list.length]!;if((item.textContent??"").trim().toLocaleLowerCase().startsWith(buffer)){event.preventDefault();focus(item);return true;}}
  return false;
 };
}

function resolveMenus(input:readonly RichMenuBarMenu[]|undefined,admitted:readonly string[],ui:RichUiLocale,help:boolean):{id:string;label:string;controls:readonly string[]}[]{
 if(input===undefined){
  const menus=richMenuBarDefaults.map(menu=>({id:menu.id,label:ui.text(menuLabels[menu.id]!),controls:Object.freeze(menu.controls.filter(id=>admitted.includes(id)))})).filter(menu=>menu.controls.length);
  if(help)menus.push({id:"help",label:ui.text("menuHelp"),controls:Object.freeze([])});
  if(!menus.length)throw Error("The editor admits no control for the standard menus; pass explicit menus");
  return menus;
 }
 if(!Array.isArray(input)||!input.length||input.length>12)throw new TypeError("Expected one to twelve menus");
 const ids=new Set<string>(),used=new Set<string>();
 return input.map(menu=>{
  if(menu===null||typeof menu!=="object")throw new TypeError("Expected a menu object");only(menu,["id","label","controls"],"menu");
  if(typeof menu.id!=="string"||!/^[a-z][a-z0-9-]{0,31}$/.test(menu.id)||ids.has(menu.id))throw new TypeError("Expected unique lowercase menu ids");ids.add(menu.id);
  const text=label(menu.label,`menu ${menu.id} label`)??(menuLabels[menu.id]?ui.text(menuLabels[menu.id]!):undefined);if(text===undefined)throw new TypeError(`Menu ${menu.id} needs a label`);
  if(!Array.isArray(menu.controls)||menu.controls.length>64)throw new TypeError(`Expected menu ${menu.id} controls to be an array of at most 64 ids`);
  for(const id of menu.controls){
   if(typeof id!=="string"||!id)throw new TypeError("Expected nonempty control ids");
   if(used.has(id))throw new TypeError(`Control ${id} appears in more than one menu`);used.add(id);
   if(!admitted.includes(id))throw Error(`Toolbar control ${id} is not admitted by this editor`);
  }
  if(!menu.controls.length&&!(help&&menu.id==="help"))throw new TypeError(`Menu ${menu.id} has no controls`);
  return {id:menu.id,label:text,controls:Object.freeze([...menu.controls])};
 });
}

/** WAI-ARIA menu bar of admitted controls. Alt+F9 (configurable) focuses it; Escape returns to the editor. */
export function mountRichMenuBar(host:RichContextUiHost,options:RichMenuBarOptions={}):RichMenuBar{
 if(options===null||typeof options!=="object")throw new TypeError("Expected menu bar options");
 only(options,["menus","container","label","focusShortcut","hideDisabled","help","onError"],"menu bar");
 if(options.hideDisabled!==undefined&&typeof options.hideDisabled!=="boolean")throw new TypeError("Expected boolean hideDisabled");
 if(options.help!==undefined&&(options.help===null||typeof options.help.open!=="function"))throw new TypeError("Expected help to be a mounted shortcut help dialog");
 const ui=host.uiLocale?.()??defaultRichUi,container=shellContainer(host,options.container,"Menu bar"),surface=host.surface,d=surface.ownerDocument,realm=d.defaultView!;
 const name=label(options.label,"menu bar label")??ui.text("menuBarLabel"),hideDisabled=options.hideDisabled===true,help=options.help;
 const focusKey=options.focusShortcut===null?null:parseRichShellShortcut(options.focusShortcut??"Alt+F9","menu bar focusShortcut");
 const menus=resolveMenus(options.menus,host.contextControlIds(),ui,!!help);
 const release=lease(surface,"menubar","menu bar"),abort=new AbortController(),signal=abort.signal,report=reporter(options.onError),prefix=`breditor-menubar-${++sequence}`;
 const element=d.createElement("div"),style=createRichStyleElement(d,richEditorShellStyles);
 element.dataset["breditorMenubar"]="";element.setAttribute("role","menubar");element.setAttribute("aria-label",name);element.setAttribute("aria-orientation","horizontal");ui.applyChrome(element);
 element.append(style);
 interface Menu {readonly id:string;readonly top:HTMLButtonElement;readonly popup:HTMLElement;readonly views:readonly RichContextControlView[];readonly extra:readonly HTMLButtonElement[]}
 let built:Menu[]=[];
 try{
  built=menus.map((menu,index)=>{
   const wrapper=d.createElement("div"),top=d.createElement("button"),popup=d.createElement("div");
   wrapper.className="breditor-menubar-menu";wrapper.setAttribute("role","none");wrapper.dataset["menu"]=menu.id;
   top.type="button";top.id=`${prefix}-${menu.id}`;top.textContent=menu.label;top.setAttribute("role","menuitem");top.setAttribute("aria-haspopup","menu");top.setAttribute("aria-expanded","false");top.setAttribute("aria-controls",`${prefix}-${menu.id}-menu`);top.tabIndex=index===0?0:-1;
   popup.id=`${prefix}-${menu.id}-menu`;popup.setAttribute("role","menu");popup.setAttribute("aria-labelledby",top.id);popup.setAttribute("aria-orientation","vertical");popup.hidden=true;
   wrapper.append(top,popup);element.append(wrapper);
   const views=menu.controls.map(id=>host.mountContextControl(popup,id,signal)),extra:HTMLButtonElement[]=[];
   if(help&&menu.id==="help"){const item=d.createElement("button");item.type="button";item.textContent=ui.text("menuKeyboardShortcuts");item.setAttribute("role","menuitem");item.tabIndex=-1;item.dataset["menuAction"]="keyboard-shortcuts";popup.append(item);extra.push(item);}
   return {id:menu.id,top,popup,views,extra};
  });
  container.insertBefore(element,container.querySelector(":scope>[role=toolbar]")??container.firstChild);
 }catch(error){abort.abort();element.remove();release();throw error;}
 const shortcuts=[...(focusKey?[registerRichPresentationShortcut(surface,{id:"ui:menubar",group:"interface",label:ui.text("shortcutFocusMenuBar"),keys:[focusKey]})]:[]),registerRichPresentationShortcut(surface,{id:"ui:escape",group:"interface",label:ui.text("shortcutLeaveUi"),keys:[{key:"Escape"}]})];
 let disposed=false,open:Menu|null=null,current=0,unsubscribe=()=>{};
 const find=typeahead(realm);
 // Roving tabindex inside an open popup: its focused item is the one tabbable item (a scrollable menu then has
 // focusable content, WCAG 2.1.1); decoration resets borrowed widgets to -1, so the active item is restored after it.
 const active=new Map<Menu,HTMLElement>();
 const decorate=()=>{for(const menu of built){for(const view of menu.views)decorateItem(view,hideDisabled);const item=active.get(menu);if(item)item.tabIndex=0;}};
 const items=(menu:Menu):HTMLElement[]=>[...menu.views.filter(view=>!view.element.hidden&&enabledView(view)).map(itemOf),...menu.extra];
 const focusItem=(menu:Menu,item:HTMLElement=menu.top)=>{
  item.focus({preventScroll:true});
  if(item===menu.top||d.activeElement!==item)return;
  const previous=active.get(menu);if(previous&&previous!==item)previous.tabIndex=-1;item.tabIndex=0;active.set(menu,item);
  // Reveal roving focus within the popup without moving the surrounding host page.
  const {popup}=menu,top=popup.getBoundingClientRect().top+popup.clientTop,bottom=top+popup.clientHeight;
  const itemBox=item.getBoundingClientRect();
  if(itemBox.top<top)popup.scrollTop+=itemBox.top-top;
  else if(itemBox.bottom>bottom)popup.scrollTop+=itemBox.bottom-bottom;
 };
 const tabbable=(index:number)=>{current=index;built.forEach((menu,i)=>{menu.top.tabIndex=i===index?0:-1;});};
 const closeMenu=(focus:"editor"|"top"|"none")=>{
  const menu=open;if(menu){open=null;const item=active.get(menu);if(item){item.tabIndex=-1;active.delete(menu);}for(const panel of menu.popup.querySelectorAll("details"))panel.open=false;menu.popup.hidden=true;menu.top.setAttribute("aria-expanded","false");}
  if(focus==="top")built[current]?.top.focus({preventScroll:true});else if(focus==="editor"&&!host.contextUiState().closed)host.focus();
 };
 const openMenu=(index:number,focus:"first"|"last"|"top"):boolean=>{
  if(disposed||host.contextUiState().closed)return false;const menu=built[index];if(!menu)return false;
  if(open!==menu)closeMenu("none");decorate();tabbable(index);menu.popup.hidden=false;menu.top.setAttribute("aria-expanded","true");open=menu;
  const list=items(menu),target=focus==="first"?list[0]:focus==="last"?list[list.length-1]:undefined;
  focusItem(menu,target);return true;
 };
 const focusBar=():boolean=>{if(disposed||host.contextUiState().closed)return false;decorate();built[current]!.top.focus({preventScroll:true});return true;};
 const update=()=>{
  if(disposed)return;
  try{
   if(host.contextUiState().closed){dispose();return;}
   decorate();if(!open)return;
   const active=d.activeElement as HTMLElement|null,list=items(open);
   if(active&&open.popup.contains(active)&&!list.includes(active)&&!active.closest("details"))focusItem(open,list[0]);
  }catch(error){report(error);}
 };
 function dispose():void{if(disposed)return;closeMenu("none");disposed=true;unsubscribe();abort.abort();element.remove();release();for(const free of shortcuts)free();}
 try{
  unsubscribe=host.subscribeContextUi(update);decorate();
  element.addEventListener("keydown",event=>{
   if(event.isComposing||event.defaultPrevented)return;
   const target=event.target as HTMLElement,rtl=richChromeIsRtl(element),next=rtl?"ArrowLeft":"ArrowRight",previous=rtl?"ArrowRight":"ArrowLeft",count=built.length;
   const top=built.findIndex(menu=>menu.top===target);
   if(top>=0){
    const move=(index:number)=>{event.preventDefault();const wasOpen=open!==null;if(wasOpen)openMenu(index,"top");else{tabbable(index);built[index]!.top.focus({preventScroll:true});}};
    if(event.key===next)move((top+1)%count);else if(event.key===previous)move((top-1+count)%count);
    else if(event.key==="Home")move(0);else if(event.key==="End")move(count-1);
    else if(event.key==="ArrowDown"||event.key==="Enter"||event.key===" "){event.preventDefault();openMenu(top,"first");}
    else if(event.key==="ArrowUp"){event.preventDefault();openMenu(top,"last");}
    else if(event.key==="Escape"){event.preventDefault();closeMenu("editor");}
    else if(event.key==="Tab")closeMenu("none");
    else if(find(event,built.map(menu=>menu.top),top,item=>item.focus({preventScroll:true}))){const index=built.findIndex(menu=>menu.top===d.activeElement);if(index>=0){if(open)openMenu(index,"top");else tabbable(index);}}
    return;
   }
   const owner=built.findIndex(menu=>menu.popup.contains(target));if(owner<0)return;
   const menu=built[owner]!,list=items(menu),index=list.indexOf(target);
   if(event.key==="Escape"){event.preventDefault();closeMenu("top");return;}
   if(event.key==="Tab"){
    // Keep native Tab within an open form. Otherwise start from the bar's tab stop
    // so hiding the focused menu item cannot change the surrounding tab order.
    if(!menu.popup.contains(target.closest("details[open]")))closeMenu("top");
    return;
   }
   // Keys inside a borrowed field form (inputs, selects, its Apply button) keep their own meaning.
   if(index<0)return;
   const go=(item:HTMLElement|undefined)=>{event.preventDefault();if(item)focusItem(menu,item);};
   if(event.key==="ArrowDown")go(list[(index+1)%list.length]);else if(event.key==="ArrowUp")go(list[(index-1+list.length)%list.length]);
   else if(event.key==="Home")go(list[0]);else if(event.key==="End")go(list[list.length-1]);
   else if(event.key===next||event.key===previous){if(target.tagName==="SUMMARY"&&(target.parentElement as HTMLDetailsElement).open)return;event.preventDefault();openMenu((owner+(event.key===next?1:-1)+count)%count,"first");}
   else find(event,list,index,item=>focusItem(menu,item));
  },{signal});
  for(const [index,menu] of built.entries()){
   // On a menu item, Escape belongs to the menu (back to its bar item) before the borrowed widget's own Escape,
   // which would otherwise return focus straight to the editor. Inside a field form the widget keeps Escape.
   menu.popup.addEventListener("keydown",event=>{if(event.key!=="Escape"||event.isComposing||!items(menu).includes(event.target as HTMLElement))return;event.preventDefault();event.stopPropagation();closeMenu("top");},{capture:true,signal});
   menu.top.addEventListener("click",()=>{if(open===menu)closeMenu("top");else openMenu(index,"top");},{signal});
   menu.top.addEventListener("pointerenter",()=>{if(open&&open!==menu)openMenu(index,"top");},{signal});
   for(const item of menu.extra)item.addEventListener("click",()=>{closeMenu("top");help?.open();},{signal});
   // A command closes the menu once its control ran and returned focus to the editor; refused forms stay open.
   menu.popup.addEventListener("click",event=>{if(menu.views.some(view=>view.button===event.target)&&!element.contains(d.activeElement))closeMenu("none");},{signal});
  }
  element.addEventListener("focusout",event=>{if(!owned(element,element,event.relatedTarget))realm.setTimeout(()=>{if(open&&!element.contains(d.activeElement))closeMenu("none");},0);},{signal});
  d.addEventListener("pointerdown",event=>{if(open&&!element.contains(event.target as Node))closeMenu("none");},{capture:true,signal});
  if(focusKey)(editorRoot(host)??surface).addEventListener("keydown",event=>{if(event.defaultPrevented||!matchesRichShellShortcut(event,focusKey))return;event.preventDefault();try{focusBar();}catch(error){report(error);}},{signal});
 }catch(error){dispose();throw error;}
 return {element,
  state:()=>Object.freeze({open:disposed?null:open?.id??null,disposed,menus:Object.freeze(menus.map(menu=>Object.freeze({...menu})))}),
  focus:focusBar,
  open(id){if(typeof id!=="string")throw new TypeError("Expected a menu id");const index=built.findIndex(menu=>menu.id===id);if(index<0)throw Error(`Unknown menu ${id}`);return openMenu(index,"first");},
  close(returnFocus=false){if(!disposed)closeMenu(returnFocus?"editor":"none");},
  dispose};
}

/** Modal keyboard shortcut reference built from the editor's active registry. Alt+0 (configurable) opens it. */
export function mountRichShortcutHelp(host:RichContextUiHost,options:RichShortcutHelpOptions={}):RichShortcutHelp{
 if(options===null||typeof options!=="object")throw new TypeError("Expected shortcut help options");
 only(options,["shortcut","platform","container","label","onError"],"shortcut help");
 if(options.platform!==undefined&&!["auto","apple","other"].includes(options.platform))throw new TypeError("Expected platform auto, apple or other");
 const ui=host.uiLocale?.()??defaultRichUi,container=shellContainer(host,options.container,"Shortcut help"),surface=host.surface,d=surface.ownerDocument,realm=d.defaultView!;
 const title=label(options.label,"shortcut help label")??ui.text("shortcutHelpTitle");
 const openKey:RichShortcutChord|null=options.shortcut===null?null:parseRichShellShortcut(options.shortcut??"Alt+0","shortcut help shortcut");
 const platform:RichShortcutPlatform=options.platform==="apple"||options.platform==="other"?options.platform:detectRichShortcutPlatform(realm);
 const release=lease(surface,"help","shortcut help dialog"),abort=new AbortController(),signal=abort.signal,report=reporter(options.onError),prefix=`breditor-shortcut-help-${++sequence}`;
 const element=d.createElement("div"),style=createRichStyleElement(d,richEditorShellStyles),dialog=d.createElement("dialog"),backdrop=d.createElement("div"),panel=d.createElement("div"),heading=d.createElement("h2"),intro=d.createElement("p"),body=d.createElement("div"),close=d.createElement("button");
 element.dataset["breditorShortcutHelp"]="";element.hidden=true;ui.applyChrome(element);backdrop.className="breditor-shortcut-help-backdrop";backdrop.setAttribute("aria-hidden","true");panel.className="breditor-shortcut-help-panel";
 dialog.setAttribute("role","dialog");dialog.setAttribute("aria-modal","true");dialog.setAttribute("aria-labelledby",`${prefix}-title`);dialog.setAttribute("aria-describedby",`${prefix}-intro`);
 heading.id=`${prefix}-title`;heading.tabIndex=-1;heading.setAttribute("autofocus","");heading.textContent=title;intro.id=`${prefix}-intro`;intro.textContent=ui.text("shortcutHelpIntro");
 body.className="breditor-shortcut-help-body";body.tabIndex=0;body.setAttribute("role","group");body.setAttribute("aria-labelledby",heading.id);
 close.type="button";close.dataset["close"]="";close.textContent=ui.text("shortcutHelpClose");
 panel.append(heading,intro,body,close);dialog.append(backdrop,panel);element.append(style,dialog);
 const groupLabels:Readonly<Record<RichShortcutGroup,RichUiStringKey>>={history:"shortcutGroupHistory",formatting:"shortcutGroupFormatting",blocks:"shortcutGroupBlocks",navigation:"shortcutGroupNavigation",commands:"shortcutGroupCommands",interface:"shortcutGroupInterface"};
 const shortcuts=[...(openKey?[registerRichPresentationShortcut(surface,{id:"ui:help",group:"interface",label:ui.text("shortcutOpenHelp"),keys:[openKey]})]:[]),registerRichPresentationShortcut(surface,{id:"ui:escape",group:"interface",label:ui.text("shortcutLeaveUi"),keys:[{key:"Escape"}]})];
 let disposed=false,isOpen=false,previous:HTMLElement|null=null,unsubscribe=()=>{};
 const entries=()=>richActiveShortcuts(host);
 const render=()=>{
  const list=entries();body.replaceChildren();
  if(!list.length){const empty=d.createElement("p");empty.textContent=ui.text("shortcutHelpEmpty");body.append(empty);return;}
  for(const group of richShortcutGroups){
   const members=list.filter(entry=>entry.group===group);if(!members.length)continue;
   const section=d.createElement("section"),title=d.createElement("h3"),table=d.createElement("table"),rows=d.createElement("tbody");
   section.dataset["group"]=group;title.id=`${prefix}-${group}`;title.textContent=ui.text(groupLabels[group]);section.setAttribute("aria-labelledby",title.id);
   for(const entry of members){
    const row=d.createElement("tr"),name=d.createElement("th"),keys=d.createElement("td");row.dataset["shortcut"]=entry.id;name.scope="row";name.textContent=entry.label;
    entry.keys.forEach((key,index)=>{
     if(index){const or=d.createElement("span");or.textContent=` ${ui.text("shortcutHelpOr")} `;keys.append(or);}
     const shown=formatRichShortcut(key,platform,ui),kbd=d.createElement("kbd");
     if(shown.text===shown.label)kbd.textContent=shown.text;
     else{
      const glyph=d.createElement("span"),spoken=d.createElement("span");
      glyph.textContent=shown.text;glyph.setAttribute("aria-hidden","true");
      spoken.textContent=shown.label;spoken.dataset["shortcutSpoken"]="";
      kbd.append(glyph,spoken);
     }
     keys.append(kbd);
    });
    row.append(name,keys);rows.append(row);
   }
   table.append(rows);section.append(title,table);body.append(section);
  }
 };
 const focusables=():HTMLElement[]=>[body,close];
 const readFocus=()=>{
  // Follow the dialog and editor roots, including closed roots, past retargeted shadow hosts.
  const roots=new Map<Element,ShadowRoot>();
  for(const owner of [element,surface]){
   let root=owner.getRootNode();
   while(root instanceof realm.ShadowRoot){
    roots.set(root.host,root);
    root=root.host.getRootNode();
   }
  }
  let active=d.activeElement;
  while(active){
   const child=roots.get(active)?.activeElement;
   if(!child)break;
   active=child;
  }
  return active;
 };
 const hasHostFocus=()=>{
  const active=readFocus();
  return !!active&&active!==d.body&&active!==d.documentElement&&!element.contains(active)&&!surface.contains(active);
 };
 const closeDialog=()=>{
  if(!isOpen)return;
  isOpen=false;
  const target=previous;previous=null;
  element.hidden=true;
  if(dialog.open)dialog.close();
  if(isOpen||host.contextUiState().closed||hasHostFocus())return;
  if(target&&target.isConnected&&target!==d.body&&!surface.contains(target))target.focus({preventScroll:true});
  // A connected opener may be disabled or hidden. Preserve any focus the host set during dismissal.
  if(!isOpen&&!host.contextUiState().closed&&!hasHostFocus())host.focus();
 };
 const openDialog=():boolean=>{
  if(disposed||host.contextUiState().closed||!element.isConnected)return false;if(isOpen)return true;
  const active=readFocus();previous=active instanceof realm.HTMLElement&&!element.contains(active)?active:null;
  render();isOpen=true;element.hidden=false;
  try{
   dialog.showModal();
   if(dialog.open)heading.focus({preventScroll:true});
   return dialog.open;
  }finally{
   isOpen=dialog.open;
   if(!isOpen){element.hidden=true;previous=null;}
  }
 };
 function dispose():void{if(disposed)return;closeDialog();disposed=true;unsubscribe();abort.abort();element.remove();release();for(const free of shortcuts)free();}
 try{
  container.append(element);
  unsubscribe=host.subscribeContextUi(()=>{if(!disposed&&host.contextUiState().closed)dispose();});
  dialog.addEventListener("keydown",event=>{
   if(event.isComposing)return;
   if(event.key==="Escape"){event.preventDefault();event.stopPropagation();closeDialog();return;}
   if(event.key!=="Tab")return;
   const active=readFocus();
   const list=focusables(),index=list.findIndex(item=>item===active);event.preventDefault();
   list[event.shiftKey?(index<=0?list.length-1:index-1):(index+1)%list.length]!.focus({preventScroll:true});
  },{signal});
  close.addEventListener("click",closeDialog,{signal});
  // The full-viewport dialog handles backdrop clicks without activating the host beneath it.
  backdrop.addEventListener("click",closeDialog,{signal});
  dialog.addEventListener("cancel",event=>{event.preventDefault();closeDialog();},{signal});
  dialog.addEventListener("close",()=>{if(!dialog.open)closeDialog();},{signal});
  if(openKey)(editorRoot(host)??surface).addEventListener("keydown",event=>{if(event.defaultPrevented||!matchesRichShellShortcut(event,openKey))return;event.preventDefault();try{openDialog();}catch(error){report(error);}},{signal});
 }catch(error){dispose();throw error;}
 return {element,
  state:()=>Object.freeze({open:isOpen&&!disposed,disposed,platform,shortcut:openKey?`Alt+${openKey.shift?"Shift+":""}${openKey.key}`:null}),
  entries,open:openDialog,close:closeDialog,dispose};
}

/** The caret's line box and the text direction there. Content direction, not chrome direction, decides which side
 * of the caret is the empty line: an RTL interface can edit LTR text and the reverse. */
function caretBox(surface:HTMLElement,range:Range|null):{left:number;top:number;bottom:number;rtl:boolean}|null{
 if(!range||!range.startContainer.isConnected||!surface.contains(range.startContainer))return null;
 const node=range.startContainer,owner=(node.nodeType===1?node as Element:node.parentElement)?.closest("[data-rich-block],[data-rich-text]")??(node.nodeType===1?node as Element:node.parentElement);
 const style=surface.ownerDocument.defaultView?.getComputedStyle(owner??surface),rtl=style?.direction==="rtl";
 const rects=typeof range.getClientRects==="function"?[...range.getClientRects()]:[],rect=rects.find(r=>r.height)??(typeof range.getBoundingClientRect==="function"?range.getBoundingClientRect():null);
 if(rect&&rect.height)return {left:rect.left,top:rect.top,bottom:rect.bottom,rtl};
 // An empty block often exposes no caret rect (Firefox): use its inline-start edge (the right edge in RTL text)
 // and its first line.
 const own=owner?.getBoundingClientRect(),box=own&&(own.width||own.height)?own:surface.getBoundingClientRect();
 const line=Number.parseFloat(style?.lineHeight??"")||Math.min(box.height,24);
 return {left:rtl?box.right:box.left,top:box.top,bottom:Math.min(box.bottom,box.top+line),rtl};
}
/** Tiptap FloatingMenu equivalent: block insert controls beside the caret of an empty paragraph. Never takes focus on its own. */
export function mountRichFloatingMenu(host:RichContextUiHost,options:RichFloatingMenuOptions={}):RichFloatingMenu{
 if(options.hideDisabled!==undefined&&typeof options.hideDisabled!=="boolean")throw new TypeError("Expected boolean hideDisabled");
 const {ui,d,element,views,ids,abort,release,report}=prepare(host,"floating-menu",options,richFloatingMenuDefaults),surface=host.surface,realm=d.defaultView!,signal=abort.signal,hideDisabled=options.hideDisabled!==false;
 element.setAttribute("role","toolbar");element.setAttribute("aria-label",options.label??ui.text("floatingMenuLabel"));element.setAttribute("aria-orientation","horizontal");
 const shortcuts=[registerRichPresentationShortcut(surface,{id:"ui:floating-menu",group:"interface",label:ui.text("shortcutFocusBlockMenu"),keys:[{key:"F10",alt:true}]}),registerRichPresentationShortcut(surface,{id:"ui:escape",group:"interface",label:ui.text("shortcutLeaveUi"),keys:[{key:"Escape"}]})];
 let disposed=false,visible=false,composing=false,dismissed:string|null=null,range:Range|null=null,unsubscribe=()=>{};
 const enabled=()=>views.filter(view=>!view.element.hidden&&enabledView(view));
 const hide=(restore:boolean)=>{const inside=element.contains(d.activeElement);element.hidden=true;visible=false;if(restore&&inside&&!host.contextUiState().closed)host.focus();};
 const update=()=>{
  if(disposed)return;
  try{
   const state=host.contextUiState();if(state.closed){dispose();return;}
   for(const view of views)view.element.hidden=hideDisabled&&!enabledView(view);
   const active=d.activeElement,inSurface=!!active&&(active===surface||surface.contains(active)),inside=!!active&&element.contains(active);
   if(dismissed!==null&&dismissed!==state.revision)dismissed=null;
   if(inSurface)range=liveRange(surface);
   const show=enabled().length>0&&!state.composing&&!composing&&!state.readOnly&&state.selection==="caret"&&state.emptyParagraph===true&&(inSurface||inside)&&dismissed===null;
   const box=show?caretBox(surface,range):null,bounds=surface.getBoundingClientRect();
   if(!box||box.bottom<bounds.top||box.top>bounds.bottom||box.bottom<0||box.top>realm.innerHeight){hide(true);return;}
   element.hidden=false;visible=true;
   const width=element.offsetWidth,height=element.offsetHeight,gap=16;
   const left=Math.min(Math.max(8,box.rtl?box.left-width-gap:box.left+gap),Math.max(8,realm.innerWidth-width-8)),top=Math.min(Math.max(8,(box.top+box.bottom)/2-height/2),Math.max(8,realm.innerHeight-height-8));
   element.style.left=`${Math.round(left)}px`;element.style.top=`${Math.round(top)}px`;
  }catch(error){report(error);}
 };
 const first=()=>enabled()[0];
 const dismiss=()=>{if(disposed)return;dismissed=host.contextUiState().revision;hide(true);};
 function dispose():void{if(disposed)return;disposed=true;unsubscribe();abort.abort();element.remove();release();for(const free of shortcuts)free();}
 try{
  unsubscribe=host.subscribeContextUi(update);
  d.addEventListener("selectionchange",update,{signal});
  d.addEventListener("focusin",update,{capture:true,signal});
  d.addEventListener("focusout",event=>{if(!owned(surface,element,event.relatedTarget))realm.setTimeout(update,0);},{capture:true,signal});
  surface.addEventListener("compositionstart",()=>{composing=true;update();},{signal});
  surface.addEventListener("compositionend",()=>{composing=false;update();},{signal});
  realm.addEventListener("scroll",update,{capture:true,passive:true,signal});
  realm.addEventListener("resize",update,{signal});
  surface.addEventListener("keydown",event=>{
   if(event.isComposing||composing)return;
   if(event.altKey&&event.key==="F10"&&visible){const item=first();if(item){event.preventDefault();itemOf(item).focus({preventScroll:true});}}
  },{signal});
  // Escape closes a visible toolbar before the editor sees the key (capture), so the editor's own Escape (leaving an
  // image caption or table cell) waits for the next press.
  surface.addEventListener("keydown",event=>{
   if(event.key!=="Escape"||event.isComposing||composing||!visible||event.defaultPrevented)return;
   event.preventDefault();dismiss();
  },{signal,capture:true});
  element.addEventListener("keydown",event=>{if(event.isComposing||event.defaultPrevented)return;if(event.key==="Escape"){event.preventDefault();dismiss();return;}if(richChromeIsRtl(element))rove(event,views,"ArrowLeft","ArrowRight");else rove(event,views,"ArrowRight","ArrowLeft");},{signal});
  // Background presses never move focus out of the text; control widgets own their own pointer policy.
  element.addEventListener("pointerdown",event=>{if(event.target===element)event.preventDefault();},{signal});
  update();
 }catch(error){dispose();throw error;}
 return {element,
  state:()=>Object.freeze({visible:visible&&!disposed,disposed,controls:ids}),
  focus(){if(disposed)return false;update();const item=visible?first():undefined;if(!item)return false;itemOf(item).focus({preventScroll:true});return true;},
  dismiss,refresh:update,dispose};
}

/** Default block-side controls, filtered to the admitted toolbar (paragraph types, lists, quotes and block layout). */
export const richBlockToolbarDefaults:readonly string[]=Object.freeze(["paragraph","heading","h1","h2","h3","bullet","numbered","tasks","unlist","blockquote","unquote","code-block","indent","outdent","block-alignment","block-direction"]);
const blockToolbarStyles=`[data-breditor-block-toolbar-button]{position:fixed;z-index:1000;box-sizing:border-box;display:flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:1px solid #a5b9af;border-radius:4px;background:#fff;color:#173d37;font:14px/1 system-ui,sans-serif;cursor:pointer}[data-breditor-block-toolbar-button][hidden]{display:none}[data-breditor-block-toolbar-button][aria-expanded=true]{background:#e1eee8}[data-breditor-block-toolbar-button]:focus-visible{outline:2px solid #2f7d68;outline-offset:1px}`;
/**
 * Block toolbar (CKEditor's block toolbar, the balloon-block "adjacent block command surface"): a button beside the
 * caret's non-empty block that opens a toolbar of configured, admitted block controls. The controls are the borrowed
 * toolbar widgets, so state, gating, the command path and focus return are the fixed toolbar's. Never takes focus on
 * its own; Alt+F10 or the button opens it, Escape closes it and returns focus to the text.
 */
export function mountRichBlockToolbar(host:RichContextUiHost,options:RichBlockToolbarOptions={}):RichBlockToolbar{
 if(options===null||typeof options!=="object")throw new TypeError("Expected block toolbar options");
 only(options,["controls","container","label","hideDisabled","onError"],"block toolbar");
 if(options.hideDisabled!==undefined&&typeof options.hideDisabled!=="boolean")throw new TypeError("Expected boolean hideDisabled");
 const {ui,d,element,views,ids,abort,release,report}=prepare(host,"block-toolbar",options,richBlockToolbarDefaults),surface=host.surface,realm=d.defaultView!,signal=abort.signal,hideDisabled=options.hideDisabled!==false;
 const name=options.label??ui.text("blockToolbarLabel"),id=`breditor-block-toolbar-${++sequence}`;
 element.id=id;element.setAttribute("role","toolbar");element.setAttribute("aria-label",name);element.setAttribute("aria-orientation","horizontal");
 const button=d.createElement("button"),style=createRichStyleElement(d,blockToolbarStyles),glyph=d.createElement("span");
 button.type="button";button.dataset["breditorBlockToolbarButton"]="";button.tabIndex=-1;button.hidden=true;button.setAttribute("aria-label",name);button.setAttribute("aria-haspopup","true");button.setAttribute("aria-expanded","false");button.setAttribute("aria-controls",id);
 glyph.setAttribute("aria-hidden","true");glyph.textContent="¶";button.append(glyph);element.append(style);ui.applyChrome(button);element.before(button);
 const registered=[registerRichPresentationShortcut(surface,{id:"ui:block-toolbar",group:"interface",label:ui.text("shortcutFocusBlockToolbar"),keys:[{key:"F10",alt:true}]}),registerRichPresentationShortcut(surface,{id:"ui:escape",group:"interface",label:ui.text("shortcutLeaveUi"),keys:[{key:"Escape"}]})];
 let disposed=false,visible=false,open=false,composing=false,block:string|null=null,range:Range|null=null,unsubscribe=()=>{};
 const enabled=()=>views.filter(view=>!view.element.hidden&&enabledView(view));
 const mine=(node:unknown)=>node instanceof Node&&(node===button||element.contains(node));
 const blockOf=(at:Range|null):HTMLElement|null=>{const node=at?.startContainer,start=node?(node.nodeType===1?node as Element:node.parentElement):null;const found=start?.closest<HTMLElement>("[data-rich-text],[data-rich-block]")??null;return found&&surface.contains(found)?found:null;};
 const close=(restore:boolean)=>{const inside=element.contains(d.activeElement);element.hidden=true;open=false;button.setAttribute("aria-expanded","false");if(restore&&inside&&!host.contextUiState().closed)host.focus();};
 const hide=(restore:boolean)=>{close(restore);button.hidden=true;visible=false;block=null;};
 const place=(target:HTMLElement)=>{
  // The button sits at the block's inline start, which follows the block's text direction, not the chrome's.
  const rect=target.getBoundingClientRect(),rtl=realm.getComputedStyle(target).direction==="rtl",size=button.offsetWidth||24,gap=8;
  const left=Math.min(Math.max(8,rtl?rect.right+gap:rect.left-size-gap),Math.max(8,realm.innerWidth-size-8)),top=Math.min(Math.max(8,rect.top),Math.max(8,realm.innerHeight-size-8));
  button.style.left=`${Math.round(left)}px`;button.style.top=`${Math.round(top)}px`;
  if(!open)return;
  const width=element.offsetWidth,height=element.offsetHeight,below=top+size+4;
  const panelTop=below+height>realm.innerHeight-8?Math.max(8,top-height-4):below,panelLeft=Math.min(Math.max(8,rtl?left+size-width:left),Math.max(8,realm.innerWidth-width-8));
  element.style.left=`${Math.round(panelLeft)}px`;element.style.top=`${Math.round(panelTop)}px`;
 };
 const update=()=>{
  if(disposed)return;
  try{
   const state=host.contextUiState();if(state.closed){dispose();return;}
   for(const view of views)view.element.hidden=hideDisabled&&!enabledView(view);
   const active=d.activeElement,inSurface=!!active&&(active===surface||surface.contains(active)),inside=mine(active);
   if(inSurface)range=liveRange(surface);
   // The empty-line block menu owns an empty paragraph when it is mounted; a text range belongs to the selection toolbar.
   const deferred=state.emptyParagraph===true&&contextUiMounted(surface,"floating-menu");
   const target=!state.composing&&!composing&&!state.readOnly&&state.selection==="caret"&&!deferred&&(inSurface||inside)&&enabled().length>0?blockOf(range):null;
   const box=target?.getBoundingClientRect(),bounds=surface.getBoundingClientRect();
   if(!target||!box||box.bottom<bounds.top||box.top>bounds.bottom||box.bottom<0||box.top>realm.innerHeight){hide(true);return;}
   const key=target.dataset["richText"]??target.dataset["richBlock"]??null;
   // Moving to another block closes an open toolbar: its controls would act on a block the user did not open it for.
   if(open&&key!==block)close(true);
   // A command returned focus to the text: the toolbar has done its job.
   if(open&&inSurface)close(false);
   block=key;button.hidden=false;visible=true;place(target);
  }catch(error){report(error);}
 };
 const show=():boolean=>{
  if(disposed)return false;update();if(!visible)return false;
  const first=enabled()[0];if(!first)return false;
  // Focus moves into the toolbar before it is positioned, so the "focus is back in the text" rule cannot close it.
  element.hidden=false;open=true;button.setAttribute("aria-expanded","true");itemOf(first).focus({preventScroll:true});update();
  return open;
 };
 function dispose():void{if(disposed)return;disposed=true;const inside=mine(d.activeElement);unsubscribe();abort.abort();button.remove();element.remove();release();for(const free of registered)free();if(inside&&!host.contextUiState().closed)host.focus();}
 try{
  unsubscribe=host.subscribeContextUi(update);
  d.addEventListener("selectionchange",update,{signal});
  d.addEventListener("focusin",update,{capture:true,signal});
  d.addEventListener("focusout",event=>{if(!(event.relatedTarget instanceof Node&&(event.relatedTarget===surface||surface.contains(event.relatedTarget)||mine(event.relatedTarget)))){realm.setTimeout(()=>{if(!mine(d.activeElement))close(false);update();},0);}},{capture:true,signal});
  surface.addEventListener("compositionstart",()=>{composing=true;update();},{signal});
  surface.addEventListener("compositionend",()=>{composing=false;update();},{signal});
  realm.addEventListener("scroll",update,{capture:true,passive:true,signal});
  realm.addEventListener("resize",update,{signal});
  surface.addEventListener("keydown",event=>{
   if(event.isComposing||composing||event.defaultPrevented||!visible||open)return;
   if(event.altKey&&event.key==="F10"&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&show())event.preventDefault();
  },{signal});
  element.addEventListener("keydown",event=>{if(event.isComposing||event.defaultPrevented)return;if(event.key==="Escape"){event.preventDefault();close(true);return;}if(richChromeIsRtl(element))rove(event,views,"ArrowLeft","ArrowRight");else rove(event,views,"ArrowRight","ArrowLeft");},{signal});
  element.addEventListener("pointerdown",event=>{if(event.target===element)event.preventDefault();},{signal});
  // The button never takes focus from the text: a press opens (or closes) the toolbar directly.
  button.addEventListener("pointerdown",event=>{event.preventDefault();},{signal});
  button.addEventListener("click",()=>{if(open)close(true);else show();},{signal});
  update();
 }catch(error){dispose();throw error;}
 return {element,button,
  state:()=>Object.freeze({visible:visible&&!disposed,open:open&&!disposed,block:disposed?null:block,disposed,controls:ids}),
  open:show,close:(returnFocus=true)=>{if(!disposed)close(returnFocus);},refresh:update,dispose};
}

/**
 * Balloon-block preset: the floating selection toolbar for text ranges, the empty-line block menu for new blocks and
 * the shortcut help, with the coordinator's fixed toolbar hidden (its controls stay admitted and borrowed). Add the
 * block drag handle (`mountRichBlockDrag` / `mountSharedBlockDrag`) for the CKEditor balloon-block handle.
 */
export function mountRichBalloonBlockLayout(host:RichContextUiHost,options:RichBalloonBlockLayoutOptions={}):RichBalloonBlockLayout{
 if(options===null||typeof options!=="object")throw new TypeError("Expected balloon layout options");
 only(options,["selectionToolbar","floatingMenu","blockToolbar","help","hideToolbar"],"balloon layout");
 if(options.blockToolbar!==undefined&&typeof options.blockToolbar!=="boolean"&&(options.blockToolbar===null||typeof options.blockToolbar!=="object"))throw new TypeError("Expected blockToolbar to be a boolean or block toolbar options");
 if(options.hideToolbar!==undefined&&typeof options.hideToolbar!=="boolean")throw new TypeError("Expected boolean hideToolbar");
 const mounted:{dispose():void}[]=[];let selectionToolbar:RichSelectionToolbar|null=null,floatingMenu:RichFloatingMenu|null=null,blockToolbar:RichBlockToolbar|null=null,help:RichShortcutHelp|null=null;
 try{
  if(options.selectionToolbar!==false){selectionToolbar=mountRichSelectionToolbar(host,options.selectionToolbar??{});mounted.push(selectionToolbar);}
  if(options.floatingMenu!==false){floatingMenu=mountRichFloatingMenu(host,options.floatingMenu??{});mounted.push(floatingMenu);}
  if(options.blockToolbar!==undefined&&options.blockToolbar!==false){blockToolbar=mountRichBlockToolbar(host,options.blockToolbar===true?{}:options.blockToolbar);mounted.push(blockToolbar);}
  if(options.help!==false){help=mountRichShortcutHelp(host,options.help??{});mounted.push(help);}
 }catch(error){for(const item of mounted.reverse())item.dispose();throw error;}
 // The coordinator's toolbar styles set `display`, so `hidden` alone would not hide it.
 const toolbar=options.hideToolbar===false?null:editorRoot(host)?.querySelector<HTMLElement>(":scope>[role=toolbar]")??null,wasHidden=toolbar?.hidden??false,display=toolbar?.style.getPropertyValue("display")??"",priority=toolbar?.style.getPropertyPriority("display")??"";
 if(toolbar){toolbar.hidden=true;toolbar.style.setProperty("display","none","important");}
 let disposed=false;
 return {selectionToolbar,floatingMenu,blockToolbar,help,dispose(){if(disposed)return;disposed=true;for(const item of [...mounted].reverse())item.dispose();if(toolbar&&toolbar.isConnected){toolbar.hidden=wasHidden;if(display)toolbar.style.setProperty("display",display,priority);else toolbar.style.removeProperty("display");}}};
}

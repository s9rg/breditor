/**
 * Opt-in emoji picker toolbar control (docs/EMOJI.md): search, categories (with a host-owned "Recently used"
 * list first), a skin-tone choice and an ARIA grid with a roving tab stop. Inserting an emoji is ordinary
 * text input through the owner's existing command path, exactly like the special-character picker; the
 * owner-agnostic spec is adapted to local owners here and to shared owners in `@breditor/collaboration`.
 */
import type {RichSelection,RichSelectionPolicy} from "./core.js";
import type {ActionContext,ToolbarControl} from "./actions.js";
import type {RichCommand} from "./commands.js";
import type {RichProductivityControlSpec} from "./formatting_productivity.js";
import type {RichControlPanelPort} from "./toolbar_control_view.js";
import type {RichUiLocale} from "./ui_locale.js";
import {createRichStyleElement} from "./style_element.js";
import {applyRichEmojiSkinTone,readRichEmojiRecent,readRichEmojiSkinTone,recordRichEmojiRecent,requireRichEmojiCatalog,requireRichEmojiSkinTone,richEmojiSkinTones,type RichEmoji,type RichEmojiCatalog,type RichEmojiRecentStore,type RichEmojiSkinTone,type RichEmojiSkinToneOption} from "./emoji.js";
import {richEmojiCategoryUiKeys,richEmojiToneUiKeys} from "./ui_locale_emoji.js";

export interface RichEmojiPickerOptions {
 readonly catalog:RichEmojiCatalog;
 /** Host-owned recently-used list; shown first when nonempty and updated after each insertion. */
 readonly recent?:RichEmojiRecentStore;
 /** Initial (and, as a function, current) host default skin tone. */
 readonly skinTone?:RichEmojiSkinToneOption;
 /** Called when the user picks another tone in the picker, so the host can remember it. */
 readonly onSkinTone?:(tone:RichEmojiSkinTone)=>void;
 /** Store and host callback failures (never block an insertion). */
 readonly onError?:(error:unknown)=>void;
}
/** Stable toolbar control id; label it through `RichUiOptions.controls.emoji`. */
export const richEmojiControlId="emoji";
const COLUMNS=8,RECENT="recent",recentValue=RECENT;
export const richEmojiPickerStyles=`:is([data-breditor-rich],[data-breditor-shared]) .breditor-emoji-picker{display:grid;gap:6px;min-width:280px}:is([data-breditor-rich],[data-breditor-shared]) .breditor-emoji-picker [role=grid]{display:grid;grid-template-columns:repeat(${COLUMNS},2.3em);gap:2px;max-height:15em;overflow:auto}:is([data-breditor-rich],[data-breditor-shared]) .breditor-emoji-picker [role=row]{display:contents}:is([data-breditor-rich],[data-breditor-shared]) .breditor-emoji-picker [role=gridcell]{font-size:1.25em;min-height:2em;padding:0;font-family:"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif}:is([data-breditor-rich],[data-breditor-shared]) .breditor-emoji-picker [role=gridcell]:focus{outline:2px solid #2d6a4f}`;

/** Catalog label of one category: built-in ids through the UI catalog, host ids by their own label. */
export function richEmojiCategoryLabel(ui:RichUiLocale,category:{readonly id:string;readonly label:string}):string{
 const key=(richEmojiCategoryUiKeys as Readonly<Record<string,keyof typeof ui.strings>>)[category.id];
 return key?ui.text(key):category.label;
}
/** Mount the picker body into a toolbar panel. `port.apply({value})` inserts through the owner's command path. */
export function mountRichEmojiPicker(body:HTMLElement,port:RichControlPanelPort,options:RichEmojiPickerOptions):void{
 const catalog=requireRichEmojiCatalog(options.catalog),d=body.ownerDocument,ui=port.ui,wrap=d.createElement("div");wrap.className="breditor-emoji-picker";
 const report=(error:unknown)=>{try{options.onError?.(error);}catch{/* Reporting never blocks the picker. */}};
 let tone:RichEmojiSkinTone="default";try{tone=readRichEmojiSkinTone(options.skinTone);}catch(error){report(error);}
 const unique=Math.random().toString(36).slice(2);
 const search=d.createElement("input");search.type="search";search.maxLength=64;search.setAttribute("aria-label",ui.text("emojiSearch"));search.placeholder=ui.text("emojiSearch");search.dataset["emojiSearch"]="";
 const select=d.createElement("select");select.setAttribute("aria-label",ui.text("emojiCategory"));select.dataset["emojiCategory"]="";
 const toneSelect=d.createElement("select");toneSelect.setAttribute("aria-label",ui.text("emojiSkinTone"));toneSelect.dataset["emojiSkinTone"]="";
 for(const value of richEmojiSkinTones){const option=d.createElement("option");option.value=value;option.textContent=ui.text(richEmojiToneUiKeys[value]);toneSelect.append(option);}
 toneSelect.value=tone;
 const grid=d.createElement("div");grid.setAttribute("role","grid");grid.setAttribute("aria-label",ui.text("emojiGrid"));grid.id=`breditor-emoji-${unique}`;
 search.setAttribute("aria-controls",grid.id);
 const status=d.createElement("p");status.setAttribute("role","status");status.setAttribute("aria-live","polite");status.className="breditor-emoji-picker-status";
 wrap.append(createRichStyleElement(d,richEmojiPickerStyles),search,select,toneSelect,grid,status);body.append(wrap);
 let filled=false;
 const fill=()=>{
  const current=filled?select.value:recentValue,recent=readRichEmojiRecent(catalog,options.recent,report);filled=true;
  select.replaceChildren();
  const add=(value:string,text:string)=>{const option=d.createElement("option");option.value=value;option.textContent=text;select.append(option);};
  if(recent.length)add(RECENT,ui.text("emojiCategoryRecent"));
  add("",ui.text("emojiAll"));
  for(const group of catalog.categories)add(group.id,richEmojiCategoryLabel(ui,group));
  select.value=[...select.options].some(option=>option.value===current)?current:"";
  return recent;
 };
 let cells:HTMLButtonElement[]=[],active=0;
 const focus=(index:number)=>{if(!cells.length)return;active=Math.max(0,Math.min(cells.length-1,index));cells.forEach((cell,i)=>cell.tabIndex=i===active?0:-1);cells[active]!.focus();};
 const draw=(recent:readonly RichEmoji[]=readRichEmojiRecent(catalog,options.recent,report))=>{
  const category=select.value;
  const matches=category===RECENT?(search.value.trim()?recent.filter(entry=>catalog.search(search.value).includes(entry)):recent):catalog.search(search.value,{category:category||null});
  grid.replaceChildren();cells=[];active=0;
  for(let start=0;start<matches.length;start+=COLUMNS){
   const row=d.createElement("div");row.setAttribute("role","row");
   for(const entry of matches.slice(start,start+COLUMNS)){
    const text=applyRichEmojiSkinTone(entry,tone),cell=d.createElement("button");cell.type="button";cell.setAttribute("role","gridcell");cell.tabIndex=cells.length===0?0:-1;
    cell.textContent=text;cell.title=entry.label;cell.dataset["emoji"]=text;cell.setAttribute("aria-label",entry.label);
    const index=cells.length;cell.addEventListener("click",()=>{active=index;port.apply({value:text});},{signal:port.signal});
    row.append(cell);cells.push(cell);
   }
   grid.append(row);
  }
  grid.setAttribute("aria-rowcount",String(Math.ceil(matches.length/COLUMNS)));grid.setAttribute("aria-colcount",String(COLUMNS));
  status.textContent=matches.length===0?ui.text("emojiEmpty"):matches.length===1?ui.text("emojiCountOne"):ui.text("emojiCount",{count:matches.length});
 };
 // The details panel reopens after each insertion: refresh the recent list whenever it opens.
 const details=body.closest("details");
 details?.addEventListener("toggle",()=>{if(details.open)draw(fill());},{signal:port.signal});
 search.addEventListener("input",()=>{if(select.value===RECENT&&search.value)select.value="";draw();},{signal:port.signal});
 select.addEventListener("change",()=>draw(),{signal:port.signal});
 toneSelect.addEventListener("change",()=>{
  try{tone=requireRichEmojiSkinTone(toneSelect.value);}catch{toneSelect.value=tone;return;}
  try{options.onSkinTone?.(tone);}catch(error){report(error);}
  draw();
 },{signal:port.signal});
 search.addEventListener("keydown",event=>{if(event.key==="ArrowDown"&&cells.length){event.preventDefault();focus(0);}else if(event.key==="Enter"&&cells.length){event.preventDefault();cells[0]!.click();}},{signal:port.signal});
 grid.addEventListener("keydown",event=>{
  const index=cells.indexOf(event.target as HTMLButtonElement);if(index<0)return;
  const row=Math.floor(index/COLUMNS),last=cells.length-1;let next:number|undefined;
  // Arrow keys follow the visual grid; under right-to-left chrome the columns are mirrored.
  const rtl=wrap.closest("[dir]")?.getAttribute("dir")?.toLowerCase()==="rtl";
  switch(event.key){
   case "ArrowRight":next=rtl?index-1:index+1;break;case "ArrowLeft":next=rtl?index+1:index-1;break;
   case "ArrowDown":next=index+COLUMNS<=last?index+COLUMNS:index;break;
   case "ArrowUp":if(index<COLUMNS){event.preventDefault();search.focus();return;}next=index-COLUMNS;break;
   case "Home":next=event.ctrlKey||event.metaKey?0:row*COLUMNS;break;
   case "End":next=event.ctrlKey||event.metaKey?last:Math.min(last,row*COLUMNS+COLUMNS-1);break;
   case "PageDown":next=Math.min(last,index+COLUMNS*4);break;case "PageUp":next=Math.max(0,index-COLUMNS*4);break;
   default:return;
  }
  event.preventDefault();focus(next);
 },{signal:port.signal});
 draw(fill());
}
type Selection=RichSelection|{kind:"document"}|null;
const isText=(selection:Selection):selection is Extract<RichSelection,{kind:"text"}>=>selection?.kind==="text";
/** Owner-agnostic picker control: insertion is the ordinary `insertText` intent of the productivity adapters. */
export function richEmojiControlSpec(options:RichEmojiPickerOptions):RichProductivityControlSpec{
 const input=options as unknown as Record<string,unknown>;
 for(const key of Object.keys(input))if(!["catalog","recent","skinTone","onSkinTone","onError"].includes(key))throw new TypeError(`Unknown emoji picker option ${JSON.stringify(key)}`);
 const catalog=requireRichEmojiCatalog(options.catalog);
 if(options.recent!==undefined&&(typeof options.recent?.read!=="function"||typeof options.recent?.write!=="function"))throw new TypeError("Expected a recent store with read() and write()");
 if(typeof options.skinTone!=="function")readRichEmojiSkinTone(options.skinTone);
 const report=(error:unknown)=>{try{options.onError?.(error);}catch{/* Reporting never blocks insertion. */}};
 return Object.freeze({id:richEmojiControlId,label:"Emoji",
  panel:(body:HTMLElement,port:RichControlPanelPort)=>mountRichEmojiPicker(body,port,options),
  read:()=>({kind:"unset" as const}),
  enabled:(selection:Selection,readOnly:boolean)=>!readOnly&&isText(selection),
  intent(fields:Readonly<Record<string,string>>,selection:Selection,readOnly:boolean){
   const text=fields["value"]??"";
   if(readOnly||!isText(selection)||!text)return null;
   const entry=catalog.resolve(text);if(!entry)throw new TypeError("Choose an emoji from the emoji catalog");
   recordRichEmojiRecent(catalog,options.recent,entry,report);
   return {kind:"insertText" as const,text};
  }});
}
/** Local toolbar control (one): the emoji picker for one owner. Text input is the owner's ordinary command. */
export function createRichEmojiToolbar<P extends RichSelectionPolicy="original">(core:object,options:RichEmojiPickerOptions):readonly ToolbarControl<P>[]{
 const spec=richEmojiControlSpec(options);
 return Object.freeze([Object.freeze({id:spec.id,label:spec.label,panel:spec.panel!,
  read:()=>spec.read(),
  enabled:(c:ActionContext<P>)=>spec.enabled(c.model.view.selection as Selection,c.model.view.readOnly===true),
  command(c:ActionContext<P>,_value?:string,fields:Readonly<Record<string,string>>={}):RichCommand|null{
   if(c.core!==undefined&&c.core!==core)throw Error("Emoji control belongs to a different Rust owner");
   const selection=c.model.view.selection as Selection,intent=spec.intent(fields,selection,c.model.view.readOnly===true);
   if(!intent||intent.kind!=="insertText"||!isText(selection))return null;
   const caret=selection.anchor.block===selection.focus.block&&selection.anchor.offset===selection.focus.offset;
   return caret?{kind:"insertPlainText",text:intent.text}:{kind:"replaceTextRange",data:{selection,text:intent.text}};
  }} satisfies ToolbarControl<P>)]);
}

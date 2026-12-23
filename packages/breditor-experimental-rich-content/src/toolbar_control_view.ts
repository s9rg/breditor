/** Shared DOM widgets only. Commands and authoritative state stay with their owner. */
import {defaultRichUi,type RichUiLocale,type RichUiStringKey} from "./ui_locale.js";
// Field kinds by tag name, not by realm globals: the view mounts in any window and in DOM shims without them.
const isTextArea=(node:unknown):node is HTMLTextAreaElement=>(node as Element|null)?.tagName==="TEXTAREA";
const isInput=(node:unknown):node is HTMLInputElement=>(node as Element|null)?.tagName==="INPUT";
const isSelect=(node:unknown):node is HTMLSelectElement=>(node as Element|null)?.tagName==="SELECT";
export interface RichToolbarField {
 readonly id:string;readonly label:string;
 /** `textarea` is a multi-line text field (for example a diagram or formula source). */
 readonly type:"text"|"number"|"select"|"textarea";
 readonly options?:readonly {readonly value:string;readonly label:string}[];
 readonly min?:number;readonly max?:number;readonly maxLength?:number;readonly placeholder?:string;
 /** Optional field dependency; disabled values are retained as draft but never block form validation. */
 readonly enabledWhen?:Readonly<{field:string;value:string}>;
}
export interface RichToolbarReading {
 readonly kind:"unavailable"|"unset"|"uniform"|"mixed";
 readonly values?:Readonly<Record<string,string>>;
 readonly pressed?:boolean|"mixed";
 /** Optional current choices for `select` fields whose options depend on the document (for example
  * the V4 bookmark list). Applied while no draft is open; the blank choice stays first. A choice with `text` is
  * shown through that catalog template (its `label` is the English text). */
 readonly options?:Readonly<Record<string,readonly RichToolbarChoice[]>>;
}
/** One document-dependent select choice. */
export interface RichToolbarChoice {
 readonly value:string;readonly label:string;
 readonly text?:Readonly<{key:RichUiStringKey;values?:Readonly<Record<string,string|number>>}>;
}
export interface RichControlPresentation<C> {
 readonly id:string;readonly label:string;readonly type?:"text"|"number";
 readonly fields?:readonly RichToolbarField[];readonly shortcut?:string;
 readonly mixedHint?:string;
 readonly read?:(context:C)=>RichToolbarReading;readonly value?:(context:C)=>string;
 /** Optional custom panel body (opt-in tools such as the special-character picker) instead of fields. */
 readonly panel?:(body:HTMLElement,port:RichControlPanelPort)=>void;
 /** Optional live preview of the form values (for example a formula or diagram), shown below the fields in a polite
  * live region and refreshed shortly after each edit. It must not change the document. */
 readonly preview?:(values:Readonly<Record<string,string>>,target:HTMLElement)=>void;
 /** Optional editor-surface attachment (format painter, Shift+F3). Implementations must be idempotent per surface. */
 readonly attach?:(port:RichControlAttachPort)=>void;
 /** Optional input aid mounted below the fields of a form control (for example handwriting capture). It may write
  * field values for review through `set`; it never changes the document. `signal` aborts when the panel closes. */
 readonly assist?:(container:HTMLElement,port:RichControlAssistPort)=>void;
}
/** Given to a form's input aid. `set` writes one field as if typed (the form becomes a draft and the preview updates). */
export interface RichControlAssistPort {readonly signal:AbortSignal;readonly ui:RichUiLocale;set(field:string,value:string):void}
/** Given to a custom panel body. `apply` runs the owner's command path exactly like the Apply button. */
export interface RichControlPanelPort {readonly signal:AbortSignal;readonly ui:RichUiLocale;apply(fields:Readonly<Record<string,string>>):void;close():void;enabled():boolean}
/** Given to a surface attachment. `run` syncs the native selection, then runs the owner's command path. */
export interface RichControlAttachPort {readonly surface:HTMLElement;readonly button:HTMLButtonElement;readonly signal:AbortSignal;readonly ui:RichUiLocale;run(fields:Readonly<Record<string,string>>):void;
 /** Activate the control exactly like its toolbar button (opens a panel control and focuses it). */
 activate():void}
export interface RichControlView<C> {
 readonly button:HTMLButtonElement;readonly control:RichControlPresentation<C>;
 refresh(context:C,enabled:boolean,stamp:string):void;
 activate():void;
 /** Last refreshed gate and Rust-derived pressed reading; read-only input for aggregated presentations. */
 state():Readonly<{enabled:boolean;pressed:boolean|"mixed"|undefined}>;
}
type ToolbarStamp=string|Readonly<{documentJson:string;metadataJson:string}>;
/** @internal Local coordinator snapshot. Keep the document string separate from detached metadata. */
export function snapshotToolbarView(view:{documentJson:string}):ToolbarStamp {
 const field=Object.getOwnPropertyDescriptor(view,"documentJson");
 // Structural host views can supply their own JSON representation.
 if(!field?.enumerable||typeof field.value!=="string"||"toJSON" in view&&typeof view.toJSON==="function")return JSON.stringify(view);
 return {documentJson:field.value,metadataJson:JSON.stringify({...view,documentJson:null})};
}
function sameToolbarStamp(left:ToolbarStamp,right:ToolbarStamp):boolean {
 // A revision or policy change can reject a dirty draft before comparing the full document strings.
 return left===right||typeof left!=="string"&&typeof right!=="string"&&
  left.metadataJson===right.metadataJson&&left.documentJson===right.documentJson;
}
/** @internal Rich layout code still sees the public string-stamp widget contract. */
export interface LocalRichControlView<C> extends RichControlView<C> {
 refresh(context:C,enabled:boolean,stamp:ToolbarStamp):void;
}
/** Scoped to coordinator toolbar widgets, never document content. */
export const toolbarControlStyles=`:is([data-breditor-rich],[data-breditor-shared]) .breditor-inline-control{display:inline-flex;gap:4px;align-items:end;flex-wrap:wrap;max-width:100%}:is([data-breditor-rich],[data-breditor-shared]) details.breditor-inline-control{display:block;border:1px solid #a5b9af;border-radius:4px;padding:5px 8px;background:white}:is([data-breditor-rich],[data-breditor-shared]) .breditor-inline-control summary{cursor:pointer;font-size:13px}:is([data-breditor-rich],[data-breditor-shared]) .breditor-inline-control summary{line-height:24px}@media (pointer:coarse){:is([data-breditor-rich],[data-breditor-shared]) .breditor-inline-control summary{line-height:44px}}:is([data-breditor-rich],[data-breditor-shared]) .breditor-inline-control input{box-sizing:border-box}:is([data-breditor-rich],[data-breditor-shared]) details.breditor-inline-control[open]{flex:1 1 100%}:is([data-breditor-rich],[data-breditor-shared]) .breditor-inline-control[open]>:not(summary){margin-top:6px}:is([data-breditor-rich],[data-breditor-shared]) .breditor-inline-control select{padding:5px;max-width:min(180px,calc(100vw - 3rem))}:is([data-breditor-rich],[data-breditor-shared]) .breditor-inline-control small{display:block;max-width:210px}:is([data-breditor-rich],[data-breditor-shared]) .breditor-inline-control small[hidden]{display:none}:is([data-breditor-rich],[data-breditor-shared]) .breditor-inline-control [aria-pressed=true]{background:#cde9dd}:is([data-breditor-rich],[data-breditor-shared]) .breditor-inline-control [aria-pressed=mixed]{border-style:dashed}:is([data-breditor-rich],[data-breditor-shared]) .breditor-inline-control[data-stale]{outline:2px dashed #aa6b20}`;
type ToolbarControlHooks<S extends ToolbarStamp>={
 prefix:"rich"|"shared";signal:AbortSignal;sync:()=>void;stamp:()=>S;
 /** Optional chrome catalog; omitted keeps the English defaults. */
 ui?:RichUiLocale;
 run:(value:string|undefined,fields:Readonly<Record<string,string>>)=>void;
 attempt:(work:()=>void)=>void;focus:()=>void;
 /** The owning editing surface; required only by controls with `attach`. */
 surface?:HTMLElement;
 /** Set by a toolbar layout (docs/TOOLBAR_LAYOUT.md): it owns the roving tab stop, and `reveal` opens the
  * popups holding this widget before a shortcut or attachment opens its panel. */
 layout?:{reveal():void};
};
export function mountToolbarControl<C>(toolbar:HTMLElement,source:RichControlPresentation<C>,hooks:ToolbarControlHooks<string>):RichControlView<C>{
 return mountToolbarControlWithSnapshot(toolbar,source,hooks);
}
/** @internal The local coordinator can pass a split observation snapshot. */
export function mountToolbarControlWithSnapshot<C>(toolbar:HTMLElement,source:RichControlPresentation<C>,hooks:ToolbarControlHooks<ToolbarStamp>):LocalRichControlView<C>{
 const ui=hooks.ui??defaultRichUi,control=ui.control(source),d=toolbar.ownerDocument,button=d.createElement("button"),fields=new Map<string,HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement>();
 const panel=control.fields||control.panel?d.createElement("details"):undefined,container=panel??d.createElement("span");
 container.dataset[`${hooks.prefix}Control`]=control.id;container.className="breditor-inline-control";
 let summary:HTMLElement|undefined;
 if(panel){summary=d.createElement("summary");summary.textContent=control.label;summary.setAttribute("aria-label",ui.text("controlPanel",{label:control.label}));panel.append(summary);}
 const definitions:readonly RichToolbarField[]=control.fields??(control.type?[{id:"value",label:control.label,type:control.type}]:[]);
 if(definitions.length>8)throw Error("Too many toolbar fields");
 for(const field of definitions)if(field.enabledWhen&&!definitions.some(other=>other.id===field.enabledWhen!.field))throw Error("Unknown toolbar field dependency");
 for(const field of definitions){
  if(fields.has(field.id))throw Error("Duplicate toolbar field");
  const label=d.createElement("label");label.textContent=field.label;
  const input=field.type==="select"?d.createElement("select"):field.type==="textarea"?d.createElement("textarea"):d.createElement("input");
  if(isTextArea(input)){input.rows=4;input.placeholder=field.placeholder??"";if(field.maxLength!==undefined)input.maxLength=field.maxLength;}
  else if(isInput(input)){input.type=field.type;input.placeholder=field.placeholder??"";if(field.min!==undefined)input.min=String(field.min);if(field.max!==undefined)input.max=String(field.max);if(field.maxLength!==undefined)input.maxLength=field.maxLength;}
  else{const blank=d.createElement("option");blank.value="";blank.textContent=ui.text("fieldChoose");input.append(blank);for(const option of field.options??[]){const node=d.createElement("option");node.value=option.value;node.textContent=option.label;input.append(node);}}
  input.dataset[`${hooks.prefix}Field`]=control.fields?`${control.id}-${field.id}`:control.id;input.setAttribute("aria-label",field.label);label.append(input);container.append(label);fields.set(field.id,input);
 }
 // Optional input aid (fields only): mounted each time the panel opens, aborted when it closes.
 const assist=control.assist&&control.fields&&panel?d.createElement("div"):undefined;
 if(assist){assist.className="breditor-control-assist";assist.dataset[`${hooks.prefix}Assist`]=control.id;container.append(assist);}
 let enabled=false,assistRun:AbortController|undefined;
 const openAssist=():void=>{
  if(!enabled||!assist||!control.assist||assistRun)return;
  const run=new AbortController();assistRun=run;hooks.signal.addEventListener("abort",()=>run.abort(),{once:true,signal:run.signal});
  assist.replaceChildren();
  try{control.assist(assist,{signal:run.signal,ui,set(id,value){const input=fields.get(id);if(!input||!enabled||!panel?.open||run.signal.aborted)return;input.value=value;input.dispatchEvent(new (d.defaultView?.Event??Event)("input",{bubbles:true}));}});}catch{assist.replaceChildren();}
 };
 const closeAssist=():void=>{const run=assistRun;if(!run)return;assistRun=undefined;assist?.replaceChildren();run.abort();};
 const closePanel=():void=>{if(panel){panel.open=false;closeAssist();}};
 // Optional preview region (fields only), refreshed after a short pause so typing stays responsive.
 const preview=control.preview&&control.fields?d.createElement("div"):undefined;
 if(preview){preview.className="breditor-control-preview";preview.dataset[`${hooks.prefix}Preview`]=control.id;preview.setAttribute("aria-live","polite");preview.setAttribute("aria-label",ui.text("controlPreview",{label:control.label}));container.append(preview);}
 let previewTimer:ReturnType<typeof setTimeout>|undefined,previewed:string|undefined;
 const renderPreview=():void=>{
  if(!preview||!control.preview)return;
  const values=Object.freeze(Object.fromEntries([...fields].map(([id,input])=>[id,input.value])));
  const key=JSON.stringify(values);if(key===previewed)return;previewed=key;
  preview.replaceChildren();if(!Object.values(values).some(value=>value.trim()))return;
  try{control.preview(values,preview);}catch{preview.replaceChildren();}
 };
 const schedulePreview=():void=>{if(!preview)return;clearTimeout(previewTimer);previewTimer=setTimeout(()=>{if(!hooks.signal.aborted)renderPreview();},150);};
 hooks.signal.addEventListener("abort",()=>clearTimeout(previewTimer),{once:true});
 button.type="button";button.textContent=definitions.length?ui.text("controlApply",{label:control.label}):control.label;button.dataset[`${hooks.prefix}Action`]=control.id;container.append(button);
 const help=d.createElement("small");help.hidden=true;help.textContent=control.mixedHint??ui.text("controlMixedHint");if(panel)container.append(help);
 toolbar.append(container);
 let lastStamp:ToolbarStamp="",draft:ToolbarStamp|undefined,lastContext:C,lastReading:RichToolbarReading|undefined;
 let body:HTMLElement|undefined;
 if(control.panel&&panel){
  button.hidden=true;body=d.createElement("div");body.className="breditor-control-panel";container.insertBefore(body,button);
  control.panel(body,{signal:hooks.signal,ui,enabled:()=>enabled,close:closePanel,apply:values=>hooks.attempt(()=>{if(!enabled)return;hooks.run(undefined,Object.freeze({...values}));closePanel();if(!hooks.signal.aborted)hooks.focus();})});
 }

 const syncOptions=()=>{
  for(const [id,input]of fields){
   const options=lastReading?.options?.[id];if(!(isSelect(input))||!options)continue;
   const current=[...input.options].slice(1).map(option=>`${option.value}\u0000${option.textContent??""}`).join("\u0001"),shown=(option:RichToolbarChoice)=>option.text?ui.text(option.text.key,option.text.values):option.label,next=options.map(option=>`${option.value}\u0000${shown(option)}`).join("\u0001");
   if(current===next)continue;
   while(input.options.length>1)input.remove(1);
   for(const option of options){const node=d.createElement("option");node.value=option.value;node.textContent=shown(option);input.append(node);}
  }
 };
 const write=()=>{
  if(draft===undefined)syncOptions();
  container.dataset["state"]=lastReading?.kind??"unset";help.hidden=lastReading?.kind!=="mixed";
  // A widget borrowed as a menu item states its toggle as aria-checked (menuitemcheckbox); aria-pressed is a button
  // attribute and is not allowed on menu items.
  const state=button.dataset["breditorStateAttribute"]==="aria-checked"?"aria-checked":"aria-pressed";button.removeAttribute(state==="aria-checked"?"aria-pressed":"aria-checked");
  if(lastReading?.pressed!==undefined)button.setAttribute(state,String(lastReading.pressed));else button.removeAttribute(state);
  for(const [id,input]of fields){if(draft===undefined){input.value=enabled?(lastReading?.values?.[id]??(id==="value"?control.value?.(lastContext)??"":"")):"";if(isInput(input)||isTextArea(input))input.placeholder=lastReading?.kind==="mixed"?ui.text("fieldMixed"):definitions.find(field=>field.id===id)?.placeholder??"";else if(input.options[0])input.options[0].textContent=lastReading?.kind==="mixed"?ui.text("fieldMixedChoose"):ui.text("fieldChoose");}}
  for(const [id,input]of fields){const dependency=definitions.find(field=>field.id===id)?.enabledWhen;input.disabled=!enabled||dependency!==undefined&&fields.get(dependency.field)?.value!==dependency.value;}
  button.disabled=!enabled;if(summary){summary.setAttribute("aria-disabled",String(!enabled));if(!hooks.layout)summary.tabIndex=enabled?0:-1;}
  container.toggleAttribute("data-stale",draft!==undefined&&!sameToolbarStamp(draft,lastStamp));
  if(draft===undefined&&(panel?.open??true))renderPreview();
 };
 const submit=()=>hooks.attempt(()=>{
  if(!enabled)return;
  if(draft!==undefined&&!sameToolbarStamp(draft,hooks.stamp()))throw Error("Formatting form is stale. Press Escape and reopen it.");
  for(const input of fields.values())if(!input.checkValidity()){input.reportValidity();return;}
  const values=Object.freeze(Object.fromEntries([...fields].map(([id,input])=>[id,input.value])));
  hooks.run(fields.get("value")?.value,values);draft=undefined;if(lastContext!==undefined)lastReading=control.read?.(lastContext);write();closePanel();if(!hooks.signal.aborted)hooks.focus();
 });
 // Pressing a plain button keeps the editor focus and selection. A touch pointerdown is not cancelled (WebKit then
 // drops the tap's click); its compatibility mousedown is, which keeps focus and selection in every engine.
 container.addEventListener("pointerdown",event=>hooks.attempt(()=>{if(!definitions.length&&event.pointerType!=="touch")event.preventDefault();hooks.sync();}),{signal:hooks.signal});
 container.addEventListener("mousedown",event=>{if(!definitions.length&&event.button===0)event.preventDefault();},{signal:hooks.signal});
 summary?.addEventListener("click",event=>{if(!enabled)event.preventDefault();},{signal:hooks.signal});
 panel?.addEventListener("toggle",()=>{if(panel.open){renderPreview();openAssist();}else closeAssist();},{signal:hooks.signal});
 button.addEventListener("click",submit,{signal:hooks.signal});
 for(const input of fields.values()){
  const dirty=()=>{draft??=lastStamp;write();schedulePreview();};input.addEventListener("input",dirty,{signal:hooks.signal});input.addEventListener("change",dirty,{signal:hooks.signal});
 }
 container.addEventListener("keydown",event=>{
  if(event.isComposing)return;
  if(event.key==="Escape"){event.preventDefault();draft=undefined;write();closePanel();hooks.focus();}
  // In a multi-line field Enter adds a line; Ctrl/Cmd+Enter applies.
  else if(event.key==="Enter"&&fields.size&&event.target!==summary&&(event.target as Element|null)?.tagName!=="BUTTON"&&!(isTextArea(event.target)&&!event.ctrlKey&&!event.metaKey)){event.preventDefault();submit();}
 },{signal:hooks.signal});
 const view:LocalRichControlView<C>={control:source,button,refresh(context,nextEnabled,stamp){lastContext=context;lastStamp=stamp;enabled=nextEnabled;lastReading=control.read?.(context);write();if(panel?.open&&enabled)openAssist();else closeAssist();},activate(){if(!enabled)return;if(panel){hooks.layout?.reveal();panel.open=true;openAssist();(body?.querySelector<HTMLElement>("input,button,[tabindex='0']")??fields.values().next().value)?.focus();}else submit();},state:()=>Object.freeze({enabled,pressed:lastReading?.pressed})};
 if(control.attach&&hooks.surface)control.attach({surface:hooks.surface,button,signal:hooks.signal,ui,activate:()=>hooks.attempt(()=>{hooks.sync();view.activate();}),run:values=>hooks.attempt(()=>{hooks.sync();hooks.run(undefined,Object.freeze({...values}));})});
 return view;
}

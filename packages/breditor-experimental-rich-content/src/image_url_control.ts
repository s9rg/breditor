/**
 * The "Image from URL" form control, shared by the local and shared toolbars (docs/IMAGE_URL_INSERTION.md).
 * It reuses the ordinary toolbar field widgets (address, alternative text, described/decorative) and the
 * UI catalog (control id `image-url`; status and refusal strings `imageUrl*`). Submitting checks the policy,
 * URL and alternative text synchronously, so a refusal keeps the form and its values; the asynchronous load
 * then runs once per control, and its result or typed refusal is announced in the editor status line.
 */
import type {ImageAlt} from "./commands.js";
import type {RichSelectionPolicy} from "./core.js";
import {positionAfter,type ActionContext,type ToolbarControl} from "./actions.js";
import type {RichDomEditor} from "./controller.js";
import {checkRichImageUrl,checkRichImageUrlAlt,RichImageUrlError,type RichCheckedImageUrlPolicy} from "./assets/image_url.js";
import {insertImageFromUrl,type RichImageUrlAssetStore} from "./assets/insert_image_url.js";
import type {RichControlAssistPort,RichControlAttachPort,RichToolbarField,RichToolbarReading} from "./toolbar_control_view.js";
import {defaultRichUi,tagRichUiError,type RichUiLocale} from "./ui_locale.js";

/** A host picker returns an address for the user to review, or null when dismissed. */
export type RichImageUrlPicker=(signal:AbortSignal)=>Promise<{readonly url:string;readonly alt?:string}|null>;

/** Stable control id; localize with `ui.controls["image-url"]`. */
export const richImageUrlControlId="image-url";
export const richImageUrlFields:readonly RichToolbarField[]=Object.freeze([
 Object.freeze({id:"url",label:"Image address",type:"text",maxLength:2048,placeholder:"https://…"}),
 Object.freeze({id:"presentation",label:"Image description",type:"select",options:Object.freeze([Object.freeze({value:"description",label:"Describe the image"}),Object.freeze({value:"decorative",label:"Decorative (no description)"})])}),
 Object.freeze({id:"alt",label:"Alternative text",type:"text",maxLength:4096,enabledWhen:Object.freeze({field:"presentation",value:"description"})}),
] satisfies RichToolbarField[]);
/** The form's values as one primitive request; refusals are typed and localized. */
export function richImageUrlFormRequest(fields:Readonly<Record<string,string>>):{readonly url:string;readonly alt:ImageAlt}{
 const url=(fields["url"]??"").trim(),presentation=fields["presentation"]||"description",text=fields["alt"]??"";
 if(!url)throw new RichImageUrlError("url","Enter an image URL");
 if(presentation==="decorative")return Object.freeze({url,alt:Object.freeze({kind:"decorative" as const})});
 if(presentation!=="description"||!text.trim())throw new RichImageUrlError("alt","Describe the image, or mark it decorative");
 return Object.freeze({url,alt:Object.freeze({kind:"description" as const,text})});
}
/** What an editor supplies to the control. */
export interface RichImageUrlControlPort<C> {
 /** Synchronous policy, URL and alternative-text check; throws a `RichImageUrlError`. */
 check(request:{readonly url:string;readonly alt:ImageAlt}):void;
 /** Capture the insertion intent from `context` now (position and revision), then load and insert. */
 insert(context:C,request:{readonly url:string;readonly alt:ImageAlt;readonly signal:AbortSignal}):Promise<unknown>;
 /** Announce progress in the editor status line. */
 announce(message:string):void;
 /** Report a failure (status line plus the editor's `onError`). */
 report(error:unknown):void;
 ui():RichUiLocale;
}
export interface RichImageUrlControlSpec<C> {
 readonly id:string;readonly label:string;readonly fields:readonly RichToolbarField[];
 readonly assist?:(container:HTMLElement,port:RichControlAssistPort)=>void;
 read(context:C):RichToolbarReading;
 attach(port:RichControlAttachPort):void;
 /** Run one submitted form. Returns synchronously; the load continues in the background. */
 start(context:C,fields:Readonly<Record<string,string>>):void;
 /** Open the form (for a slash-command item); a no-op before the control is mounted. */
 open():void;
 /** Whether an image is loading. */
 pending():boolean;
}
/** One control instance per editor: it owns at most one in-flight load, cancelled when the editor is disposed. */
export function richImageUrlControlSpec<C>(port:RichImageUrlControlPort<C>,source?:{readonly picker?:RichImageUrlPicker;readonly policy:RichCheckedImageUrlPolicy}):RichImageUrlControlSpec<C>{
 let attached:RichControlAttachPort|undefined,inFlight:AbortController|undefined;
 const unset:RichToolbarReading=Object.freeze({kind:"unset",values:Object.freeze({url:"",presentation:"description",alt:""})});
 const picker=source?.picker,policy=source?.policy;
 const assist=picker?(container:HTMLElement,form:RichControlAssistPort):void=>{
  const button=container.ownerDocument.createElement("button");
  const active=()=>!form.signal.aborted&&container.closest("details")?.open!==false;
  button.type="button";button.textContent=form.ui.text("imageUrlPick");
  button.addEventListener("click",async()=>{
   if(button.disabled||!active())return;
   button.disabled=true;
   try{
    const choice=await picker(form.signal);
    if(!active()||choice===null)return;
    const url=checkRichImageUrl(choice.url,policy),alt=choice.alt===undefined?undefined:checkRichImageUrlAlt({kind:"description",text:choice.alt});
    form.set("url",url);
    if(alt?.kind==="description")form.set("alt",alt.text);
   }catch(error){if(active())port.report(error instanceof RichImageUrlError?error:tagRichUiError(new Error("The image picker could not select an image",{cause:error}),"imageUrlPickerFailed"));}
   finally{if(!form.signal.aborted)button.disabled=false;}
  },{signal:form.signal});
  container.append(button);
 }:undefined;
 return Object.freeze({
  id:richImageUrlControlId,label:"Image from URL",fields:richImageUrlFields,
  ...(assist?{assist}:{}),
  read:()=>unset,
  attach(value:RichControlAttachPort){attached=value;value.signal.addEventListener("abort",()=>inFlight?.abort(),{once:true});},
  open(){attached?.activate();},
  pending:()=>inFlight!==undefined,
  start(context:C,fields:Readonly<Record<string,string>>){
   const request=richImageUrlFormRequest(fields);
   port.check(request);
   if(inFlight)throw new RichImageUrlError("busy","Another image URL is still loading");
   if(attached?.signal.aborted)return;
   const controller=new AbortController(),ui=port.ui();inFlight=controller;
   let work:Promise<unknown>;
   try{work=port.insert(context,{...request,signal:controller.signal});}
   catch(error){inFlight=undefined;throw error;}
   port.announce(ui.text("imageUrlLoading"));
   void work.then(()=>{if(!controller.signal.aborted)port.announce(ui.text("imageUrlInserted"));},error=>{if(!controller.signal.aborted)port.report(error);})
    .finally(()=>{if(inFlight===controller)inFlight=undefined;});
  },
 });
}
/** What a local editor owner lends its "Image from URL" control. `editor()` is `undefined` before mount and after disposal. */
export interface RichLocalImageUrlHost {
 editor():(Pick<RichDomEditor,"view"|"execute"|"status"|"uiLocale">)|undefined;
 readonly store:RichImageUrlAssetStore;
 readonly policy:RichCheckedImageUrlPolicy;
 readonly picker?:RichImageUrlPicker;
 onError?(error:unknown):void;
}
/**
 * The complete local control: the form spec bound to `insertImageFromUrl` at the position after the
 * current selection (the same position as image file insertion). `spec.open()` opens the form.
 */
export function richLocalImageUrlControl<P extends RichSelectionPolicy="original">(host:RichLocalImageUrlHost):{readonly control:ToolbarControl<P>;readonly spec:RichImageUrlControlSpec<ActionContext<P>>}{
 const live=()=>{const editor=host.editor();if(!editor)throw new RichImageUrlError("read_only","The rich editor is closed");return editor;};
 const spec=richImageUrlControlSpec<ActionContext<P>>({
  check(request){checkRichImageUrl(request.url,host.policy);checkRichImageUrlAlt(request.alt);},
  insert(context,request){const editor=live(),position=positionAfter(context as unknown as ActionContext<RichSelectionPolicy>);return insertImageFromUrl(editor,host.store,host.policy,request,position);},
  announce(message){const editor=host.editor();if(editor)editor.status.textContent=message;},
  report(error){const editor=host.editor();if(editor)editor.status.textContent=editor.uiLocale().describe(error,editor.uiLocale().text("richOperationFailed"));try{host.onError?.(error);}catch{/* A host callback cannot rewind committed content. */}},
  ui:()=>host.editor()?.uiLocale()??defaultRichUi,
 },host);
 return Object.freeze({control:richImageUrlToolbarControl<P>(spec),spec});
}
/** Local toolbar adapter: the control never returns a command itself; its one `insertBlocks` runs after the load. */
export function richImageUrlToolbarControl<P extends RichSelectionPolicy="original">(spec:RichImageUrlControlSpec<ActionContext<P>>):ToolbarControl<P>{
 return Object.freeze({id:spec.id,label:spec.label,fields:spec.fields,read:(context:ActionContext<P>)=>spec.read(context),
  enabled:(context:ActionContext<P>)=>context.model.view.readOnly!==true&&context.model.view.selection?.kind!=="document",
  attach:(port:RichControlAttachPort)=>spec.attach(port),open:()=>spec.open(),...(spec.assist?{assist:spec.assist}:{}),
  command(context:ActionContext<P>,_value?:string,fields:Readonly<Record<string,string>>={}){spec.start(context,fields);return null;}});
}

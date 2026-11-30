/**
 * Shared opt-in emoji input (docs/EMOJI.md): the `:` autocomplete menu, the `emoji-shortcode-v1` rule and the
 * emoji picker control. Browser routing, catalog, ranking and presentation are the local implementations.
 * Every insertion is ONE guarded shared dispatch at the checked revision: `{delete_text, insert_text}` over the
 * typed `:query` / `:shortcode:` (one writer-local Undo step restores the typed text), or the ordinary shared
 * text input of the picker. A peer edit that invalidates the trigger closes the menu; Rust admits every batch.
 */
import {mountRichEmojiSuggestionSession,mountRichEmojiShortcodeRule,richEmojiControlSpec,
 type RichEditorView,type RichSelectionPolicy,type RichEmojiPickerOptions,type RichEmojiReplacement,type RichEmojiShortcodeOptions,type RichEmojiShortcodes,
 type RichEmojiSuggestionOptions,type RichEmojiSuggestions} from "@breditor/experimental-rich-content";
import type {SharedRichEditor} from "./core.js";
import type {ActionContext,SharedToolbarControl} from "./actions.js";
import type {SharedSlashCommandHost} from "./slash_commands.js";
import type {RichSelection,SharedDispatch,SharedEditorView,SharedSelectionPolicy} from "./types.js";

/** One guarded publication: the exact batch, published at the checked revision. */
export interface SharedEmojiExecution {readonly emoji:string;readonly request:SharedDispatch;readonly revision:string}
export type SharedEmojiSuggestionOptions=RichEmojiSuggestionOptions<SharedEmojiExecution>;
export type SharedEmojiSuggestions=RichEmojiSuggestions<SharedEmojiExecution>;
export type SharedEmojiShortcodeOptions=RichEmojiShortcodeOptions<SharedEmojiExecution>;

function presentationView(view:SharedEditorView<SharedSelectionPolicy>):RichEditorView<RichSelectionPolicy>{
 const document=view.format==="breditor/shared-document-view";
 if(!document&&view.format!=="breditor/shared-rich-view")throw Error("Use the explicitly selected native shared view family");
 return {...view,format:document?"breditor/rich-document-view":"breditor/rich-view"} as unknown as RichEditorView<RichSelectionPolicy>;
}
const caretAt=(block:string,offset:number):RichSelection=>({kind:"text",anchor:{block,offset:String(offset),affinity:"after"},focus:{block,offset:String(offset),affinity:"after"}});
/** The one shared batch replacing a checked range by emoji text (UTF-16 offsets, like Rust). */
export function sharedEmojiReplacement(replacement:RichEmojiReplacement):SharedDispatch{
 const {block,start,end,text}=replacement;
 return {commands:[{kind:"delete_text",data:{block,offset:start,length:end-start}},{kind:"insert_text",data:{block,offset:start,text}}],selectionUpdate:{kind:"set",value:caretAt(block,start+text.length)}};
}
function port(host:SharedSlashCommandHost){
 return Object.freeze({
  surface:host.surface,searchState:()=>host.searchState(),subscribeSearch:(listener:()=>void)=>host.subscribeSearch(listener),
  view:()=>presentationView(host.view()),
  execute:()=>{throw Error("Shared emoji input publishes one shared dispatch");},
  focus:()=>host.focus(),...(host.uiLocale?{uiLocale:()=>host.uiLocale!()}:{}),
 });
}
const publish=(host:SharedSlashCommandHost)=>(replacement:RichEmojiReplacement):SharedEmojiExecution=>{
 const request=sharedEmojiReplacement(replacement);
 host.execute(request,true,replacement.revision);
 return Object.freeze({emoji:replacement.text,request,revision:replacement.revision});
};
/** Mount opt-in `:` emoji suggestions for a borrowed shared coordinator. */
export function mountSharedEmojiSuggestions(host:SharedSlashCommandHost,options:SharedEmojiSuggestionOptions):SharedEmojiSuggestions{
 return mountRichEmojiSuggestionSession<SharedEmojiExecution>(port(host),options,publish(host));
}
/** Mount the opt-in `emoji-shortcode-v1` rule for a borrowed shared coordinator. */
export function mountSharedEmojiShortcodes(host:SharedSlashCommandHost,options:SharedEmojiShortcodeOptions):RichEmojiShortcodes{
 return mountRichEmojiShortcodeRule<SharedEmojiExecution>(port(host),options,publish(host));
}
/** The emoji picker control bound to one shared owner: ordinary shared text input (one writer-local Undo step). */
export function createSharedEmojiToolbar<P extends SharedSelectionPolicy="original">(core:SharedRichEditor<P>,options:RichEmojiPickerOptions):readonly SharedToolbarControl<P>[]{
 const spec=richEmojiControlSpec(options);
 return Object.freeze([Object.freeze({id:spec.id,label:spec.label,owner:core,panel:spec.panel!,
  read:()=>spec.read(),
  enabled:(context:ActionContext<P>)=>spec.enabled(context.model.view.selection as never,context.model.view.readOnly===true),
  run(context:ActionContext<P>,_value?:string,fields:Readonly<Record<string,string>>={}){
   if(context.core!==core)throw Error("Emoji control belongs to a different Rust owner");
   const selection=context.model.view.selection,intent=spec.intent(fields,selection as never,context.model.view.readOnly===true);
   if(!intent||intent.kind!=="insertText"||selection?.kind!=="text")return;
   if(selection.anchor.block===selection.focus.block&&selection.anchor.offset===selection.focus.offset)core.type(intent.text,context.revision);
   else core.replace(selection,intent.text,context.revision);
  }} satisfies SharedToolbarControl<P>)]);
}

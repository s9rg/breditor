/**
 * Opt-in automatic Markdown paste for the local and shared DOM coordinators (docs/RICH_INTERCHANGE.md,
 * "Automatic Markdown paste"). The coordinator owns the immutable `markdownPaste` option, the one-shot
 * paste-as-plain-text escape (primary+Shift+V), the post-paste report and the optional built-in notice.
 * It never edits the document itself: conversion goes through the explicit interchange port and one native
 * paste, and "Undo to plain text" is the host's ordinary native Undo followed by one literal paste.
 */
import type {ClipboardInput,ClipboardPlainTextMode,RichClipboardInterchange} from "./clipboard_interchange.js";
import {markdownPasteDetectorV1,type MarkdownPasteSignal} from "./markdown_paste_detection.js";
import type {RichUiLocale} from "./ui_locale.js";

/** `literal` (the default) never guesses; `detect` runs `markdown-paste-detect-v1` on a text/plain-only paste. */
export type RichMarkdownPasteOption="literal"|"detect";
/** Frozen, content-free record of one accepted automatic conversion. */
export interface RichMarkdownPasteReport {
 readonly format:"breditor/markdown-paste-report";readonly formatVersion:1;
 readonly detector:typeof markdownPasteDetectorV1;
 /** Revision the paste was prepared from, and the revision the accepted paste published. */
 readonly sourceRevision:string;readonly revision:string;
 readonly score:number;readonly signals:readonly MarkdownPasteSignal[];
}
export interface RichMarkdownPasteEvent {
 readonly report:RichMarkdownPasteReport;
 /**
  * Replace the conversion with the literal clipboard text: one native Undo of the paste, then one literal paste
  * at the restored selection. Returns false, changing nothing, once used, inside `onMarkdownPaste` itself,
  * after any later publication (local, remote or policy), while the editor is busy, composing, read-only or
  * disposed.
  */
 undoToPlainText():boolean;
}
/** Snapshot and validate the option at mount. Detection needs the explicit interchange port. */
export function requireMarkdownPaste(option:RichMarkdownPasteOption|undefined,interchange:RichClipboardInterchange|undefined,notice?:boolean):boolean {
 if(notice!==undefined&&typeof notice!=="boolean")throw new TypeError("Expected markdownPasteNotice to be a boolean");
 if(option===undefined||option==="literal")return false;
 if(option!=="detect")throw new TypeError("Expected markdownPaste literal or detect");
 if(!interchange)throw Error("markdownPaste detect requires the explicit clipboardInterchange port");
 return true;
}
/**
 * Ctrl+Shift+V, or Command+Shift+V on Apple platforms, and Option+Shift+Command+V, which is Safari's and
 * macOS's own "Paste and Match Style" (Safari has no Command+Shift+V paste). Other Alt chords, such as
 * Ctrl+Alt (AltGr) layouts, are left to the browser. The physical `KeyV` code also matches, so the chord
 * works on layouts whose `key` for that key is not "v".
 */
export function isPastePlainChord(event:Pick<KeyboardEvent,"key"|"code"|"ctrlKey"|"metaKey"|"shiftKey"|"altKey">):boolean {
 return (event.ctrlKey||event.metaKey)&&event.shiftKey&&(!event.altKey||event.metaKey&&!event.ctrlKey)&&(event.key.toLowerCase()==="v"||event.code==="KeyV"||event.key==="\u25ca");
}
export interface MarkdownPasteHost {
 readonly ui:RichUiLocale;
 /** The coordinator's status line; the notice is placed right after it. */
 readonly anchor:HTMLElement;
 readonly notice:boolean;
 readonly onEvent:((event:RichMarkdownPasteEvent)=>void)|undefined;
 readonly report:(error:unknown)=>void;
 readonly signal:AbortSignal;
}
const MODIFIERS=new Set(["Shift","Control","Meta","OS"]);
/** How long the plain-text escape waits for a paste event after the chord. */
export const PLAIN_DEADLINE_MS=500;
/** @internal One coordinator's paste mode, escape flag and notice. */
export class MarkdownPasteSession {
 readonly enabled:boolean;
 // #literal: the armed escape's token; #reading: the token whose readText is in flight; #consumed: the newest
 // token a paste event used.
 #host:MarkdownPasteHost;#literal=0;#armed=0;#reading=0;#consumed=0;#notice:HTMLDivElement|undefined;#shown:string|undefined;
 constructor(enabled:boolean,host:MarkdownPasteHost){
  this.enabled=enabled;this.#host=host;
  // The live region exists, empty, from mount, so assistive technology tracks it before the first notice.
  if(enabled&&host.notice&&!host.signal.aborted){
   const notice=host.anchor.ownerDocument.createElement("div");notice.className="breditor-markdown-paste-notice";notice.setAttribute("role","status");host.ui.applyChrome(notice);
   this.#notice=notice;host.signal.addEventListener("abort",()=>notice.remove(),{once:true});
  }
 }
 /** Place the empty live region right after the status line; the coordinator calls this once it is in the DOM. */
 mount():void {if(this.#notice&&!this.#host.signal.aborted)this.#host.anchor.after(this.#notice);}
 /**
  * Arm the one-shot escape on primary+Shift+V. Before its clipboard fallback read starts, any other non-modifier
  * key, releasing a modifier or blur disarms it.
  *
  * The escape stays armed for the next paste event or until `PLAIN_DEADLINE_MS`, whichever comes first. If no
  * paste event has consumed it by the next task (Chrome and Safari on macOS deliver none for the chord), the
  * session also starts an explicit `navigator.clipboard.readText()` and passes its text to `paste`. A paste
  * event that arrives while the escape is armed is pasted literally; any paste event at all, even after the
  * deadline, cancels an outstanding read, so the clipboard text is never pasted twice. The browser may refuse
  * the read; a refusal pastes nothing.
  */
 keydown(event:KeyboardEvent,paste:(text:string)=>void):void {
  if(!this.enabled)return;
  if(!isPastePlainChord(event)){if(!MODIFIERS.has(event.key))this.#disarm();return;}
  const token=++this.#armed,view=this.#host.anchor.ownerDocument.defaultView;this.#literal=token;this.#reading=0;
  if(!view)return;
  view.setTimeout(()=>{if(this.#literal===token){this.#literal=0;this.#reading=0;}},PLAIN_DEADLINE_MS);
  view.setTimeout(()=>{
   if(this.#literal!==token||this.#host.signal.aborted)return;
   const clipboard=view.navigator.clipboard;if(typeof clipboard?.readText!=="function")return;
   this.#reading=token;
   void clipboard.readText().then(text=>{
    // A paste event (or a newer chord) took over this escape: its result is dropped.
    if(this.#consumed>=token||this.#armed!==token||this.#host.signal.aborted)return;
    if(this.#literal===token)this.#literal=0;if(this.#reading===token)this.#reading=0;
    if(text)paste(text);
   },()=>{if(this.#reading===token)this.#reading=0;/* Refused clipboard read: nothing was pasted. */});
  },0);
 }
 /** Releasing a modifier disarms an escape whose clipboard fallback has not started. */
 keyup(event:KeyboardEvent):void {if(MODIFIERS.has(event.key))this.#disarm();}
 /** Leaving the surface disarms an escape whose clipboard fallback has not started. */
 blur():void {this.#disarm();}
 // Once the fallback read is in flight the escape stays armed until the deadline, so a late paste event
 // cancels the read instead of being converted and then pasted a second time.
 #disarm():void {if(this.#reading===0)this.#literal=0;}
 /** Consume the escape for this paste event; a pending clipboard fallback for it is cancelled. */
 mode():ClipboardPlainTextMode {
  const literal=this.#literal;this.#consumed=this.#armed;this.#literal=0;this.#reading=0;
  return !this.enabled?"default":literal?"literal":"detect";
 }
 /** After the native paste was accepted. Builds the report, shows the notice and calls the host. */
 accepted(input:ClipboardInput,sourceRevision:string,revision:string,display:boolean,undo:(revision:string,plain:string)=>boolean):void {
  const detected=input.markdownPaste;if(!detected||this.#host.signal.aborted)return;
  const report:RichMarkdownPasteReport=Object.freeze({format:"breditor/markdown-paste-report",formatVersion:1,detector:detected.detection.detector,sourceRevision,revision,score:detected.detection.score,signals:detected.detection.signals});
  let used=false,notifying=true;
  // Refused while the host's own callback runs: the paste is still completing and its publication is not final.
  const event:RichMarkdownPasteEvent=Object.freeze({report,undoToPlainText:()=>{
   if(used||notifying)return false;const applied=undo(revision,detected.plain);if(applied){used=true;this.#hide();}return applied;
  }});
  if(display&&this.#host.notice)this.#show(revision,event);
  try{this.#host.onEvent?.(event);}catch(error){this.#host.report(error);}finally{notifying=false;}
 }
 /** Any later publication retires the visible notice; its Undo would be stale. */
 sync(revision:string):void {if(this.#shown!==undefined&&this.#shown!==revision)this.#hide();}
 #show(revision:string,event:RichMarkdownPasteEvent):void {
  const notice=this.#notice;if(!notice)return;
  const ui=this.#host.ui,document=notice.ownerDocument,text=document.createElement("span"),button=document.createElement("button");
  button.type="button";text.textContent=ui.text("markdownPasteNotice");button.textContent=ui.text("markdownPasteUndo");
  button.onclick=()=>{if(!event.undoToPlainText())this.#hide();};
  notice.replaceChildren(text," ",button);this.#shown=revision;
 }
 #hide():void {
  if(this.#notice){const button=this.#notice.querySelector("button");if(button)button.onclick=null;this.#notice.replaceChildren();}
  this.#shown=undefined;
 }
}

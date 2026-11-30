import {resolveRichUi,setRichChromeText,type RichUiLocale,type RichUiOptions,type RichUiStringKey} from "@breditor/experimental-rich-content/rendering";
import type {SharedDomEditor} from "./controller.js";
import type {SharedPresence,SharedPeerView} from "./presence.js";
import {sharedPresencePlace,sharedPresenceSurface,type SharedPresenceActivity} from "./presence_place.js";
import type {SharedSelectionPolicy} from "./types.js";

export interface SharedPresenceRosterOptions<P extends SharedSelectionPolicy="original"> {
 /** The mounted DOM editor or the installed SDK session that owns it. */
 editor:Pick<SharedDomEditor<P>,"surface"|"view"|"uiLocale">;presence:SharedPresence<P>;selectionEditing?:P;
 /** Chrome element that receives the roster. It must not be inside the editing surface. */
 host:HTMLElement;
 /** Show the list. By default it is visually hidden and only exposed to assistive technology. */
 visible?:boolean;
 /** Minimum time between two join/leave announcements; changes inside the window are coalesced. 500–60000 ms, default 2000. */
 announceIntervalMs?:number;
 /** `false` keeps the list but never writes the polite live region. */
 announce?:boolean;
 /** Catalog for the roster's strings; defaults to `editor.uiLocale()`. */
 ui?:RichUiLocale|RichUiOptions;
}
export interface SharedPresenceRosterEntry {readonly writer:string;readonly label:string;readonly activity:SharedPresenceActivity;readonly section:string|null}

const hidden="position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap";
const MAX_NAMES=5;
/** Trailing throttle for surface mutations: local typing repaints the roster at most this often. */
const SURFACE_REFRESH_MS=250;
const lines:Readonly<Record<SharedPresenceActivity,[RichUiStringKey,RichUiStringKey]>>={
 editing:["presencePeerEditing","presencePeerEditingIn"],selecting:["presencePeerSelecting","presencePeerSelectingIn"],
 document:["presencePeerDocument","presencePeerDocument"],here:["presencePeerHere","presencePeerHere"],
};
/**
 * Accessible equivalent of `SharedPresenceOverlay`: a list of who is here, what they are doing and under which
 * heading, plus a polite live region that announces joins and leaves. Membership is exactly the overlay's: a
 * peer is listed while its lease is live (`resolution !== null`), so expiry, session fencing and removal take it
 * out. The roster is chrome: it never enters the editing surface or the document model, never moves focus, and
 * does not own or dispose the editor or the presence registry. Position changes update the list silently; only
 * membership changes are announced, at most once per `announceIntervalMs`, as the net difference since the last
 * announcement.
 */
export class SharedPresenceRoster<P extends SharedSelectionPolicy="original"> {
 readonly element:HTMLElement;readonly list:HTMLUListElement;readonly live:HTMLParagraphElement;
 #options:SharedPresenceRosterOptions<P>;#ui:RichUiLocale;#window:Window;#empty:HTMLParagraphElement;
 #unsubscribe:()=>void;#mutation:MutationObserver;#interval:number;#announce:boolean;
 #signature:string|null=null;#announced=new Map<string,string>();
 #render:ReturnType<typeof setTimeout>|undefined;#surfaceTimer:ReturnType<typeof setTimeout>|undefined;#cooldown:ReturnType<typeof setTimeout>|undefined;
 #pending=false;#closed=false;
 constructor(options:SharedPresenceRosterOptions<P>&(P extends "document-v1"?{selectionEditing:"document-v1"}:unknown)){
  const policy=options.selectionEditing??"original";
  if(options.presence.selectionPolicy()!==policy||options.editor.view().format!==(policy==="document-v1"?"breditor/shared-document-view":"breditor/shared-rich-view"))throw Error("Presence roster requires matching explicit selection families");
  const surface=options.editor.surface,host=options.host;
  if(host===null||typeof host!=="object"||host.nodeType!==1)throw TypeError("Presence roster requires a host element");
  if(host===surface||surface.contains(host))throw Error("Presence roster host must be outside the editing surface");
  const interval=options.announceIntervalMs??2000;
  if(!Number.isInteger(interval)||interval<500||interval>60000)throw RangeError("Presence roster announceIntervalMs must be an integer from 500 to 60000");
  const window=surface.ownerDocument.defaultView;if(!window)throw Error("Presence roster requires a live document");
  this.#options=options;this.#window=window;this.#interval=interval;this.#announce=options.announce!==false;
  this.#ui=resolveRichUi(options.ui??options.editor.uiLocale?.());
  const d=host.ownerDocument;
  this.element=d.createElement("section");this.element.dataset["sharedPresenceRoster"]="";this.element.setAttribute("aria-label",this.#ui.text("presenceRosterLabel"));
  if(options.visible!==true)this.element.style.cssText=hidden;this.#ui.applyChrome(this.element);
  this.list=d.createElement("ul");this.list.dataset["sharedPresenceList"]="";
  this.#empty=d.createElement("p");this.#empty.dataset["sharedPresenceEmpty"]="";this.#empty.textContent=this.#ui.text("presenceRosterEmpty");
  this.live=d.createElement("p");this.live.dataset["sharedPresenceLive"]="";this.live.setAttribute("role","status");this.live.setAttribute("aria-live","polite");this.live.setAttribute("aria-atomic","true");
  // The live region is for assistive technology only, also when the list itself is shown.
  this.live.style.cssText=hidden;
  this.element.append(this.list,this.#empty,this.live);host.append(this.element);
  // Peers present at mount are the baseline: they are listed, not announced.
  for(const entry of this.#members()??[])this.#announced.set(entry.writer,entry.label);
  this.#paint();
  this.#unsubscribe=options.presence.subscribe(()=>this.refresh());
  // Registry changes take the fast path; surface mutations (local typing) are throttled separately.
  this.#mutation=new MutationObserver(()=>this.#surfaceChanged());this.#mutation.observe(surface,{childList:true,subtree:true,characterData:true});
 }
 /** Current entries, in the registry's writer order. Empty after disposal of either side. */
 entries():readonly SharedPresenceRosterEntry[]{return this.#closed?[]:this.#members()??[];}
 /** Coalesced re-read of the registry and the rendered headings. */
 refresh():void{if(this.#closed||this.#render!==undefined)return;this.#render=this.#window.setTimeout(()=>{this.#render=undefined;this.#paint();},0);}
 #surfaceChanged():void{
  if(this.#closed||this.#surfaceTimer!==undefined)return;
  this.#surfaceTimer=this.#window.setTimeout(()=>{this.#surfaceTimer=undefined;this.refresh();},SURFACE_REFRESH_MS);
 }
 /** Null when the borrowed registry is disposed: the roster then freezes instead of reporting everyone as gone. */
 #members():SharedPresenceRosterEntry[]|null{
  let peers:readonly SharedPeerView<P>[];try{peers=this.#options.presence.view();}catch{return null;}
  const out:SharedPresenceRosterEntry[]=[];if(!peers.some(peer=>peer.resolution!==null))return out;
  const surface=sharedPresenceSurface(this.#options.editor.surface);
  for(const peer of peers){const place=sharedPresencePlace(surface,peer);if(!place)continue;
   out.push(Object.freeze({writer:peer.writer,label:peer.label.trim()?peer.label:this.#ui.text("presencePeerUnnamed"),activity:place.activity,section:place.section}));}
  return out;
 }
 #paint():void{
  if(this.#closed)return;const members=this.#members();if(!members)return;const signature=JSON.stringify(members);
  if(signature!==this.#signature){
   this.#signature=signature;const d=this.list.ownerDocument;
   this.list.replaceChildren(...members.map(entry=>{
    const item=d.createElement("li");item.dataset["peerWriter"]=entry.writer;item.dataset["peerActivity"]=entry.activity;
    const key=lines[entry.activity][entry.section===null?0:1];
    setRichChromeText(item,this.#ui,key,{name:entry.label,...(entry.section===null?{}:{section:entry.section})},["name","section"]);return item;
   }));
   this.list.hidden=members.length===0;this.#empty.hidden=members.length!==0;
  }
  if(!this.#announce)return;
  const changed=members.length!==this.#announced.size||members.some(entry=>!this.#announced.has(entry.writer));
  if(!changed)return;
  if(this.#cooldown!==undefined){this.#pending=true;return;}
  // Painting is already coalesced into one task per burst of registry or surface changes.
  this.#speak(members);
 }
 #names(labels:readonly string[]):string{
  const shown=labels.slice(0,MAX_NAMES);if(labels.length>MAX_NAMES)shown.push(this.#ui.text("presenceMore",{count:labels.length-MAX_NAMES}));
  return shown.join(this.#ui.text("panelListSeparator"));
 }
 /** Announce the net membership difference since the last announcement, then hold further ones for the interval. */
 #speak(members:readonly SharedPresenceRosterEntry[]):void{
  const current=new Map(members.map(entry=>[entry.writer,entry.label]));
  const joined=members.filter(entry=>!this.#announced.has(entry.writer)).map(entry=>entry.label);
  const left=[...this.#announced].filter(([writer])=>!current.has(writer)).map(([,label])=>label);
  this.#announced=current;if(!joined.length&&!left.length)return;
  const parts=[...(joined.length?[this.#ui.text("presenceJoined",{names:this.#names(joined)})]:[]),...(left.length?[this.#ui.text("presenceLeft",{names:this.#names(left)})]:[])];
  this.live.textContent=parts.length===2?this.#ui.text("panelSentences",{first:parts[0]!,second:parts[1]!}):parts[0]!;
  this.#cooldown=this.#window.setTimeout(()=>{
   this.#cooldown=undefined;
   // Clearing is silent and lets an identical later sentence be announced again.
   this.live.textContent="";
   if(this.#pending){this.#pending=false;this.#paint();}
  },this.#interval);
 }
 dispose():void{
  if(this.#closed)return;this.#closed=true;this.#unsubscribe();this.#mutation.disconnect();
  for(const timer of [this.#render,this.#surfaceTimer,this.#cooldown])if(timer!==undefined)this.#window.clearTimeout(timer);
  this.element.remove();
 }
}

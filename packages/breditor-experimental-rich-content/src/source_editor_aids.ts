/**
 * Opt-in editing aids for the HTML source view (docs/HTML_SOURCE_VIEW.md#editor-aids): syntax highlighting and
 * tag completion. Both are presentation only. The source stays plain textarea text; highlighting is drawn as
 * `textContent` spans in an `aria-hidden` layer behind the transparent textarea, so no source markup is ever
 * parsed into the page, and a completion only inserts text into the textarea (which invalidates any review,
 * exactly as typing does). Nothing reaches the document before the host's guarded Apply.
 */
/** Elements the bounded HTML import maps to native structure (the completion vocabulary by default). */
export const richSourceAdmittedTags:readonly string[]=Object.freeze(["a","blockquote","br","caption","code","del","details","em","figcaption","figure",
 "h1","h2","h3","h4","h5","h6","hr","i","img","li","mark","ol","p","pre","s","span","strong","sub","summary","sup","table","tbody","td","th","thead","tr","u","ul"]);
const voidTags=new Set(["br","hr","img"]);
/** Above this many UTF-16 units the highlight layer shows plain text (the textarea itself is unaffected). */
export const RICH_SOURCE_HIGHLIGHT_MAX_UNITS=256*1024;
export interface RichSourceEditorAidsOptions {
 /** Completion vocabulary: lowercase HTML element names. Defaults to {@link richSourceAdmittedTags}. */
 readonly tags?:readonly string[];
 /** Syntax highlighting (default true). */
 readonly highlight?:boolean;
 /** Tag completion (default true). */
 readonly completion?:boolean;
}
export type RichSourceToken={readonly kind:"text"|"tag"|"name"|"attribute"|"value"|"comment"|"entity";readonly text:string};
/**
 * Display tokenizer: a linear scan that classifies source text for colouring. It never decides what the
 * import admits; malformed markup simply stays `text` or ends a token early.
 */
export function tokenizeRichSource(source:string):RichSourceToken[] {
 const out:RichSourceToken[]=[];let i=0;
 const push=(kind:RichSourceToken["kind"],text:string)=>{if(!text)return;const last=out.at(-1);if(last&&last.kind===kind){out[out.length-1]={kind,text:last.text+text};}else out.push({kind,text});};
 while(i<source.length){
  if(source.startsWith("<!--",i)){const end=source.indexOf("-->",i+4),stop=end<0?source.length:end+3;push("comment",source.slice(i,stop));i=stop;continue;}
  const tag=/^<\/?[A-Za-z][A-Za-z0-9-]*/.exec(source.slice(i,i+64));
  if(tag){
   push("tag",tag[0].startsWith("</")?"</":"<");push("name",tag[0].replace(/^<\/?/,""));i+=tag[0].length;
   while(i<source.length&&source[i]!==">"&&source[i]!=="<"){
    const space=/^[\t\n\f\r /]+/.exec(source.slice(i,i+256));if(space){push("tag",space[0]);i+=space[0].length;continue;}
    const name=/^[^\t\n\f\r />="'<]+/.exec(source.slice(i,i+256));if(name){push("attribute",name[0]);i+=name[0].length;}
    if(source[i]==="="){push("tag","=");i++;
     const quote=source[i];
     if(quote==='"'||quote==="'"){const end=source.indexOf(quote,i+1),stop=end<0?source.length:end+1;push("value",source.slice(i,stop));i=stop;}
     else{const bare=/^[^\t\n\f\r >]*/.exec(source.slice(i,i+4096))![0];push("value",bare);i+=bare.length;}
    }else if(!name&&!space){push("tag",source[i]!);i++;}
   }
   if(source[i]===">"){push("tag",">");i++;}
   continue;
  }
  const entity=/^&(?:[A-Za-z][A-Za-z0-9]{0,31}|#[0-9]{1,7}|#[xX][0-9A-Fa-f]{1,6});/.exec(source.slice(i,i+40));
  if(entity){push("entity",entity[0]);i+=entity[0].length;continue;}
  const next=source.slice(i+1).search(/[<&]/),stop=next<0?source.length:i+1+next;push("text",source.slice(i,stop));i=stop;
 }
 return out;
}
/** The tag-name prefix being typed at `caret` (`<` then letters, outside any open tag), or null. */
export function completionPrefix(source:string,caret:number):{readonly start:number;readonly prefix:string}|null {
 const before=source.slice(Math.max(0,caret-64),caret),match=/<([A-Za-z][A-Za-z0-9]*)?$/.exec(before);
 if(!match)return null;
 return {start:caret-(match[1]?.length??0),prefix:(match[1]??"").toLowerCase()};
}
export interface RichSourceEditorAids {
 /** Current completion suggestions (empty when the list is closed). */
 suggestions():readonly string[];
 /** Index of the active suggestion, or -1. */
 active():number;
 /** Re-draw the highlight layer from the textarea's current value. */
 refresh():void;
 dispose():void;
}
let serial=0;
/**
 * Attaches the aids to a source textarea that is already in the document. `onEdit` runs after a completion
 * changed the text (the source view uses it to invalidate its review).
 */
export function attachRichSourceEditorAids(textarea:HTMLTextAreaElement,options:RichSourceEditorAidsOptions={},onEdit:()=>void=()=>{}):RichSourceEditorAids {
 const tags=[...new Set((options.tags??richSourceAdmittedTags).map(tag=>{if(typeof tag!=="string"||!/^[a-z][a-z0-9-]{0,31}$/.test(tag))throw new TypeError("Expected lowercase HTML element names");return tag;}))].sort();
 const d=textarea.ownerDocument,realm=d.defaultView as unknown as {AbortController:typeof AbortController},abort=new realm.AbortController(),signal=abort.signal,id=`breditor-source-aids-${++serial}`;
 const frame=d.createElement("div");frame.dataset["sourceEditor"]="";
 textarea.replaceWith(frame);
 const layer=d.createElement("pre");layer.dataset["sourceHighlight"]="";layer.setAttribute("aria-hidden","true");
 const list=d.createElement("ul");list.id=`${id}-list`;list.setAttribute("role","listbox");list.setAttribute("aria-label","HTML tag suggestions");list.hidden=true;list.dataset["sourceCompletion"]="";
 frame.append(layer,textarea,list);
 const highlight=options.highlight!==false,completion=options.completion!==false;
 if(highlight)textarea.dataset["sourceHighlighted"]="";
 if(completion){textarea.setAttribute("aria-autocomplete","list");textarea.setAttribute("aria-controls",list.id);textarea.setAttribute("aria-expanded","false");textarea.setAttribute("role","combobox");textarea.setAttribute("aria-multiline","true");}
 let shown:string[]=[],index=-1,range:{start:number;end:number}|null=null;
 const draw=()=>{
  if(!highlight){layer.replaceChildren();return;}
  const source=textarea.value;
  if(source.length>RICH_SOURCE_HIGHLIGHT_MAX_UNITS){layer.textContent=source+"\n";return;}
  const nodes:Node[]=tokenizeRichSource(source).map(token=>{if(token.kind==="text")return d.createTextNode(token.text);const span=d.createElement("span");span.dataset["token"]=token.kind;span.textContent=token.text;return span;});
  // A trailing newline keeps the layer as tall as the textarea's last empty line.
  nodes.push(d.createTextNode("\n"));layer.replaceChildren(...nodes);sync();
 };
 const sync=()=>{layer.scrollTop=textarea.scrollTop;layer.scrollLeft=textarea.scrollLeft;};
 const close=()=>{shown=[];index=-1;range=null;list.hidden=true;list.replaceChildren();if(completion){textarea.setAttribute("aria-expanded","false");textarea.removeAttribute("aria-activedescendant");}};
 const select=(next:number)=>{
  index=next;
  for(const [i,item] of [...list.children].entries())item.setAttribute("aria-selected",String(i===index));
  if(index>=0)textarea.setAttribute("aria-activedescendant",`${id}-option-${index}`);else textarea.removeAttribute("aria-activedescendant");
 };
 const suggest=()=>{
  if(!completion||textarea.readOnly||textarea.selectionStart!==textarea.selectionEnd){close();return;}
  const found=completionPrefix(textarea.value,textarea.selectionStart);
  if(!found){close();return;}
  const matches=tags.filter(tag=>tag.startsWith(found.prefix)&&tag!==found.prefix).slice(0,12);
  if(!matches.length){close();return;}
  shown=matches;range={start:found.start,end:textarea.selectionStart};
  list.replaceChildren(...matches.map((tag,i)=>{const item=d.createElement("li");item.id=`${id}-option-${i}`;item.setAttribute("role","option");item.textContent=tag;
   item.addEventListener("pointerdown",event=>{event.preventDefault();accept(i);},{signal});return item;}));
  list.hidden=false;textarea.setAttribute("aria-expanded","true");select(0);
 };
 const accept=(i:number)=>{
  const tag=shown[i],at=range;if(tag===undefined||!at)return;
  const insert=voidTags.has(tag)?`${tag}>`:`${tag}></${tag}>`,caret=at.start+tag.length+1;
  textarea.setRangeText(insert,at.start,at.end,"end");textarea.setSelectionRange(caret,caret);
  close();
  // A completion is ordinary text input: listeners (the source view's review guard, host frameworks) see it.
  textarea.dispatchEvent(new (d.defaultView as unknown as {Event:typeof Event}).Event("input",{bubbles:true}));onEdit();
 };
 textarea.addEventListener("input",()=>{draw();suggest();},{signal});
 textarea.addEventListener("scroll",sync,{signal});
 textarea.addEventListener("blur",close,{signal});
 textarea.addEventListener("click",close,{signal});
 textarea.addEventListener("keydown",event=>{
  if(list.hidden)return;
  if(event.key==="ArrowDown"||event.key==="ArrowUp"){event.preventDefault();select((index+(event.key==="ArrowDown"?1:shown.length-1))%shown.length);}
  else if(event.key==="Enter"||event.key==="Tab"){event.preventDefault();accept(Math.max(0,index));}
  // Escape closes the suggestions only, never the dialog or toolbar panel around the textarea.
  else if(event.key==="Escape"){event.preventDefault();event.stopPropagation();close();}
 },{signal});
 draw();
 return Object.freeze({
  suggestions:()=>Object.freeze([...shown]),active:()=>index,refresh:draw,
  dispose(){abort.abort();close();if(frame.isConnected)frame.replaceWith(textarea);for(const name of ["aria-autocomplete","aria-controls","aria-expanded","role","aria-multiline"])textarea.removeAttribute(name);delete textarea.dataset["sourceHighlighted"];},
 });
}
/** Colours for the highlight layer; the textarea text is transparent above it and its caret stays visible. */
export const richSourceEditorAidStyles=`[data-source-editor]{position:relative}[data-source-editor] [data-source-highlight]{position:absolute;inset:0;margin:0;overflow:hidden;pointer-events:none;box-sizing:border-box;white-space:pre;font:13px ui-monospace,monospace;padding:9px;color:#173d37;border:1px solid transparent}`+
 `[data-source-editor] textarea[data-source-highlighted]{position:relative;background:transparent!important;color:transparent;caret-color:#173d37}[data-source-editor] textarea[data-source-highlighted]::selection{color:transparent;background:rgba(40,110,200,.3)}`+
 `[data-token=tag]{color:#6a737d}[data-token=name]{color:#116329;font-weight:600}[data-token=attribute]{color:#953800}[data-token=value]{color:#0a3069}[data-token=comment]{color:#6e7781;font-style:italic}[data-token=entity]{color:#8250df}`+
 `[data-source-completion]{position:absolute;z-index:1;left:8px;top:8px;margin:0;padding:2px 0;list-style:none;background:white;border:1px solid #aabbb3;border-radius:4px;box-shadow:0 2px 6px rgba(0,0,0,.15);font:13px ui-monospace,monospace}[data-source-completion] li{padding:2px 10px;cursor:pointer}[data-source-completion] li[aria-selected=true]{background:#d7e8df}`;

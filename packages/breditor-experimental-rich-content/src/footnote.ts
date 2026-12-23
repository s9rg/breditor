import {randomUuid} from "./random_uuid.js";
/**
 * Footnotes: an opt-in, first-party **typed inline extension**, not a grammar change (Rust
 * `rich_content/footnote_v1.rs`, docs/FOOTNOTES.md).
 *
 * A host adds the `breditor-footnote/footnote` extension to its profile (bootstrap or shared
 * configuration). A reference is a format on its anchor text (the controls always anchor one
 * grapheme cluster) with two required string properties: a per-insertion identity and the
 * plain-text note. Each maximal run of one equal literal is one reference; its marker renders after
 * the run. Numbers are derived in document order at render/export time and never stored. Rust owns
 * admission (the byte bounds), the generic set/remove command, exact history and replay; this
 * module holds the authoring policy, run grouping and numbering shared by the live and static
 * renderers, the live marker and notes list, and the DOM-free toolbar controls.
 *
 * The live marker is an empty, non-editable `<sup><a>` whose number is CSS generated content, so
 * selection offsets, typing, IME composition, search and copy only see the anchor text. The notes
 * list is a sibling after the editing surface, outside the document text.
 */
import type {FormatLiteral,RichInlineFormatState,RichInlineFormatStateRead,RichSelectionFormatStateRead,RichSelectionPolicy,RichPoint} from "./core.js";
import type {ActionContext,ToolbarControl} from "./actions.js";
import type {RichControlAttachPort,RichToolbarField,RichToolbarReading} from "./toolbar_control_view.js";
import {id,isInlineText,type AstNode,type ElementNode,type RichPresentationModel,type TextNode} from "./model.js";
import {richInlinePresentationHasFootnotes,type RichInlinePresentation} from "./inline_presentation.js";
import type {RichUiLocale} from "./ui_locale.js";

export const richFootnoteExtensionName="breditor-footnote/footnote";
export const richFootnoteFormat="breditor-footnote/footnote";
export const richFootnoteIdProperty="breditor-footnote/id";
export const richFootnoteTextProperty="breditor-footnote/text";
export const richFootnoteIdMaxBytes=64;
export const richFootnoteTextMaxBytes=4096;
/** Class of the live/static marker `<sup>` and of the notes `<section>`. */
export const richFootnoteRefClass="breditor-footnote-ref";
export const richFootnotesClass="breditor-footnotes";
/** Live and static `id` prefixes of a note (`breditor-fn-N`) and of its reference (`breditor-fnref-N`). */
export const richFootnoteIdPrefix="breditor-fn-";
export const richFootnoteRefIdPrefix="breditor-fnref-";

const contract=(name:string,maximum:number)=>Object.freeze({name,presence:"required" as const,valueType:Object.freeze({kind:"string" as const,minimumUtf8Bytes:1,maximumUtf8Bytes:maximum})});
const properties=Object.freeze([contract(richFootnoteIdProperty,richFootnoteIdMaxBytes),contract(richFootnoteTextProperty,richFootnoteTextMaxBytes)]);
/** The extension entry for a profile bootstrap (formats 6–9, e.g. `profileBootstrapJsonV4`). */
export const richFootnoteBootstrapExtensionV1=Object.freeze({
 id:Object.freeze({name:richFootnoteExtensionName,version:1}),dependencies:Object.freeze([]),conflicts:Object.freeze([]),
 inlineFormats:Object.freeze([Object.freeze({kind:richFootnoteFormat,revision:1})]),
 inlineFormatPropertyContracts:Object.freeze([Object.freeze({formatKind:richFootnoteFormat,properties})]),
 inlineFormatToggles:Object.freeze([]),inlineFormatSets:Object.freeze([]),
});
/** The same extension for a shared configuration (`breditor/shared-rich-profile`, formats 1–4). */
export const richFootnoteSharedExtensionV1=Object.freeze({
 id:Object.freeze({name:richFootnoteExtensionName,version:1}),dependencies:Object.freeze([]),conflicts:Object.freeze([]),
 formats:Object.freeze([Object.freeze({kind:richFootnoteFormat,revision:1,properties})]),
});
function withExtension<T>(value:T,entry:unknown,what:string):T{
 const record=value as {extensions?:unknown}|null;
 if(!record||typeof record!=="object"||!Array.isArray(record.extensions))throw new TypeError(`Expected a ${what} with an extensions array`);
 if(record.extensions.some(item=>(item as {id?:{name?:unknown}})?.id?.name===richFootnoteExtensionName))throw new TypeError(`The ${what} already declares the footnote extension`);
 return {...record,extensions:[...record.extensions,entry]} as T;
}
/** Append the footnote extension to a bootstrap JSON string; the result compiles to its own fingerprint. */
export function withRichFootnoteBootstrapV1(bootstrapJson:string):string{
 if(typeof bootstrapJson!=="string")throw new TypeError("Expected profile bootstrap JSON");
 return JSON.stringify(withExtension(JSON.parse(bootstrapJson) as unknown,richFootnoteBootstrapExtensionV1,"profile bootstrap"));
}
/** Append the footnote extension to a shared profile configuration object (copied, never mutated). */
export function withRichFootnoteSharedConfigurationV1<T extends {readonly extensions:readonly unknown[]}>(configuration:T):T{
 return withExtension(JSON.parse(JSON.stringify(configuration)) as T,richFootnoteSharedExtensionV1,"shared configuration");
}

// Controls (C0 including LF, DEL, C1), line/paragraph separators and bidi embedding/override/isolate controls.
const forbidden=/[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/u;
// Unicode White_Space exactly as Rust `char::is_whitespace`.
const space="[\\t\\n\\v\\f\\r \\u0085\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000]";
const edge=new RegExp(`^${space}|${space}$`,"u");
const identity=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const encoder=new TextEncoder();
/** Mirrors Rust `RichFootnote::try_new` for the identity. */
export function isRichFootnoteId(value:unknown):value is string{return typeof value==="string"&&identity.test(value);}
/** Mirrors `RichFootnote::try_new` for the note: 1–4096 UTF-8 bytes, no edge whitespace, no controls. */
export function isRichFootnoteText(value:unknown):value is string{
 if(typeof value!=="string"||!value||edge.test(value)||forbidden.test(value))return false;
 for(const scalar of value){const unit=scalar.charCodeAt(0);if(scalar.length===1&&unit>=0xd800&&unit<=0xdfff)return false;}
 return encoder.encode(value).length<=richFootnoteTextMaxBytes;
}
/** One admitted footnote. */
export interface RichFootnote {readonly id:string;readonly text:string}
/** Admitted footnote of one literal, or `undefined` (not a footnote, or outside the policy). */
export function footnoteOf(format:{readonly type:string;readonly properties:Readonly<Record<string,unknown>>}):RichFootnote|undefined{
 if(format.type!==richFootnoteFormat||Object.keys(format.properties).length!==2)return undefined;
 const id=format.properties[richFootnoteIdProperty],text=format.properties[richFootnoteTextProperty];
 return isRichFootnoteId(id)&&isRichFootnoteText(text)?{id,text}:undefined;
}
/** The format literal of one footnote; throws for values outside the policy. */
export function footnoteFormat(footnote:RichFootnote):FormatLiteral{
 if(!isRichFootnoteId(footnote.id))throw new TypeError("A footnote id is 1-64 characters of [A-Za-z0-9._:-] starting with a letter or digit");
 if(!isRichFootnoteText(footnote.text))throw new TypeError("A footnote is 1-4096 UTF-8 bytes without controls or edge whitespace");
 return {type:richFootnoteFormat,properties:{[richFootnoteIdProperty]:footnote.id,[richFootnoteTextProperty]:footnote.text}};
}
type CatalogProperty={readonly name:string;readonly presence:string;readonly valueType:{readonly kind:string;readonly minimumUtf8Bytes?:number;readonly maximumUtf8Bytes?:number}};
/** Whether a Rust catalog entry is exactly the footnote V1 declaration. */
export function isRichFootnoteDeclaration(format:{readonly kind:string;readonly revision:number;readonly properties:readonly CatalogProperty[]}):boolean{
 const exact=(p:CatalogProperty|undefined,name:string,maximum:number)=>p?.name===name&&p.presence==="required"&&p.valueType.kind==="string"&&p.valueType.minimumUtf8Bytes===1&&p.valueType.maximumUtf8Bytes===maximum;
 return format.kind===richFootnoteFormat&&format.revision===1&&format.properties.length===2&&exact(format.properties[0],richFootnoteIdProperty,richFootnoteIdMaxBytes)&&exact(format.properties[1],richFootnoteTextProperty,richFootnoteTextMaxBytes);
}

/** One text run as both renderers see it. */
export interface FootnoteRun {readonly text:string;readonly formats:readonly FormatLiteral[]}
/** Plain stretches and references. A reference's runs have the footnote literal removed. */
export type FootnoteSegment<R extends FootnoteRun>={readonly kind:"plain";readonly runs:readonly R[]}|{readonly kind:"footnote";readonly footnote:RichFootnote;readonly runs:readonly R[]};
const same=(a:RichFootnote|undefined,b:RichFootnote|undefined)=>a!==undefined&&b!==undefined&&a.id===b.id&&a.text===b.text;
/**
 * Group consecutive runs carrying one equal admitted footnote into one reference (its anchor).
 * A literal outside the authoring policy renders as plain text (its other formats kept).
 */
export function groupFootnoteRuns<R extends FootnoteRun>(runs:readonly R[],rebuild:(run:R,formats:readonly FormatLiteral[])=>R):FootnoteSegment<R>[]{
 const segments:FootnoteSegment<R>[]=[];let plain:R[]=[];
 const flush=()=>{if(plain.length){segments.push({kind:"plain",runs:plain});plain=[];}};
 const strip=(run:R)=>rebuild(run,run.formats.filter(format=>format.type!==richFootnoteFormat));
 for(let index=0;index<runs.length;){
  const run=runs[index]!,literal=run.formats.find(format=>format.type===richFootnoteFormat),footnote=literal&&footnoteOf(literal);
  if(!literal){plain.push(run);index++;continue;}
  if(footnote===undefined){plain.push(strip(run));index++;continue;}
  flush();const group:R[]=[];
  while(index<runs.length){const next=runs[index]!,other=next.formats.find(format=>format.type===richFootnoteFormat);if(!other||!same(footnoteOf(other),footnote))break;group.push(strip(next));index++;}
  segments.push({kind:"footnote",footnote,runs:group});
 }
 flush();return segments;
}
/** Whether any run carries a footnote literal (fast path: documents without footnotes are untouched). */
export function hasFootnoteRuns(runs:readonly FootnoteRun[]):boolean{return runs.some(run=>run.formats.some(format=>format.type===richFootnoteFormat));}
/** One numbered reference in document order. Offsets are UTF-16 within the text block. */
export interface RichFootnoteReference {readonly number:number;readonly block:string;readonly start:number;readonly end:number;readonly footnote:RichFootnote}
/** Every reference of a document in document order, numbered from 1. Code blocks carry no formats. */
export function footnoteReferences(root:ElementNode):RichFootnoteReference[]{
 const out:RichFootnoteReference[]=[];
 const visit=(node:ElementNode):void=>{
  const runs=node.children.filter((child):child is TextNode=>child.kind==="text");
  if(runs.length&&hasFootnoteRuns(runs)){let offset=0;for(const segment of groupFootnoteRuns(runs,(run,formats)=>({...run,formats}))){const length=segment.runs.reduce((sum,run)=>sum+run.text.length,0);if(segment.kind==="footnote")out.push({number:out.length+1,block:id(node),start:offset,end:offset+length,footnote:segment.footnote});offset+=length;}}
  for(const child of node.children as readonly AstNode[])if(child.kind==="element")visit(child);
 };
 visit(root);return out;
}

/** Live marker: an empty non-editable `<sup><a>`; the number is generated content (`richFootnoteStyles`). */
export function createFootnoteMarker(document:Document,number:number,ui:RichUiLocale):HTMLElement{
 const sup=document.createElement("sup");sup.className=richFootnoteRefClass;sup.setAttribute("contenteditable","false");sup.dataset["richFootnoteRef"]=String(number);sup.id=`${richFootnoteRefIdPrefix}${number}`;
 const link=document.createElement("a");link.href=`#${richFootnoteIdPrefix}${number}`;link.setAttribute("role","doc-noteref");link.setAttribute("aria-label",ui.text("footnoteReferenceLabel",{number:String(number)}));link.dataset["footnoteNumber"]=String(number);link.tabIndex=-1;
 sup.append(link);return sup;
}
/** Live notes list (outside the editable surface), or `undefined` without footnotes. */
export function createFootnotesSection(document:Document,notes:readonly RichFootnote[],ui:RichUiLocale):HTMLElement|undefined{
 if(!notes.length)return undefined;
 const section=document.createElement("section");section.className=richFootnotesClass;section.dataset["richFootnotes"]="";section.setAttribute("role","doc-endnotes");section.setAttribute("aria-label",ui.text("footnotesLabel"));
 const list=document.createElement("ol");
 notes.forEach((note,index)=>{
  const number=String(index+1),item=document.createElement("li");item.id=`${richFootnoteIdPrefix}${number}`;item.dataset["richFootnote"]=number;
  const back=document.createElement("a");back.href=`#${richFootnoteRefIdPrefix}${number}`;back.setAttribute("role","doc-backlink");back.setAttribute("aria-label",ui.text("footnoteBackLabel",{number}));back.textContent="↩";
  item.append(document.createTextNode(`${note.text} `),back);list.append(item);
 });
 section.append(list);return section;
}
const sections=new WeakMap<HTMLElement,HTMLElement>();
/** Keep the notes list as the surface's next sibling (removed when there are no footnotes). */
export function placeFootnotesSection(surface:HTMLElement,section:HTMLElement|undefined):void{
 const previous=sections.get(surface);
 if(!section){previous?.remove();sections.delete(surface);return;}
 if(previous)previous.replaceWith(section);else surface.after(section);
 sections.set(surface,section);
}
/** Live CSS: generated marker numbers and a compact notes list. */
export const richFootnoteStyles=`sup.${richFootnoteRefClass}[data-rich-footnote-ref]>a[data-footnote-number]::before{content:attr(data-footnote-number)}sup.${richFootnoteRefClass}{user-select:none;-webkit-user-select:none;line-height:0}sup.${richFootnoteRefClass}>a{text-decoration:none}section.${richFootnotesClass}{border-top:1px solid #c9d8d2;margin-top:16px;padding-top:4px;font-size:.9em}`;

const segmenter=typeof Intl!=="undefined"&&typeof Intl.Segmenter==="function"?new Intl.Segmenter(undefined,{granularity:"grapheme"}):undefined;
/** UTF-16 range of the grapheme cluster ending at (or containing) `offset`, or `undefined` at the start. */
export function graphemeBefore(text:string,offset:number):{start:number;end:number}|undefined{
 if(offset<=0||offset>text.length)return undefined;
 if(segmenter){for(const part of segmenter.segment(text)){const end=part.index+part.segment.length;if(end>=offset)return {start:part.index,end};}return undefined;}
 const low=text.charCodeAt(offset-1),high=offset>=2?text.charCodeAt(offset-2):0;
 return low>=0xdc00&&low<=0xdfff&&high>=0xd800&&high<=0xdbff?{start:offset-2,end:offset}:{start:offset-1,end:offset};
}
const blockText=(node:ElementNode)=>node.children.map(child=>child.kind==="text"?child.text:"").join("");
/** The reference of one text block that contains a caret or ends right at it, or `undefined`. */
export function footnoteAt(model:RichPresentationModel,point:RichPoint):RichFootnoteReference|undefined{
 const node=model.nodes.get(point.block);if(!node)return undefined;
 const at=Number(point.offset),references=footnoteReferences(node);
 return references.find(r=>r.start<at&&at<r.end)??references.find(r=>r.end===at);
}
/** The one grapheme a new footnote anchors: before a caret, or the last of a same-block selection. */
function anchorTarget(model:RichPresentationModel):{block:string;start:number;end:number}|undefined{
 const s=model.view.selection;if(s?.kind!=="text"||s.anchor.block!==s.focus.block)return undefined;
 const node=model.nodes.get(s.focus.block);if(!node||!isInlineText(node))return undefined;
 const value=blockText(node),grapheme=graphemeBefore(value,Math.max(Number(s.anchor.offset),Number(s.focus.offset)));
 if(!grapheme||value.slice(grapheme.start,grapheme.end)==="\n")return undefined;
 return {block:s.focus.block,...grapheme};
}

/**
 * Guarded deletion (docs/FOOTNOTES.md): with a collapsed caret right after a reference (Backspace) or
 * right before it (Delete), the first key selects the anchor instead of deleting it, so a note is
 * never removed by a key press the user did not see coming. Returns the reference and the selection
 * that covers its anchor, or `undefined` when the key should behave normally.
 */
export function footnoteDeletionGuard(model:RichPresentationModel,key:string):{reference:RichFootnoteReference;selection:{kind:"text";anchor:RichPoint;focus:RichPoint}}|undefined{
 if(key!=="Backspace"&&key!=="Delete")return undefined;
 const s=model.view.selection;if(s?.kind!=="text"||s.anchor.block!==s.focus.block||s.anchor.offset!==s.focus.offset)return undefined;
 const at=Number(s.focus.offset),reference=footnoteReferencesInDocument(model).find(r=>r.block===s.focus.block&&(key==="Backspace"?r.end===at:r.start===at));
 if(!reference)return undefined;
 return {reference,selection:{kind:"text",anchor:{block:reference.block,offset:String(reference.start),affinity:"after"},focus:{block:reference.block,offset:String(reference.end),affinity:"before"}}};
}
/** Document-order numbering (the numbers the user sees) for one model. */
function footnoteReferencesInDocument(model:RichPresentationModel):RichFootnoteReference[]{return footnoteReferences(model.root);}
/** References present in `before` whose identity occurs fewer times in `after` (edits keep the identity). */
export function removedFootnotes(before:ElementNode,after:ElementNode):RichFootnoteReference[]{
 if(before===after)return [];
 const old=footnoteReferences(before);if(!old.length)return [];
 const remaining=new Map<string,number>();for(const r of footnoteReferences(after))remaining.set(r.footnote.id,(remaining.get(r.footnote.id)??0)+1);
 return old.filter(r=>{const count=remaining.get(r.footnote.id)??0;if(count>0){remaining.set(r.footnote.id,count-1);return false;}return true;});
}
/** The polite status message for a local edit that removed footnotes, or `undefined`. */
export function footnoteRemovalMessage(before:ElementNode,after:ElementNode,ui:RichUiLocale):string|undefined{
 const removed=removedFootnotes(before,after);
 if(!removed.length)return undefined;
 return removed.length===1?ui.text("footnoteDeleted",{number:String(removed[0]!.number)}):ui.text("footnotesDeleted",{count:String(removed.length)});
}

interface FootnoteReader {
 inlineFormatState(kind:string):RichInlineFormatStateRead;
 supportsSelectionFormatting?():boolean;selectionFormatState?(kind:string):RichSelectionFormatStateRead;
}
/** One explicit footnote intent: complete targets plus a set (validated footnote) or a removal. */
export type FootnoteIntent={readonly targets:readonly {block:string;start:string;end:string}[];readonly footnote:RichFootnote|null};
export interface FootnoteControl {
 readonly id:"footnote"|"remove-footnote";readonly label:string;readonly fields?:readonly RichToolbarField[];
 read(model:RichPresentationModel):RichToolbarReading;
 enabled(model:RichPresentationModel):boolean;
 intent(model:RichPresentationModel,fields:Readonly<Record<string,string>>):FootnoteIntent|null;
}
export interface FootnoteControlOptions {
 /** Identity of a new footnote. Default `fn-` plus a random UUID. Must satisfy `isRichFootnoteId`. */
 readonly newId?:()=>string;
}
/** References intersecting the selection: the one at a caret, or every one overlapping a range. */
function selectedReferences(model:RichPresentationModel):RichFootnoteReference[]{
 const s=model.view.selection;if(s?.kind!=="text")return [];
 if(s.anchor.block===s.focus.block&&s.anchor.offset===s.focus.offset){const at=footnoteAt(model,s.focus);return at?[at]:[];}
 const blocks=model.textBlocks,ai=blocks.findIndex(n=>id(n)===s.anchor.block),fi=blocks.findIndex(n=>id(n)===s.focus.block);if(ai<0||fi<0)return [];
 const forward=ai<fi||ai===fi&&Number(s.anchor.offset)<=Number(s.focus.offset),[start,end]=forward?[s.anchor,s.focus]:[s.focus,s.anchor];
 return blocks.slice(Math.min(ai,fi),Math.max(ai,fi)+1).flatMap(node=>{
  const first=id(node)===start.block?Number(start.offset):0,last=id(node)===end.block?Number(end.offset):Number.MAX_SAFE_INTEGER;
  return footnoteReferences(node).filter(r=>r.start<last&&r.end>first);
 });
}
/** The reference the Footnote field edits: at a caret, or at the anchor grapheme of a selection. */
function editedReference(model:RichPresentationModel):RichFootnoteReference|undefined{
 const s=model.view.selection;if(s?.kind!=="text")return undefined;
 if(s.anchor.block===s.focus.block&&s.anchor.offset===s.focus.offset)return footnoteAt(model,s.focus);
 const target=anchorTarget(model),node=target&&model.nodes.get(target.block);
 return node?footnoteReferences(node).find(r=>r.start<target!.end&&r.end>target!.start):undefined;
}
const randomId=()=>`fn-${randomUuid()}`;
/**
 * Owner-bound DOM-free controls: **Footnote** (a note field; applying edits the reference at the
 * caret, or inserts a new footnote on the grapheme before the caret) and **Remove footnote**.
 * `declared` is whether the owner's profile includes the extension (`richInlinePresentationHasFootnotes`).
 */
export function footnoteControls(core:FootnoteReader,declared:boolean,options:FootnoteControlOptions={}):readonly FootnoteControl[]{
 if(!declared)throw Error("Use a profile that includes the breditor-footnote/footnote extension");
 const native=core.supportsSelectionFormatting?.()===true&&typeof core.selectionFormatState==="function";
 const available=()=>((native?core.selectionFormatState!(richFootnoteFormat):core.inlineFormatState(richFootnoteFormat)).state as RichInlineFormatState).kind!=="unavailable";
 const newId=options.newId??randomId;
 const field:RichToolbarField={id:"text",label:"Note text",type:"text",maxLength:richFootnoteTextMaxBytes};
 return Object.freeze([
  Object.freeze({id:"footnote" as const,label:"Footnote",fields:Object.freeze([field]),
   read(model:RichPresentationModel):RichToolbarReading{const r=editedReference(model);return r?{kind:"uniform",values:{text:r.footnote.text}}:{kind:"unset",values:{text:""}};},
   enabled:(model:RichPresentationModel)=>available()&&(editedReference(model)!==undefined||anchorTarget(model)!==undefined),
   intent(model:RichPresentationModel,fields:Readonly<Record<string,string>>):FootnoteIntent|null{
    const text=(fields["text"]??"").trim();
    if(!text)throw Error("Enter the note text, or use Remove footnote");
    if(!isRichFootnoteText(text))throw Error("A footnote must be 1-4096 UTF-8 bytes on one line without control characters");
    const existing=editedReference(model);
    if(existing)return {targets:[{block:existing.block,start:String(existing.start),end:String(existing.end)}],footnote:{id:existing.footnote.id,text}};
    const target=anchorTarget(model);if(!target)throw Error("Place the caret after the text the footnote belongs to");
    const identity=newId();if(!isRichFootnoteId(identity))throw TypeError("Invalid footnote id");
    return {targets:[{block:target.block,start:String(target.start),end:String(target.end)}],footnote:{id:identity,text}};
   }}),
  Object.freeze({id:"remove-footnote" as const,label:"Remove footnote",
   read(model:RichPresentationModel):RichToolbarReading{return {kind:selectedReferences(model).length?"uniform":"unset"};},
   enabled:(model:RichPresentationModel)=>available()&&selectedReferences(model).length>0,
   intent(model:RichPresentationModel):FootnoteIntent|null{const refs=selectedReferences(model);return refs.length?{targets:refs.map(r=>({block:r.block,start:String(r.start),end:String(r.end)})),footnote:null}:null;}}),
 ]);
}
/** The native `setInlineFormat` command of one footnote intent: one exact Undo step. */
export function footnoteCommand(intent:FootnoteIntent){
 return {kind:"setInlineFormat" as const,data:{change:intent.footnote===null?{kind:"remove" as const,format:richFootnoteFormat}:{kind:"set" as const,formatsJson:JSON.stringify([footnoteFormat(intent.footnote)])},targets:intent.targets.map(t=>({...t}))}};
}
/** Opens a form control from a slash item: the port the toolbar attaches, then `activate()`. */
export function footnoteFormOpener():{attach(port:RichControlAttachPort):void;open():void}{
 let attached:RichControlAttachPort|undefined;
 return {attach(port){attached=port;},open(){if(attached&&!attached.signal.aborted)attached.activate();}};
}
/** Local toolbar adapters (Footnote, Remove footnote), bound to the owner they were built for. Append them
 * to a toolbar, e.g. `toolbar:(core,standard,presentation)=>[...standard,...footnoteToolbarControls(core,presentation)]`. */
export function footnoteToolbarControls<P extends RichSelectionPolicy="original">(core:FootnoteReader&object,presentation:RichInlinePresentation,options:FootnoteControlOptions={}):readonly ToolbarControl<P>[]{
 return footnoteControls(core,richInlinePresentationHasFootnotes(presentation),options).map(spec=>{
  const form=spec.fields?footnoteFormOpener():undefined;
  return {id:spec.id,label:spec.label,...(spec.fields?{fields:spec.fields}:{}),...(form?{attach:form.attach,open:form.open}:{}),
   read:(c:ActionContext<P>)=>spec.read(c.model),
   enabled:(c:ActionContext<P>)=>spec.enabled(c.model),
   command(c:ActionContext<P>,_value?:string,fields:Readonly<Record<string,string>>={}){
    if(c.core!==(core as unknown))throw Error("Footnote control belongs to a different Rust owner");
    const intent=spec.intent(c.model,fields);return intent?footnoteCommand(intent):null;
   }} satisfies ToolbarControl<P>;
 });
}

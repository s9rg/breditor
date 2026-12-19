// Rich V6 custom block kinds (docs/RICH_LANGUAGE_V6.md slice 15): the opaque value law mirrored from Rust
// (`custom_block.rs`), the canonical attribute serializer, the resolved registry manifest, live presentation and the
// per-kind controls generated from the manifest. Rust owns grammar, the registry check, identities and history; a
// block whose kind the host does not render shows an opaque card with its fallback text and is never executed.
import type {RichToolbarField,RichToolbarReading,RichControlAttachPort} from "./toolbar_control_view.js";
import {id,type ElementNode} from "./model.js";
import type {RichCoreEditor,RichSelectionPolicy} from "./core.js";
import {positionAfter,type ActionContext,type ToolbarControl} from "./actions.js";

export const richCustomBlockKind="breditor/custom-block";
export const richCustomBlockClass="breditor-custom-block";
export const richCustomBlockLimits=Object.freeze({attributesBytes:16*1024,fallbackBytes:1024,maxRevision:65_535,depth:4,entries:64});

export type RichCustomAttributeValue=null|boolean|number|string|readonly RichCustomAttributeValue[]|{readonly [key:string]:RichCustomAttributeValue};
export type RichCustomAttributes=Readonly<Record<string,RichCustomAttributeValue>>;
/** One stored custom block: its kind, the registered revision it was written at, its attributes and fallback. */
export interface RichCustomBlockValue {readonly kind:string;readonly revision:number;readonly attributes:RichCustomAttributes;readonly fallback?:string}

const part=/^[a-z][a-z0-9-]{0,63}$/,key=/^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
// Rust `char::is_control` is Unicode Cc: U+0000–U+001F and U+007F–U+009F.
const attributeControl=/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/,fallbackControl=/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;
const loneSurrogate=/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const encoder=new TextEncoder(),bytes=(value:string):number=>encoder.encode(value).length;

/** A qualified kind `namespace/name` outside the reserved `breditor` namespace. */
export function customKindAdmitted(kind:string):boolean{
 const [namespace,name,...rest]=kind.split("/");
 return rest.length===0&&namespace!==undefined&&name!==undefined&&namespace!=="breditor"&&part.test(namespace)&&part.test(name);
}
/** A fallback text: at most 1024 UTF-8 bytes, no control character other than line feed. */
export function customFallbackAdmitted(text:string):boolean{
 return !fallbackControl.test(text)&&!loneSurrogate.test(text)&&bytes(text)<=richCustomBlockLimits.fallbackBytes;
}
const isRecord=(value:unknown):value is Record<string,unknown>=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const zeroSign=new DataView(new ArrayBuffer(8));
/** Negative zero by the IEEE sign byte; avoids the JavaScriptCore `Object.is` path (docs/WEBKIT_FAULT_RECOVERY.md). */
function negativeZero(value:number):boolean{if(value!==0)return false;zeroSign.setFloat64(0,value,false);return zeroSign.getUint8(0)===0x80;}
function valueAdmitted(value:unknown,depth:number):boolean{
 if(value===null||typeof value==="boolean")return true;
 if(typeof value==="number")return Number.isSafeInteger(value)&&!negativeZero(value);
 if(typeof value==="string")return !attributeControl.test(value)&&!loneSurrogate.test(value);
 if(Array.isArray(value))return depth<richCustomBlockLimits.depth&&value.length<=richCustomBlockLimits.entries&&value.every(item=>valueAdmitted(item,depth+1));
 return isRecord(value)&&objectAdmitted(value,depth+1);
}
function objectAdmitted(entries:Record<string,unknown>,depth:number):boolean{
 const keys=Object.keys(entries);
 return depth<=richCustomBlockLimits.depth&&keys.length<=richCustomBlockLimits.entries&&keys.every(name=>key.test(name)&&valueAdmitted(entries[name],depth));
}
function write(value:unknown):string{
 if(Array.isArray(value))return `[${value.map(write).join(",")}]`;
 // Keys are ASCII, so code-unit order equals Rust's byte order.
 if(isRecord(value))return `{${Object.keys(value).sort().map(name=>`${JSON.stringify(name)}:${write(value[name])}`).join(",")}}`;
 return JSON.stringify(value);
}
/** The canonical bytes of an admitted attributes object (keys ascending, no whitespace), byte-identical to Rust's
 * `rich_custom_canonical_attributes`; undefined when the object breaks the opaque law. */
export function canonicalCustomAttributes(entries:unknown):string|undefined{
 if(!isRecord(entries)||!objectAdmitted(entries,1))return undefined;
 const text=write(entries);return bytes(text)<=richCustomBlockLimits.attributesBytes?text:undefined;
}
/** Whether `text` is exactly the canonical form of an admitted attributes object. */
export function customAttributesAdmitted(text:string):boolean{
 if(bytes(text)>richCustomBlockLimits.attributesBytes)return false;
 try{return canonicalCustomAttributes(JSON.parse(text))===text;}catch{return false;}
}
export const isCustomBlock=(node:ElementNode|undefined):boolean=>node?.type===richCustomBlockKind;
/** The stored value of a custom block element, or undefined when it breaks the opaque law. */
export function customBlockValue(node:ElementNode):RichCustomBlockValue|undefined{
 const p=node.properties,kind=p["breditor/custom-kind"],revision=p["breditor/custom-revision"],attributes=p["breditor/custom-attributes"],fallback=p["breditor/custom-fallback"];
 if(typeof kind!=="string"||!customKindAdmitted(kind)||typeof revision!=="number"||!Number.isInteger(revision)||revision<1||revision>richCustomBlockLimits.maxRevision)return undefined;
 if(typeof attributes!=="string"||!customAttributesAdmitted(attributes))return undefined;
 if(fallback!==undefined&&(typeof fallback!=="string"||!customFallbackAdmitted(fallback)))return undefined;
 return Object.freeze({kind,revision,attributes:Object.freeze(JSON.parse(attributes) as RichCustomAttributes),...(fallback!==undefined?{fallback}:{})});
}

// --- Manifest ------------------------------------------------------------------------------------------------------------
interface AttributeBase {readonly required:boolean;readonly label?:string}
export type RichCustomAttributeSpec=
 |AttributeBase&{readonly type:"string";readonly maxBytes:number;readonly multiline:boolean}
 |AttributeBase&{readonly type:"integer";readonly minimum:number;readonly maximum:number}
 |AttributeBase&{readonly type:"boolean"}
 |AttributeBase&{readonly type:"enum";readonly values:readonly string[];readonly allowedBy?:string};
/** One registered kind as the owner resolved it (`setCustomBlockRegistry`): option overrides already applied. */
export interface RichCustomBlockManifestEntry {
 readonly kind:string;readonly revision:number;readonly label:string;
 readonly attributes:Readonly<Record<string,RichCustomAttributeSpec>>;
 readonly options:Readonly<Record<string,boolean|number|string|readonly string[]>>;
}
export type RichCustomBlockManifest=readonly RichCustomBlockManifestEntry[];
/** Parse the manifest JSON an owner returns; throws `TypeError` for any other shape. */
export function parseCustomBlockManifest(json:string):RichCustomBlockManifest{
 const value:unknown=JSON.parse(json);
 if(!Array.isArray(value)||!value.every(entry=>isRecord(entry)&&typeof entry["kind"]==="string"&&customKindAdmitted(entry["kind"])&&typeof entry["revision"]==="number"&&typeof entry["label"]==="string"&&isRecord(entry["attributes"])&&isRecord(entry["options"])))throw new TypeError("Invalid custom block manifest");
 return Object.freeze(value as RichCustomBlockManifestEntry[]);
}
/** The enum values a new command may write for `spec` under the resolved options (`allowedBy` narrowing). */
export function allowedCustomEnumValues(entry:RichCustomBlockManifestEntry,spec:RichCustomAttributeSpec&{type:"enum"}):readonly string[]{
 if(spec.allowedBy===undefined)return spec.values;
 const allowed=entry.options[spec.allowedBy];
 return Array.isArray(allowed)?spec.values.filter(value=>allowed.includes(value)):spec.values;
}

// --- Presentation ----------------------------------------------------------------------------------------------------------
/** A host renderer for one registered kind: render `value` into `target` (a child of the non-editable card). Return
 * (or resolve) `false`, throw or reject to keep the opaque card. Renderers run only in host code; the document never
 * carries script. */
export type RichCustomBlockRenderer=(value:RichCustomBlockValue,target:HTMLElement)=>boolean|void|Promise<boolean|void>;
export interface RichCustomBlockLabels {readonly block:string;readonly unavailable:string}
export const defaultRichCustomBlockLabels:RichCustomBlockLabels=Object.freeze({block:"Custom block",unavailable:"Not available in this editor"});
/** Validate `RichEmbedHost.customBlocks`; throws `TypeError`. */
export function requireCustomBlockRenderers(value:unknown):void{
 if(value===undefined)return;
 if(!isRecord(value))throw new TypeError("embeds.customBlocks must be an object");
 for(const [kind,renderer] of Object.entries(value))if(!customKindAdmitted(kind)||typeof renderer!=="function")throw new TypeError(`embeds.customBlocks.${kind} is invalid`);
}
/** One custom block's element: a non-editable, node-selectable card. A host renderer for its kind replaces the card
 * body on success; otherwise the card shows the kind and the fallback text (`data-custom-state="opaque"`). */
export function createCustomBlockElement(document:Document,node:ElementNode,renderers:Readonly<Record<string,RichCustomBlockRenderer>>|undefined,labels:RichCustomBlockLabels=defaultRichCustomBlockLabels):HTMLElement{
 const block=id(node),value=customBlockValue(node),element=document.createElement("div");
 element.className=richCustomBlockClass;element.dataset["richBlock"]=block;element.dataset["selectNode"]=block;element.setAttribute("contenteditable","false");
 const kind=value?.kind??"";element.dataset["customKind"]=kind;element.setAttribute("aria-label",kind?`${labels.block}: ${kind}`:labels.block);
 const card=document.createElement("div");card.className=`${richCustomBlockClass}-card`;
 const name=document.createElement("div");name.className=`${richCustomBlockClass}-kind`;name.textContent=kind||labels.block;card.append(name);
 const fallback=document.createElement("div");fallback.className=`${richCustomBlockClass}-fallback`;fallback.textContent=value?.fallback??labels.unavailable;card.append(fallback);
 element.append(card);element.dataset["customState"]="opaque";
 // Own-property lookup only: a kind such as "constructor" never reaches the prototype.
 const renderer=value&&renderers&&Object.prototype.hasOwnProperty.call(renderers,value.kind)?renderers[value.kind]:undefined;
 if(value&&renderer){
  const target=document.createElement("div");target.className=`${richCustomBlockClass}-rendered`;
  const settle=(ok:boolean|void):void=>{if(ok===false){target.remove();return;}card.hidden=true;element.dataset["customState"]="ready";};
  element.append(target);
  try{const result=renderer(value,target);if(result instanceof Promise)void result.then(settle,()=>settle(false));else settle(result);}catch{settle(false);}
 }
 return element;
}
export const richCustomBlockStyles=`:is([data-breditor-rich],[data-breditor-shared]) .${richCustomBlockClass}{margin:12px 0;padding:8px;border:1px dashed #94a3b8;border-radius:4px;cursor:default;user-select:none;-webkit-user-select:none}`+
 `:is([data-breditor-rich],[data-breditor-shared]) .${richCustomBlockClass}-kind{color:GrayText;font-size:.85em;font-family:ui-monospace,monospace}`+
 `:is([data-breditor-rich],[data-breditor-shared]) .${richCustomBlockClass}-fallback{white-space:pre-wrap;overflow-wrap:anywhere}`;

// --- Controls ----------------------------------------------------------------------------------------------------------------
type ModelLike={readonly view:{readonly selection:unknown};readonly nodes:ReadonlyMap<string,ElementNode>};
/** The node-selected custom block of `model`, if any. */
export function selectedCustomBlock(model:ModelLike):ElementNode|undefined{
 const selection=model.view.selection as {kind?:string;block?:string}|null;if(selection?.kind!=="node"||selection.block===undefined)return undefined;
 const node=model.nodes.get(selection.block);return isCustomBlock(node)?node:undefined;
}
/** One editor-independent control for a registered kind: its form generated from the attribute schema, its reading of
 * a selected block of that kind, and the attributes an apply produces with the block it edits (`edit`) or none. */
export interface RichCustomBlockControlDefinition {
 readonly id:string;readonly label:string;readonly kind:string;readonly revision:number;readonly fields:readonly RichToolbarField[];
 read(model:ModelLike):RichToolbarReading;
 apply(model:ModelLike,values:Readonly<Record<string,string>>):{readonly attributes:RichCustomAttributes;readonly fallback?:string;readonly edit?:string};
 attach(port:RichControlAttachPort):void;
}
const fallbackField="__fallback";
/** A generated control holds at most this many attribute fields (the toolbar form's 8 minus **Fallback text**). */
export const richCustomBlockControlAttributes=7;
/** Controls for every kind of `manifest` with at most 7 attributes (a kind with more needs a host-built control).
 * Booleans and enums are selects (the blank choice leaves an optional one unset), integers numbers, strings text or
 * textarea; a trailing **Fallback text** field is stored for editors without the extension. `apply` throws
 * `TypeError` for input outside the schema; Rust checks again. */
export function customBlockControlDefinitions(manifest:RichCustomBlockManifest):readonly RichCustomBlockControlDefinition[]{
 return Object.freeze(manifest.filter(entry=>Object.keys(entry.attributes).length<=richCustomBlockControlAttributes).map((entry):RichCustomBlockControlDefinition=>{
  const names=Object.keys(entry.attributes).sort();
  const fields:RichToolbarField[]=names.map(name=>{
   const spec=entry.attributes[name]!,label=spec.label??name;
   switch(spec.type){
    case "string":return {id:name,label,type:spec.multiline?"textarea":"text",maxLength:spec.maxBytes};
    case "integer":return {id:name,label,type:"number",min:spec.minimum,max:spec.maximum};
    case "boolean":return {id:name,label,type:"select",options:[{value:"true",label:"Yes"},{value:"false",label:"No"}]};
    case "enum":return {id:name,label,type:"select",options:allowedCustomEnumValues(entry,spec).map(value=>({value,label:value}))};
   }
  });
  fields.push({id:fallbackField,label:"Fallback text",type:"textarea",maxLength:richCustomBlockLimits.fallbackBytes});
  const selected=(model:ModelLike):ElementNode|undefined=>{const node=selectedCustomBlock(model);return node&&customBlockValue(node)?.kind===entry.kind?node:undefined;};
  return {id:`custom-block:${entry.kind}`,label:entry.label,kind:entry.kind,revision:entry.revision,fields:Object.freeze(fields),
   read:model=>{
    const node=selected(model),value=node?customBlockValue(node):undefined;if(!value)return {kind:"unset"};
    const values:Record<string,string>={[fallbackField]:value.fallback??""};
    for(const name of names){const stored=value.attributes[name];values[name]=stored===undefined||stored===null?"":typeof stored==="object"?JSON.stringify(stored):String(stored);}
    return {kind:"uniform",values};
   },
   apply:(model,values)=>{
    const attributes:Record<string,RichCustomAttributeValue>={},edited=selected(model),stored=edited?customBlockValue(edited)?.attributes:undefined;
    for(const name of names){
     const spec=entry.attributes[name]!,raw=values[name]??"";
     // A stored enum value that the option override no longer allows cannot be kept (Rust checks `allowedBy` on every
     // edit); say so instead of silently dropping it.
     const kept=stored?.[name];
     if(raw===""&&spec.type==="enum"&&typeof kept==="string"&&!allowedCustomEnumValues(entry,spec).includes(kept))throw new TypeError(`${spec.label??name} "${kept}" is no longer allowed; choose another value`);
     if(raw===""&&spec.type!=="string"){if(spec.required)throw new TypeError(`${spec.label??name} is required`);continue;}
     if(raw===""&&!spec.required)continue;
     switch(spec.type){
      case "string":{
       // The registry's rule: no control characters, except line feeds in a multi-line field.
       const text=raw.replace(/\r\n?/g,"\n");
       if(!spec.multiline&&text.includes("\n"))throw new TypeError(`${spec.label??name} is one line`);
       if(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/u.test(text))throw new TypeError(`${spec.label??name} contains a control character`);
       if(bytes(text)>spec.maxBytes)throw new TypeError(`${spec.label??name} is too long`);attributes[name]=text;break;}
      case "integer":{const number=Number(raw);if(!/^-?[0-9]+$/.test(raw.trim())||!Number.isSafeInteger(number)||number<spec.minimum||number>spec.maximum)throw new TypeError(`${spec.label??name} is out of range`);attributes[name]=number;break;}
      case "boolean":if(raw!=="true"&&raw!=="false")throw new TypeError(`${spec.label??name} is invalid`);attributes[name]=raw==="true";break;
      case "enum":if(!allowedCustomEnumValues(entry,spec).includes(raw))throw new TypeError(`${spec.label??name} is not allowed`);attributes[name]=raw;break;
     }
    }
    if(canonicalCustomAttributes(attributes)===undefined)throw new TypeError("These custom block details are not admitted");
    const fallback=(values[fallbackField]??"").replace(/\r\n?/g,"\n");
    if(!customFallbackAdmitted(fallback))throw new TypeError("The fallback text is not admitted");
    return {attributes:Object.freeze(attributes),...(fallback!==""?{fallback}:{}),...(edited?{edit:id(edited)}:{})};
   },
   attach:port=>{
    const matches=(element:Element|null|undefined):element is HTMLElement=>element instanceof HTMLElement&&port.surface.contains(element)&&element.dataset["customKind"]===entry.kind;
    port.surface.addEventListener("dblclick",event=>{if(matches((event.target as Element|null)?.closest?.(`.${richCustomBlockClass}`))){event.preventDefault();port.activate();}},{signal:port.signal});
    port.surface.addEventListener("keydown",event=>{
     if(event.key!=="Enter"||event.isComposing||event.shiftKey||event.altKey||event.ctrlKey||event.metaKey)return;
     if(!matches(port.surface.querySelector(`.${richCustomBlockClass}[data-node-selected]`)))return;
     event.preventDefault();event.stopImmediatePropagation();port.activate();
    },{signal:port.signal,capture:true});
   }};
 }));
}
type CustomBlockOwner={richLanguageVersion?():number;supportsCustomBlocks?():boolean;customBlockManifest?():RichCustomBlockManifest};
/** The local V6 custom block controls: one per kind of the owner's installed registry (read when called; make the
 * toolbar again after `setCustomBlockRegistry`). Each inserts its kind after the selection, or edits a selected block
 * of its kind; every apply is one Undo step. */
export function customBlockToolbarControls<P extends RichSelectionPolicy>(core:RichCoreEditor<P>&CustomBlockOwner):readonly ToolbarControl<P>[]{
 if(core.richLanguageVersion?.()!==6||core.supportsCustomBlocks?.()!==true)return Object.freeze([]);
 const bound=(c:ActionContext<P>):void=>{if(c.core!==core)throw Error("Custom block control belongs to a different Rust owner");};
 return Object.freeze(customBlockControlDefinitions(core.customBlockManifest?.()??[]).map((definition):ToolbarControl<P>=>({id:definition.id,label:definition.label,owner:core,fields:definition.fields,attach:definition.attach,
  enabled:c=>{const s=c.model.view.selection;return s!==null&&s?.kind!=="document";},
  read:c=>definition.read(c.model),
  command:(c,_value,values={})=>{bound(c);const result=definition.apply(c.model,values),fallback=result.fallback!==undefined?{fallback:result.fallback}:{};
   return result.edit!==undefined?{kind:"setCustomBlock",data:{block:result.edit,attributes:result.attributes,...fallback}}:{kind:"insertCustomBlock",data:{position:positionAfter(c),block:c.allocate("custom"),kind:definition.kind,attributes:result.attributes,...fallback}};}})));
}

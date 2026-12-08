/**
 * Formatted-scope requests (docs/AI_AND_LANGUAGE_TOOLS.md, "Formatted scope"). The explicit target's text blocks are
 * copied, with their own formats, links and block properties, into one native rich clipboard transfer (sliced at the
 * target's UTF-16 offsets) and exported through the host's explicit interchange adapter as Markdown or HTML. The
 * adapter validates the transfer natively before export; nothing outside the target blocks is included, and images,
 * comments, review metadata and identity never are.
 */
import type {RichClipboardInterchange,RichInterchangeNotice} from "./clipboard_interchange.js";
import {aiInterchangeNotices} from "./ai_interchange.js";
import {utf8Bytes,type RichAiTarget} from "./ai_tools_host.js";

export type RichAiInputFormat="markdown"|"html";
/** What a provider receives with a formatted-scope request, alongside the plain `text` and `segments`. */
export interface RichAiFormattedScope {readonly format:RichAiInputFormat;readonly content:string;readonly losses:readonly RichInterchangeNotice[]}
export type RichAiFormattedExport=Readonly<{ok:true;value:RichAiFormattedScope}>|Readonly<{ok:false;error:string}>;
interface Text {kind:"text";text:string;formats:readonly unknown[]}
interface Element {kind:"element";type:string;entityId?:unknown;properties:Record<string,unknown>;children:readonly (Element|Text)[]}
const kept=new Set(["breditor/paragraph","breditor/heading","breditor/code-block"]);
function find(root:Element,id:string):Element|undefined{
 const stack:Element[]=[root];
 while(stack.length){const node=stack.pop()!;if(node.properties?.["breditor/block-id"]===id&&node!==root)return node;for(let i=node.children.length-1;i>=0;i--){const child=node.children[i]!;if(child.kind==="element")stack.push(child);}}
 return undefined;
}
/** Formats never sent with a scope: a mention carries an account or entity id (only its label text is sent). */
const withheld=new Set(["breditor/mention"]);
/** The block's children within [start, end): text runs sliced, zero-length inline children inside the range kept. */
function slice(block:Element,start:number,end:number):(Element|Text)[]{
 const out:(Element|Text)[]=[];let at=0;
 for(const child of block.children){
  if(child.kind==="text"){const from=Math.max(start,at),to=Math.min(end,at+child.text.length);if(to>from)out.push({...child,text:child.text.slice(from-at,to-at),formats:child.formats.filter(format=>!withheld.has((format as {type?:unknown}).type as string))});at+=child.text.length;}
  else if(start<=at&&at<end)out.push(child);
 }
 // Native canonical text: adjacent runs with equal formats merge.
 const merged:(Element|Text)[]=[];
 for(const node of out){const last=merged[merged.length-1];if(node.kind==="text"&&last?.kind==="text"&&JSON.stringify(last.formats)===JSON.stringify(node.formats))merged[merged.length-1]={...last,text:last.text+node.text};else merged.push(node);}
 return merged;
}
/** The target as one native `breditor/rich-clipboard` flow transfer (validated by the adapter, not here). A
 * clipboard root carries the reserved clipboard document id, never the source document's. */
export function aiScopeClipboard(target:RichAiTarget):string{
 const document=JSON.parse(target.documentJson) as Record<string,unknown>&{root:Element};
 const blocks=target.segments.map(segment=>{
  const block=find(document.root,segment.block);if(!block)throw Error("The target block is missing");
  const children=slice(block,segment.start,segment.end);
  return kept.has(block.type)?{...block,children}:{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":segment.block},children};
 });
 return JSON.stringify({format:"breditor/rich-clipboard",formatVersion:1,kind:"flow",document:{...document,root:{...document.root,properties:{"breditor/document-id":"breditor-clipboard"},children:blocks}}});
}
/** Export the target as Markdown or HTML through the explicit adapter, bounded to `maxBytes` of output. */
export function exportAiScope(adapter:RichClipboardInterchange,target:RichAiTarget,format:RichAiInputFormat,maxBytes:number):RichAiFormattedExport{
 let clipboard:string;try{clipboard=aiScopeClipboard(target);}catch{return Object.freeze({ok:false,error:"invalid-source"});}
 const result=format==="markdown"?adapter.exportMarkdown(clipboard):adapter.exportHtml(clipboard);
 if(result?.ok!==true||typeof result.value!=="string"){const raw=(result as {error?:unknown}|undefined)?.error,error=typeof raw==="string"&&/^[a-z][a-z0-9-]{0,63}$/.test(raw)?raw:"rejected";return Object.freeze({ok:false,error});}
 if(utf8Bytes(result.value)>maxBytes)return Object.freeze({ok:false,error:"too-large"});
 return Object.freeze({ok:true,value:Object.freeze({format,content:result.value,losses:aiInterchangeNotices(result.losses??[])})});
}

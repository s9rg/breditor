import type {HtmlImportLimitName,HtmlImportLimits,InterchangeErrorCode,InterchangeLoss,InterchangeLossCode,InterchangeResourceLimit} from "./types.js";
export const limits=Object.freeze({sourceBytes:1024*1024,parsedNodes:32768,depth:48,outputNodes:16384,outputBytes:1024*1024,rows:256,columns:128,cells:4096,markdownTokens:32768});
/**
 * Host-adjustable HTML import limits (package README, "HTML import resource limits"). `default`
 * applies when a host passes nothing; a host may choose any integer from 1 up to `max`. Where `max`
 * equals `default` the limit can only be lowered: a larger value would be refused later anyway (the
 * source ceiling, the depth this library's own export is checked against, the safe-link URL ceiling).
 */
export const htmlImportLimitBounds:Readonly<Record<HtmlImportLimitName,Readonly<{default:number;max:number}>>>=Object.freeze({
  sourceBytes:Object.freeze({default:limits.sourceBytes,max:limits.sourceBytes}),
  nodes:Object.freeze({default:limits.parsedNodes,max:4*limits.parsedNodes}),
  depth:Object.freeze({default:limits.depth,max:limits.depth}),
  textBytes:Object.freeze({default:limits.sourceBytes,max:limits.sourceBytes}),
  attributes:Object.freeze({default:64,max:1024}),
  attributeBytes:Object.freeze({default:256*1024,max:limits.sourceBytes}),
  styleAttributes:Object.freeze({default:8192,max:4*limits.parsedNodes}),
  styleAttributeBytes:Object.freeze({default:8192,max:64*1024}),
  styleElements:Object.freeze({default:32,max:256}),
  stylesheetBytes:Object.freeze({default:64*1024,max:256*1024}),
  cssRules:Object.freeze({default:256,max:1024}),
  cssDeclarations:Object.freeze({default:8192,max:32768}),
  urlBytes:Object.freeze({default:2048,max:2048}),
});
const limitNames=Object.freeze(Object.keys(htmlImportLimitBounds) as HtmlImportLimitName[]);
export const defaultHtmlImportLimits:HtmlImportLimits=Object.freeze(Object.fromEntries(limitNames.map(name=>[name,htmlImportLimitBounds[name].default])) as Record<HtmlImportLimitName,number>);
/** Resolve host overrides once, up front. A malformed override is a host programming error and throws. */
export function resolveHtmlImportLimits(value:unknown):HtmlImportLimits {
  if(value===undefined)return defaultHtmlImportLimits;
  if(value===null||typeof value!=="object"||Array.isArray(value))throw new TypeError("htmlImportLimits must be a plain object");
  const resolved:Record<string,number>={...defaultHtmlImportLimits};
  for(const [name,limit]of Object.entries(value)){
    if(!Object.hasOwn(htmlImportLimitBounds,name))throw new TypeError("Unknown HTML import limit");
    if(limit===undefined)continue;
    const max=htmlImportLimitBounds[name as HtmlImportLimitName].max;
    if(typeof limit!=="number"||!Number.isSafeInteger(limit)||limit<1||limit>max)throw new RangeError(`HTML import limit ${name} must be an integer from 1 to ${max}`);
    resolved[name]=limit;
  }
  return Object.freeze(resolved) as HtmlImportLimits;
}
/** Loss code of a truncated (not refused) limit: `resource-limit-` plus the kebab-case limit name. */
export function limitLossCode(name:HtmlImportLimitName):InterchangeLossCode {
  return `resource-limit-${name.replace(/[A-Z]/g,c=>`-${c.toLowerCase()}`)}` as InterchangeLossCode;
}
export class ConversionFailure extends Error {constructor(readonly code:InterchangeErrorCode,readonly limit?:InterchangeResourceLimit){super(code);}}
export function fail(code:InterchangeErrorCode):never{throw new ConversionFailure(code);}
/** Refuse the whole conversion with `resource-limit`, naming the exceeded limit. */
export function failLimit(limit:InterchangeResourceLimit):never{throw new ConversionFailure("resource-limit",limit);}
/**
 * The closed failure of an entry point. Only an import failure (`withLimit`) carries `limit`, and only
 * when a named limit refused it; export failures keep the plain `{ok:false,error,losses}` shape.
 */
export function failureResult(error:unknown,losses:readonly InterchangeLoss[],withLimit=true):Readonly<{ok:false;error:InterchangeErrorCode;limit?:InterchangeResourceLimit;losses:readonly InterchangeLoss[]}> {
  if(!(error instanceof ConversionFailure))return Object.freeze({ok:false,error:"native-admission",losses});
  return Object.freeze(!withLimit||error.limit===undefined?{ok:false,error:error.code,losses}:{ok:false,error:error.code,limit:error.limit,losses});
}
/** Reject ill-formed UTF-16 rather than letting TextEncoder replace its source scalars. */
export function bytes(source:string):number {
  let count=0;
  for(let i=0;i<source.length;i++){
    const u=source.charCodeAt(i);
    if(u>=0xd800&&u<=0xdbff){const next=source.charCodeAt(++i);if(!(next>=0xdc00&&next<=0xdfff))fail("invalid-source");count+=4;}
    else if(u>=0xdc00&&u<=0xdfff)fail("invalid-source");
    else count+=u<0x80?1:u<0x800?2:3;
  }
  return count;
}
/** UTF-8 length when it is at most `max`, otherwise any larger value (checks the UTF-16 length first). */
export function boundedBytes(source:string,max:number):number{return source.length>max?source.length:bytes(source);}
export function sourceWithinBudget(source:unknown,maxBytes:number=limits.sourceBytes):asserts source is string {
  if(typeof source!=="string"||source.includes("\u0000"))fail("invalid-source");
  // The O(1) UTF-16 length check precedes the O(n) UTF-8 count, so a 50 MB string refuses at once.
  if(boundedBytes(source,maxBytes)>maxBytes)failLimit("sourceBytes");
}
export class Budget {
  #nodes=0;#ids=0;#losses=new Map<InterchangeLossCode,number>();
  /** Set by Markdown import: the HTML being parsed is rendered output, already bounded as `outputBytes`,
   * so the host's `sourceBytes` (which applied to the Markdown source) does not apply to it again. */
  renderedMarkdown=false;
  /** HTML import limits in force for this conversion: host-resolved, or the defaults. */
  constructor(readonly html:HtmlImportLimits=defaultHtmlImportLimits){}
  node():void{if(++this.#nodes>limits.outputNodes)failLimit("outputNodes");}
  id():string{return `external-${++this.#ids}`;}
  loss(code:InterchangeLossCode,count=1):void{this.#losses.set(code,(this.#losses.get(code)??0)+count);}
  /** Record content dropped by a truncating limit. */
  truncated(name:HtmlImportLimitName,count=1):void{this.loss(limitLossCode(name),count);}
  losses():readonly InterchangeLoss[]{return Object.freeze([...this.#losses].sort(([a],[b])=>a<b?-1:1).map(([code,count])=>Object.freeze({code,count,effect:code==="markdown-feature"||code==="html-repaired"?"compatibility":"loss"})));}
}

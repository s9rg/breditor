/**
 * External change-set review (`external-change-set-review@1`): text and formatting differences generated
 * outside the editor (a diff service, another editor, an import) are reviewed change by change. Each change
 * can be accepted (one guarded native publication and one Undo step), rejected (no effect) or staged as a
 * tracked suggestion with its own reviewable identity. The set is untrusted input: the envelope is admitted
 * strictly, every change is validated by the agent tool contract (schema, document, native grammar) before
 * anything can reach the editor, and invalid changes are reported, never applied. Review display data grants
 * no editing authority. A change whose target region changed since the set's revision is refused as stale
 * before publication; unaffected live content is never touched.
 */
import {createRichAgentTools,RichAgentError,type RichAgentReview,type RichAgentTools,type RichAgentToolsHost,type RichAgentToolsOptions,type RichAgentErrorCode} from "./ai_agent_tools.js";
import type {RichAgentEditTool} from "./ai_agent_schema.js";
import type {RichCommandOutcome} from "./core.js";

/** Largest admitted change-set JSON and number of changes. */
export const RICH_EXTERNAL_CHANGE_SET_MAX_BYTES=1024*1024;
export const RICH_EXTERNAL_CHANGE_SET_MAX_CHANGES=64;
const TOOLS:readonly RichAgentEditTool[]=["replace_range","set_format","insert_blocks","delete_blocks","set_block_type"];
const ID=/^[A-Za-z0-9._:-]{1,128}$/;

export type RichExternalChangeStatus="pending"|"invalid"|"accepted"|"rejected"|"proposed"|"stale";
export interface RichExternalChangeItem {
 readonly id:string;
 readonly title:string|null;
 readonly tool:RichAgentEditTool|null;
 readonly status:RichExternalChangeStatus;
 /** Why the change is invalid or stale; plain text, never markup. */
 readonly error:{readonly code:RichAgentErrorCode|"invalid_change";readonly message:string}|null;
 /** Display-only before/after data from the agent review, or null. Grants no mutation authority. */
 readonly review:RichAgentReview|null;
 /** Suggestion id after `stage`, or null. */
 readonly proposal:string|null;
}
export interface RichExternalChangeSetReview {
 /** The document revision the external set was generated against. */
 readonly revision:string;
 items():readonly RichExternalChangeItem[];
 /** Apply one pending change as ONE guarded native publication (one Undo step). Throws `stale_target` when its target changed. */
 accept(id:string):RichCommandOutcome|"queued";
 /** Discard one pending change; the document is not changed. */
 reject(id:string):void;
 /** File one pending change as a tracked suggestion (requires a host suggestion port). Returns the suggestion id. */
 stage(id:string):Promise<string>;
 subscribe(listener:()=>void):()=>void;
 dispose():void;
}
export interface RichExternalChangeSetOptions extends Pick<RichAgentToolsOptions,"formats"> {}

class InvalidChange extends Error {constructor(message:string){super(message);this.name="InvalidChange";}}
const plain=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==="object"&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;

interface Entry {
 id:string;title:string|null;tool:RichAgentEditTool|null;args:Record<string,unknown>|null;
 status:RichExternalChangeStatus;error:RichExternalChangeItem["error"];tools:RichAgentTools|null;proposal:string|null;
 /** Proposal-filing tools that read the set's revision when the review opened (host suggestion port only). */
 proposals:RichAgentTools|null;
}

/** Admit the untrusted envelope `{format:"breditor/external-change-set",formatVersion:1,revision,changes:[{id,title?,tool,args}]}`. */
function admitEnvelope(input:unknown):{revision:string;changes:unknown[]}{
 let value=input;
 if(typeof value==="string"){
  if(value.length>RICH_EXTERNAL_CHANGE_SET_MAX_BYTES)throw new RichAgentError("too_large","The change set is too large");
  try{value=JSON.parse(value);}catch{throw new RichAgentError("invalid_arguments","The change set is not valid JSON");}
 }
 if(!plain(value))throw new RichAgentError("invalid_arguments","The change set must be a plain object");
 const keys=Object.keys(value).sort().join(",");
 const v=value as {format?:unknown;formatVersion?:unknown;revision?:unknown;changes?:unknown};
 if(keys!=="changes,format,formatVersion,revision"||v.format!=="breditor/external-change-set"||v.formatVersion!==1)
  throw new RichAgentError("invalid_arguments","Unknown change-set format or fields");
 if(typeof v.revision!=="string"||!v.revision||v.revision.length>256)throw new RichAgentError("invalid_arguments","The change set needs its document revision");
 if(!Array.isArray(v.changes)||v.changes.length>RICH_EXTERNAL_CHANGE_SET_MAX_CHANGES)
  throw new RichAgentError("too_large",`A change set holds at most ${RICH_EXTERNAL_CHANGE_SET_MAX_CHANGES} changes`);
 return {revision:v.revision,changes:v.changes};
}

class ExternalChangeSet implements RichExternalChangeSetReview {
 readonly revision:string;
 #entries:Entry[]=[];
 #listeners=new Set<()=>void>();
 #disposed=false;
 #host:RichAgentToolsHost;
 #options:RichExternalChangeSetOptions;
 constructor(host:RichAgentToolsHost,revision:string,entries:Entry[],options:RichExternalChangeSetOptions){
  this.#host=host;this.revision=revision;this.#entries=entries;this.#options=options;
 }
 items():readonly RichExternalChangeItem[]{
  return this.#entries.map(e=>Object.freeze({id:e.id,title:e.title,tool:e.tool,status:e.status,error:e.error,
   review:e.status==="pending"||e.status==="stale"?e.tools?.review()??null:null,proposal:e.proposal}));
 }
 #entry(id:string):Entry{
  if(this.#disposed)throw new RichAgentError("disposed","The change-set review was disposed");
  const entry=this.#entries.find(e=>e.id===id);
  if(!entry)throw new RichAgentError("invalid_arguments","Unknown change id");
  if(entry.status!=="pending")throw new RichAgentError("conflict",`The change is ${entry.status}`);
  return entry;
 }
 #emit():void{for(const listener of [...this.#listeners]){try{listener();}catch{/* A host listener cannot change review state. */}}}
 /** Internal: a change's state moved outside a review call (for example a peer staled its target). */
 changed():void{if(!this.#disposed)this.#emit();}
 accept(id:string):RichCommandOutcome|"queued"{
  const entry=this.#entry(id);
  try{
   const outcome=entry.tools!.accept();
   if(outcome!=="queued"){entry.status="accepted";entry.tools!.dispose();entry.tools=null;entry.proposals?.dispose();entry.proposals=null;this.#emit();}
   return outcome;
  }catch(error){
   if(error instanceof RichAgentError&&error.code==="stale_target"){
    entry.status="stale";entry.error={code:"stale_target",message:"The document changed where this change applies; nothing was applied"};
    this.#emit();
   }
   throw error;
  }
 }
 reject(id:string):void{
  const entry=this.#entry(id);
  entry.tools?.reject();entry.tools?.dispose();entry.tools=null;entry.proposals?.dispose();entry.proposals=null;entry.status="rejected";this.#emit();
 }
 async stage(id:string):Promise<string>{
  const entry=this.#entry(id);
  if(!entry.proposals)throw new RichAgentError("unsupported","This editor has no suggestion system to stage changes in");
  // Filed against the set's ORIGINAL revision: the agent contract re-bases it only when every target is
  // unchanged since then, and refuses `stale_target` otherwise; offsets are never mapped into new text.
  const result=await entry.proposals.call(entry.tool!,{...entry.args,revision:this.revision});
  if(!result.ok){
   if(result.error.code==="stale_target"||result.error.code==="stale_revision"){
    entry.status="stale";entry.error={code:result.error.code,message:result.error.message};this.#emit();
   }
   throw new RichAgentError(result.error.code,result.error.message);
  }
  const proposal=String((result.result as {proposal?:unknown}).proposal??"");
  if(!proposal)throw new RichAgentError("unsupported","The suggestion system did not file the change");
  entry.proposal=proposal;entry.status="proposed";
  entry.tools?.dispose();entry.tools=null;entry.proposals.dispose();entry.proposals=null;this.#emit();
  return proposal;
 }
 subscribe(listener:()=>void):()=>void{this.#listeners.add(listener);return()=>{this.#listeners.delete(listener);};}
 dispose():void{
  if(this.#disposed)return;this.#disposed=true;
  for(const entry of this.#entries){entry.tools?.dispose();entry.tools=null;entry.proposals?.dispose();entry.proposals=null;}
  this.#listeners.clear();
 }
}

/** The host without its suggestion port, so a change is staged locally (never filed) until the user decides. */
function stagingHost(host:RichAgentToolsHost):RichAgentToolsHost{
 return {
  agentState:()=>host.agentState(),
  subscribeAgent:listener=>host.subscribeAgent(listener),
  agentView:()=>host.agentView(),
  applyAgentPlan:(plan,revision)=>host.applyAgentPlan(plan,revision),
  allocateAgentBlock:()=>host.allocateAgentBlock(),
  ...(host.agentKind?{agentKind:host.agentKind}:{}),
 };
}

/**
 * Open a review of an external change set against the host's CURRENT document. The set's `revision` must be
 * the current revision (generate the set from a fresh read); otherwise every change is reported stale and
 * nothing can be applied. Each change is validated independently: invalid ones are listed with their error.
 */
export async function createRichExternalChangeSetReview(host:RichAgentToolsHost,input:unknown,options:RichExternalChangeSetOptions={}):Promise<RichExternalChangeSetReview>{
 const {revision,changes}=admitEnvelope(input);
 const current=host.agentState().revision;
 const seen=new Set<string>();
 const entries:Entry[]=[];
 for(const [index,input] of changes.entries()){
  const fallback=`change-${index+1}`;
  const raw=(plain(input)?input:{}) as {id?:unknown;title?:unknown;tool?:unknown;args?:unknown};
  try{
   if(!plain(input))throw new InvalidChange("A change must be a plain object");
   const keys=Object.keys(raw);
   if(keys.some(k=>!["id","title","tool","args"].includes(k))||!keys.includes("id")||!keys.includes("tool")||!keys.includes("args"))
    throw new InvalidChange("A change has exactly id, tool, args and an optional title");
   if(typeof raw.id!=="string"||!ID.test(raw.id))throw new InvalidChange("A change id is 1-128 letters, digits, '.', '_', ':' or '-'");
   if(seen.has(raw.id))throw new InvalidChange("Duplicate change id");
   if(raw.title!==undefined&&(typeof raw.title!=="string"||raw.title.length>200))throw new InvalidChange("A change title is plain text up to 200 characters");
   if(typeof raw.tool!=="string"||!(TOOLS as readonly string[]).includes(raw.tool))throw new InvalidChange("Unsupported change kind");
   if(!plain(raw.args)||Object.hasOwn(raw.args,"revision"))throw new InvalidChange("Change arguments are a plain object without a revision");
   seen.add(raw.id);
   entries.push({id:raw.id,title:typeof raw.title==="string"?raw.title:null,tool:raw.tool as RichAgentEditTool,args:raw.args,
    status:"pending",error:null,tools:null,proposal:null,proposals:null});
  }catch(error){
   if(!(error instanceof InvalidChange))throw error;
   const id=typeof raw.id==="string"&&ID.test(raw.id)&&!seen.has(raw.id)?raw.id:fallback;
   seen.add(id);
   entries.push({id,title:null,tool:null,args:null,status:"invalid",error:{code:"invalid_change",message:error.message},tools:null,proposal:null,proposals:null});
  }
 }
 const review=new ExternalChangeSet(host,revision,entries,options);
 for(const entry of entries){
  if(entry.status!=="pending")continue;
  if(revision!==current){entry.status="stale";entry.error={code:"stale_revision",message:"The change set was generated for another document revision"};continue;}
  // One review-mode tool instance per change: validates schema, document and native grammar, stages
  // without changing the document, and later applies exactly this change as one publication.
  const tools=createRichAgentTools(stagingHost(host),{...options,mode:"review"});
  const read=await tools.call("get_document",{maxBlocks:1});
  const staged=read.ok?await tools.call(entry.tool!,{...entry.args,revision}):read;
  if(!staged.ok){
   tools.dispose();
   entry.status=staged.error.code==="stale_target"||staged.error.code==="stale_revision"?"stale":"invalid";
   entry.error={code:staged.error.code,message:staged.error.message};
   continue;
  }
  entry.tools=tools;
  tools.subscribe(()=>{if(entry.status==="pending"&&tools.review()?.stale){entry.status="stale";entry.error={code:"stale_target",message:"The document changed where this change applies"};review.changed();}});
  if(host.proposeAgentPlan){
   const proposals=createRichAgentTools(host,{...options,mode:"review"});
   const filed=await proposals.call("get_document",{maxBlocks:1});
   if(filed.ok&&(filed.result as {revision?:unknown}).revision===revision)entry.proposals=proposals;else proposals.dispose();
  }
 }
 return review;
}

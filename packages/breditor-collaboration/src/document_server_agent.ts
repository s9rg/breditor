import {randomUuid} from "@breditor/experimental-rich-content/rendering";
/**
 * Agent tools over the opt-in document server (docs/AI_AGENT_TOOLS.md, "Document server"): the same nine tools,
 * validation, bounds and stale rules as editors, with reads from the server's Reader snapshot and every edit filed as
 * ONE native proposal through `POST /documents/v1/rooms/{room}/suggestions/proposals`. The server authenticates the
 * caller, checks that it is an allowlisted agent account with the room's current propose right, captures the commands
 * at exactly the read revision, audits the attempt and publishes the proposal without changing accepted content.
 *
 * The host owns the transport (`request`): credentials, origin, TLS and retries never enter this module, and nothing
 * here opens a connection by itself. Server answers are untrusted input and are validated before use.
 *
 * Applying is not a tool call here. A reviewer accepts the proposal in a shared editor (the ordinary suggestion
 * decision), or a host with injection rights applies native commands through the audited `/injections` endpoint.
 */
import {createRichAgentTools,RichAgentError,type RichAgentPlan,type RichAgentTools,type RichAgentToolsHost,type RichAgentToolsOptions} from "@breditor/experimental-rich-content";
import {sharedAgentCommands} from "./ai_agent_tools.js";

/** One answer of the host transport. `body` is the parsed JSON body (or `null`). */
export interface DocumentServerAgentResponse {readonly status:number;readonly body:unknown}
/** The host's authenticated JSON transport against the document server's origin (paths start with `/documents/v1/`). */
export type DocumentServerAgentRequest=(method:"GET"|"POST",path:string,body?:unknown)=>Promise<DocumentServerAgentResponse>;
export interface DocumentServerAgentHostOptions {
 /** Room name (1–64 of `A-Za-z0-9._-`). */
 readonly room:string;
 readonly request:DocumentServerAgentRequest;
}
/** The agent port plus explicit snapshot refresh. Reads use the last refreshed snapshot only. */
export interface DocumentServerAgentHost extends RichAgentToolsHost {
 /** Read the room's current snapshot (Reader access). Call before the first tool call and to pick up later changes. */
 refresh():Promise<void>;
 /** Stop: further reads and proposals refuse with `disposed`. */
 dispose():void;
}

const MAX_REVISION=64*1024;
const MAX_DOCUMENT_CHARS=16*1024*1024;
const roomPattern=/^[a-z0-9][a-z0-9-]{0,63}$/;
const plain=(value:unknown):value is Record<string,unknown>=>typeof value==="object"&&value!==null&&!Array.isArray(value);
function serverCode(body:unknown):string{const code=plain(body)?body["code"]:undefined;return typeof code==="string"&&/^[a-z_]{1,64}$/.test(code)?code:"unknown";}

/** Adapt the document server to the agent tools port (proposals only). */
export function documentServerAgentHost(options:DocumentServerAgentHostOptions):DocumentServerAgentHost{
 if(typeof options?.request!=="function")throw new TypeError("Expected a document server request function");
 if(typeof options.room!=="string"||!roomPattern.test(options.room))throw new TypeError("Expected a document server room name");
 const {request,room}=options,base=`/documents/v1/rooms/${room}`;
 const namespace=`br:agent:${randomUuid()}`;let counter=0n;
 const listeners=new Set<()=>void>();
 let view:{revision:string;documentJson:string}|null=null,busy=0,disposed=false;
 const emit=()=>{for(const listener of [...listeners])listener();};
 const live=()=>{if(disposed)throw new RichAgentError("disposed","The document server agent was disposed");};
 return Object.freeze({
  agentKind:"shared" as const,
  agentState:()=>Object.freeze({revision:view?.revision??"",closed:disposed,busy:busy>0||view===null,composing:false,readOnly:false}),
  subscribeAgent:(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};},
  agentView:()=>{live();if(!view)throw new RichAgentError("busy","Read the document server snapshot first");return Object.freeze({revision:view.revision,documentJson:view.documentJson,selection:null});},
  async refresh():Promise<void>{
   live();busy++;emit();
   try{
    const {status,body}=await request("GET",base);
    if(status!==200)throw new RichAgentError(status===403?"read_only":"native_refused",`The document server refused the read (${serverCode(body)})`);
    if(!plain(body)||body["format"]!=="breditor/relay-document-snapshot"||body["formatVersion"]!==1||body["room"]!==room)throw new RichAgentError("native_refused","Unexpected document server snapshot");
    const revision=body["revision"],document=body["document"];
    if(typeof revision!=="string"||!revision||revision.length>MAX_REVISION||!plain(document)||!plain(document["root"])||document["root"]["kind"]!=="element")throw new RichAgentError("native_refused","Unexpected document server snapshot");
    const documentJson=JSON.stringify(document);
    if(documentJson.length>MAX_DOCUMENT_CHARS)throw new RichAgentError("too_large","The document is too large to read");
    if(!disposed)view={revision,documentJson};
   }finally{busy--;emit();}
  },
  applyAgentPlan():never{
   throw new RichAgentError("unsupported","The document server files agent edits as proposals; a reviewer applies them");
  },
  async proposeAgentPlan(plan:RichAgentPlan,title:string,revision:string):Promise<string>{
   live();
   if(view?.revision!==revision)throw new RichAgentError("stale_revision","The document changed; read it again");
   busy++;emit();
   try{
    const {status,body}=await request("POST",`${base}/suggestions/proposals`,{baseRevision:revision,title,commands:sharedAgentCommands(plan)});
    if(status===409&&serverCode(body)==="stale_revision")throw new RichAgentError("stale_revision","The document changed on the server; read it again");
    if(status===403)throw new RichAgentError("read_only","This account cannot propose changes in this room");
    if(status!==201&&status!==200)throw new RichAgentError("native_refused",`The document server refused the proposal (${serverCode(body)})`);
    const id=plain(body)&&plain(body["suggestion"])&&plain(body["suggestion"]["suggestion"])?body["suggestion"]["suggestion"]["id"]:undefined;
    if(typeof id!=="string"||!id||id.length>256)throw new RichAgentError("native_refused","Unexpected document server proposal answer");
    return id;
   }finally{busy--;emit();}
  },
  allocateAgentBlock:()=>`${namespace}:p:${counter++}`,
  dispose():void{if(disposed)return;disposed=true;view=null;emit();listeners.clear();},
 });
}
/** Agent tools over the document server: review mode, every edit filed as a proposal. Call `host.refresh()` first. */
export function createDocumentServerAgentTools(options:DocumentServerAgentHostOptions&Omit<RichAgentToolsOptions,"mode"|"useProposals">):{readonly tools:RichAgentTools;readonly host:DocumentServerAgentHost}{
 const {room,request,...rest}=options;
 const host=documentServerAgentHost({room,request});
 return Object.freeze({host,tools:createRichAgentTools(host,{...rest,mode:"review",useProposals:true})});
}

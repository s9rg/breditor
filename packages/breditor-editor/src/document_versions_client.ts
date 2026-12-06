/**
 * @internal Typed client for the document server's version catalog endpoints
 * (`/documents/v1/rooms/{room}/versions…`, docs/DOCUMENT_SERVER_API.md#versions). The host supplies
 * the base URL, the room, and authentication through `headers` (for example
 * `{authorization: "Bearer …"}`) and, optionally, its own `fetch`. Every non-2xx answer becomes a
 * {@link DocumentServerError} carrying the server's stable `code`. Not exported from a public route yet.
 */
export interface DocumentVersionEntry{
 readonly id:string;readonly sequence:string;readonly name:string;readonly author:string;readonly createdAtMs:string;
}
export interface DocumentVersionsPage{
 readonly enabled:boolean;readonly versions:readonly DocumentVersionEntry[];readonly nextCursor:string|null;
}
export interface DocumentVersionChange{
 readonly target:Readonly<{kind:"document"}|{kind:"block";id:string}>;
 /** Kind in the version; `null` when the block exists only now. */
 readonly beforeKind:string|null;
 /** Kind now; `null` when the block exists only in the version. */
 readonly afterKind:string|null;
 readonly aspects:readonly string[];readonly propertiesChanged:readonly string[];
}
export interface DocumentVersionRestorePreview{
 readonly version:string;
 /** The revision the preview was computed at: pass it to {@link DocumentVersionsClient.restore}. */
 readonly revision:string;
 /** `unchanged` when restore would author nothing. */
 readonly outcome:"restore"|"unchanged";
 readonly restoreEnabled:boolean;readonly identical:boolean;
 readonly changes:readonly DocumentVersionChange[];
}
export type DocumentVersionRestoreResult=
 Readonly<{kind:"restored";revision:string}>|Readonly<{kind:"unchanged";revision:string}>;
export interface DocumentVersionPublished{
 readonly version:DocumentVersionEntry;readonly revision:string;readonly duplicate:boolean;
}
/** The endpoints the versions panel uses; {@link createDocumentVersionsClient} implements them. */
export interface DocumentVersionsClient{
 list(cursor?:string):Promise<DocumentVersionsPage>;
 preview(id:string):Promise<DocumentVersionRestorePreview>;
 /** Restore at exactly `baseRevision`; a moved room is `409 stale_revision`. */
 restore(id:string,baseRevision:string):Promise<DocumentVersionRestoreResult>;
 publish(name:string,baseRevision?:string):Promise<DocumentVersionPublished>;
 enableCatalog():Promise<void>;
}
export interface DocumentVersionsClientOptions{
 /** Server origin plus any path prefix, for example `https://docs.example.com`. */
 readonly baseUrl:string;
 readonly room:string;
 /** Request headers, read before every call (authentication). */
 headers?():Record<string,string>|Promise<Record<string,string>>;
 /** Defaults to `globalThis.fetch`. */
 fetch?(url:string,init:RequestInit):Promise<Response>;
}

/** A refused or failed request: HTTP `status` and the server's stable error `code`. */
export class DocumentServerError extends Error{
 readonly status:number;readonly code:string;
 /** The current revision, when the server reports one (`409 stale_revision`). */
 readonly revision:string|undefined;
 constructor(status:number,code:string,revision?:string){
  super(`${code} (HTTP ${status})`);this.name="DocumentServerError";this.status=status;this.code=code;this.revision=revision;
 }
}

const record=(value:unknown):Record<string,unknown>=>{
 if(typeof value!=="object"||value===null||Array.isArray(value))throw new DocumentServerError(0,"invalid_response");
 return value as Record<string,unknown>;
};
const text=(value:unknown):string=>{if(typeof value!=="string")throw new DocumentServerError(0,"invalid_response");return value;};
const decimal=(value:unknown):string=>typeof value==="number"&&Number.isSafeInteger(value)?String(value):text(value);
const entry=(value:unknown):DocumentVersionEntry=>{
 const raw=record(value);
 return Object.freeze({id:text(raw["id"]),sequence:decimal(raw["sequence"]),name:text(raw["name"]),author:text(raw["author"]),createdAtMs:decimal(raw["createdAtMs"])});
};
const kind=(value:unknown):string|null=>value===null||value===undefined?null:text(value);
const change=(value:unknown):DocumentVersionChange=>{
 const raw=record(value),target=record(raw["target"]);
 const strings=(list:unknown)=>Object.freeze((Array.isArray(list)?list:[]).map(text));
 return Object.freeze({
  target:Object.freeze(target["kind"]==="block"?{kind:"block" as const,id:text(target["id"])}:{kind:"document" as const}),
  beforeKind:kind(raw["beforeKind"]),afterKind:kind(raw["afterKind"]),
  aspects:strings(raw["aspects"]),propertiesChanged:strings(raw["propertiesChanged"]),
 });
};

export function createDocumentVersionsClient(options:DocumentVersionsClientOptions):DocumentVersionsClient{
 const base=`${options.baseUrl.replace(/\/+$/,"")}/documents/v1/rooms/${encodeURIComponent(options.room)}/versions`;
 const send=options.fetch??((url:string,init:RequestInit)=>globalThis.fetch(url,init));
 const call=async(method:"GET"|"POST",path:string,body?:unknown):Promise<Record<string,unknown>>=>{
  const headers:Record<string,string>={...(await options.headers?.()),...(body===undefined?{}:{"content-type":"application/json"})};
  const response=await send(base+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
  let parsed:unknown=null;
  try{parsed=await response.json();}catch{parsed=null;}
  if(!response.ok){
   const error=typeof parsed==="object"&&parsed!==null?parsed as Record<string,unknown>:{};
   throw new DocumentServerError(response.status,typeof error["code"]==="string"?error["code"]:"http_error",
    typeof error["revision"]==="string"?error["revision"]:undefined);
  }
  return record(parsed);
 };
 const version=(id:string)=>`/${encodeURIComponent(id)}`;
 return Object.freeze({
  async list(cursor?:string){
   const raw=await call("GET",cursor===undefined?"":`?cursor=${encodeURIComponent(cursor)}`);
   return Object.freeze({enabled:raw["enabled"]===true,versions:Object.freeze((Array.isArray(raw["versions"])?raw["versions"]:[]).map(entry)),
    nextCursor:typeof raw["nextCursor"]==="string"?raw["nextCursor"]:null});
  },
  async preview(id:string){
   const raw=await call("GET",`${version(id)}/restore-preview`);
   const outcome=raw["outcome"]==="unchanged"?"unchanged" as const:"restore" as const;
   return Object.freeze({version:text(raw["version"]),revision:text(raw["revision"]),outcome,
    restoreEnabled:raw["restoreEnabled"]===true,identical:raw["identical"]===true,
    changes:Object.freeze((Array.isArray(raw["changes"])?raw["changes"]:[]).map(change))});
  },
  async restore(id:string,baseRevision:string){
   const raw=await call("POST",`${version(id)}/restore`,{baseRevision});
   return Object.freeze({kind:raw["kind"]==="unchanged"?"unchanged" as const:"restored" as const,revision:text(raw["revision"])});
  },
  async publish(name:string,baseRevision?:string){
   const raw=await call("POST","",baseRevision===undefined?{name}:{name,baseRevision});
   return Object.freeze({version:entry(raw),revision:text(raw["revision"]),duplicate:raw["duplicate"]===true});
  },
  async enableCatalog(){await call("POST","/catalog");},
 });
}

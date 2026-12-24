// A shared owner refusal while a persistent session opens (docs/SUPPORTED_LIMITS.md#shared-owner-refusals) is a coded
// SharedEditorError with the unchanged native message, like the same refusal during a command or version read.
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {IDBFactory} from "fake-indexeddb";
import {SharedEditorError} from "../../breditor-collaboration/src/core.js";
import {SharedPersistentSession} from "../../breditor-collaboration/src/persistence/shared_session.js";
import {SharedReviewPersistentSession} from "../../breditor-collaboration/src/persistence/review_session.js";
import {SharedSegmentedPersistentSession} from "../../breditor-collaboration/src/persistence/segmented_session.js";
import type {SharedRustOwner} from "../../breditor-collaboration/src/types.js";

const causalView="feasibility budget exceeded: rich causal view bytes";
const released=vi.fn();
beforeEach(()=>{
 vi.stubGlobal("indexedDB",new IDBFactory());released.mockReset();
 vi.stubGlobal("navigator",Object.assign(Object.create(globalThis.navigator),{locks:{request:(_n:string,_o:unknown,callback:(lock:object)=>Promise<void>)=>Promise.resolve().then(()=>callback({})).then(()=>{released();})}}));
});
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});

async function refusal(open:()=>Promise<unknown>):Promise<unknown>{
 try{await open();}catch(error){return error;}
 throw new Error("open was admitted");
}
const throwing=(failure:unknown)=>vi.fn(():SharedRustOwner=>{throw failure;});
const base={room:"room",writer:"101"};
const review={actor:"reviewer",principal:"author",access:"comment" as const};
const families:readonly (readonly [string,(create:()=>SharedRustOwner,database:string)=>Promise<unknown>])[]=[
 ["SharedPersistentSession.open",(create,database)=>SharedPersistentSession.open({...base,database,create,restore:create} as never)],
 ["SharedReviewPersistentSession.open",(create,database)=>SharedReviewPersistentSession.open({...base,database,richLanguage:3,history:"explicit",
  rangeEditing:"general-v1",selectionEditing:"document-v1",review,create,restore:create} as never)],
 ["SharedSegmentedPersistentSession.open",(create,database)=>SharedSegmentedPersistentSession.open({...base,database,richLanguage:3,history:"explicit",
  rangeEditing:"general-v1",selectionEditing:"document-v1",searchHistory:null,reviewedHistory:null,readOnly:false,initialGenerations:{root:"root",active:"active"},create,restoreSegmented:create} as never)],
];

describe("shared owner refusals at session open",()=>{
 it.each(families)("%s codes the causal view limit as breditor_shared.document_limit",async(_name,open)=>{
  const create=throwing(causalView),error=await refusal(()=>open(create,`causal-${_name}`));
  expect(create).toHaveBeenCalledOnce();
  expect(error).toBeInstanceOf(SharedEditorError);
  expect(error).toMatchObject({code:"breditor_shared.document_limit",message:causalView});
  // Both leases are released, so the same writer can open again.
  await vi.waitFor(()=>expect(released).toHaveBeenCalled());
 });
 it.each(families)("%s codes other native strings by the shared table and passes errors through",async(_name,open)=>{
  expect(await refusal(()=>open(throwing("feasibility budget exceeded: rich journal entries"),`journal-${_name}`))).toMatchObject({code:"breditor_shared.history_limit",message:"feasibility budget exceeded: rich journal entries"});
  expect(await refusal(()=>open(throwing("something else"),`unknown-${_name}`))).toMatchObject({code:"breditor_shared.refused",message:"something else"});
  const coded=new SharedEditorError("host_code","Host refusal"),plain=new Error("Host failure");
  expect(await refusal(()=>open(throwing(coded),`coded-${_name}`))).toBe(coded);
  expect(await refusal(()=>open(throwing(plain),`plain-${_name}`))).toBe(plain);
 });
});

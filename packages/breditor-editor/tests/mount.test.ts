import {beforeEach,expect,it,vi} from "vitest";
const mocks=vi.hoisted(()=>({compile:vi.fn(),runtime:vi.fn(),mount:vi.fn()}));
vi.mock("../src/runtime.js",()=>({initializeLocalRuntime:mocks.runtime}));
vi.mock("@breditor/experimental-rich-content",()=>({compileStandardRichProfileV1:mocks.compile,compileStandardStructuralRichProfileV2:mocks.compile,compileStandardLayoutRichProfileV3:mocks.compile,compileStandardRichProfileV4:mocks.compile,createRichToolbarV4:()=>[],createStandardRichInlinePresentationV1:()=>({}),createStandardRichToolbarV1:()=>["standard"],createStructuralRichToolbarV2:()=>[],createLayoutRichToolbarV3:()=>[],mountRichEditor:mocks.mount,insertImageFiles:vi.fn()}));
import {mountLocalEditor,isLocalEditorMountAbort,type LocalEditorMount} from "../src/mount.js";
import {openLocalEditor} from "../src/local.js";
type MountOptions={onChange:(view:unknown,outcome:unknown)=>void;onError:(error:unknown)=>void;toolbar:unknown;label?:string};
function setup(){
 const core={supportsReadOnly:()=>true,setReadOnly:vi.fn(()=>true),execute:vi.fn(),dispose:vi.fn(),view:()=>({})};
 const profile={descriptor:()=>({schema:{name:"example/unit",version:1},schemaFingerprint:"test"}),inlineCatalogJson:()=>"[]",createEditor:vi.fn(()=>core),restoreEditor:vi.fn(()=>core),dispose:vi.fn()};
 const doms:{dispose:ReturnType<typeof vi.fn>;setReadOnly:ReturnType<typeof vi.fn>;options:MountOptions}[]=[];
 mocks.compile.mockReturnValue(profile);
 mocks.mount.mockImplementation((host:HTMLElement,options:MountOptions)=>{
  const surface=document.createElement("div");surface.className="surface";host.replaceChildren(surface);
  const dom={surface,toolbar:document.createElement("div"),status:document.createElement("p"),options,setReadOnly:vi.fn(()=>true),checkpointJson:()=>"checkpoint",view:()=>({}),dispose:vi.fn(()=>{host.replaceChildren();core.dispose();})};
  doms.push(dom);return dom;
 });
 const host=document.createElement("main"),original=document.createElement("button");host.append(original);document.body.append(host);
 return {host,original,core,doms};
}
/** A Wasm initialization the test settles by hand. */
function pendingRuntime(){let resolve!:(value:unknown)=>void,reject!:(error:unknown)=>void;mocks.runtime.mockReturnValue(new Promise((ok,fail)=>{resolve=ok;reject=fail;}));return {resolve:()=>resolve({}),reject};}
const settle=async(mount:LocalEditorMount)=>{try{await mount.ready;}catch{/* Observed by the caller. */}};
beforeEach(()=>{vi.clearAllMocks();mocks.runtime.mockResolvedValue({});document.body.replaceChildren();});

it("creates, mounts with toolbar and options, and destroys idempotently",async()=>{
 const t=setup(),toolbar=vi.fn((_core:unknown,standard:readonly unknown[])=>[...standard,"custom"]);
 const mount=mountLocalEditor(t.host,{label:"Notes",toolbar:toolbar as never,initial:{kind:"document",documentJson:"native"}});
 expect(mount.phase).toBe("starting");expect(mount.editor).toBeNull();
 const editor=await mount.ready;
 expect(mount.phase).toBe("ready");expect(mount.editor).toBe(editor);
 expect(t.doms).toHaveLength(1);expect(t.doms[0]!.options.label).toBe("Notes");expect(t.doms[0]!.options.toolbar).toEqual(["standard","custom"]);
 expect(t.host.querySelector(".surface")).not.toBeNull();
 mount.destroy();mount.destroy();
 expect(t.doms[0]!.dispose).toHaveBeenCalledTimes(1);expect(mount.phase).toBe("destroyed");expect(mount.editor).toBeNull();
 expect(()=>editor.view()).not.toThrow();// The mock owner has no disposed guard; the real one throws.
 expect(await mount.ready).toBe(editor);// A settled ready never changes.
 // Destroy released the claim synchronously: a direct opening can claim the host at once.
 (await openLocalEditor({host:t.host})).dispose();
});

it("destroy before Wasm is ready rejects ready with a handled AbortError and restores the host",async()=>{
 const t=setup(),runtime=pendingRuntime();
 const mount=mountLocalEditor(t.host,{});
 await Promise.resolve();mount.destroy();
 const error=await mount.ready.then(()=>null,(reason:unknown)=>reason);
 expect(isLocalEditorMountAbort(error)).toBe(true);expect((error as DOMException).name).toBe("AbortError");
 expect(mount.phase).toBe("destroyed");expect(t.host.firstChild).toBe(t.original);
 // Shared initialization was not cancelled: a later mount on the same host completes with it.
 const next=mountLocalEditor(t.host,{});runtime.resolve();
 await next.ready;expect(t.doms).toHaveLength(1);next.destroy();
 expect(isLocalEditorMountAbort(new DOMException("x","AbortError"))).toBe(false);// Only this mount's own cancellation.
});

it("destroy without anyone observing ready leaves no unhandled rejection",async()=>{
 const t=setup(),unhandled=vi.fn();process.on("unhandledRejection",unhandled);
 try{const mount=mountLocalEditor(t.host,{});mount.destroy();await new Promise(resolve=>setTimeout(resolve,10));expect(unhandled).not.toHaveBeenCalled();}
 finally{process.off("unhandledRejection",unhandled);}
});

it("StrictMode mount, destroy, mount on one host ends with exactly one owner",async()=>{
 const t=setup(),runtime=pendingRuntime();
 const first=mountLocalEditor(t.host,{});first.destroy();
 const second=mountLocalEditor(t.host,{});
 runtime.resolve();
 await expect(first.ready).rejects.toSatisfy(isLocalEditorMountAbort);
 const editor=await second.ready;
 expect(t.doms).toHaveLength(1);expect(second.editor).toBe(editor);expect(t.host.querySelectorAll(".surface")).toHaveLength(1);
 // Repeated destroy/mount in one task, as fast HMR or key flips do.
 second.destroy();const mounts=[0,1,2].map(()=>{const m=mountLocalEditor(t.host,{});m.destroy();return m;});
 const last=mountLocalEditor(t.host,{});await last.ready;
 for(const m of mounts)await expect(m.ready).rejects.toSatisfy(isLocalEditorMountAbort);
 expect(t.doms.filter(dom=>dom.dispose.mock.calls.length===0)).toHaveLength(1);last.destroy();
});

it("a second mount on a host with an active mount fails without disturbing the first",async()=>{
 const t=setup(),first=mountLocalEditor(t.host,{}),second=mountLocalEditor(t.host,{});
 await expect(second.ready).rejects.toThrow("already has an active editor mount");
 expect(second.phase).toBe("failed");
 const editor=await first.ready;expect(first.editor).toBe(editor);expect(t.doms).toHaveLength(1);
 second.destroy();expect(first.phase).toBe("ready");// Destroying the failed handle cannot release another mount.
 await expect(mountLocalEditor(t.host,{}).ready).rejects.toThrow("already has an active editor mount");
 first.destroy();const third=mountLocalEditor(t.host,{});await third.ready;third.destroy();
});

it("destroy racing the owner's resolution disposes the late owner instead of publishing it",async()=>{
 const t=setup();let mount!:LocalEditorMount;
 // Destroy while the native owner is being mounted: openLocalEditor resolves into an aborted mount.
 const toolbar=vi.fn((_core:unknown,standard:readonly unknown[])=>{mount.destroy();return standard;});
 mount=mountLocalEditor(t.host,{toolbar:toolbar as never});
 await expect(mount.ready).rejects.toSatisfy(isLocalEditorMountAbort);
 expect(mount.editor).toBeNull();expect(t.core.dispose).toHaveBeenCalled();expect(t.host.firstChild).toBe(t.original);
});

it("update applies read-only live, carries values set during startup, and is a no-op after destroy",async()=>{
 const t=setup(),runtime=pendingRuntime();
 const mount=mountLocalEditor(t.host,{readOnly:false});
 await Promise.resolve();await Promise.resolve();
 mount.update({readOnly:true});// While the opening is pending: re-read at readiness.
 runtime.resolve();await mount.ready;
 expect(t.core.setReadOnly).toHaveBeenNthCalledWith(1,false);expect(t.doms[0]!.setReadOnly).toHaveBeenCalledWith(true,undefined);
 mount.update({readOnly:false});expect(t.doms[0]!.setReadOnly).toHaveBeenLastCalledWith(false,undefined);
 mount.update({readOnly:false});expect(t.doms[0]!.setReadOnly).toHaveBeenCalledTimes(2);// Unchanged values are not reapplied.
 expect(()=>mount.update({label:"x"} as never)).toThrow(TypeError);
 expect(()=>mount.update({readOnly:"yes"} as never)).toThrow("readOnly must be Boolean");
 mount.destroy();mount.update({readOnly:true});expect(t.doms[0]!.setReadOnly).toHaveBeenCalledTimes(2);
 expect(()=>mount.update(null as never)).toThrow(TypeError);// Shape errors are programming errors in every phase.
});

it("callbacks are live, start at readiness and stop at destroy",async()=>{
 const t=setup(),first=vi.fn(),second=vi.fn(),errors=vi.fn();
 const mount=mountLocalEditor(t.host,{onChange:first,onError:errors});await mount.ready;
 const options=t.doms[0]!.options;
 options.onChange("view","outcome");expect(first).toHaveBeenCalledWith("view","outcome");
 mount.update({onChange:second});options.onChange("view-2","outcome-2");expect(second).toHaveBeenCalledWith("view-2","outcome-2");expect(first).toHaveBeenCalledTimes(1);
 options.onError("fault");expect(errors).toHaveBeenCalledWith("fault");
 mount.destroy();options.onChange("late","late");options.onError("late");
 expect(second).toHaveBeenCalledTimes(1);expect(errors).toHaveBeenCalledTimes(1);
});

it("startup failure rejects ready, restores the host and allows a fresh mount",async()=>{
 const t=setup(),errors=vi.fn();mocks.compile.mockImplementationOnce(()=>{throw Error("profile mismatch");});
 const mount=mountLocalEditor(t.host,{onError:errors});
 await expect(mount.ready).rejects.toThrow("profile mismatch");
 expect(mount.phase).toBe("failed");expect(mount.editor).toBeNull();expect(errors).not.toHaveBeenCalled();
 expect(t.host.firstChild).toBe(t.original);
 mount.update({readOnly:true});mount.destroy();expect(mount.phase).toBe("destroyed");
 const retry=mountLocalEditor(t.host,{});await retry.ready;expect(retry.phase).toBe("ready");retry.destroy();
});

it("invalid hosts and owned options reject ready instead of throwing",async()=>{
 const t=setup(),detached=document.createElement("div");
 let mount=mountLocalEditor(detached,{});await expect(mount.ready).rejects.toThrow("connected host");expect(mount.phase).toBe("failed");
 await expect(mountLocalEditor(null as never,{}).ready).rejects.toThrow(TypeError);
 await expect(mountLocalEditor(t.host,null as never).ready).rejects.toThrow("requires options");
 await expect(mountLocalEditor(t.host,{signal:new AbortController().signal} as never).ready).rejects.toThrow("owns signal");
 await expect(mountLocalEditor(t.host,{host:t.host} as never).ready).rejects.toThrow("owns host");
 await expect(mountLocalEditor(t.host,{readOnly:"no"} as never).ready).rejects.toThrow("readOnly must be Boolean");
 expect(mocks.mount).not.toHaveBeenCalled();expect(t.host.firstChild).toBe(t.original);
 mount=mountLocalEditor(t.host,{});await settle(mount);expect(mount.phase).toBe("ready");mount.destroy();
});

it("a host that moves or is detached keeps its owner until destroy",async()=>{
 const t=setup(),other=document.createElement("section");document.body.append(other);
 const mount=mountLocalEditor(t.host,{});const editor=await mount.ready;
 other.append(t.host);t.host.remove();await Promise.resolve();
 expect(mount.phase).toBe("ready");expect(mount.editor).toBe(editor);expect(t.doms[0]!.dispose).not.toHaveBeenCalled();
 mount.destroy();expect(t.doms[0]!.dispose).toHaveBeenCalledTimes(1);
});

it("destroy never throws; a teardown fault goes to onError",async()=>{
 const t=setup(),errors=vi.fn(),mount=mountLocalEditor(t.host,{onError:errors});await mount.ready;
 t.doms[0]!.dispose.mockImplementationOnce(()=>{throw Error("teardown");});
 expect(()=>mount.destroy()).not.toThrow();expect(errors).toHaveBeenCalledWith(expect.objectContaining({message:"teardown"}));
 expect(mount.phase).toBe("destroyed");
});

it("owner faults before readiness are not reported through onError; startup failures arrive only through ready",async()=>{
 const t=setup(),errors=vi.fn();
 const mountImpl=mocks.mount.getMockImplementation()!;
 mocks.mount.mockImplementationOnce((host:HTMLElement,options:MountOptions)=>{options.onError("early fault");return mountImpl(host,options);});
 const mount=mountLocalEditor(t.host,{onError:errors});await mount.ready;
 expect(errors).not.toHaveBeenCalled();
 t.doms[0]!.options.onError("late fault");expect(errors).toHaveBeenCalledTimes(1);expect(errors).toHaveBeenCalledWith("late fault");
 mount.destroy();
});

it("update with null clears a callback, undefined keeps it",async()=>{
 const t=setup(),changes=vi.fn(),errors=vi.fn();
 const mount=mountLocalEditor(t.host,{onChange:changes,onError:errors});await mount.ready;
 const options=t.doms[0]!.options;
 mount.update({onChange:undefined,onError:undefined});options.onChange("a","b");options.onError("c");
 expect(changes).toHaveBeenCalledTimes(1);expect(errors).toHaveBeenCalledTimes(1);
 mount.update({onChange:null,onError:null});options.onChange("a","b");options.onError("c");
 expect(changes).toHaveBeenCalledTimes(1);expect(errors).toHaveBeenCalledTimes(1);
 expect(()=>mount.update({onChange:"x"} as never)).toThrow("must be a function or null");
 mount.destroy();
 expect(()=>mount.update({label:"x"} as never)).toThrow(TypeError);// Shape errors throw after destroy too.
});

it("crashRecovery is not a mount option; crash-recovery hosts use openLocalEditor",async()=>{
 const t=setup();
 await expect(mountLocalEditor(t.host,{crashRecovery:{}} as never).ready).rejects.toThrow("does not take crashRecovery");
 expect(mocks.runtime).not.toHaveBeenCalled();expect(t.host.firstChild).toBe(t.original);
});

it("during starting the host is released only when the cancelled opening settles",async()=>{
 const t=setup(),runtime=pendingRuntime();
 const mount=mountLocalEditor(t.host,{});await Promise.resolve();await Promise.resolve();
 mount.destroy();
 // A direct opening in the same task still sees the pending claim; a new mount waits instead.
 await expect(openLocalEditor({host:t.host})).rejects.toThrow("pending opening");
 const next=mountLocalEditor(t.host,{});runtime.resolve();await next.ready;expect(next.phase).toBe("ready");next.destroy();
});

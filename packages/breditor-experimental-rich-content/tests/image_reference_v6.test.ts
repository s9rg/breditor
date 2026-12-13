// @vitest-environment jsdom
// Rich V6 reference images (docs/RICH_LANGUAGE_V6.md slice 6): only canonical public https URLs are admitted,
// the host's origin allow-list decides whether the editor loads one (no referrer, lazy, no crossorigin), any
// other origin is a placeholder, and insertImageReference publishes one image draft carrying `src`.
import {describe,expect,it} from "vitest";
import {render} from "../src/render.js";
import {presentationModel} from "../src/model.js";
import type {RichView} from "../src/core.js";
import {canonicalRichImageReferenceUrl,insertImageReference,isRichImageReferenceUrl,resolveRichImageReferencePolicy,richImageReferenceOrigin} from "../src/image_reference.js";

const fingerprint=`sha256:${"ab".repeat(32)}`;
const el=(type:string,properties:Record<string,unknown>,children:unknown[]=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,properties:Object.fromEntries(Object.entries(properties).map(([k,v])=>[`breditor/${k}`,v])),children});
const p=(id:string,text:string)=>el("paragraph",{"block-id":id},text?[{kind:"text",text,formats:[]}]:[]);
const reference=(id:string,src:string)=>el("image",{"block-id":`fig-${id}`,"image-id":id,"image-src":src,"decorative":false,"alt-text":id});
const asset=(id:string)=>el("image",{"block-id":`fig-${id}`,"image-id":id,"asset-id":"asset","asset-generation":"g","decorative":false,"alt-text":id});
const doc=(children:unknown[])=>el("document",{"document-id":"doc"},children);
const view=(root:unknown,selection:unknown=null):RichView=>({format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"breditor/rich-test",version:1},schemaFingerprint:fingerprint,root}),readOnly:false,selection,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,grid:null,tables:[]} as unknown as RichView);
const model=()=>presentationModel(view(doc([reference("ok","https://images.example.com/a.png"),reference("other","https://elsewhere.example.net/b.png"),asset("bound"),p("after","Text")])),"original");

describe("rich V6 reference image URLs",()=>{
 it("admits canonical public https URLs only",()=>{
  for(const good of ["https://images.example.com/a.png","https://cdn.xn--bcher-kva.de/x.jpg?w=2","https://a.b:8443/p"])expect(isRichImageReferenceUrl(good),good).toBe(true);
  for(const bad of ["http://images.example.com/a.png","https://user:pass@images.example.com/a.png","https://localhost/a.png","https://printer.local/a.png","https://10.0.0.1/a.png","https://[::1]/a.png","https://intranet/a.png","data:image/png;base64,AAAA","blob:https://example.com/1","https://Images.example.com/a.png",42,null])expect(isRichImageReferenceUrl(bad),String(bad)).toBe(false);
  expect(canonicalRichImageReferenceUrl("HTTPS://Images.Example.COM/a.png")).toBe("https://images.example.com/a.png");
  expect(canonicalRichImageReferenceUrl("https://localhost/a.png")).toBeNull();
  expect(richImageReferenceOrigin("https://a.b:8443/p?q#f")).toBe("https://a.b:8443");
 });
 it("validates the host origin policy",()=>{
  expect(resolveRichImageReferencePolicy(undefined)).toBeUndefined();
  expect([...resolveRichImageReferencePolicy({origins:["https://images.example.com"]})!.origins]).toEqual(["https://images.example.com"]);
  for(const bad of [{origins:["https://images.example.com/"]},{origins:["http://images.example.com"]},{origins:["https://localhost"]},{origins:"x"},{origins:[]  ,extra:1},{origins:Array(65).fill("https://a.example.com")}])
   expect(()=>resolveRichImageReferencePolicy(bad as never)).toThrow(TypeError);
 });
});

describe("rich V6 reference image rendering",()=>{
 it("loads an admitted origin without a referrer and leaves any other origin as a placeholder",()=>{
  const surface=document.createElement("div"),asked:string[]=[];
  render(surface,model(),{imageReferencePolicy:{origins:["https://images.example.com"]},resolveAsset:binding=>{asked.push(binding.image);return "https://assets.example.com/x.png";}});
  const figure=(id:string)=>surface.querySelector<HTMLElement>(`figure[data-rich-image="${id}"]`)!,img=(id:string)=>figure(id).querySelector("img")!;
  expect(figure("ok").dataset["richImageReference"]).toBe("loaded");
  expect(img("ok").getAttribute("src")).toBe("https://images.example.com/a.png");
  expect(img("ok").getAttribute("referrerpolicy")).toBe("no-referrer");
  expect(img("ok").getAttribute("loading")).toBe("lazy");
  expect(img("ok").hasAttribute("crossorigin")).toBe(false);
  expect(figure("other").dataset["richImageReference"]).toBe("blocked");
  expect(figure("other").dataset["assetState"]).toBe("blocked");
  expect(img("other").hasAttribute("src")).toBe(false);
  // resolveAsset is asked only for the asset-bound image.
  expect(asked).toEqual(["bound"]);
  const unconfigured=document.createElement("div");render(unconfigured,model(),{});
  expect(unconfigured.querySelector<HTMLElement>('figure[data-rich-image="ok"]')!.dataset["richImageReference"]).toBe("blocked");
 });
});

describe("insertImageReference",()=>{
 const editor=(supports=true)=>{
  const calls:unknown[]=[];
  return {calls,editor:{supportsImageReferences:()=>supports,view:()=>({revision:"7"}),execute:(command:unknown,record?:boolean,revision?:string)=>{calls.push({command,record,revision});return "content" as const;}}};
 };
 const position={parent:{kind:"document"},before:null} as never;
 it("publishes one image draft with the canonical src",()=>{
  const {calls,editor:e}=editor();
  expect(insertImageReference(e,{url:"HTTPS://Images.Example.COM/a.png",alt:{kind:"description",text:"Chart"},size:{width:64,height:32}},position)).toBe("content");
  const [{command,record,revision}]=calls as [{command:{kind:string;data:{blocks:Record<string,unknown>[]}};record:boolean;revision:string}];
  expect(command.kind).toBe("insertBlocks");expect(record).toBe(false);expect(revision).toBe("7");
  const [block]=command.data.blocks;
  expect(block).toMatchObject({kind:"image",src:"https://images.example.com/a.png",alt:{kind:"description",text:"Chart"},size:{width:64,height:32},caption:null});
  expect(block).not.toHaveProperty("asset");
 });
 it("refuses non-V6 owners, private URLs and blank alt text",()=>{
  expect(()=>insertImageReference(editor(false).editor,{url:"https://images.example.com/a.png",alt:{kind:"decorative"}},position)).toThrow(TypeError);
  expect(()=>insertImageReference(editor().editor,{url:"https://localhost/a.png",alt:{kind:"decorative"}},position)).toThrow(TypeError);
  expect(()=>insertImageReference(editor().editor,{url:"https://images.example.com/a.png",alt:{kind:"description",text:" "}},position)).toThrow(TypeError);
 });
});

// Rich V5 local selection: richLanguage 5 compiles bootstrap V10 with the safeLinkV2 inline
// presentation and the V5 toolbar; omitted/1–4 keep their exact profiles (real-Wasm coverage is the
// rich-browser link-policy-v5 spec).
import {beforeEach,expect,it,vi} from "vitest";
const mocks=vi.hoisted(()=>({v1:vi.fn(),v4:vi.fn(),v5:vi.fn(),runtime:vi.fn(),mount:vi.fn(),presentation:vi.fn(()=>({})),toolbarV4:vi.fn(()=>["v4"]),toolbarV5:vi.fn(()=>["v5"])}));
vi.mock("../src/runtime.js",()=>({initializeLocalRuntime:mocks.runtime}));
vi.mock("@breditor/experimental-rich-content",()=>({compileStandardRichProfileV1:mocks.v1,compileStandardStructuralRichProfileV2:mocks.v1,compileStandardLayoutRichProfileV3:mocks.v1,compileStandardRichProfileV4:mocks.v4,compileStandardRichProfileV5:mocks.v5,createRichToolbarV4:mocks.toolbarV4,createRichToolbarV5:mocks.toolbarV5,createStandardRichInlinePresentationV1:mocks.presentation,createStandardRichToolbarV1:()=>["standard"],createStructuralRichToolbarV2:()=>[],createLayoutRichToolbarV3:()=>[],mountRichEditor:mocks.mount,insertImageFiles:vi.fn()}));
import {openLocalEditor,profileBootstrapJsonV5,profileBootstrapJsonV4,createLocalProfileV5,checkLocalRichLanguage} from "../src/local.js";

function setup(){
 const core={execute:vi.fn(),dispose:vi.fn(),view:()=>({})};
 const profile={descriptor:()=>({schema:{name:"breditor-editor/standard",version:5},schemaFingerprint:"test"}),inlineCatalogJson:()=>"catalog",createEditor:vi.fn(()=>core),restoreEditor:vi.fn(()=>core),dispose:vi.fn()};
 for(const compile of [mocks.v1,mocks.v4,mocks.v5])compile.mockReturnValue(profile);
 mocks.mount.mockImplementation((host:HTMLElement)=>({surface:host,toolbar:document.createElement("div"),status:document.createElement("p"),dispose:vi.fn(()=>core.dispose())}));
 const host=document.createElement("main");document.body.append(host);
 return {host,profile};
}
beforeEach(()=>{vi.clearAllMocks();mocks.runtime.mockResolvedValue({});document.body.replaceChildren();});

it("selects bootstrap V10 only for an explicit richLanguage 5", ()=>{
 expect(JSON.parse(profileBootstrapJsonV5)).toEqual({format:"breditor/profile-bootstrap",formatVersion:10,schema:{name:"breditor-editor/standard",version:5},extensions:[]});
 expect(JSON.parse(profileBootstrapJsonV4).formatVersion).toBe(9);
 expect(()=>checkLocalRichLanguage(5)).not.toThrow();
 for(const bad of [0,7,"5",4.5])expect(()=>checkLocalRichLanguage(bad)).toThrow("Expected richLanguage 1, 2, 3, 4, 5 or 6");
});

it("opens a V5 editor with the safeLinkV2 presentation and the V5 toolbar", async()=>{
 const t=setup(),editor=await openLocalEditor({host:t.host,richLanguage:5,initial:{kind:"document",documentJson:"native"}});
 expect(mocks.v5).toHaveBeenCalledWith({},profileBootstrapJsonV5);expect(mocks.v4).not.toHaveBeenCalled();
 expect(mocks.presentation).toHaveBeenCalledWith("catalog",undefined,2);
 expect(mocks.toolbarV5).toHaveBeenCalledOnce();expect(mocks.toolbarV4).not.toHaveBeenCalled();
 editor.dispose();
 // V4 and the default keep safeLinkV1.
 for(const richLanguage of [4,undefined] as const){
  vi.clearAllMocks();const u=setup(),other=await openLocalEditor({host:u.host,...(richLanguage?{richLanguage}:{}),initial:{kind:"document",documentJson:"native"}});
  expect(mocks.v5).not.toHaveBeenCalled();expect(mocks.presentation).toHaveBeenCalledWith("catalog",undefined,1);other.dispose();
 }
});

it("refuses unknown languages before any runtime work", async()=>{
 const t=setup();
 await expect(openLocalEditor({host:t.host,richLanguage:7 as never})).rejects.toThrow("Expected richLanguage 1, 2, 3, 4, 5 or 6");
 expect(mocks.runtime).not.toHaveBeenCalled();
 await createLocalProfileV5();expect(mocks.v5).toHaveBeenCalledWith({},profileBootstrapJsonV5);
});

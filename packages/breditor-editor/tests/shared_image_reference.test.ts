import {describe,expect,it} from "vitest";
import {insertSharedImageReference} from "@breditor/collaboration";

// Rich V6 reference images (docs/RICH_LANGUAGE_V6.md slice 6b) on a shared editor: one guarded `insert_blocks`
// batch whose image node stores the canonical URL and no asset pair; non-V6 owners, private URLs and blank
// descriptions are refused before anything is dispatched.
function fakeCore(supports=true){
 const sent:{request:{commands:{kind:string;data:{parent:string|null;before:string|null;nodes:{properties:Record<string,unknown>}[]}}[]};revision:string}[]=[];
 const core={supportsImageReferences:()=>supports,view:()=>({revision:"9"}),dispatch:(request:never,revision:string)=>{sent.push({request,revision});}};
 return {sent,core:core as never};
}

describe("insertSharedImageReference",()=>{
 it("dispatches one guarded insert_blocks batch with the canonical URL",()=>{
  const {sent,core}=fakeCore();
  expect(insertSharedImageReference(core,{url:"HTTPS://Images.Example.COM/a.png",alt:{kind:"description",text:"Chart"},size:{width:64,height:32}},{parent:null,before:"q"})).toBe("https://images.example.com/a.png");
  expect(sent).toHaveLength(1);
  const [{request,revision}]=sent as [typeof sent[number]];
  expect(revision).toBe("9");
  const [command]=request.commands;
  expect(command!.kind).toBe("insert_blocks");
  expect(command!.data).toMatchObject({parent:null,before:"q"});
  const properties=command!.data.nodes[0]!.properties;
  expect(properties).toMatchObject({"breditor/image-src":"https://images.example.com/a.png","breditor/alt-text":"Chart","breditor/decorative":false,"breditor/width":64,"breditor/height":32});
  expect(properties).not.toHaveProperty("breditor/asset-id");
  expect(properties).not.toHaveProperty("breditor/asset-generation");
  insertSharedImageReference(core,{url:"https://images.example.com/b.png",alt:{kind:"decorative"}},{parent:null,before:null},"8");
  expect(sent[1]!.revision).toBe("8");
  expect(sent[1]!.request.commands[0]!.data.nodes[0]!.properties).toMatchObject({"breditor/decorative":true,"breditor/alt-text":""});
 });
 it("refuses non-V6 owners, private URLs and blank alt text without dispatching",()=>{
  const old=fakeCore(false),fresh=fakeCore();
  expect(()=>insertSharedImageReference(old.core,{url:"https://images.example.com/a.png",alt:{kind:"decorative"}},{parent:null,before:null})).toThrow(TypeError);
  expect(()=>insertSharedImageReference(fresh.core,{url:"https://localhost/a.png",alt:{kind:"decorative"}},{parent:null,before:null})).toThrow(TypeError);
  expect(()=>insertSharedImageReference(fresh.core,{url:"https://images.example.com/a.png",alt:{kind:"description",text:" "}},{parent:null,before:null})).toThrow(TypeError);
  expect([...old.sent,...fresh.sent]).toEqual([]);
 });
});

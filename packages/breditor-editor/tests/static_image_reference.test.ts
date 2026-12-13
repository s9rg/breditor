import {describe,expect,it} from "vitest";
import {renderStaticDocument,StaticDocumentError} from "../src/static_document.js";
import {el,envelope,type Json} from "./static_document_fixture.js";

// Rich V6 reference images (docs/RICH_LANGUAGE_V6.md slice 6) in the static renderer: an admitted origin is written as
// `<img src>` without a referrer and lazily loaded; any other origin is written unloaded as `blocked`; resolveAsset is
// asked only for asset-bound images; an image needs exactly one source.
const reference=(id:string,src:unknown,extra:Record<string,unknown>={})=>el("image",{"block-id":`f-${id}`,"image-id":id,"image-src":src,"decorative":false,"alt-text":id,...extra}) as Json;
const asset=(id:string)=>el("image",{"block-id":`f-${id}`,"image-id":id,"asset-id":"a","asset-generation":"g","decorative":false,"alt-text":id}) as Json;
const code=(run:()=>unknown):string=>{try{run();}catch(error){expect(error).toBeInstanceOf(StaticDocumentError);return (error as StaticDocumentError).code;}throw new Error("expected a StaticDocumentError");};

describe("static renderer: rich V6 reference images",()=>{
 it("loads only admitted origins and never asks resolveAsset for a reference",()=>{
  const asked:string[]=[];
  const out=renderStaticDocument(envelope([reference("ok","https://images.example.com/a.png"),reference("other","https://elsewhere.example.net/b.png"),asset("bound")]),
   {blockIds:false,imageReferencePolicy:{origins:["https://images.example.com"]},resolveAsset:binding=>{asked.push(binding.image);return "https://assets.example.com/x.png";}});
  expect(out).toContain('<figure data-rich-image="ok" data-asset-state="ready"><img alt="ok" src="https://images.example.com/a.png" referrerpolicy="no-referrer" loading="lazy"></figure>');
  expect(out).toContain('<figure data-rich-image="other" data-asset-state="blocked"><img alt="other" referrerpolicy="no-referrer" loading="lazy"></figure>');
  expect(asked).toEqual(["bound"]);
  expect(renderStaticDocument(envelope([reference("ok","https://images.example.com/a.png")]))).toContain('data-asset-state="blocked"');
  expect(()=>renderStaticDocument(envelope([asset("b")]),{imageReferencePolicy:{origins:["http://images.example.com"]}})).toThrow(TypeError);
 });
 it("refuses a private or non-canonical URL and an image with two sources or none",()=>{
  for(const bad of ["https://localhost/a.png","http://images.example.com/a.png","https://Images.example.com/a.png",7])expect(code(()=>renderStaticDocument(envelope([reference("x",bad)])))).toBe("property");
  expect(code(()=>renderStaticDocument(envelope([reference("x","https://images.example.com/a.png",{"asset-id":"a","asset-generation":"g"})])))).toBe("property");
  expect(code(()=>renderStaticDocument(envelope([el("image",{"block-id":"f","image-id":"x","decorative":true,"alt-text":""}) as Json])))).toBe("property");
 });
});

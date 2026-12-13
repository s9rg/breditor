import {describe,expect,it} from "vitest";
import {renderStaticDocument,StaticDocumentError} from "../src/static_document.js";
import {el,envelope,p,text,type Json} from "./static_document_fixture.js";

// Rich V6 image layout (docs/RICH_LANGUAGE_V6.md slice 6) in the static renderer: a wrapped or inline image carries
// `data-rich-image-layout` and the wrapper adds the layout stylesheet once; block writes nothing.
const image=(id:string,layout?:number)=>el("image",{"block-id":`f-${id}`,"image-id":id,"asset-id":"a","asset-generation":"g","decorative":false,"alt-text":id,...(layout===undefined?{}:{"image-layout":layout})},[p(`c-${id}`,[text("Caption")])]) as Json;
const code=(run:()=>unknown):string=>{try{run();}catch(error){expect(error).toBeInstanceOf(StaticDocumentError);return (error as StaticDocumentError).code;}throw new Error("expected a StaticDocumentError");};

describe("static renderer: rich V6 image layout",()=>{
 it("marks wrapped and inline images and adds the stylesheet only when one is present",()=>{
  const out=renderStaticDocument(envelope([image("s",2),image("e",3),image("i",4),image("b",1)]),{blockIds:false});
  expect(out).toContain('<figure data-rich-image="s" data-rich-image-layout="wrap-start" data-asset-state="unresolved">');
  expect(out).toContain('data-rich-image-layout="wrap-end"');
  expect(out).toContain('data-rich-image-layout="inline"');
  expect(out).toContain('<figure data-rich-image="b" data-asset-state="unresolved">');
  expect(out.match(/<style data-breditor-image-layout="">/gu)).toHaveLength(1);
  expect(out).toContain("@media (max-width:479.98px){");
  expect(renderStaticDocument(envelope([image("s",2)]),{imageLayoutBreakpoint:0})).not.toContain("@media");
  expect(renderStaticDocument(envelope([image("b")]))).not.toContain("data-breditor-image-layout");
  // The breakpoint is validated up front, with or without a laid-out image.
  for(const bad of [-1,1.5,10001,"480"])expect(()=>renderStaticDocument(envelope([image("b")]),{imageLayoutBreakpoint:bad as number})).toThrow(TypeError);
 });
 it("refuses a layout outside the closed set",()=>{
  for(const bad of [0,5,"inline"])expect(code(()=>renderStaticDocument(envelope([image("x",bad as number)])))).toBe("property");
 });
});

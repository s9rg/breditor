import {expect,it,vi} from "vitest";
import type {RichSelectionCoverageRead,RichView} from "../../breditor-experimental-rich-content/src/core.js";
import {model,type ElementNode} from "../../breditor-experimental-rich-content/src/model.js";
import {isMultiBlockKindRange,rangeBlockKindTargets} from "../../breditor-experimental-rich-content/src/range_block_kind.js";

const node=(type:string,id:string,children:ElementNode["children"]=[],properties:Record<string,unknown>={}):ElementNode=>({
 kind:"element",type:`breditor/${type}`,entityId:null,properties:{"breditor/block-id":id,...properties},children,
});
function presentation(children:ElementNode[],anchor:string,focus:string,rangeEditing:RichView["rangeEditing"]="general-v1"){
 const point=(block:string)=>({block,offset:"0",affinity:"after" as const});
 return model({format:"breditor/rich-view",formatVersion:1,documentJson:JSON.stringify({root:node("document","doc",children),schema:{name:"test",version:4},schemaFingerprint:"fixture"}),
  rangeEditing,selection:{kind:"text",anchor:point(anchor),focus:point(focus)}} as RichView);
}
function reader(text:readonly [block:string,start:string,end:string][]){
 return {supportsSelectionFormatting:()=>true,selectionCoverage:vi.fn(()=>({scope:"text",text:text.map(([block,start,end])=>({block,start,end}))} as RichSelectionCoverageRead))};
}

it("converts native-covered prose in order, preserving structural text and the unselected start",()=>{
 const value=presentation([
  node("paragraph","start"),node("paragraph","empty"),node("heading","ranked",[],{"breditor/level":2}),
  node("image","image",[node("paragraph","caption")]),node("code-block","code"),node("paragraph","end"),
 ],"end","start");
 const core=reader([["start","5","5"],["empty","0","0"],["ranked","0","1"],["caption","0","3"],["code","0","7"],["end","0","4"]]);
 expect(isMultiBlockKindRange(value)).toBe(true);
 expect(isMultiBlockKindRange(value,false)).toBe(false);
 expect(rangeBlockKindTargets(value,core,2)).toEqual(["empty","end"]);
 expect(rangeBlockKindTargets(value,core,null)).toEqual(["ranked"]);
 expect(rangeBlockKindTargets(value,core,3)).toEqual(["empty","ranked","end"]);
 expect(core.selectionCoverage).toHaveBeenCalledExactlyOnceWith("selection");
});

it("keeps the common native group ceiling and does not fall back to partial edits",()=>{
 const blocks=Array.from({length:65},(_,index)=>`p${index}`);
 const value=presentation(blocks.map(id=>node("paragraph",id)),blocks[0]!,blocks.at(-1)!);
 expect(rangeBlockKindTargets(value,reader(blocks.map(id=>[id,"0","1"])),2)).toEqual([]);
 const supported=blocks.slice(0,64);
 const withinBudget=presentation(supported.map(id=>node("paragraph",id)),supported[0]!,supported.at(-1)!);
 expect(rangeBlockKindTargets(withinBudget,reader(supported.map(id=>[id,"0","1"])),2)).toEqual(supported);
 expect(rangeBlockKindTargets(withinBudget,undefined,2)).toEqual([]);
});

it.each([
 Object.assign(new Error("The coverage could not be encoded"),{code:"breditor_rich.coverage_read"}),
 "contract violation: selection coverage encoding",
 "contract violation: document coverage encoding",
])("leaves both controls unavailable without rereading a refused native range",error=>{
 const value=presentation([node("paragraph","a"),node("paragraph","b")],"a","b");
 const core=reader([]);
 core.selectionCoverage.mockImplementation(()=>{throw error;});
 expect(rangeBlockKindTargets(value,core,2)).toEqual([]);
 expect(rangeBlockKindTargets(value,core,null)).toEqual([]);
 expect(core.selectionCoverage).toHaveBeenCalledOnce();
});

it("lets an unexpected native coverage failure reach the session error handler",()=>{
 const value=presentation([node("paragraph","a"),node("paragraph","b")],"a","b");
 const core=reader([]);
 core.selectionCoverage.mockImplementation(()=>{throw new TypeError("Unexpected owner failure");});
 expect(()=>rangeBlockKindTargets(value,core,2)).toThrow("Unexpected owner failure");
});

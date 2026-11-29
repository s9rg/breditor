// A host control that reuses a stock id (here the standard `highlight`) rejects at mount and names the id.
import {expect,it,vi} from "vitest";
import {RichDomEditor} from "../../breditor-experimental-rich-content/src/controller.js";
import type {RichCoreEditor,RichView} from "../../breditor-experimental-rich-content/src/core.js";

it("names the clashing id when two toolbar controls share one",()=>{
 const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:[{kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"p"},children:[{kind:"text",text:"a",formats:[]}]}]};
 const view=():RichView=>({format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:JSON.stringify({format:"breditor/document",formatVersion:2,schema:{name:"test/duplicate",version:1},schemaFingerprint:"fixture",root}),selection:null,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:100,historyGrouping:"typing-v1",grid:null,tables:[]}) as unknown as RichView;
 const core={view,supportsTypingHistory:()=>true,closeTypingGroup:vi.fn(()=>false),execute:vi.fn(),dispose:vi.fn()} as unknown as RichCoreEditor;
 const control={id:"highlight",label:"Highlight",command:()=>null};
 expect(()=>new RichDomEditor(document.createElement("div"),{core,toolbar:[control,{...control,label:"Host highlight"}]})).toThrow('Duplicate rich toolbar control identity "highlight"');
});

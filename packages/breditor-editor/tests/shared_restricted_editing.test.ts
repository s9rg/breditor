import {expect,it,vi} from "vitest";
import {SharedRichEditor} from "../../breditor-collaboration/src/core.js";
import type {SharedRustOwner} from "../../breditor-collaboration/src/types.js";
import {restrictedEditError,rasterPublicationError} from "../../breditor-collaboration/src/relay/validation.js";

function owner(version?:string,readOnly=false){
 let revision=1;
 let editable:string[]|null=null;
 const raw={
  descriptor_json:()=>JSON.stringify({format:"breditor/shared-rich-owner",abiVersion:1,modelVersion:12,journalVersion:13,richLanguageVersion:2}),
  observe:()=>{
   const view=JSON.stringify({format:"breditor/shared-rich-view",formatVersion:1,revision:String(revision),
    ...(readOnly?{readOnly:true}:{}),...(editable?{restricted:{editable,selectionEditable:false}}:{})});
   return {view_json:()=>view,free:vi.fn()};
  },
  ...(version===undefined?{}:{restricted_editing_version:()=>version}),
  set_restricted_editing:vi.fn((_observation:unknown,json:string)=>{
   const policy=JSON.parse(json) as {editable:string[]}|null;
   const next=policy?.editable??null;
   if(JSON.stringify(editable)===JSON.stringify(next))return false;
   editable=next;
   revision++;
   return true;
  }),
  free:vi.fn(),
 };
 return {raw,native:raw as unknown as SharedRustOwner};
}

it("installs and clears the native policy as guarded owner publications, including in read-only mode",()=>{
 const t=owner("1",true);
 const editable=["field"];
 const editor=new SharedRichEditor(t.native,{initialRestrictedEditing:{editable}});
 editable.push("external change");
 const listener=vi.fn();
 editor.subscribe(listener);
 try{
  expect(JSON.parse(t.raw.set_restricted_editing.mock.calls[0]![1])).toEqual({
   format:"breditor/rich-restricted-policy",formatVersion:1,editable:["field"],
  });
  expect(editor.restrictedEditingPolicy()).toEqual({editable:["field"]});
  expect(Object.isFrozen(editor.restrictedEditingPolicy()?.editable)).toBe(true);
  expect(editor.view()).toMatchObject({revision:"2",readOnly:true,restricted:{editable:["field"],selectionEditable:false}});
  expect(()=>editor.setRestrictedEditing(null,"1")).toThrow("older shared publication");
  expect(()=>editor.setRestrictedEditing({editable:Array(1)})).toThrow("editable block ids");
  expect(t.raw.set_restricted_editing).toHaveBeenCalledOnce();
  expect(editor.setRestrictedEditing({editable:["field"]},"2")).toBe(false);
  expect(listener).not.toHaveBeenCalled();
  expect(editor.setRestrictedEditing(null,"2")).toBe(true);
  expect(t.raw.set_restricted_editing.mock.calls.at(-1)?.[1]).toBe("null");
  expect(editor.view()).not.toHaveProperty("restricted");
  expect(editor.restrictedEditingPolicy()).toBeNull();
  expect(listener).toHaveBeenCalledOnce();
 }finally{editor.dispose();}
});

it.each([undefined,"2"])("refuses and releases an incompatible owner at startup (%s)",version=>{
 const t=owner(version);
 expect(()=>new SharedRichEditor(t.native,{initialRestrictedEditing:{editable:[]}})).toThrow("matching native owner with restricted editing");
 expect(t.raw.set_restricted_editing).not.toHaveBeenCalled();
 expect(t.raw.free).toHaveBeenCalledOnce();
});

it("maps a relay restricted refusal to its own non-transient error code",()=>{
 const refused=restrictedEditError({kind:"error",code:"group_rejected",reason:"restricted"});
 expect(refused?.code).toBe("restricted_edit_refused");
 expect(restrictedEditError({kind:"error",code:"group_rejected"})).toBeUndefined();
 expect(restrictedEditError({kind:"error",code:"permission_denied",reason:"restricted"})).toBeUndefined();
 // Raster refusals keep their own mapping.
 expect(rasterPublicationError({kind:"error",code:"group_rejected",reason:"restricted"})).toBeUndefined();
});

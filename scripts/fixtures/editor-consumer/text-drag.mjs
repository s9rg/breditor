// Multi-block inline drag-and-drop. Local mode mounts two independent local editors (a drag between
// them pastes into the target, then the source removes its range: a move, one Undo step in each).
// Shared mode mounts two writers of one room, so a drop in `a` can be checked on `b`. Cross mode mounts
// a shared writer `a` beside an independent local editor `b`.
import {openLocalEditor,createStructuralLocalProfileV2} from "@breditor/editor";
const query=new URLSearchParams(location.search),mode=query.get("mode"),shared=mode==="shared",cross=mode==="cross",errors=[];
const key=`installed-text-drag-${shared}-${crypto.randomUUID()}`;
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==="object"?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const paragraph=(id,text)=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:[{kind:"text",text,formats:[]}]});
const root=(prefix,texts)=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"room"},children:texts.map((text,index)=>paragraph(`${prefix}${index+1}`,text))});
const initial=(binding,value)=>JSON.stringify({format:"breditor/document",formatVersion:2,schema:binding.schema,schemaFingerprint:binding.schemaFingerprint,root:canonical(value)});
const texts=["one","two","three","four","five"];
let a,b;
if(shared){
 const {createStructuralSharedProfileV2,openSharedEditor}=await import("@breditor/editor/collaboration");
 const profile=await createStructuralSharedProfileV2(),binding=JSON.parse(profile.descriptor_json());profile.free();
 const options={richLanguage:2,database:key,room:"room",writer:"101",initial:{kind:"document",documentJson:initial(binding,root("p",texts))},onError:e=>errors.push(String(e))};
 a=await openSharedEditor({...options,host:document.querySelector("#a")});
 b=await openSharedEditor({...options,host:document.querySelector("#b"),writer:"202",database:`${key}-peer`,initial:{kind:"frame",frame:a.core.updateFrame()}});
}else if(cross){
 const {createStructuralSharedProfileV2,openSharedEditor}=await import("@breditor/editor/collaboration");
 const profile=await createStructuralSharedProfileV2(),binding=JSON.parse(profile.descriptor_json());profile.free();
 a=await openSharedEditor({richLanguage:2,database:key,room:"room",writer:"101",host:document.querySelector("#a"),initial:{kind:"document",documentJson:initial(binding,root("p",texts))},onError:e=>errors.push(String(e))});
 const local=await createStructuralLocalProfileV2(),localBinding=local.descriptor();local.dispose();
 b=await openLocalEditor({host:document.querySelector("#b"),richLanguage:2,initial:{kind:"document",documentJson:initial(localBinding,root("q",["alpha","beta"]))},onError:e=>errors.push(String(e))});
}else{
 const profile=await createStructuralLocalProfileV2(),binding=profile.descriptor();profile.dispose();
 const open=(host,value)=>openLocalEditor({host:document.querySelector(host),richLanguage:2,initial:{kind:"document",documentJson:initial(binding,value)},onError:e=>errors.push(String(e))});
 a=await open("#a",root("p",texts));
 b=await open("#b",root("q",["alpha","beta"]));
}
const editor=name=>name==="b"?b:a,isShared=name=>shared||(cross&&name!=="b");
window.textDrag={a,b,shared,errors,
 texts:(name="a")=>JSON.parse(editor(name).view().documentJson).root.children.map(node=>node.children.map(child=>child.text??"").join("")),
 documentJson:(name="a")=>editor(name).view().documentJson,
 undoDepth:(name="a")=>editor(name).view().undoDepth,
 undo:(name="a")=>isShared(name)?editor(name).core.undo():editor(name).execute({kind:"undo"}),
 type:(name,block,offset,text)=>{const target=editor(name),point={block,offset:String(offset),affinity:"after"},selection={kind:"text",anchor:point,focus:point};if(isShared(name))target.core.replace(selection,text);else{target.execute({kind:"setSelection",selection});target.execute({kind:"insertPlainText",text});}},
 sync:async()=>{if(!shared)return;const x=a.core.updateFrame(),y=b.core.updateFrame();await a.core.receiveFrame(y);await b.core.receiveFrame(x);if(a.view().documentJson!==b.view().documentJson)throw Error("Text-drag peers differ");},
};
document.querySelector("#ready").textContent="Ready";

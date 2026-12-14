import {createLocalProfileV6,openLocalEditor,openLocalDocumentEditor} from "@breditor/editor";
import {createRichSharedProfileV6,openSharedEditor,openSharedDocumentEditor,SharedRichEditor} from "@breditor/editor/collaboration";
import {range,seed} from "./seed.mjs";

const params=new URLSearchParams(location.search),shared=params.get("mode")==="shared",documentMode=params.has("document");
const host=document.querySelector("#editor"),errors=[],notices=[],database="installed-starter-templates";
const profile=shared?await createRichSharedProfileV6():await createLocalProfileV6();
const binding=shared?JSON.parse(profile.descriptor_json()):profile.descriptor();
const record=JSON.parse(seed(binding));
const block=(type,id,text,properties={},formats=[])=>({kind:"element",type:`breditor/${type}`,entityId:null,
 properties:{"breditor/block-id":id,...properties},children:[{kind:"text",text,formats}]});
const paragraph=(id,text,formats=[])=>block("paragraph",id,text,{},formats);
record.root.children=[paragraph("lead","Before"),paragraph("tail","After"),paragraph("starter-heading","Existing block"),
 record.root.children.find(node=>node.type==="breditor/table")];
const initialJson=JSON.stringify(record);
const donor=shared?new SharedRichEditor(profile.create(initialJson,"909")):profile.createEditor(initialJson);
const root=(children)=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"breditor-clipboard"},children});
const transfer=donor.admitClipboardRoot("flow",JSON.stringify(root([
 block("heading","starter-heading","Project outline",{"breditor/level":2}),
 paragraph("starter-body","Scope and milestones",[
  {type:"breditor-inline/background-color",properties:{"breditor-inline/rgb24":0xffff00}},
  {type:"breditor/strong",properties:{}},
 ]),
])));
const inline=donor.admitClipboardRoot("text",JSON.stringify(root([paragraph("inline","Inline only")])));
donor.dispose();if(shared)profile.free();else profile.dispose();

const templates=[{id:"project",label:"Project outline",clipboardJson:transfer.structuredJson},
 {id:"review",label:"Review worksheet",clipboardJson:transfer.structuredJson}];
const options={host,richLanguage:6,toolbar:()=>[],onError:error=>errors.push(String(error)),
 ...(window.starterTemplateValuePolicy?{valuePolicy:window.starterTemplateValuePolicy,onValuePolicy:entry=>notices.push(...entry)}:{}),
 ...(documentMode?{selectionEditing:"document-v1"}:{}),...(shared?{database,room:"room",writer:"101"}:{})};
const open=shared?(documentMode?openSharedDocumentEditor:openSharedEditor):(documentMode?openLocalDocumentEditor:openLocalEditor);
const initial={kind:"document",documentJson:initialJson};
let editor=await open({...options,initial,starterTemplates:templates});
const peer=shared?await open({...options,host:document.querySelector("#peer"),database:`${database}-peer`,writer:"202",
 initial:{kind:"frame",frame:editor.core.updateFrame()}}):null;
const sync=async()=>{
 if(!peer)return;
 const left=editor.core.updateFrame(),right=peer.core.updateFrame();
 await Promise.all([editor.core.receiveFrame(right),peer.core.receiveFrame(left)]);
 if(editor.view().documentJson!==peer.view().documentJson)throw new Error("Replicas disagree");
};
const select=selection=>{if(shared)editor.select(selection);else editor.execute({kind:"setSelection",selection});};
const history=kind=>shared?editor.core[kind]():editor.execute({kind});
window.starters={errors,notices,templates,peer,select,range,sync,history,editor:()=>editor,
 state:()=>{const {documentJson,undoDepth,redoDepth}=editor.view();return {documentJson,undoDepth,redoDepth};},
 advance:async()=>{
  if(peer){peer.core.dispatch({commands:[{kind:"insert_text",data:{block:"tail",offset:0,text:"Peer "}}]});await sync();}
  else editor.execute({kind:"insertPlainText",text:"Local "},false);
 },
 reopen:async()=>{
  const checkpointJson=editor.checkpointJson();
  if(shared){await editor.flush();await editor.close();editor=await open({...options,initial:{kind:"resume"}});}
  else{editor.dispose();editor=await open({...options,initial:{kind:documentMode?"documentCheckpoint":"checkpoint",checkpointJson}});}
  return editor.checkpointJson()===checkpointJson;
 },
 refusesInline:async()=>{
  const candidate=document.createElement("div");document.body.append(candidate);
  try{
   const invalid=await open({...options,host:candidate,initial,...(shared?{database:`${database}-invalid`,writer:"303"}:{}),
    starterTemplates:[{id:"body",label:"Inline",clipboardJson:inline.structuredJson}]});
   if(shared)await invalid.close();else invalid.dispose();
   return false;
  }catch(error){
   for(let reason=error;reason;reason=reason.cause)if(String(reason).includes("require rich flow clipboard"))return true;
   throw error;
  }finally{candidate.remove();}
 },
};
document.querySelector("#ready").textContent="Ready";

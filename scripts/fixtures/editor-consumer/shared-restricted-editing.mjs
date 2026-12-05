import {emptyDocumentJson} from "@breditor/editor";
import {
 createRichSharedProfileV4,openSharedEditor,openSharedDocumentEditor,
 openSharedSearchEditor,openSharedDocumentSearchEditor,
} from "@breditor/editor/collaboration";
import {paragraph,range} from "./coverage-seed.mjs";

const host=document.querySelector("#host");
const errors=[];
const openers={original:openSharedEditor,document:openSharedDocumentEditor,
 search:openSharedSearchEditor,"document-search":openSharedDocumentSearchEditor};
let editor;

async function open(family,initial,editable,navigation=false){
 const room=`restricted-${family}`;
 const isDocument=family.startsWith("document");
 editor=await openers[family]({host,richLanguage:4,room,writer:"303",database:room,initial,
  history:"explicit",rangeEditing:isDocument?"general-v1":"original",
  ...(isDocument?{selectionEditing:"document-v1"}:{}),
  ...(editable===undefined?{}:{restrictedEditing:{policy:{editable}}}),
  toolbar:(_core,standard)=>navigation?[]:[...standard,{id:"host-safe",label:"Safe observer",readOnlySafe:true,enabled:()=>true,run:()=>{}}],
  onError:error=>errors.push(String(error)),
 });
}

globalThis.sharedRestrictedFixture={
 async start(family,editable,navigation=false){
  const profile=await createRichSharedProfileV4();
  let seed;
  try{seed=JSON.parse(emptyDocumentJson(JSON.parse(profile.descriptor_json()),`restricted-${family}`,"locked"));}
  finally{profile.free();}
  seed.root.children=[paragraph("locked","Fixed"),paragraph("field","Writable")];
  if(navigation)seed.root.children.push(paragraph("second","Another"));
  await open(family,{kind:"document",documentJson:JSON.stringify(seed)},editable,navigation);
 },
 resume:(family,editable)=>open(family,{kind:"resume"},editable),
 async close(){await editor?.close();editor=undefined;},
 select:(id,offset)=>editor.select(range(id,offset)),
 change:(editable,revision)=>editor.setRestrictedEditing(editable===null?null:{editable},revision),
 setReadOnly:value=>editor.setReadOnly(value),
 frame:()=>editor.core.updateFrame(),
 view:()=>editor.view(),checkpoint:()=>editor.checkpointJson(),errors:()=>errors.splice(0),
};

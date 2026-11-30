import {createLocalProfileV4,footnoteProfileBootstrapJsonV4,openLocalEditor} from "@breditor/editor";
import {createRichSharedProfileV4,footnoteSharedProfileConfigurationV4,openSharedEditor} from "@breditor/editor/collaboration";
import {footnoteFormat} from "@breditor/experimental-rich-content";
import {seed,range} from "./seed.mjs";

const shared=new URLSearchParams(location.search).get("mode")==="shared";
const host=document.querySelector("#editor"),errors=[];
const profile=shared?await createRichSharedProfileV4(footnoteSharedProfileConfigurationV4)
 :await createLocalProfileV4(footnoteProfileBootstrapJsonV4);
const binding=shared?JSON.parse(profile.descriptor_json()):profile.descriptor();
if(shared)profile.free();else profile.dispose();

const seedDocument=JSON.parse(seed(binding));
seedDocument.root.children[0].children=[
 {kind:"text",text:"SD",formats:[]},
 {kind:"text",text:"K",formats:[footnoteFormat({id:"browser-note",text:"Qualification source."})]},
 {kind:"text",text:" heading",formats:[]},
];
const options={host,richLanguage:4,initial:{kind:"document",documentJson:JSON.stringify(seedDocument)},onError:error=>errors.push(String(error))};
const editor=shared?await openSharedEditor({...options,configuration:footnoteSharedProfileConfigurationV4,database:"installed-footnotes",room:"room",writer:"101"})
 :await openLocalEditor({...options,profileBootstrapJson:footnoteProfileBootstrapJsonV4});

window.footnotes={editor,errors,select:(start,end=start)=>{
 const selection=range("intro",start,end);
 if(shared)editor.select(selection);else editor.execute({kind:"setSelection",selection});
}};
document.querySelector("#ready").textContent="Ready";

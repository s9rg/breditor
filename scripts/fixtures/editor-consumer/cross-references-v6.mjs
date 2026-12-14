import {createLocalProfileV6,headingCrossReferenceProfileBootstrapJsonV6,openLocalEditor} from "@breditor/editor";
import {range} from "./seed.mjs";

const profileBootstrapJson=headingCrossReferenceProfileBootstrapJsonV6;
const selected=await createLocalProfileV6(profileBootstrapJson);
const stock=await createLocalProfileV6();
const descriptor=selected.descriptor(),stockDescriptor=stock.descriptor();
selected.dispose();
stock.dispose();
const node=(kind,block,text,extra={})=>({kind:"element",type:`breditor/${kind}`,entityId:null,
 properties:{"breditor/block-id":block,...extra},children:text?[{kind:"text",text,formats:[]}]:[]});
const initial=profile=>({kind:"document",documentJson:JSON.stringify({format:"breditor/document",formatVersion:2,
 schema:profile.schema,schemaFingerprint:profile.schemaFingerprint,root:{kind:"element",type:"breditor/document",entityId:null,
 properties:{"breditor/document-id":"cross-reference-test"},children:[node("heading","start","Introduction",{"breditor/level":1}),
  node("heading","target","Setup",{"breditor/level":2}),node("paragraph","number","See "),node("paragraph","label","Read ")]}})});
const open=(host,document=initial(descriptor),options={})=>openLocalEditor({host,richLanguage:6,profileBootstrapJson,initial:document,...options});
const editor=await open(document.querySelector("#editor"));
window.xrefs={editor,open,initial,descriptor,stockDescriptor,range,openLocalEditor,createLocalProfileV6,profileBootstrapJson};
document.querySelector("#ready").textContent="Ready";

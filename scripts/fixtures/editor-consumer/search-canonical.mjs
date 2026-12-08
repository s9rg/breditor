import {
 createLocalProfileV4,emptyDocumentJson,footnoteProfileBootstrapJsonV4,mountSearchPanel,openLocalEditor,
} from "@breditor/editor";
import {footnoteFormat} from "@breditor/experimental-rich-content";
import {element} from "./coverage-seed.mjs";

const run=(text,formats=[])=>({kind:"text",text,formats});
const strong={type:"breditor/strong",properties:{}};
const emphasis={type:"breditor-inline/italic",properties:{}};
const ordinary={pattern:"café",mode:"literal",caseSensitive:true,wholeWords:false};

export async function openCanonicalSearch(){
 const profile=await createLocalProfileV4(footnoteProfileBootstrapJsonV4);
 let seed;
 try{seed=JSON.parse(emptyDocumentJson(profile.descriptor(),"canonical-search","canonical-marks"));}
 finally{profile.dispose();}
 seed.root.children=[
  element("paragraph","canonical-marks",[run("🙂 "),run("caf",[strong]),run("e",[emphasis]),run("\u0301",[strong]),run(" — ﬁ untouched")]),
  element("paragraph","canonical-plain",[run("Z café")]),
  element("paragraph","canonical-anchor",[run("Footnote caf"),run("é",[footnoteFormat({
   id:"search-protected-note",text:"café in the note body",
  })]),run("s only")]),
  element("paragraph","canonical-folding",[run("Straße")]),
 ];

 const root=document.createElement("section"),controls=document.createElement("div"),host=document.createElement("div");
 root.id="canonical-search-fixture";
 root.append(controls,host);
 document.querySelector("main").append(root);
 let editor,panel;
 const errors=[];
 const report=source=>error=>errors.push({source,code:error.code??null,message:String(error)});
 function close(){
  try{panel?.dispose();}
  finally{
   try{editor?.dispose();}
   finally{root.remove();}
  }
 }
 try{
  editor=await openLocalEditor({host,initial:{kind:"document",documentJson:JSON.stringify(seed)},richLanguage:4,
   profileBootstrapJson:footnoteProfileBootstrapJsonV4,onError:report("editor")});
  panel=mountSearchPanel(controls,editor.search(),{initialQuery:{...ordinary,unicode:"canonical"},
   initialReplacement:{text:"Found",mode:"literal"},debounceMs:0,onError:report("panel")});
  return {editor,panel,errors,close,matches(options={}){
   const result=editor.search().findText({...ordinary,...options});
   try{return result.metadata().matches;}
   finally{result.dispose();}
  }};
 }catch(error){
  close();
  throw error;
 }
}

/** Local heading references through the installed source editor and native clipboard admission. */
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {JSDOM} from "jsdom";
import {createLocalProfileV6,headingCrossReferenceProfileBootstrapJsonV6,openLocalEditor} from "@breditor/editor";
const {createRichInterchange}=await import("@breditor/interchange");

const wasm=readFileSync(new URL(import.meta.resolve("@breditor/experimental-rich-content/wasm-binary")));
const {window}=new JSDOM("<!doctype html><main id='editor'></main>",{pretendToBeVisual:true});
for(const name of ["window","document","HTMLElement","HTMLInputElement","HTMLSelectElement","Node","Element","AbortController"]){
 Object.defineProperty(globalThis,name,{value:name==="window"?window:window[name],configurable:true});
}
const profile=await createLocalProfileV6(headingCrossReferenceProfileBootstrapJsonV6,wasm);
const {schema,schemaFingerprint,crossReferenceVersion}=profile.descriptor();
assert.equal(crossReferenceVersion,1);
profile.dispose();
const run=(text,formats=[])=>({kind:"text",text,formats});
const node=(type,block,children,properties={})=>({kind:"element",type:`breditor/${type}`,entityId:null,
 properties:{"breditor/block-id":block,...properties},children});
const field=(target,cached,display)=>({type:"breditor/cross-reference",properties:{"breditor/xref-cached":cached,
 "breditor/xref-display":display,"breditor/xref-target":`heading:${target}`}});
const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"xref-interchange"},children:[
 node("paragraph","prose",[run("See "),run("Old title",[field("target","Old title",1)]),run(" number "),run("3",[field("target","3",2)]),run(" Missing: "),run("Previous <&>",[field("missing","Previous <&>",1)])]),
 node("heading","first",[run("Introduction")],{"breditor/level":1}),
 node("heading","target",[run("Live <&> 🙂")],{"breditor/level":2}),
]};
const initial=JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root});
const open=initial=>openLocalEditor({host:document.getElementById("editor"),richLanguage:6,runtimeInput:wasm,
 profileBootstrapJson:headingCrossReferenceProfileBootstrapJsonV6,initial,toolbar:()=>[],clipboardInterchange:createRichInterchange});
let editor=await open({kind:"document",documentJson:initial});
try{
 const source=editor.source(),before=editor.checkpointJson(),documentBefore=editor.view().documentJson,depth=editor.view().undoDepth;
 const read=source.readDocumentSource();
 assert.equal(editor.checkpointJson(),before);
 assert.match(read.html,/<a href="#xref-target" data-xref="heading:target" data-xref-display="1">Live &lt;&amp;&gt; 🙂<\/a>/u);
 assert.match(read.html,/<a href="#xref-target" data-xref="heading:target" data-xref-display="2">2<\/a>/u);
 assert.match(read.html,/Previous &lt;&amp;&gt;/u);
 assert.ok(read.losses.some(loss=>loss.code==="removed-content"));
 const preview=source.previewDocumentSource(read.html+"<p>Round trip.</p>",read);
 assert.equal(preview.applicable,true,JSON.stringify(preview));
 assert.equal(editor.checkpointJson(),before);
 assert.equal(source.applyDocumentSource(preview),"content");
 const applied=editor.view().documentJson,checkpoint=editor.checkpointJson();
 assert.equal(editor.view().undoDepth,depth+1);
 const body=JSON.parse(applied).root.children,assigned=body[2].properties["breditor/block-id"];
 assert.notEqual(assigned,"target");
 const references=body[0].children.flatMap(run=>run.formats).filter(format=>format.type==="breditor/cross-reference");
 assert.deepEqual(references,[field(assigned,"Live <&> 🙂",1),field(assigned,"2",2)]);
 assert.deepEqual(editor.crossReferenceIssues(),[]);
 assert.match(editor.surface.textContent,/Previous <&>/u);
 editor.dispose();
 editor=await open({kind:"checkpoint",checkpointJson:checkpoint});
 assert.equal(editor.checkpointJson(),checkpoint);
 editor.execute({kind:"undo"},false);
 assert.equal(editor.view().documentJson,documentBefore);
 editor.execute({kind:"redo"},false);
 assert.equal(editor.view().documentJson,applied);
 console.log(JSON.stringify({passed:true,wasmSha256:createHash("sha256").update(wasm).digest("hex"),resolvedFields:references.length,
  exactReopen:true,oneUndoStep:true,cachedFallback:true}));
}finally{
 editor.dispose();window.close();
}

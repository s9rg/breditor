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
let interchange;
const open=initial=>openLocalEditor({host:document.getElementById("editor"),richLanguage:6,runtimeInput:wasm,
 profileBootstrapJson:headingCrossReferenceProfileBootstrapJsonV6,initial,toolbar:()=>[],
 clipboardInterchange:owner=>interchange=createRichInterchange(owner)});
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
 const noteMark={type:"breditor/note-reference",properties:{"breditor/note-id":"n","breditor/note-kind":1}};
 const notesRoot={...root,children:[
  node("paragraph","note-caller",[run("Note"),run(".",[noteMark])]),
  node("heading","main-target",[run("Main heading")],{"breditor/level":2}),
  node("paragraph","main-field",[run("Main heading",[field("main-target","Main heading",1)])]),
  node("paragraph","main-to-note",[run("Note cached <&>",[field("note-target","Note cached <&>",1)])]),
  node("notes","breditor-notes",[node("note","note-body",[
   node("heading","note-target",[run("Note heading")],{"breditor/level":3}),
   node("paragraph","note-to-main",[run("Main cached <&>",[field("main-target","Main cached <&>",1)])]),
  ],{"breditor/note-id":"n","breditor/note-kind":1})]),
 ]};
 editor.dispose();
 editor=await open({kind:"document",documentJson:JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root:notesRoot})});
 assert.equal(editor.crossReferenceIssues().filter(issue=>issue.kind==="stale").length,2);
 const notesSource=editor.source(),notesRead=notesSource.readDocumentSource();
 assert.match(notesRead.html,/<a href="#xref-main-target" data-xref="heading:main-target" data-xref-display="1">Main heading<\/a>/u);
 assert.match(notesRead.html,/>Note cached &lt;&amp;&gt;<\/p>/u);
 assert.match(notesRead.html,/<section role="doc-footnotes">.*>Note heading<\/h3>.*>Main cached &lt;&amp;&gt;<\/p>/u);
 assert.equal((notesRead.html.match(/data-xref=/gu)??[]).length,1);
 assert.deepEqual(notesRead.losses,[{code:"removed-content",count:2,effect:"loss"}]);

 const htmlField=(target,label,anchor=`xref-${target}`)=>`<a href="#${anchor}" data-xref="heading:${target}" data-xref-display="1">${label}</a>`;
 const notesHtml=[
  '<p>Note.<sup id="fnref-note-1"><a href="#fn-note-1" role="doc-noteref">1</a></sup></p>',
  '<h2 id="xref-main-target" data-breditor-xref-heading="main-target">Main heading</h2>',
  `<p>${htmlField("main-target","Main heading")}</p>`,
  `<p>${htmlField("note-target","Note cached &lt;&amp;&gt;")}</p>`,
  '<section role="doc-footnotes"><ol><li id="fn-note-1">',
  '<h3 id="xref-note-target" data-breditor-xref-heading="note-target">Note heading</h3>',
  '<h4 id="bm-note-duplicate" data-breditor-xref-heading="main-target">Another note heading</h4>',
  `<p>${htmlField("main-target","Main cached &lt;&amp;&gt;")}</p>`,
  '<p><a href="#fnref-note-1" role="doc-backlink">↩</a></p></li></ol></section>',
 ].join("");
 const beforeNotePreview=editor.checkpointJson();
 const notesPreview=notesSource.previewDocumentSource(notesHtml,notesRead);
 assert.equal(notesPreview.applicable,true,JSON.stringify(notesPreview));
 assert.deepEqual(notesPreview.losses,[{code:"removed-content",count:2,effect:"loss"}]);
 assert.equal(editor.checkpointJson(),beforeNotePreview);
 const noteTransfer=interchange.importHtml(notesHtml,{kind:"flow"});
 assert.equal(noteTransfer.ok,true,JSON.stringify(noteTransfer));
 const imported=JSON.parse(noteTransfer.value.structuredJson).document.root.children;
 const mainTarget=imported[1].properties["breditor/block-id"];
 assert.deepEqual(imported[2].children,[run("Main heading",[field(mainTarget,"Main heading",1)])]);
 assert.deepEqual(imported[3].children,[run("Note cached <&>")]);
 const [retainedNote]=imported[4].children;
 assert.equal(imported[4].type,"breditor/notes");
 assert.deepEqual(retainedNote.children.map(child=>child.children[0]),[
  run("Note heading"),run("Another note heading"),run("Main cached <&>"),
 ]);
 const notesBefore=editor.view().documentJson,notesDepth=editor.view().undoDepth;
 assert.equal(notesSource.applyDocumentSource(notesPreview),"content");
 assert.equal(editor.view().undoDepth,notesDepth+1);
 const notesApplied=editor.view().documentJson,savedNotes=editor.checkpointJson();
 const appliedChildren=JSON.parse(notesApplied).root.children;
 const appliedNote=appliedChildren.at(-1);
 assert.equal(appliedNote.type,"breditor/notes");
 assert.deepEqual(appliedChildren.at(-2).children,[]);
 const appliedMainTarget=appliedChildren[1].properties["breditor/block-id"];
 assert.notEqual(appliedMainTarget,mainTarget);
 assert.deepEqual(appliedChildren[2].children,[run("Main heading",[field(appliedMainTarget,"Main heading",1)])]);
 assert.deepEqual(appliedChildren[3].children,[run("Note cached <&>")]);
 assert.deepEqual(appliedNote.children[0].children.map(child=>child.children[0]),retainedNote.children.map(child=>child.children[0]));
 editor.dispose();
 editor=await open({kind:"checkpoint",checkpointJson:savedNotes});
 assert.equal(editor.checkpointJson(),savedNotes);
 editor.execute({kind:"undo"},false);
 assert.equal(editor.view().documentJson,notesBefore);
 editor.execute({kind:"redo"},false);
 assert.equal(editor.view().documentJson,notesApplied);
 console.log(JSON.stringify({passed:true,wasmSha256:createHash("sha256").update(wasm).digest("hex"),resolvedFields:references.length,
  exactReopen:true,oneUndoStep:true,cachedFallback:true,noteScope:true,exactNotesApplyUndoRedo:true}));
}finally{
 editor.dispose();window.close();
}

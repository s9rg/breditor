/** Local heading references through the installed source editor and native clipboard admission. */
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {JSDOM} from "jsdom";
import {createLocalProfileV6,headingCrossReferenceProfileBootstrapJsonV6,openLocalEditor} from "@breditor/editor";
import {exportDocx} from "@breditor/interchange/docx";
import {importDocx} from "@breditor/interchange/docx-import";
import {exportOdt} from "@breditor/interchange/odt";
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
let interchange,native;
const open=initial=>openLocalEditor({host:document.getElementById("editor"),richLanguage:6,runtimeInput:wasm,
 profileBootstrapJson:headingCrossReferenceProfileBootstrapJsonV6,initial,toolbar:()=>[],
 clipboardInterchange(owner){native=owner;return interchange=createRichInterchange(owner);}});
function readMarkdown(editor){
 const checkpoint=editor.checkpointJson();
 const transfer=native.copyWholeDocument();
 assert.ok(transfer);
 const result=interchange.exportMarkdown(transfer.structuredJson);
 assert.equal(result.ok,true,JSON.stringify(result));
 assert.equal(editor.checkpointJson(),checkpoint);
 assert.doesNotMatch(result.value,/data-(?:xref|breditor-xref)/u);
 const template=document.createElement("template");
 template.innerHTML=result.value;
 const links=Array.from(template.content.querySelectorAll('a[href^="#"]'),link=>({
  text:link.textContent,
  target:template.content.getElementById(link.getAttribute("href").slice(1)),
 }));
 return {markdown:result.value,links,losses:Object.fromEntries(result.losses.map(({code,count})=>[code,count]))};
}
function docxHeadingField(source,label){
 const children=JSON.parse(source).root.children;
 const target=children.find(child=>child.type==="breditor/heading"&&child.children.map(run=>run.text).join("")===label);
 assert.ok(target);
 const targetId=target.properties["breditor/block-id"];
 const runs=children[0].children;
 // A heading number is exported as linked text (owner decision 2026-12-22), so only the text field returns.
 assert.deepEqual(runs.flatMap(run=>run.formats.filter(mark=>mark.type==="breditor/cross-reference")),[field(targetId,label,1)]);
 assert.equal(runs.map(run=>run.text).join(""),`See ${label} number 2 Missing: Previous <&>`);
 return targetId;
}
let editor=await open({kind:"document",documentJson:initial});
try{
 const source=editor.source(),before=editor.checkpointJson(),documentBefore=editor.view().documentJson,depth=editor.view().undoDepth;
 const read=source.readDocumentSource();
 assert.equal(editor.checkpointJson(),before);
 assert.match(read.html,/<a href="#xref-target" data-xref="heading:target" data-xref-display="1">Live &lt;&amp;&gt; 🙂<\/a>/u);
 assert.match(read.html,/<a href="#xref-target" data-xref="heading:target" data-xref-display="2">2<\/a>/u);
 assert.match(read.html,/Previous &lt;&amp;&gt;/u);
 assert.ok(read.losses.some(loss=>loss.code==="removed-content"));
 const markdown=readMarkdown(editor);
 assert.deepEqual(markdown.links.map(({text,target})=>[text,target?.textContent]),
  [["Live <&> 🙂","Live <&> 🙂"],["2","Live <&> 🙂"]]);
 assert.match(markdown.markdown,/Previous &lt;&amp;&gt;/u);
 assert.equal(markdown.losses["removed-content"],1);
 assert.ok(markdown.losses["markdown-feature"]>0);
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
 const mainHeadingText="\u00a0Main heading";
 const notesRoot={...root,children:[
  node("paragraph","note-caller",[run("Note"),run(".",[noteMark])]),
  node("heading","main-target",[run(mainHeadingText)],{"breditor/level":2}),
  node("paragraph","main-field",[run("Main heading",[field("main-target","Main heading",1)])]),
  node("paragraph","main-to-note",[run("Note cached <&>",[field("note-target","Note cached <&>",1)])]),
  node("paragraph","note-ordinal",[run("9",[field("note-target","9",2)])]),
  node("paragraph","omitted-target-field",[run("Omitted cached <&>",[field("omitted-target","Omitted cached <&>",1)])]),
  node("notes","breditor-notes",[
   node("note","omitted-note",[node("heading","omitted-target",[run("Unreferenced note heading")],{"breditor/level":4})],
    {"breditor/note-id":"omitted","breditor/note-kind":1}),
   node("note","note-body",[
    node("paragraph","note-to-main",[run("Main cached <&>",[field("main-target","Main cached <&>",1)])]),
    node("heading","note-target",[run("Note heading")],{"breditor/level":3}),
   ],{"breditor/note-id":"n","breditor/note-kind":1}),
  ]),
 ]};
 editor.dispose();
 editor=await open({kind:"document",documentJson:JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root:notesRoot})});
 const notesSource=editor.source(),notesRead=notesSource.readDocumentSource();
 assert.match(notesRead.html,/<a href="#xref-main-target" data-xref="heading:main-target" data-xref-display="1">(?:\u00a0|&nbsp;)Main heading<\/a>/u);
 assert.match(notesRead.html,/<a href="#xref-note-target" data-xref="heading:note-target" data-xref-display="1">Note heading<\/a>/u);
 assert.match(notesRead.html,/<a href="#xref-note-target" data-xref="heading:note-target" data-xref-display="2">3<\/a>/u);
 assert.match(notesRead.html,/>Omitted cached &lt;&amp;&gt;<\/p>/u);
 assert.doesNotMatch(notesRead.html,/Unreferenced note heading|data-xref="heading:omitted-target"/u);
 assert.match(notesRead.html,/<section role="doc-footnotes">.*<a href="#xref-main-target"[^>]*>(?:\u00a0|&nbsp;)Main heading<\/a>.*<h3 id="xref-note-target"[^>]*>Note heading<\/h3>/u);
 assert.equal((notesRead.html.match(/data-xref=/gu)??[]).length,4);
 assert.deepEqual(Object.fromEntries(notesRead.losses.map(({code,count})=>[code,count])),{"removed-content":1,"note-unreferenced":1});
 const notesMarkdown=readMarkdown(editor);
 const headingLinks=notesMarkdown.links.filter(({target})=>/^H[1-6]$/u.test(target?.tagName??""));
 assert.deepEqual(headingLinks.map(({text,target})=>[text,target.textContent]),[
  [mainHeadingText,mainHeadingText],["Note heading","Note heading"],["3","Note heading"],[mainHeadingText,mainHeadingText],
 ]);
 assert.match(notesMarkdown.markdown,/Omitted cached &lt;&amp;&gt;/u);
 assert.doesNotMatch(notesMarkdown.markdown,/Unreferenced note heading/u);
 assert.equal(notesMarkdown.losses["removed-content"],1);
 assert.equal(notesMarkdown.losses["note-unreferenced"],1);

 const notesHtml=notesRead.html+"<p>Round-tripped notes.</p>";
 const beforeNotePreview=editor.checkpointJson();
 const notesPreview=notesSource.previewDocumentSource(notesHtml,notesRead);
 assert.equal(notesPreview.applicable,true,JSON.stringify(notesPreview));
 assert.deepEqual(notesPreview.losses,[]);
 assert.equal(editor.checkpointJson(),beforeNotePreview);
 const noteTransfer=interchange.importHtml(notesHtml,{kind:"flow"});
 assert.equal(noteTransfer.ok,true,JSON.stringify(noteTransfer));
 const imported=JSON.parse(noteTransfer.value.structuredJson).document.root.children;
 const verifyFields=children=>{
  const container=children.at(-1);
  const mainTarget=children[1].properties["breditor/block-id"];
  assert.equal(container.type,"breditor/notes");
  assert.equal(container.children.length,1);
  const [noteField,noteHeading]=container.children[0].children;
  const noteTarget=noteHeading.properties["breditor/block-id"];
  assert.deepEqual(children[2].children,[run(mainHeadingText,[field(mainTarget,mainHeadingText,1)])]);
  assert.deepEqual(children[3].children,[run("Note heading",[field(noteTarget,"Note heading",1)])]);
  assert.deepEqual(children[4].children,[run("3",[field(noteTarget,"3",2)])]);
  assert.deepEqual(children[5].children,[run("Omitted cached <&>")]);
  assert.deepEqual(noteHeading.children,[run("Note heading")]);
  assert.deepEqual(noteField.children,[run(mainHeadingText,[field(mainTarget,mainHeadingText,1)])]);
  return [mainTarget,noteTarget];
 };
 const importedTargets=verifyFields(imported);
 const notesBefore=editor.view().documentJson,notesDepth=editor.view().undoDepth;
 assert.equal(notesSource.applyDocumentSource(notesPreview),"content");
 assert.equal(editor.view().undoDepth,notesDepth+1);
 const notesApplied=editor.view().documentJson,savedNotes=editor.checkpointJson();
 const appliedChildren=JSON.parse(notesApplied).root.children;
 assert.deepEqual(appliedChildren.at(-2).children,[]);
 const appliedTargets=verifyFields(appliedChildren);
 appliedTargets.forEach((target,index)=>assert.notEqual(target,importedTargets[index]));
 editor.dispose();
 editor=await open({kind:"checkpoint",checkpointJson:savedNotes});
 assert.equal(editor.checkpointJson(),savedNotes);
 editor.execute({kind:"undo"},false);
 assert.equal(editor.view().documentJson,notesBefore);
 editor.execute({kind:"redo"},false);
 assert.equal(editor.view().documentJson,notesApplied);
 editor.dispose();
 editor=await open({kind:"document",documentJson:initial});
 const beforeDocx=editor.checkpointJson(),docxDepth=native.view().undoDepth;
 const odt=exportOdt(native.documentJson());
 assert.equal(odt.ok,true,JSON.stringify(odt));
 const odtMarkup=new TextDecoder().decode(odt.value);
 const odtAnchor=/<text:bookmark-ref text:ref-name="(_BreditorXref\d+)" text:reference-format="text">Live &lt;&amp;&gt; 🙂<\/text:bookmark-ref>/u.exec(odtMarkup)?.[1];
 assert.ok(odtAnchor,"The installed exporter writes a native ODT heading field");
 assert.ok(odtMarkup.includes(`<text:a xlink:type="simple" xlink:href="#${odtAnchor}">2</text:a>`),"The installed exporter writes the ODT heading number as linked text");
 assert.ok(!odtMarkup.includes(`text:reference-format="number"`),"The installed exporter writes no ODT number field");
 assert.ok(odtMarkup.includes(`<text:bookmark-start text:name="${odtAnchor}"/>Live &lt;&amp;&gt; 🙂<text:bookmark-end text:name="${odtAnchor}"/>`));
 const docx=exportDocx(native.documentJson());
 assert.equal(docx.ok,true,JSON.stringify(docx));
 assert.ok(docx.losses.length>0,"Export reports unsupported or missing heading fields");
 const docxTransfer=await importDocx(native,docx.value);
 assert.equal(docxTransfer.ok,true,JSON.stringify(docxTransfer));
 assert.equal(editor.checkpointJson(),beforeDocx);
 const transferred=JSON.parse(docxTransfer.value.structuredJson).document;
 const sourceTarget=docxHeadingField(JSON.stringify(transferred),"Live <&> 🙂");
 assert.equal(native.replaceDocumentClipboard(docxTransfer.value.structuredJson,"docx-reference-restore",native.view().revision),"content");
 assert.equal(native.view().undoDepth,docxDepth+1);
 const restoredDocx=native.documentJson(),docxCheckpoint=native.checkpointJson();
 assert.notEqual(docxHeadingField(restoredDocx,"Live <&> 🙂"),sourceTarget);
 editor.dispose();
 editor=await open({kind:"checkpoint",checkpointJson:docxCheckpoint});
 assert.equal(editor.checkpointJson(),docxCheckpoint);
 editor.execute({kind:"undo"},false);
 assert.equal(editor.view().documentJson,documentBefore);
 editor.execute({kind:"redo"},false);
 assert.equal(editor.view().documentJson,restoredDocx);
 console.log(JSON.stringify({passed:true,wasmSha256:createHash("sha256").update(wasm).digest("hex"),resolvedFields:references.length,
  exactReopen:true,oneUndoStep:true,cachedFallback:true,noteScope:true,exactNotesApplyUndoRedo:true,linkedNotes:true,
  linkedMarkdownFields:markdown.links.length,linkedMarkdownNoteFields:headingLinks.length,docxTextFieldRoundTrip:true,docxNumberText:true,odtTextField:true,odtNumberLink:true}));
}finally{
 editor.dispose();window.close();
}

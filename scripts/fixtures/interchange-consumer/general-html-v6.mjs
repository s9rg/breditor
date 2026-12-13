/** General HTML import, source editing and publication through installed V6 SDK entry points. */
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {JSDOM} from "jsdom";
import {createLocalProfileV6,openLocalEditor} from "@breditor/editor";
import {renderStaticDocument} from "@breditor/editor/static";

const {createEmailProfile,createRichInterchange,exportHtmlPage,importHtmlPage}=await import("@breditor/interchange");
const wasm=readFileSync(new URL(import.meta.resolve("@breditor/experimental-rich-content/wasm-binary")));
const {window}=new JSDOM("<!doctype html><main id='editor'></main>",{pretendToBeVisual:true});
for(const name of ["window","document","HTMLElement","HTMLInputElement","HTMLSelectElement","Node","Element","AbortController"]){
 Object.defineProperty(globalThis,name,{value:name==="window"?window:window[name],configurable:true});
}
const profile=await createLocalProfileV6(undefined,wasm);
const {schema,schemaFingerprint,generalHtmlVersion}=profile.descriptor();
assert.equal(generalHtmlVersion,1);
const root={kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"general-html"},children:[{
 kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":"original"},children:[{kind:"text",text:"Original body",formats:[]}],
}]};
const original=JSON.stringify({format:"breditor/document",formatVersion:2,schema,schemaFingerprint,root});
const policy={elements:["abbr","section"],attributes:["class","data-*","title"]};
const allowed='<section class="admitted" data-note="synthetic"><p>New <abbr title="General HTML">GHS</abbr></p></section>';
const denied='<aside id="host-denied" role="note"><p>Unwrap me</p></aside><img src="https://example.invalid/denied.png" alt="Denied raster">';
const content=allowed+denied;
const reencoded='<section class="admitted" data-note="synthetic"><p style="white-space:pre-wrap">New <abbr title="General HTML">GHS</abbr></p></section>';
const metadata={title:"Test email",description:"General HTML V6",language:"en",direction:"ltr"};
const errors=[];
let active,native,recovered;
function open(initial,generalHtml){
 return openLocalEditor({host:window.document.getElementById("editor"),richLanguage:6,runtimeInput:wasm,initial,
  ...(generalHtml?{generalHtml}:{}),toolbar:()=>[],onError:error=>errors.push(String(error)),
  clipboardInterchange(owner){native=owner;return createRichInterchange(owner);},
 });
}
function success(result){assert.equal(result.ok,true,JSON.stringify(result));return result.value;}
function lossCodes(result){return result.losses.map(({code})=>code);}
try{
 active=await open({kind:"document",documentJson:original},policy);
 assert.deepEqual(native.generalHtmlPolicy(),policy);
 const source=active.source(),read=source.readDocumentSource();
 const before=active.checkpointJson(),undoDepth=active.view().undoDepth;
 const revoked=source.previewDocumentSource(content,read);
 assert.equal(revoked.applicable,true);
 assert.equal(native.setGeneralHtmlPolicy(null),true);
 // Clipboard replacement reports native admission failures using the public generic command code.
 assert.throws(()=>source.applyDocumentSource(revoked),{code:"breditor_rich.command_rejected"});
 assert.equal(active.checkpointJson(),before);
 assert.equal(native.setGeneralHtmlPolicy(policy),true);
 const preview=source.previewDocumentSource(content,read);
 assert.equal(preview.applicable,true);
 for(const code of ["unsupported-element","unsupported-attribute","image-reference"])assert.ok(lossCodes(preview).includes(code),JSON.stringify(preview));
 assert.equal(active.checkpointJson(),before);
 assert.equal(source.applyDocumentSource(preview),"content");
 const applied=active.view().documentJson,checkpoint=active.checkpointJson();
 assert.equal(active.view().undoDepth,undoDepth+1);
 // The editor surface shows the approved elements and innocuous title while publishing carries the stored attributes.
 const live=active.surface.querySelector("section");
 assert.ok(live);
 assert.equal(live.getAttribute("data-note"),null);
 assert.equal(live.classList.contains("admitted"),false);
 assert.equal(live.querySelector("abbr").title,"General HTML");
 assert.equal(active.surface.querySelector("aside, img, [id=host-denied]"),null);
 assert.match(active.surface.textContent,/Unwrap me/);
 assert.match(active.surface.textContent,/Denied raster/);
 const published=window.document.createElement("template");
 published.innerHTML=renderStaticDocument(applied);
 const section=published.content.querySelector("section.admitted[data-note=synthetic]");
 assert.ok(section);
 assert.equal(section.querySelector("p > abbr").title,"General HTML");
 assert.equal(published.content.querySelector("aside, img, [id=host-denied]"),null);
 assert.throws(()=>source.applyDocumentSource(preview),/review the source/i);
 active.dispose();active=undefined;

 recovered=await open({kind:"checkpoint",checkpointJson:checkpoint});
 assert.equal(native.generalHtmlPolicy(),null);
 assert.equal(recovered.checkpointJson(),checkpoint);
 assert.equal(recovered.view().documentJson,applied);
 assert.ok(recovered.source().readDocumentSource().html.includes(reencoded));
 const readBack=recovered.source().readDocumentSource();
 const stale=recovered.source().previewDocumentSource("<p>Uncommitted draft</p>",readBack);
 recovered.execute({kind:"undo"},false);
 const undone=recovered.checkpointJson();
 assert.equal(recovered.view().documentJson,original);
 assert.throws(()=>recovered.source().applyDocumentSource(stale),/changed after the source view opened/);
 assert.equal(recovered.checkpointJson(),undone);
 recovered.execute({kind:"redo"},false);
 assert.equal(recovered.view().documentJson,applied);

 // A host reattaches policy to import the emitted forms. Its absence never alters the saved document.
 assert.equal(native.setGeneralHtmlPolicy(policy),true);
 const unchanged=recovered.checkpointJson(),interchange=createRichInterchange(native);
 const clipboard=native.copyWholeDocument().structuredJson;
 const html=success(interchange.exportHtml(clipboard));
 assert.ok(html.includes(reencoded));
 for(const excluded of ["<aside", "host-denied", "denied.png"])assert.ok(!html.includes(excluded));
 const page=success(exportHtmlPage(native,clipboard,metadata)),importedPage=importHtmlPage(native,page);
 assert.deepEqual(importedPage.losses,[]);
 assert.deepEqual(success(importedPage).metadata,metadata);
 assert.equal(success(interchange.exportHtml(importedPage.value.body.structuredJson)),html);
 const defaultProfile=successProfile(createEmailProfile());
 const stripped=defaultProfile.exportHtml(native,clipboard);
 assert.ok(lossCodes(stripped).includes("html-feature"));
 assert.ok(!success(stripped).includes("<section"));
 assert.match(stripped.value,/Unwrap me/);
 const emailProfile=successProfile(createEmailProfile({features:{generalHtml:true},preset:{width:520,preheader:"Synthetic preview"}}));
 assert.ok(emailProfile.controls.includes("html-block"));
 const email=success(emailProfile.exportHtml(native,clipboard,metadata));
 assert.match(email,/<section class="admitted" data-note="synthetic">/);
 const importedEmail=importHtmlPage(native,email);
 assert.deepEqual(importedEmail.losses,[]);
 assert.deepEqual(success(importedEmail).metadata,metadata);
 assert.equal(importedEmail.value.email.width,520);
 assert.equal(importedEmail.value.email.preheader,"Synthetic preview");
 assert.equal(success(interchange.exportHtml(importedEmail.value.body.structuredJson)),html);
 assert.equal(recovered.checkpointJson(),unchanged);
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify({passed:true,wasmSha256:createHash("sha256").update(wasm).digest("hex"),previewLosses:lossCodes(preview),
  oneUndoStep:true,exactColdReopen:true,staleApplyRefused:true,policyRevocationRefused:true,publishedFormats:["fragment","static","page","email-default","email-opt-in"],
  scope:"Packaged local SDK, native Wasm and synthetic DOM. Email import and export round-trip."}));
}finally{
 recovered?.dispose();active?.dispose();profile.dispose();window.close();
}
function successProfile(result){assert.equal(result.ok,true,JSON.stringify(result));return result.profile;}

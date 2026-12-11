// @vitest-environment jsdom
// Rich V6 HTML comments (docs/RICH_LANGUAGE_V6.md slice 16): the TypeScript data law mirrors Rust, a block
// comment renders as a non-editable labelled marker whose data is text (never markup), an inline comment renders
// as an inert span recipe, deleting anchors is counted for the status message, and the static renderer writes
// block comments back as real comments and refuses data outside the law.
import {describe,expect,it} from "vitest";
import {render} from "../src/render.js";
import {presentationModel,type ElementNode} from "../src/model.js";
import {createStandardRichInlinePresentationV1} from "../src/standard_inline_v1.js";
import {isRichHtmlCommentText,removedInlineHtmlComments,htmlCommentRemovalMessage} from "../src/html_comment.js";
import {resolveRichUi} from "../src/ui_locale.js";
import type {RichView} from "../src/core.js";
import {renderStaticDocument,StaticDocumentError,staticInlineCatalogV4,staticHtmlCommentAnchorFormatV6} from "../../breditor-editor/src/static_document.js";

const fingerprint=`sha256:${"cd".repeat(32)}`;
const catalog=JSON.stringify({format:"breditor/inline-format-catalog",formatVersion:1,schema:{name:"breditor/rich-test",version:1,fingerprint},formats:[...staticInlineCatalogV4,staticHtmlCommentAnchorFormatV6].sort((a,b)=>a.kind<b.kind?-1:1)});
const anchor=(id:string,text:string,placement=1)=>({type:"breditor/html-comment-anchor",properties:{"breditor/comment-id":id,"breditor/comment-placement":placement,"breditor/comment-text":text}});
const comment=(id:string,text:string)=>({kind:"element",type:"breditor/html-comment",entityId:null,properties:{"breditor/block-id":id,"breditor/comment-text":text},children:[]});
const paragraph=(id:string,runs:unknown[])=>({kind:"element",type:"breditor/paragraph",entityId:null,properties:{"breditor/block-id":id},children:runs});
const root=(children:unknown[])=>({kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"d"},children});
const envelope=(children:unknown[])=>({format:"breditor/document",formatVersion:2,schema:{name:"breditor/rich-test",version:1},schemaFingerprint:fingerprint,root:root(children)});
function view(children:unknown[]):RichView{
 return {format:"breditor/rich-view",formatVersion:1,revision:"1",documentJson:JSON.stringify(envelope(children)),readOnly:false,selection:null,pendingFormatsJson:null,undoDepth:0,redoDepth:0,historyCapacity:"100"} as unknown as RichView;
}

describe("rich V6 HTML comment data law",()=>{
 it("matches the Rust law",()=>{
  for(const ok of [""," x ","a-b","a--b","a\nb\tc","x--><!--y","<!","x>"])expect(isRichHtmlCommentText(ok),ok).toBe(true);
  for(const bad of [">x","->x","a-->b","a<!--b","a--!>b","x<!-","a\u0000b","a\rb","\u007f","x".repeat(4097),"x--><!-->y",7])expect(isRichHtmlCommentText(bad),String(bad)).toBe(false);
  expect(isRichHtmlCommentText("é".repeat(2048))).toBe(true);expect(isRichHtmlCommentText("é".repeat(2049))).toBe(false);
 });
});

describe("rich V6 HTML comment rendering",()=>{
 it("renders a block comment as a non-editable marker whose data is text and an inline one as an inert span",()=>{
  const presentation=createStandardRichInlinePresentationV1(catalog);
  // A V6 catalog declares the anchor; it has no recipe (it renders structurally).
  expect(presentation.recipesOuterToInner.some(r=>r.formatKind==="breditor/html-comment-anchor")).toBe(false);
  const surface=document.createElement("div");
  render(surface,presentationModel(view([comment("c","<b>not markup</b>"),paragraph("p",[{kind:"text",text:"a",formats:[anchor("a1","x")]},{kind:"text",text:"b",formats:[]}])]),"original"),{inlinePresentation:presentation});
  const marker=surface.querySelector<HTMLElement>(".breditor-html-comment")!;
  expect(marker.textContent).toBe("<!--<b>not markup</b>-->");expect(marker.querySelector("b")).toBeNull();
  expect([marker.getAttribute("contenteditable"),marker.getAttribute("role"),marker.getAttribute("aria-label"),marker.dataset["selectNode"]]).toEqual(["false","note","HTML comment","c"]);
  const span=surface.querySelector<HTMLElement>('[data-rich-text="p"] span.breditor-html-comment-anchor')!;
  expect([span.textContent,span.dataset["richFormat"],span.attributes.length]).toEqual(["a","breditor/html-comment-anchor",2]);
 });
 it("counts inline comments an edit removed and says so",()=>{
  const before=root([paragraph("p",[{kind:"text",text:"a",formats:[anchor("a1","x")]},{kind:"text",text:"b",formats:[anchor("a2","y")]}])]) as ElementNode;
  const kept=root([paragraph("p",[{kind:"text",text:"aX",formats:[]},{kind:"text",text:"b",formats:[anchor("a2","y")]}])]) as ElementNode;
  const moved=root([paragraph("q",[{kind:"text",text:"b",formats:[anchor("a2","y")]},{kind:"text",text:"a",formats:[anchor("a1","x")]}])]) as ElementNode;
  const none=root([paragraph("p",[])]) as ElementNode,ui=resolveRichUi();
  expect([removedInlineHtmlComments(before,kept),removedInlineHtmlComments(before,moved),removedInlineHtmlComments(before,none),removedInlineHtmlComments(none,before)]).toEqual([1,0,2,0]);
  expect([htmlCommentRemovalMessage(before,kept,ui),htmlCommentRemovalMessage(before,none,ui),htmlCommentRemovalMessage(before,moved,ui)]).toEqual(["HTML comment deleted","2 HTML comments deleted",undefined]);
 });
});

describe("static renderer: rich V6 HTML comments",()=>{
 const html=(children:unknown[])=>renderStaticDocument(envelope(children),{fragment:true});
 const code=(run:()=>unknown):string=>{try{run();}catch(error){expect(error).toBeInstanceOf(StaticDocumentError);return (error as StaticDocumentError).code;}throw new Error("expected a StaticDocumentError");};
 it("writes block comments back as comments in any flow and keeps inline anchors as inert spans",()=>{
  const out=html([comment("c"," head "),{kind:"element",type:"breditor/blockquote",entityId:null,properties:{"breditor/block-id":"q"},children:[paragraph("qp",[{kind:"text",text:"Q",formats:[]}]),comment("c2","in")]},paragraph("p",[{kind:"text",text:"a",formats:[anchor("a1","x",2)]}])]);
  expect(out.startsWith("<!-- head --><blockquote")).toBe(true);
  expect(out).toContain("<!--in--></blockquote>");
  expect(out).toContain('<span class="breditor-html-comment-anchor" data-rich-format="breditor/html-comment-anchor">a</span>');
  expect(out).not.toContain("x</span>");
 });
 it("refuses data outside the law, a bad identity and a comment with children",()=>{
  expect(code(()=>html([comment("c","a-->b")]))).toBe("property");
  expect(code(()=>html([paragraph("p",[{kind:"text",text:"a",formats:[anchor("a1","--!>")]}])]))).toBe("format");
  expect(code(()=>html([paragraph("p",[{kind:"text",text:"a",formats:[anchor("bad id","x")]}])]))).toBe("format");
  expect(code(()=>html([{...comment("c","x"),children:[{kind:"text",text:"x",formats:[]}]}]))).toBe("grammar");
 });
});

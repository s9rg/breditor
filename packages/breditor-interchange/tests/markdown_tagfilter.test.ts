import {describe,it,expect} from "vitest";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
/** Parser-unit staging owner (`footnotes` adds the footnote capability). Native admission is covered elsewhere. */
function staging(footnotes=false){
 const owner:InterchangeOwner={supportsClipboardInterchange:()=>true,admitClipboardRoot(kind,root){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},validateClipboard(source){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};},...(footnotes?{supportsFootnotes:()=>true}:{})};
 return createRichInterchange(owner);
}
type Result=ReturnType<ReturnType<typeof staging>["importMarkdown"]>;
/** Each top-level block's text (all its runs joined), in order. */
function blocks(value:Result):string[]{
 if(!value.ok)throw Error(value.error);
 // eslint-disable-next-line @typescript-eslint/no-explicit-any
 const text=(n:any):string=>n.kind==="text"?n.text:n.children.map(text).join("");
 // eslint-disable-next-line @typescript-eslint/no-explicit-any
 return JSON.parse(value.value.structuredJson).document.root.children.map((n:any)=>text(n));
}
const filtered=["title","textarea","style","xmp","iframe","noembed","noframes","script","plaintext"];
describe("Markdown import applies the GFM tagfilter to raw HTML",()=>{
 it("keeps every later block after an unclosed raw-text tag in a paragraph",()=>{
  // Before: the HTML parser read `<style>`/`<title>`… past the paragraph and dropped `next`,
  // and `<xmp>`/`<plaintext>` turned the following markup into literal `</p> <p>` text.
  for(const tag of filtered){
   const value=staging().importMarkdown(`a <${tag}> b\n\nnext\n`);
   expect(blocks(value),tag).toEqual([`a <${tag}> b`,"next"]);
   expect(value.ok&&value.losses,tag).toEqual([]);
  }
  expect(blocks(staging().importMarkdown("a <XMP> and <Style\ntype=x> b\n\nnext\n"))).toEqual(["a <XMP> and <Style type=x> b","next"]);
 });
 it("filters the tags inside other HTML blocks and inline pairs as literal text",()=>{
  expect(blocks(staging().importMarkdown("<div>\n<title>\n</div>\n\nnext\n"))).toEqual(["<title>","next"]);
  expect(blocks(staging().importMarkdown("a <script>x</script> b\n"))).toEqual(["a <script>x</script> b"]);
 });
 it("leaves CommonMark's raw script/style/textarea blocks to the HTML rules",()=>{
  for(const [tag,code] of [["script","removed-content"],["style","unsupported-style"],["textarea","removed-content"]]){
   const value=staging().importMarkdown(`<${tag}>\nx <title> y\n</${tag}>\n\nnext\n`);
   expect(blocks(value),tag).toEqual(["next"]);expect(value.ok&&value.losses.map(l=>l.code),tag).toContain(code);
  }
 });
 it("filters what follows a raw block's own close tag on its last line",()=>{
  // The block ends on the `</script>` line, so `<title>` after it is in the same HTML block.
  for(const tag of ["script","style","textarea"])
   expect(blocks(staging().importMarkdown(`<${tag}></${tag}><title>\n\nnext **b**\n`)),tag).toEqual(["<title>","next b"]);
  // `</script >` closes the HTML element but not the CommonMark block (it needs exactly `</script>`),
  // so `next` is still raw HTML in that block: filtered text, not swallowed.
  expect(blocks(staging().importMarkdown("<script>\nx\n</script ><xmp>\n\nnext\n"))).toEqual(["<xmp> next"]);
  expect(blocks(staging().importMarkdown("<SCRIPT>x</Script>y <iframe>\n\nnext\n"))).toEqual(["y <iframe>","next"]);
 });
 it("closes a raw block CommonMark ends before its own close tag",()=>{
  // CommonMark ends a start-condition-1 block at any of `</script>`, `</pre>`, `</style>`, `</textarea>`,
  // and a list item ends its block early: the element is closed so it cannot swallow later blocks.
  expect(blocks(staging().importMarkdown("<script>\nx\n</style>\n\nnext\n"))).toEqual(["next"]);
  expect(blocks(staging().importMarkdown("- <style>\n  x\n\nnext\n"))).toEqual(["","next"]);
  // An unclosed block running to the end of the source still drops its content, as before.
  expect(blocks(staging().importMarkdown("before\n\n<style\n  type=\"text/css\">\n\nfoo\n"))).toEqual(["before"]);
 });
 it("does not touch other tags, code or longer names",()=>{
  expect(blocks(staging().importMarkdown("a <em>b</em> `<style>` <titles> <stylex> c\n"))).toEqual(["a b <style> c"]);
 });
 it("filters raw HTML in footnote definitions",()=>{
  expect(blocks(staging(true).importMarkdown("a[^1]\n\nnext\n\n[^1]: note <style> here\n"))).toEqual(["a","next"]);
  const value=staging(true).importMarkdown("a[^1]\n\n[^1]: note <style> here\n");if(!value.ok)throw Error(value.error);
  expect(value.value.structuredJson).toContain('"breditor-footnote/text":"note <style> here"');
 });
 it("exports the literal tag text so it reimports identically",()=>{
  const adapter=staging(),first=adapter.importMarkdown("a <style> b\n\nnext\n");if(!first.ok)throw Error(first.error);
  const exported=adapter.exportMarkdown(first.value.structuredJson);if(!exported.ok)throw Error(exported.error);
  expect(exported.value).toBe("a \\<style\\> b\n\nnext");
  const again=adapter.importMarkdown(exported.value);if(!again.ok)throw Error(again.error);
  expect(again.value.structuredJson).toBe(first.value.structuredJson);
 });
});

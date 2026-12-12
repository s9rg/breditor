import {describe,expect,it} from "vitest";
import {renderStaticDocument,StaticDocumentError} from "../src/static_document.js";
import {el,envelope,p,text,type Json} from "./static_document_fixture.js";

// Rich V6 embeds (docs/RICH_LANGUAGE_V6.md slice 12) in the static renderer: inert links, media and source.
const embed=(id:string,fields:Json):Json=>el("embed",{"block-id":id,...fields});
const html=(children:Json[],options={})=>renderStaticDocument(envelope(children),{fragment:true,...options});
const code=(run:()=>unknown):string=>{try{run();}catch(error){expect(error).toBeInstanceOf(StaticDocumentError);return (error as StaticDocumentError).code;}throw new Error("expected a StaticDocumentError");};

describe("static renderer: rich V6 embeds",()=>{
 it("renders provider videos and pages as links, never frames",()=>{
  const out=html([embed("v",{"embed-kind":"video",provider:"youtube","provider-media":"video","provider-id":"dQw4w9WgXcQ",start:5,title:"Talk <1>"}),embed("f",{"embed-kind":"iframe",url:"https://maps.example/x",title:"Map"})]);
  expect(out).toBe('<figure data-rich-block="v" data-breditor-embed="video" title="Talk &lt;1&gt;"><a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ&amp;t=5s" rel="noopener noreferrer">Talk &lt;1&gt;</a></figure><figure data-rich-block="f" data-breditor-embed="iframe" title="Map"><a href="https://maps.example/x" rel="noopener noreferrer">Map</a></figure>');
  expect(out).not.toContain("<iframe");
 });
 it("keeps math and Mermaid source, and never writes a stored HTML snippet",()=>{
  expect(html([embed("m",{"embed-kind":"math",source:"a<b"}),embed("h",{"embed-kind":"html",source:"<p>Hi</p>",title:"Card"})],{blockIds:false})).toBe(
   '<pre data-breditor-embed="math"><code class="language-latex">a&lt;b</code></pre><div data-breditor-embed="html" title="Card">Card</div>');
 });
 it("resolves media through resolveAsset",()=>{
  const out=html([embed("a",{"embed-kind":"video","asset-id":"clip","asset-generation":"g1","captions-asset-id":"vtt","captions-asset-generation":"g1","captions-language":"en",width:640,height:360})],{blockIds:false,resolveAsset:({asset}:{asset:string})=>`https://cdn.example/${asset}`});
  expect(out).toBe('<video data-breditor-embed="video" controls="" src="https://cdn.example/clip" width="640" height="360" data-asset-state="ready"><track kind="captions" srclang="en" src="https://cdn.example/vtt"></video>');
  expect(html([embed("a",{"embed-kind":"audio","asset-id":"song","asset-generation":"g1"})],{blockIds:false})).toContain('data-asset-state="unresolved"');
 });
 it("admits embeds wherever a rule is and refuses fields outside the law",()=>{
  expect(html([el("blockquote",{"block-id":"q"},[embed("m",{"embed-kind":"math",source:"x"})]),p("b",[text("x")])])).toContain("<blockquote");
  expect(code(()=>html([embed("f",{"embed-kind":"iframe",url:"http://insecure.example/",title:"x"})]))).toBe("property");
  expect(code(()=>html([embed("v",{"embed-kind":"video",provider:"vimeo","provider-media":"video","provider-id":"1",privacy:true})]))).toBe("property");
  expect(code(()=>html([embed("v",{"embed-kind":"video",provider:"youtube","provider-media":"video","provider-id":"dQw4w9WgXcQ",script:"x"})]))).toBe("property");
 });
 it("shows V6 inline math as its source and refuses a multi-line source",()=>{
  const math=(source:string)=>({type:"breditor/inline-math",properties:{"breditor/math-source":source}});
  expect(html([p("m",[text("Area "),text("\\pi r^2",[math("\\pi r^2")])])],{blockIds:false})).toBe('<p>Area <span class="breditor-inline-math" data-inline-math="">\\pi r^2</span></p>');
  expect(code(()=>html([p("m",[text("a\nb",[math("a\nb")])])]))).toBe("format");
  // Two adjacent copies are two units.
  expect(html([p("m",[text("y",[math("y")]),text("yy",[math("y")])])],{blockIds:false})).toBe('<p><span class="breditor-inline-math" data-inline-math="">y</span><span class="breditor-inline-math" data-inline-math="">y</span><span class="breditor-inline-math" data-inline-math="">y</span></p>');
 });
});

describe("static renderer: embed placement",()=>{
 it("writes the alignment with its stylesheet and only a declared style token",()=>{
  const out=html([embed("m",{"embed-kind":"math",source:"x",align:"end",style:"callout"}),embed("n",{"embed-kind":"math",source:"y",style:"brand-x"})],{blockIds:false,embedStyles:["callout"]});
  expect(out).toBe('<pre data-breditor-embed="math" data-breditor-embed-align="end" data-breditor-embed-style="callout"><code class="language-latex">x</code></pre><pre data-breditor-embed="math" data-embed-style-state="unavailable"><code class="language-latex">y</code></pre>');
  const full=renderStaticDocument(envelope([embed("m",{"embed-kind":"math",source:"x",align:"center"})]));
  expect(full).toContain('<style data-breditor-embeds="">');
  expect(renderStaticDocument(envelope([embed("m",{"embed-kind":"math",source:"x"})]))).not.toContain("data-breditor-embeds");
 });
 it("refuses placement outside the law and an invalid declared list",()=>{
  expect(code(()=>html([embed("m",{"embed-kind":"math",source:"x",align:"left"})]))).toBe("property");
  expect(code(()=>html([embed("m",{"embed-kind":"math",source:"x",style:"Bad"})]))).toBe("property");
  for(const embedStyles of [["Bad"],["a","a"],"callout"])expect(()=>html([],{embedStyles})).toThrow(TypeError);
 });
});

describe("static renderer: equation numbering",()=>{
 it("numbers block equations in document order, including inside containers, only when enabled",()=>{
  const body=[embed("a",{"embed-kind":"math",source:"x"}),embed("d",{"embed-kind":"mermaid",source:"graph TD"}),el("blockquote",{"block-id":"q"},[embed("b",{"embed-kind":"math",source:"\\ce{H2O}"})])];
  const out=html(body,{blockIds:false,equationNumbers:true});
  expect(out).toContain('<pre data-breditor-embed="math" data-equation-number="1"><code class="language-latex">x</code><span class="breditor-equation-number">(1)</span></pre>');
  expect(out).toContain('<pre data-breditor-embed="math" data-equation-number="2"><code class="language-latex">\\ce{H2O}</code><span class="breditor-equation-number">(2)</span></pre>');
  expect(out).not.toContain('data-equation-number="3"');
  expect(html(body,{blockIds:false})).not.toContain("data-equation-number");
  expect(()=>html([],{equationNumbers:"yes"})).toThrow(TypeError);
 });
});

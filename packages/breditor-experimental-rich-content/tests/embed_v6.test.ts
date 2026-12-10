// @vitest-environment jsdom
// Rich V6 embeds (docs/RICH_LANGUAGE_V6.md slice 12): provider URL recognition, the canonical HTML snippet
// sanitizer, the field value law mirrored from Rust and inert-by-default presentation.
import {describe,expect,it} from "vitest";
import {createEmbedElement,embedFieldsAdmitted,embedFieldsFromPastedText,embedFieldsFromUrl,providerPlayerUrl,providerUrl,recognizeProviderUrl,sanitizeEmbedHtml} from "../src/embed.js";
import type {ElementNode} from "../src/model.js";

const node=(fields:Record<string,unknown>):ElementNode=>({kind:"element",type:"breditor/embed",entityId:null,properties:{"breditor/block-id":"e",...Object.fromEntries(Object.entries(fields).map(([k,v])=>[`breditor/${k}`,v]))},children:[]} as unknown as ElementNode);

describe("rich V6 embeds",()=>{
 it("recognizes the documented provider URL forms and their start times",()=>{
  const yt={provider:"youtube",media:"video",id:"dQw4w9WgXcQ"};
  expect(recognizeProviderUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s")).toEqual({...yt,start:90});
  expect(recognizeProviderUrl("https://youtu.be/dQw4w9WgXcQ?t=42")).toEqual({...yt,start:42});
  expect(recognizeProviderUrl("https://www.youtube.com/shorts/dQw4w9WgXcQ")).toEqual(yt);
  expect(recognizeProviderUrl("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=5")).toEqual({...yt,start:5,privacy:true});
  expect(recognizeProviderUrl("https://vimeo.com/76979871#t=30s")).toEqual({provider:"vimeo",media:"video",id:"76979871",start:30});
  expect(recognizeProviderUrl("https://player.vimeo.com/video/76979871")).toEqual({provider:"vimeo",media:"video",id:"76979871"});
  expect(recognizeProviderUrl("https://www.twitch.tv/videos/1234567?t=1h2m3s")).toEqual({provider:"twitch",media:"video",id:"1234567",start:3723});
  expect(recognizeProviderUrl("https://clips.twitch.tv/AwkwardHelplessSalamander")).toEqual({provider:"twitch",media:"clip",id:"AwkwardHelplessSalamander"});
  expect(recognizeProviderUrl("https://www.twitch.tv/somechannel/clip/AwkwardHelplessSalamander")).toEqual({provider:"twitch",media:"clip",id:"AwkwardHelplessSalamander"});
  expect(recognizeProviderUrl("https://www.twitch.tv/Some_Channel")).toEqual({provider:"twitch",media:"channel",id:"some_channel"});
  for(const other of ["https://example.com/watch?v=dQw4w9WgXcQ","https://www.youtube.com/watch?v=short","javascript:alert(1)","not a url"])expect(recognizeProviderUrl(other)).toBeUndefined();
  expect(providerUrl("twitch","video","1234567",3723)).toBe("https://www.twitch.tv/videos/1234567?t=1h2m3s");
 });
 it("turns URLs into provider or iframe fields and keeps everything else as text",()=>{
  expect(embedFieldsFromUrl("https://youtu.be/dQw4w9WgXcQ","Talk")).toEqual({"embed-kind":"video",provider:"youtube","provider-media":"video","provider-id":"dQw4w9WgXcQ",title:"Talk"});
  expect(embedFieldsFromUrl("https://example.com/widget")).toEqual({"embed-kind":"iframe",url:"https://example.com/widget",title:"example.com"});
  expect(embedFieldsFromUrl("http://example.com/")).toBeUndefined();
  expect(embedFieldsFromPastedText("https://youtu.be/dQw4w9WgXcQ",true)?.["provider-id"]).toBe("dQw4w9WgXcQ");
  expect(embedFieldsFromPastedText("https://youtu.be/dQw4w9WgXcQ",false)).toBeUndefined();
  expect(embedFieldsFromPastedText("https://example.com/",true)).toBeUndefined();
 });
 it("sanitizes HTML into the canonical inert subset the native law admits",()=>{
  const out=sanitizeEmbedHtml(document,`<P Title="a" dir=ltr onclick="x()">Hi &amp; <b>bold</b><script>alert(1)</script><img src=x onerror=y><a href="javascript:alert(1)">x</a><a href="https://example.com/">ok</a></P><style>p{}</style><!-- c -->`);
  expect(out?.html).toBe(`<p dir="ltr" title="a">Hi &amp; <b>bold</b><a>x</a><a href="https://example.com/">ok</a></p>`);
  expect(out!.removed).toBeGreaterThan(0);
  expect(sanitizeEmbedHtml(document,`<script>x</script>`)).toBeUndefined();
  expect(embedFieldsAdmitted({"embed-kind":"html",source:out!.html})).toBe(true);
  expect(embedFieldsAdmitted({"embed-kind":"html",source:"<P>x</P>"})).toBe(false);
 });
 it("mirrors the native value law",()=>{
  expect(embedFieldsAdmitted({"embed-kind":"video",provider:"youtube","provider-media":"video","provider-id":"dQw4w9WgXcQ",start:30,privacy:true})).toBe(true);
  expect(embedFieldsAdmitted({"embed-kind":"video",provider:"vimeo","provider-media":"video","provider-id":"1",privacy:true})).toBe(false);
  expect(embedFieldsAdmitted({"embed-kind":"video","asset-id":"clip","asset-generation":"g1","captions-asset-id":"vtt","captions-asset-generation":"g1","captions-language":"en"})).toBe(true);
  expect(embedFieldsAdmitted({"embed-kind":"video","asset-id":"clip","asset-generation":"g1","captions-asset-id":"vtt","captions-asset-generation":"g1"})).toBe(false);
  expect(embedFieldsAdmitted({"embed-kind":"iframe",url:"https://example.com/"})).toBe(false);
  expect(embedFieldsAdmitted({"embed-kind":"math",source:"x".repeat(8193)})).toBe(false);
  expect(embedFieldsAdmitted({"embed-kind":"mermaid",source:"graph TD\n A-->B"})).toBe(true);
 });
 it("renders inert placeholders unless the host opts in per kind",()=>{
  const video=node({"embed-kind":"video",provider:"youtube","provider-media":"video","provider-id":"dQw4w9WgXcQ",privacy:true,start:5});
  const inert=createEmbedElement(document,video,undefined);
  expect(inert.querySelector("iframe")).toBeNull();expect(inert.querySelector("a")?.getAttribute("href")).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5s");
  const live=createEmbedElement(document,video,{providers:["youtube"]}).querySelector("iframe")!;
  expect(live.src).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=5");
  expect(live.getAttribute("sandbox")).toBe("allow-scripts allow-same-origin allow-presentation allow-popups");
  expect(live.getAttribute("referrerpolicy")).toBe("strict-origin-when-cross-origin");
  expect(providerPlayerUrl({provider:"twitch","provider-media":"clip","provider-id":"Abc"},{providers:["twitch"]})).toBeUndefined();
  expect(providerPlayerUrl({provider:"twitch","provider-media":"clip","provider-id":"Abc"},{providers:["twitch"],twitchParents:["example.com"]})).toBe("https://clips.twitch.tv/embed?clip=Abc&parent=example.com");
  const frame=node({"embed-kind":"iframe",url:"https://maps.example/x",title:"Map"});
  expect(createEmbedElement(document,frame,{iframeOrigins:["https://other.example"]}).querySelector("iframe")).toBeNull();
  expect(createEmbedElement(document,frame,{iframeOrigins:["https://maps.example"]}).querySelector("iframe")?.title).toBe("Map");
  const math=node({"embed-kind":"math",source:"\\frac12"});
  expect(createEmbedElement(document,math,undefined).querySelector("code")?.textContent).toBe("\\frac12");
  const rendered=createEmbedElement(document,math,{math:(source,target)=>{target.textContent=`[${source}]`;}});
  expect(rendered.dataset["embedState"]).toBe("ready");expect(rendered.textContent).toContain("[\\frac12]");
  const failed=createEmbedElement(document,node({"embed-kind":"mermaid",source:"bad"}),{mermaid:()=>false});
  expect(failed.dataset["embedState"]).toBe("source");expect(failed.querySelector("pre")?.hidden).toBe(false);
  const html=node({"embed-kind":"html",source:"<p>Hi</p>"});
  expect(createEmbedElement(document,html,undefined).querySelector("p")).toBeNull();
  expect(createEmbedElement(document,html,{html:true}).querySelector(".breditor-embed-html")?.innerHTML).toBe("<p>Hi</p>");
  const audio=createEmbedElement(document,node({"embed-kind":"audio","asset-id":"song","asset-generation":"g1",title:"Song"}),{media:({asset})=>`https://cdn.example/${asset}`});
  expect(audio.querySelector("audio")?.getAttribute("src")).toBe("https://cdn.example/song");
  expect(createEmbedElement(document,node({"embed-kind":"audio","asset-id":"song","asset-generation":"g1"}),undefined).dataset["embedState"]).toBe("unresolved");
 });
});

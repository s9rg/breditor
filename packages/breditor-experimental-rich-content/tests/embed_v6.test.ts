// @vitest-environment jsdom
// Rich V6 embeds (docs/RICH_LANGUAGE_V6.md slice 12): provider URL recognition, the canonical HTML snippet
// sanitizer, the field value law mirrored from Rust and inert-by-default presentation.
import {describe,expect,it} from "vitest";
import {createEmbedElement,groupInlineMathRuns,requireRichEmbedHost,richEmbedSandbox,embedFieldsAdmitted,embedFieldsFromPastedText,embedFieldsFromUrl,providerPlayerUrl,providerUrl,recognizeProviderUrl,sanitizeEmbedHtml,richEmbedHtmlPolicy,richEmbedHtmlElements,richEmbedStyles,embedStyleProperties,type RichHtmlPolicy} from "../src/embed.js";
import {readFileSync} from "node:fs";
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
 it("takes the allowlist as a policy; the embed policy is the default and unchanged",()=>{
  const hostile=`<P Title="a" dir=ltr onclick="x()">Hi &amp; <b>bold</b><script>alert(1)</script><img src=x onerror=y><a href="javascript:alert(1)">x</a><a href="https://example.com/">ok</a></P><style>p{}</style><!-- c -->`;
  const expected=`<p dir="ltr" title="a">Hi &amp; <b>bold</b><a>x</a><a href="https://example.com/">ok</a></p>`;
  expect(sanitizeEmbedHtml(document,hostile)?.html).toBe(expected);
  expect(sanitizeEmbedHtml(document,hostile,richEmbedHtmlPolicy)?.html).toBe(expected);
  expect([...richEmbedHtmlPolicy.elements]).toEqual([...richEmbedHtmlElements]);
  expect([richEmbedHtmlPolicy.maxDepth,richEmbedHtmlPolicy.maxBytes,[...richEmbedHtmlPolicy.voidElements]]).toEqual([64,24*1024,["br","hr"]]);
  expect(Object.isFrozen(richEmbedHtmlPolicy)).toBe(true);
  // Another policy changes only its own lists; script and the other containers are still dropped with content.
  const policy:RichHtmlPolicy={elements:new Set(["section","img"]),voidElements:new Set(["img"]),attribute:(_e,a,v)=>a==="class"&&/^[a-z]+$/.test(v),maxDepth:2,maxBytes:64};
  expect(sanitizeEmbedHtml(document,`<section class="note" title="t" onclick="x"><p>a</p><img class="i" src="x"><script>y</script></section>`,policy)?.html).toBe(`<section class="note">a<img class="i"></section>`);
  expect(sanitizeEmbedHtml(document,`<section><section><section>deep</section></section></section>`,policy)?.html).toBe(`<section><section>deep</section></section>`);
  expect(sanitizeEmbedHtml(document,`<section>${"x".repeat(100)}</section>`,policy)).toBeUndefined();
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
 it("plays media from object, relative and network URLs and refuses script and data URLs",()=>{
  const clip=node({"embed-kind":"audio","asset-id":"clip","asset-generation":"g1"});
  const src=(url:string)=>createEmbedElement(document,clip,{media:()=>url}).querySelector("audio")?.getAttribute("src")??null;
  expect(src("blob:https://app.example/1234")).toBe("blob:https://app.example/1234");
  expect(src("/media/clip.mp3")).toBe("/media/clip.mp3");
  expect(src("https://cdn.example/clip.mp3")).toBe("https://cdn.example/clip.mp3");
  for(const bad of ["javascript:alert(1)","data:audio/mp3;base64,AAAA","file:///etc/passwd",""])expect(src(bad)).toBeNull();
 });
 it("groups inline math into one item per unit, splitting whole copies",()=>{
  const math={type:"breditor/inline-math",properties:{"breditor/math-source":"x^2"}};
  const runs=[{text:"a",formats:[]},{text:"x^",formats:[math]},{text:"2x^2",formats:[math,{type:"breditor/strong",properties:{}}]}];
  const items=groupInlineMathRuns(runs,(run,text,formats)=>({...run,text,formats}));
  expect(items.map(item=>item.kind==="run"?item.run.text:item.pieces.map(piece=>piece.text).join("|"))).toEqual(["a","x^|2","x^2"]);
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
 describe("security: allowlist sanitizing, sandboxing and no network at admission",()=>{
  const hostile=[
   `<script>alert(1)</script>`,`<p onclick="alert(1)" onmouseover=x>a</p>`,`<a href="javascript:alert(1)">a</a>`,`<a href=" JaVaScRiPt:alert(1)">a</a>`,
   `<a href="data:text/html,<script>x</script>">a</a>`,`<img src=x onerror=alert(1)>`,`<iframe src="https://evil.example/"></iframe>`,`<svg><script>x</script></svg>`,
   `<p style="background:url(https://evil.example/)">a</p>`,`<form action="https://evil.example/"><input></form>`,`<object data="x"></object>`,`<link rel=stylesheet href=x>`,
   `<math><mi xlink:href="javascript:x">a</mi></math>`,`<p class="x" id="y">a</p>`,`<template><script>x</script></template>`,`<noscript><img src=x></noscript>`,
  ];
  it("refuses every hostile snippet at admission and strips it when sanitizing",()=>{
   for(const source of hostile){
    expect(embedFieldsAdmitted({"embed-kind":"html",source}),source).toBe(false);
    const clean=sanitizeEmbedHtml(document,source)?.html??"";
    expect(clean,source).not.toMatch(/<(script|img|iframe|svg|math|form|input|object|link|style|template|noscript)\b|\son\w+=|javascript:|data:|style=|class=|id=/i);
   }
  });
  it("re-sanitizes a forged stored snippet on render",()=>{
   const forged=node({"embed-kind":"html",source:`<p onclick="alert(1)">a<script>alert(2)</script><a href="javascript:x">b</a></p>`});
   const body=createEmbedElement(document,forged,{html:true}).querySelector(".breditor-embed-html")!;
   expect(body.innerHTML).toBe(`<p>a<a tabindex="-1">b</a></p>`);
  });
  it("frames only allow-listed https sources, never the page's own origin, always sandboxed",()=>{
   const frame=(url:string,origins:string[])=>createEmbedElement(document,node({"embed-kind":"iframe",url,title:"t"}),{iframeOrigins:origins}).querySelector("iframe");
   expect(frame("https://maps.example/x",[])).toBeNull();
   expect(frame("http://maps.example/x",["https://maps.example"])).toBeNull();
   expect(frame("javascript:alert(1)",["https://maps.example"])).toBeNull();
   expect(frame("https://maps.example.evil.example/x",["https://maps.example"])).toBeNull();
   const self=new URL(window.location.href).origin;
   if(self.startsWith("https:"))expect(frame(`${self}/x`,[self])).toBeNull();
   expect(frame("https://maps.example/x",["https://maps.example"])?.getAttribute("sandbox")).toBe(richEmbedSandbox);
   expect(()=>createEmbedElement(document,node({"embed-kind":"iframe",url:"https://maps.example/x",title:"t"}),undefined)).not.toThrow();
   for(const bad of [{iframeOrigins:["http://maps.example"]},{iframeOrigins:["https://maps.example/path"]},{providers:["dailymotion"]},{twitchParents:["evil.example/x"]},{html:"yes"},{math:"x"}])
    expect(()=>requireRichEmbedHost(bad),JSON.stringify(bad)).toThrow(TypeError);
   const video=node({"embed-kind":"video",provider:"youtube","provider-media":"video","provider-id":"dQw4w9WgXcQ"});
   expect(createEmbedElement(document,video,{providers:["vimeo"]}).querySelector("iframe")).toBeNull();
   expect(createEmbedElement(document,video,{providers:["youtube"]}).querySelector("iframe")?.src.startsWith("https://www.youtube.com/embed/")).toBe(true);
  });
  it("never fetches while recognizing, admitting or sanitizing",()=>{
   const original=globalThis.fetch;let calls=0;globalThis.fetch=(()=>{calls++;return Promise.reject(new Error("no network"));}) as typeof fetch;
   try{
    recognizeProviderUrl("https://youtu.be/dQw4w9WgXcQ");embedFieldsFromUrl("https://example.com/");
    for(const source of hostile){sanitizeEmbedHtml(document,source);embedFieldsAdmitted({"embed-kind":"html",source});}
    expect(calls).toBe(0);
   }finally{globalThis.fetch=original;}
   // Sanitizing parses into an inert template: no element with a loadable source is ever created in the document.
   expect(document.querySelectorAll("img,script,iframe").length).toBe(0);
  });
 });
 it("lists exactly the Rust properties and elements",()=>{
  const rust=readFileSync(`${process.cwd()}/../../crates/breditor-core/src/rich_content/html_policy.rs`,"utf8");
  const list=(name:string)=>[...new RegExp(`pub const ${name}: &\\[&str\\] = &\\[([^\\]]*)\\]`).exec(rust)![1]!.matchAll(/"([^"]+)"/g)].map(m=>m[1]);
  expect([...embedStyleProperties].sort()).toEqual(list("EMBED_STYLE_PROPERTIES").sort());
  const elements=[.../elements: &\[([^\]]*)\]/.exec(rust)![1]!.matchAll(/"([^"]+)"/g)].map(m=>m[1]);
  expect([...richEmbedHtmlElements].sort()).toEqual(elements.sort());
 });
 it("layout extension: sanitizes buttons and styles, renders them inert and clipped",()=>{
  const out=sanitizeEmbedHtml(document,'<div STYLE="Display:Flex; position:fixed; gap:4px; background-color:url(x)"><button type="button" onclick="x()" formaction="https://e.example/">Go</button><button type="submit">Send</button></div>');
  expect(out).toEqual({html:'<div style="display:flex;gap:4px"><button type="button">Go</button>Send</div>',removed:4});
  const figure=createEmbedElement(document,node({"embed-kind":"html",source:out!.html}),{html:true});
  const button=figure.querySelector("button")!;
  expect(button.tabIndex).toBe(-1);expect(button.getAttribute("type")).toBe("button");expect(button.getAttribute("onclick")).toBeNull();
  expect(figure.querySelector("div div")?.getAttribute("style")).toBe("display:flex;gap:4px");
  expect(richEmbedStyles).toContain("-html{position:relative;overflow:hidden;contain:paint;isolation:isolate}");
 });
});

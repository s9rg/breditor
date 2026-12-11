// @vitest-environment jsdom
// Rich V6 slice 12b: host math / Mermaid renderer adapters, the embed control preview and open-on-activate.
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {createKatexMathRenderer,createMermaidDiagramRenderer} from "../src/embed_renderers.js";
import {embedControlDefinitions} from "../src/embed.js";
import {mountToolbarControl,type RichControlAttachPort} from "../src/toolbar_control_view.js";

afterEach(()=>{vi.useRealTimers();document.body.replaceChildren();});

describe("host math renderer",()=>{
 it("always passes trust false, throwOnError true and bounded expansion",()=>{
  const calls:Record<string,unknown>[]=[];
  const render=createKatexMathRenderer({renderToString:(source,options)=>{calls.push({...options});return `<span class="katex">${source}</span>`;}},{macros:{"\\RR":"\\mathbb{R}"}});
  const target=document.createElement("div");
  expect(render("x^2",target)).toBe(true);
  expect(target.querySelector(".katex")?.textContent).toBe("x^2");
  expect(target.dataset["embedRenderer"]).toBe("math");
  expect(calls[0]).toMatchObject({trust:false,throwOnError:true,displayMode:true,output:"htmlAndMathml",maxSize:20,maxExpand:500,macros:{"\\RR":"\\mathbb{R}"}});
 });
 it("keeps the source when the engine throws, and isolates macros between formulas",()=>{
  const seen:unknown[]=[];
  const render=createKatexMathRenderer({renderToString:(source,options)=>{const macros=options["macros"] as Record<string,string>;seen.push({...macros});macros["\\x"]="leak";if(source==="bad")throw Error("parse");return "ok";}});
  const target=document.createElement("div");target.textContent="bad";
  expect(render("bad",target)).toBe(false);expect(target.textContent).toBe("bad");
  render("good",target);expect(seen[1]).toEqual({});
 });
 it("rejects invalid engines, outputs and macros",()=>{
  expect(()=>createKatexMathRenderer({} as never)).toThrow(TypeError);
  expect(()=>createKatexMathRenderer({renderToString:()=>""},{output:"svg" as never})).toThrow(TypeError);
  expect(()=>createKatexMathRenderer({renderToString:()=>""},{macros:{"x":"y"}})).toThrow(TypeError);
 });
});

describe("host Mermaid renderer",()=>{
 const blobs:Blob[]=[],revoked:string[]=[];
 beforeEach(()=>{blobs.length=0;revoked.length=0;Object.assign(URL,{createObjectURL:(blob:Blob)=>{blobs.push(blob);return `blob:test/${blobs.length}`;},revokeObjectURL:(url:string)=>{revoked.push(url);}});});
 it("initializes with securityLevel strict and shows the SVG only as an image",async()=>{
  const configs:Record<string,unknown>[]=[];
  const render=createMermaidDiagramRenderer({initialize:config=>{configs.push(config);},render:async()=>({svg:'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><text>A</text></svg>'})});
  expect(configs).toEqual([expect.objectContaining({securityLevel:"strict",startOnLoad:false,htmlLabels:false})]);
  const figure=document.createElement("figure");figure.setAttribute("aria-label","Diagram: flow");const target=document.createElement("div");figure.append(target);
  expect(await render("graph TD; A-->B",target)).toBe(true);
  // No live SVG or script element ever enters the page: the markup is only an image URL.
  expect(target.querySelector("script,svg")).toBeNull();
  const image=target.querySelector("img")!;
  // A blob: object URL, which the documented CSP (img-src 'self' blob:) allows; revoked once loaded.
  expect(image.src).toBe("blob:test/1");expect(blobs[0]?.type).toBe("image/svg+xml");
  expect(image.alt).toBe("Diagram: flow");
  image.dispatchEvent(new Event("load"));expect(revoked).toEqual(["blob:test/1"]);
 });
 it("restores the source when the image cannot load",async()=>{
  const render=createMermaidDiagramRenderer({initialize:()=>{},render:async()=>({svg:"<svg></svg>"})});
  const target=document.createElement("div"),code=document.createElement("pre");code.textContent="graph TD";target.append(code);
  expect(await render("graph TD",target)).toBe(true);
  const image=target.querySelector("img")!;expect(image.alt).toBe("");
  image.dispatchEvent(new Event("error"));
  expect(target.firstChild).toBe(code);expect(target.dataset["embedRenderer"]).toBeUndefined();expect(revoked).toEqual(["blob:test/1"]);
 });
 it("keeps the source on an error or non-SVG output",async()=>{
  const failing=createMermaidDiagramRenderer({initialize:()=>{},render:async()=>{throw Error("syntax");}});
  const target=document.createElement("div");target.textContent="graph";
  expect(await failing("graph",target)).toBe(false);expect(target.textContent).toBe("graph");
  const html=createMermaidDiagramRenderer({initialize:()=>{},render:async()=>({svg:"<div onclick=x>no</div>"})});
  expect(await html("graph",target)).toBe(false);expect(target.querySelector("div")).toBeNull();
  expect(()=>createMermaidDiagramRenderer({initialize:()=>{},render:async()=>({svg:""})},{theme:"base" as never})).toThrow(TypeError);
 });
});

const mount=(id:string,embeds?:Parameters<typeof embedControlDefinitions>[0])=>{
 const definition=embedControlDefinitions(embeds).find(item=>item.id===id)!,toolbar=document.createElement("div");document.body.append(toolbar);
 const view=mountToolbarControl(toolbar,{id:definition.id,label:definition.label,fields:definition.fields,preview:definition.preview},{prefix:"rich",signal:new AbortController().signal,sync:()=>{},stamp:()=>"1",run:()=>{},attempt:work=>work(),focus:()=>{}});
 view.refresh({},true,"1");
 const preview=toolbar.querySelector<HTMLElement>("[data-rich-preview]")!,source=toolbar.querySelector<HTMLTextAreaElement|HTMLInputElement>("textarea,input")!;
 const type=(text:string)=>{source.value=text;source.dispatchEvent(new Event("input"));vi.advanceTimersByTime(200);};
 return {preview,type};
};

describe("embed control preview",()=>{
 it("renders a formula through the host renderer after a pause, in a polite live region",()=>{
  vi.useFakeTimers();
  const {preview,type}=mount("math",{embeds:{math:(source,target)=>{target.textContent=`rendered:${source}`;return true;}}});
  expect(preview.getAttribute("aria-live")).toBe("polite");
  type("a+b");
  expect(preview.textContent).toBe("rendered:a+b");
  type("");expect(preview.textContent).toBe("");
 });
 it("shows nothing for math without a host renderer, and clears a failed render",()=>{
  vi.useFakeTimers();
  expect(mount("math").preview).toBeDefined();
  const none=mount("math");none.type("x");expect(none.preview.textContent).toBe("");
  const failed=mount("math",{embeds:{math:(_source,target)=>{target.textContent="partial";return false;}}});failed.type("x");expect(failed.preview.textContent).toBe("");
 });
 it("previews the sanitized HTML snippet, never the raw markup",()=>{
  vi.useFakeTimers();
  const {preview,type}=mount("html-embed");
  type('<p onclick="x()">Hi <script>alert(1)</script><a href="javascript:x">l</a></p>');
  expect(preview.querySelector("script,[onclick]")).toBeNull();
  expect(preview.querySelector("a")?.hasAttribute("href")).toBe(false);
  expect(preview.textContent).toContain("Hi");
 });
 it("names the recognized media for a URL",()=>{
  vi.useFakeTimers();
  const {preview,type}=mount("media-embed");
  type("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42");
  expect(preview.querySelector("[data-embed-preview]")?.getAttribute("data-embed-preview")).toBe("video");
  expect(preview.textContent).toBe("YouTube · video · 42s");
  type("not a url");expect(preview.querySelector("[data-embed-preview]")?.getAttribute("data-embed-preview")).toBe("invalid");
 });
});

describe("embed control activation",()=>{
 const attach=(id:string)=>{
  const definition=embedControlDefinitions().find(item=>item.id===id)!,surface=document.createElement("div"),opened:string[]=[];
  surface.contentEditable="true";document.body.append(surface);
  const port:RichControlAttachPort={surface,button:document.createElement("button"),signal:new AbortController().signal,ui:undefined as never,run:()=>{},activate:()=>opened.push(id)};
  definition.attach(port);
  const embed=(kind:string,extra:Record<string,string>={})=>{const figure=document.createElement("figure");figure.className="breditor-embed";figure.dataset["richEmbed"]=kind;Object.assign(figure.dataset,extra);surface.append(figure);return figure;};
  return {surface,opened,embed};
 };
 it("opens the control of the embed's kind on double-click or Enter on the selected embed",()=>{
  const math=attach("math"),figure=math.embed("math");
  figure.dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));
  expect(math.opened).toEqual(["math"]);
  figure.toggleAttribute("data-node-selected",true);
  const enter=new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true});math.surface.dispatchEvent(enter);
  expect(math.opened).toEqual(["math","math"]);expect(enter.defaultPrevented).toBe(true);
 });
 it("ignores other kinds, a plain caret Enter and modified Enter",()=>{
  const math=attach("math"),other=math.embed("mermaid");
  other.dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));other.toggleAttribute("data-node-selected",true);
  math.surface.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}));
  const own=math.embed("math");own.toggleAttribute("data-node-selected",true);other.removeAttribute("data-node-selected");
  math.surface.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",shiftKey:true,bubbles:true}));
  expect(math.opened).toEqual([]);
 });
 it("Media embed opens for provider videos and iframes, not for asset media",()=>{
  const media=attach("media-embed");
  media.embed("video").dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));
  media.embed("audio").dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));
  expect(media.opened).toEqual([]);
  media.embed("video",{embedProvider:"youtube"}).dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));
  media.embed("iframe").dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));
  expect(media.opened).toEqual(["media-embed","media-embed"]);
 });
});

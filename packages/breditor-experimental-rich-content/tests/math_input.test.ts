// @vitest-environment jsdom
// Math input aids (docs/RICH_LANGUAGE_V6.md slice 12, owner decision 2026-12-11): chemistry notation, the host
// handwriting recognizer hook with its reference adapter and test stub, the ink-capture panel, and equation numbering.
import {describe,expect,it,vi} from "vitest";
import {chemistryBody,chemistryToLatex,expandChemistry} from "../src/chemistry.js";
import {checkedMathCandidates,createHandwritingTestStub,createHttpHandwritingRecognizer,inkJson,mountInkCapture,richInkLimits,type RichInk} from "../src/handwriting.js";
import {createEmbedElement,embedControlDefinitions,requireRichEmbedHost} from "../src/embed.js";
import {mountToolbarControl} from "../src/toolbar_control_view.js";
import type {ElementNode} from "../src/model.js";

const node=(fields:Record<string,unknown>):ElementNode=>({kind:"element",type:"breditor/embed",entityId:null,properties:{"breditor/block-id":"e",...Object.fromEntries(Object.entries(fields).map(([k,v])=>[`breditor/${k}`,v]))},children:[]} as unknown as ElementNode);
const model=(embed?:ElementNode)=>({view:{selection:embed?{kind:"node",block:"e"}:{kind:"text"}},nodes:new Map(embed?[["e",embed]]:[])}) as never;
const ink=(strokes:number):RichInk=>({width:100,height:50,strokes:Array.from({length:strokes},(_,i)=>[{x:i,y:1,t:i*10},{x:i+1,y:2,t:i*10+5}])});
const flush=()=>new Promise(resolve=>setTimeout(resolve,0));

describe("chemistry notation",()=>{
 it("translates the documented subset",()=>{
  expect(chemistryToLatex("H2O")).toBe("\\mathrm{H}_{2}\\mathrm{O}");
  expect(chemistryToLatex("2H2 + O2 -> 2H2O")).toBe("2\\mathrm{H}_{2} + \\mathrm{O}_{2} \\rightarrow 2\\mathrm{H}_{2}\\mathrm{O}");
  expect(chemistryToLatex("Ca(OH)2")).toBe("\\mathrm{Ca}(\\mathrm{O}\\mathrm{H})_{2}");
  expect(chemistryToLatex("K4[Fe(CN)6]")).toBe("\\mathrm{K}_{4}[\\mathrm{Fe}(\\mathrm{C}\\mathrm{N})_{6}]");
  expect(chemistryToLatex("Na+ Fe3+ SO4^2-")).toBe("\\mathrm{Na}^{+} \\mathrm{Fe}^{3+} \\mathrm{S}\\mathrm{O}_{4}^{2-}");
  expect(chemistryToLatex("NaCl(aq) <=> Na+(aq)")).toBe("\\mathrm{Na}\\mathrm{Cl}\\,(\\mathrm{aq}) \\rightleftharpoons \\mathrm{Na}^{+}\\,(\\mathrm{aq})");
  expect(chemistryToLatex("CuSO4*5H2O")).toBe("\\mathrm{Cu}\\mathrm{S}\\mathrm{O}_{4}\\cdot 5\\mathrm{H}_{2}\\mathrm{O}");
 });
 it("refuses anything outside the subset",()=>{
  for(const bad of ["","h2o","H2O)","(H2O","H\\alpha","H2O{x}","x".repeat(10),"H2 O(","^2-","H".repeat(1025)])expect(chemistryToLatex(bad),bad).toBeUndefined();
 });
 it("expands only lawful \\ce bodies and recognizes a whole chemistry source",()=>{
  expect(expandChemistry("E=mc^2")).toBe("E=mc^2");
  expect(expandChemistry("\\ce{H2O} + x")).toBe("{\\mathrm{H}_{2}\\mathrm{O}} + x");
  expect(expandChemistry("\\ce{h2o}")).toBe("\\ce{h2o}");
  expect(chemistryBody(" \\ce{H2O} ")).toBe("H2O");
  expect(chemistryBody("\\ce{H2O} + 1")).toBeUndefined();
 });
});

describe("handwriting hook",()=>{
 it("checks recognizer results",()=>{
  expect(checkedMathCandidates([{latex:"\\frac{1}{2}",confidence:0.9},{latex:"\\frac{1}{2}"},{latex:"1/2"}])).toEqual([{latex:"\\frac{1}{2}",confidence:0.9},{latex:"1/2"}]);
  expect(checkedMathCandidates(Array.from({length:20},(_,i)=>({latex:`x${i}`}))).length).toBe(richInkLimits.candidates);
  for(const bad of [null,"x",[{latex:" "}],[{latex:"a\rb"}],[{latex:"x",confidence:2}],[{latex:"x".repeat(8*1024+1)}],[7]])expect(()=>checkedMathCandidates(bad),JSON.stringify(bad)?.slice(0,30)).toThrow(TypeError);
 });
 it("the test stub answers by stroke count and honors abort",async()=>{
  const stub=createHandwritingTestStub({2:["\\frac{1}{2}","1/2"]},["x"]);
  expect(await stub(ink(2),{signal:new AbortController().signal})).toEqual([{latex:"\\frac{1}{2}"},{latex:"1/2"}]);
  expect(await stub(ink(5),{signal:new AbortController().signal})).toEqual([{latex:"x"}]);
  const aborted=new AbortController();aborted.abort();await expect(stub(ink(1),{signal:aborted.signal})).rejects.toBeDefined();
 });
 it("the reference adapter posts breditor/ink without credentials and checks the answer",async()=>{
  const fetch=vi.fn(async(_url:string,_init:RequestInit)=>new Response(JSON.stringify({candidates:[{latex:"\\frac{1}{2}",confidence:0.8}]}),{status:200}));
  const recognizer=createHttpHandwritingRecognizer({endpoint:"https://ink.example/recognize",headers:{authorization:"Bearer t"},fetch:fetch as never});
  expect(await recognizer(ink(2),{signal:new AbortController().signal})).toEqual([{latex:"\\frac{1}{2}",confidence:0.8}]);
  const [url,init]=fetch.mock.calls[0]!;
  expect(url).toBe("https://ink.example/recognize");
  expect(init).toMatchObject({method:"POST",credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",headers:{authorization:"Bearer t","content-type":"application/json"}});
  expect(JSON.parse(String(init.body))).toEqual({format:"breditor/ink",formatVersion:1,width:100,height:50,strokes:[[[0,1,0],[1,2,5]],[[1,1,10],[2,2,15]]]});
  expect(inkJson({width:1.234,height:1,strokes:[[{x:0.06,y:0,t:0.4}]]})).toBe('{"format":"breditor/ink","formatVersion":1,"width":1.2,"height":1,"strokes":[[[0.1,0,0]]]}');
  for(const endpoint of ["http://ink.example/","https://u:p@ink.example/","ftp://ink.example/","relative"])expect(()=>createHttpHandwritingRecognizer({endpoint}),endpoint).toThrow(TypeError);
  expect(()=>createHttpHandwritingRecognizer({endpoint:"http://localhost:8080/"})).not.toThrow();
  const failing=createHttpHandwritingRecognizer({endpoint:"https://ink.example/",fetch:(async()=>new Response("nope",{status:500})) as never});
  await expect(failing(ink(1),{signal:new AbortController().signal})).rejects.toThrow("500");
  const hostile=createHttpHandwritingRecognizer({endpoint:"https://ink.example/",fetch:(async()=>new Response(JSON.stringify({candidates:[{latex:"\0"}]}))) as never});
  await expect(hostile(ink(1),{signal:new AbortController().signal})).rejects.toThrow(TypeError);
 });
 it("the ink panel captures strokes, recognizes, and writes a chosen candidate for review",async()=>{
  const set=vi.fn(),run=new AbortController();
  const root=mountInkCapture(document.body,{signal:run.signal,set},createHandwritingTestStub({1:["\\frac{1}{2}","1/2"]}));
  const canvas=root.querySelector("canvas")!,status=root.querySelector("[data-ink-status]")!;
  const press=(action:string)=>root.querySelector<HTMLButtonElement>(`[data-ink-action="${action}"]`)!.click();
  press("recognize");expect(status.textContent).toBe("Write a formula first");
  const pointer=(type:string,x:number,y:number)=>canvas.dispatchEvent(Object.assign(new MouseEvent(type,{clientX:x,clientY:y,bubbles:true}),{pointerId:1}));
  pointer("pointerdown",5,5);pointer("pointermove",20,20);pointer("pointerup",20,20);
  press("recognize");expect(status.textContent).toBe("Recognizing…");
  await flush();
  const candidates=[...root.querySelectorAll<HTMLButtonElement>("[data-ink-candidate]")];
  expect(candidates.map(c=>c.dataset["inkCandidate"])).toEqual(["\\frac{1}{2}","1/2"]);
  candidates[1]!.click();expect(set).toHaveBeenCalledWith("source","1/2");expect(candidates[1]!.getAttribute("aria-pressed")).toBe("true");
  // A second stroke makes the list stale; undo restores the single-stroke ink.
  pointer("pointerdown",30,30);pointer("pointerup",30,30);expect(root.querySelectorAll("[data-ink-candidate]").length).toBe(0);
  press("undo");press("recognize");await flush();expect(root.querySelectorAll("[data-ink-candidate]").length).toBe(2);
  press("clear");expect(root.querySelectorAll("[data-ink-candidate]").length).toBe(0);
  run.abort();root.remove();
 });
 it("a failing recognizer reports failure and a closed panel ignores a late answer",async()=>{
  const run=new AbortController();let resolve!:(value:readonly {latex:string}[])=>void;
  const root=mountInkCapture(document.body,{signal:run.signal,set:()=>{}},(_ink,{signal})=>new Promise((ok,fail)=>{resolve=ok;signal.addEventListener("abort",()=>fail(signal.reason));}));
  const canvas=root.querySelector("canvas")!;
  canvas.dispatchEvent(new MouseEvent("pointerdown",{clientX:1,clientY:1}));canvas.dispatchEvent(new MouseEvent("pointerup"));
  root.querySelector<HTMLButtonElement>('[data-ink-action="recognize"]')!.click();
  run.abort();resolve([{latex:"x"}]);await flush();
  expect(root.querySelectorAll("[data-ink-candidate]").length).toBe(0);
  root.remove();
  const failing=mountInkCapture(document.body,{signal:new AbortController().signal,set:()=>{}},async()=>{throw new Error("model offline");});
  const c2=failing.querySelector("canvas")!;c2.dispatchEvent(new MouseEvent("pointerdown",{clientX:1,clientY:1}));c2.dispatchEvent(new MouseEvent("pointerup"));
  failing.querySelector<HTMLButtonElement>('[data-ink-action="recognize"]')!.click();await flush();
  expect(failing.querySelector("[data-ink-status]")!.textContent).toBe("Recognition failed");
  failing.remove();
 });
});

describe("Equation control",()=>{
 const equation=(embeds={})=>embedControlDefinitions({embeds}).find(d=>d.id==="math")!;
 it("stores chemistry as \\ce{…} and reads it back in chemistry mode",()=>{
  expect(equation().fields.map(f=>f.id)).toEqual(["source","mode","title"]);
  expect(equation().apply(model(),{source:"H2O",mode:"chemistry",title:""}).fields).toEqual({"embed-kind":"math",source:"\\ce{H2O}"});
  expect(equation().read(model(node({"embed-kind":"math",source:"\\ce{H2O}"})))).toEqual({kind:"uniform",values:{source:"H2O",mode:"chemistry",title:""}});
  expect(equation().read(model(node({"embed-kind":"math",source:"\\frac{1}{2}"})))).toEqual({kind:"uniform",values:{source:"\\frac{1}{2}",mode:"latex",title:""}});
  for(const bad of ["h2o","H2O}","\\frac"])expect(()=>equation().apply(model(),{source:bad,mode:"chemistry",title:""}),bad).toThrow(TypeError);
  expect(equation().apply(model(),{source:"\\frac{1}{2}",mode:"latex",title:""}).fields).toEqual({"embed-kind":"math",source:"\\frac{1}{2}"});
 });
 it("previews and renders chemistry through the host renderer as plain LaTeX",()=>{
  const seen:string[]=[];const math=(source:string,target:HTMLElement)=>{seen.push(source);target.textContent=source;return true;};
  const target=document.createElement("div");equation({math}).preview({source:"H2O",mode:"chemistry"},target);
  createEmbedElement(document,node({"embed-kind":"math",source:"\\ce{H2O}"}),{math});
  expect(seen).toEqual(["{\\mathrm{H}_{2}\\mathrm{O}}","{\\mathrm{H}_{2}\\mathrm{O}}"]);
 });
 it("offers the ink panel only with a host recognizer, and validates the host options",()=>{
  expect(equation().assist).toBeUndefined();
  expect(equation({handwriting:createHandwritingTestStub({})}).assist).toBeTypeOf("function");
  expect(()=>requireRichEmbedHost({handwriting:"model.onnx"})).toThrow(TypeError);
  expect(()=>requireRichEmbedHost({equationNumbers:"yes"})).toThrow(TypeError);
 });
 it("the toolbar form mounts the ink panel on open, fills the source for review, and removes it on close",async()=>{
  const toolbar=document.createElement("div");document.body.append(toolbar);
  const definition=equation({handwriting:createHandwritingTestStub({1:["\\frac{1}{2}"]})}),signal=new AbortController();
  const ran:Record<string,string>[]=[];
  mountToolbarControl(toolbar,{id:definition.id,label:definition.label,fields:definition.fields,assist:definition.assist!},{prefix:"rich",signal:signal.signal,sync:()=>{},run:(_v,values)=>{ran.push({...values!});},attempt:work=>work(),focus:()=>{},stamp:()=>""} as never).refresh({} as never,true,"");
  const details=toolbar.querySelector("details")!;details.open=true;details.dispatchEvent(new Event("toggle"));
  const panel=toolbar.querySelector("[data-ink-capture]")!;expect(panel).not.toBeNull();
  const canvas=panel.querySelector("canvas")!;canvas.dispatchEvent(new MouseEvent("pointerdown",{clientX:2,clientY:2}));canvas.dispatchEvent(new MouseEvent("pointerup"));
  panel.querySelector<HTMLButtonElement>('[data-ink-action="recognize"]')!.click();await flush();
  panel.querySelector<HTMLButtonElement>("[data-ink-candidate]")!.click();
  const source=toolbar.querySelector<HTMLTextAreaElement>('[data-rich-field="math-source"]')!;
  expect(source.value).toBe("\\frac{1}{2}");
  // The author corrects one symbol before applying.
  source.value="\\frac{1}{3}";source.dispatchEvent(new Event("input"));
  toolbar.querySelector<HTMLButtonElement>('[data-rich-action="math"]')!.click();
  expect(ran).toEqual([{source:"\\frac{1}{3}",mode:"",title:""}]);
  details.open=false;details.dispatchEvent(new Event("toggle"));
  expect(toolbar.querySelector("[data-ink-capture]")).toBeNull();
  signal.abort();toolbar.remove();
 });
});

describe("equation numbering (live)",()=>{
 it("marks numbered equations with a counter label only when the host enables it",()=>{
  const numbered=createEmbedElement(document,node({"embed-kind":"math",source:"x"}),{equationNumbers:true});
  expect(numbered.dataset["equationNumbered"]).toBe("");
  expect(numbered.querySelector(".breditor-equation-number")?.getAttribute("aria-hidden")).toBe("true");
  expect(createEmbedElement(document,node({"embed-kind":"math",source:"x"}),{}).dataset["equationNumbered"]).toBeUndefined();
  expect(createEmbedElement(document,node({"embed-kind":"mermaid",source:"graph TD"}),{equationNumbers:true}).dataset["equationNumbered"]).toBeUndefined();
 });
});

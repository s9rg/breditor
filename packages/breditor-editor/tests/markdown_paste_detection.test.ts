import {describe,it,expect,vi} from "vitest";
import {detectMarkdownPaste,markdownPasteDetectorV1} from "../../breditor-experimental-rich-content/src/markdown_paste_detection.js";
import {readClipboardInput,RICH_CLIPBOARD_MIME,type RichClipboardInterchange} from "../../breditor-experimental-rich-content/src/clipboard_interchange.js";
import {requireMarkdownPaste,isPastePlainChord,MarkdownPasteSession,type RichMarkdownPasteEvent} from "../../breditor-experimental-rich-content/src/markdown_paste.js";
import {defaultRichUi} from "../../breditor-experimental-rich-content/src/ui_locale.js";
import corpusJson from "./fixtures/markdown-paste-corpus.json";

interface Sample {readonly id:string;readonly text:string;readonly signals?:readonly string[];readonly veto?:string}
const corpus=corpusJson as {detector:string;positive:Sample[];negative:Sample[]};
const transfer={format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:"flow",structuredJson:'{"kind":"flow"}',plainText:"native text"} as const;
function adapter(ok=true):RichClipboardInterchange{return{importHtml:vi.fn(()=>({ok:true,value:transfer,losses:[]})),importMarkdown:vi.fn(()=>ok?{ok:true,value:transfer,losses:[]}:{ok:false,error:"budget",losses:[]}),exportHtml:vi.fn(),exportMarkdown:vi.fn()} as unknown as RichClipboardInterchange;}
function data(values:Record<string,string>):DataTransfer{const map=new Map(Object.entries(values));return{get types(){return [...map.keys()];},getData:vi.fn((type:string)=>map.get(type)??""),setData:vi.fn()} as unknown as DataTransfer;}

describe("markdown-paste-detect-v1 corpus",()=>{
 it("is the documented detector version",()=>{expect(corpus.detector).toBe(markdownPasteDetectorV1);});
 for(const sample of corpus.positive)it(`detects ${sample.id}`,()=>{
  const result=detectMarkdownPaste(sample.text);
  expect(result.markdown,JSON.stringify(result)).toBe(true);
  expect(result.score).toBeGreaterThanOrEqual(4);
  expect([...result.signals].sort()).toEqual([...sample.signals!].sort());
 });
 for(const sample of corpus.negative)it(`keeps ${sample.id} literal`,()=>{
  const result=detectMarkdownPaste(sample.text);
  expect(result.markdown,JSON.stringify(result)).toBe(false);
  if(sample.veto)expect(result.veto).toBe(sample.veto);
 });
});

describe("detector contract",()=>{
 it("is deterministic and returns frozen results",()=>{
  const text=corpus.positive[1]!.text,a=detectMarkdownPaste(text),b=detectMarkdownPaste(text);
  expect(a).toEqual(b);expect(Object.isFrozen(a)).toBe(true);expect(Object.isFrozen(a.signals)).toBe(true);
 });
 it("vetoes oversized input before scanning",()=>{
  expect(detectMarkdownPaste(`# Big\n\n${"- item\n".repeat(40000)}`)).toMatchObject({markdown:false,veto:"too-large"});
 });
 it("vetoes code-like bodies even with Markdown-looking lines",()=>{
  expect(detectMarkdownPaste("# Setup\n\nimport os\nimport sys\nfrom x import y\n- a\n- b")).toMatchObject({markdown:false,veto:"code"});
 });
 it("masks fenced content from other signals",()=>{
  const result=detectMarkdownPaste("```\n# not a heading\n- not\n- a list\n```\nplain");
  expect(result.signals).toEqual(["fence"]);expect(result.markdown).toBe(false);
 });
 it("needs two kinds unless the only kind is a table or task list",()=>{
  expect(detectMarkdownPaste("# One\n\n# Two\n\n# Three").markdown).toBe(false);
  expect(detectMarkdownPaste("- a\n- b\n\n- c\n- d").markdown).toBe(false);
  expect(detectMarkdownPaste("a | b\n--- | ---").markdown).toBe(true);
 });
 it("refuses a non-string",()=>{expect(()=>detectMarkdownPaste(1 as never)).toThrow(TypeError);});
});

describe("opt-in text/plain routing",()=>{
 const markdown="## Release notes\n\n- First item\n- Second item";
 it("stays literal by default and without the option",()=>{
  const a=adapter();
  expect(readClipboardInput(data({"text/plain":markdown}),a,false)).toEqual({fragment:"",plain:markdown,formats:[]});
  expect(readClipboardInput(data({"text/plain":markdown}),a,false,"default")).toEqual({fragment:"",plain:markdown,formats:[]});
  expect(a.importMarkdown).not.toHaveBeenCalled();
 });
 it("converts detected plain-only text through the explicit Markdown import",()=>{
  const a=adapter(),input=readClipboardInput(data({"text/plain":markdown}),a,false,"detect");
  expect(a.importMarkdown).toHaveBeenCalledWith(markdown,{kind:"auto"});
  expect(input.fragment).toBe(transfer.structuredJson);expect(input.formats).toEqual([{kind:"markdown",losses:[]}]);
  expect(input.markdownPaste).toMatchObject({plain:markdown,detection:{markdown:true,signals:["heading","bullet-list"]}});
 });
 it("applies only when there is no HTML, Markdown or private flavor",()=>{
  for(const extra of [{"text/html":"<p>x</p>"},{"text/markdown":"# x"},{[RICH_CLIPBOARD_MIME]:"native"}]){
   const a=adapter(),input=readClipboardInput(data({...extra,"text/plain":markdown}),a,false,"detect");
   expect(input.markdownPaste).toBeUndefined();
  }
 });
 it("keeps undetected text, grid targets and rejected imports literal",()=>{
  const a=adapter();
  expect(readClipboardInput(data({"text/plain":"just prose\nmore prose"}),a,false,"detect")).toEqual({fragment:"",plain:"just prose\nmore prose",formats:[]});
  expect(a.importMarkdown).not.toHaveBeenCalled();
  expect(readClipboardInput(data({"text/plain":markdown}),a,true,"detect").plain).toBe(markdown);
  expect(a.importMarkdown).not.toHaveBeenCalled();
  const rejecting=adapter(false);
  expect(readClipboardInput(data({"text/plain":markdown}),rejecting,false,"detect")).toEqual({fragment:"",plain:markdown,formats:[]});
 });
 it("pastes only text/plain for the one-shot literal escape",()=>{
  const a=adapter(),input=readClipboardInput(data({[RICH_CLIPBOARD_MIME]:"native","text/html":"<b>x</b>","text/plain":markdown}),a,false,"literal");
  expect(input).toEqual({fragment:"",plain:markdown,formats:[]});expect(a.importHtml).not.toHaveBeenCalled();expect(a.importMarkdown).not.toHaveBeenCalled();
 });
 it("requires the explicit interchange port to enable detection",()=>{
  expect(requireMarkdownPaste(undefined,undefined)).toBe(false);expect(requireMarkdownPaste("literal",undefined)).toBe(false);
  expect(()=>requireMarkdownPaste("detect",undefined)).toThrow(/clipboardInterchange/);
  expect(requireMarkdownPaste("detect",adapter())).toBe(true);
  expect(()=>requireMarkdownPaste("markdown" as never,adapter())).toThrow(TypeError);
 });
 it("recognizes only the primary+Shift+V chord as the plain-text escape",()=>{
  const key=(init:Partial<KeyboardEvent>)=>({key:"V",code:"KeyV",ctrlKey:false,metaKey:false,shiftKey:true,altKey:false,...init}) as KeyboardEvent;
  // Non-Latin layouts report another key for the physical V key.
  expect(isPastePlainChord(key({ctrlKey:true,key:"\u041c"}))).toBe(true);expect(isPastePlainChord(key({ctrlKey:true,key:"x",code:"KeyX"}))).toBe(false);
  expect(isPastePlainChord(key({ctrlKey:true}))).toBe(true);expect(isPastePlainChord(key({metaKey:true,key:"v"}))).toBe(true);
  expect(isPastePlainChord(key({}))).toBe(false);expect(isPastePlainChord(key({ctrlKey:true,shiftKey:false,key:"v"}))).toBe(false);
  expect(isPastePlainChord(key({ctrlKey:true,altKey:true}))).toBe(false);
 });
});

describe("detector cost",()=>{
 // Each input is near the 256 KiB cap; a backtracking pattern takes seconds to minutes here.
 const N=250_000,budget=500;
 const cases:[string,string][]=[
  ["delimiter row with a long space run","a | b\n---"+" ".repeat(N)+"x|"],
  ["delimiter row with long pipe-space runs","a | b\n"+"--- | ".repeat(N/6)+"x"],
  ["unclosed emphasis","x\n *"+"a".repeat(N)],
  ["unclosed strong","x\n **"+"a ".repeat(N/2)],
  ["unclosed strike","x\n ~~"+"a ".repeat(N/2)],
  ["unclosed brackets","x\n"+"[".repeat(N)],
  ["unclosed link targets","x\n"+"[a](".repeat(N/4)],
  ["trailing semicolon spaces","x\n"+";".repeat(10)+" ".repeat(N)+"x"],
  ["many lines at the scan cap",("a | b\n---"+" ".repeat(4000)+"x|\n").repeat(60)],
  ["many unclosed emphasis lines at the scan cap",(" *"+"a".repeat(4090)+"\n").repeat(60)],
 ];
 for(const [name,text] of cases)it(`stays linear for ${name}`,()=>{
  expect(text.length).toBeLessThanOrEqual(256*1024);
  const start=performance.now();const result=detectMarkdownPaste(text);const elapsed=performance.now()-start;
  expect(result.markdown).toBe(false);expect(elapsed,`${elapsed.toFixed(1)} ms`).toBeLessThan(budget);
 });
 it("still recognizes a table whose delimiter row has trailing spaces",()=>{
  expect(detectMarkdownPaste("| a | b |\n| --- | :---: |   \n| 1 | 2 |").signals).toContain("table");
 });
});

describe("detected import failures",()=>{
 const markdown="## Release notes\n\n- First item\n- Second item";
 const failures:[string,()=>unknown][]=[
  ["throws",()=>{throw Error("adapter bug");}],
  ["returns undefined",()=>undefined],
  ["returns an invalid transfer",()=>({ok:true,value:{format:"other"},losses:[]})],
  ["returns invalid losses",()=>({ok:true,value:transfer,losses:[{code:"raw source",count:1,effect:"loss"}]})],
 ];
 for(const [name,importMarkdown] of failures)it(`stays literal when importMarkdown ${name}`,()=>{
  const a={importHtml:vi.fn(),importMarkdown:vi.fn(importMarkdown),exportHtml:vi.fn(),exportMarkdown:vi.fn()} as unknown as RichClipboardInterchange;
  expect(readClipboardInput(data({"text/plain":markdown}),a,false,"detect")).toEqual({fragment:"",plain:markdown,formats:[]});
  expect(a.importMarkdown).toHaveBeenCalledTimes(1);
 });
});

describe("markdown paste session",()=>{
 const chord=(init:KeyboardEventInit={})=>new KeyboardEvent("keydown",{key:"V",code:"KeyV",ctrlKey:true,shiftKey:true,...init});
 function session(notice=true,onEvent?:(event:RichMarkdownPasteEvent)=>void){
  const root=document.createElement("div"),anchor=document.createElement("div");root.append(anchor);document.body.append(root);
  const abort=new AbortController(),errors:unknown[]=[];
  const value=new MarkdownPasteSession(true,{ui:defaultRichUi,anchor,notice,onEvent,report:error=>errors.push(error),signal:abort.signal});
  value.mount();
  return {value,root,abort,errors};
 }
 function clipboard(text="plain"){const readText=vi.fn(()=>Promise.resolve(text));Object.defineProperty(navigator,"clipboard",{value:{readText},configurable:true});return readText;}
 const plain="# A\n\n- b\n- c",input={fragment:"{}",plain:"",formats:[],markdownPaste:{plain,detection:detectMarkdownPaste(plain)}};
 it("reads the clipboard from the key press when no paste event consumed the escape",async()=>{
  vi.useFakeTimers();try{
   const readText=clipboard("literal text"),{value,abort}=session(),paste=vi.fn();
   value.keydown(chord(),paste);expect(readText).not.toHaveBeenCalled();
   await vi.runAllTimersAsync();expect(readText).toHaveBeenCalledTimes(1);expect(paste).toHaveBeenCalledWith("literal text");
   // The escape did not outlive the fallback: a later ordinary (menu) paste detects.
   expect(value.mode()).toBe("detect");abort.abort();
  }finally{vi.useRealTimers();}
 });
 it("lets a delivered paste event consume the escape without a clipboard read",async()=>{
  vi.useFakeTimers();try{
   const readText=clipboard(),{value,abort}=session(),paste=vi.fn();
   value.keydown(chord(),paste);expect(value.mode()).toBe("literal");
   await vi.runAllTimersAsync();expect(readText).not.toHaveBeenCalled();expect(paste).not.toHaveBeenCalled();expect(value.mode()).toBe("detect");abort.abort();
  }finally{vi.useRealTimers();}
 });
 it("disarms on another key, a released modifier or blur, and matches KeyV on other layouts",async()=>{
  vi.useFakeTimers();try{
   const readText=clipboard(),{value,abort}=session(),paste=vi.fn();
   value.keydown(chord(),paste);value.keydown(new KeyboardEvent("keydown",{key:"a"}),paste);expect(value.mode()).toBe("detect");
   value.keydown(chord(),paste);value.keydown(new KeyboardEvent("keydown",{key:"Shift",shiftKey:true}),paste);expect(value.mode()).toBe("literal");
   value.keydown(chord(),paste);value.keyup(new KeyboardEvent("keyup",{key:"Meta"}));expect(value.mode()).toBe("detect");
   value.keydown(chord(),paste);value.blur();expect(value.mode()).toBe("detect");
   value.keydown(chord({key:"М"}),paste);expect(value.mode()).toBe("literal");
   await vi.runAllTimersAsync();expect(readText).not.toHaveBeenCalled();abort.abort();
  }finally{vi.useRealTimers();}
 });
 it("creates an empty status live region at mount and fills it on show",()=>{
  const {value,root,abort}=session(),notice=root.querySelector(".breditor-markdown-paste-notice")!;
  expect(notice.getAttribute("role")).toBe("status");expect(notice.childNodes.length).toBe(0);
  value.accepted(input,"1","2",true,()=>true);
  expect(notice.textContent).toContain(defaultRichUi.text("markdownPasteNotice"));expect(notice.querySelector("button")?.textContent).toBe(defaultRichUi.text("markdownPasteUndo"));
  expect(root.querySelectorAll(".breditor-markdown-paste-notice").length).toBe(1);
  value.sync("3");expect(notice.childNodes.length).toBe(0);
  abort.abort();expect(notice.isConnected).toBe(false);
 });
 it("refuses undoToPlainText inside onMarkdownPaste and allows it afterwards",()=>{
  const undo=vi.fn(()=>true),inside:boolean[]=[];let event:RichMarkdownPasteEvent|undefined;
  const {value,abort}=session(false,e=>{event=e;inside.push(e.undoToPlainText());});
  value.accepted(input,"1","2",true,undo);
  expect(inside).toEqual([false]);expect(undo).not.toHaveBeenCalled();
  expect(event!.undoToPlainText()).toBe(true);expect(undo).toHaveBeenCalledWith("2",plain);expect(event!.undoToPlainText()).toBe(false);abort.abort();
 });
});

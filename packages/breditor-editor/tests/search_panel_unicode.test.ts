// @vitest-environment jsdom
import {afterEach,describe,expect,it,vi} from "vitest";
import {mountRichSearchPanel} from "../../breditor-experimental-rich-content/src/search_panel.js";
import type {RichSearchQuery} from "../../breditor-experimental-rich-content/src/core.js";

const settle=async()=>{for(let n=0;n<20;n++)await Promise.resolve();};
function host(protectedCount?:string){
 const surface=document.createElement("div"),root=document.createElement("div");document.body.append(surface,root);
 const queries:RichSearchQuery[]=[];
 const results={metadata:()=>({count:protectedCount===undefined?"0":"3"}),navigate:()=>null,dispose:vi.fn(),...(protectedCount===undefined?{}:{protectedCount:()=>protectedCount})};
 const value={surface,searchState:()=>({revision:"1",closed:false,busy:false,composing:false,available:true,readOnly:false,canReplace:true}),subscribeSearch:()=>()=>{},
  findText:(query:RichSearchQuery)=>{queries.push(JSON.parse(JSON.stringify(query)) as RichSearchQuery);return results;},
  checkSearchResults:()=>{},selectSearchMatch:async()=>{},replaceSearchOne:async()=>{},replaceSearchAll:async()=>{},focus:()=>{}};
 return {root,value,queries};
}
afterEach(()=>{document.body.replaceChildren();});

describe("search panel Unicode equivalence",()=>{
 it("submits canonical equivalence for literal queries only",async()=>{
  const {root,value,queries}=host();
  const panel=mountRichSearchPanel(root,value as never,{initialQuery:{pattern:"café",mode:"literal",caseSensitive:false,wholeWords:false,unicode:"canonical"},decorations:false,debounceMs:0});
  await settle();
  expect(queries.at(-1)).toEqual({pattern:"café",mode:"literal",caseSensitive:false,wholeWords:false,unicode:"canonical"});
  const regex=root.querySelector<HTMLInputElement>('[data-search-field="regex"]')!;regex.checked=true;regex.dispatchEvent(new Event("change",{bubbles:true}));
  await settle();
  expect(queries.at(-1)).toEqual({pattern:"café",mode:"regex",caseSensitive:false,wholeWords:false});
  panel.dispose();
 });
 it("keeps exact matching by default and rejects unknown policies",async()=>{
  const {root,value,queries}=host();
  const panel=mountRichSearchPanel(root,value as never,{initialQuery:{pattern:"a",mode:"literal",caseSensitive:true,wholeWords:false},decorations:false,debounceMs:0});
  await settle();
  expect(queries.at(-1)).toEqual({pattern:"a",mode:"literal",caseSensitive:true,wholeWords:false});
  panel.dispose();
  const other=host();
  expect(()=>mountRichSearchPanel(other.root,other.value as never,{initialQuery:{pattern:"a",mode:"literal",caseSensitive:true,wholeWords:false,unicode:"nfkc" as never},decorations:false})).toThrow(TypeError);
 });
 it("offers a labelled equivalence toggle that is disabled, but kept, while Regular expression is checked",async()=>{
  const {root,value,queries}=host();
  const panel=mountRichSearchPanel(root,value as never,{initialQuery:{pattern:"café",mode:"literal",caseSensitive:false,wholeWords:false},decorations:false,debounceMs:0});
  await settle();
  const toggle=root.querySelector<HTMLInputElement>('[data-search-field="canonical"]')!;
  expect(toggle.type).toBe("checkbox");expect(toggle.closest("label")?.textContent).toBe("Match equivalent characters");expect(toggle.checked).toBe(false);
  toggle.checked=true;toggle.dispatchEvent(new Event("change",{bubbles:true}));await settle();
  expect(queries.at(-1)).toEqual({pattern:"café",mode:"literal",caseSensitive:false,wholeWords:false,unicode:"canonical"});
  expect(panel.state().query.unicode).toBe("canonical");
  const regex=root.querySelector<HTMLInputElement>('[data-search-field="regex"]')!;regex.checked=true;regex.dispatchEvent(new Event("change",{bubbles:true}));await settle();
  expect(toggle.disabled).toBe(true);expect(toggle.checked).toBe(true);
  expect(queries.at(-1)).toEqual({pattern:"café",mode:"regex",caseSensitive:false,wholeWords:false});
  regex.checked=false;regex.dispatchEvent(new Event("change",{bubbles:true}));await settle();
  expect(toggle.disabled).toBe(false);expect(queries.at(-1)?.unicode).toBe("canonical");
  panel.dispose();
 });
 it("disables Replace All and says why while results include protected matches",async()=>{
  const mixed=host("1");
  const panel=mountRichSearchPanel(mixed.root,mixed.value as never,{initialQuery:{pattern:"note",mode:"literal",caseSensitive:false,wholeWords:false},decorations:false,debounceMs:0});
  await settle();
  const all=mixed.root.querySelector<HTMLButtonElement>('[data-search-action="replaceAll"]')!,one=mixed.root.querySelector<HTMLButtonElement>('[data-search-action="replaceOne"]')!;
  expect(all.disabled).toBe(true);expect(one.disabled).toBe(false);
  expect(mixed.root.querySelector("[data-search-status]")?.textContent).toBe("3 matches · Protected matches: 1; Replace All unavailable");
  panel.dispose();
  const clean=host("0");
  const other=mountRichSearchPanel(clean.root,clean.value as never,{initialQuery:{pattern:"note",mode:"literal",caseSensitive:false,wholeWords:false},decorations:false,debounceMs:0});
  await settle();
  expect(clean.root.querySelector<HTMLButtonElement>('[data-search-action="replaceAll"]')!.disabled).toBe(false);
  other.dispose();
 });
 it("clears results when the protected count cannot be read, so Replace All never runs on uncounted results",async()=>{
  const {root,value}=host();const dispose=vi.fn(),errors:unknown[]=[];
  value.findText=(()=>({metadata:()=>({count:"2"}),navigate:()=>null,dispose,protectedCount:()=>{throw Error("disposed");}})) as never;
  const panel=mountRichSearchPanel(root,value as never,{initialQuery:{pattern:"note",mode:"literal",caseSensitive:false,wholeWords:false},decorations:false,debounceMs:0,onError:error=>errors.push(error)});
  await settle();
  expect(dispose).toHaveBeenCalled();expect(panel.state().count).toBe("0");expect(errors).toHaveLength(1);
  expect(root.querySelector<HTMLButtonElement>('[data-search-action="replaceAll"]')!.disabled).toBe(true);
  panel.dispose();
 });
});

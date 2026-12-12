import {test,expect} from "@playwright/test";
import {mountAtoms,focusAt,press,caret,blocks,errors} from "./atom-caret-support.mjs";
// Arrow keys next to an atom in a block that mixes both directions (docs/RICH_FLOW_NAVIGATION.md, "Arrow keys and
// atoms"): the logical edge of such a block is not its visual edge, so the key is deferred and routed only when the
// native visual move stalls or leaves the block. Whatever an engine's caret movement style, walking the block with
// one arrow key must select the atom before reaching the text beyond it, and never skip it.
const walk=async(page,key,limit=24)=>{const seen=[];for(let i=0;i<limit;i++){const [now]=await press(page,[key]);seen.push(now);if(now.startsWith("node:")||now.startsWith("b:")||now.startsWith("a2:"))break;}return seen;};
for(const [label,text,dir] of [["LTR block with a Hebrew run","abc שלום",""],["RTL document with a Latin run","שלום abc","rtl"]]){
 test(`${label}: the forward arrow walk reaches the rule, then the text after it`,async({page})=>{
  await mountAtoms(page,[`p:a:${text}`,"rule:x","p:b:After"],null,{rtl:dir==="rtl"});const before=await blocks(page);
  const forward=dir?"ArrowLeft":"ArrowRight";
  await focusAt(page,caret("a",0));
  const seen=await walk(page,forward);
  expect(seen.at(-1),JSON.stringify(seen)).toBe("node:x");
  expect(seen.some(step=>step.startsWith("b:"))).toBe(false);
  expect(await press(page,[forward])).toEqual(["b:0"]);
  // Back: the backward walk from b reaches the rule, then block a.
  const backward=dir?"ArrowRight":"ArrowLeft";
  expect(await press(page,[backward])).toEqual(["node:x"]);
  const [back]=await press(page,[backward]);expect(back.startsWith("a:")).toBe(true);
  expect(await blocks(page)).toEqual(before);
  expect(await errors(page)).toEqual([]);
 });
}

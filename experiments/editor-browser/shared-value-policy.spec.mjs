// Installed SDK: the opt-in standard inline value policy (docs/FONT_AND_COLOR_POLICY.md) on a durable shared
// editor over the real collaboration Wasm. The JSDOM tests use a recording raw owner; this spec checks what the
// real core stores, that remote edits are never filtered, exact Undo/Redo and an exact durable reopen.
import {test,expect} from "@playwright/test";
import {readFileSync} from "node:fs";
import {dirname,resolve} from "node:path";
import {fileURLToPath} from "node:url";

const narrow=JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)),"../../crates/breditor-core/tests/fixtures/standard-inline-value-policy-v1.json"),"utf8")).policies.narrow;

test("shared value policy clamps and refuses local values, never filters peers, and reopens exactly",async({page})=>{
 await page.goto("/shared-session.html");await expect(page.locator("#ready")).toHaveText("Ready",{timeout:30_000});
 const result=await page.evaluate(async narrow=>{
  const t=window.durableSdk,host=document.querySelector("#a"),peerHost=document.querySelector("#b"),notices=[];
  const size=v=>({type:"breditor-inline/text-size",properties:{"breditor-inline/pixels":v}});
  const highlight=v=>({type:"breditor-inline/background-color",properties:{"breditor-inline/rgb24":v}});
  const setFormat=(block,offset,length,format)=>({commands:[{kind:"set_format",data:{block,offset,length,format,enabled:true}}]});
  const runs=editor=>JSON.parse(editor.core.documentJson()).root.children.map(b=>b.children.map(r=>[r.text,r.formats.map(f=>[f.type.split("/")[1],Object.values(f.properties)[0]])]));
  await Promise.all([t.a.close(),t.b.close()]);
  const options={host,database:"shared-value-policy",room:"policy-room",writer:"101",history:"explicit",
   initial:{kind:"empty",blockId:"p"},valuePolicy:narrow,onValuePolicy:n=>notices.push(n),onError:e=>t.errors.push(String(e))};
  const source=await t.openSharedEditor(options);
  source.select(t.range("p",0));source.core.type("abcxyz");
  const peer=await t.openSharedEditor({host:peerHost,database:"shared-value-policy-peer",room:"policy-room",writer:"202",history:"explicit",
   initial:{kind:"frame",frame:source.core.updateFrame()},onError:e=>t.errors.push(String(e))});
  // Local API: a new size is clamped by the policy before the real core applies it.
  source.execute(setFormat("p",3,3,size(1e9)));
  const clamped=runs(source),clampNotice=notices.at(-1);
  // A new highlight outside the reject palette is refused and nothing is dispatched.
  const before=source.core.documentJson();let refused=null;
  try{source.execute(setFormat("p",0,3,highlight(0xffff00)));}catch(error){refused={kind:error.kind,name:error.name};}
  const unchanged=source.core.documentJson()===before;
  // A peer without the policy applies that highlight; the policy-bound replica receives it unfiltered.
  await peer.core.receiveFrame(source.core.updateFrame());
  peer.execute(setFormat("p",0,3,highlight(0xffff00)));
  await source.core.receiveFrame(peer.core.updateFrame());
  const merged=runs(source);
  // Exact selective history over the local clamp only, then exact Redo.
  const edited=source.core.documentJson();source.core.undo();
  const undone=runs(source);source.core.redo();const redone=source.core.documentJson()===edited;
  const checkpoint=source.checkpointJson();await Promise.all([source.close(),peer.close()]);
  const reopened=await t.openSharedEditor({...options,initial:{kind:"resume"}});
  const exact=reopened.checkpointJson()===checkpoint;await reopened.close();
  return {clamped,clampNotice,refused,unchanged,merged,undone,redone,exact,errors:t.errors};
 },narrow);
 expect(result).toEqual({
  clamped:[[["abc",[]],["xyz",[["text-size",40]]]]],
  clampNotice:[{code:"style-approximation",count:1,effect:"loss",kind:"text-size",value:1e9,admitted:40}],
  refused:{kind:"background-color",name:"StandardInlineValueRejectedError"},unchanged:true,
  merged:[[["abc",[["background-color",0xffff00]]],["xyz",[["text-size",40]]]]],
  undone:[[["abc",[["background-color",0xffff00]]],["xyz",[]]]],
  redone:true,exact:true,errors:[]});
});

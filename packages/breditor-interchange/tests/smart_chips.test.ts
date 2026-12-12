import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";
import {createRichInterchange,type InterchangeOwner} from "../src/index.js";
/**
 * Google Docs smart chips (src/smart_chips.ts). google-docs-smart-chips.json is CAPTURED: a hand-typed throwaway
 * Google Doc (trashed after capture) with a date chip, a dropdown chip, a file chip and a checklist whose items hold a
 * date and a dropdown chip, copied in a signed-in browser. Docs offered no person chip for a non-contact address, so
 * the person cases below are RECONSTRUCTED from Docs' `data-rich-links` person shape (`per_n` name, `per_e` email).
 */
const capture=JSON.parse(readFileSync(new URL("./fixtures/captured/script-task/google-docs-smart-chips.json",import.meta.url),"utf8")) as {html:string};
function staging(mailto=false){
  const owner={supportsClipboardInterchange:()=>true,...(mailto?{linkPolicyVersion:()=>2}:{}),
    admitClipboardRoot(kind:string,root:string){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind,structuredJson:JSON.stringify({kind,document:{root:JSON.parse(root)}}),plainText:""};},
    validateClipboard(source:string){return{format:"breditor/rich-clipboard-transfer",formatVersion:1,kind:JSON.parse(source).kind??"flow",structuredJson:source,plainText:""};}} as unknown as InterchangeOwner;
  return createRichInterchange(owner);
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J=any;
/** Blocks with task state, and each paragraph's text with its links (presentation ignored). */
function outline(n:J,depth=0):string[]{
  const type=n.type.replace("breditor/",""),pad="  ".repeat(depth);
  if(type==="document")return n.children.flatMap((c:J)=>outline(c,depth));
  if(type==="paragraph"){
    let text="";
    for(const r of n.children){const link=r.formats.find((f:J)=>f.type==="breditor-inline/link")?.properties["breditor-inline/href"];text+=link?`[${r.text}](${link})`:r.text;}
    return[`${pad}paragraph ${text.replace(/\]\(([^)]*)\)\[/g,"")}`];
  }
  const checked=n.properties["breditor/checked"];
  return[`${pad}${type}${checked===undefined?"":checked?" [x]":" [ ]"}`,...n.children.flatMap((c:J)=>outline(c,depth+1))];
}
/** `mailto` selects the owner's safeLinkV2 link policy (mailto/tel/sms admitted). */
function load(html:string,mailto=false){
  const result=staging(mailto).importHtml(html);if(!result.ok)throw Error(result.error);
  return{outline:outline(JSON.parse(result.value.structuredJson).document.root),codes:Object.fromEntries(result.losses.map(l=>[l.code,l.count]))};
}
const chip=(json:object,text:string,tag="span")=>`<${tag} data-rich-links="${JSON.stringify(json).replace(/"/g,"&quot;")}">${text}</${tag}>`;

describe("Google Docs smart chips",()=>{
  it("captured: chips keep their visible text, the file chip its link, and each reports one smart-chip notice",()=>{
    const {outline:lines,codes}=load(capture.html);
    // Written from what was typed into the throwaway document (Russian UI, so Docs displays dates in Russian).
    expect(lines).toEqual([
      "paragraph Breditor fixture chips. Person: fixture.person@example.com fixture.person@example.com",
      "paragraph ",
      "paragraph Date: 15 дек. 2026 г.",
      "paragraph Status: Draft",
      `paragraph File: [Breditor fixture - smart chips (throwaway)](${/href="(https:\/\/docs\.google\.com\/[^"]+)"/.exec(capture.html)![1]})`,
      "task-list",
      "  task-item [ ]",
      "    paragraph Open task due 24 дек. 2026 г.",
      "  task-item [x]",
      "    paragraph Finished task with status Done",
    ]);
    // Five chips: two dates, two dropdowns and the file. The chip data is no longer an unsupported attribute;
    // the two plain mailto links (not chips) are refused by the default link policy as before.
    expect(codes["smart-chip"]).toBe(5);
    expect(codes["unsupported-attribute"]).toBeUndefined();
    expect(codes["unsafe-link"]).toBe(2);
  });
  it("reconstructed: a person chip becomes a mailto link under the link policy, or its name when refused",()=>{
    const person=chip({per_n:"Ada Lovelace",per_e:"ada@example.com",type:"person"},"Ada Lovelace");
    const allowed=load(`<p>Owner: ${person}</p>`,true);
    expect(allowed.outline).toEqual(["paragraph Owner: [Ada Lovelace](mailto:ada@example.com)"]);
    expect(allowed.codes).toEqual({"smart-chip":1});
    const refused=load(`<p>Owner: ${person}</p>`);
    expect(refused.outline).toEqual(["paragraph Owner: Ada Lovelace"]);
    expect(refused.codes).toEqual({"smart-chip":1,"unsafe-link":1});
    // Inside a Docs mailto anchor the anchor's own link is kept, not doubled.
    const wrapped=load(`<p><a href="mailto:ada@example.com">${person}</a></p>`,true);
    expect(wrapped.outline).toEqual(["paragraph [Ada Lovelace](mailto:ada@example.com)"]);
    expect(wrapped.codes).toEqual({"smart-chip":1});
    // No usable email: the name only.
    for(const json of [{per_n:"Ada",type:"person"},{per_n:"Ada",per_e:"not an email",type:"person"},{per_n:"Ada",per_e:"a@b@c.test",type:"person"}])
      expect(load(`<p>${chip(json,"Ada")}</p>`,true)).toEqual({outline:["paragraph Ada"],codes:{"smart-chip":1}});
  });
  it("other chip types keep their text; malformed chip data stays an unsupported attribute",()=>{
    expect(load(`<p>${chip({type:"place"},"Kyiv")} ${chip({type:"event"},"Standup")}</p>`)).toEqual({outline:["paragraph Kyiv Standup"],codes:{"smart-chip":2}});
    for(const raw of ["{not json","[1]",'{"type":7}','{"kind":"date"}','{"type":"Bad Type"}'])
      expect(load(`<p><span data-rich-links='${raw}'>x</span></p>`)).toEqual({outline:["paragraph x"],codes:{"unsupported-attribute":1}});
    // Only span and anchor chips are recognized.
    expect(load(`<p><b data-rich-links='{"type":"date"}'>x</b></p>`).codes).toEqual({"unsupported-attribute":1});
  });
});

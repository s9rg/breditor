// Installed editor surfaces: axe WCAG 2.0–2.2 A/AA rules and ARIA structure, in Chromium, Firefox and
// WebKit, against the independently installed SDK consumer (not workspace modules).
import AxeBuilder from "@axe-core/playwright";
import {expect,test} from "@playwright/test";

// Every default installed page that mounts an editor surface, with the pages' own fixture controls
// (buttons, file inputs, status text) left out of scope: they are test chrome, not SDK surfaces.
const pages=[
 {path:"/",kind:"local vanilla"},
 {path:"/react.html",kind:"local React"},
 {path:"/shared.html",kind:"shared vanilla"},
 {path:"/shared-session.html",kind:"durable shared vanilla"},
 {path:"/shared-react.html",kind:"durable shared React"},
 {path:"/structural.html",kind:"local structural"},
 {path:"/structural-react.html",kind:"local structural React"},
 {path:"/shared-structural.html",kind:"shared structural"},
 {path:"/shared-structural-react.html",kind:"shared structural React"},
 {path:"/layout-visual.html",kind:"local layout"},
 {path:"/layout-react.html",kind:"local layout React"},
 {path:"/selection-formatting.html",kind:"selection formatting"},
 {path:"/general-range.html",kind:"general ranges without toolbar controls"},
 {path:"/code-exit.html",kind:"code exit"},
];
const wcag=["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"];
// The SDK-owned surfaces: editing regions, toolbars and their live status regions.
const surfaces='[role="textbox"],[role="toolbar"],.breditor-rich-status,.breditor-shared-status,[data-breditor-rich] [role="status"]';

async function open(page,path){
 await page.goto(path);
 await expect(page.locator("#ready")).toHaveText("Ready",{timeout:20_000});
}

for(const {path,kind} of pages){
 test(`installed ${kind} editor surfaces pass axe WCAG 2.x A/AA`,async({page})=>{
  await open(page,path);
  const axe=new AxeBuilder({page}).withTags(wcag);
  for(const selector of surfaces.split(","))axe.include(selector);
  const {violations,passes}=await axe.analyze();
  expect(passes.length).toBeGreaterThan(0);
  expect(violations.map(({id,impact,nodes})=>({id,impact,targets:nodes.map(node=>node.target.join(" "))}))).toEqual([]);
 });

 test(`installed ${kind} editor surfaces expose a named multiline textbox and named, populated toolbars`,async({page})=>{
  await open(page,path);
  const structure=await page.evaluate(()=>{
   const name=element=>element.getAttribute("aria-label")??
    element.getAttribute("aria-labelledby")?.split(/\s+/u).map(id=>document.getElementById(id)?.textContent??"").join(" ").trim()??"";
   const textboxes=[...document.querySelectorAll('[role="textbox"]')].map(box=>({name:name(box),multiline:box.getAttribute("aria-multiline"),
    editable:box.isContentEditable,readOnly:box.getAttribute("aria-readonly")}));
   const toolbars=[...document.querySelectorAll('[role="toolbar"]')].map(bar=>{
    const controls=[...bar.querySelectorAll("button,input,select,summary")].filter(control=>control.getClientRects().length);
    return {name:name(bar),visible:bar.getClientRects().length>0,controls:controls.length,
     unnamed:controls.filter(control=>!(control.getAttribute("aria-label")||control.getAttribute("aria-labelledby")||
      control.textContent.trim()||control.labels?.length||control.getAttribute("title"))).map(control=>control.outerHTML.slice(0,80))};
   });
   return {textboxes,toolbars};
  });
  expect(structure.textboxes.length).toBeGreaterThan(0);
  for(const box of structure.textboxes){
   expect(box.name).not.toBe("");
   expect(box.multiline).toBe("true");
   expect(box.editable||box.readOnly==="true").toBe(true);
  }
  // A toolbar role is only exposed when it has controls (a host may supply none).
  for(const bar of structure.toolbars){
   expect(bar.name).not.toBe("");
   expect(bar.controls).toBeGreaterThan(0);
   expect(bar.unnamed).toEqual([]);
  }
 });
}

// The WAI-ARIA toolbar pattern: one tab stop, Arrow keys move between controls. The default
// @breditor/browser toolbar and BreditorToolbar layouts implement it; the rich and shared toolbars
// that the editor SDK renders without a layout do not yet (every enabled control is its own tab stop
// and Arrow keys do nothing). Pinned as a known gap: this fails today and will pass once fixed.
test("installed editor SDK toolbar follows the ARIA toolbar keyboard pattern (known gap)",async({page})=>{
 test.fail(true,"Rich/shared toolbars without a layout have no roving tab stop or Arrow-key navigation yet");
 await open(page,"/shared-react.html");
 const toolbar=page.getByRole("toolbar").first();
 const enabled=toolbar.locator("button:not([disabled])");
 expect(await enabled.count()).toBeGreaterThan(1);
 const stops=await toolbar.evaluate(bar=>[...bar.querySelectorAll("button,input,select,summary")]
  .filter(control=>control.tabIndex>=0&&!control.disabled&&control.getClientRects().length).length);
 expect(stops).toBe(1);
 await enabled.first().focus();
 const first=await page.evaluate(()=>document.activeElement?.outerHTML);
 await page.keyboard.press("ArrowRight");
 expect(await page.evaluate(()=>document.activeElement?.outerHTML)).not.toBe(first);
});

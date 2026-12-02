// Installed editor surfaces in their default (loaded) state: axe WCAG 2.0–2.2 A/AA rules and ARIA
// structure, in Chromium, Firefox and WebKit, against the independently installed SDK consumer.
// Transient surfaces (floating and context toolbars, menus, dialogs, popups) are not opened here.
import AxeBuilder from "@axe-core/playwright";
import {expect,test} from "@playwright/test";

// Every default installed page that mounts an editor surface. `toolbar:false` marks the page whose
// host supplies no toolbar controls; `family` selects the status region the SDK renders.
const pages=[
 {path:"/",kind:"local vanilla",family:"rich"},
 {path:"/react.html",kind:"local React",family:"rich"},
 {path:"/crash-recovery.html",kind:"crash recovery",family:"rich"},
 {path:"/shared.html",kind:"shared vanilla",family:"shared"},
 {path:"/shared-session.html",kind:"durable shared vanilla",family:"shared"},
 {path:"/shared-react.html",kind:"durable shared React",family:"shared"},
 {path:"/structural.html",kind:"local structural",family:"rich"},
 {path:"/structural-react.html",kind:"local structural React",family:"rich"},
 {path:"/shared-structural.html",kind:"shared structural",family:"shared"},
 {path:"/shared-structural-react.html",kind:"shared structural React",family:"shared"},
 {path:"/layout-visual.html",kind:"local layout",family:"rich"},
 {path:"/layout-react.html",kind:"local layout React",family:"rich"},
 {path:"/selection-formatting.html",kind:"selection formatting",family:"rich"},
 {path:"/general-range.html",kind:"general ranges without toolbar controls",family:"rich",toolbar:false},
 {path:"/code-exit.html",kind:"code exit",family:"rich"},
];
const wcag=["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"];
const status={rich:'[data-breditor-rich] [role="status"]',shared:'[data-breditor-shared] [role="status"]'};
// axe reports colour contrast as "incomplete" (needs review) where text sits over layered or
// gradient backgrounds it cannot resolve; no other rule may stay undecided.
const reviewable=new Set(["color-contrast"]);

async function open(page,path){
 await page.goto(path);
 await expect(page.locator("#ready")).toHaveText("Ready",{timeout:20_000});
}

for(const {path,kind,family,toolbar=true} of pages){
 test(`installed ${kind} editor surfaces pass axe WCAG 2.x A/AA`,async({page})=>{
  await open(page,path);
  // Every scanned selector must match on this page: axe silently skips an include that matches
  // nothing when another include matches, which would hide an unscanned surface.
  const selectors=['[role="textbox"]',status[family],...(toolbar?['[role="toolbar"]']:[])];
  for(const selector of selectors)expect(await page.locator(selector).count(),selector).toBeGreaterThan(0);
  const axe=new AxeBuilder({page}).withTags(wcag);
  for(const selector of selectors)axe.include(selector);
  const {violations,incomplete,passes}=await axe.analyze();
  expect(passes.length).toBeGreaterThan(0);
  expect(violations.map(({id,impact,nodes})=>({id,impact,targets:nodes.map(node=>node.target.join(" "))}))).toEqual([]);
  expect(incomplete.map(({id})=>id).filter(id=>!reviewable.has(id))).toEqual([]);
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
    return {name:name(bar),controls:controls.length,
     unnamed:controls.filter(control=>!(control.getAttribute("aria-label")||control.getAttribute("aria-labelledby")||
      control.textContent.trim()||control.labels?.length||control.getAttribute("title"))).map(control=>control.outerHTML.slice(0,80))};
   });
   const empty=[...document.querySelectorAll(".breditor-rich-toolbar,.breditor-shared-toolbar")]
    .filter(bar=>!bar.querySelector("button,input,select,summary"))
    .map(bar=>({role:bar.getAttribute("role"),label:bar.getAttribute("aria-label"),boxes:bar.getClientRects().length}));
   return {textboxes,toolbars,empty};
  });
  expect(structure.textboxes.length).toBeGreaterThan(0);
  for(const box of structure.textboxes){
   expect(box.name).not.toBe("");
   expect(box.multiline).toBe("true");
   expect(box.editable||box.readOnly==="true").toBe(true);
  }
  expect(structure.toolbars.length>0).toBe(toolbar);
  for(const bar of structure.toolbars){
   expect(bar.name).not.toBe("");
   expect(bar.controls).toBeGreaterThan(0);
   expect(bar.unnamed).toEqual([]);
  }
  // A host that supplies no controls gets no toolbar: not announced and not drawn.
  for(const bar of structure.empty)expect(bar).toEqual({role:null,label:null,boxes:0});
 });
}

// Known gap, pinned as current behaviour. The WAI-ARIA toolbar pattern wants one tab stop and
// Arrow-key navigation; the default @breditor/browser toolbar and BreditorToolbar layouts do that,
// but the editor SDK's rich and shared toolbars without a layout make every enabled control a tab
// stop and ignore Arrow keys. When roving lands this test fails: invert it to require one stop.
test("installed editor SDK toolbar keyboard model: known gap (no roving tab stop)",async({page})=>{
 await open(page,"/shared-react.html");
 const toolbar=page.getByRole("toolbar",{name:"Shared rich text controls",exact:true});
 await expect(toolbar).toHaveCount(1);
 const enabled=toolbar.locator("button:not([disabled])");
 expect(await enabled.count()).toBeGreaterThan(1);
 const stops=await toolbar.evaluate(bar=>[...bar.querySelectorAll("button,input,select,summary")]
  .filter(control=>control.tabIndex>=0&&!control.disabled&&control.getClientRects().length).length);
 expect(stops).toBeGreaterThan(1);
 await enabled.first().focus();
 await expect(enabled.first()).toBeFocused();
 await page.keyboard.press("ArrowRight");
 await expect(enabled.first()).toBeFocused();
});

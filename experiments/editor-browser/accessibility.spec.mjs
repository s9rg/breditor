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

for(const {path,kind,direction,host} of [
 {path:"/",kind:"local vanilla",direction:"ltr",host:"body"},
 {path:"/shared-react.html",kind:"shared React",direction:"ltr",host:"body"},
 {path:"/shared-structural.html?shell=ar",kind:"Arabic shared structural",direction:"rtl",host:"#a"},
]){
 test(`installed ${kind} SDK toolbar uses one Tab stop and directional keyboard navigation`,async({page})=>{
  await open(page,path);
  const root=page.locator(host),editor=root.locator('[role="textbox"]').first(),toolbar=root.getByRole("toolbar").first();
  await editor.locator("[data-rich-text]").first().click();
  const buttons=toolbar.locator(":scope > .breditor-inline-control > button:not(:disabled):visible");
  await expect.poll(()=>buttons.count()).toBeGreaterThan(2);
  await expect(toolbar).toHaveCSS("direction",direction);
  const available=toolbar.locator("button, input, select, summary").filter({visible:true});
  const stops=()=>available.evaluateAll(controls=>controls.filter(control=>
   control.tabIndex===0&&!control.disabled&&control.getAttribute("aria-disabled")!=="true").length);
  expect(await stops()).toBe(1);
  await expect(buttons.first()).toHaveJSProperty("tabIndex",0);
  await buttons.first().focus();
  const forward=direction==="rtl"?"ArrowLeft":"ArrowRight";
  const backward=direction==="rtl"?"ArrowRight":"ArrowLeft";
  await page.keyboard.press(forward);
  await expect(buttons.nth(1)).toBeFocused();
  expect(await stops()).toBe(1);
  await expect(buttons.nth(1)).toHaveJSProperty("tabIndex",0);
  await page.keyboard.press(backward);
  await expect(buttons.first()).toBeFocused();
  await page.keyboard.press("Tab");
  expect(await toolbar.evaluate(bar=>bar.contains(document.activeElement))).toBe(false);
  await page.keyboard.press("Shift+Tab");
  await expect(buttons.first()).toBeFocused();
 });
}

test("installed default toolbar keeps native inline field editing and keyboard submission",async({page})=>{
 await open(page,"/");
 const editor=page.locator('[role="textbox"]').first(),toolbar=page.getByRole("toolbar").first();
 await editor.locator("button[data-select-cell]").first().press("Enter");
 const width=toolbar.locator('input[data-rich-field="column-width"]');
 await expect(width).toBeEnabled();
 const nextWidth=String(Number(await width.inputValue())+1);
 await width.press("ArrowUp");
 await expect(width).toBeFocused();
 await expect(width).toHaveValue(nextWidth);
 await expect(toolbar.locator('button[data-rich-action="column-width"]')).toHaveJSProperty("tabIndex",-1);
 await width.press("Enter");
 await expect(editor).toBeFocused();
 const admittedWidth=await page.evaluate(()=>window.sdk.editor.view().tables[0].columns[0].width);
 expect(admittedWidth).toBe(Number(nextWidth));

 await editor.locator("button[data-select-node]").first().press("Enter");
 const alt=toolbar.locator('input[data-rich-field="alt"]'),description="Keyboard description";
 await expect(alt).toBeEnabled();
 await alt.fill(description);
 await alt.press("End");
 await alt.press("ArrowLeft");
 await expect(alt).toBeFocused();
 expect(await alt.evaluate(input=>input.selectionStart)).toBe(description.length-1);
 await alt.press("ArrowDown");
 await expect(alt).not.toBeFocused();
 expect(await toolbar.evaluate(bar=>bar.contains(document.activeElement))).toBe(true);
 await alt.press("Enter");
 await expect(editor.locator("img").first()).toHaveAttribute("alt",description);
});

import {expect,test} from "@playwright/test";

const editors=[
 {name:"local",path:"/structural.html",host:"#editor",label:"Rich text editor",toolbar:"Rich text formatting"},
 {name:"shared",path:"/shared-structural.html",host:"#a",label:"Shared rich text editor",toolbar:"Shared rich text controls"},
];

async function openEditor(page,{path,host,label,toolbar}){
 await page.goto(path);
 await expect(page.locator("#ready")).toHaveText("Ready");
 const root=page.locator(host);
 await expect(root.getByRole("toolbar",{name:toolbar,exact:true})).toBeVisible();
 const surface=root.getByRole("textbox",{name:label,exact:true});
 await expect(surface).toHaveAttribute("aria-multiline","true");
 return surface;
}

for(const editor of editors){
 test(`installed ${editor.name} task labels and completion are usable from the keyboard`,async({page,browserName})=>{
  const surface=await openEditor(page,editor);
  const task=surface.getByRole("checkbox",{name:"Write 🙂 draft",exact:true});
  const nested=surface.getByRole("checkbox",{name:"Nested check",exact:true});
  await expect(task).toMatchAriaSnapshot('- checkbox "Write 🙂 draft" [checked]');
  await expect(nested).not.toBeChecked();
  await expect(surface.getByRole("checkbox",{name:"Review",exact:true})).not.toBeChecked();
  await surface.focus();
  // macOS WebKit uses Option+Tab to include all web controls in the tab order.
  const tab=browserName==="webkit"&&process.platform==="darwin"?"Alt+Tab":"Tab";
  for(let step=0;step<8&&!(await task.evaluate(element=>element===document.activeElement));step++){
   await page.keyboard.press(tab);
  }
  await expect(task).toBeFocused();
  await page.keyboard.press("Space");
  await expect(task).not.toBeChecked();
  await expect(task).toBeFocused();
  await page.keyboard.press(tab);
  await expect(nested).toBeFocused();
  await expect(nested).not.toBeChecked();
 });
}

test.describe("phone-width touch targets",()=>{
 test.use({hasTouch:true,viewport:{width:390,height:844}});
 for(const editor of editors){
  test(`installed ${editor.name} task completion has a touch-sized target`,async({page})=>{
   const surface=await openEditor(page,editor);
   expect(await page.evaluate(()=>matchMedia("(pointer: coarse)").matches)).toBe(true);
   const nested=surface.locator('[data-task-check="task-child"]');
   await expect(nested).toBeVisible();
   const {width,height}=await nested.boundingBox();
   expect(width).toBeGreaterThanOrEqual(44);
   expect(height).toBeGreaterThanOrEqual(44);
   await nested.tap();
   await expect(nested).toBeChecked();
   await expect(surface.getByRole("checkbox",{name:"Write 🙂 draft",exact:true})).toBeChecked();
  });
 }
});

test.describe("phone-width peer presence",()=>{
 test.use({hasTouch:true,viewport:{width:390,height:844}});
 test("the Arabic roster exposes peers without moving native editor focus or selection",async({page})=>{
  await page.goto("/shared-structural.html?presence=ar");
  await expect(page.locator("#ready")).toHaveText("Ready");
  expect(await page.evaluate(()=>matchMedia("(pointer: coarse)").matches)).toBe(true);

  const editor=page.locator("#a").getByRole("textbox",{name:"محرر النص المنسق المشترك",exact:true});
  const roster=page.getByRole("region",{name:"الأشخاص في هذا المستند",exact:true});
  const status=roster.getByRole("status");
  const item=roster.getByRole("listitem");
  const nativeState=()=>page.evaluate(()=>{
   const view=window.sharedV2.a.view();
   return {document:view.documentJson,selection:view.selection};
  });

  await expect(roster).toHaveAttribute("dir","rtl");
  await expect(roster).toHaveAttribute("lang","ar");
  await expect(status).toHaveAttribute("aria-live","polite");
  await expect(status).toHaveAttribute("aria-atomic","true");
  await expect(roster).toContainText("لا يوجد أحد آخر هنا.");
  await page.evaluate(()=>{
   const {a,range}=window.sharedV2;
   a.focus();
   a.select(range("p",1));
  });
  const original=await nativeState();
  await expect(editor).toBeFocused();

  expect(await page.evaluate(()=>window.sharedV2.presence.join())).toBe(true);
  await expect(item).toHaveAttribute("data-peer-activity","editing");
  await expect(item.locator("bdi")).toHaveText(["Ada","SDK heading"]);
  await expect(status).toHaveText("انضمّ: Ada.");
  await expect(status).toHaveText("");

  expect(await page.evaluate(()=>window.sharedV2.presence.select())).toBe(true);
  await expect(item).toHaveAttribute("data-peer-activity","selecting");
  await expect(status).toHaveText("");

  expect(await page.evaluate(()=>window.sharedV2.presence.leave())).toBe(true);
  await expect(item).toHaveCount(0);
  await expect(status).toHaveText("غادر: Ada.");
  await expect(editor).toBeFocused();
  expect(await nativeState()).toEqual(original);
  expect(await page.evaluate(()=>window.sharedV2.errors)).toEqual([]);
 });
});

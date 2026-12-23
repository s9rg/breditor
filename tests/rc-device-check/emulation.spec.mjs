// The RC device check page in phone emulation, with synthetic input. This proves the kit works: the real
// editor starts, every step can be done and recorded, the page's editor checks accept what a correct run
// leaves behind, and the server saves a result that the record script accepts. It is NOT a device check:
// emulation has no soft keyboard, autocorrect, dictation, IME window or system selection handles.
import {test,expect} from "@playwright/test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {profileSteps,seedText} from "../../experiments/rc-device-check/steps.mjs";
import {buildRecord} from "../../scripts/record-rc-device-check.mjs";

const point=(block,offset)=>({block,offset:String(offset),affinity:"after"});
const select=(page,anchor,focus=anchor)=>page.evaluate(({anchor,focus})=>{
 const editor=window.rcDeviceCheck.editor;editor.focus();
 editor.execute({kind:"setSelection",selection:{kind:"text",anchor,focus}},true);
},{anchor,focus});
const caretAtEnd=(page,block)=>select(page,point(block,seedText[block].length));
const settle=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
const toolbarButton=(page,name)=>page.locator("#editor").getByRole("button",{name,exact:true}).first();
const typeText=(page)=>page.evaluate(()=>JSON.parse(window.rcDeviceCheck.editor.view().documentJson).root.children
 .find(node=>node.properties["breditor/block-id"]==="type").children.map(child=>child.text??"").join(""));

/** Synthetic stand-ins for what a tester does on a real device. */
const actions={
 async "tap-caret"(page){await page.locator('[data-rich-text="intro"]').tap();},
 async "long-press-handles"(page){await select(page,point("select",19),point("type",4));},
 async "typing-autocorrect"(page){await caretAtEnd(page,"type");await page.keyboard.type(" I like the new editor today");},
 async dictation(page){await caretAtEnd(page,"type");await page.keyboard.insertText(" testing dictation in the editor");},
 async "ime-japanese"(page){await caretAtEnd(page,"type");await page.keyboard.insertText("日本語");},
 async "ime-chinese"(page){await caretAtEnd(page,"type");await page.keyboard.insertText("中文");},
 async "ime-korean"(page){await caretAtEnd(page,"type");await page.keyboard.insertText("한국어");},
 async "image-replace"(page){await page.getByRole("button",{name:"Select the image for me"}).click();await settle(page);await page.keyboard.insertText("photo");},
 async "image-undo"(page){await toolbarButton(page,"Undo").click();},
 async "gap-typing"(page){await page.getByRole("button",{name:"Place the gap cursor for me"}).click();await settle(page);await page.keyboard.insertText("between");},
 async paste(page){await caretAtEnd(page,"paste");await page.keyboard.insertText("Pasted sentence with bold text.");},
 async "toolbar-bold"(page){await select(page,point("toolbar",15),point("toolbar",19));await toolbarButton(page,"Bold").click();},
 async "undo-redo"(page){
  await caretAtEnd(page,"type");await page.keyboard.type(" one two");
  for(let i=0;i<10&&await typeText(page)!==seedText.type;i++)await toolbarButton(page,"Undo").click();
  await toolbarButton(page,"Redo").click();await toolbarButton(page,"Undo").click();
 },
 async "block-drag"(page){await page.evaluate(()=>window.rcDeviceCheck.editor.execute({kind:"moveBlock",data:{block:"move",parent:null,before:"filler-1"}}));},
 async "block-drag-undo"(page){await toolbarButton(page,"Undo").click();},
 async "zoom-scroll"(page){await page.evaluate(()=>scrollBy(0,600));await caretAtEnd(page,"bottom");},
 async "keyboard-cover"(page){await caretAtEnd(page,"bottom");await page.keyboard.type(" visible");await page.waitForTimeout(600);},
};

test("every step of the phone profile can be done, checked and recorded",async({page},info)=>{
 const profile=info.project.name.startsWith("iphone")?"ios":"android";
 const errors=[];page.on("pageerror",error=>errors.push(error.message));
 await page.goto("/");
 await expect(page.locator("#build")).toContainText("Build ");
 await page.locator("#profile").selectOption(profile);
 await page.locator("#device-label").fill(`Playwright ${info.project.name} emulation`);
 await page.getByRole("button",{name:"Start",exact:true}).click();
 const list=profileSteps(profile);
 for(const [index,step] of list.entries()){
  await expect(page.locator("#progress")).toContainText(`Step ${index+1} of ${list.length}`);
  await expect(page.locator("#step-title")).toHaveText(step.title);
  await expect(page.locator("#editor-status")).toHaveText("Editor ready");
  await actions[step.id](page);await settle(page);
  await expect(page.locator("#auto-check"),step.id).toContainText("looks right");
  await page.locator('[data-outcome="pass"]').click();
 }
 await expect(page.locator("#finish")).toBeVisible();
 await page.getByRole("button",{name:"Send to the check computer"}).click();
 await expect(page.locator("#send-status")).toContainText("Saved on the check computer as ");
 const file=(await page.locator("#send-status").textContent()).split(" as ")[1].trim();
 const result=JSON.parse(readFileSync(join("target/rc-device-check/emulation-results",file),"utf8"));
 expect(result.profile).toBe(profile);
 expect(result.toolbar).toBe("compact");
 expect(result.pageErrors).toEqual([]);
 expect(result.steps.map(step=>step.id)).toEqual(list.map(step=>step.id));
 expect(result.steps.every(step=>step.check?.ok===true&&step.errors.length===0)).toBe(true);
 expect(result.steps.find(step=>step.id==="tap-caret").events.some(event=>event.type==="pointerdown"&&event.pointerType==="touch")).toBe(true);
 const record=buildRecord([result],{date:"2027-01-05"});
 const own=record.checklist.filter(item=>item.profile===profile);
 expect(own.map(item=>item.status)).toEqual(own.map(()=>"passed"));
 expect(record.devices[0].steps.every(step=>step.testerAgreesWithCheck===true)).toBe(true);
 expect(errors).toEqual([]);
});

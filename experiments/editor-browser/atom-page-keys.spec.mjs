// Home/End/PageUp/PageDown on a selected atom (docs/RICH_FLOW_NAVIGATION.md): each leaves the atom
// exactly like ArrowUp (Home, PageUp) or ArrowDown (End, PageDown), with real key input, and never
// changes the document.
import {test,expect} from "@playwright/test";
const ready=async(page,mode)=>{await page.goto(`/code-exit.html?flow=1&mode=${mode}`);await expect(page.locator("#ready")).toHaveText("Ready");};
const select=async(page,selection)=>page.evaluate(selection=>{const t=window.codeExit;t.select(selection);t.a.focus();},selection);
const doc=page=>page.evaluate(()=>window.codeExit.a.view().documentJson);
const selection=page=>page.evaluate(()=>window.codeExit.a.view().selection);

for(const mode of ["local","shared"]){
 test(`${mode} Home End PageUp and PageDown leave a selected atom like Up and Down`,async({page})=>{
  await ready(page,mode);const before=await doc(page);
  for(const target of ["table-block","image-block","root-next"]){
   const atom={kind:"node",block:target};
   await select(page,atom);await page.keyboard.press("ArrowUp");const up=await selection(page);
   await select(page,atom);await page.keyboard.press("ArrowDown");const down=await selection(page);
   for(const [key,expected] of [["Home",up],["PageUp",up],["End",down],["PageDown",down]]){
    await select(page,atom);await page.keyboard.press(key);
    expect(await selection(page),`${target} ${key}`).toEqual(expected);
   }
   if(target==="root-next"){
    expect(up).toEqual({kind:"gap",parent:{kind:"document"},before:target});
    await select(page,up);await page.keyboard.press("PageDown");
    expect(await selection(page)).toEqual(atom);
   }
  }
  expect(await doc(page)).toBe(before);
  expect(await page.evaluate(()=>window.codeExit.errors)).toEqual([]);
 });
}

import {test,expect} from "@playwright/test";
import {chromiumCdpTag} from "../../scripts/browser-spec-scope.mjs";
import {axeForSingleDocument} from "./axe-single-document.mjs";
// Rich V6 slice 21 whiteboards (docs/RICH_LANGUAGE_V6.md): the live board view in real engines over the TypeScript
// command semantics (`whiteboard_commands.ts`) with host history. The catalog scenario: create sticky notes, a shape,
// an arrow and a pen stroke; move and edit; pan and zoom; Undo/Redo; reopen the stored board; export SVG. The native
// owner's port replaces this host port in the build's later layers and reuses the same checks.
test.beforeEach(async({page})=>{
 await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");
 await page.evaluate(async()=>{
  const api=await import("/rich.js");
  const host=document.createElement("main");host.style.width="720px";document.body.prepend(host);
  let node=api.insertWhiteboard("b1","Release plan",420);const past=[],future=[],commands=[];
  let view;
  const commit=(kind,next)=>{past.push(node);future.length=0;node=next;commands.push(kind);view.update(node);};
  const port={writer:"w1",
   addObjects:(_,o)=>commit("add",api.addWhiteboardObjects(node,o)),updateObjects:(_,p)=>commit("update",api.updateWhiteboardObjects(node,p)),
   deleteObjects:(_,ids)=>commit("delete",api.deleteWhiteboardObjects(node,ids)),setObjectText:(_,id,t)=>commit("text",api.setWhiteboardObjectText(node,id,t))};
  const mount=()=>{view=api.mountWhiteboard(host,node,port);window.wb.view=view;};
  window.wb={api,host,commands,
   node:()=>node,board:()=>api.readWhiteboard(node),json:()=>JSON.stringify(node),
   undo(){future.push(node);node=past.pop();view.update(node);},redo(){past.push(node);node=future.pop();view.update(node);},
   reopen(){const stored=JSON.stringify(node);view.destroy();node=JSON.parse(stored);mount();},
   svg:()=>api.exportWhiteboardSvg(api.readWhiteboard(node),{stored:api.whiteboardStoredProperties(node)})};
  mount();
 });
});
const frame=page=>page.locator(".breditor-whiteboard-frame");
async function at(page,x,y){const box=await frame(page).boundingBox();return {x:box.x+x,y:box.y+y};}
async function drag(page,from,to,steps=6){const a=await at(page,...from),b=await at(page,...to);await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x,b.y,{steps});await page.mouse.up();}
async function click(page,x,y){const p=await at(page,x,y);await page.mouse.click(p.x,p.y);}

test("the catalog scenario: create, edit, move, pan and zoom, Undo/Redo, reopen and export",async({page})=>{
 // Two sticky notes and a shape with their tools.
 await page.evaluate(()=>window.wb.view.setTool("sticky"));
 await click(page,120,100);await click(page,420,100);
 await page.evaluate(()=>window.wb.view.setTool("shape"));await click(page,270,300);
 const ids=await page.evaluate(()=>window.wb.board().objects.map(o=>[o.id,o.kind]));
 expect(ids).toEqual([["w1-1","sticky"],["w1-2","sticky"],["w1-3","shape"]]);
 // Edit text: double-click, type, Ctrl+Enter.
 await page.evaluate(()=>window.wb.view.setTool("select"));
 await frame(page).dblclick({position:{x:120,y:100}});
 await page.locator(".breditor-whiteboard-text").fill("Idea");
 await page.keyboard.press("Control+Enter");
 await frame(page).dblclick({position:{x:420,y:100}});
 await page.locator(".breditor-whiteboard-text").fill("Plan\nsecond line");
 await page.locator(".breditor-whiteboard-text").blur();
 expect(await page.evaluate(()=>window.wb.board().objects.map(o=>o.text))).toEqual(["Idea","Plan\nsecond line",""]);
 // An arrow from the first note's right side to the second note, and a pen stroke.
 await page.evaluate(()=>window.wb.view.setTool("arrow"));
 await drag(page,[195,100],[350,100]);
 await page.evaluate(()=>window.wb.view.setTool("pen"));
 await drag(page,[60,360],[200,390],10);
 const arrow=await page.evaluate(()=>window.wb.board().objects.find(o=>o.kind==="arrow"));
 expect(arrow.start).toMatchObject({object:"w1-1",anchor:"right"});
 expect(arrow.end).toMatchObject({object:"w1-2"});
 expect(await page.evaluate(()=>window.wb.board().objects.find(o=>o.kind==="stroke").path.length)).toBeGreaterThanOrEqual(6);
 // Move the second note: one command on release; the arrow stays attached and its cached point follows.
 await page.evaluate(()=>window.wb.view.setTool("select"));
 const count=await page.evaluate(()=>window.wb.commands.length);
 await drag(page,[420,130],[460,170]);
 expect(await page.evaluate(()=>window.wb.commands.length)).toBe(count+1);
 const moved=await page.evaluate(()=>{const b=window.wb.board();return {note:b.objects.find(o=>o.id==="w1-2"),arrow:b.objects.find(o=>o.kind==="arrow")};});
 expect(moved.note).toMatchObject({x:384,y:80});
 expect(moved.arrow.end).toMatchObject({object:"w1-2",x:384});
 // Pan and zoom change the view only.
 const stored=await page.evaluate(()=>window.wb.json());
 await frame(page).focus();await page.keyboard.press("Escape");
 await page.keyboard.press("+");await page.keyboard.press("+");
 await drag(page,[600,380],[560,340]);
 expect(await page.evaluate(()=>window.wb.view.view().zoom)).toBeCloseTo(1.56,2);
 expect(await page.evaluate(()=>window.wb.json())).toBe(stored);
 // Undo/Redo rebuild the exact earlier boards.
 await page.evaluate(()=>window.wb.undo());
 expect(await page.evaluate(()=>window.wb.board().objects.find(o=>o.id==="w1-2"))).toMatchObject({x:344,y:40});
 await page.evaluate(()=>window.wb.redo());
 expect(await page.evaluate(()=>window.wb.json())).toBe(stored);
 // Reopen the stored board: geometry, stacking, text and attachments survive.
 await page.evaluate(()=>window.wb.reopen());
 expect(await page.evaluate(()=>window.wb.json())).toBe(stored);
 await expect(page.locator(".breditor-whiteboard g[data-breditor-object]")).toHaveCount(5);
 await expect(page.locator(".breditor-whiteboard figcaption")).toHaveText("Release plan");
 // Export: a deterministic standalone SVG that renders as an image.
 const svg=await page.evaluate(()=>window.wb.svg());
 expect(svg).toContain("<title id=\"wb-b1-title\">Release plan</title>");
 expect(svg).toContain("Arrow from Idea to Plan second line");
 const size=await page.evaluate(async svg=>{const img=new Image();img.src=URL.createObjectURL(new Blob([svg],{type:"image/svg+xml"}));await img.decode();return [img.naturalWidth>0,img.naturalHeight>0];},svg);
 expect(size).toEqual([true,true]);
});

test("the keyboard-only path places, connects, moves, restacks, edits and deletes; axe finds no violation",async({page})=>{
 await page.evaluate(()=>{const v=window.wb.view;v.place("sticky");v.setView({x:-260});v.place("shape");v.setView({x:0});});
 await frame(page).focus();
 await page.keyboard.press("Escape");
 await page.keyboard.press("ArrowDown");
 const first=await page.evaluate(()=>window.wb.view.selection()[0]);
 await expect(page.locator(".breditor-whiteboard [role=status]")).toContainText("Selected:");
 await expect(frame(page)).toHaveAttribute("aria-activedescendant",`wbv-b1-o-${first}`);
 await page.keyboard.press("n");
 const second=await page.evaluate(()=>window.wb.view.selection()[0]);
 expect(second).not.toBe(first);
 await page.evaluate(([a,b])=>window.wb.view.connect(a,b),[first,second]);
 await page.evaluate(id=>window.wb.view.select([id]),second);
 await page.keyboard.press("Shift+ArrowRight");
 await page.keyboard.press("Alt+ArrowDown");
 await page.keyboard.press("Shift+BracketLeft");
 await page.keyboard.press("Enter");
 await page.keyboard.type("Typed");
 await page.keyboard.press("Control+Enter");
 const board=await page.evaluate(()=>window.wb.board());
 const shape=board.objects.find(o=>o.id===second);
 expect(shape).toMatchObject({text:"Typed"});
 expect(board.objects.find(o=>o.kind==="arrow").end).toMatchObject({object:second});
 expect(await page.evaluate(()=>window.wb.commands)).toEqual(["add","add","add","update","update","update","text"]);
 const violations=(await axeForSingleDocument(page).include(".breditor-whiteboard").analyze()).violations.map(v=>`${v.id}: ${v.nodes.map(n=>n.target).join(", ")}`);
 expect(violations).toEqual([]);
 await page.keyboard.press("Delete");
 expect(await page.evaluate(id=>window.wb.board().objects.some(o=>o.id===id),second)).toBe(false);
 expect(await page.evaluate(()=>window.wb.board().objects.find(o=>o.kind==="arrow").end.object)).toBeUndefined();
});

test("touch: one finger draws with the pen, two fingers pinch-zoom without changing the board",{tag:chromiumCdpTag},async({page})=>{
 const session=await page.context().newCDPSession(page);
 await page.evaluate(()=>window.wb.view.setTool("pen"));
 const p=await at(page,100,100),q=await at(page,200,140);
 const touch=async(type,points)=>session.send("Input.dispatchTouchEvent",{type,touchPoints:points.map((pt,i)=>({x:pt.x,y:pt.y,id:i}))});
 await touch("touchStart",[p]);for(let i=1;i<=5;i++)await touch("touchMove",[{x:p.x+(q.x-p.x)*i/5,y:p.y+(q.y-p.y)*i/5}]);await touch("touchEnd",[]);
 expect(await page.evaluate(()=>window.wb.board().objects.map(o=>o.kind))).toEqual(["stroke"]);
 const stored=await page.evaluate(()=>window.wb.json());
 await touch("touchStart",[p,q]);await touch("touchMove",[{x:p.x-40,y:p.y},{x:q.x+40,y:q.y}]);await touch("touchEnd",[]);
 expect(await page.evaluate(()=>window.wb.json())).toBe(stored);
 expect(await page.evaluate(()=>window.wb.view.view().zoom)).toBeGreaterThan(1);
});

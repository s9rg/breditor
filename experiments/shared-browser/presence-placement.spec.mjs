// Peer presence placement: right-to-left text, scroll containers and emulated touch. Markers must
// sit on the peer's selected text and never paint outside what the reader can see.
import {test,expect} from "@playwright/test";

test.beforeEach(async({page})=>{await page.goto("/");await expect(page.locator("#status")).toHaveText("Ready");});

/** Mount writer A with a presence overlay showing writer B's selection; optional host setup first. */
async function mount(page,{dir,scroller,text,tall}={}){
 await page.evaluate(({dir,scroller,text,tall})=>{
  const t=window.sharedTools,host=document.querySelector("#a");
  if(dir)host.setAttribute("dir",dir);
  if(scroller){const box=document.createElement("div");box.id="scroller";box.style.cssText="height:140px;overflow:auto;border:1px solid";host.before(box);box.append(host);}
  const a=new t.SharedRichEditor(new t.wasm.RichReplicaProbe(t.vector.rich_local_input,"101")),b=new t.SharedRichEditor(t.wasm.RichReplicaProbe.join_frame("room","202",a.updateFrame()));
  if(text)a.dispatch({commands:[{kind:"insert_text",data:{block:"p",offset:0,text}}]});
  if(tall)for(let i=0;i<tall;i++)a.dispatch({commands:[{kind:"insert_text",data:{block:"p",offset:0,text:"Line of filler text that wraps. "}}]});
  const editor=t.mountSharedEditor(host,{core:a,toolbar:[]});
  const presence=new t.SharedPresence(a,{autoExpire:false});
  presence.announce({writer:"202",session:"placement",label:"Peer B"});
  window.placement={t,a,b,editor,presence,overlay:new t.SharedPresenceOverlay({editor,presence}),sequence:1};
 },{dir,scroller,text,tall});
}
/** Writer B selects [start,end) in `block` (or a caret when equal) and A receives it. */
async function peerSelects(page,block,start,end=start){
 await page.evaluate(async({block,start,end})=>{
  const s=window.placement,p=(o)=>({block,offset:String(o),affinity:"after"});
  await s.a.receiveFrame(s.b.updateFrame());await s.b.receiveFrame(s.a.updateFrame());
  s.b.select({kind:"text",anchor:p(start),focus:p(end)});
  s.presence.receive("202","placement",String(++s.sequence),s.b.presenceFrame());
  s.overlay.refresh();
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
 },{block,start,end});
}
/** Painted markers and the rectangles of the same range in A's DOM. */
const geometry=(page,block,start,end)=>page.evaluate(({block,start,end})=>{
 const s=window.placement,element=s.editor.surface.querySelector(`[data-rich-text="${block}"]`);
 const walker=document.createTreeWalker(element,4),at=offset=>{let left=offset,node=walker.nextNode();while(node){if(left<=node.textContent.length)return[node,left];left-=node.textContent.length;node=walker.nextNode();}return[element,0];};
 const range=document.createRange(),[a,ao]=at(start);walker.currentNode=element;const [f,fo]=at(end);range.setStart(a,ao);range.setEnd(f,fo);
 const box=rect=>({left:rect.left,top:rect.top,right:rect.right,bottom:rect.bottom});
 const markers=[...document.querySelectorAll("[data-shared-presence-overlay] [data-peer-writer]")].map(m=>box(m.getBoundingClientRect()));
 const label=document.querySelector("[data-shared-presence-overlay] [data-peer-label]");
 return {markers,expected:[...range.getClientRects()].map(box),label:label?box(label.getBoundingClientRect()):null,viewport:{width:innerWidth,height:innerHeight}};
},{block,start,end});
const near=(a,b)=>Math.abs(a-b)<=1.5;

for(const dir of ["rtl","ltr"]){
 test(`${dir} range and caret markers sit on the peer's text and the label stays on screen`,async({page})=>{
  await mount(page,{dir,text:dir==="rtl"?"שלום עולם יפה ":"Hello world nice "});
  await peerSelects(page,"p",2,7);
  const range=await geometry(page,"p",2,7);
  expect(range.markers.length).toBe(range.expected.length);
  for(const [index,marker] of range.markers.entries()){
   const want=range.expected[index];
   expect(near(marker.left,want.left)&&near(marker.right,want.right)&&near(marker.top,want.top),JSON.stringify({marker,want})).toBe(true);
  }
  expect(range.label.left).toBeGreaterThanOrEqual(0);
  expect(range.label.right).toBeLessThanOrEqual(range.viewport.width);
  await peerSelects(page,"p",4);
  const caret=await geometry(page,"p",4,4);
  expect(caret.markers).toHaveLength(1);
  const [marker]=caret.markers,[want]=caret.expected.length?caret.expected:[null];
  if(want)expect(near(marker.left,want.left),JSON.stringify({marker,want})).toBe(true);
 });
}

test("a scroll container hides markers for scrolled-away text and shows them aligned when scrolled in",async({page})=>{
 await mount(page,{scroller:true,tall:30});
 // Select text a dozen lines down: below the 140 px container's visible area but still inside the
 // window, so only clipping to the container (not to the window) can hide it.
 const end=404;
 await peerSelects(page,"p",end-4,end);
 const placed=await geometry(page,"p",end-4,end);
 const box=await page.evaluate(()=>{const r=document.querySelector("#scroller").getBoundingClientRect();return {bottom:r.bottom,viewport:innerHeight};});
 expect(placed.expected[0].top>box.bottom&&placed.expected[0].bottom<box.viewport,JSON.stringify({placed:placed.expected[0],box})).toBe(true);
 const hidden=await page.evaluate(()=>{
  const box=document.querySelector("#scroller").getBoundingClientRect();
  return [...document.querySelectorAll("[data-shared-presence-overlay] [data-peer-writer]")].map(m=>m.getBoundingClientRect())
   .filter(r=>r.bottom>box.bottom+1||r.top<box.top-1||r.right>box.right+1||r.left<box.left-1).length;
 });
 expect(hidden,"no marker may paint outside the scroll container").toBe(0);
 // Scroll the container just enough to bring the selected text into its visible area.
 await page.evaluate(end=>{
  const box=document.querySelector("#scroller"),text=window.placement.editor.surface.querySelector('[data-rich-text="p"]');
  const walker=document.createTreeWalker(text,4);let node=walker.nextNode(),left=end;while(node&&left>node.textContent.length){left-=node.textContent.length;node=walker.nextNode();}
  const range=document.createRange();range.setStart(node,Math.max(0,left-1));range.setEnd(node,left);
  box.scrollTop+=range.getBoundingClientRect().top-box.getBoundingClientRect().top-40;
 },end);
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 const shown=await geometry(page,"p",end-4,end);
 expect(shown.markers.length).toBeGreaterThan(0);
 expect(near(shown.markers.at(-1).right,shown.expected.at(-1).right)).toBe(true);
});

test.describe("emulated touch",()=>{
 test.use({viewport:{width:390,height:700},hasTouch:true});
 test("markers align on a touch viewport and follow a page scroll",async({page})=>{
  await page.evaluate(()=>{document.body.style.paddingTop="900px";});
  await mount(page,{text:"Touch peer selection "});
  await page.evaluate(()=>scrollTo(0,800));
  await peerSelects(page,"p",0,5);
  const first=await geometry(page,"p",0,5);
  expect(first.markers.length).toBeGreaterThan(0);
  expect(near(first.markers[0].left,first.expected[0].left)&&near(first.markers[0].top,first.expected[0].top)).toBe(true);
  await page.evaluate(()=>scrollBy(0,60));
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const moved=await geometry(page,"p",0,5);
  expect(near(moved.markers[0].top,moved.expected[0].top),JSON.stringify(moved)).toBe(true);
 });
});

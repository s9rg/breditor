// @vitest-environment jsdom
import {afterEach,describe,expect,it,vi} from "vitest";
import {mountRichPagedView,richPagedViewZoomSteps} from "../src/paged_view.js";
import {resolveRichPrintLayout} from "../src/print.js";

const page=resolveRichPrintLayout({}).contentHeightMm*96/25.4;
/** A connected surface laid out with `pages` pages of content at the given zoom-free height. */
function laidOut(pages:number):HTMLElement{
 const surface=document.createElement("div");surface.className="breditor-rich-surface";surface.contentEditable="true";
 document.body.replaceChildren(surface);
 const height=Math.round(page*pages);
 Object.defineProperty(surface,"offsetHeight",{configurable:true,get:()=>height});
 Object.defineProperty(surface,"scrollHeight",{configurable:true,get:()=>height});
 surface.getBoundingClientRect=()=>{const zoom=Number(surface.style.getPropertyValue("zoom")||1),scrolled=window.scrollY;return {top:-scrolled,bottom:height*zoom-scrolled,left:0,right:800,width:800,height:height*zoom,x:0,y:-scrolled,toJSON(){return this;}} as DOMRect;};
 return surface;
}
afterEach(()=>{vi.restoreAllMocks();document.body.replaceChildren();Object.defineProperty(window,"scrollY",{configurable:true,value:0});});
window.matchMedia??=((query:string)=>({matches:false,media:query,addEventListener(){},removeEventListener(){}}) as unknown as MediaQueryList);

describe("paged editing view",()=>{
 it("mounts labelled controls before the surface and reads the measured page count",()=>{
  const surface=laidOut(2.5),view=mountRichPagedView(surface);
  expect(surface.previousElementSibling).toBe(view.controls);
  expect(view.controls.getAttribute("role")).toBe("group");expect(view.controls.getAttribute("aria-label")).toBe("Page view");
  const labels=[...view.controls.querySelectorAll("button,input")].map(e=>e.getAttribute("aria-label"));
  expect(labels).toEqual(["Zoom out","Reset zoom to 100%","Zoom in","Previous page","Page number","Next page"]);
  expect(view.state()).toEqual({page:1,pageCount:3,zoom:100});
  expect(view.controls.textContent).toContain("of 3");
  expect(view.controls.querySelector<HTMLButtonElement>('[aria-label="Previous page"]')!.disabled).toBe(true);
  expect(surface.hasAttribute("data-breditor-print-preview")).toBe(true);
  view.dispose();
 });
 it("navigates by scrolling to a page top without touching focus, and announces the page",()=>{
  const surface=laidOut(3),view=mountRichPagedView(surface),scroll=vi.spyOn(window,"scrollBy").mockImplementation(((options:ScrollToOptions)=>{Object.defineProperty(window,"scrollY",{configurable:true,value:window.scrollY+(options.top??0)});}) as typeof window.scrollBy);
  const focused=document.activeElement;
  view.controls.querySelector<HTMLButtonElement>('[aria-label="Next page"]')!.click();
  expect(scroll).toHaveBeenCalledOnce();expect(scroll.mock.calls[0]?.[0]).toMatchObject({top:expect.closeTo(page,0)});
  expect(view.state().page).toBe(2);expect(document.activeElement).toBe(focused);
  expect(view.controls.querySelector('[role="status"]')!.textContent).toBe("Page 2 of 3");
  // The page-number field jumps and clamps.
  const field=view.controls.querySelector<HTMLInputElement>('[aria-label="Page number"]')!;field.value="9";field.dispatchEvent(new Event("change"));
  expect(view.state().page).toBe(3);expect(view.controls.querySelector<HTMLButtonElement>('[aria-label="Next page"]')!.disabled).toBe(true);
  view.goToPage(0);expect(view.state().page).toBe(1);
  view.dispose();
 });
 it("zooms in fixed steps, keeps the page and restores the surface on dispose",()=>{
  const surface=laidOut(2),view=mountRichPagedView(surface,{zoom:75});
  expect(surface.style.getPropertyValue("zoom")).toBe("0.75");expect(view.state().zoom).toBe(75);
  view.controls.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!.click();expect(view.state().zoom).toBe(90);
  view.controls.querySelector<HTMLButtonElement>('[aria-label="Reset zoom to 100%"]')!.click();expect(view.state().zoom).toBe(100);expect(surface.style.getPropertyValue("zoom")).toBe("");
  view.setZoom(200);expect(view.controls.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!.disabled).toBe(true);
  expect(()=>view.setZoom(105)).toThrow(RangeError);expect(()=>mountRichPagedView(laidOut(1),{zoom:33})).toThrow(RangeError);
  view.dispose();
  expect(surface.style.getPropertyValue("zoom")).toBe("");expect(view.controls.isConnected).toBe(false);expect(surface.hasAttribute("data-breditor-print-preview")).toBe(false);
  expect(richPagedViewZoomSteps).toContain(100);
 });
 it("places controls in a host container and uses the locale",()=>{
  const surface=laidOut(1),host=document.createElement("nav");document.body.append(host);
  const view=mountRichPagedView(surface,{controlsContainer:host,ui:{lang:"de",strings:{pagedViewLabel:"Seiten"}}});
  expect(host.firstElementChild).toBe(view.controls);expect(view.controls.getAttribute("aria-label")).toBe("Seiten");
  view.dispose();
 });
});

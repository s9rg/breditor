// Opt-in paged editing view (docs/PAGINATION_AND_PRINT.md, "Paged editing view"): the editable surface laid out
// at the printable page width with page guides (the print preview), plus zoom and page navigation controls.
// It never changes the document, the selection or focus: navigation only scrolls, and the current page follows
// the scroll position. Page starts come from the print preview measurement, so they are approximate in the same
// way (forced page breaks are exact; automatic breaks ignore break avoidance and browser print scaling).
import {mountRichPrintPreview,type RichPrintLayout,type RichPrintOptions,type RichPrintPreviewMeasurement} from "./print.js";
import {resolveRichUi,type RichUiLocale,type RichUiOptions} from "./ui_locale.js";

/** Zoom steps in percent; the view starts at 100. */
export const richPagedViewZoomSteps:readonly number[]=Object.freeze([50,67,75,90,100,110,125,150,175,200]);

export interface RichPagedViewOptions extends RichPrintOptions {
 /** Chrome catalog for the controls and announcements. */
 readonly ui?:RichUiOptions|RichUiLocale;
 /** Where the controls are inserted; defaults to directly before the surface. */
 readonly controlsContainer?:HTMLElement;
 /** Initial zoom in percent, one of `richPagedViewZoomSteps` (default 100). */
 readonly zoom?:number;
}
export interface RichPagedViewState {
 readonly page:number;
 readonly pageCount:number;
 readonly zoom:number;
}
export interface RichPagedView {
 readonly controls:HTMLElement;
 readonly layout:RichPrintLayout;
 state():RichPagedViewState;
 /** Scroll the given 1-based page into view (clamped). Focus and selection are unchanged. */
 goToPage(page:number):void;
 setZoom(percent:number):void;
 /** Re-measure after a layout change the view could not observe (for example a font load). */
 refresh():void;
 update(options:RichPrintOptions):RichPrintLayout;
 dispose():void;
}

function scrollParent(element:HTMLElement):HTMLElement|null{
 const view=element.ownerDocument.defaultView;
 for(let node=element.parentElement;node;node=node.parentElement){
  const overflow=view?.getComputedStyle(node).overflowY;
  if((overflow==="auto"||overflow==="scroll")&&node.scrollHeight>node.clientHeight)return node;
 }
 return null;
}

/**
 * Mount a paged editing view on a live editor surface (`.breditor-rich-surface` or a shared surface). It mounts
 * the print preview on the surface and adds a labelled control group: zoom out/in, a zoom reset showing the
 * current percentage, previous/next page and a page-number field. Throws if a print preview is already mounted.
 */
export function mountRichPagedView(surface:HTMLElement,options:RichPagedViewOptions={}):RichPagedView{
 if(!surface||typeof surface.setAttribute!=="function")throw new TypeError("Paged view needs an HTMLElement");
 const {ui:uiOption,controlsContainer,zoom:initialZoom=100,...printOptions}=options;
 if(!richPagedViewZoomSteps.includes(initialZoom))throw new RangeError("zoom must be one of richPagedViewZoomSteps");
 if(controlsContainer!==undefined&&typeof controlsContainer.append!=="function")throw new TypeError("controlsContainer must be an HTMLElement");
 const ui=resolveRichUi(uiOption),document=surface.ownerDocument,view=document.defaultView;
 const preview=mountRichPrintPreview(surface,{...printOptions,ui});
 const previousZoom=surface.style.getPropertyValue("zoom");
 let zoom=initialZoom,measurement:RichPrintPreviewMeasurement={contentHeightCssPx:0,pageHeightCssPx:1,pages:[{number:1,topCssPx:0,reason:"start"}]},page=1,disposed=false;

 const controls=document.createElement("div");controls.setAttribute("role","group");controls.setAttribute("aria-label",ui.text("pagedViewLabel"));
 controls.dataset["breditorPagedView"]="";controls.contentEditable="false";
 const button=(label:string,text:string,action:()=>void)=>{const b=document.createElement("button");b.type="button";b.setAttribute("aria-label",label);b.textContent=text;b.addEventListener("click",action);return b;};
 const zoomOut=button(ui.text("pagedZoomOut"),"−",()=>step(-1)),zoomIn=button(ui.text("pagedZoomIn"),"+",()=>step(1));
 const zoomReset=button(ui.text("pagedZoomReset"),"",()=>setZoom(100));
 const previous=button(ui.text("pagedPreviousPage"),"‹",()=>goToPage(page-1)),next=button(ui.text("pagedNextPage"),"›",()=>goToPage(page+1));
 const field=document.createElement("input");field.type="number";field.min="1";field.inputMode="numeric";field.setAttribute("aria-label",ui.text("pagedPageNumber"));
 const total=document.createElement("span");
 const status=document.createElement("span");status.setAttribute("role","status");status.className="breditor-visually-hidden";
 status.style.cssText="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap";
 field.addEventListener("change",()=>{const value=Number(field.value);if(Number.isInteger(value))goToPage(value);else render();});
 field.addEventListener("keydown",event=>{if(event.key==="Enter"){event.preventDefault();const value=Number(field.value);if(Number.isInteger(value))goToPage(value);}});
 controls.append(zoomOut,zoomReset,zoomIn,previous,field,total,next,status);
 if(controlsContainer)controlsContainer.append(controls);else surface.before(controls);

 // Page tops in viewport pixels, accounting for zoom (the preview measures in the surface's CSS pixels).
 const pageTop=(index:number):number=>{
  // The surface padding is the page margin, so a page's paper starts one margin above its content: page 1 at
  // the surface's border edge and every later page one measured page height further down.
  const bounds=surface.getBoundingClientRect(),scale=surface.offsetHeight?bounds.height/surface.offsetHeight:1;
  return bounds.top+(surface.clientTop+(measurement.pages[index]?.topCssPx??0))*scale;
 };
 const viewportTop=():number=>{const parent=scrollParent(surface);return parent?parent.getBoundingClientRect().top:0;};
 const measure=():void=>{
  try{measurement=preview.measure();}catch{/* not connected or printing: keep the last measurement */}
  const top=viewportTop()+1;let current=1;
  for(let i=0;i<measurement.pages.length;i++)if(pageTop(i)<=top)current=i+1;
  page=Math.min(current,measurement.pages.length);
 };
 const render=():void=>{
  const count=measurement.pages.length;
  field.max=String(count);field.value=String(page);total.textContent=ui.text("pagedPageOf",{count:String(count)});
  zoomReset.textContent=ui.text("pagedZoomValue",{percent:String(zoom)});
  const at=richPagedViewZoomSteps.indexOf(zoom);
  zoomOut.disabled=at<=0;zoomIn.disabled=at>=richPagedViewZoomSteps.length-1;
  previous.disabled=page<=1;next.disabled=page>=count;
 };
 const refresh=():void=>{if(disposed)return;measure();render();};
 const announce=():void=>{status.textContent=ui.text("pagedPageStatus",{page:String(page),count:String(measurement.pages.length)});};
 function goToPage(target:number):void{
  if(disposed)return;measure();
  const index=Math.max(1,Math.min(Math.trunc(target),measurement.pages.length))-1,delta=pageTop(index)-viewportTop();
  const parent=scrollParent(surface);
  if(parent)parent.scrollTop+=delta;else view?.scrollBy({top:delta,behavior:"instant"});
  page=index+1;render();announce();
 }
 function setZoom(percent:number):void{
  if(disposed)return;if(!richPagedViewZoomSteps.includes(percent))throw new RangeError("zoom must be one of richPagedViewZoomSteps");
  const keep=page;zoom=percent;surface.style.setProperty("zoom",zoom===100?"":String(zoom/100));
  measure();page=keep;goToPage(keep);
 }
 const step=(direction:1|-1)=>{const at=richPagedViewZoomSteps.indexOf(zoom),target=richPagedViewZoomSteps[at+direction];if(target!==undefined)setZoom(target);};

 const onScroll=():void=>{if(!disposed){measure();render();}};
 const scrollTarget:EventTarget=scrollParent(surface)??view??document;
 scrollTarget.addEventListener("scroll",onScroll,{passive:true});
 const resize=typeof ResizeObserver==="function"?new ResizeObserver(()=>refresh()):undefined;resize?.observe(surface);
 if(zoom!==100)surface.style.setProperty("zoom",String(zoom/100));
 refresh();

 return {
  controls,
  get layout(){return preview.layout;},
  state:()=>({page,pageCount:measurement.pages.length,zoom}),
  goToPage,setZoom,refresh,
  update(next:RichPrintOptions){const layout=preview.update(next);refresh();return layout;},
  dispose(){
   if(disposed)return;disposed=true;
   scrollTarget.removeEventListener("scroll",onScroll);resize?.disconnect();controls.remove();preview.dispose();
   if(previousZoom)surface.style.setProperty("zoom",previousZoom);else surface.style.removeProperty("zoom");
  },
 };
}

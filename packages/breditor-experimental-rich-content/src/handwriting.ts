// Handwritten math input for V6 math embeds (owner decision 2026-12-11): Breditor defines the recognizer interface and
// the ink-capture panel; the host supplies the recognizer. No recognition model ships in the bundle. A reference
// adapter for a host HTTP endpoint and a deterministic test stub are provided.

/** One sampled pen point in CSS pixels of the capture area, with milliseconds since the first stroke began. */
export interface RichInkPoint {readonly x:number;readonly y:number;readonly t:number}
/** The captured ink: the capture area's size and its strokes in drawing order. */
export interface RichInk {readonly width:number;readonly height:number;readonly strokes:readonly (readonly RichInkPoint[])[]}
/** One recognition candidate: LaTeX for the Equation source, best first, with an optional 0–1 confidence. */
export interface RichMathCandidate {readonly latex:string;readonly confidence?:number}
/**
 * The host recognizer. It receives the ink and an abort signal (a newer request, Clear, or the panel closing aborts
 * it) and resolves candidates best first. Breditor checks the result: at most `richInkLimits.candidates` are kept,
 * each must be nonblank LaTeX within the math source limit without NUL or CR; anything else is refused as a whole.
 */
export type RichHandwritingRecognizer=(ink:RichInk,options:{readonly signal:AbortSignal})=>Promise<readonly RichMathCandidate[]>;

export const richInkLimits=Object.freeze({strokes:256,points:8192,candidates:8,latexBytes:8*1024});
const encoder=new TextEncoder();

/** Check a recognizer result; throws `TypeError` for anything outside the contract. */
export function checkedMathCandidates(raw:unknown):readonly RichMathCandidate[]{
 if(!Array.isArray(raw))throw new TypeError("Handwriting recognizer must return an array of candidates");
 const seen=new Set<string>(),out:RichMathCandidate[]=[];
 for(const item of raw.slice(0,richInkLimits.candidates)){
  const c=item as Record<string,unknown>|null;
  if(c===null||typeof c!=="object")throw new TypeError("Handwriting candidate must be an object");
  const latex=c["latex"],confidence=c["confidence"];
  if(typeof latex!=="string"||!latex.trim()||/[\0\r]/.test(latex)||encoder.encode(latex).length>richInkLimits.latexBytes)throw new TypeError("Handwriting candidate LaTeX is invalid");
  if(confidence!==undefined&&(typeof confidence!=="number"||!(confidence>=0&&confidence<=1)))throw new TypeError("Handwriting candidate confidence must be between 0 and 1");
  if(seen.has(latex))continue;seen.add(latex);
  out.push(Object.freeze(confidence===undefined?{latex}:{latex,confidence}));
 }
 return Object.freeze(out);
}

/** The ink as the reference adapter's JSON body (`breditor/ink` version 1; points rounded to 0.1 px and 1 ms). */
export function inkJson(ink:RichInk):string{
 const r=(value:number,step:number)=>step===1?Math.round(value):Math.round(value*10)/10;
 return JSON.stringify({format:"breditor/ink",formatVersion:1,width:r(ink.width,0.1),height:r(ink.height,0.1),strokes:ink.strokes.map(stroke=>stroke.map(p=>[r(p.x,0.1),r(p.y,0.1),Math.round(p.t)]))});
}

/**
 * Reference adapter: POST the ink as `inkJson` to a host recognition endpoint and read `{candidates:[{latex,
 * confidence?}]}`. The endpoint must be `https:` (or `http://localhost` / `127.0.0.1` for development). Requests send
 * no cookies or referrer, carry only the given headers, time out (default 10 s), and read at most 64 KiB.
 */
export function createHttpHandwritingRecognizer(options:{readonly endpoint:string;readonly headers?:Readonly<Record<string,string>>;readonly timeoutMs?:number;readonly fetch?:typeof fetch}):RichHandwritingRecognizer{
 let url:URL;try{url=new URL(options.endpoint);}catch{throw new TypeError("Handwriting endpoint must be an absolute URL");}
 const local=url.protocol==="http:"&&(url.hostname==="localhost"||url.hostname==="127.0.0.1");
 if(url.protocol!=="https:"&&!local||url.username||url.password)throw new TypeError("Handwriting endpoint must be https (or http on localhost) without credentials");
 const timeout=options.timeoutMs??10_000;if(!Number.isInteger(timeout)||timeout<100||timeout>120_000)throw new TypeError("timeoutMs must be an integer from 100 to 120000");
 const headers=Object.freeze({...(options.headers??{})}),send=options.fetch??globalThis.fetch.bind(globalThis);
 return async(ink,{signal})=>{
  const timer=AbortSignal.timeout(timeout),combined=AbortSignal.any([signal,timer]);
  const response=await send(url.href,{method:"POST",headers:{...headers,"content-type":"application/json"},body:inkJson(ink),signal:combined,credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",cache:"no-store"});
  if(!response.ok)throw new Error(`Handwriting recognizer answered ${response.status}`);
  const text=await response.text();if(text.length>64*1024)throw new Error("Handwriting recognizer answer is too large");
  let body:unknown;try{body=JSON.parse(text);}catch{throw new Error("Handwriting recognizer answer is not JSON");}
  return checkedMathCandidates((body as {candidates?:unknown}|null)?.candidates);
 };
}

/**
 * Deterministic test stub (no recognition): the candidates for an ink are `byStrokes[strokeCount]`, else `fallback`.
 * Use it in tests and demos instead of a model.
 */
export function createHandwritingTestStub(byStrokes:Readonly<Record<number,readonly string[]>>,fallback:readonly string[]=[]):RichHandwritingRecognizer{
 return async(ink,{signal})=>{if(signal.aborted)throw signal.reason;return checkedMathCandidates((byStrokes[ink.strokes.length]??fallback).map(latex=>({latex})));};
}

/** Labels of the ink-capture panel (English defaults). */
export interface RichInkCaptureLabels {readonly area:string;readonly recognize:string;readonly clear:string;readonly undo:string;readonly candidates:string;readonly working:string;readonly none:string;readonly failed:string;readonly empty:string}
export const defaultRichInkCaptureLabels:RichInkCaptureLabels=Object.freeze({area:"Handwriting area",recognize:"Recognize",clear:"Clear",undo:"Undo stroke",candidates:"Recognized formulas",working:"Recognizing…",none:"No formula recognized",failed:"Recognition failed",empty:"Write a formula first"});

/** What the ink-capture panel needs from its form: abort on close, and writing a chosen candidate into a field. */
export interface RichInkCapturePort {readonly signal:AbortSignal;set(field:string,value:string):void}

/**
 * Mount the ink-capture panel into `container`: a pointer-drawn canvas (pen, touch or mouse), Undo stroke, Clear and
 * Recognize buttons, and a list of candidate buttons. Choosing a candidate writes its LaTeX into `field` for review and
 * correction before the form is applied; nothing changes the document. Returns the panel element.
 */
export function mountInkCapture(container:HTMLElement,port:RichInkCapturePort,recognizer:RichHandwritingRecognizer,options:{readonly field?:string;readonly labels?:Partial<RichInkCaptureLabels>;readonly width?:number;readonly height?:number}={}):HTMLElement{
 const d=container.ownerDocument,labels={...defaultRichInkCaptureLabels,...options.labels},field=options.field??"source";
 const width=options.width??320,height=options.height??120;
 const root=d.createElement("div");root.className="breditor-ink-capture";root.dataset["inkCapture"]="";
 const canvas=d.createElement("canvas");canvas.width=width;canvas.height=height;canvas.style.touchAction="none";canvas.style.border="1px solid #94a3b8";canvas.style.maxWidth="100%";
 canvas.setAttribute("role","img");canvas.setAttribute("aria-label",labels.area);canvas.dataset["inkArea"]="";
 // Focusable, and focused on pen-down, so the form's keys (Escape cancels) work while drawing.
 canvas.tabIndex=0;
 const button=(text:string,action:string):HTMLButtonElement=>{const b=d.createElement("button");b.type="button";b.textContent=text;b.dataset["inkAction"]=action;return b;};
 const undo=button(labels.undo,"undo"),clear=button(labels.clear,"clear"),recognize=button(labels.recognize,"recognize");
 const status=d.createElement("p");status.setAttribute("aria-live","polite");status.dataset["inkStatus"]="";
 const list=d.createElement("div");list.setAttribute("role","group");list.setAttribute("aria-label",labels.candidates);list.dataset["inkCandidates"]="";
 const bar=d.createElement("div");bar.append(undo,clear,recognize);root.append(canvas,bar,status,list);container.append(root);
 const strokes:RichInkPoint[][]=[];let current:RichInkPoint[]|undefined,start=0,points=0,pending:AbortController|undefined;
 const context=canvas.getContext("2d");
 const draw=():void=>{if(!context)return;context.clearRect(0,0,width,height);context.lineWidth=2;context.lineCap="round";context.strokeStyle="#0f172a";
  for(const stroke of strokes){context.beginPath();stroke.forEach((p,i)=>i?context.lineTo(p.x,p.y):context.moveTo(p.x,p.y));if(stroke.length===1)context.lineTo(stroke[0]!.x+0.1,stroke[0]!.y);context.stroke();}};
 const position=(event:PointerEvent):RichInkPoint=>{const box=canvas.getBoundingClientRect(),sx=box.width?width/box.width:1,sy=box.height?height/box.height:1;
  return Object.freeze({x:Math.min(width,Math.max(0,(event.clientX-box.left)*sx)),y:Math.min(height,Math.max(0,(event.clientY-box.top)*sy)),t:Math.max(0,event.timeStamp-start)});};
 const cancel=():void=>{pending?.abort();pending=undefined;};
 const changed=():void=>{cancel();list.replaceChildren();status.textContent="";};
 canvas.addEventListener("pointerdown",event=>{if(strokes.length>=richInkLimits.strokes||points>=richInkLimits.points){event.stopPropagation();return;}event.preventDefault();event.stopPropagation();canvas.focus({preventScroll:true});canvas.setPointerCapture?.(event.pointerId);if(!strokes.length)start=event.timeStamp;current=[position(event)];points++;strokes.push(current);changed();draw();},{signal:port.signal});
 canvas.addEventListener("pointermove",event=>{if(!current||points>=richInkLimits.points)return;current.push(position(event));points++;draw();},{signal:port.signal});
 for(const type of ["pointerup","pointercancel","lostpointercapture"])canvas.addEventListener(type,()=>{current=undefined;},{signal:port.signal});
 undo.addEventListener("click",()=>{const removed=strokes.pop();points-=removed?.length??0;changed();draw();},{signal:port.signal});
 clear.addEventListener("click",()=>{strokes.length=0;points=0;changed();draw();},{signal:port.signal});
 recognize.addEventListener("click",()=>{
  if(!strokes.length){status.textContent=labels.empty;return;}
  cancel();const controller=new AbortController();pending=controller;list.replaceChildren();status.textContent=labels.working;root.dataset["inkState"]="working";
  const ink:RichInk=Object.freeze({width,height,strokes:Object.freeze(strokes.map(stroke=>Object.freeze([...stroke])))});
  let result:Promise<readonly RichMathCandidate[]>;
  try{result=Promise.resolve(recognizer(ink,{signal:controller.signal})).then(checkedMathCandidates);}catch(error){result=Promise.reject(error);}
  result.then(candidates=>{
   if(pending!==controller||port.signal.aborted)return;pending=undefined;root.dataset["inkState"]="ready";
   status.textContent=candidates.length?"":labels.none;
   for(const candidate of candidates){const choice=button(candidate.latex,"candidate");choice.dataset["inkCandidate"]=candidate.latex;
    choice.addEventListener("click",()=>{port.set(field,candidate.latex);for(const other of list.children)other.setAttribute("aria-pressed",String(other===choice));},{signal:port.signal});list.append(choice);}
  },()=>{if(pending!==controller||port.signal.aborted)return;pending=undefined;root.dataset["inkState"]="error";status.textContent=labels.failed;});
 },{signal:port.signal});
 port.signal.addEventListener("abort",cancel,{once:true});
 return root;
}

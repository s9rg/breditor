/**
 * Rich V6 embed host renderers (docs/RICH_LANGUAGE_V6.md slice 12b). Breditor never bundles or loads a math engine
 * or Mermaid: the host passes the engine it already ships, and these adapters call it with locked-down options and
 * return a `RichEmbedHost` renderer (`math` / `mermaid`). A failed render returns false, so the source fallback stays.
 *
 * - Math: a KaTeX-compatible `renderToString(source, options)`. `trust` is always false (no `\href`, `\url`,
 *   `\includegraphics` or HTML extensions), `throwOnError` true (an error keeps the source), and `maxSize` /
 *   `maxExpand` are bounded so one formula cannot exhaust the page.
 * - Mermaid: `initialize` is called once with `securityLevel: "strict"` and `startOnLoad: false`; the SVG it returns
 *   is shown through an `<img>` with a `blob:` object URL (allowed by the documented `img-src 'self' blob:`), so even
 *   a renderer bug can never run script in the page. If the image cannot load, the source fallback comes back.
 *   `initialize` sets Mermaid's global configuration: create one adapter per Mermaid instance.
 */

/** The KaTeX subset the math adapter uses. */
export interface RichKatexLike {
 renderToString(source:string,options:Readonly<Record<string,unknown>>):string;
}
/** The Mermaid subset the diagram adapter uses (Mermaid 10+). */
export interface RichMermaidLike {
 initialize(config:Readonly<Record<string,unknown>>):void;
 render(id:string,source:string):Promise<{readonly svg:string}>;
}
export interface RichMathRendererOptions {
 /** Display (block) style; inline math (slice 12c) uses false. Default true. */
 readonly displayMode?:boolean;
 /** KaTeX `output`; default `htmlAndMathml` (visual HTML plus MathML for assistive technology). */
 readonly output?:"html"|"mathml"|"htmlAndMathml";
 /** Extra macros (names `\name`, values without `\href`-style trust). */
 readonly macros?:Readonly<Record<string,string>>;
 /** KaTeX's stylesheet as a constructed `CSSStyleSheet`, adopted into a shadow root the target lives in (inline math
  * renders inside one, where the page's own stylesheets do not reach). */
 readonly stylesheet?:CSSStyleSheet;
}
export type RichEmbedRenderer=(source:string,target:HTMLElement)=>boolean|Promise<boolean>;

const macroName=/^\\[A-Za-z]{1,32}$/;
/** A `RichEmbedHost.math` renderer over a host KaTeX. */
export function createKatexMathRenderer(katex:RichKatexLike,options:RichMathRendererOptions={}):RichEmbedRenderer{
 if(!katex||typeof katex.renderToString!=="function")throw new TypeError("createKatexMathRenderer needs an object with renderToString");
 const output=options.output??"htmlAndMathml";
 if(!["html","mathml","htmlAndMathml"].includes(output))throw new TypeError("output must be html, mathml or htmlAndMathml");
 const macros=Object.freeze({...(options.macros??{})});
 for(const [name,value]of Object.entries(macros))if(!macroName.test(name)||typeof value!=="string"||value.length>1024)throw new TypeError(`Invalid math macro ${JSON.stringify(name)}`);
 const settings=Object.freeze({displayMode:options.displayMode??true,output,throwOnError:true,trust:false,strict:"ignore",maxSize:20,maxExpand:500,macros});
 return (source,target)=>{
  let html:string;
  // A fresh macros copy per call: KaTeX `\gdef` writes into it, and one formula must not change the next.
  try{html=katex.renderToString(source,{...settings,macros:{...macros}});}catch{return false;}
  if(typeof html!=="string")return false;
  const root=target.getRootNode();
  if(options.stylesheet&&typeof ShadowRoot!=="undefined"&&root instanceof ShadowRoot&&!root.adoptedStyleSheets.includes(options.stylesheet))root.adoptedStyleSheets=[...root.adoptedStyleSheets,options.stylesheet];
  target.innerHTML=html;target.dataset["embedRenderer"]="math";
  return true;
 };
}

let diagrams=0;
/** A `RichEmbedHost.mermaid` renderer over a host Mermaid, always `securityLevel: "strict"`. */
export function createMermaidDiagramRenderer(mermaid:RichMermaidLike,options:{readonly theme?:"default"|"neutral"|"dark"|"forest"}={}):RichEmbedRenderer{
 if(!mermaid||typeof mermaid.initialize!=="function"||typeof mermaid.render!=="function")throw new TypeError("createMermaidDiagramRenderer needs an object with initialize and render");
 const theme=options.theme??"default";
 if(!["default","neutral","dark","forest"].includes(theme))throw new TypeError("theme must be default, neutral, dark or forest");
 mermaid.initialize({startOnLoad:false,securityLevel:"strict",theme,htmlLabels:false,flowchart:{htmlLabels:false}});
 return async(source,target)=>{
  let svg:string;
  try{svg=(await mermaid.render(`breditor-mermaid-${++diagrams}`,source)).svg;}catch{return false;}
  if(typeof svg!=="string"||!/^\s*<svg[\s>]/i.test(svg))return false;
  const document=target.ownerDocument,urls=document.defaultView?.URL;
  if(typeof urls?.createObjectURL!=="function")return false;
  const image=document.createElement("img"),previous=[...target.childNodes];
  // An image context never runs script or loads subresources from the SVG.
  const url=urls.createObjectURL(new Blob([svg],{type:"image/svg+xml"}));
  // Named by the embed's figure once it is placed there (the live editor inserts the target after a render settles).
  image.addEventListener("load",()=>{urls.revokeObjectURL(url);if(!image.alt)image.alt=image.closest("figure")?.getAttribute("aria-label")??"";},{once:true});
  // A refused or undecodable image restores the source fallback rather than a broken image.
  image.addEventListener("error",()=>{urls.revokeObjectURL(url);if(target.contains(image)){target.replaceChildren(...previous);delete target.dataset["embedRenderer"];}},{once:true});
  image.src=url;image.alt=target.closest("figure")?.getAttribute("aria-label")??"";image.decoding="async";
  image.className="breditor-embed-diagram";
  target.replaceChildren(image);target.dataset["embedRenderer"]="mermaid";
  return true;
 };
}

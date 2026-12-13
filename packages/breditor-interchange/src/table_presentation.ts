// Rich V6 slice 4: table and cell presentation in interchange (mirrors Rust `table_presentation.rs`).
import {property,type Element} from "./wire.js";

/** Closed palette tokens, code order (code 1 is gray). */
export const presentationPalette=["gray","brown","orange","yellow","green","blue","purple","red"] as const;
/** Light value of each palette token: what HTML and DOCX write, and what import measures against. */
export const presentationPaletteLight=[0xe8eaed,0xeee0da,0xfbe4d0,0xfdf3c4,0xdcf0dc,0xdbe8fb,0xebe0f7,0xfbdcdc] as const;
export interface PresentationField {readonly key:string;readonly property:string;readonly tokens:readonly string[];readonly cell:boolean}
const palette:readonly string[]=presentationPalette;
export const cellPresentationFields:readonly PresentationField[]=[
  {key:"verticalAlign",property:"cell-vertical-align",tokens:["top","middle","bottom"],cell:true},
  {key:"fill",property:"cell-fill",tokens:palette,cell:true},
  {key:"padding",property:"cell-padding",tokens:["compact","normal","relaxed"],cell:true},
];
export const tablePresentationFields:readonly PresentationField[]=[
  {key:"captionSide",property:"caption-side",tokens:["top","bottom"],cell:false},
  {key:"border",property:"table-border",tokens:["none","light","normal","strong"],cell:false},
  {key:"background",property:"table-background",tokens:palette,cell:false},
  {key:"width",property:"table-width",tokens:["auto","full"],cell:false},
];
const hex=(value:number)=>`#${value.toString(16).padStart(6,"0")}`;
export const field=(key:string)=>[...cellPresentationFields,...tablePresentationFields].find(f=>f.key===key)!;
/** The stored token of a node's field, if any. */
export function presentationToken(node:Element,f:PresentationField):string|undefined{
  const code=property(node,f.property);return typeof code==="number"&&Number.isInteger(code)?f.tokens[code-1]:undefined;
}
/** Exported CSS of one non-default token; default tokens export nothing. Identical to the native exporter. */
export function presentationCss(f:PresentationField,token:string):string|undefined{
  switch(f.key){
    case "verticalAlign":return token==="middle"||token==="bottom"?`vertical-align:${token}`:undefined;
    case "fill":case "background":{const i=palette.indexOf(token);return i>=0?`background-color:${hex(presentationPaletteLight[i]!)}`:undefined;}
    case "padding":return token==="compact"?"padding:2px 4px":token==="relaxed"?"padding:8px 12px":undefined;
    case "border":return token==="none"?"border:none":token==="light"?"border:1px solid #c8ccd0":token==="strong"?"border:2px solid #24292f":undefined;
    case "width":return token==="full"?"width:100%":undefined;
    default:return undefined;
  }
}
/** Declarations of a stored cell or table, in field order (the caption side goes on the caption). */
export function presentationDeclarations(node:Element,cell:boolean):string[]{
  const fields=cell?cellPresentationFields:tablePresentationFields.filter(f=>f.key!=="captionSide");
  return fields.flatMap(f=>{const token=presentationToken(node,f),css=token===undefined?undefined:presentationCss(f,token);return css?[css]:[];});
}
/** Whether a table or any of its cells stores a presentation token (Markdown then keeps exact HTML). */
export function hasTablePresentation(table:Element):boolean{
  // Default tokens export nothing, so they never force the HTML fallback.
  return captionAbove(table)||presentationDeclarations(table,false).length>0||table.children.some(row=>row.kind==="element"&&row.children.some(cell=>cell.kind==="element"&&presentationDeclarations(cell,true).length>0));
}
export const captionAbove=(table:Element)=>presentationToken(table,field("captionSide"))==="top";

// DOCX (twips; 1px = 15 twips; border sizes in eighths of a point).
export const docxTableCaptionStyles={1:"BreditorTableCaptionAbove",2:"BreditorTableCaptionBelow"} as const;
export const docxLayoutTableStyle="BreditorLayoutTable";
const docxPadding:Readonly<Record<string,readonly [number,number]>>={compact:[30,60],relaxed:[120,180]};
const docxBorders:Readonly<Record<string,string>>={none:"nil",light:"single:4:C8CCD0",strong:"single:12:24292F"};
/** `<w:tcPr>` children for a stored cell, in schema order: `shd`, `tcMar`, `vAlign` (shade overrides `headerShade`). */
export function docxCellPresentation(cell:Element):{shd?:string;tcMar?:string;vAlign?:string}{
  const fill=presentationToken(cell,field("fill")),padding=presentationToken(cell,field("padding")),vertical=presentationToken(cell,field("verticalAlign"));
  const out:{shd?:string;tcMar?:string;vAlign?:string}={};
  if(fill!==undefined)out.shd=`<w:shd w:val="clear" w:color="auto" w:fill="${hex(presentationPaletteLight[palette.indexOf(fill)]!).slice(1).toUpperCase()}"/>`;
  const margin=padding===undefined?undefined:docxPadding[padding];
  if(margin)out.tcMar=`<w:tcMar>${[["top",0],["left",1],["bottom",0],["right",1]].map(([side,i])=>`<w:${side} w:w="${margin[i as number]}" w:type="dxa"/>`).join("")}</w:tcMar>`;
  if(vertical==="middle"||vertical==="bottom")out.vAlign=`<w:vAlign w:val="${vertical==="middle"?"center":"bottom"}"/>`;
  return out;
}
/** A stored table's `<w:tblBorders>` side (or undefined for the export's normal border), `<w:shd>` and full width. */
export function docxTablePresentation(table:Element):{border?:(side:string)=>string;shd?:string;full:boolean}{
  const border=presentationToken(table,field("border")),background=presentationToken(table,field("background"));
  const spec=border===undefined?undefined:docxBorders[border];
  const out:{border?:(side:string)=>string;shd?:string;full:boolean}={full:presentationToken(table,field("width"))==="full"};
  if(spec==="nil")out.border=side=>`<w:${side} w:val="nil"/>`;
  else if(spec){const [val,size,color]=spec.split(":");out.border=side=>`<w:${side} w:val="${val}" w:sz="${size}" w:space="0" w:color="${color}"/>`;}
  if(background!==undefined)out.shd=`<w:shd w:val="clear" w:color="auto" w:fill="${hex(presentationPaletteLight[palette.indexOf(background)]!).slice(1).toUpperCase()}"/>`;
  return out;
}
/** Import: a DOCX fill (`RRGGBB`) as a palette token, reporting as `color` does. */
export function docxFill(fill:string|undefined,b:{loss(code:"table-cell-style"|"style-approximation"):void}):string|undefined{
  if(fill===undefined||!/^[0-9A-Fa-f]{6}$/.test(fill))return undefined;
  return paletteToken(Number.parseInt(fill,16),b);
}
/** Import: stored cell codes from DOCX `vAlign`, `shd` fill and `tcMar` (average of the four sides). */
export function docxImportCell(vAlign:string|undefined,fill:string|undefined,margins:readonly number[],b:{loss(code:"table-cell-style"|"style-approximation"):void}):Record<string,number>{
  const vertical=vAlign==="center"?"middle":vAlign==="bottom"?"bottom":undefined;
  let padding:string|undefined;
  if(margins.length){const px=margins.reduce((x,y)=>x+y,0)/margins.length/15;padding=px<4?"compact":px>=7?"relaxed":undefined;
    const exact=padding!==undefined&&margins.length===4&&margins.every((m,i)=>m===docxPadding[padding!]![i%2]);if(padding!==undefined&&!exact)b.loss("style-approximation");}
  return {...code(field("verticalAlign"),vertical),...code(field("fill"),docxFill(fill,b)),...code(field("padding"),padding)};
}
/** Import: stored table codes from one `tblBorders` side (`top`), the table `shd` and a 100% `tblW`. */
export function docxImportTable(top:{val:string|undefined;size:number|undefined;color:string|undefined}|undefined,fill:string|undefined,full:boolean,b:{loss(code:"table-cell-style"|"style-approximation"):void}):Record<string,number>{
  let border:string|undefined;
  if(top){
    if(top.val==="nil"||top.val==="none")border="none";
    else if(top.val==="single"&&top.size===4&&top.color?.toUpperCase()==="C8CCD0")border="light";
    else if(top.val==="single"&&top.size===12&&top.color?.toUpperCase()==="24292F")border="strong";
    else if((top.size??4)>=12){border="strong";b.loss("style-approximation");}
  }
  return {...code(field("border"),border),...code(field("background"),docxFill(fill,b)),...code(field("width"),full?"full":undefined)};
}

// CIEDE2000 (Sharma, Wu and Dalal 2005) over sRGB → CIE Lab (D65).
function lab(value:number):[number,number,number]{
  const lin=(c:number)=>{c/=255;return c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4;};
  const r=lin(value>>16&255),g=lin(value>>8&255),b=lin(value&255);
  const x=(0.4124564*r+0.3575761*g+0.1804375*b)/0.95047,y=0.2126729*r+0.7151522*g+0.072175*b,z=(0.0193339*r+0.119192*g+0.9503041*b)/1.08883;
  const f=(t:number)=>t>216/24389?Math.cbrt(t):(24389/27*t+16)/116;
  return [116*f(y)-16,500*(f(x)-f(y)),200*(f(y)-f(z))];
}
export function ciede2000(a:number,b:number):number{
  const [l1,a1,b1]=lab(a),[l2,a2,b2]=lab(b),rad=Math.PI/180;
  const c1=Math.hypot(a1,b1),c2=Math.hypot(a2,b2),cm=(c1+c2)/2,g=0.5*(1-Math.sqrt(cm**7/(cm**7+25**7)));
  const ap1=(1+g)*a1,ap2=(1+g)*a2,cp1=Math.hypot(ap1,b1),cp2=Math.hypot(ap2,b2);
  const hue=(x:number,y:number)=>{if(x===0&&y===0)return 0;const h=Math.atan2(y,x)/rad;return h<0?h+360:h;};
  const h1=hue(ap1,b1),h2=hue(ap2,b2),dl=l2-l1,dc=cp2-cp1;
  let dh=0;if(cp1*cp2!==0){dh=h2-h1;if(dh>180)dh-=360;else if(dh<-180)dh+=360;}
  const dH=2*Math.sqrt(cp1*cp2)*Math.sin(dh*rad/2),lm=(l1+l2)/2,cpm=(cp1+cp2)/2;
  let hm=h1+h2;if(cp1*cp2!==0){if(Math.abs(h1-h2)>180)hm+=hm<360?360:-360;hm/=2;}
  const t=1-0.17*Math.cos((hm-30)*rad)+0.24*Math.cos(2*hm*rad)+0.32*Math.cos((3*hm+6)*rad)-0.2*Math.cos((4*hm-63)*rad);
  const sl=1+0.015*(lm-50)**2/Math.sqrt(20+(lm-50)**2),sc=1+0.045*cpm,sh=1+0.015*cpm*t;
  const rt=-2*Math.sqrt(cpm**7/(cpm**7+25**7))*Math.sin(60*Math.exp(-(((hm-275)/25)**2))*rad);
  return Math.sqrt((dl/sl)**2+(dc/sc)**2+(dH/sh)**2+rt*(dc/sc)*(dH/sh));
}
/** Largest CIEDE2000 distance at which a colour still maps to a palette token. */
export const paletteMaxDistance=25;
/**
 * The nearest palette token of an sRGB value: exact, approximate (reported), `"none"` for white or a
 * colour nearer white than every token (silent: Word and HTML write white cell backgrounds), or
 * undefined past ΔE 25 (dropped, reported).
 */
export function nearestPalette(value:number):{token:string;exact:boolean}|"none"|undefined{
  let best=-1,distance=Infinity;
  for(const [i,candidate]of presentationPaletteLight.entries()){const d=ciede2000(value,candidate);if(d<distance){distance=d;best=i;}}
  if(presentationPaletteLight[best]!==value&&ciede2000(value,0xffffff)<distance)return "none";
  return distance>paletteMaxDistance?undefined:{token:palette[best]!,exact:presentationPaletteLight[best]===value};
}
/** A colour as a palette token, reporting approximations and drops as `table-cell-style` (RICH_TABLES.md). */
export function paletteToken(value:number,b:{loss(code:"table-cell-style"):void}):string|undefined{
  const near=nearestPalette(value);if(near==="none")return undefined;if(!near){b.loss("table-cell-style");return undefined;}
  if(!near.exact)b.loss("table-cell-style");return near.token;
}

/** Stored property of one field's token (empty when absent). */
export const code=(f:PresentationField,token:string|undefined):Record<string,number>=>token===undefined?{}:{[`breditor/${f.property}`]:f.tokens.indexOf(token)+1};

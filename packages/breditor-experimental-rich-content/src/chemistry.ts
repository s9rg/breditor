// Chemistry input for V6 math embeds (docs/RICH_LANGUAGE_V6.md slice 12, chemistry and numbering): an mhchem-style
// `\ce{…}` subset that Breditor expands into plain LaTeX before any host math renderer sees it, so a host KaTeX build
// without the mhchem extension still shows formulas, and the stored source keeps the author's `\ce{H2O}`.

/** The longest `\ce{…}` body expanded (characters). */
export const richChemistryMaxLength=1024;
const states=new Set(["aq","s","l","g"]);
const arrows:readonly (readonly [string,string])[]=[["<=>","\\rightleftharpoons"],["<->","\\leftrightarrow"],["->","\\rightarrow"],["<-","\\leftarrow"]];

/**
 * Translate one `\ce{…}` body into LaTeX, or `undefined` when it uses anything outside the subset:
 * element symbols (`H`, `Na`), subscripted counts (`H2O`, `(OH)2`, `[Fe(CN)6]`), leading coefficients (`2H2`),
 * charges (`Na+`, `Fe3+`, `SO4^2-`), states `(aq)`, `(s)`, `(l)`, `(g)`, `+` between species, arrows `->`, `<-`,
 * `<->`, `<=>`, and `.` or `*` for a hydrate dot. Separate species with spaces.
 */
export function chemistryToLatex(body:string):string|undefined{
 if(body.length>richChemistryMaxLength)return undefined;
 const out:string[]=[];
 let i=0;
 const at=(offset=0):string=>body[i+offset]??"";
 const ends=(index:number):boolean=>index>=body.length||/\s/.test(body[index]!);
 // A charge sign ends its species, or is followed by a state such as `(aq)`.
 const chargeEnds=(index:number):boolean=>ends(index)||states.has(/^\(([a-z]+)\)/.exec(body.slice(index))?.[1]??"");
 while(i<body.length){
  const c=at();
  if(/\s/.test(c)){i++;continue;}
  const arrow=arrows.find(([token])=>body.startsWith(token,i));
  if(arrow){out.push(arrow[1]);i+=arrow[0].length;continue;}
  if(c==="+"&&ends(i+1)){out.push("+");i++;continue;}
  // One species: an optional coefficient, then formula parts until whitespace.
  const parts:string[]=[];
  const coefficient=/^[0-9]+/.exec(body.slice(i))?.[0];
  if(coefficient&&/[A-Z([]/.test(body[i+coefficient.length]??"")){parts.push(coefficient);i+=coefficient.length;}
  let formula=false;
  while(i<body.length&&!/\s/.test(at())){
   const ch=at();
   if(/[A-Z]/.test(ch)){const symbol=/^[A-Z][a-z]?/.exec(body.slice(i))![0];parts.push(`\\mathrm{${symbol}}`);i+=symbol.length;formula=true;}
   else if(ch==="("||ch==="["){
    const close=ch==="("?")":"]";let end=-1;
    for(let j=i,depth=0;j<body.length;j++){if(body[j]===ch)depth++;else if(body[j]===close&&--depth===0){end=j;break;}}
    if(end<0)return undefined;
    const inner=body.slice(i+1,end);
    if(ch==="("&&states.has(inner)){parts.push(`\\,(\\mathrm{${inner}})`);i=end+1;continue;}
    const translated=chemistryToLatex(inner);if(translated===undefined||!inner.trim()||/\s/.test(inner))return undefined;
    parts.push(ch==="("?`(${translated})`:`[${translated}]`);i=end+1;formula=true;
   }
   else if(/[0-9]/.test(ch)&&formula){
    const digits=/^[0-9]+/.exec(body.slice(i))![0],after=i+digits.length;
    // Digits then a final sign are a charge (`Fe3+`); otherwise a count.
    if((body[after]==="+"||body[after]==="-")&&chargeEnds(after+1)){parts.push(`^{${digits}${body[after]}}`);i=after+1;}
    else{parts.push(`_{${digits}}`);i=after;}
   }
   else if(ch==="^"){const charge=/^\^([0-9]*[+-])/.exec(body.slice(i));if(!charge||!formula)return undefined;parts.push(`^{${charge[1]}}`);i+=charge[0].length;}
   else if((ch==="+"||ch==="-")&&formula&&chargeEnds(i+1)){parts.push(`^{${ch}}`);i++;}
   else if((ch==="."||ch==="*")&&formula){parts.push("\\cdot ");i++;formula=false;
    const count=/^[0-9]+/.exec(body.slice(i))?.[0];if(count){parts.push(count);i+=count.length;}}
   else return undefined;
  }
  if(!formula&&!parts.length)return undefined;
  out.push(parts.join(""));
 }
 return out.length?out.join(" "):undefined;
}

/** The `\ce{…}` body when `source` is exactly one chemistry formula (the Equation control's chemistry mode). */
export function chemistryBody(source:string):string|undefined{
 const match=/^\\ce\{([^{}]*)\}$/.exec(source.trim());return match?match[1]:undefined;
}

/**
 * Replace every `\ce{…}` in a LaTeX source with its expansion. A body outside the subset (or with braces) is left as
 * written, so the host renderer fails on it and the source stays visible.
 */
export function expandChemistry(source:string):string{
 if(!source.includes("\\ce"))return source;
 return source.replace(/\\ce\{([^{}]*)\}/g,(whole,body:string)=>{const latex=chemistryToLatex(body);return latex===undefined?whole:`{${latex}}`;});
}

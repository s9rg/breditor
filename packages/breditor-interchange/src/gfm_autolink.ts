/**
 * GFM extended autolinks exactly as the GFM 0.29 spec (section 6.9) and cmark-gfm define them, for
 * `importMarkdown(source, {gfm: true})`. Unlike the editor's typed `autolink-v1` rule (`autolink.ts`),
 * which the default `autolinks: true` mirrors, this follows GitHub:
 *
 * - `www.` literals target `http://www.…`; `http://`, `https://` and `ftp://` literals keep their text
 *   as the target (no path repair); email addresses target `mailto:…`;
 * - a `www.`/URL literal starts at the start of the text or after whitespace, `*`, `_`, `~` or `(`, and
 *   needs a valid domain: segments of letters, digits, `_` and `-` separated by `.`, at least one `.`,
 *   and no `_` in the last two segments;
 * - the link ends at whitespace or `<`; trailing `?`, `!`, `.`, `,`, `:`, `*`, `_` and `~`, a trailing
 *   `)` without its `(`, and a trailing entity-like `&name;` are not part of it;
 * - an email is `[A-Za-z0-9.+_-]+@` and a domain of letters, digits, `-` and `_` with at least one `.`,
 *   whose last character is not `-` or `_`.
 *
 * The URL policy is not applied here: every target still passes the one HTML link policy, so `ftp:` and
 * `mailto:` links are refused (`unsafe-link`) for owners whose policy does not admit them.
 */
export interface GfmAutolink {readonly start:number;readonly end:number;readonly href:string}
const boundary=/[\s*_~(]/u;
const domainChar=/[\p{L}\p{N}_-]/u;
function domainLength(text:string,start:number):number {
  let i=start;
  while(i<text.length&&(domainChar.test(text[i]!)||text[i]==="."))i++;
  return i-start;
}
function validDomain(domain:string):boolean {
  const segments=domain.split(".");
  if(segments.length<2||segments.some(s=>!s))return false;
  return !segments.slice(-2).some(s=>s.includes("_"));
}
/** The end of an extended `www.`/URL autolink starting at `start` whose domain starts at `domainStart`. */
function linkEnd(text:string,start:number,domainStart:number):number|null {
  let end=domainStart+domainLength(text,domainStart);
  while(end<text.length&&!/\s/u.test(text[end]!)&&text[end]!=="<")end++;
  // Trailing punctuation, unbalanced closing parentheses and an entity-like suffix are not part of it.
  // Parentheses are counted once and kept current, and the entity check scans back from the end only,
  // so trimming is linear in the link length.
  let opens=0,closes=0;
  for(let i=start;i<end;i++){if(text[i]==="(")opens++;else if(text[i]===")")closes++;}
  while(end>start){
    const last=text[end-1]!;
    if("?!.,:*_~".includes(last)){end--;continue;}
    if(last===")"&&opens<closes){end--;closes--;continue;}
    if(last===";"){
      let i=end-2;while(i>start&&/[A-Za-z0-9]/.test(text[i]!))i--;
      if(i<end-2&&i>=start&&text[i]==="&"){for(let j=i;j<end;j++){if(text[j]==="(")opens--;else if(text[j]===")")closes--;}end=i;continue;}
    }
    break;
  }
  const domain=text.slice(domainStart,domainStart+Math.min(domainLength(text,domainStart),end-domainStart));
  return end>domainStart&&validDomain(domain.replace(/\.$/,""))?end:null;
}
function email(text:string,at:number):GfmAutolink|null {
  let start=at;
  while(start>0&&/[A-Za-z0-9.+_-]/.test(text[start-1]!))start--;
  if(start===at)return null;
  let end=at+1;
  while(end<text.length&&/[A-Za-z0-9._-]/.test(text[end]!))end++;
  while(end>at+1&&text[end-1]==="."){end--;}
  const domain=text.slice(at+1,end);
  if(!domain.includes(".")||/[-_]$/.test(domain)||domain.split(".").some(s=>!s))return null;
  return {start,end,href:`mailto:${text.slice(start,end)}`};
}
/**
 * Every GFM extended autolink in one text node, in order and not overlapping. `startOk` says whether
 * offset 0 is a valid left boundary (the start of the inline content, or after whitespace or an
 * emphasis delimiter in the preceding token).
 */
export function gfmAutolinks(text:string,startOk:boolean):GfmAutolink[] {
  const found:GfmAutolink[]=[];
  for(let i=0;i<text.length;){
    const left=i===0?startOk:boundary.test(text[i-1]!);
    let link:GfmAutolink|null=null;
    if(left){
      // Prefixes are case-sensitive, as in cmark-gfm.
      const lower=text.slice(i,i+8);
      if(lower.startsWith("www.")){const end=linkEnd(text,i,i);if(end!==null)link={start:i,end,href:`http://${text.slice(i,end)}`};}
      else{
        const scheme=/^(?:https?|ftp):\/\//.exec(lower);
        if(scheme){const end=linkEnd(text,i,i+scheme[0].length);if(end!==null)link={start:i,end,href:text.slice(i,end)};}
      }
    }
    if(link){found.push(link);i=link.end;continue;}
    i++;
  }
  // Email addresses in the text between URL links.
  const out:GfmAutolink[]=[];let from=0;
  for(const link of [...found,{start:text.length,end:text.length,href:""}]){
    for(let at=text.indexOf("@",from);at>=0&&at<link.start;at=text.indexOf("@",at+1)){
      const address=email(text,at);
      if(address&&address.start>=from&&address.end<=link.start){out.push(address);at=address.end;from=address.end;}
    }
    if(link.href)out.push(link);
    from=link.end;
  }
  return out;
}

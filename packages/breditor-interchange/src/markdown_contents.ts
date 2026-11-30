/**
 * Opt-in Markdown contents section (`exportMarkdown(json, {contents})`, docs/RICH_INTERCHANGE.md).
 *
 * Breditor has no table-of-contents block in the document: like the DOCX `contents` option and the
 * static HTML `tableOfContents` option, the contents is generated navigation the export option
 * declares (title and heading level range). Heading selection and labels follow the static HTML
 * contents (headings in document order, including nested ones; direct text, trimmed, bounded to 512
 * UTF-16 units with `…` marking a cut, "Untitled heading" when empty; at most 512 entries).
 *
 * Each entry links to the id a GFM renderer generates for the heading, so no id is written into the
 * Markdown. `GithubSlugger` reproduces GitHub's algorithm (and the `github-slugger` package used by
 * remark/rehype, MDX, Docusaurus and others): lowercase the heading's rendered text, delete every
 * character that is not a letter, mark, decimal digit, connector punctuation (`_`), `-` or a space,
 * turn each space into `-`, and de-duplicate within the document by appending `-1`, `-2`, … (skipping
 * a suffix another heading already produced).
 */
import {fail} from "./budget.js";

export interface ResolvedMarkdownContents {readonly title:string;readonly minLevel:number;readonly maxLevel:number}
export const markdownContentsLimits=Object.freeze({entries:512,labelUnits:512,titleChars:256});
const defaultTitle="Table of contents";
const loneSurrogate=/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const level=(v:unknown):v is number=>typeof v==="number"&&Number.isInteger(v)&&v>=1&&v<=6;
const optionKeys=new Set(["contents"]),contentsKeys=new Set(["title","minLevel","maxLevel","position"]);
const plainRecord=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==="object"&&!Array.isArray(v);

/** Validate `exportMarkdown`'s options before the source is read. */
export function resolveMarkdownExport(value:unknown):ResolvedMarkdownContents|undefined {
  if(value===undefined)return undefined;
  if(!plainRecord(value)||Object.keys(value).some(k=>!optionKeys.has(k)))fail("unsupported-content");
  const contents=value["contents"];
  if(contents===undefined||contents===false)return undefined;
  if(contents===true)return Object.freeze({title:defaultTitle,minLevel:1,maxLevel:6});
  if(!plainRecord(contents)||Object.keys(contents).some(k=>!contentsKeys.has(k)))fail("unsupported-content");
  const {title,minLevel=1,maxLevel=6,position="start"}=contents;
  if(title!==undefined&&(typeof title!=="string"||!title.trim()||title.length>markdownContentsLimits.titleChars||loneSurrogate.test(title)||/[\u0000-\u001F\u007F]/.test(title)))fail("unsupported-content");
  if(!level(minLevel)||!level(maxLevel)||minLevel>maxLevel||position!=="start")fail("unsupported-content");
  return Object.freeze({title:((title as string|undefined)??defaultTitle).trim(),minLevel,maxLevel});
}

/** The static HTML contents label rule: direct text only, trimmed, bounded, never empty. */
export function markdownContentsLabel(texts:readonly string[]):string {
  const max=markdownContentsLimits.labelUnits;let label="";
  for(const text of texts){
    const chunk=label.length===0?text.trimStart():text;
    label+=chunk.slice(0,max+1-label.length);
    if(label.length>max)break;
  }
  const truncated=label.length>max;
  label=label.slice(0,max).replace(/[\uD800-\uDBFF]$/,"").trim();
  return label?label+(truncated?"…":""):"Untitled heading";
}

/** Characters GitHub keeps in a heading id: `[\p{Word}\- ]` (Ruby's `\p{Word}` is L, M, Nd, Pc). */
const removed=/[^\p{L}\p{M}\p{Nd}\p{Pc}\- ]/gu;
/** GitHub-compatible heading ids for one document, in document order. */
export class GithubSlugger {
  #seen=new Map<string,number>();
  /** The id for the next heading whose rendered text is `text`. Can be empty (e.g. emoji only). */
  slug(text:string):string {
    const base=text.toLowerCase().replace(removed,"").replace(/ /g,"-");
    let result=base;
    while(this.#seen.has(result)){const count=this.#seen.get(base)!+1;this.#seen.set(base,count);result=`${base}-${count}`;}
    this.#seen.set(result,0);
    return result;
  }
}

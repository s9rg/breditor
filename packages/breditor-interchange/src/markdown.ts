import {isSkipItem} from "./skip_item.js";
import {holdsGeneralHtml} from "./general_html.js";
import {htmlCommentKind,htmlCommentMarkup,isHtmlCommentText} from "./html_comment.js";
import MarkdownIt,{type Token} from "markdown-it";
import {Budget,bytes,fail,failLimit,limits,sourceWithinBudget} from "./budget.js";
import {HtmlExport,imageLink} from "./html_export.js";
import {htmlTree,isElement,plainText,type HtmlNode} from "./html_tree.js";
import {bookmarkIdPrefix,hasBookmarkAnchor,hasInternalLink,isBookmarkName} from "./bookmark.js";
import {property,type Element,type Node,type Text} from "./wire.js";
import {linkPolicyOf,safeUrl,type LinkPolicyVersion} from "./safe_url.js";
import {autolinkRun} from "./autolink.js";
import {gfmAutolinks} from "./gfm_autolink.js";
import {isImageLinkHrefFor} from "./image_link_href.js";
/** Link policy of the one synchronous Markdown export in progress (`safeLinkV2` for a rich V5 owner). */
let exportLinkPolicy:LinkPolicyVersion=1;
import type {InterchangeOptions} from "./types.js";
import {footnoteFormat,footnoteOf,type Footnote} from "./footnote.js";
import {withoutTemplates} from "./templates.js";
import {noteReferenceFormat,notesKind,referenceAt,RichNotes,sameReference,storedNotes} from "./notes.js";
import {hasTablePresentation} from "./table_presentation.js";
import {projectHeadingReferences,type HeadingReferenceProjection} from "./heading_cross_references.js";
import {GithubSlugger,markdownContentsLabel,markdownContentsLimits,type ResolvedMarkdownContents} from "./markdown_contents.js";
// Inline tokens a GFM autolink literal may start right after (`*`, `_`, `~` openers) or end right before.
const literalStarts:ReadonlySet<string>=new Set(["softbreak","hardbreak","em_open","strong_open","s_open"]);
const literalEnds:ReadonlySet<string>=new Set(["softbreak","hardbreak","em_close","strong_close","s_close"]);
/** Raw inline HTML whose text content is already a link or code: `<a …>…</a>`, `<code>…</code>`.
 * HTML ignores a self-closing slash on these, so `<a …/>` opens an element too. */
const inertHtml=/^<(\/?)(a|code)(?=[\s/>])/i;
/**
 * Opt-in GFM autolink literals under the native typed `autolink-v1` policy. Runs before `text_join`,
 * so backslash escapes and entities are still separate `text_special` tokens: a run touching one (or
 * any other adjacent non-delimiter inline token) continues past its text token and stays literal.
 * Text inside Markdown links, `<…>` autolinks, image labels and raw `<a>`/`<code>` HTML is never
 * scanned; code spans and code blocks are not text tokens. A rejected candidate is plain text.
 */
function autolinkLiterals(tokens:readonly Token[],observe:(token:Token)=>Token,gfm=false):void {
  for(const inline of tokens){
    if(inline.type!=="inline"||!inline.children)continue;
    const children=inline.children,out:Token[]=[];let links=0,inert=0;
    for(let i=0;i<children.length;i++){
      const token=children[i]!;
      if(token.type==="link_open")links++;else if(token.type==="link_close")links=Math.max(0,links-1);
      else if(token.type==="html_inline"){const m=inertHtml.exec(token.content.trim());if(m)inert=Math.max(0,inert+(m[1]?-1:1));}
      if(token.type!=="text"||links||inert){out.push(token);continue;}
      const prev=children[i-1],next=children[i+1],value=token.content;
      const startOk=!prev||literalStarts.has(prev.type)||(prev.type==="text"||prev.type==="text_special")&&/\p{White_Space}$/u.test(prev.content);
      const endOk=!next||literalEnds.has(next.type)||(next.type==="text"||next.type==="text_special")&&/^\p{White_Space}/u.test(next.content);
      let cursor=0;
      const push=(type:string,tag:string,nesting:1|0|-1,content="")=>{const t=observe(new MarkdownIt.Token(type,tag,nesting));t.content=content;t.level=token.level;out.push(t);return t;};
      // GFM mode: GitHub's own extended autolink grammar over the whole text node (gfm_autolink.ts).
      const candidates=gfm?gfmAutolinks(value,!prev||literalStarts.has(prev.type)||(prev.type==="text"||prev.type==="text_special")&&/[\s*_~(]$/u.test(prev.content)||prev.type==="s_open"):
        [...value.matchAll(/[^\p{White_Space}]+/gu)].flatMap(run=>{
          const at=run.index;if(at===0&&!startOk||at+run[0].length===value.length&&!endOk)return [];
          const found=autolinkRun(run[0]);return found?[{start:at+found.start,end:at+found.end,href:found.href}]:[];
        });
      for(const found of candidates){
        const from=found.start,to=found.end;
        if(from>cursor)push("text","",0,value.slice(cursor,from));
        const open=push("link_open","a",1);open.attrs=[["href",found.href]];open.markup="linkify";open.info="auto";
        push("text","",0,value.slice(from,to));push("link_close","a",-1).markup="linkify";
        cursor=to;
      }
      if(cursor===0)out.push(token);else if(cursor<value.length){token.content=value.slice(cursor);out.push(token);}
    }
    inline.children=out;
  }
}
/** CommonMark plus markdown-it's table/strike extensions, task markers and sanitized raw HTML;
 * `autolinks` adds GFM autolink literals under the native `autolink-v1` target policy. */
/**
 * Opt-in footnotes (footnote-capable owners, docs/FOOTNOTES.md): single-line GFM definitions
 * `[^label]: note` and `[^label]` references to a defined label. A reference becomes the standard
 * `<sup><a href="#fn-label">` marker and the definitions one notes list after the content, which the
 * HTML importer maps to footnotes. An undefined `[^label]` stays literal text. No new dependency.
 */
interface FootnoteEnv {[key:string|symbol]:unknown;breditorFootnotes?:Map<string,string>;breditorFootnoteOrder?:string[]}
function footnoteRules(md:InstanceType<typeof MarkdownIt>):void {
  const definition=/^\[\^([^\]\s]{1,64})\]:[ \t]*(.*)$/;
  md.block.ruler.before("reference","breditor_footnote_definition",(state,startLine,_endLine,silent)=>{
    if(state.sCount[startLine]!-state.blkIndent>=4)return false;
    const start=state.bMarks[startLine]!+state.tShift[startLine]!,line=state.src.slice(start,state.eMarks[startLine]);
    const match=definition.exec(line);if(!match)return false;if(silent)return true;
    const env=state.env as FootnoteEnv,notes=env.breditorFootnotes??=new Map<string,string>();if(!notes.has(match[1]!))notes.set(match[1]!,match[2]!.trim());
    state.line=startLine+1;return true;
  },{alt:["paragraph","reference"]});
  md.inline.ruler.before("link","breditor_footnote_reference",(state,silent)=>{
    if(state.src.charCodeAt(state.pos)!==0x5b||state.src.charCodeAt(state.pos+1)!==0x5e)return false;
    const match=/^\[\^([^\]\s]{1,64})\]/.exec(state.src.slice(state.pos));const env=state.env as FootnoteEnv,notes=env.breditorFootnotes;
    if(!match||!notes?.has(match[1]!))return false;
    if(!silent){
      const order=env.breditorFootnoteOrder??=[];if(!order.includes(match[1]!))order.push(match[1]!);
      const label=md.utils.escapeHtml(match[1]!),token=state.push("html_inline","",0);
      token.content=`<sup><a href="#fn-${label}" role="doc-noteref">${order.indexOf(match[1]!)+1}</a></sup>`;
    }
    state.pos+=match[0].length;return true;
  });
}
/** `md.renderInline` with the tagfilter applied to the definition's raw inline HTML. */
function filteredInline(md:InstanceType<typeof MarkdownIt>,content:string):string {
  const tokens=md.parseInline(content,{});
  for(const token of tokens[0]?.children??[])if(token.type==="html_inline")token.content=token.content.replace(tagFilter,"&lt;");
  return md.renderer.render(tokens,md.options,{});
}
function footnoteSection(md:InstanceType<typeof MarkdownIt>,env:FootnoteEnv):string {
  const notes=env.breditorFootnotes;if(!notes?.size)return "";
  return `<section class="footnotes" role="doc-endnotes"><ol>${[...notes].map(([label,content])=>`<li id="fn-${md.utils.escapeHtml(label)}"><p>${filteredInline(md,content)}</p></li>`).join("")}</ol></section>`;
}
/**
 * GFM tagfilter (spec section 6.11): raw HTML never opens one of these raw-text/RCDATA/plaintext
 * elements; its `<` is written as `&lt;`, so the tag reads as literal text. Otherwise the HTML parser
 * would read past the Markdown block that holds the tag: an unclosed `<style>` or `<title>` in a
 * paragraph swallowed every later block, and `<xmp>`/`<plaintext>` turned later markup into text.
 * CommonMark's own raw HTML blocks (start condition 1: `<script>`, `<style>`, `<textarea>`) keep
 * their opening element raw, so the HTML rules still drop its content: `filterHtml` filters only what
 * follows that element's own close tag (text after it on the closing line, say), and closes an
 * element the block leaves open (CommonMark also ends the block at another raw close tag, or at
 * the end of a container) so it cannot read into the next Markdown block.
 */
const tagFilter=/<(?=\/?(?:title|textarea|style|xmp|iframe|noembed|noframes|script|plaintext)(?:[\t\n\f\r />]|$))/gi;
const rawTextBlock=/^ {0,3}<(script|style|textarea)(?=[\s>]|$)/i;
function filterHtml(token:Token):string {
  const raw=token.type==="html_block"?rawTextBlock.exec(token.content):null;
  if(!raw)return token.content.replace(tagFilter,"&lt;");
  const tag=raw[1]!.toLowerCase(),close=new RegExp(`</${tag}(?=[\\t\\n\\f\\r />])[^>]*>`,"i").exec(token.content.slice(raw[0].length));
  if(!close)return `${token.content}</${tag}>`;
  const end=raw[0].length+close.index+close[0].length;
  return token.content.slice(0,end)+token.content.slice(end).replace(tagFilter,"&lt;");
}
/**
 * Bold is one format, so `<strong>` inside `<strong>` (markdown-it follows CommonMark 0.31 for runs such
 * as `____foo____`) is written once, as GFM 0.29 does.
 */
function singleStrong(children:Token[]):Token[] {
  // Only a `<strong>` whose immediately enclosing inline element is `<strong>` is dropped;
  // `<strong><em><strong>` keeps all three, as in GFM 0.29.
  const open:{type:string;dropped:boolean}[]=[],out:Token[]=[];
  for(const token of children){
    if(token.nesting===1){const dropped=token.type==="strong_open"&&open.at(-1)?.type==="strong_open";open.push({type:token.type,dropped});if(dropped)continue;}
    else if(token.nesting===-1){const top=open.pop();if(top?.dropped)continue;}
    out.push(token);
  }
  return out;
}
const punctuation=/[\p{P}\p{S}]/u,space=/\s/u;
/**
 * GFM mode: single-tilde strikethrough (`~text~`), as cmark-gfm and github.com accept it beside `~~`.
 * A lone `~` (not part of a longer run) opens when left-flanking and closes when right-flanking, under
 * CommonMark's flanking rules; it pairs with the nearest unmatched opener at the same nesting depth.
 * Unpaired tildes stay text. Runs before `text_join`, so escaped `\~` (a separate token) never counts.
 */
function singleTilde(children:Token[],observe:(token:Token)=>Token):Token[] {
  interface Delimiter {token:number;offset:number;depth:number;open:boolean;close:boolean;partner?:number}
  const delimiters:Delimiter[]=[];let depth=0;
  const charBefore=(t:number,o:number)=>{if(o>0)return children[t]!.content[o-1];const p=children[t-1];return p&&(p.type==="text"||p.type==="text_special")?p.content.at(-1):p?"a":undefined;};
  const charAfter=(t:number,o:number)=>{const c=children[t]!.content;if(o+1<c.length)return c[o+1];const n=children[t+1];return n&&(n.type==="text"||n.type==="text_special")?n.content[0]:n?"a":undefined;};
  for(const [t,token] of children.entries()){
    if(token.nesting===1)depth++;else if(token.nesting===-1)depth--;
    if(token.type!=="text")continue;
    for(let o=token.content.indexOf("~");o>=0;o=token.content.indexOf("~",o+1)){
      const before=charBefore(t,o),after=charAfter(t,o);
      if(before==="~"||after==="~")continue;
      const left=after!==undefined&&!space.test(after)&&(!punctuation.test(after)||before===undefined||space.test(before)||punctuation.test(before));
      const right=before!==undefined&&!space.test(before)&&(!punctuation.test(before)||after===undefined||space.test(after)||punctuation.test(after));
      delimiters.push({token:t,offset:o,depth,open:left,close:right});
    }
  }
  // One opener stack per nesting depth: a closer only ever pairs at its own depth (linear overall).
  const stacks=new Map<number,number[]>();
  for(const [i,d] of delimiters.entries()){
    const stack=stacks.get(d.depth)??[];stacks.set(d.depth,stack);
    if(d.close&&stack.length){const j=stack.pop()!;delimiters[j]!.partner=i;d.partner=j;continue;}
    if(d.open)stack.push(i);
  }
  const byToken=new Map<number,number[]>();
  for(const [i,d] of delimiters.entries())if(d.partner!==undefined){const list=byToken.get(d.token)??[];list.push(i);byToken.set(d.token,list);}
  if(!byToken.size)return children;
  const out:Token[]=[];
  for(const [t,token] of children.entries()){
    const here=byToken.get(t);if(!here){out.push(token);continue;}
    let cursor=0;
    const text=(content:string)=>{if(!content)return;const piece=observe(new MarkdownIt.Token("text","",0));piece.content=content;piece.level=token.level;out.push(piece);};
    for(const i of here){
      const d=delimiters[i]!;text(token.content.slice(cursor,d.offset));
      const opening=d.partner!>i;
      const mark=observe(new MarkdownIt.Token(opening?"s_open":"s_close","s",opening?1:-1));mark.markup="~";mark.level=token.level;out.push(mark);
      cursor=d.offset+1;
    }
    text(token.content.slice(cursor));
  }
  return out;
}
/** Raw `<template>` open tags minus close tags, never below zero at any point. */
function templateBalance(html:string):number {
  let open=0;
  for(const match of html.matchAll(/<(\/?)template(?=[\t\n\f\r />])/gi))open=match[1]?Math.max(0,open-1):open+1;
  return open;
}
export function markdownHtml(source:string,b:Budget,autolinks=false,footnotes=false,gfm=false,listMarkers=false,htmlComments=false):string {
  sourceWithinBudget(source,b.html.sourceBytes);
  const md=new MarkdownIt({html:true,linkify:false,typographer:false,breaks:false,maxNesting:limits.depth});
  // Let the single downstream HTML URL policy see link/image destinations and report removals.
  md.validateLink=()=>true;
  // ... keeping CommonMark's percent-encoding of destinations, but never markdown-it's Unicode-host →
  // punycode conversion: a destination whose authority has a non-ASCII character reaches the policy
  // unchanged, so a Unicode host is rejected here as on every other path (docs/LINK_URL_POLICY.md).
  const normalizeLink=md.normalizeLink.bind(md);
  md.normalizeLink=url=>/^(?:[A-Za-z][A-Za-z0-9+.-]*:)?\/\/[^/?#]*[^\x00-\x7f]/u.test(url)?url:normalizeLink(url);
  const seen=new WeakSet<object>();let count=0;
  const observe=(token:Token)=>{if(!seen.has(token)){seen.add(token);if(++count>limits.markdownTokens)failLimit("markdownTokens");}return token;};
  const Block=md.block.State,Inline=md.inline.State;
  md.block.State=class extends Block{override push(...args:Parameters<InstanceType<typeof Block>["push"]>):Token{return observe(super.push(...args));}};
  md.inline.State=class extends Inline{override push(...args:Parameters<InstanceType<typeof Inline>["push"]>):Token{return observe(super.push(...args));}override pushPending():Token{return observe(super.pushPending());}};
  const tokenize=md.block.tokenize,skip=md.inline.skipToken;
  md.block.tokenize=function(state,start,end){if(state.level>=limits.depth)failLimit("depth");tokenize.call(this,state,start,end);};
  md.inline.skipToken=function(state){if(state.level>=limits.depth)failLimit("depth");skip.call(this,state);};
  // 0.29-gfm spellings: GFM table alignment attributes, `<del>` strikethrough, one `<strong>` for nested bold.
  md.renderer.rules["th_open"]=md.renderer.rules["td_open"]=(tokens,index)=>{
    const token=tokens[index]!,align=/^text-align:(left|center|right)$/.exec(String(token.attrGet("style")??""))?.[1];
    return `<${token.tag}${align?` align="${align}"`:""}>`;
  };
  md.renderer.rules["s_open"]=()=>"<del>";md.renderer.rules["s_close"]=()=>"</del>";
  md.core.ruler.after("inline","breditor_single_strong",state=>{for(const token of state.tokens)if(token.children)token.children=singleStrong(token.children);});
  if(gfm)md.core.ruler.before("text_join","breditor_single_tilde",state=>{for(const token of state.tokens)if(token.type==="inline"&&token.children)token.children=singleTilde(token.children,observe);});
  if(autolinks||gfm)md.core.ruler.before("text_join","breditor_autolink_literals",state=>{autolinkLiterals(state.tokens,observe,gfm);});
  if(footnotes)footnoteRules(md);
  const env:FootnoteEnv={};
  const tokens=md.parse(source,env),todo=[...tokens];
  while(todo.length){
    const token=todo.pop()!;observe(token);if(token.level>=limits.depth)failLimit("depth");if(token.children)todo.push(...token.children);
    // Fence info after the language word, and raw comments/declarations/CDATA, have no native field and no rendered HTML.
    // A rich V6 target keeps comments (the HTML import reports one it cannot keep).
    if(token.type==="fence"&&/\S\s+\S/.test(token.info.trim()))b.loss("unsupported-attribute");
    if((token.type==="html_block"||token.type==="html_inline")&&(htmlComments?/<\?|<![A-Za-z[]/:/<!--|<\?|<![A-Za-z[]/).test(token.content))b.loss("removed-content");
    if(token.type==="html_inline"||token.type==="html_block")token.content=filterHtml(token);
  }
  // A raw `<template>` the Markdown block leaves open would hold every later block as inert template
  // content (the HTML rules drop it). Like an open raw-text element, it is closed where its block ends.
  for(const token of tokens){
    if(token.type==="html_block"){const open=templateBalance(token.content);if(open>0)token.content+="</template>".repeat(open);}
    else if(token.type==="inline"&&token.children){
      const open=templateBalance(token.children.filter(c=>c.type==="html_inline").map(c=>c.content).join(""));
      for(let i=0;i<open;i++){const close=observe(new MarkdownIt.Token("html_inline","",0));close.content="</template>";token.children.push(close);}
    }
  }
  // Task state comes from a parsed item head, never a blanket replacement in source text/code.
  for(let i=0;i<tokens.length;i++){
    // `01.` (CSS decimal-leading-zero) parses as an ordinary numbered list. Rich V6 stores the zero padding
    // (`decimal-leading-zero`); older languages report a list whose first marker is zero-padded once.
    if(tokens[i]!.type==="ordered_list_open"&&/^0\d/.test(tokens[i+1]?.info??"")){
      if(listMarkers)tokens[i]!.attrSet("style","list-style-type:decimal-leading-zero");else b.loss("list-numbering");
    }
    if(tokens[i]!.type!=="list_item_open")continue;
    const paragraph=tokens[i+1],inline=tokens[i+2];if(paragraph?.type!=="paragraph_open"||inline?.type!=="inline")continue;
    const match=/^\[([ xX])\](?:[ \t]+|$)/.exec(inline.content),first=inline.children?.[0];
    if(!match||first?.type!=="text"||!first.content.startsWith(match[0]))continue;
    first.content=first.content.slice(match[0].length);
    // GFM's task list item marker is followed by one space before the item text.
    const checkbox=observe(new MarkdownIt.Token("html_inline","",0));checkbox.content=`<input type="checkbox" disabled${match[1]!==" "?" checked":""}> `;
    inline.children!.unshift(checkbox);
  }
  const result=md.renderer.render(tokens,md.options,env)+(footnotes?footnoteSection(md,env):"");if(result.length>limits.outputBytes||bytes(result)>limits.outputBytes)failLimit("outputBytes");b.renderedMarkdown=true;return result;
}
// Opt-in footnotes are not a Markdown format: `inlineMarkdown` appends their `[^N]` markers.
// V6 slice 18: a rich note reference is not a Markdown format either: `inlineMarkdown` appends its marker.
const simpleFormats=new Set(["breditor/strong","breditor-inline/italic","breditor-inline/strike","breditor-inline/code","breditor-inline/link",footnoteFormat,noteReferenceFormat]);
/**
 * Whitespace CommonMark does not keep literally, checked on the block's whole text (all runs joined), not per run:
 * paragraph/heading/cell content is trimmed, 2+ spaces are collapsed by HTML (and before a line end form a hard
 * break), a line's leading spaces are stripped, and tabs/CR are not kept as typed. A single space at a run boundary
 * inside the block (`see **b** c`) is ordinary text. Whether an emphasis delimiter can open/close next to a space in
 * its own run (`**b **`, `** b**`: not left/right-flanking) is left to `inlineRoundTrips`, which rejects it.
 */
const blockWhitespace=/^ | $| {2}|\n |[\t\r]/;
/** Hard breaks are paragraph-only (ATX headings and table rows are single lines); alignment is table-column-only. */
function simpleInline(node:Element,breaks=false,align=false):boolean {
  if(Object.keys(node.properties).some(k=>k!=="breditor/block-id"&&k!=="breditor/level"&&!(align&&k==="breditor/block-align")))return false;
  if(!node.children.every(n=>n.kind==="text"&&(breaks||!n.text.includes("\n"))&&n.formats.every(f=>simpleFormats.has(f.type))&&(!n.formats.some(f=>f.type==="breditor-inline/code")||n.formats.length===1)&&!n.formats.some(f=>f.type==="breditor-inline/link"&&f.properties["breditor-inline/new-window"]===true)))return false;
  return !blockWhitespace.test(node.children.map(n=>(n as Text).text).join(""));
}
// `&` would start an entity. After a hard break a line-leading `-`/`=` could close a setext heading or start a
// list/rule, and `:` a table delimiter row; the inline verifier cannot see block rules, so every line start is escaped.
// The `:` of `://` is escaped too: with `.` (always escaped) this keeps literal URL text literal when it is
// reimported with opt-in autolink literals, because an escape ends a literal candidate.
const escape=(value:string)=>{if(value.includes("\u0000"))fail("unsupported-content");return value.replace(/[\\`*_[\]{}()#+.!<>~|&]/g,"\\$&").replace(/:(?=\/\/)/g,"\\:").replace(/^[-=:]/gm,"\\$&");};
const verifier=new MarkdownIt({html:false,linkify:false,typographer:false,breaks:false});
/** `<href>` must re-parse as one link to `href` with exactly that text (no percent-decoding or IDN display). */
function autolinkForm(href:string):boolean {
  if(!isImageLinkHrefFor(href,exportLinkPolicy)||safeUrl(href,exportLinkPolicy)!==href)return false;
  let tokens:Token[];try{tokens=verifier.parseInline(`<${href}>`,{})[0]?.children??[];}catch{return false;}
  return tokens.length===3&&tokens[0]?.type==="link_open"&&tokens[0].attrGet("href")===href&&tokens[1]?.type==="text"&&tokens[1].content===href&&tokens[2]?.type==="link_close";
}
const tokenFormats:Record<string,string>={strong:"breditor/strong",em:"breditor-inline/italic",s:"breditor-inline/strike",link:"breditor-inline/link"};
type Segment=[text:string,formats:string];
function pushSegment(out:Segment[],text:string,formats:string):void {
  if(!text)return;const last=out.at(-1);if(last&&last[1]===formats)last[0]+=text;else out.push([text,formats]);
}
/**
 * Emphasis delimiters only open/close at CommonMark flanking positions, and adjacent runs
 * sharing a format emit touching delimiters. Rather than model those rules, re-parse the
 * emitted inline Markdown and require the same text/format sequence before using it.
 */
function inlineRoundTrips(nodes:readonly Node[],markdown:string):boolean {
  const expected:Segment[]=[];
  for(const n of nodes){
    if(n.kind!=="text")return false;
    const keys=n.formats.filter(f=>f.type!==footnoteFormat&&f.type!==noteReferenceFormat).filter(f=>f.type!=="breditor-inline/link"||(typeof f.properties["breditor-inline/href"]==="string"&&safeUrl(f.properties["breditor-inline/href"],exportLinkPolicy)!==null)).map(f=>f.type).sort().join("+");
    pushSegment(expected,n.text,keys);
  }
  let tokens:Token[];
  // Paragraph, heading and cell content is trimmed before inline parsing, so a final `\`+LF is a literal backslash.
  try{tokens=verifier.parseInline(markdown.trim(),{})[0]?.children??[];}catch{return false;}
  const active=new Map<string,number>(),actual:Segment[]=[];
  const keys=(extra?:string)=>[...[...active].filter(([,count])=>count>0).map(([type])=>type),...(extra?[extra]:[])].sort().join("+");
  for(const token of tokens){
    const match=/^(strong|em|s|link)_(open|close)$/.exec(token.type);
    if(match){const type=tokenFormats[match[1]!]!;active.set(type,(active.get(type)??0)+(match[2]==="open"?1:-1));continue;}
    if(token.type==="text")pushSegment(actual,token.content,keys());
    else if(token.type==="code_inline")pushSegment(actual,token.content,keys("breditor-inline/code"));
    else if(token.type==="hardbreak")pushSegment(actual,"\n",keys());
    else return false;
  }
  return actual.length===expected.length&&actual.every(([text,formats],i)=>text===expected[i]![0]&&formats===expected[i]![1]);
}
/** The image must re-parse as exactly one image with the same URL and plain alt text, wrapped
 * in exactly one link to `href` when the V4 image is linked. */
function imageRoundTrips(markdown:string,src:string,alt:string,href?:string):boolean {
  let tokens:Token[];try{tokens=verifier.parseInline(markdown,{})[0]?.children??[];}catch{return false;}
  if(href!==undefined){
    if(tokens.length!==3||tokens[0]?.type!=="link_open"||tokens[0].attrGet("href")!==href||tokens[2]?.type!=="link_close")return false;
    tokens=tokens.slice(1,2);
  }
  const image=tokens[0],label=image?.children??[];
  return tokens.length===1&&image?.type==="image"&&image.attrGet("src")===src&&label.every(t=>t.type==="text")&&label.map(t=>t.content).join("")===alt;
}
// A same-window V4 image link is expressible as `[![alt](src)](href)`; a new-window one is not.
const imageKeys=new Set(["breditor/block-id","breditor/image-id","breditor/asset-id","breditor/asset-generation","breditor/decorative","breditor/alt-text","breditor/image-href","breditor/image-src"]);
const alignMarkers:Readonly<Record<string,string>>={none:"---",5:":---",2:":---:",6:"---:"};
const destination=(url:string)=>`<${url.replace(/</g,"%3C").replace(/>/g,"%3E")}>`;
/** An HTML block ends at a blank line, so blank lines inside fallback HTML become character references. */
const htmlBlock=(html:string)=>html.replace(/\n(?=[ \t]*\n)/g,"&#10;");
/** `marker` (footnotes): the `[^N]` after each reference; omitted, footnote literals are ignored (verification).
 * `text` (optional) observes each run's text before its marker, in output order. `rich` (V6 slice 18): the
 * marker after the last run of each rich note reference (Rust `inline_markdown`); omitted, references are ignored. */
function inlineMarkdown(nodes:readonly Node[],b:Budget,marker?:(footnote:Footnote)=>string,text?:(run:string)=>void,rich?:(id:string)=>string):string {
  const literal=(n:Node|undefined)=>n?.kind==="text"?n.formats.find(f=>f.type===footnoteFormat):undefined;
  return nodes.map((n,index)=>{
    const note=marker&&literal(n),after=note&&JSON.stringify(literal(nodes[index+1]))!==JSON.stringify(note)?footnoteOf(note):undefined;
    const reference=rich?referenceAt(n):undefined,last=reference&&!sameReference(referenceAt(nodes[index+1]),reference)?reference:undefined;
    const run=markdownRun(n,b);if(n.kind==="text")text?.(n.text);
    return run+(after?marker!(after):"")+(last?rich!(last.id):"");
  }).join("");
}
function markdownRun(n:Node,b:Budget):string {
  return [n].map(n=>{
    if(n.kind!=="text")fail("native-admission");
    // A same-window link whose text is exactly its canonical target uses the `<url>` autolink form when that re-parses exactly.
    const auto=n.formats.find(f=>f.type==="breditor-inline/link"&&f.properties["breditor-inline/href"]===n.text&&f.properties["breditor-inline/new-window"]!==true&&!n.formats.some(c=>c.type==="breditor-inline/code")&&autolinkForm(n.text));
    let value=auto?`<${n.text}>`:escape(n.text).replace(/\n/g,"\\\n");
    for(const f of [...n.formats].reverse()){
      if(f===auto)continue;
      if(f.type==="breditor/strong")value=`**${value}**`;
      else if(f.type==="breditor-inline/italic")value=`*${value}*`;
      else if(f.type==="breditor-inline/strike")value=`~~${value}~~`;
      else if(f.type==="breditor-inline/code"){const tick="`".repeat(Math.max(1,...[...n.text.matchAll(/`+/g)].map(m=>m[0].length+1)));value=`${tick}${n.text.includes("`")?" ":""}${n.text}${n.text.includes("`")?" ":""}${tick}`;}
      else if(f.type==="breditor-inline/link"){
        const source=f.properties["breditor-inline/href"],href=typeof source==="string"?safeUrl(source,exportLinkPolicy):null;
        if(href){if(href!==source)b.loss("style-approximation");if(f.properties["breditor-inline/new-window"]===true)b.loss("markdown-feature");value=`[${value}](${destination(href)})`;}else b.loss("unsafe-link");
      }
    }
    return value;
  }).join("");
}
/**
 * Every heading of the output in output order with the text GitHub derives its id from: a Markdown
 * heading's rendered text, or the text content of the raw `<h1>`–`<h6>` an HTML fallback wrote
 * (`html`). `undefined` when that text cannot be predicted (a fallback whose headings could not be
 * matched).
 */
export type GithubHeadings=Map<Element,{readonly text:string|undefined;readonly html:boolean}>;
/** Headings below and including `node`, in document order. */
function headingsOf(node:Node,out:Element[]=[]):Element[] {
  if(node.kind==="element"){if(node.type==="breditor/heading")out.push(node);for(const child of node.children)headingsOf(child,out);}
  return out;
}
/** Record the headings of one HTML fallback block by matching its rendered `<hN>` elements in order. */
export function recordFallbackHeadings(node:Element,htmlSource:string,headings:GithubHeadings):void {
  const native=headingsOf(node);if(!native.length)return;
  let rendered:string[]|undefined;
  try{
    const found:string[]=[],walk=(n:HtmlNode):void=>{if(!isElement(n))return;if(/^h[1-6]$/.test(n.tagName)){found.push(plainText(n));return;}n.childNodes.forEach(walk);};
    htmlTree(htmlSource,new Budget()).forEach(walk);rendered=found.length===native.length?found:undefined;
  }catch{rendered=undefined;}
  // GitHub slugs the text content as is: `<h2>   </h2>` takes `---` (one `-` per space) and an empty
  // `<h2></h2>` takes the empty id, which still counts in de-duplication but is never linked.
  native.forEach((heading,i)=>headings.set(heading,{text:rendered?.[i],html:true}));
}
/**
 * Opt-in contents section: a title paragraph and a nested list of links to the ids GitHub generates
 * for every heading of the output, Markdown or raw HTML, de-duplicated in output order. Raw HTML
 * destinations emitted for a bookmark or cross-reference take precedence over their text slugs.
 * A heading whose id cannot be predicted or is empty is listed as plain text
 * (`markdown-feature`). Empty when no heading is in range.
 */
function contentsSection(nodes:readonly Node[],headings:GithubHeadings,options:ResolvedMarkdownContents,bookmarks:boolean,b:Budget,references:HeadingReferenceProjection|undefined):string {
  // Every heading takes part in de-duplication, listed or not.
  const slugger=new GithubSlugger(),slugs=new Map<Element,string>();
  for(const [heading,{text}] of headings)if(text!==undefined)slugs.set(heading,slugger.slug(text));
  const lines:string[]=[],open:number[]=[];
  const visit=(n:Node,depth:number):void=>{
    if(depth>limits.depth)fail("resource-limit");if(n.kind!=="element")return;
    const headingLevel=Number(property(n,"level"));
    if(n.type==="breditor/heading"&&headingLevel>=options.minLevel&&headingLevel<=options.maxLevel&&lines.length<markdownContentsLimits.entries){
      // A deeper heading nests one step under the nearest shallower listed one, however deep it is.
      while(open.length&&open.at(-1)!>=headingLevel)open.pop();
      const label=escape(markdownContentsLabel(n.children.map(c=>c.kind==="text"?c.text:"")).replace(/[\t\n\r]/g," "));
      const slug=slugs.get(n),name=property(n,"bookmark"),block=property(n,"block-id");
      const explicit=headings.get(n)?.html&&typeof block==="string"?references?.destination(block):undefined;
      // An empty id (an emoji-only heading) cannot be linked portably without an explicit destination.
      const target=explicit?`#${explicit}`:headings.get(n)?.html&&bookmarks&&isBookmarkName(name)?`#${bookmarkIdPrefix}${name}`:slug?`#${slug}`:undefined;
      if(!target)b.loss("markdown-feature");
      lines.push(`${"  ".repeat(open.length)}* ${target?`[${label}](${target})`:label}`);
      open.push(headingLevel);
    }
    for(const child of n.children)visit(child,depth+1);
  };
  for(const n of nodes)visit(n,0);
  return lines.length?`${escape(options.title)}\n\n${lines.join("\n")}`:"";
}
export function exportMarkdownRoot(nodes:Node[],b:Budget,options:InterchangeOptions,bookmarks=false,contents?:ResolvedMarkdownContents,crossReferences=false):string {
  const previous=exportLinkPolicy;exportLinkPolicy=linkPolicyOf(options);
  try{return exportMarkdownWith(nodes,b,options,bookmarks,contents,crossReferences);}finally{exportLinkPolicy=previous;}
}
/** Whether every referenced rich footnote's body is one paragraph GFM can hold (Rust `gfm_footnotes`). */
function gfmFootnotes(root:readonly Node[],notes:RichNotes|undefined):boolean {
  if(!notes)return true;
  const bodies=storedNotes(root);
  return notes.ordered[0].every(id=>{
    const note=bodies.find(stored=>stored.id===id)?.note,p=note?.children[0];
    if(!note||note.children.length!==1||p?.kind!=="element"||p.type!=="breditor/paragraph"||!p.children.length||!simpleInline(p,true,false))return false;
    try{return inlineRoundTrips(p.children,inlineMarkdown(p.children,new Budget()));}catch{return false;}
  });
}
function exportMarkdownWith(nodes:Node[],b:Budget,options:InterchangeOptions,bookmarks:boolean,contents:ResolvedMarkdownContents|undefined,crossReferences:boolean):string {
  // V6 slice 19: Markdown has no fields or slots: each field keeps its label as text and each slot its content.
  nodes=withoutTemplates(nodes,()=>b.loss("markdown-feature"));
  // The dialect has no equation numbers: with `equationNumbers` each block equation, fenced or in an HTML
  // fallback block, reports `equation-number` (Rust `markdown.rs`).
  const html=new HtmlExport(b,options,bookmarks);html.markdownBlock=true;
  // Opt-in footnotes share one numbering with markers in HTML fallback blocks.
  // GitHub renders a Markdown reference with its own number, counted over Markdown references only in
  // order of first use (HTML fallback markers are plain HTML to it); `githubNotes` tracks that count.
  let githubNotes=0;
  const marker=(footnote:Footnote)=>{githubNotes++;return `[^${html.noteNumber(footnote)}]`;};
  // V6 slice 18: rich notes. Footnotes are GFM `[^note-N]` when every referenced footnote body is one simple
  // paragraph; otherwise (and always for endnotes and dangling references) the HTML marker (`markdown-feature`).
  const richNotes=html.richNotes=RichNotes.of(nodes),gfmNotes=gfmFootnotes(nodes,richNotes),githubRich=new Map<string,number>();
  if(richNotes)richNotes.skipFootnotes=gfmNotes;
  const references=html.headingReferences=crossReferences?projectHeadingReferences(nodes,b,bookmarks,false,richNotes,true):undefined;
  const richMarker=(id:string):string=>{
    const number=richNotes?.number(id);
    if(number?.[0]===1&&gfmNotes){richNotes!.occurrence(id);return `[^note-${number[1]}]`;}
    b.loss("markdown-feature");return html.noteMarker(id);
  };
  // Every heading of the output with the text GitHub derives its id from (contents section only).
  const githubHeadings:GithubHeadings=new Map();
  // Adjacent lists sharing a marker merge into one Markdown list, so each next one alternates `-`/`*` or `.`/`)`.
  const sequence=(source:readonly Node[],depth:number):string=>{
    // V6: Markdown has no contents construct; a contents block is dropped with a notice.
    // V6 slice 18: the notes container is written after the content.
    const items=source.filter(v=>!(v.kind==="element"&&(v.type===notesKind||v.type==="breditor/table-of-contents"&&(b.loss("markdown-feature"),true))));
    let last="",flip=false;
    return items.map(v=>{const kind=v.kind!=="element"?"":v.type==="breditor/ordered-list"?"ordered":v.type==="breditor/bullet-list"||v.type==="breditor/task-list"?"bullet":"";flip=kind!==""&&kind===last&&!flip;last=kind;return block(v,depth,flip);}).join("\n\n");
  };
  const block=(n:Node,depth:number,flip=false):string=>{
    if(depth>limits.depth)failLimit("depth");if(n.kind!=="element")fail("native-admission");
    const fallback=()=>{b.loss("markdown-feature");const out=html.blocks([n],depth);if(contents)recordFallbackHeadings(n,out,githubHeadings);return htmlBlock(out);};
    // V6 slice 17: Markdown has no attribute syntax, so a carrier with stored General HTML attributes (a list's
    // items and a table's rows and cells included) is HTML (Rust `holds_general_html`).
    if(holdsGeneralHtml(n))return fallback();
    // V6: Markdown has no title construct. The title is written as a leading level-1
    // heading (re-importing as a heading) with a `markdown-feature` notice.
    const title=n.type==="breditor/document-title";if(title)b.loss("markdown-feature");
    if(n.type==="breditor/paragraph"||n.type==="breditor/heading"||title){
      // V4: bookmarks (a block property) and internal links have no CommonMark syntax: exact HTML.
      // Markdown has no anchor or fragment-link construct: the HTML block keeps both.
      if(bookmarks&&(hasInternalLink(n.children)||hasBookmarkAnchor(n.children)))return fallback();
      const id=property(n,"block-id");
      if(n.type==="breditor/heading"&&typeof id==="string"&&references?.destination(id)!==undefined)return fallback();
      if(!n.children.length||!simpleInline(n,n.type==="breditor/paragraph")||!inlineRoundTrips(n.children,inlineMarkdown(n.children,new Budget())))return fallback();
      if(n.type==="breditor/paragraph")return inlineMarkdown(n.children,b,marker,undefined,richMarker);
      let text="";
      // GitHub slugs a heading's rendered text: a GFM note reference shows its GitHub number, an HTML marker its own.
      const inline=inlineMarkdown(n.children,b,footnote=>{const value=marker(footnote);text+=String(githubNotes);return value;},run=>{text+=run;},id=>{
        const value=richMarker(id);
        if(value.startsWith("[^")){let number=githubRich.get(value);if(number===undefined)githubRich.set(value,number=++githubNotes);text+=String(number);}
        else text+=/>([^<]*)<\/a>/.exec(value)?.[1]??"";
        return value;
      });
      githubHeadings.set(n,{text,html:false});
      return `${"#".repeat(title?1:Number(property(n,"level")))} ${inline}`;
    }
    if(n.type==="breditor/horizontal-rule")return"---";
    // V6 slice 16: a block comment is a raw HTML comment block (CommonMark keeps it; it ends at `-->`).
    if(n.type===htmlCommentKind){const text=property(n,"comment-text");if(!isHtmlCommentText(text))fail("native-admission");return htmlCommentMarkup(text);}
    // V6 slice 12: untitled math and Mermaid are fenced (re-importing as code blocks, with a `markdown-feature`
    // notice); every other embed is HTML (Rust `markdown.rs`).
    if(n.type==="breditor/embed"&&property(n,"title")===undefined&&(property(n,"embed-kind")==="math"||property(n,"embed-kind")==="mermaid")){
      b.loss("markdown-feature");
      if(options.equationNumbers===true&&property(n,"embed-kind")==="math")b.loss("equation-number");
      const raw=String(property(n,"source")??""),content=raw.endsWith("\n")?raw:`${raw}\n`;
      const fence="`".repeat(Math.max(3,...[...content.matchAll(/`+/g)].map(m=>m[0].length+1)));
      return `${fence}${property(n,"embed-kind")==="math"?"math":"mermaid"}\n${content}${fence}`;
    }
    if(n.type==="breditor/code-block"){
      if(Object.keys(n.properties).some(k=>!["breditor/block-id","breditor/language"].includes(k)))return fallback();
      const content=n.children.map(t=>(t as Text).text).join("");
      // A fenced block appends a final LF to nonempty content. HTML preserves an absent final LF exactly.
      if(content&&!content.endsWith("\n")||content.includes("\r"))return fallback();
      const fence="`".repeat(Math.max(3,...[...content.matchAll(/`+/g)].map(m=>m[0].length+1)));
      return `${fence}${String(property(n,"language")??"")}\n${content}${fence}`;
    }
    if(n.type==="breditor/blockquote")return sequence(n.children,depth+1).split("\n").map(line=>line?`> ${line}`:">").join("\n");
    if(["breditor/bullet-list","breditor/ordered-list","breditor/task-list"].includes(n.type)){
      const ordered=n.type==="breditor/ordered-list",start=ordered?Number(property(n,"start")):1,bullet=flip?"*":"-";if(start+n.children.length>999999999)return fallback();
      // CommonMark has only ascending decimal markers: letter, roman or reversed V4 lists keep exact HTML. Rich V6
      // `decimal-leading-zero` writes zero-padded `01.` markers; explicit item ordinals, stored bullet markers and
      // stored legal numbering have no Markdown form and keep HTML.
      const padded=ordered&&property(n,"list-style")===6;
      if(ordered&&(property(n,"list-reversed")!==undefined||property(n,"list-legal")!==undefined||property(n,"list-style")!==undefined&&property(n,"list-style")!==1&&!padded||n.children.some(item=>item.kind==="element"&&property(item,"list-item-value")!==undefined))||!ordered&&property(n,"bullet-style")!==undefined||n.children.some(isSkipItem))return fallback();
      return n.children.map((item,i)=>{
        if(item.kind!=="element")fail("native-admission");
        const checked=property(item,"checked")===true,head=item.children[0],task=n.type==="breditor/task-list";
        // `- [x] ## Title` is a paragraph in CommonMark: a heading-led task item keeps its heading as HTML.
        let body:string;
        if(task&&head?.kind==="element"&&head.type==="breditor/heading"){
          b.loss("markdown-feature");const out=html.blocks([head],depth+1);if(contents)recordFallbackHeadings(head,out,githubHeadings);
          body=[htmlBlock(out),...(item.children.length>1?[sequence(item.children.slice(1),depth+1)]:[])].join("\n\n");
        }else body=sequence(item.children,depth+1);
        const lines=body.split("\n");
        let marker=ordered?`${padded?String(start+i).padStart(2,"0"):start+i}${flip?")":"."} `:task?`${bullet} [${checked?"x":" "}] `:`${bullet} `;
        // A task item whose leading block needs HTML: `- [x] <p …>` would re-import as an empty task paragraph
        // followed by that block, so the checkbox moves into the block (`- <p …><input …>`), where import finds it.
        const open=task?/^<(?:p|h[1-6])(?=[\t\n\f\r >])[^>]*>/.exec(lines[0]!):null;
        if(open){lines[0]=`${open[0]}<input type="checkbox" disabled${checked?" checked":""}>${lines[0]!.slice(open[0].length)}`;marker=`${bullet} `;}
        const indent=ordered?marker.length:2;
        return `${marker}${lines[0]}${lines.slice(1).map(line=>`\n${line?" ".repeat(indent):""}${line}`).join("")}`;
      }).join("\n");
    }
    if(n.type==="breditor/table"){
      // GFM tables have no caption: a V4 captioned table keeps exact HTML (`markdown-feature`).
      const tail=n.children.at(-1);if(tail?.kind==="element"&&tail.type==="breditor/paragraph")return fallback();
      // ...and none of the V6 presentation tokens (slice 4).
      if(hasTablePresentation(n))return fallback();
      const rows=n.children as Element[],columns=property(n,"columns") as {id:string;width:number}[],merges=property(n,"merges") as unknown[];
      const cell=(r:Element,c:string)=>r.children.find((n):n is Element=>n.kind==="element"&&property(n,"column-id")===c)??fail("native-admission");
      const simple=rows.length>0&&columns.every(c=>c.width===120)&&merges.length===0&&rows.every((r,i)=>columns.every(c=>{const v=cell(r,c.id);return property(v,"header")===(i===0)&&v.children.length===1&&v.children[0]?.kind==="element"&&v.children[0].type==="breditor/paragraph"&&simpleInline(v.children[0],false,true)&&!v.children[0].children.some(t=>t.kind==="text"&&t.text.includes("|"));}));
      if(!simple)return fallback();
      // GFM alignment is per column: left/center/right only, uniform from header to last row.
      const content=(r:Element,c:string)=>cell(r,c).children[0] as Element,align=columns.map(c=>{const values=new Set(rows.map(r=>String(property(content(r,c.id),"block-align")??"none")));return values.size===1?alignMarkers[[...values][0]!]:undefined;});
      if(align.some(a=>a===undefined)||!rows.every(r=>columns.every(c=>{const cells=content(r,c.id).children;return inlineRoundTrips(cells,inlineMarkdown(cells,new Budget()));})))return fallback();
      const lines=rows.map(r=>`| ${columns.map(c=>inlineMarkdown(content(r,c.id).children,b,marker,undefined,richMarker)).join(" | ")} |`);lines.splice(1,0,`| ${align.join(" | ")} |`);return lines.join("\n");
    }
    if(n.type==="breditor/image"){
      // HTML retains captions, display size and alt text a Markdown label cannot carry exactly.
      const alt=property(n,"alt-text");
      if(n.children.length||Object.keys(n.properties).some(k=>!imageKeys.has(k))||typeof alt!=="string"||property(n,"decorative")!==(alt==="")||alt!==""&&!alt.trim())return fallback();
      const src=new HtmlExport(new Budget(),options).imageUrl(n);if(!src)return fallback();
      const link=imageLink(n,b,exportLinkPolicy),image=`![${escape(alt)}](${destination(src)})`,markdown=link?`[${image}](${destination(link.href)})`:image;
      return imageRoundTrips(markdown,src,alt,link?.href)?markdown:fallback();
    }
    return fallback();
  };
  // Rust `rich_note_tail`: the HTML note sections (endnotes, and footnotes GFM cannot hold), then the GFM definitions.
  const richTail=(content:string):string=>{
    if(!richNotes)return content;
    const ordered=[[...richNotes.ordered[0]],[...richNotes.ordered[1]]] as const,parts=[content];
    const sections=html.richNoteSections(nodes,0);
    if(sections){b.loss("markdown-feature",(gfmNotes?0:ordered[0].length)+ordered[1].length);parts.push(htmlBlock(sections));}
    if(gfmNotes&&ordered[0].length){
      const bodies=storedNotes(nodes),lines:string[]=[];
      ordered[0].forEach((id,position)=>{
        const paragraph=bodies.find(stored=>stored.id===id)?.note.children[0];if(paragraph?.kind!=="element")return;
        lines.push(`[^note-${position+1}]: ${inlineMarkdown(paragraph.children,b,marker,undefined,richMarker)}`);
      });
      parts.push(lines.join("\n"));
    }
    return parts.filter(part=>part).join("\n\n");
  };
  const content=richTail(sequence(nodes,0)),section=contents?contentsSection(nodes,githubHeadings,contents,bookmarks,b,references):"",body=section&&content?`${section}\n\n${content}`:section||content,notes=html.notes.map((text,i)=>`[^${i+1}]: ${escape(text)}`).join("\n");
  const result=body+(notes?`\n\n${notes}`:"");if(result.includes("\u0000"))fail("unsupported-content");if(result.length>limits.outputBytes||bytes(result)>limits.outputBytes)failLimit("outputBytes");return result;
}

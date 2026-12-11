/**
 * Rich V6 slice 16 HTML comments (Rust `rich_content/html_comment.rs` and
 * `html_comment_anchor.rs`, docs/RICH_LANGUAGE_V6.md). A comment between blocks is the atomic
 * `breditor/html-comment` block; a comment inside text is the `breditor/html-comment-anchor`
 * format on its anchor run, written after the run (placement 1) or before it (placement 2).
 * Several comments at one position are stored joined with `--><!--`, so writing the stored
 * data between `<!--` and `-->` restores every comment. Native admission stays authoritative.
 */
import type {Literal,Node} from "./wire.js";

export const htmlCommentKind="breditor/html-comment";
export const htmlCommentAnchorFormat="breditor/html-comment-anchor";
export const htmlCommentIdProperty="breditor/comment-id";
export const htmlCommentPlacementProperty="breditor/comment-placement";
export const htmlCommentTextProperty="breditor/comment-text";
export const htmlCommentJoin="--><!--";
export const htmlCommentMaxBytes=4096;
const encoder=new TextEncoder();
const identity=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const part=(text:string)=>!(text.startsWith(">")||text.startsWith("->")||text.includes("<!--")||text.includes("-->")||text.includes("--!>")||text.endsWith("<!-")||/[\u0000-\u0008\u000B-\u001F\u007F]/u.test(text));
/** The sealed V6 comment data law: 0–4096 UTF-8 bytes; each joined part is valid comment data. */
export function isHtmlCommentText(value:unknown):value is string{
  return typeof value==="string"&&encoder.encode(value).length<=htmlCommentMaxBytes&&value.split(htmlCommentJoin).every(part);
}
export function isHtmlCommentId(value:unknown):value is string{return typeof value==="string"&&identity.test(value);}
export interface HtmlCommentAnchor {readonly id:string;readonly placement:1|2;readonly text:string}
export function htmlCommentAnchorOf(format:Literal):HtmlCommentAnchor|undefined{
  if(format.type!==htmlCommentAnchorFormat||Object.keys(format.properties).length!==3)return undefined;
  const id=format.properties[htmlCommentIdProperty],placement=format.properties[htmlCommentPlacementProperty],text=format.properties[htmlCommentTextProperty];
  return isHtmlCommentId(id)&&(placement===1||placement===2)&&isHtmlCommentText(text)?{id,placement,text}:undefined;
}
export function htmlCommentAnchorLiteral(comment:HtmlCommentAnchor):Literal{
  return {type:htmlCommentAnchorFormat,properties:{[htmlCommentIdProperty]:comment.id,[htmlCommentPlacementProperty]:comment.placement,[htmlCommentTextProperty]:comment.text}};
}
export function hasHtmlCommentAnchors(nodes:readonly Node[]):boolean{return nodes.some(n=>n.kind==="text"&&n.formats.some(f=>f.type===htmlCommentAnchorFormat));}
type Run=Extract<Node,{kind:"text"}>;
export type HtmlCommentUnit={kind:"nodes";nodes:Node[]}|{kind:"comment";comment:HtmlCommentAnchor;runs:Run[]};
/**
 * Plain nodes and inline comments; a comment's runs have the literal removed. A literal outside
 * the law is removed from its run (the caller reports `removed-content`) and the text stays.
 */
export function htmlCommentUnits(nodes:readonly Node[],dropped:()=>void):HtmlCommentUnit[]{
  const out:HtmlCommentUnit[]=[];
  const strip=(node:Run):Run=>({...node,formats:node.formats.filter(f=>f.type!==htmlCommentAnchorFormat)});
  const of=(node:Node)=>{if(node.kind!=="text")return undefined;const literal=node.formats.find(f=>f.type===htmlCommentAnchorFormat);return literal?{comment:htmlCommentAnchorOf(literal)}:undefined;};
  const plain=(node:Node)=>{const last=out.at(-1);if(last?.kind==="nodes")last.nodes.push(node);else out.push({kind:"nodes",nodes:[node]});};
  for(let index=0;index<nodes.length;){
    const node=nodes[index]!,found=of(node);
    if(!found){plain(node);index++;continue;}
    if(!found.comment){dropped();plain(strip(node as Run));index++;continue;}
    const value=found.comment,runs:Run[]=[];
    while(index<nodes.length){const next=of(nodes[index]!)?.comment;if(!next||next.id!==value.id||next.placement!==value.placement||next.text!==value.text)break;runs.push(strip(nodes[index] as Run));index++;}
    out.push({kind:"comment",comment:value,runs});
  }
  return out;
}
/** The comment markup for stored comment data (already admitted, so it never closes early). */
export const htmlCommentMarkup=(text:string)=>`<!--${text}-->`;
const segmenter=typeof Intl!=="undefined"&&typeof Intl.Segmenter==="function"?new Intl.Segmenter(undefined,{granularity:"grapheme"}):undefined;
/** The first grapheme cluster of a string (UTF-16 length), for anchoring a comment before text. */
export function firstGraphemeLength(value:string):number{
  if(!value)return 0;
  if(segmenter){for(const part of segmenter.segment(value))return part.segment.length;}
  const high=value.charCodeAt(0),low=value.length>=2?value.charCodeAt(1):0;
  return high>=0xd800&&high<=0xdbff&&low>=0xdc00&&low<=0xdfff?2:1;
}

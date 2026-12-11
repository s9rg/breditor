import {defaultTreeAdapter as base,parse,ErrorCodes,Parser,type DefaultTreeAdapterMap,type DefaultTreeAdapterTypes,type ParserOptions,type TreeAdapter} from "parse5";
import {Budget,boundedBytes,bytes,failLimit,limits,sourceWithinBudget} from "./budget.js";
export type HtmlNode=DefaultTreeAdapterTypes.ChildNode;
export type HtmlElement=DefaultTreeAdapterTypes.Element;
export function isElement(n:HtmlNode):n is HtmlElement{return "tagName" in n;}
export function attribute(n:HtmlElement,name:string):string|undefined{return n.attrs.find(a=>a.name===name&&a.namespace===undefined&&a.prefix===undefined)?.value;}
/** An enumerated attribute value as HTML matches it: ASCII case-insensitive and not trimmed, so `dir=" rtl "` is
 * an invalid value (no direction), as in browsers. */
export function asciiLowercase(value:string|undefined):string|undefined{return value?.replace(/[A-Z]/g,c=>c.toLowerCase());}
export function plainText(n:HtmlNode):string{return n.nodeName==="#text"?(n as DefaultTreeAdapterTypes.TextNode).value:isElement(n)?n.tagName==="br"?"\n":n.childNodes.map(plainText).join(""):"";}
function officeConditional(source:string,offset:number):boolean {
  return offset>=2&&source.startsWith("<!",offset-2)&&/^\[(?:if [^\]<>]{1,64}|endif)\]>/i.test(source.slice(offset,offset+72));
}
type Attributes=HtmlElement["attrs"];
/** Character data that is never imported as text does not count toward `textBytes`. */
const rawTextParents:ReadonlySet<string>=new Set(["style","script"]);
/**
 * Limits construction and HTML repair, including detached nodes absent from the returned tree.
 * Every limit is checked while parse5 builds the tree, so hostile input stops at the first node,
 * attribute or text run past a bound rather than after a complete parse.
 */
export function htmlTree(source:string,b:Budget):HtmlNode[] {
  const bound=b.html;
  sourceWithinBudget(source,b.renderedMarkdown?limits.outputBytes:bound.sourceBytes);
  const seen=new WeakSet<object>();let constructed=0,mutations=0,open=0,errors=0,text=0,styles=0;
  // Repair work (appends, moves, detaches, merged text before a reference node) has its own fixed
  // ratio to `nodes`. Appending text to the last child is O(1) and bounded by the source length, so
  // ordinary prose (one text token per word and space) never counts toward it.
  const maxMutations=4*bound.nodes+128;
  const observe=<T extends object>(n:T):T=>{if(!seen.has(n)){seen.add(n);if(++constructed>bound.nodes+32)failLimit("nodes");}return n;};
  const mutate=()=>{if(++mutations>maxMutations)failLimit("treeMutations");};
  const countText=(parent:DefaultTreeAdapterTypes.ParentNode,value:string)=>{if(!rawTextParents.has((parent as Partial<HtmlElement>).tagName??"")&&(text+=bytes(value))>bound.textBytes)failLimit("textBytes");};
  /**
   * Truncating attribute limits: excess attributes and oversized values are dropped, never stored.
   * parse5 re-creates reconstructed formatting elements (`<b title=...>` reopened in each later `<p>`)
   * from the same token attribute array, so the admitted array is memoised on that array's identity:
   * each source attribute is measured, and each dropped one reported, once.
   */
  const admitted=new WeakMap<Attributes,Attributes>();
  const admitElementAttributes=(attrs:Attributes):Attributes=>{
    let kept=admitted.get(attrs);
    if(kept===undefined){kept=admitAttributes(attrs,0);admitted.set(attrs,kept);}
    return kept;
  };
  const admitAttributes=(attrs:Attributes,present:number):Attributes=>{
    const kept:Attributes=[];
    for(const attr of attrs){
      if(present+kept.length>=bound.attributes){b.truncated("attributes");continue;}
      if(boundedBytes(attr.value,bound.attributeBytes)>bound.attributeBytes){b.truncated("attributeBytes");continue;}
      if(attr.name==="style"&&attr.namespace===undefined){
        if(boundedBytes(attr.value,bound.styleAttributeBytes)>bound.styleAttributeBytes){b.truncated("styleAttributeBytes");continue;}
        if(++styles>bound.styleAttributes){b.truncated("styleAttributes");continue;}
      }
      kept.push(attr);
    }
    return kept.length===attrs.length?attrs:kept;
  };
  const adapter:TreeAdapter<DefaultTreeAdapterMap>={...base,
    createDocument:()=>observe(base.createDocument()),createDocumentFragment:()=>observe(base.createDocumentFragment()),
    createElement:(name,ns,attrs)=>observe(base.createElement(name,ns,admitElementAttributes(attrs))),createCommentNode:value=>observe(base.createCommentNode(value)),createTextNode:value=>observe(base.createTextNode(value)),
    appendChild(parent,node){mutate();observe(parent);observe(node);base.appendChild(parent,node);},
    insertBefore(parent,node,ref){mutate();observe(parent);observe(node);base.insertBefore(parent,node,ref);},
    insertText(parent,value){countText(parent,value);const last=parent.childNodes.at(-1);if(last&&base.isTextNode(last)){last.value+=value;}else adapter.appendChild(parent,adapter.createTextNode(value));},
    insertTextBefore(parent,value,ref){countText(parent,value);const last=parent.childNodes[parent.childNodes.indexOf(ref)-1];if(last&&base.isTextNode(last)){mutate();last.value+=value;}else adapter.insertBefore(parent,adapter.createTextNode(value),ref);},
    detachNode(node){mutate();base.detachNode(node);},
    // parse5 adds only names the recipient lacks; drop those first so the limits see what is stored.
    adoptAttributes(node,attrs){mutate();const names=new Set(node.attrs.map(a=>a.name));base.adoptAttributes(node,admitAttributes(attrs.filter(a=>!names.has(a.name)),node.attrs.length));},
    setTemplateContent(node,content){mutate();observe(content);base.setTemplateContent(node,content);},
    setDocumentType(node,name,publicId,systemId){mutate();base.setDocumentType(node,name,publicId,systemId);for(const n of node.childNodes)observe(n);},
    onItemPush(){if(++open>bound.depth+8)failLimit("depth");},onItemPop(){open--;},
  };
  // A document parse retains authored html/body attributes in Office wrappers.
  // Missing doctype is ordinary for a clipboard fragment, not a conversion loss; neither is a
  // legacy HTML 4 doctype (LibreOffice, Cocoa HTML Writer), which repairs no content.
  // Office "downlevel-revealed" conditional markers (`<![if !supportLists]>`, `<![endif]>`)
  // are bogus comments by design; their revealed content stays ordinary parsed markup.
  const document=parseLinearAttributes(source,{scriptingEnabled:false,treeAdapter:adapter,onParseError(error){if(error.code==="missing-doctype"||error.code==="non-conforming-doctype"||error.code==="incorrectly-opened-comment"&&officeConditional(source,error.startOffset))return;if(++errors>bound.nodes)failLimit("nodes");}});
  const root=document.childNodes.find((n):n is HtmlElement=>"tagName" in n),nodes=root?[root]:[];
  // A comment before any markup (a fragment that starts with one) is a child of the document itself; it
  // belongs to the body content, where rich V6 owners keep comments.
  const body=root?.childNodes.find((n):n is HtmlElement=>"tagName" in n&&n.tagName==="body");
  if(root&&body){const leading=document.childNodes.slice(0,document.childNodes.indexOf(root)).filter(n=>n.nodeName==="#comment");
    for(const comment of leading.reverse()){(comment as {parentNode:unknown}).parentNode=body;body.childNodes.unshift(comment);}}
  if(errors)b.loss("html-repaired",errors);
  withinTreeBounds(nodes,bound.nodes,bound.depth);
  return nodes;
}
type TokenizerInternals={currentToken:{attrs:{name:string}[];location?:{attrs?:Record<string,unknown>}|null};currentAttr:{name:string};currentLocation:unknown;_leaveAttrName():void;_leaveAttrValue():void;_err(code:string):void};
/**
 * `parse` with parse5's per-attribute duplicate-name check made linear. parse5 8 checks each new
 * attribute name against every earlier one of the tag (`getTokenAttr`), so one tag with n distinct
 * attributes costs O(n^2) before any tree-adapter hook can see it: about 150,000 attributes fit the
 * 1 MiB source ceiling and took about a minute. A per-tag name set keeps the same first-wins
 * semantics and the same `duplicate-attribute` parse error. Every attribute is still tokenized
 * (linear in the source); `attributes` then truncates what is stored.
 */
export function parseLinearAttributes(source:string,options:ParserOptions<DefaultTreeAdapterMap>):DefaultTreeAdapterTypes.Document {
  const parser=new Parser<DefaultTreeAdapterMap>(options),tokenizer=parser.tokenizer as unknown as TokenizerInternals;
  if(typeof tokenizer._leaveAttrName!=="function"||typeof tokenizer._leaveAttrValue!=="function"||typeof tokenizer._err!=="function")throw Error("Unsupported parse5 tokenizer");
  const names=new WeakMap<object,Set<string>>();
  tokenizer._leaveAttrName=function(this:TokenizerInternals){
    const token=this.currentToken,attr=this.currentAttr;
    let seen=names.get(token);
    if(seen===undefined){seen=new Set(token.attrs.map(a=>a.name));names.set(token,seen);}
    if(seen.has(attr.name)){this._err(ErrorCodes.duplicateAttribute);return;}
    seen.add(attr.name);token.attrs.push(attr);
    if(token.location&&this.currentLocation){(token.location.attrs??=Object.create(null) as Record<string,unknown>)[attr.name]=this.currentLocation;this._leaveAttrValue();}
  };
  parser.tokenizer.write(source,true);
  return parser.document;
}
/**
 * The final tree bound of every HTML import: a node (element or text) more than `maxDepth`
 * levels deep, counting the document element `<html>` as level 1, fails `resource-limit`. The walk
 * is iterative, so hostile nesting cannot exhaust the call stack.
 */
function withinTreeBounds(nodes:readonly HtmlNode[],maxNodes:number,maxDepth:number):void {
  const todo:{node:HtmlNode;depth:number}[]=nodes.map(node=>({node,depth:1}));let visited=0;
  while(todo.length){const item=todo.pop()!;if(++visited>maxNodes)failLimit("nodes");if(item.depth>maxDepth)failLimit("depth");if(isElement(item.node)){for(const node of item.node.childNodes)todo.push({node,depth:item.depth+1});}}
}
/**
 * Fail `resource-limit` when this library's own output would exceed the depth bound of `htmlTree`
 * on re-import. It parses as `htmlTree` does (document mode, so a fragment gains `<html><body>`)
 * and checks depth only; the output budget already bounds its size.
 */
export function withinImportDepth(output:string):void {
  let open=0;
  const adapter:TreeAdapter<DefaultTreeAdapterMap>={...base,onItemPush(){if(++open>limits.depth+8)failLimit("depth");},onItemPop(){open--;}};
  const document=parse(output,{scriptingEnabled:false,treeAdapter:adapter});
  withinTreeBounds(document.childNodes.filter(isElement),Number.POSITIVE_INFINITY,limits.depth);
}

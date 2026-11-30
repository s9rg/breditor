import {defaultTreeAdapter as base,parse,type DefaultTreeAdapterMap,type DefaultTreeAdapterTypes,type TreeAdapter} from "parse5";
import {Budget,boundedBytes,bytes,failLimit,limits,sourceWithinBudget} from "./budget.js";
export type HtmlNode=DefaultTreeAdapterTypes.ChildNode;
export type HtmlElement=DefaultTreeAdapterTypes.Element;
export function isElement(n:HtmlNode):n is HtmlElement{return "tagName" in n;}
export function attribute(n:HtmlElement,name:string):string|undefined{return n.attrs.find(a=>a.name===name&&a.namespace===undefined&&a.prefix===undefined)?.value;}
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
  sourceWithinBudget(source,bound.sourceBytes);
  const seen=new WeakSet<object>();let constructed=0,mutations=0,open=0,errors=0,text=0,styles=0;
  const maxMutations=4*bound.nodes+128;
  const observe=<T extends object>(n:T):T=>{if(!seen.has(n)){seen.add(n);if(++constructed>bound.nodes+32)failLimit("nodes");}return n;};
  const mutate=()=>{if(++mutations>maxMutations)failLimit("nodes");};
  const countText=(parent:DefaultTreeAdapterTypes.ParentNode,value:string)=>{if(!rawTextParents.has((parent as Partial<HtmlElement>).tagName??"")&&(text+=bytes(value))>bound.textBytes)failLimit("textBytes");};
  /** Truncating attribute limits: excess attributes and oversized values are dropped, never stored. */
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
    createElement:(name,ns,attrs)=>observe(base.createElement(name,ns,admitAttributes(attrs,0))),createCommentNode:value=>observe(base.createCommentNode(value)),createTextNode:value=>observe(base.createTextNode(value)),
    appendChild(parent,node){mutate();observe(parent);observe(node);base.appendChild(parent,node);},
    insertBefore(parent,node,ref){mutate();observe(parent);observe(node);base.insertBefore(parent,node,ref);},
    insertText(parent,value){countText(parent,value);const last=parent.childNodes.at(-1);if(last&&base.isTextNode(last)){mutate();last.value+=value;}else adapter.appendChild(parent,adapter.createTextNode(value));},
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
  const document=parse(source,{scriptingEnabled:false,treeAdapter:adapter,onParseError(error){if(error.code==="missing-doctype"||error.code==="non-conforming-doctype"||error.code==="incorrectly-opened-comment"&&officeConditional(source,error.startOffset))return;if(++errors>bound.nodes)failLimit("nodes");}});
  const root=document.childNodes.find((n):n is HtmlElement=>"tagName" in n),nodes=root?[root]:[];
  if(errors)b.loss("html-repaired",errors);
  withinTreeBounds(nodes,bound.nodes,bound.depth);
  return nodes;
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

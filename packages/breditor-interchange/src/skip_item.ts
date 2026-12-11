/** Rich V6 skip-level item: a list item whose only child is one bullet or ordered list (Rust `skip_item.rs`). */
export function isSkipItem(node:{readonly kind:string;readonly type?:string;readonly children?:readonly unknown[]}):boolean{
  if(node.kind!=="element"||node.type!=="breditor/list-item"||node.children?.length!==1)return false;
  const only=node.children[0] as {kind?:unknown;type?:unknown};
  return only.kind==="element"&&(only.type==="breditor/bullet-list"||only.type==="breditor/ordered-list");
}

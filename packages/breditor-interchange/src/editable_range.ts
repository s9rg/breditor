/** Rich V6 inline editable exception (`breditor/editable-range`): a permission anchor, not content. */
export const editableRangeFormat="breditor/editable-range";
/** Interchange omits editable ranges: every exported run drops the format (Rust `export/model.rs`). */
export function withoutEditableRanges<T>(node:T):T{
  if(!node||typeof node!=="object")return node;
  const value=node as unknown as {kind?:unknown;formats?:unknown;children?:unknown};
  if(value.kind==="text"&&Array.isArray(value.formats)){
    const formats=value.formats.filter(format=>!(format&&typeof format==="object"&&(format as {type?:unknown}).type===editableRangeFormat));
    return (formats.length===value.formats.length?node:{...value,formats}) as T;
  }
  if(Array.isArray(value.children)){
    const children=value.children.map(withoutEditableRanges);
    return (children.every((child,index)=>child===(value.children as unknown[])[index])?node:{...value,children}) as T;
  }
  return node;
}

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
    const original=value.children as unknown[],stripped=original.map(withoutEditableRanges);
    if(stripped.every((child,index)=>child===original[index]))return node;
    // Neighbours whose formats became equal merge back into one run (Rust `export/model.rs`).
    const children:unknown[]=[];
    for(const child of stripped){
      const previous=children.at(-1) as {kind?:unknown;text?:unknown;formats?:unknown}|undefined,run=child as {kind?:unknown;text?:unknown;formats?:unknown};
      if(previous?.kind==="text"&&run?.kind==="text"&&JSON.stringify(previous.formats)===JSON.stringify(run.formats)){children[children.length-1]={...previous,text:`${String(previous.text)}${String(run.text)}`};continue;}
      children.push(child);
    }
    return {...value,children} as T;
  }
  return node;
}

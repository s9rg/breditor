// Rich V6 custom blocks (docs/RICH_LANGUAGE_V6.md slice 15) for interchange: the opaque value law (Rust
// `custom_block.rs`) so export, import and the static renderer agree byte for byte with the native owner. Kept
// dependency-free: `@breditor/experimental-rich-content` is optional here.
export const customBlockKind="breditor/custom-block";
const part=/^[a-z][a-z0-9-]{0,63}$/,key=/^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
// Rust `char::is_control` is Unicode Cc: U+0000–U+001F and U+007F–U+009F.
const attributeControl=/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/,fallbackControl=/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;
const loneSurrogate=/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const encoder=new TextEncoder(),bytes=(value:string):number=>encoder.encode(value).length;
const isRecord=(value:unknown):value is Record<string,unknown>=>value!==null&&typeof value==="object"&&!Array.isArray(value);
/** Rust `kind_admitted`. */
export function customKindAdmitted(kind:string):boolean{
 const [namespace,name,...rest]=kind.split("/");
 return rest.length===0&&namespace!==undefined&&name!==undefined&&namespace!=="breditor"&&part.test(namespace)&&part.test(name);
}
/** Rust `fallback_admitted`. */
export function customFallbackAdmitted(text:string):boolean{return !fallbackControl.test(text)&&!loneSurrogate.test(text)&&bytes(text)<=1024;}
function valueAdmitted(value:unknown,depth:number):boolean{
 if(value===null||typeof value==="boolean")return true;
 if(typeof value==="number")return Number.isSafeInteger(value)&&!Object.is(value,-0);
 if(typeof value==="string")return !attributeControl.test(value)&&!loneSurrogate.test(value);
 if(Array.isArray(value))return depth<4&&value.length<=64&&value.every(item=>valueAdmitted(item,depth+1));
 return isRecord(value)&&objectAdmitted(value,depth+1);
}
function objectAdmitted(entries:Record<string,unknown>,depth:number):boolean{
 const keys=Object.keys(entries);return depth<=4&&keys.length<=64&&keys.every(name=>key.test(name)&&valueAdmitted(entries[name],depth));
}
function write(value:unknown):string{
 if(Array.isArray(value))return `[${value.map(write).join(",")}]`;
 if(isRecord(value))return `{${Object.keys(value).sort().map(name=>`${JSON.stringify(name)}:${write(value[name])}`).join(",")}}`;
 return JSON.stringify(value);
}
/** Rust `canonical_attributes`. */
export function canonicalCustomAttributes(entries:unknown):string|undefined{
 if(!isRecord(entries)||!objectAdmitted(entries,1))return undefined;
 const text=write(entries);return bytes(text)<=16*1024?text:undefined;
}
/** Rust `attributes_admitted`: `text` is exactly the canonical form of an admitted object. */
export function customAttributesAdmitted(text:string):boolean{
 if(bytes(text)>16*1024)return false;
 try{return canonicalCustomAttributes(JSON.parse(text))===text;}catch{return false;}
}
/** Whether a stored custom block's properties satisfy the opaque law. */
export function customBlockAdmitted(properties:Readonly<Record<string,unknown>>):boolean{
 const kind=properties["breditor/custom-kind"],revision=properties["breditor/custom-revision"],attributes=properties["breditor/custom-attributes"],fallback=properties["breditor/custom-fallback"];
 return typeof kind==="string"&&customKindAdmitted(kind)&&typeof revision==="number"&&Number.isInteger(revision)&&revision>=1&&revision<=65_535
  &&typeof attributes==="string"&&customAttributesAdmitted(attributes)&&(fallback===undefined||(typeof fallback==="string"&&customFallbackAdmitted(fallback)));
}

import type {RichBulletStylePatch,RichListItemValuePatch,RichListNumberingPatch} from "./core.js";
/** Snapshot only primitive intent; JSON must never turn NaN or a toJSON object into a change. */
export function encodeListNumberingPatch(input:RichListNumberingPatch):RichListNumberingPatch{
 if(!input||typeof input!=="object"||Array.isArray(input)||![Object.prototype,null].includes(Object.getPrototypeOf(input)))throw new TypeError("Expected plain list numbering intent");
 const output:Record<string,unknown>={};
 for(const key of Reflect.ownKeys(input)){
  if(typeof key!=="string"||!["list","style","reversed","start","legal"].includes(key))throw new TypeError("Unknown list numbering intent field");
  const value=(input as unknown as Record<string,unknown>)[key];if(value===undefined)continue;
  if(key==="list"&&typeof value!=="string")throw new TypeError("List numbering target must be a block identity string");
  if(key==="style"&&value!==null&&typeof value!=="string")throw new TypeError("List numbering style must be a primitive string or null");
  if(key==="reversed"&&typeof value!=="boolean")throw new TypeError("List reversal must be Boolean");
  if(key==="legal"&&typeof value!=="boolean")throw new TypeError("Legal numbering must be Boolean");
  if(key==="start"&&(typeof value!=="number"||!Number.isSafeInteger(value)))throw new TypeError("List start must be a safe integer");
  output[key]=value;
 }
 return output as unknown as RichListNumberingPatch;
}
function plainIntent(input:unknown,keys:readonly string[],what:string):Record<string,unknown>{
 if(!input||typeof input!=="object"||Array.isArray(input)||![Object.prototype,null].includes(Object.getPrototypeOf(input)))throw new TypeError(`Expected plain ${what} intent`);
 const own=Reflect.ownKeys(input);
 if(own.length!==keys.length||own.some(key=>typeof key!=="string"||!keys.includes(key)))throw new TypeError(`${what} intent has exactly the fields ${keys.join(", ")}`);
 return input as Record<string,unknown>;
}
/** Rich V6: snapshot one bullet-marker intent to primitives (a closed token or null clears). */
export function encodeBulletStylePatch(input:RichBulletStylePatch):RichBulletStylePatch{
 const r=plainIntent(input,["list","style"],"Bullet style"),list=r["list"],style=r["style"];
 if(typeof list!=="string")throw new TypeError("Bullet style target must be a block identity string");
 if(style!==null&&style!=="disc"&&style!=="circle"&&style!=="square")throw new TypeError("Bullet style must be disc, circle, square or null");
 return {list,style};
}
/** Rich V6: snapshot one item-ordinal intent to primitives; NaN or a non-integer never becomes a clear. */
export function encodeListItemValuePatch(input:RichListItemValuePatch):RichListItemValuePatch{
 const r=plainIntent(input,["item","value"],"List item number"),item=r["item"],value=r["value"];
 if(typeof item!=="string")throw new TypeError("List item target must be a block identity string");
 if(value!==null&&(typeof value!=="number"||!Number.isSafeInteger(value)))throw new TypeError("List item number must be a safe integer or null");
 return {item,value};
}

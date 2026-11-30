import {BreditorRichEditor} from "@breditor/experimental-rich-content/wasm";

export function armLocalInputTrap(){
 // Test-only Wasm module equivalent to (module (func (export "trap") unreachable)).
 const {trap}=new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.of(
  0,97,115,109,1,0,0,0,
  1,4,1,96,0,0,
  3,2,1,0,
  7,8,1,4,116,114,97,112,0,0,
  10,5,1,3,0,0,11,
 ))).exports;
 const prototype=BreditorRichEditor.prototype;
 const original=Object.getOwnPropertyDescriptor(prototype,"execute");
 Object.defineProperty(prototype,"execute",{...original,value(...args){
  const {kind}=JSON.parse(args[1]);
  if(kind!=="insertPlainText"&&kind!=="replaceGeneralRangePlainText")return original.value.apply(this,args);
  Object.defineProperty(prototype,"execute",original);
  return trap();
 }});
}

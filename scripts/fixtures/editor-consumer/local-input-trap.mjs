import {BreditorRichEditor} from "@breditor/experimental-rich-content/wasm";
import {createWasmTrap} from "./native-input-trap.mjs";

export function armLocalInputTrap(){
 const trap=createWasmTrap();
 const prototype=BreditorRichEditor.prototype;
 const original=Object.getOwnPropertyDescriptor(prototype,"execute");
 Object.defineProperty(prototype,"execute",{...original,value(...args){
  const {kind}=JSON.parse(args[1]);
  if(kind!=="insertPlainText"&&kind!=="replaceGeneralRangePlainText")return original.value.apply(this,args);
  Object.defineProperty(prototype,"execute",original);
  return trap();
 }});
}

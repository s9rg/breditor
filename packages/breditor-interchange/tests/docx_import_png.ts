/** A real (tiny, valid) PNG for import fixtures. */
import {deflateSync} from "node:zlib";
import {crc32} from "../src/docx/zip.js";
export function png(width:number,height:number):Uint8Array {
  const chunk=(type:string,data:Uint8Array)=>{const out=new Uint8Array(12+data.length),v=new DataView(out.buffer);v.setUint32(0,data.length);out.set(new TextEncoder().encode(type),4);out.set(data,8);v.setUint32(8+data.length,crc32(out.subarray(4,8+data.length)));return out;};
  const ihdr=new Uint8Array(13),v=new DataView(ihdr.buffer);v.setUint32(0,width);v.setUint32(4,height);ihdr.set([8,2,0,0,0],8);
  const parts=[new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),chunk("IHDR",ihdr),chunk("IDAT",new Uint8Array(deflateSync(new Uint8Array(height*(1+3*width))))),chunk("IEND",new Uint8Array())];
  const out=new Uint8Array(parts.reduce((s,x)=>s+x.length,0));let at=0;for(const x of parts){out.set(x,at);at+=x.length;}return out;
}
export const PNG=png(8,4);

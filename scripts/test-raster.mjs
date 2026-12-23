/** Deterministic test rasters for the live-provider harness and the email-client corpus. */
import {Buffer} from "node:buffer";
import {deflateSync} from "node:zlib";

const crcTable=Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
const crc32=bytes=>{let c=0xffffffff;for(const byte of bytes)c=crcTable[(c^byte)&0xff]^(c>>>8);return (c^0xffffffff)>>>0;};
function chunk(type,data){
 const out=Buffer.alloc(12+data.length);out.writeUInt32BE(data.length,0);out.write(type,4,"latin1");data.copy(out,8);
 out.writeUInt32BE(crc32(out.subarray(4,8+data.length)),8+data.length);return out;
}
/** Deterministic RGB gradient PNG tagged with `tag`, so each use has distinct, recognizable bytes. */
export function makeTestPng(width,height,tag){
 const header=Buffer.alloc(13);header.writeUInt32BE(width,0);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
 const rows=Buffer.alloc((width*3+1)*height);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){const at=y*(width*3+1)+1+x*3;rows[at]=(x*255/Math.max(1,width-1))|0;rows[at+1]=(y*255/Math.max(1,height-1))|0;rows[at+2]=x<width/2?200:40;}
 return new Uint8Array(Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",header),
  chunk("tEXt",Buffer.from(`Comment\0Breditor ${tag}`,"latin1")),chunk("IDAT",deflateSync(rows)),chunk("IEND",Buffer.alloc(0))]));
}

/** Header dimensions of PNG and GIF bytes (the only fixtures and deliveries this harness expects). */
export function rasterHeaderSize(bytes){
 const view=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 if(view.length>=24&&view.readUInt32BE(0)===0x89504e47)return {width:view.readUInt32BE(16),height:view.readUInt32BE(20)};
 if(view.length>=10&&view.toString("latin1",0,3)==="GIF")return {width:view.readUInt16LE(6),height:view.readUInt16LE(8)};
 return undefined;
}

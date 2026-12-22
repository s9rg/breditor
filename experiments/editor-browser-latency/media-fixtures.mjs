// Deterministic PNG and GIF fixtures for the image limits in docs/SUPPORTED_LIMITS.md, generated locally.
import {createHash} from "node:crypto";
import {crc32,deflateSync} from "node:zlib";

const sha256=bytes=>createHash("sha256").update(bytes).digest("hex");
export const imageLimits=Object.freeze({
 maxFileBytes:10*1024*1024,maxPixels:32_000_000,maxDimension:16_384,maxGifFrames:500,
 maxGifCompositedPixels:128_000_000,maxStoredBytes:100*1024*1024,maxFilesPerInsertion:16,
});

function chunk(name,data){
 const type=Buffer.from(name,"latin1"),length=Buffer.alloc(4),checksum=Buffer.alloc(4);
 length.writeUInt32BE(data.length);
 checksum.writeUInt32BE(crc32(data,crc32(type)));
 return Buffer.concat([length,type,data,checksum]);
}

function describe(bytes,mime,width,height,extra={}){
 return {bytes,metadata:{mime,width,height,encodedBytes:bytes.length,sha256:sha256(bytes),...extra}};
}

/** 8-bit grayscale PNG. `shade(row)` picks one value per row, so large images stay small after deflate. */
export function grayscalePng(width,height,shade=()=>0){
 const stride=width+1,rows=Buffer.alloc(stride*height);
 for(let row=0;row<height;row++){
  const value=shade(row);
  if(value)rows.fill(value,row*stride+1,(row+1)*stride);
 }
 const header=Buffer.alloc(13);
 header.writeUInt32BE(width,0);header.writeUInt32BE(height,4);header[8]=8;header[9]=0;
 const bytes=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",header),
  chunk("IDAT",deflateSync(rows,{level:9})),chunk("IEND",Buffer.alloc(0))]);
 return describe(bytes,"image/png",width,height,{pixels:width*height});
}

/** RGB noise PNG (2048 columns), as in the 10 MiB raster workload, padded to an exact encoded size. */
let noise;
function noisePng(){
 if(noise)return noise;
 const width=2048,height=1705,stride=width*3+1,rows=Buffer.alloc(stride*height),header=Buffer.alloc(13);
 header.writeUInt32BE(width,0);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
 let state=0x9e3779b9;
 for(let row=0;row<height;row++)for(let column=1;column<stride;column++){
  state^=state<<13;state^=state>>>17;state^=state<<5;rows[row*stride+column]=state&0xff;
 }
 noise={width,height,bytes:Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",header),
  chunk("IDAT",deflateSync(rows,{level:1})),chunk("IEND",Buffer.alloc(0))])};
 return noise;
}

/** The same noise raster with a tEXt chunk naming `label`, padded so the file is exactly `encodedBytes`. */
export function paddedNoisePng(encodedBytes,label){
 const {width,height,bytes:raster}=noisePng();
 const keyword=Buffer.from("Comment\0","latin1"),prefix=Buffer.from(`${label} `,"latin1");
 const fill=encodedBytes-raster.length-keyword.length-12-prefix.length;
 if(fill<0)throw Error(`A noise PNG cannot be ${encodedBytes} bytes`);
 const text=Buffer.concat([keyword,prefix,Buffer.alloc(fill,"Installed SDK image limit fixture. ")]);
 const bytes=Buffer.concat([raster.subarray(0,-12),chunk("tEXt",text),raster.subarray(-12)]);
 if(bytes.length!==encodedBytes)throw Error("Padded PNG size mismatch");
 return describe(bytes,"image/png",width,height);
}

/** GIF89a with a two-colour global table and `frames` 1 × 1 frames on a `width` × `height` logical screen. */
export function gif(width,height,frames){
 const head=Buffer.alloc(13);
 head.write("GIF89a",0,"latin1");head.writeUInt16LE(width,6);head.writeUInt16LE(height,8);head[10]=0x80;
 const palette=Buffer.from([0,0,0,255,255,255]);
 // Graphic control (10 cs delay), image descriptor at (0, 0), LZW minimum 2: clear, index 0, end of information.
 const frame=Buffer.from([0x21,0xf9,0x04,0x00,0x0a,0x00,0x00,0x00,0x2c,0,0,0,0,1,0,1,0,0x00,0x02,0x02,0x44,0x01,0x00]);
 const bytes=Buffer.concat([head,palette,...Array.from({length:frames},()=>frame),Buffer.from([0x3b])]);
 return describe(bytes,"image/gif",width,height,{frames,screenPixels:width*height,compositedPixels:frames*width*height});
}

/**
 * At-limit and smallest representable one-past images for each decode limit. No product of two sides up to
 * 16,384 equals 32,000,001 pixels, so the one-past pixel image is 3,631 × 8,813 = 32,000,003 pixels; likewise the
 * one-past GIF is 13 frames on an 802 × 12,277 screen = 128,000,002 composited pixels.
 */
export function decodeLimitCases(){
 return [
  {limit:"decoded pixels",atLimit:grayscalePng(16_000,2_000,row=>row%255),oneOver:grayscalePng(3_631,8_813,row=>row%255)},
  {limit:"width",atLimit:grayscalePng(16_384,1,()=>128),oneOver:grayscalePng(16_385,1,()=>128)},
  {limit:"height",atLimit:grayscalePng(1,16_384,row=>row%255),oneOver:grayscalePng(1,16_385,row=>row%255)},
  {limit:"GIF frames",atLimit:gif(1,1,500),oneOver:gif(1,1,501)},
  {limit:"GIF composited pixels",atLimit:gif(640,400,500),oneOver:gif(802,12_277,13)},
 ];
}

/** Distinct tiny PNGs for the files-per-insertion limit. */
export function smallPngs(count,first=0){
 return Array.from({length:count},(_,index)=>grayscalePng(8,8,row=>(first+index+row*7)%256));
}

/**
 * Ten distinct noise PNGs whose sizes, added to `storedBytes` already in the store, reach exactly 100 MiB.
 * Nine are exactly 10 MiB; the tenth makes up the remainder.
 */
export function storeBudgetFiles(storedBytes){
 const remainder=imageLimits.maxStoredBytes-storedBytes-9*imageLimits.maxFileBytes;
 if(remainder<=0||remainder>imageLimits.maxFileBytes)throw Error("Store budget fixture does not fit");
 return Array.from({length:10},(_,index)=>paddedNoisePng(index<9?imageLimits.maxFileBytes:remainder,`store-budget-${index}`));
}

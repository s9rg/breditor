/**
 * Small, deterministic GIF fixtures for the real-browser GIF runs (experiments/editor-browser/gif-images.spec.mjs and
 * experiments/shared-browser/relay-assets.spec.mjs). Nothing is downloaded: every byte is written here.
 *
 *   node scripts/generate-gif-fixtures.mjs          # write tests/fixtures/gif/*.gif and manifest.json
 *   node scripts/generate-gif-fixtures.mjs --check  # fail if the committed files differ from this generator
 *
 * Every image stream uses 2-bit LZW (3-bit codes) and emits `clear, pixel` for each pixel, then `end`, so no decoder
 * table growth is involved. The budgets referenced are the browser admission's (`MAX_GIF_FRAMES`,
 * `GIF_DECODED_PIXEL_FACTOR` × `maxPixels`, `maxDimension`) in packages/breditor-experimental-rich-content/src/assets.
 */
import {createHash} from "node:crypto";
import {mkdirSync,readFileSync,readdirSync,writeFileSync} from "node:fs";
import {dirname,resolve} from "node:path";
import {fileURLToPath} from "node:url";

export const gifFixtureDirectory=resolve(dirname(fileURLToPath(import.meta.url)),"../tests/fixtures/gif");
const le16=value=>[value&0xff,(value>>>8)&0xff];
const ascii=text=>[...Buffer.from(text,"latin1")];
// Black, red, green, blue.
const palette=[0,0,0,255,0,0,0,255,0,0,0,255];

function imageStream(pixels){
 const codes=[];
 for(const pixel of pixels)codes.push(4,pixel);
 codes.push(5);
 const bytes=[];
 let buffer=0,bits=0;
 for(const code of codes){
  buffer|=code<<bits;bits+=3;
  while(bits>=8){bytes.push(buffer&0xff);buffer>>>=8;bits-=8;}
 }
 if(bits)bytes.push(buffer&0xff);
 const out=[2];
 for(let at=0;at<bytes.length;at+=255){const block=bytes.slice(at,at+255);out.push(block.length,...block);}
 out.push(0);
 return out;
}

/** `frames`: `{left, top, width, height, color}`; one palette index fills each frame. */
function gif({width,height,frames,trailer=true}){
 const out=[...ascii("GIF89a"),...le16(width),...le16(height),0x81,0,0,...palette];
 if(frames.length>1)out.push(0x21,0xff,11,...ascii("NETSCAPE2.0"),3,1,0,0,0);
 for(const {left=0,top=0,width:w,height:h,color} of frames){
  // Graphics control extension: no disposal, 100 ms delay, no transparency.
  out.push(0x21,0xf9,4,0,10,0,0,0);
  out.push(0x2c,...le16(left),...le16(top),...le16(w),...le16(h),0);
  out.push(...imageStream(Array.from({length:w*h},()=>color)));
 }
 if(trailer)out.push(0x3b);
 return Buffer.from(out);
}

/** The fixtures, each with what a browser admission must conclude about it. */
export function gifFixtures(){
 const animated=gif({width:4,height:4,frames:[1,2,3].map(color=>({width:4,height:4,color}))});
 // Cut inside the second frame's image data: structurally truncated.
 const second=animated.indexOf(0x2c,animated.indexOf(0x2c)+1);
 return [
  {name:"animated.gif",bytes:animated,width:4,height:4,frames:3,admitted:true},
  {name:"still.gif",bytes:gif({width:2,height:2,frames:[{width:2,height:2,color:3}]}),width:2,height:2,frames:1,admitted:true},
  {name:"truncated.gif",bytes:animated.subarray(0,second+14),width:4,height:4,frames:null,admitted:false,reason:"raster"},
  // MAX_GIF_FRAMES + 1 single-pixel frames.
  {name:"frame-bomb.gif",bytes:gif({width:1,height:1,frames:Array.from({length:501},(_,index)=>({width:1,height:1,color:1+index%3}))}),
   width:1,height:1,frames:501,admitted:false,reason:"dimensions"},
  // 4096 × 4096 = 16 Mi pixels per composited frame; 8 frames exceed 4 × 32 M decoded pixels.
  {name:"pixel-bomb.gif",bytes:gif({width:4096,height:4096,frames:Array.from({length:8},(_,index)=>({left:index,width:1,height:1,color:1}))}),
   width:4096,height:4096,frames:8,admitted:false,reason:"dimensions"},
  // One pixel wider than the 16 384 maxDimension.
  {name:"oversized.gif",bytes:gif({width:16_385,height:1,frames:[{width:1,height:1,color:1}]}),
   width:16_385,height:1,frames:1,admitted:false,reason:"dimensions"},
 ].map(fixture=>({...fixture,sha256:createHash("sha256").update(fixture.bytes).digest("hex")}));
}

/** Count image descriptors by walking the GIF blocks (a byte search would also match pixel data); -1 when malformed. */
export function gifFrameCount(bytes){
 const table=flags=>flags&0x80?3*(2<<(flags&7)):0;
 let at=13+table(bytes[10]),count=0;
 const skip=()=>{while(at<bytes.length&&bytes[at])at+=bytes[at]+1;at+=1;};
 while(at<bytes.length){
  const kind=bytes[at++];
  if(kind===0x3b)return count;
  if(kind===0x21){at+=1;skip();continue;}
  if(kind!==0x2c)return -1;
  count+=1;at+=9+table(bytes[at+8]);at+=1;skip();
 }
 return -1;
}

export function gifFixtureManifest(fixtures=gifFixtures()){
 return {format:"breditor/gif-browser-fixtures",formatVersion:1,generator:"scripts/generate-gif-fixtures.mjs",
  fixtures:fixtures.map(({bytes,...fixture})=>({...fixture,bytes:bytes.length}))};
}

/** Read the committed fixtures and fail if they differ from the generator. */
export function readGifFixtures(){
 const fixtures=gifFixtures(),manifest=JSON.parse(readFileSync(resolve(gifFixtureDirectory,"manifest.json"),"utf8"));
 if(JSON.stringify(manifest)!==JSON.stringify(gifFixtureManifest(fixtures)))throw Error("tests/fixtures/gif/manifest.json is stale; run node scripts/generate-gif-fixtures.mjs");
 const expected=[...fixtures.map(fixture=>fixture.name),"manifest.json"].sort();
 if(JSON.stringify(readdirSync(gifFixtureDirectory).sort())!==JSON.stringify(expected))throw Error("tests/fixtures/gif holds unexpected files");
 return Object.fromEntries(fixtures.map(fixture=>{
  const bytes=readFileSync(resolve(gifFixtureDirectory,fixture.name));
  if(!bytes.equals(fixture.bytes))throw Error(`tests/fixtures/gif/${fixture.name} is stale; run node scripts/generate-gif-fixtures.mjs`);
  return [fixture.name.replace(/\.gif$/u,""),{...fixture,bytes}];
 }));
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv[2]==="--check"){readGifFixtures();console.log("GIF fixtures match the generator");}
 else{
  mkdirSync(gifFixtureDirectory,{recursive:true});
  for(const {name,bytes} of gifFixtures())writeFileSync(resolve(gifFixtureDirectory,name),bytes);
  writeFileSync(resolve(gifFixtureDirectory,"manifest.json"),JSON.stringify(gifFixtureManifest(),null,1)+"\n");
  console.log(`Wrote ${gifFixtures().length} GIF fixtures to tests/fixtures/gif`);
 }
}

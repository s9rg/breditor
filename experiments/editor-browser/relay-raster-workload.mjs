import {createHash} from "node:crypto";
import {crc32,deflateSync} from "node:zlib";

export const fourPeerRelayCases=Object.freeze({
 single:"four independent browser peers retain offline edits and selective history across relay restart",
 mixed:"four peers across Chromium, Firefox and WebKit retain offline edits and selective history across relay restart",
});
export const fourPeerRelayAccounts=Object.freeze(["alice","bob","charlie","diana"]);
export const fourPeerRelayMeasurement=Object.freeze({
 attachment:"four-peer-relay-latency",format:"breditor/installed-relay-four-peer-latency",formatVersion:3,
});

function pngChunk(name,data) {
 const type=Buffer.from(name),length=Buffer.alloc(4),checksum=Buffer.alloc(4);
 length.writeUInt32BE(data.length);
 checksum.writeUInt32BE(crc32(data,crc32(type)));
 return Buffer.concat([length,type,data,checksum]);
}

/** One deterministic RGB image near the 10 MiB encoded limit, identical across browsers. */
export function relayRasterWorkload() {
 const width=2048,height=1536,stride=width*3+1;
 const rows=Buffer.alloc(stride*height),header=Buffer.alloc(13);
 header.writeUInt32BE(width,0);
 header.writeUInt32BE(height,4);
 header[8]=8;
 header[9]=2;
 let state=0x9e3779b9;
 for(let row=0;row<height;row++){
  const start=row*stride;
  for(let column=1;column<stride;column++){
   state^=state<<13;
   state^=state>>>17;
   state^=state<<5;
   rows[start+column]=state&0xff;
  }
 }
 const bytes=Buffer.concat([
  Buffer.from([137,80,78,71,13,10,26,10]),
  pngChunk("IHDR",header),
  pngChunk("IDAT",deflateSync(rows,{level:1})),
  pngChunk("IEND",Buffer.alloc(0)),
 ]);
 return {bytes,metadata:{width,height,encodedBytes:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex")}};
}

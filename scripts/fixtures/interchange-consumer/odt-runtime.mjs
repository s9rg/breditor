import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {exportOdt,exportOdtWithImages,odtContentType,odtImageBindings} from "@breditor/interchange/odt";
import {pixel} from "./pixel.mjs";

// Installed ODT-only proof: a retained native V4 document, host image bytes, sync and async receivers.
const {baseDocument}=JSON.parse(readFileSync(new URL("native-v4-checkpoint.json",import.meta.url),"utf8"));
const documentJson=JSON.stringify(baseDocument);
assert.deepEqual(odtImageBindings(documentJson),{ok:true,value:[{asset:"asset",generation:"gen"}],losses:[]});
const expected=exportOdt(documentJson,{title:"Installed ODT",language:"en",image:()=>pixel});
assert.equal(expected.ok,true,JSON.stringify(expected));
const bytes=Buffer.from(expected.value);
assert.deepEqual(bytes.subarray(0,4),Buffer.of(0x50,0x4b,0x03,0x04));
assert.equal(bytes.subarray(30,38+odtContentType.length).toString("latin1"),`mimetype${odtContentType}`);
assert.ok(bytes.includes("Pictures/image1.png"));
assert.ok(bytes.includes(pixel));
assert.ok(!expected.losses.some(({code})=>code==="image-reference"||code==="image-format"));
let calls=0;
const asynchronous=await exportOdtWithImages(documentJson,{title:"Installed ODT",language:"en",loadImage:async()=>{calls++;return pixel.buffer.slice(pixel.byteOffset,pixel.byteOffset+pixel.byteLength);}});
assert.equal(asynchronous.ok,true);assert.equal(calls,1);assert.ok(Buffer.from(asynchronous.value).equals(bytes));
console.log(JSON.stringify({passed:true,standalone:true,matchedHostReceivers:2,archiveBytes:bytes.length}));

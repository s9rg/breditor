/**
 * The document-conversion fixture: one canonical rich V4 document assembled from the Rust export golden cases
 * (crates/breditor-core/tests/fixtures/rich_export_goldens.json), so every block is exactly what the native owner
 * stores. It covers headings, inline formats, subscript/superscript, links, bullet/ordered/task lists, quotes,
 * code blocks, merged and captioned tables, images and astral Unicode text.
 */
import {readFileSync} from "node:fs";
import {deflateSync} from "node:zlib";

const cases=["headings","inline-formats","sub-and-sup-together","links","bullet-lists","ordered-lists","task-lists","blockquotes","code-blocks","tables-merged","tables-captioned","images","unicode-and-astral"];
const goldens=new URL("../crates/breditor-core/tests/fixtures/rich_export_goldens.json",import.meta.url);

/** The fixture root element: the chosen golden cases' blocks in order. Ids are unique across the cases. */
export function conversionRoot(){
  const all=JSON.parse(readFileSync(goldens,"utf8")).cases;
  const children=cases.flatMap(name=>{const found=all.find(c=>c.name===name);if(!found||found.profile!=="v4")throw Error(`missing v4 golden ${name}`);return found.root.children;});
  const ids=JSON.stringify(children).match(/"breditor\/(?:block|table|row|image)-id":"[^"]+"/g)??[];
  if(new Set(ids).size!==ids.length)throw Error("golden block ids collide");
  return {kind:"element",type:"breditor/document",entityId:null,properties:{"breditor/document-id":"conversion-fixture"},children};
}
/** The fixture as a document JSON string accepted by every exporter. */
export const conversionDocument=()=>JSON.stringify({root:conversionRoot()});

function crc32(bytes){let c=~0;for(const b of bytes){c^=b;for(let k=0;k<8;k++)c=c>>>1^(c&1?0xedb88320:0);}return ~c>>>0;}
function chunk(type,data){const out=Buffer.alloc(12+data.length);out.writeUInt32BE(data.length,0);out.write(type,4,"latin1");data.copy(out,8);out.writeUInt32BE(crc32(out.subarray(4,8+data.length)),8+data.length);return out;}
/** The one image asset the golden cases bind (`asset`/`gen`): a fixed 4x2 opaque PNG. */
export function fixturePng(){
  const header=Buffer.alloc(13);header.writeUInt32BE(4,0);header.writeUInt32BE(2,4);header[8]=8;header[9]=2;
  const rows=Buffer.from([0,26,95,180,26,95,180,26,95,180,26,95,180,0,229,165,10,229,165,10,229,165,10,229,165,10]);
  return new Uint8Array(Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",header),chunk("IDAT",deflateSync(rows)),chunk("IEND",Buffer.alloc(0))]));
}

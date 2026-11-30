/**
 * Bounded, dependency-free ZIP reader for DOCX import (PKWARE APPNOTE 6.3 subset).
 *
 * - The central directory is authoritative; every local header is cross-checked against it.
 * - Methods: STORE (0) and DEFLATE (8) only. DEFLATE uses the platform
 *   `DecompressionStream("deflate-raw")`; no inflater is bundled.
 * - Refused: encryption (traditional or strong), ZIP64, multi-disk/spanned archives, unknown
 *   methods, overlapping or out-of-range entries, absolute/`..`/backslash/drive-letter paths and
 *   names that collide case-insensitively (OPC part names are case-insensitive).
 * - Zip-bomb defence: entry count, archive size, per-entry and total inflated size and a
 *   compression-ratio bound are all checked before inflating, and inflation stops as soon as the
 *   output passes the declared size. Inflated bytes must match the declared size and CRC-32.
 * - Nothing is inflated until a caller asks for that entry.
 */
import {fail} from "../budget.js";
import {crc32} from "../docx/zip.js";

export const docxZipLimits=Object.freeze({
  /** Whole archive bytes. */
  archiveBytes:128*1024*1024,
  /** Central directory entries (directories included). */
  entries:4096,
  /** UTF-8 bytes of one entry name. */
  nameBytes:512,
  /** Inflated bytes of one entry. */
  entryBytes:32*1024*1024,
  /** Inflated bytes across every entry read from one archive. */
  totalBytes:160*1024*1024,
  /** Maximum uncompressed:compressed ratio for an entry larger than `ratioFloorBytes`. */
  ratio:200,
  ratioFloorBytes:64*1024,
});

export interface ZipDirectoryEntry {
  readonly name:string;
  readonly method:0|8;
  readonly crc:number;
  readonly compressedSize:number;
  readonly size:number;
  /** Offset of the entry data (after the local header). */
  readonly dataOffset:number;
}

const SIG_EOCD=0x06054b50,SIG_CENTRAL=0x02014b50,SIG_LOCAL=0x04034b50,SIG_ZIP64_LOCATOR=0x07064b50;

/** OPC-compatible part name check: relative, `/`-separated, no empty, `.` or `..` segments. */
export function isSafeEntryName(name:string):boolean {
  if(!name||name.length>docxZipLimits.nameBytes)return false;
  if(name.startsWith("/")||name.includes("\\")||name.includes("\u0000")||/[\u0000-\u001F\u007F]/.test(name))return false;
  if(/^[A-Za-z]:/.test(name))return false;
  const segments=(name.endsWith("/")?name.slice(0,-1):name).split("/");
  return segments.every(s=>s!==""&&s!=="."&&s!=="..");
}

export class ZipArchive {
  readonly entries:ReadonlyMap<string,ZipDirectoryEntry>;
  #bytes:Uint8Array;#inflated=0;
  private constructor(bytes:Uint8Array,entries:Map<string,ZipDirectoryEntry>){this.#bytes=bytes;this.entries=entries;}

  /** Parse and validate the directory. Throws `ConversionFailure` on any violation. */
  static open(bytes:Uint8Array):ZipArchive {
    if(bytes.length>docxZipLimits.archiveBytes)fail("resource-limit");
    if(bytes.length<22)fail("invalid-source");
    const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    // The end record is the last 22 bytes plus an optional comment of at most 65,535 bytes.
    let eocd=-1;
    for(let at=bytes.length-22;at>=Math.max(0,bytes.length-22-0xffff);at--){
      if(v.getUint32(at,true)===SIG_EOCD&&at+22+v.getUint16(at+20,true)===bytes.length){eocd=at;break;}
    }
    if(eocd<0)fail("invalid-source");
    const disk=v.getUint16(eocd+4,true),cdDisk=v.getUint16(eocd+6,true),diskEntries=v.getUint16(eocd+8,true),count=v.getUint16(eocd+10,true),cdSize=v.getUint32(eocd+12,true),cdOffset=v.getUint32(eocd+16,true);
    if(disk!==0||cdDisk!==0||diskEntries!==count)fail("unsupported-content");
    if(count===0xffff||cdSize===0xffffffff||cdOffset===0xffffffff)fail("unsupported-content");
    if(eocd>=20&&v.getUint32(eocd-20,true)===SIG_ZIP64_LOCATOR)fail("unsupported-content");
    if(count>docxZipLimits.entries)fail("resource-limit");
    if(cdOffset+cdSize>eocd)fail("invalid-source");
    const decoder=new TextDecoder("utf-8",{fatal:true}),entries=new Map<string,ZipDirectoryEntry>(),folded=new Set<string>();
    const ranges:[number,number][]=[];
    let at=cdOffset,declaredTotal=0;
    for(let i=0;i<count;i++){
      if(at+46>cdOffset+cdSize||v.getUint32(at,true)!==SIG_CENTRAL)fail("invalid-source");
      const flags=v.getUint16(at+8,true),method=v.getUint16(at+10,true),crc=v.getUint32(at+16,true),compressedSize=v.getUint32(at+20,true),size=v.getUint32(at+24,true);
      const nameLength=v.getUint16(at+28,true),extraLength=v.getUint16(at+30,true),commentLength=v.getUint16(at+32,true),startDisk=v.getUint16(at+34,true),localOffset=v.getUint32(at+42,true);
      const end=at+46+nameLength+extraLength+commentLength;if(end>cdOffset+cdSize)fail("invalid-source");
      if(flags&0x0001||flags&0x0040||flags&0x2000)fail("unsupported-content");
      if(startDisk!==0||compressedSize===0xffffffff||size===0xffffffff||localOffset===0xffffffff)fail("unsupported-content");
      // A ZIP64 extended-information extra field means 64-bit sizes we do not read.
      for(let x=at+46+nameLength;x+4<=at+46+nameLength+extraLength;){const id=v.getUint16(x,true),len=v.getUint16(x+2,true);if(id===0x0001)fail("unsupported-content");x+=4+len;}
      if(nameLength>docxZipLimits.nameBytes)fail("resource-limit");
      let name:string;try{name=decoder.decode(bytes.subarray(at+46,at+46+nameLength));}catch{fail("invalid-source");}
      if(!isSafeEntryName(name))fail("invalid-source");
      const key=name.toLowerCase();if(folded.has(key))fail("invalid-source");folded.add(key);
      if(method!==0&&method!==8)fail("unsupported-content");
      if(method===0&&compressedSize!==size)fail("invalid-source");
      if(size>docxZipLimits.entryBytes)fail("resource-limit");
      if(size>docxZipLimits.ratioFloorBytes&&size>compressedSize*docxZipLimits.ratio)fail("resource-limit");
      declaredTotal+=size;if(declaredTotal>docxZipLimits.totalBytes)fail("resource-limit");
      // Local header: same name and method, data inside the archive and before the directory.
      if(localOffset+30>cdOffset||v.getUint32(localOffset,true)!==SIG_LOCAL)fail("invalid-source");
      const localFlags=v.getUint16(localOffset+6,true),localMethod=v.getUint16(localOffset+8,true),localName=v.getUint16(localOffset+26,true),localExtra=v.getUint16(localOffset+28,true);
      if(localFlags&0x0001||localMethod!==method||localName!==nameLength)fail("invalid-source");
      for(let k=0;k<nameLength;k++)if(bytes[localOffset+30+k]!==bytes[at+46+k])fail("invalid-source");
      // Without a data descriptor the local CRC and sizes must agree with the directory.
      if(!(localFlags&0x0008)&&(v.getUint32(localOffset+14,true)!==crc||v.getUint32(localOffset+18,true)!==compressedSize||v.getUint32(localOffset+22,true)!==size))fail("invalid-source");
      const dataOffset=localOffset+30+localName+localExtra,dataEnd=dataOffset+compressedSize;
      if(dataEnd>cdOffset)fail("invalid-source");
      ranges.push([localOffset,dataEnd]);
      if(!name.endsWith("/"))entries.set(name,Object.freeze({name,method:method as 0|8,crc,compressedSize,size,dataOffset}));
      else if(size!==0)fail("invalid-source");
      at=end;
    }
    if(at!==cdOffset+cdSize)fail("invalid-source");
    // Overlapping entries (the "overlapped files" zip bomb) are refused.
    ranges.sort((a,b)=>a[0]-b[0]);
    for(let i=1;i<ranges.length;i++)if(ranges[i]![0]<ranges[i-1]![1])fail("invalid-source");
    return new ZipArchive(bytes,entries);
  }

  /** Case-insensitive lookup, as OPC part names compare. */
  find(name:string):ZipDirectoryEntry|undefined {
    const exact=this.entries.get(name);if(exact)return exact;
    const key=name.toLowerCase();for(const entry of this.entries.values())if(entry.name.toLowerCase()===key)return entry;
    return undefined;
  }

  /** Inflate one entry, bounded by its declared size and checked against its CRC-32. */
  async read(entry:ZipDirectoryEntry,maxBytes:number=docxZipLimits.entryBytes):Promise<Uint8Array> {
    if(entry.size>maxBytes)fail("resource-limit");
    if((this.#inflated+=entry.size)>docxZipLimits.totalBytes)fail("resource-limit");
    const raw=this.#bytes.subarray(entry.dataOffset,entry.dataOffset+entry.compressedSize);
    const data=entry.method===0?new Uint8Array(raw):await inflateRaw(raw,entry.size);
    if(data.length!==entry.size||crc32(data)!==entry.crc)fail("invalid-source");
    return data;
  }
}

/** Platform raw-DEFLATE with an output cap: decoding stops (and fails) past `expected` bytes. */
export async function inflateRaw(compressed:Uint8Array,expected:number):Promise<Uint8Array> {
  if(typeof DecompressionStream!=="function")fail("unsupported-content");
  let stream:DecompressionStream;
  try{stream=new DecompressionStream("deflate-raw");}catch{fail("unsupported-content");}
  const out=new Uint8Array(expected),writer=stream.writable.getWriter(),reader=stream.readable.getReader();
  // Write and close without awaiting: backpressure would otherwise deadlock before reading.
  const written=writer.write(compressed as Uint8Array<ArrayBuffer>).then(()=>writer.close()).catch(()=>undefined);
  let length=0,overflow=false,failed=false;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      if(length+value.length>expected){overflow=true;break;}
      out.set(value,length);length+=value.length;
    }
  }catch{failed=true;}
  if(overflow){await reader.cancel().catch(()=>undefined);await writer.abort().catch(()=>undefined);fail("resource-limit");}
  await written;
  if(failed||length!==expected)fail("invalid-source");
  return out;
}

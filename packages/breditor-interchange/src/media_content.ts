/**
 * Content-keyed index of packaged media for the DOCX, ODT and EPUB writers. Each pasted image
 * placement carries its own asset generation, so one picture placed twice arrives as two bindings
 * with identical bytes; packages store such bytes once. Lookup is synchronous: a length and FNV-1a
 * bucket, confirmed byte by byte, so a hash collision never merges different images.
 */
export class MediaContentIndex<T extends {readonly data:Uint8Array}> {
  readonly #buckets=new Map<string,T[]>();
  /** The earlier entry holding exactly these bytes, if any. */
  find(bytes:Uint8Array):T|undefined {return this.#buckets.get(contentKey(bytes))?.find(entry=>equalBytes(entry.data,bytes));}
  /** Record an entry whose bytes no earlier entry holds; returns it. */
  add(entry:T):T {
    const key=contentKey(entry.data),bucket=this.#buckets.get(key);
    if(bucket)bucket.push(entry);else this.#buckets.set(key,[entry]);
    return entry;
  }
}

function contentKey(bytes:Uint8Array):string {
  let hash=0x811c9dc5;for(let i=0;i<bytes.length;i++)hash=Math.imul(hash^bytes[i]!,0x01000193);
  return `${bytes.length}:${(hash>>>0).toString(16)}`;
}
function equalBytes(a:Uint8Array,b:Uint8Array):boolean {
  if(a.length!==b.length)return false;for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;return true;
}

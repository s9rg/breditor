import type {AssetLimits} from "./types.js";

/** Most frames one admitted GIF may hold. */
export const MAX_GIF_FRAMES = 500;
/** Composited decoded pixels across all frames (frames × logical screen area), as a multiple of `maxPixels`. */
export const GIF_DECODED_PIXEL_FACTOR = 4;

export type GifCheck = "ok" | "malformed" | "budget";
const le16 = (bytes: Uint8Array, at: number): number => (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8);

/** `GIF87a` or `GIF89a` with a complete logical screen descriptor. */
export function isGifSignature(bytes: Uint8Array): boolean {
  return bytes.length >= 13 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38
    && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61;
}

/** Logical screen size; frames are checked separately by `checkGifFrames`. */
export function gifScreen(bytes: Uint8Array): {width: number; height: number} {
  return {width: le16(bytes, 6), height: le16(bytes, 8)};
}

/**
 * Count the pixels one LZW image stream produces without allocating them. Every code is validated against the
 * current table; the stream must yield at least `target` pixels (excess output is ignored, as decoders do).
 */
function lzwYieldsFrame(data: Uint8Array, minimum: number, target: number): boolean {
  const clear = 1 << minimum, end = clear + 1;
  const length = new Uint16Array(4096);
  for (let code = 0; code < clear; code++) length[code] = 1;
  let size = minimum + 1, next = clear + 2, previous = -1, produced = 0, bits = 0, buffer = 0, at = 0;
  for (;;) {
    while (bits < size && at < data.length) { buffer |= (data[at++] ?? 0) << bits; bits += 8; }
    if (bits < size) break;
    const code = buffer & ((1 << size) - 1);
    buffer >>>= size; bits -= size;
    if (code === clear) { size = minimum + 1; next = clear + 2; previous = -1; continue; }
    if (code === end) break;
    if (previous < 0) {
      if (code >= clear) return false;
      produced += 1;
    } else {
      if (code > next || (code === next && next >= 4096)) return false;
      if (next < 4096) {
        length[next] = (length[previous] ?? 0) + 1;
        next += 1;
        if (next === 1 << size && size < 12) size += 1;
      }
      produced += length[code] ?? 0;
    }
    previous = code;
    if (produced >= target) return true;
  }
  return produced >= target;
}

/**
 * Walk every block of an admitted-candidate GIF and decode (count) every frame's LZW stream.
 * `malformed`: bad structure, truncation, a missing trailer or palette, frames outside the logical screen, or an
 * invalid or short image stream. `budget`: more than `MAX_GIF_FRAMES` frames, or more than
 * `GIF_DECODED_PIXEL_FACTOR × maxPixels` composited decoded pixels.
 */
export function checkGifFrames(bytes: Uint8Array, limits: Readonly<AssetLimits>): GifCheck {
  if (!isGifSignature(bytes)) return "malformed";
  const {width, height} = gifScreen(bytes), screen = width * height;
  const packed = bytes[10] ?? 0, global = (packed & 0x80) !== 0;
  let at = 13 + (global ? 3 * (2 << (packed & 7)) : 0), frames = 0;
  const subBlocks = (): number[] | undefined => {
    const spans: number[] = [];
    for (;;) {
      if (at >= bytes.length) return undefined;
      const size = bytes[at++] ?? 0;
      if (size === 0) return spans;
      if (at + size > bytes.length) return undefined;
      spans.push(at, size); at += size;
    }
  };
  while (at < bytes.length) {
    const kind = bytes[at++];
    if (kind === 0x3b) return frames > 0 ? "ok" : "malformed";
    if (kind === 0x21) {
      if (at >= bytes.length) return "malformed";
      at += 1;
      if (!subBlocks()) return "malformed";
      continue;
    }
    if (kind !== 0x2c || at + 9 > bytes.length) return "malformed";
    const left = le16(bytes, at), top = le16(bytes, at + 2), w = le16(bytes, at + 4), h = le16(bytes, at + 6);
    const flags = bytes[at + 8] ?? 0, local = (flags & 0x80) !== 0;
    at += 9 + (local ? 3 * (2 << (flags & 7)) : 0);
    if (!w || !h || left + w > width || top + h > height || (!global && !local)) return "malformed";
    frames += 1;
    if (frames > MAX_GIF_FRAMES || frames * screen > GIF_DECODED_PIXEL_FACTOR * limits.maxPixels) return "budget";
    if (at >= bytes.length) return "malformed";
    const minimum = bytes[at++] ?? 0;
    const spans = subBlocks();
    if (!spans || minimum < 2 || minimum > 8) return "malformed";
    let total = 0;
    for (let index = 1; index < spans.length; index += 2) total += spans[index] ?? 0;
    const data = new Uint8Array(total);
    for (let index = 0, offset = 0; index < spans.length; index += 2) {
      const start = spans[index] ?? 0, size = spans[index + 1] ?? 0;
      data.set(bytes.subarray(start, start + size), offset); offset += size;
    }
    if (!lzwYieldsFrame(data, minimum, w * h)) return "malformed";
  }
  return "malformed";
}

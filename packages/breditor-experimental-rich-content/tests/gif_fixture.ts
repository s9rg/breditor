/** Minimal valid GIF builder for admission tests (2-bit LZW: each pixel is `clear, 0`, then `end`). */
export interface GifFrameFixture {
 readonly left?: number;
 readonly top?: number;
 readonly width: number;
 readonly height: number;
 /** Pixels the image stream actually encodes; defaults to width × height. */
 readonly pixels?: number;
 /** Raw 3-bit codes after the frame's pixels and before `end`. */
 readonly codes?: readonly number[];
 readonly minimumCodeSize?: number;
 readonly localPalette?: boolean;
}
export interface GifFixture {
 readonly width: number;
 readonly height: number;
 readonly frames: readonly GifFrameFixture[];
 readonly globalPalette?: boolean;
 readonly trailer?: boolean;
 readonly version?: "87a" | "89a";
}
const le16 = (value: number): number[] => [value & 0xff, (value >>> 8) & 0xff];

function stream(codes: readonly number[]): number[] {
 const bytes: number[] = [];
 let buffer = 0, bits = 0;
 for (const code of codes) {
  buffer |= code << bits; bits += 3;
  while (bits >= 8) { bytes.push(buffer & 0xff); buffer >>>= 8; bits -= 8; }
 }
 if (bits) bytes.push(buffer & 0xff);
 const out: number[] = [];
 for (let at = 0; at < bytes.length; at += 255) {
  const block = bytes.slice(at, at + 255);
  out.push(block.length, ...block);
 }
 out.push(0);
 return out;
}

export function gifBytes(fixture: GifFixture): Uint8Array {
 const global = fixture.globalPalette ?? true;
 const out: number[] = [...new TextEncoder().encode(`GIF${fixture.version ?? "89a"}`), ...le16(fixture.width), ...le16(fixture.height),
  global ? 0x80 : 0, 0, 0];
 if (global) out.push(0, 0, 0, 255, 255, 255);
 // A looping Netscape application extension and a graphics control extension, as animated GIFs carry.
 if (fixture.frames.length > 1) out.push(0x21, 0xff, 11, ...new TextEncoder().encode("NETSCAPE2.0"), 3, 1, 0, 0, 0);
 for (const frame of fixture.frames) {
  out.push(0x21, 0xf9, 4, 0, 10, 0, 0, 0);
  const local = frame.localPalette ?? false;
  out.push(0x2c, ...le16(frame.left ?? 0), ...le16(frame.top ?? 0), ...le16(frame.width), ...le16(frame.height), local ? 0x80 : 0);
  if (local) out.push(255, 0, 0, 0, 0, 255);
  out.push(frame.minimumCodeSize ?? 2);
  const pixels = frame.pixels ?? frame.width * frame.height, codes: number[] = [];
  for (let index = 0; index < pixels; index++) codes.push(4, index & 1);
  out.push(...stream([...codes, ...(frame.codes ?? []), 5]));
 }
 if (fixture.trailer ?? true) out.push(0x3b);
 return Uint8Array.from(out);
}

/** A two-frame 2×2 animation. */
export const animatedGif = (): Uint8Array => gifBytes({width: 2, height: 2, frames: [{width: 2, height: 2}, {left: 1, top: 1, width: 1, height: 1}]});
/** A 1×1 still GIF87a. */
export const stillGif = (): Uint8Array => gifBytes({width: 1, height: 1, frames: [{width: 1, height: 1}], version: "87a"});

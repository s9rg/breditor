//! Bounded structural walk of a GIF, mirroring the browser admission in
//! `packages/breditor-experimental-rich-content/src/assets/gif.ts`. GIF is stored as its original
//! (possibly animated) bytes, so every frame is checked here before the full codec decode.

/// Most frames one admitted GIF may hold.
pub const MAX_GIF_FRAMES: u64 = 500;
/// Composited decoded pixels across all frames (frames × logical screen area) may not exceed this
/// multiple of [`super::MAX_PIXELS`].
pub const GIF_DECODED_PIXEL_FACTOR: u64 = 4;

/// Why a GIF failed its structural walk.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum GifRefusal {
    /// Bad structure, truncation, a missing trailer or palette, a frame outside the logical
    /// screen, or an invalid or short image stream.
    Malformed,
    /// Too many frames or composited decoded pixels.
    Budget,
}

fn le16(bytes: &[u8], at: usize) -> u64 {
    u64::from(bytes.get(at).copied().unwrap_or(0))
        | (u64::from(bytes.get(at + 1).copied().unwrap_or(0)) << 8)
}

/// Count, without allocating them, the pixels one LZW stream yields. Every code is checked
/// against the current table; at least `target` pixels are required, and excess is ignored.
fn lzw_yields_frame(data: &[u8], minimum: u32, target: u64) -> bool {
    let clear = 1_usize << minimum;
    let end = clear + 1;
    let mut length = [0_u16; 4096];
    for entry in length.iter_mut().take(clear) {
        *entry = 1;
    }
    let (mut size, mut next, mut previous) = (minimum + 1, clear + 2, None::<usize>);
    let (mut produced, mut bits, mut buffer, mut at) = (0_u64, 0_u32, 0_u32, 0_usize);
    loop {
        while bits < size && at < data.len() {
            buffer |= u32::from(data[at]) << bits;
            at += 1;
            bits += 8;
        }
        if bits < size {
            break;
        }
        let code = (buffer & ((1 << size) - 1)) as usize;
        buffer >>= size;
        bits -= size;
        if code == clear {
            size = minimum + 1;
            next = clear + 2;
            previous = None;
            continue;
        }
        if code == end {
            break;
        }
        match previous {
            None if code >= clear => return false,
            None => produced += 1,
            Some(prior) => {
                if code > next || (code == next && next >= 4096) {
                    return false;
                }
                if next < 4096 {
                    length[next] = length[prior] + 1;
                    next += 1;
                    if next == 1 << size && size < 12 {
                        size += 1;
                    }
                }
                produced += u64::from(length[code]);
            }
        }
        previous = Some(code);
        if produced >= target {
            return true;
        }
    }
    produced >= target
}

/// Read one data sub-block chain at `at`, returning its concatenated payload.
fn sub_blocks(bytes: &[u8], at: &mut usize) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    loop {
        let size = usize::from(*bytes.get(*at)?);
        *at += 1;
        if size == 0 {
            return Some(out);
        }
        out.extend_from_slice(bytes.get(*at..*at + size)?);
        *at += size;
    }
}

/// Walk every block and decode (count) every frame's LZW stream.
pub(crate) fn check_gif_frames(bytes: &[u8]) -> Result<(), GifRefusal> {
    use GifRefusal::{Budget, Malformed};
    let signature = bytes.get(..6).ok_or(Malformed)?;
    if bytes.len() < 13 || (signature != b"GIF87a" && signature != b"GIF89a") {
        return Err(Malformed);
    }
    let (width, height) = (le16(bytes, 6), le16(bytes, 8));
    let screen = width * height;
    let packed = bytes[10];
    let global = packed & 0x80 != 0;
    let mut at = 13 + if global { 3 * (2_usize << (packed & 7)) } else { 0 };
    let mut frames = 0_u64;
    while let Some(&kind) = bytes.get(at) {
        at += 1;
        match kind {
            0x3b => return if frames > 0 { Ok(()) } else { Err(Malformed) },
            0x21 => {
                at += 1;
                sub_blocks(bytes, &mut at).ok_or(Malformed)?;
            }
            0x2c => {
                if at + 9 > bytes.len() {
                    return Err(Malformed);
                }
                let (left, top) = (le16(bytes, at), le16(bytes, at + 2));
                let (w, h) = (le16(bytes, at + 4), le16(bytes, at + 6));
                let flags = bytes[at + 8];
                let local = flags & 0x80 != 0;
                at += 9 + if local { 3 * (2_usize << (flags & 7)) } else { 0 };
                if w == 0 || h == 0 || left + w > width || top + h > height || !(global || local) {
                    return Err(Malformed);
                }
                frames += 1;
                if frames > MAX_GIF_FRAMES
                    || frames * screen > GIF_DECODED_PIXEL_FACTOR * super::MAX_PIXELS
                {
                    return Err(Budget);
                }
                let minimum = u32::from(*bytes.get(at).ok_or(Malformed)?);
                at += 1;
                let data = sub_blocks(bytes, &mut at).ok_or(Malformed)?;
                if !(2..=8).contains(&minimum) || !lzw_yields_frame(&data, minimum, w * h) {
                    return Err(Malformed);
                }
            }
            _ => return Err(Malformed),
        }
    }
    Err(Malformed)
}

#[cfg(test)]
mod tests {
    use super::{GifRefusal, check_gif_frames};

    /// One 1×1 frame: 2-bit minimum code size, codes clear(4), 0, end(5) in 3-bit codes.
    fn frame(left: u8, top: u8, w: u8, h: u8) -> Vec<u8> {
        vec![0x2c, left, 0, top, 0, w, 0, h, 0, 0, 2, 2, 0x44, 0x01, 0]
    }
    fn gif(width: u16, height: u16, frames: &[Vec<u8>]) -> Vec<u8> {
        let mut out = b"GIF89a".to_vec();
        out.extend(width.to_le_bytes());
        out.extend(height.to_le_bytes());
        out.extend([0x80, 0, 0, 0, 0, 0, 255, 255, 255]);
        for item in frames {
            out.extend(item);
        }
        out.push(0x3b);
        out
    }

    #[test]
    fn admits_well_formed_frames_and_refuses_damage() {
        assert_eq!(check_gif_frames(&gif(1, 1, &[frame(0, 0, 1, 1)])), Ok(()));
        let two = gif(1, 1, &[frame(0, 0, 1, 1), frame(0, 0, 1, 1)]);
        assert_eq!(check_gif_frames(&two), Ok(()));
        for cut in 0..two.len() - 1 {
            assert_eq!(check_gif_frames(&two[..cut]), Err(GifRefusal::Malformed), "cut {cut}");
        }
        // Outside the logical screen, no frames, a short stream and an invalid first code.
        assert_eq!(check_gif_frames(&gif(1, 1, &[frame(1, 0, 1, 1)])), Err(GifRefusal::Malformed));
        assert_eq!(check_gif_frames(&gif(1, 1, &[])), Err(GifRefusal::Malformed));
        assert_eq!(check_gif_frames(&gif(1, 2, &[frame(0, 0, 1, 2)])), Err(GifRefusal::Malformed));
        let mut invalid = frame(0, 0, 1, 1);
        invalid[12] = 0x34; // clear, then code 6: not yet in the table.
        assert_eq!(check_gif_frames(&gif(1, 1, &[invalid])), Err(GifRefusal::Malformed));
    }

    #[test]
    fn refuses_frame_bombs() {
        let many = vec![frame(0, 0, 1, 1); 501];
        assert_eq!(check_gif_frames(&gif(1, 1, &many)), Err(GifRefusal::Budget));
        assert_eq!(check_gif_frames(&gif(1, 1, &many[..500])), Ok(()));
        // Five small frames on a 16000×2000 screen composite 160 M pixels, over 4 × 32 M.
        let composited = vec![frame(0, 0, 1, 1); 5];
        assert_eq!(check_gif_frames(&gif(16_000, 2_000, &composited)), Err(GifRefusal::Budget));
        assert_eq!(check_gif_frames(&gif(16_000, 2_000, &composited[..4])), Ok(()));
    }
}

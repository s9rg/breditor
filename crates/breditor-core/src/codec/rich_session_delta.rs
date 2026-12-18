//! Bounded exact JSON splices for local history branches.

use super::{
    JsonFailure, RichSessionCodecError, document_encoding::NodeEncoding,
    rich_session_json::RichSessionJsonCodec,
};
use crate::rich_content::{
    BlockId,
    local_session::{durable::Checkpoint, local_rewrite::LocalRewrite},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::future::Future;

/// Separate in-memory replay ceiling for the compact wire format. On replay the
/// expected branch is already shared with the previous state. Only replacement
/// bytes consume this budget after the base document.
const DEFAULT_EXPANDED_HISTORY_BYTES: usize = 128 * 1024 * 1024;

pub(super) fn replay_budget(codec: &RichSessionJsonCodec) -> usize {
    DEFAULT_EXPANDED_HISTORY_BYTES.max(codec.max_json_bytes)
}

pub(super) fn charge(remaining: &mut usize, bytes: usize) -> Result<(), RichSessionCodecError> {
    *remaining = remaining.checked_sub(bytes).ok_or(RichSessionCodecError::Limit)?;
    Ok(())
}

pub(super) fn branch_json(
    branch: &crate::document::NodeRef,
) -> Result<String, RichSessionCodecError> {
    serde_json::to_string(&NodeEncoding(branch))
        .map_err(|error| JsonFailure::from_serde(&error).into())
}

pub(super) fn branch_digest(json: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut hex = String::with_capacity(64);
    for byte in Sha256::digest(json.as_bytes()) {
        hex.push(char::from(HEX[usize::from(byte >> 4)]));
        hex.push(char::from(HEX[usize::from(byte & 15)]));
    }
    hex
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(super) struct BranchDelta {
    prefix_bytes: usize,
    suffix_bytes: usize,
    middle: String,
}

impl BranchDelta {
    fn between(expected: &str, replacement: &str) -> Self {
        let mut prefix_bytes = expected
            .bytes()
            .zip(replacement.bytes())
            .take_while(|(left, right)| left == right)
            .count();
        while !expected.is_char_boundary(prefix_bytes)
            || !replacement.is_char_boundary(prefix_bytes)
        {
            prefix_bytes -= 1;
        }
        let mut suffix_bytes = expected.as_bytes()[prefix_bytes..]
            .iter()
            .rev()
            .zip(replacement.as_bytes()[prefix_bytes..].iter().rev())
            .take_while(|(left, right)| left == right)
            .count();
        while !expected.is_char_boundary(expected.len() - suffix_bytes)
            || !replacement.is_char_boundary(replacement.len() - suffix_bytes)
        {
            suffix_bytes -= 1;
        }
        Self {
            prefix_bytes,
            suffix_bytes,
            middle: replacement[prefix_bytes..replacement.len() - suffix_bytes].to_owned(),
        }
    }

    pub(super) fn reconstruct(
        &self,
        expected: &str,
        maximum: usize,
        remaining: &mut usize,
    ) -> Result<String, RichSessionCodecError> {
        let suffix_start =
            expected.len().checked_sub(self.suffix_bytes).ok_or(RichSessionCodecError::Value)?;
        if self.prefix_bytes > suffix_start {
            return Err(RichSessionCodecError::Value);
        }
        let prefix = expected.get(..self.prefix_bytes).ok_or(RichSessionCodecError::Value)?;
        let suffix = expected.get(suffix_start..).ok_or(RichSessionCodecError::Value)?;
        let bytes = prefix
            .len()
            .checked_add(self.middle.len())
            .and_then(|size| size.checked_add(suffix.len()))
            .filter(|&size| size <= maximum)
            .ok_or(RichSessionCodecError::Limit)?;
        charge(remaining, bytes)?;
        let mut replacement = String::with_capacity(bytes);
        replacement.push_str(prefix);
        replacement.push_str(&self.middle);
        replacement.push_str(suffix);
        Ok(replacement)
    }
}

pub(super) struct CompactRewrite {
    pub(super) target: Option<BlockId>,
    pub(super) expected_sha256: String,
    pub(super) replacement: BranchDelta,
}

/// Replays one boundary at a time, so only one complete branch pair is held.
pub(super) fn compact_entries(
    codec: &RichSessionJsonCodec,
    checkpoint: &Checkpoint,
    base_bytes: usize,
) -> Result<Vec<CompactRewrite>, RichSessionCodecError> {
    let mut encoder = CompactEncoder::new(codec, base_bytes)?;
    checkpoint
        .replay(&codec.context)
        .map(|step| {
            let rewrite = step?.rewrite;
            let (expected, replacement) = encoder.prepare(&rewrite)?;
            Ok(CompactRewrite {
                target: rewrite.target,
                expected_sha256: branch_digest(&expected),
                replacement,
            })
        })
        .collect()
}

pub(super) async fn compact_entries_async<F>(
    codec: &RichSessionJsonCodec,
    checkpoint: &Checkpoint,
    base_bytes: usize,
    digest: &mut impl FnMut(&str) -> F,
) -> Result<Vec<CompactRewrite>, RichSessionCodecError>
where
    F: Future<Output = Result<Option<String>, RichSessionCodecError>>,
{
    let mut encoder = CompactEncoder::new(codec, base_bytes)?;
    let mut rewrites = Vec::with_capacity(checkpoint.entries.len());
    for step in checkpoint.replay(&codec.context) {
        let rewrite = step?.rewrite;
        let (expected, replacement) = encoder.prepare(&rewrite)?;
        let expected_sha256 = digest(&expected).await?.unwrap_or_else(|| branch_digest(&expected));
        if expected_sha256.len() != 64
            || !expected_sha256.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        {
            return Err(RichSessionCodecError::Value);
        }
        rewrites.push(CompactRewrite { target: rewrite.target, expected_sha256, replacement });
    }
    Ok(rewrites)
}

struct CompactEncoder {
    replay_remaining: usize,
    wire_remaining: usize,
    branch_limit: usize,
}

impl CompactEncoder {
    fn new(codec: &RichSessionJsonCodec, base_bytes: usize) -> Result<Self, RichSessionCodecError> {
        let mut replay_bytes = replay_budget(codec);
        charge(&mut replay_bytes, base_bytes)?;
        Ok(Self {
            replay_remaining: replay_bytes,
            wire_remaining: codec.max_json_bytes,
            branch_limit: codec.context.limits().max_json_bytes(),
        })
    }

    fn prepare(
        &mut self,
        rewrite: &LocalRewrite,
    ) -> Result<(String, BranchDelta), RichSessionCodecError> {
        let expected = branch_json(&rewrite.expected)?;
        let replacement = branch_json(&rewrite.replacement)?;
        if replacement.len() > self.branch_limit {
            return Err(RichSessionCodecError::Limit);
        }
        charge(&mut self.replay_remaining, replacement.len())?;
        let replacement = BranchDelta::between(&expected, &replacement);
        charge(&mut self.wire_remaining, replacement.middle.len())?;
        Ok((expected, replacement))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splice_boundaries_are_valid_utf8_and_do_not_overlap() -> Result<(), RichSessionCodecError> {
        for (before, after) in [("🙂 é", "🙃 ê"), ("prefix", "prefixsuffix"), ("same", "same")]
        {
            let delta = BranchDelta::between(before, after);
            let mut remaining = after.len();
            assert_eq!(delta.reconstruct(before, after.len(), &mut remaining)?, after);
            assert_eq!(remaining, 0);
        }
        Ok(())
    }

    #[test]
    fn invalid_splices_and_excess_replay_bytes_are_rejected() {
        let mut remaining = 20;
        let overlap = BranchDelta { prefix_bytes: 2, suffix_bytes: 2, middle: String::new() };
        assert!(matches!(
            overlap.reconstruct("abc", 20, &mut remaining),
            Err(RichSessionCodecError::Value)
        ));
        let split = BranchDelta { prefix_bytes: 1, suffix_bytes: 0, middle: String::new() };
        assert!(matches!(
            split.reconstruct("é", 20, &mut remaining),
            Err(RichSessionCodecError::Value)
        ));
        let delta = BranchDelta::between("abc", "abcdef");
        assert!(matches!(
            delta.reconstruct("abc", 5, &mut remaining),
            Err(RichSessionCodecError::Limit)
        ));
        assert!(matches!(delta.reconstruct("abc", 20, &mut 5), Err(RichSessionCodecError::Limit)));
    }
}

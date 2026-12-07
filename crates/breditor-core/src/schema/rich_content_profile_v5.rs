//! Explicit rich V5: exactly the frozen V4 grammar, slices and rules, with one change —
//! links (inline `breditor-inline/link` and image links) are admitted by the `safeLinkV2`
//! URL policy (`safeLinkV1` plus canonical `mailto:`, `tel:` and `sms:` targets).
//!
//! The policy change is a sealed rule, so V5 has its own rule revision (5) and therefore
//! its own fingerprint; every element, format and child grammar is V4's byte for byte.
//! V1–V4 specifications and fingerprints stay exact.
use super::SchemaSpec;

pub(super) fn specification(spec: SchemaSpec) -> SchemaSpec {
    let mut spec = super::rich_content_profile_v4::specification(spec);
    spec.rich_content_contract = Some(5);
    spec
}

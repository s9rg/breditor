//! The shared owner's refusals cross the Wasm boundary as payload-free display strings, and
//! `@breditor/collaboration` gives each a stable `breditor_shared.*` code by its exact text
//! (`sharedNativeErrorCode`, `docs/UI_LOCALIZATION.md`). This pins those strings: changing a
//! message must update `tests/fixtures/shared-error-messages.json`, whose codes the JavaScript
//! classifier test checks.
use breditor_collaboration::{Error, review::ReviewError, rich_replica::actions::MoveBlockError};
use breditor_core::rich_content::RichSearchError;
use serde_json::Value;
use std::{collections::BTreeSet, fs, path::Path};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn error(variant: &str) -> Option<Error> {
    Some(match variant {
        "ReadOnly" => Error::ReadOnly,
        "Restricted" => Error::Restricted,
        "GeneralHtmlPolicy" => Error::GeneralHtmlPolicy,
        "Contract(stale shared causal version)" => Error::Contract("stale shared causal version"),
        "Contract(shared grid movement)" => Error::Contract("shared grid movement"),
        "Json" => Error::Json,
        "Offset" => Error::Offset,
        "Anchor" => Error::Anchor,
        "Limit(rich action JSON bytes)" => Error::Limit("rich action JSON bytes"),
        "Limit(rich document limit)" => Error::Limit("rich document limit"),
        "Limit(rich table limit)" => Error::Limit("rich table limit"),
        "Limit(rich document image count)" => Error::Limit("rich document image count"),
        "Limit(rich journal entries)" => Error::Limit("rich journal entries"),
        "Limit(causal clock)" => Error::Limit("causal clock"),
        "WriterCollision" => Error::WriterCollision,
        "ReplayMismatch" => Error::ReplayMismatch,
        "MoveBlock(Cycle)" => Error::MoveBlock(MoveBlockError::Cycle),
        "Search(QueryLimit)" => Error::Search(RichSearchError::QueryLimit),
        "Search(Template)" => Error::Search(RichSearchError::Template),
        "Search(StaleSource)" => Error::Search(RichSearchError::StaleSource),
        "Search(Selection)" => Error::Search(RichSearchError::Selection),
        "Review(Stale)" => Error::Review(ReviewError::Stale),
        _ => return None,
    })
}

#[test]
fn every_classified_shared_message_matches_the_rust_display() -> Result {
    let fixture: Value = serde_json::from_str(include_str!("fixtures/shared-error-messages.json"))?;
    let messages = fixture["messages"].as_array().ok_or("messages")?;
    assert!(!messages.is_empty());
    for entry in messages {
        let variant = entry["variant"].as_str().ok_or("variant")?;
        let value = error(variant).ok_or_else(|| format!("unknown variant {variant}"))?;
        assert_eq!(value.to_string(), entry["message"].as_str().ok_or("message")?, "{variant}");
        assert!(entry["code"].as_str().ok_or("code")?.starts_with("breditor_shared."));
    }
    Ok(())
}

/// Every `Error::Limit` name in the shared Rust source, read from the source so the list cannot drift.
fn limit_names() -> Result<BTreeSet<String>> {
    // The research compatibility manifest runs this file from `experiments/collaboration`, whose
    // library path points at this crate's sources.
    let manifest = Path::new(env!("CARGO_MANIFEST_DIR"));
    let source = [manifest.join("src"), manifest.join("../../crates/breditor-collaboration/src")]
        .into_iter()
        .find(|path| path.join("lib.rs").is_file())
        .ok_or("shared source directory")?;
    names_in(source)
}

/// Every `Limit("…")` name in the Rust files under `source`.
fn names_in(source: std::path::PathBuf) -> Result<BTreeSet<String>> {
    let mut names = BTreeSet::new();
    let mut pending = vec![source];
    while let Some(directory) = pending.pop() {
        for entry in fs::read_dir(&directory)? {
            let path = entry?.path();
            if path.is_dir() {
                pending.push(path);
            } else if path.extension().is_some_and(|extension| extension == "rs") {
                let text = fs::read_to_string(&path)?;
                for (index, _) in text.match_indices("Limit(") {
                    let rest = text[index + "Limit(".len()..].trim_start();
                    let Some(rest) = rest.strip_prefix('"') else { continue };
                    let end = rest.find('"').ok_or("unterminated limit name")?;
                    names.insert(rest[..end].to_owned());
                }
            }
        }
    }
    Ok(names)
}

#[test]
fn every_shared_limit_has_a_pinned_typed_code() -> Result {
    let fixture: Value = serde_json::from_str(include_str!("fixtures/shared-error-messages.json"))?;
    let limits = fixture["limits"].as_object().ok_or("limits")?;
    let pinned = limits.keys().cloned().collect::<BTreeSet<_>>();
    // A new limit needs a fixture entry (and so a chosen code); a removed one must leave it.
    assert_eq!(limit_names()?, pinned);
    let typed = [
        "breditor_shared.document_limit",
        "breditor_shared.table_limit",
        "breditor_shared.image_limit",
        "breditor_shared.history_limit",
        "breditor_shared.payload_limit",
        "breditor_shared.limit",
    ];
    for (name, code) in limits {
        let code = code.as_str().ok_or("code")?;
        assert!(typed.contains(&code), "{name}: {code}");
        let leaked: &'static str = Box::leak(name.clone().into_boxed_str());
        assert_eq!(
            Error::Limit(leaked).to_string(),
            format!("feasibility budget exceeded: {name}")
        );
    }
    Ok(())
}

/// Comment refusals cross the boundary as `review resource limit: {name}`
/// (`ReviewError::Limit`); each name the native review owner can report has a pinned code.
#[test]
fn every_review_limit_has_a_pinned_typed_code() -> Result {
    let fixture: Value = serde_json::from_str(include_str!("fixtures/shared-error-messages.json"))?;
    let limits = fixture["reviewLimits"].as_object().ok_or("reviewLimits")?;
    let manifest = Path::new(env!("CARGO_MANIFEST_DIR"));
    let review = [
        manifest.join("../breditor-core/src/rich_content/review"),
        manifest.join("../../crates/breditor-core/src/rich_content/review"),
    ]
    .into_iter()
    .find(|path| path.is_dir())
    .ok_or("review source directory")?;
    assert_eq!(names_in(review)?, limits.keys().cloned().collect::<BTreeSet<_>>());
    for (name, code) in limits {
        let code = code.as_str().ok_or("code")?;
        assert!(
            [
                "breditor_shared.history_limit",
                "breditor_shared.payload_limit",
                "breditor_shared.limit"
            ]
            .contains(&code),
            "{name}: {code}"
        );
        let leaked: &'static str = Box::leak(name.clone().into_boxed_str());
        assert_eq!(
            Error::Review(ReviewError::Limit(leaked)).to_string(),
            format!("review resource limit: {name}")
        );
    }
    Ok(())
}

//! The shared owner's refusals cross the Wasm boundary as payload-free display strings, and
//! `@breditor/collaboration` gives each a stable `breditor_shared.*` code by its exact text
//! (`sharedNativeErrorCode`, `docs/UI_LOCALIZATION.md`). This pins those strings: changing a
//! message must update `tests/fixtures/shared-error-messages.json`, whose codes the JavaScript
//! classifier test checks.
use breditor_collaboration::{Error, review::ReviewError, rich_replica::actions::MoveBlockError};
use breditor_core::rich_content::RichSearchError;
use serde_json::Value;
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

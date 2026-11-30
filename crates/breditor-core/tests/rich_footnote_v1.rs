//! Footnotes as an opt-in typed inline extension (docs/FOOTNOTES.md): admission, fingerprint,
//! the generic insert/edit/remove command as one Undo step each, exact history and checkpoint
//! replay, anchor deletion deleting the note, and typing non-inheritance. No grammar change.
#![cfg(feature = "experimental-rich-content")]
#[path = "support/coverage_fixture.rs"]
#[allow(dead_code)]
mod fixture;
#[path = "support/rich_v4_frozen.rs"]
mod frozen;
use breditor_core::{
    codec::{DocumentJsonCodecV2, RichSessionJsonCodec},
    document::{Format, PropertyMap, PropertyValue},
    extension::{ExtensionLimits, ExtensionManifest, ExtensionSet},
    identity::QualifiedName,
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, RICH_FOOTNOTE_FORMAT_V1, RICH_FOOTNOTE_ID_V1, RICH_FOOTNOTE_TEXT_V1, RichDocument,
        RichFootnote, RichFootnoteError, RichLocalOutcome, RichLocalSession, RichSelectionKind,
        RichSelectionUpdate, RichTextPoint,
        actions::{DeleteText, RichAction, RichFormatChange, SetInlineFormat},
        footnote_extension_v1, ruby_extension_v1, standard_inline_extension_v1,
    },
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
    session::HistoryCapacity,
    state::EditorContext,
};
use frozen::{FROZEN, V4_LAYOUT_FINGERPRINT, V4_STANDARD_FINGERPRINT};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

/// `example/layout@1`, V4, standard inline preset V1 plus footnote V1.
const FOOTNOTE_V4_LAYOUT_FINGERPRINT: &str =
    "sha256:2f8dbf9e63312531ba1e0c40b2233b90d263d2b2768ece7d57b6405f9582d67b";
/// `breditor-editor/standard@4` (the SDK stock schema), standard inline preset V1 plus footnote V1.
const FOOTNOTE_V4_STANDARD_FINGERPRINT: &str =
    "sha256:c960e68bdbbe4dde5ada640a2f6c35497223489a873b09b0b531b86e60d75523";
/// `breditor-editor/standard@4`, standard inline preset V1 plus ruby V1 (unchanged by footnotes).
const RUBY_V4_STANDARD_FINGERPRINT: &str =
    "sha256:59b7d3c1fcbe2e85e23e526198312400e5732579d957a244d622c60a61194833";

fn compile(name: &str, version: u32, revision: u32, footnote: bool) -> Result<CompiledSchema> {
    compile_with(name, version, revision, footnote, false)
}
fn compile_with(
    name: &str,
    version: u32,
    revision: u32,
    footnote: bool,
    ruby: bool,
) -> Result<CompiledSchema> {
    let id = SchemaId::new(QualifiedName::try_new(name)?, SchemaVersion::try_new(version)?);
    let mut manifests: Vec<ExtensionManifest> = vec![standard_inline_extension_v1()];
    if footnote {
        manifests.push(footnote_extension_v1());
    }
    if ruby {
        manifests.push(ruby_extension_v1());
    }
    let extensions = ExtensionSet::try_new(manifests, ExtensionLimits::default())?;
    Ok(match revision {
        1 => CompiledSchema::try_compile_rich_content_profile(id, &extensions)?,
        2 => CompiledSchema::try_compile_rich_content_profile_v2(id, &extensions)?,
        3 => CompiledSchema::try_compile_rich_content_profile_v3(id, &extensions)?,
        4 => CompiledSchema::try_compile_rich_content_profile_v4(id, &extensions)?,
        _ => return Err("revision".into()),
    })
}
fn context(footnote: bool) -> Result<EditorContext> {
    Ok(EditorContext::new(compile("example/layout", 1, 4, footnote)?, DocumentLimits::default()))
}
fn note(id: &str, text: &str) -> Value {
    json!({"type":RICH_FOOTNOTE_FORMAT_V1,"properties":{RICH_FOOTNOTE_ID_V1:id,RICH_FOOTNOTE_TEXT_V1:text}})
}
fn run(text: &str, formats: &[Value]) -> Value {
    json!({"kind":"text","text":text,"formats":formats})
}
fn sorted(mut formats: Vec<Value>) -> Vec<Value> {
    formats.sort_by(|x, y| x["type"].as_str().cmp(&y["type"].as_str()));
    formats
}
fn root_with(runs: Vec<Value>) -> Value {
    let p = fixture::element("paragraph", "p", runs);
    let mut root =
        fixture::element("document", "unused", vec![p, fixture::paragraph("q", "Other")]);
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn admit(c: &EditorContext, root: &Value) -> Result<RichDocument> {
    let mut input = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/layout","version":1},"schemaFingerprint":c.schema().fingerprint().to_string(),"root":null});
    input["root"] = root.clone();
    Ok(RichDocument::try_admit(
        c.schema(),
        DocumentJsonCodecV2::new(c.schema().clone()).decode(&input.to_string())?,
        c.limits(),
    )?)
}
fn runs(c: &EditorContext, a: &RichLocalSession) -> Result<Value> {
    let encoded: Value = serde_json::from_str(
        &DocumentJsonCodecV2::new(c.schema().clone()).encode(a.state().document().document())?,
    )?;
    Ok(encoded["root"]["children"][0]["children"].clone())
}
fn point(offset: u64) -> Result<RichTextPoint> {
    Ok(RichTextPoint::new(BlockId::try_new("p")?, TextOffset::try_new(offset)?, Affinity::After))
}
fn owner(c: &EditorContext, raw: &Value) -> Result<RichLocalSession> {
    Ok(RichLocalSession::try_new(
        c.clone(),
        admit(c, raw)?,
        Some(RichSelectionKind::TextRange { anchor: point(0)?, focus: point(1)? }),
        HistoryCapacity::default(),
    )?)
}
fn format(id: &str, text: &str) -> Result<Format> {
    Ok(RichFootnote::try_new(id, text)?.format())
}
fn change(
    a: &RichLocalSession,
    start: u64,
    end: u64,
    change: &RichFormatChange,
) -> Result<RichAction> {
    Ok(RichAction::SetInlineFormat(SetInlineFormat::capture(
        a.state().document(),
        &BlockId::try_new("p")?,
        TextOffset::try_new(start)?,
        TextOffset::try_new(end)?,
        change,
    )?))
}

#[test]
fn footnotes_are_an_opt_in_extension_with_their_own_fingerprint_and_frozen_v4_is_unchanged()
-> Result {
    let plain = compile("example/layout", 1, 4, false)?;
    let with = compile("example/layout", 1, 4, true)?;
    assert_eq!(plain.fingerprint().to_string(), V4_LAYOUT_FINGERPRINT, "{FROZEN}");
    let stock = compile("breditor-editor/standard", 4, 4, false)?;
    assert_eq!(stock.fingerprint().to_string(), V4_STANDARD_FINGERPRINT, "{FROZEN}");
    assert_eq!(with.fingerprint().to_string(), FOOTNOTE_V4_LAYOUT_FINGERPRINT);
    assert_eq!(
        compile("breditor-editor/standard", 4, 4, true)?.fingerprint().to_string(),
        FOOTNOTE_V4_STANDARD_FINGERPRINT
    );
    // Ruby alone is unchanged; ruby plus footnotes is yet another profile.
    let ruby = compile_with("breditor-editor/standard", 4, 4, false, true)?;
    assert_eq!(ruby.fingerprint().to_string(), RUBY_V4_STANDARD_FINGERPRINT);
    let both = compile_with("breditor-editor/standard", 4, 4, true, true)?;
    assert_ne!(both.fingerprint(), ruby.fingerprint());
    assert_ne!(both.fingerprint().to_string(), FOOTNOTE_V4_STANDARD_FINGERPRINT);
    // The same grammar (rule revision, every V4 slice) with one more admitted format.
    assert_eq!(with.rich_content_revision(), Some(4));
    assert!(with.supports_rich_text_language() && with.supports_rich_mentions());
    let kind = QualifiedName::try_new(RICH_FOOTNOTE_FORMAT_V1)?;
    let contract = with.inline_format_property_contract(&kind).ok_or("contract")?;
    let names: Vec<_> = contract.properties().iter().map(|p| p.name().as_str()).collect();
    assert_eq!(names, [RICH_FOOTNOTE_ID_V1, RICH_FOOTNOTE_TEXT_V1]);
    assert!(plain.inline_format_property_contract(&kind).is_none());
    // The seam is language-independent: V1–V3 hosts may opt in too.
    for revision in 1..=3 {
        assert!(
            compile("example/layout", 1, revision, true)?
                .inline_format_property_contract(&kind)
                .is_some()
        );
    }
    assert!(
        ExtensionSet::try_new(
            vec![footnote_extension_v1(), footnote_extension_v1()],
            ExtensionLimits::default()
        )
        .is_err()
    );
    Ok(())
}

#[test]
fn documents_with_footnotes_are_admitted_only_by_footnote_profiles_and_within_the_bounds() -> Result
{
    let with = context(true)?;
    let without = context(false)?;
    let root = root_with(vec![run("Claim", &[]), run("s", &[note("n1", "Source.")])]);
    admit(&with, &root)?;
    assert!(admit(&without, &root).is_err());
    let mut input = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/layout","version":1},"schemaFingerprint":with.schema().fingerprint().to_string(),"root":root});
    assert!(DocumentJsonCodecV2::new(without.schema().clone()).decode(&input.to_string()).is_err());
    input["schemaFingerprint"] = json!(without.schema().fingerprint().to_string());
    assert!(DocumentJsonCodecV2::new(with.schema().clone()).decode(&input.to_string()).is_err());
    let only = |key: &str| json!({"type":RICH_FOOTNOTE_FORMAT_V1,"properties":{key:"x"}});
    for bad in [
        root_with(vec![run("a", &[note("", "x")])]),
        root_with(vec![run("a", &[note("n", "")])]),
        root_with(vec![run("a", &[note(&"i".repeat(65), "x")])]),
        root_with(vec![run("a", &[note("n", &"x".repeat(4097))])]),
        root_with(vec![run("a", &[only(RICH_FOOTNOTE_TEXT_V1)])]),
        root_with(vec![run("a", &[only(RICH_FOOTNOTE_ID_V1)])]),
    ] {
        assert!(admit(&with, &bad).is_err());
    }
    admit(&with, &root_with(vec![run("a", &[note(&"i".repeat(64), &"x".repeat(4096))])]))?;
    Ok(())
}

#[test]
fn footnote_policy_is_exact_and_round_trips_the_format_literal() -> Result {
    let long = "x".repeat(4096);
    for (id, text) in [
        ("n1", "Source."),
        ("local:footnote:7", "Smith (2020), p. 4"),
        ("a", "ノート"),
        ("Z.9_-:", long.as_str()),
    ] {
        let value = RichFootnote::try_new(id, text)?;
        assert_eq!((value.id(), value.text()), (id, text));
        assert_eq!(RichFootnote::of(&value.format()), Some(value));
    }
    for id in ["", "-a", ".a", "a b", "a/b", "é", &"a".repeat(65)] {
        assert_eq!(RichFootnote::try_new(id, "x"), Err(RichFootnoteError::Id), "{id:?}");
    }
    for text in [
        "",
        " a",
        "a ",
        "a\nb",
        "a\u{7}",
        "\u{202E}x",
        "x\u{2066}",
        "a\u{2028}b",
        &"x".repeat(4097),
    ] {
        assert_eq!(RichFootnote::try_new("n", text), Err(RichFootnoteError::Text), "{text:?}");
    }
    assert!(
        RichFootnote::of(&Format::new(
            QualifiedName::try_new("breditor-inline/italic")?,
            PropertyMap::default()
        ))
        .is_none()
    );
    Ok(())
}

#[test]
fn insert_edit_and_remove_are_one_exact_undo_step_each_and_replay_from_a_checkpoint() -> Result {
    let c = context(true)?;
    let strong = json!({"type":"breditor/strong","properties":{}});
    let mut a =
        owner(&c, &root_with(vec![run("Claim", std::slice::from_ref(&strong)), run(" two", &[])]))?;
    let original = runs(&c, &a)?;
    // Insert on the grapheme before a caret at offset 5 ("m"); other formats are kept.
    let insert = change(&a, 4, 5, &RichFormatChange::Set(format("n1", "First note.")?))?;
    assert_eq!(
        a.dispatch(&a.snapshot(), &[insert], RichSelectionUpdate::Map)?,
        RichLocalOutcome::ContentCommitted
    );
    assert_eq!(a.undo_depth(), 1);
    let inserted = runs(&c, &a)?;
    assert_eq!(
        inserted,
        json!([
            run("Clai", std::slice::from_ref(&strong)),
            run("m", &sorted(vec![strong.clone(), note("n1", "First note.")])),
            run(" two", &[])
        ])
    );
    // A second footnote with the same text on the adjacent grapheme stays a separate reference.
    let second = change(&a, 5, 6, &RichFormatChange::Set(format("n2", "First note.")?))?;
    a.dispatch(&a.snapshot(), &[second], RichSelectionUpdate::Map)?;
    assert_eq!(a.undo_depth(), 2);
    assert_eq!(runs(&c, &a)?[2], run(" ", &[note("n2", "First note.")]));
    a.undo(&a.snapshot())?;
    // Edit keeps the identity and replaces the text.
    let edit = change(&a, 4, 5, &RichFormatChange::Set(format("n1", "Edited.")?))?;
    a.dispatch(&a.snapshot(), &[edit], RichSelectionUpdate::Map)?;
    assert_eq!(a.undo_depth(), 2);
    assert_eq!(runs(&c, &a)?[1], run("m", &sorted(vec![strong.clone(), note("n1", "Edited.")])));
    // Remove: other formats are untouched.
    let remove = change(
        &a,
        4,
        5,
        &RichFormatChange::Remove(QualifiedName::try_new(RICH_FOOTNOTE_FORMAT_V1)?),
    )?;
    a.dispatch(&a.snapshot(), &[remove], RichSelectionUpdate::Map)?;
    assert_eq!(a.undo_depth(), 3);
    assert_eq!(runs(&c, &a)?, original);
    a.undo(&a.snapshot())?;
    a.undo(&a.snapshot())?;
    assert_eq!(runs(&c, &a)?, inserted);
    let codec = RichSessionJsonCodec::new(c.clone());
    let mut restored = codec.decode(&codec.encode(&a)?)?;
    assert_eq!(runs(&c, &restored)?, inserted);
    restored.undo(&restored.snapshot())?;
    assert_eq!(runs(&c, &restored)?, original);
    restored.redo(&restored.snapshot())?;
    restored.redo(&restored.snapshot())?;
    assert_eq!(runs(&c, &restored)?[1], run("m", &sorted(vec![strong, note("n1", "Edited.")])));
    assert!(RichSessionJsonCodec::new(context(false)?).decode(&codec.encode(&a)?).is_err());
    Ok(())
}

#[test]
fn deleting_the_anchor_deletes_the_note_and_undo_restores_both() -> Result {
    let c = context(true)?;
    let mut a = owner(
        &c,
        &root_with(vec![run("Claim", &[]), run("s", &[note("n1", "Source.")]), run(" end", &[])]),
    )?;
    let before = runs(&c, &a)?;
    let delete = RichAction::DeleteText(DeleteText::capture(
        a.state().document(),
        &BlockId::try_new("p")?,
        TextOffset::try_new(3)?,
        TextOffset::try_new(7)?,
    )?);
    a.dispatch(&a.snapshot(), &[delete], RichSelectionUpdate::Map)?;
    assert_eq!(runs(&c, &a)?, json!([run("Claend", &[])]));
    assert_eq!(a.undo_depth(), 1);
    a.undo(&a.snapshot())?;
    assert_eq!(runs(&c, &a)?, before);
    Ok(())
}

#[test]
fn an_over_bound_note_is_refused_without_publication() -> Result {
    let c = context(true)?;
    let mut a = owner(&c, &root_with(vec![run("ab", &[])]))?;
    let before = runs(&c, &a)?;
    let over = Format::new(
        QualifiedName::try_new(RICH_FOOTNOTE_FORMAT_V1)?,
        PropertyMap::try_from_sorted(vec![
            (QualifiedName::try_new(RICH_FOOTNOTE_ID_V1)?, PropertyValue::from_string("n")),
            (
                QualifiedName::try_new(RICH_FOOTNOTE_TEXT_V1)?,
                PropertyValue::from_string(&"x".repeat(4097)),
            ),
        ])?,
    );
    let action = change(&a, 1, 2, &RichFormatChange::Set(over))?;
    assert!(a.dispatch(&a.snapshot(), &[action], RichSelectionUpdate::Map).is_err());
    assert_eq!(a.undo_depth(), 0);
    assert_eq!(runs(&c, &a)?, before);
    Ok(())
}

#[test]
fn typing_after_or_before_a_reference_never_inherits_the_note() -> Result {
    let c = context(true)?;
    let strong = json!({"type":"breditor/strong","properties":{}});
    let both = sorted(vec![strong.clone(), note("n1", "Source.")]);
    let mut a = owner(
        &c,
        &root_with(vec![
            run("ab", std::slice::from_ref(&strong)),
            run("c", &both),
            run(" end", &[]),
        ]),
    )?;
    let caret = |offset| -> Result<Option<RichSelectionKind>> {
        Ok(Some(RichSelectionKind::TextRange { anchor: point(offset)?, focus: point(offset)? }))
    };
    // Right after the reference, with the caret reading the reference run (affinity before),
    // and right before it.
    let after =
        RichTextPoint::new(BlockId::try_new("p")?, TextOffset::try_new(3)?, Affinity::Before);
    a.set_selection(
        &a.snapshot(),
        Some(RichSelectionKind::TextRange { anchor: after.clone(), focus: after }),
    )?;
    a.insert_plain_text(&a.snapshot(), "X")?;
    a.set_selection(&a.snapshot(), caret(2)?)?;
    a.insert_plain_text(&a.snapshot(), "Y")?;
    assert_eq!(
        runs(&c, &a)?,
        json!([
            run("abY", std::slice::from_ref(&strong)),
            run("c", &both),
            run("X", std::slice::from_ref(&strong)),
            run(" end", &[])
        ])
    );
    Ok(())
}

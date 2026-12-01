//! Shared Select All matrix (`docs/SELECT_ALL.md`): the replica's own whole-document scope,
//! replacement, formatting and layout paths, and full keyboard ranges in both directions,
//! produce exactly the native local result on the same rich V4 + footnote document, as one
//! selective Undo step that restores the exact document and selection.
#[path = "../../breditor-core/tests/support/select_all_matrix.rs"]
mod matrix;
use breditor_collaboration::{
    Error,
    anchor::Affinity,
    rich_replica::{
        RichReplica, SharedRichProfile,
        selection::{Selection, TextPoint},
    },
};
use breditor_core::{
    codec::DocumentJsonCodecV2,
    document::{Format, FormatSet, PropertyMap, TextFragment, TextRun},
    identity::QualifiedName,
    position::{Affinity as CoreAffinity, TextOffset},
    rich_content::{
        BlockId, RichBlockAlignment, RichBlockLayoutPatch, RichDocument, RichLayoutChange,
        RichLocalSession, RichLocalSessionError, RichSelectionCoverage, RichSelectionFormatChange,
        RichSelectionKind, RichTextPoint, actions::RichActionError,
    },
    schema::DocumentLimits,
    session::HistoryCapacity,
    state::EditorContext,
};
use matrix::{Doc, docs, outline};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn profile() -> Result<SharedRichProfile> {
    let footnote = "breditor-footnote/footnote";
    let extensions = json!([{"id":{"name":footnote,"version":1},"dependencies":[],"conflicts":[],"formats":[{"kind":footnote,"revision":1,"properties":[
        {"name":"breditor-footnote/id","presence":"required","valueType":{"kind":"string","minimumUtf8Bytes":1,"maximumUtf8Bytes":64}},
        {"name":"breditor-footnote/text","presence":"required","valueType":{"kind":"string","minimumUtf8Bytes":1,"maximumUtf8Bytes":4096}}]}]}]);
    let configuration = json!({"format":"breditor/shared-rich-profile","formatVersion":4,"schema":{"name":matrix::SCHEMA,"version":1},"extensions":extensions});
    Ok(SharedRichProfile::from_standard_configuration_json_v4(&configuration.to_string())?)
}
fn input(p: &SharedRichProfile, doc: &Doc) -> String {
    matrix::source(&p.schema().fingerprint().to_string(), &doc.children)
}
/// A replica with the explicit document-selection family (which includes general ranges).
fn shared(p: &SharedRichProfile, doc: &Doc, typing: bool) -> Result<RichReplica> {
    let mut a = p.create(&input(p, doc), "101".into())?;
    a.enable_document_selection_guarded(&a.observe()?)?;
    if typing {
        a.enable_typing_history_guarded(&a.observe_document()?)?;
    }
    Ok(a)
}
/// The native local owner over the identical schema and document.
fn local(
    p: &SharedRichProfile,
    doc: &Doc,
    typing: bool,
) -> Result<(EditorContext, RichLocalSession)> {
    let c = EditorContext::new(p.schema().clone(), DocumentLimits::default());
    let d = RichDocument::try_admit(
        c.schema(),
        DocumentJsonCodecV2::new(c.schema().clone()).decode(&input(p, doc))?,
        c.limits(),
    )?;
    let mut s = RichLocalSession::try_new(c.clone(), d, None, HistoryCapacity::try_new(100)?)?;
    if typing {
        s.enable_typing_history(&s.snapshot())?;
    }
    Ok((c, s))
}
/// Root with format sets in a canonical order, so equal sets compare equal.
fn canonical(mut v: Value) -> Value {
    if let Some(formats) = v.get_mut("formats").and_then(Value::as_array_mut) {
        formats.sort_by_key(ToString::to_string);
    }
    if let Some(children) = v.get_mut("children").and_then(Value::as_array_mut) {
        for child in children {
            *child = canonical(child.take());
        }
    }
    v
}
fn shared_root(a: &RichReplica) -> Result<Value> {
    Ok(canonical(serde_json::from_str::<Value>(a.document_json())?["root"].clone()))
}
fn local_root(c: &EditorContext, s: &RichLocalSession) -> Result<Value> {
    let encoded =
        DocumentJsonCodecV2::new(c.schema().clone()).encode(s.state().document().document())?;
    Ok(canonical(serde_json::from_str::<Value>(&encoded)?["root"].clone()))
}
/// One selective Undo restores the exact source tree and document scope or range; Redo the result.
fn assert_one_exact_step(a: &mut RichReplica, before: &Value, range: Option<&Selection>) -> Result {
    let after = shared_root(a)?;
    assert_eq!((a.undo_count(), a.redo_count()), (1, 0));
    assert!(a.undo()?);
    assert_eq!(&shared_root(a)?, before);
    match range {
        None => assert!(a.document_selected()),
        Some(range) => assert_eq!(a.selection()?.as_ref(), Some(range)),
    }
    assert_eq!((a.undo_count(), a.redo_count()), (0, 1));
    assert!(a.redo()?);
    assert_eq!(shared_root(a)?, after);
    Ok(())
}
fn bold_json() -> String {
    json!({"changes":[{"kind":"set","formatsJson":"[{\"type\":\"breditor/strong\",\"properties\":{}}]"}]}).to_string()
}
fn bold() -> Result<[RichSelectionFormatChange; 1]> {
    let strong = Format::new(QualifiedName::try_new("breditor/strong")?, PropertyMap::default());
    Ok([RichSelectionFormatChange::Set(strong)])
}
/// Forward or backward range from the first text position to the last, for both owners.
fn full_range(s: &RichLocalSession, backward: bool) -> Result<(RichSelectionKind, Selection)> {
    let coverage = RichSelectionCoverage::document(s.state().document())?;
    let (first, last) =
        (coverage.text().first().ok_or("first text")?, coverage.text().last().ok_or("last")?);
    let mut ends =
        [(first.block().clone(), first.start().get()), (last.block().clone(), last.end().get())];
    if backward {
        ends.reverse();
    }
    let core = |(block, offset): &(BlockId, u64)| -> Result<RichTextPoint> {
        Ok(RichTextPoint::new(block.clone(), TextOffset::try_new(*offset)?, CoreAffinity::After))
    };
    let point = |(block, offset): &(BlockId, u64)| -> Result<TextPoint> {
        Ok(TextPoint {
            block: block.as_str().into(),
            offset: u32::try_from(*offset)?,
            affinity: Affinity::After,
        })
    };
    Ok((
        RichSelectionKind::TextRange { anchor: core(&ends[0])?, focus: core(&ends[1])? },
        Selection::TextRange { anchor: point(&ends[0])?, focus: point(&ends[1])? },
    ))
}
fn fragment(text: &str) -> Result<TextFragment> {
    Ok(if text.is_empty() {
        TextFragment::empty()
    } else {
        TextFragment::from(TextRun::try_new(text, FormatSet::default())?)
    })
}

#[test]
fn shared_select_all_replacement_matches_local_and_is_one_exact_selective_step() -> Result {
    let p = profile()?;
    for (text, typing) in [("", false), ("x", true), ("Pasted 🙂\nlines", false)] {
        for doc in docs() {
            let mut a = shared(&p, &doc, typing)?;
            a.select_document_guarded(&a.observe_document()?)?;
            let before = shared_root(&a)?;
            let request = if typing {
                json!({"paragraph":"fresh","text":text,"clockMs":"10"})
            } else {
                json!({"paragraph":"fresh","text":text})
            };
            let changed = if typing {
                a.replace_document_typing_text_json_guarded(
                    &a.observe_document()?,
                    &request.to_string(),
                )?
            } else {
                a.replace_document_plain_text_json_guarded(
                    &a.observe_document()?,
                    &request.to_string(),
                )?
            };
            assert!(changed, "{}", doc.name);
            let (c, mut s) = local(&p, &doc, typing)?;
            s.select_document(&s.snapshot())?;
            let fresh = BlockId::try_new("fresh")?;
            if typing {
                s.replace_document_typing_text(&s.snapshot(), &fresh, text, 10)?;
            } else {
                s.replace_document_plain_text(&s.snapshot(), &fresh, text)?;
            }
            assert_eq!(shared_root(&a)?, local_root(&c, &s)?, "{}", doc.name);
            let expected = if text.is_empty() {
                "document#[paragraph#fresh[]]".to_owned()
            } else {
                format!("document#[paragraph#fresh[{text:?}]]")
            };
            assert_eq!(outline(&shared_root(&a)?), expected);
            let length = u32::try_from(text.encode_utf16().count())?;
            let caret =
                TextPoint { block: "fresh".into(), offset: length, affinity: Affinity::After };
            assert_eq!(
                a.selection()?,
                Some(Selection::TextRange { anchor: caret.clone(), focus: caret })
            );
            assert_one_exact_step(&mut a, &before, None)?;
        }
    }
    Ok(())
}

#[test]
fn shared_select_all_bold_and_layout_match_local_and_code_refuses_atomically() -> Result {
    let p = profile()?;
    for doc in docs() {
        let mut a = shared(&p, &doc, false)?;
        a.select_document_guarded(&a.observe_document()?)?;
        let before = shared_root(&a)?;
        let (c, mut s) = local(&p, &doc, false)?;
        s.select_document(&s.snapshot())?;
        let local_bold = s.change_selection_formats(&s.snapshot(), &bold()?);
        let shared_bold =
            a.change_document_selection_formats_json_guarded(&a.observe_document()?, &bold_json());
        if doc.code {
            // The exact native refusal locally, and the shared admission refusal it causes.
            assert!(
                matches!(
                    local_bold,
                    Err(RichLocalSessionError::Action(RichActionError::TextTarget))
                ),
                "{}: {local_bold:?}",
                doc.name
            );
            assert!(
                matches!(shared_bold, Err(Error::Contract("document format admission"))),
                "{}: {shared_bold:?}",
                doc.name
            );
        } else {
            assert!(local_bold.is_ok() && shared_bold.is_ok(), "{}", doc.name);
        }
        if doc.code {
            assert_eq!(shared_root(&a)?, before);
            assert_eq!((a.undo_count(), a.redo_count()), (0, 0));
            assert!(a.document_selected());
        } else {
            assert_eq!(shared_root(&a)?, local_root(&c, &s)?, "{}", doc.name);
            assert!(a.document_selected());
            assert_one_exact_step(&mut a, &before, None)?;
            a.undo()?;
        }
        // Block layout reaches every text block, code included, and no atom.
        let layout = "{\"alignment\":\"center\"}";
        assert!(a.change_document_selection_layout_json_guarded(&a.observe_document()?, layout)?);
        let (c, mut s) = local(&p, &doc, false)?;
        s.select_document(&s.snapshot())?;
        let center = RichBlockLayoutPatch::try_new(
            RichLayoutChange::Set(RichBlockAlignment::Center),
            RichLayoutChange::Keep,
            RichLayoutChange::Keep,
            RichLayoutChange::Keep,
        )?;
        s.change_selection_layout(&s.snapshot(), &center)?;
        assert_eq!(shared_root(&a)?, local_root(&c, &s)?, "{}", doc.name);
    }
    Ok(())
}

#[test]
fn shared_full_keyboard_ranges_match_local_in_both_directions_and_restore_direction() -> Result {
    let p = profile()?;
    for doc in docs() {
        for text in ["", "x"] {
            let mut results = Vec::new();
            for backward in [false, true] {
                let (c, mut s) = local(&p, &doc, false)?;
                let (core_range, range) = full_range(&s, backward)?;
                s.set_selection(&s.snapshot(), Some(core_range))?;
                let inserted = fragment(text)?;
                let count =
                    s.plan_general_selection_text(&s.snapshot(), &inserted)?.empty_blocks().len();
                let ids = (0..count)
                    .map(|n| BlockId::try_new(format!("floor-{n}")))
                    .collect::<std::result::Result<Vec<_>, _>>()?;
                s.replace_general_selection_text(&s.snapshot(), &inserted, &ids)?;
                let mut a = shared(&p, &doc, false)?;
                a.set_selection_guarded(&a.observe_document()?, Some(&range))?;
                let before = shared_root(&a)?;
                let plan =
                    a.plan_general_selection_text_guarded(&a.observe_document()?, &inserted)?;
                assert_eq!(plan.empty_blocks().len(), count);
                assert!(a.replace_general_selection_text_guarded(
                    &a.observe_document()?,
                    &inserted,
                    &ids
                )?);
                assert_eq!(shared_root(&a)?, local_root(&c, &s)?, "{} {text:?}", doc.name);
                results.push((shared_root(&a)?, a.selection()?));
                assert_one_exact_step(&mut a, &before, Some(&range))?;
            }
            assert_eq!(results[0], results[1], "{} {text:?}", doc.name);
        }
        // Formatting a full range in either direction equals the Select All result.
        let mut whole = shared(&p, &doc, false)?;
        whole.select_document_guarded(&whole.observe_document()?)?;
        let expected = whole
            .change_document_selection_formats_json_guarded(
                &whole.observe_document()?,
                &bold_json(),
            )
            .is_ok()
            .then(|| shared_root(&whole))
            .transpose()?;
        for backward in [false, true] {
            let (_, s) = local(&p, &doc, false)?;
            let (_, range) = full_range(&s, backward)?;
            let mut a = shared(&p, &doc, false)?;
            a.set_selection_guarded(&a.observe_document()?, Some(&range))?;
            let before = shared_root(&a)?;
            let result =
                a.change_selection_formats_json_guarded(&a.observe_document()?, &bold_json());
            match &expected {
                None => {
                    assert!(
                        matches!(result, Err(Error::Contract("selection format admission"))),
                        "{}: {result:?}",
                        doc.name
                    );
                    assert_eq!(shared_root(&a)?, before);
                }
                Some(expected) => {
                    assert!(result?);
                    assert_eq!(&shared_root(&a)?, expected, "{}", doc.name);
                    assert_one_exact_step(&mut a, &before, Some(&range))?;
                }
            }
        }
    }
    Ok(())
}

#[test]
fn shared_full_keyboard_range_layout_matches_select_all_in_both_directions() -> Result {
    let p = profile()?;
    let layout = "{\"alignment\":\"center\"}";
    for doc in docs() {
        let mut whole = shared(&p, &doc, false)?;
        whole.select_document_guarded(&whole.observe_document()?)?;
        assert!(
            whole.change_document_selection_layout_json_guarded(
                &whole.observe_document()?,
                layout
            )?
        );
        let expected = shared_root(&whole)?;
        for backward in [false, true] {
            let (_, s) = local(&p, &doc, false)?;
            let (_, range) = full_range(&s, backward)?;
            let mut a = shared(&p, &doc, false)?;
            a.set_selection_guarded(&a.observe_document()?, Some(&range))?;
            let before = shared_root(&a)?;
            assert!(a.change_selection_layout_json_guarded(&a.observe_document()?, layout)?);
            assert_eq!(shared_root(&a)?, expected, "{} backward={backward}", doc.name);
            assert_eq!(a.selection()?.as_ref(), Some(&range));
            assert_one_exact_step(&mut a, &before, Some(&range))?;
        }
    }
    Ok(())
}

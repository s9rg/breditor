//! Unicode-aware literal search (canonical equivalence, full case folding, grapheme-safe
//! ranges), the hidden/non-editable content policy and one-step Replace All
//! (`docs/RICH_SEARCH.md`, "Unicode equivalence" and "Hidden and non-editable content").
#![cfg(feature = "experimental-rich-content")]
#[path = "support/coverage_fixture.rs"]
#[allow(dead_code)]
mod fixture;
use breditor_core::{
    codec::{DocumentJsonCodecV2, decode_rich_search_query},
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, RICH_FOOTNOTE_FORMAT_V1, RICH_FOOTNOTE_ID_V1, RICH_FOOTNOTE_TEXT_V1,
        RICH_RUBY_ANNOTATION_V1, RICH_RUBY_FORMAT_V1, RichCaseChange, RichCaseRequest,
        RichDocument, RichLocalOutcome, RichLocalSession, RichLocalSessionError,
        RichRestrictedPolicy, RichSearchEquivalence, RichSearchError, RichSearchMode,
        RichSearchQuery, RichSearchReplacement, RichSearchReplacementMode, RichSearchResults,
        RichSelectionKind, RichTextPoint, find_rich_text, footnote_extension_v1,
        plan_rich_search_replace_all, plan_rich_search_replace_one, ruby_extension_v1,
        standard_inline_extension_v1,
    },
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
    session::HistoryCapacity,
    state::EditorContext,
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn context() -> Result<EditorContext> {
    let id = SchemaId::new(QualifiedName::try_new("example/layout")?, SchemaVersion::try_new(1)?);
    let extensions = ExtensionSet::try_new(
        vec![standard_inline_extension_v1(), footnote_extension_v1(), ruby_extension_v1()],
        ExtensionLimits::default(),
    )?;
    Ok(EditorContext::new(
        CompiledSchema::try_compile_rich_content_profile_v4(id, &extensions)?,
        DocumentLimits::default(),
    ))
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
fn encode(c: &EditorContext, d: &RichDocument) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(
        &DocumentJsonCodecV2::new(c.schema().clone()).encode(d.document())?,
    )?["root"]
        .clone())
}
fn run(text: &str, formats: &[Value]) -> Value {
    json!({"kind":"text","text":text,"formats":formats})
}
fn note(id: &str) -> Value {
    json!({"type":RICH_FOOTNOTE_FORMAT_V1,"properties":{RICH_FOOTNOTE_ID_V1:id,RICH_FOOTNOTE_TEXT_V1:"A note"}})
}
fn mention() -> Value {
    json!({"type":"breditor/mention","properties":{"breditor/mention-id":"u-1","breditor/mention-kind":"user","breditor/mention-label":"Cafe"}})
}
fn document(children: Vec<Value>) -> Value {
    let mut root = fixture::element("document", "unused", children);
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn prose(text: &str) -> Value {
    document(vec![fixture::paragraph("p", text)])
}
fn canonical(pattern: &str, case_sensitive: bool) -> Result<RichSearchQuery> {
    Ok(RichSearchQuery::try_new(pattern, RichSearchMode::Literal, case_sensitive, false)?
        .with_equivalence(RichSearchEquivalence::Canonical)?)
}
fn spans(results: &RichSearchResults) -> Vec<(String, u64, u64)> {
    results
        .matches()
        .iter()
        .map(|m| (m.block().as_str().to_owned(), m.start().get(), m.end().get()))
        .collect()
}
fn texts(results: &RichSearchResults) -> Result<Vec<String>> {
    (0..results.matches().len())
        .map(|index| Ok(results.capture_text(index, 0)?.ok_or("capture")?))
        .collect()
}
fn literal(text: &str) -> Result<RichSearchReplacement> {
    Ok(RichSearchReplacement::try_new(text, RichSearchReplacementMode::Literal)?)
}
fn point(block: &str, offset: u64) -> Result<RichTextPoint> {
    Ok(RichTextPoint::new(BlockId::try_new(block)?, TextOffset::try_new(offset)?, Affinity::After))
}
fn owner(c: &EditorContext, root: &Value) -> Result<RichLocalSession> {
    Ok(RichLocalSession::try_new(
        c.clone(),
        admit(c, root)?,
        Some(RichSelectionKind::TextRange { anchor: point("p", 0)?, focus: point("p", 0)? }),
        HistoryCapacity::default(),
    )?)
}
fn block_text(c: &EditorContext, d: &RichDocument, index: usize) -> Result<String> {
    let root = encode(c, d)?;
    Ok(root["children"][index]["children"]
        .as_array()
        .ok_or("runs")?
        .iter()
        .filter_map(|run| run["text"].as_str())
        .collect())
}

#[test]
fn composed_and_decomposed_spellings_are_canonically_equal() -> Result {
    let c = context()?;
    // "café" precomposed, then "cafe" + U+0301, then "CAFÉ".
    let d = admit(&c, &prose("café cafe\u{301} CAFÉ"))?;
    for pattern in ["café", "cafe\u{301}"] {
        let found = find_rich_text(&d, &canonical(pattern, true)?)?;
        assert_eq!(spans(&found), [("p".into(), 0, 4), ("p".into(), 5, 10)], "{pattern:?}");
        let folded = find_rich_text(&d, &canonical(pattern, false)?)?;
        assert_eq!(texts(&folded)?, ["café", "cafe\u{301}", "CAFÉ"]);
    }
    // The exact default keeps code-point identity and simple folding.
    let exact = RichSearchQuery::try_new("café", RichSearchMode::Literal, false, false)?;
    assert_eq!(exact.equivalence(), RichSearchEquivalence::Exact);
    assert_eq!(texts(&find_rich_text(&d, &exact)?)?, ["café", "CAFÉ"]);
    Ok(())
}

#[test]
fn full_case_folding_expands_and_contracts() -> Result {
    let c = context()?;
    let d = admit(&c, &prose("Straße STRASSE strasse Straẞe ﬁne FINE ΣΊΣΥΦΟΣ σίσυφος"))?;
    let found = find_rich_text(&d, &canonical("strasse", false)?)?;
    assert_eq!(texts(&found)?, ["Straße", "STRASSE", "strasse", "Straẞe"]);
    let found = find_rich_text(&d, &canonical("STRAßE", false)?)?;
    assert_eq!(found.matches().len(), 4);
    assert_eq!(texts(&find_rich_text(&d, &canonical("fine", false)?)?)?, ["ﬁne", "FINE"]);
    // Final sigma folds with sigma; precomposed tonos is canonically equal to its NFD.
    let found = find_rich_text(&d, &canonical("σι\u{301}συφοσ", false)?)?;
    assert_eq!(texts(&found)?, ["ΣΊΣΥΦΟΣ", "σίσυφος"]);
    // A partial fold of one cluster never matches: "s" is not a whole "ß" and "f" is not "ﬁ".
    let d = admit(&c, &prose("ß ﬁ"))?;
    assert!(find_rich_text(&d, &canonical("s", false)?)?.matches().is_empty());
    assert!(find_rich_text(&d, &canonical("f", false)?)?.matches().is_empty());
    // Case-sensitive canonical search does not fold.
    let d = admit(&c, &prose("Straße STRASSE"))?;
    assert_eq!(texts(&find_rich_text(&d, &canonical("Straße", true)?)?)?, ["Straße"]);
    Ok(())
}

#[test]
fn turkic_dotless_and_dotted_i_follow_the_untailored_default() -> Result {
    let c = context()?;
    // I, i, ı (U+0131), İ (U+0130), i + U+0307.
    let d = admit(&c, &prose("I i ı İ i\u{307}"))?;
    let found = |pattern: &str| -> Result<Vec<String>> {
        texts(&find_rich_text(&d, &canonical(pattern, false)?)?)
    };
    assert_eq!(found("i")?, ["I", "i"]);
    assert_eq!(found("I")?, ["I", "i"]);
    assert_eq!(found("ı")?, ["ı"]);
    assert_eq!(found("İ")?, ["İ", "i\u{307}"]);
    Ok(())
}

#[test]
fn ranges_cover_whole_grapheme_clusters_and_utf16_units() -> Result {
    let c = context()?;
    // "e" never matches inside "e" + U+0301; an emoji modifier sequence stays whole.
    let d = admit(&c, &prose("e\u{301}e 👍🏽👍 x\u{1F600}y"))?;
    assert_eq!(spans(&find_rich_text(&d, &canonical("e", true)?)?), [("p".into(), 2, 3)]);
    assert_eq!(spans(&find_rich_text(&d, &canonical("👍", true)?)?), [("p".into(), 8, 10)]);
    assert_eq!(spans(&find_rich_text(&d, &canonical("👍🏽", true)?)?), [("p".into(), 4, 8)]);
    // Surrogate pairs map to two UTF-16 units each.
    assert_eq!(spans(&find_rich_text(&d, &canonical("x😀y", true)?)?), [("p".into(), 11, 15)]);
    // Combining marks are reordered canonically before comparison.
    let d = admit(&c, &prose("q\u{323}\u{301}"))?;
    assert_eq!(spans(&find_rich_text(&d, &canonical("q\u{301}\u{323}", true)?)?).len(), 1);
    Ok(())
}

#[test]
fn whole_words_and_formatting_runs_apply_on_original_text() -> Result {
    let c = context()?;
    let strong = json!({"type":"breditor/strong","properties":{}});
    let d = admit(
        &c,
        &document(vec![fixture::element(
            "paragraph",
            "p",
            vec![run("Ca", &[]), run("fe\u{301}", &[strong]), run(" cafés", &[])],
        )]),
    )?;
    let query = RichSearchQuery::try_new("CAFÉ", RichSearchMode::Literal, false, true)?
        .with_equivalence(RichSearchEquivalence::Canonical)?;
    assert_eq!(spans(&find_rich_text(&d, &query)?), [("p".into(), 0, 5)]);
    Ok(())
}

#[test]
fn canonical_equivalence_is_literal_only_and_codec_opt_in() -> Result {
    let regex = RichSearchQuery::try_new("a", RichSearchMode::Regex, false, false)?;
    assert_eq!(
        regex.clone().with_equivalence(RichSearchEquivalence::Canonical).err(),
        Some(RichSearchError::Equivalence)
    );
    assert!(regex.with_equivalence(RichSearchEquivalence::Exact).is_ok());
    let decoded = decode_rich_search_query(
        r#"{"pattern":"é","mode":"literal","caseSensitive":false,"wholeWords":false,"unicode":"canonical"}"#,
    )?;
    assert_eq!(decoded.equivalence(), RichSearchEquivalence::Canonical);
    let absent = decode_rich_search_query(
        r#"{"pattern":"é","mode":"literal","caseSensitive":false,"wholeWords":false}"#,
    )?;
    assert_eq!(absent.equivalence(), RichSearchEquivalence::Exact);
    for bad in [
        r#"{"pattern":"é","mode":"regex","caseSensitive":false,"wholeWords":false,"unicode":"canonical"}"#,
        r#"{"pattern":"é","mode":"literal","caseSensitive":false,"wholeWords":false,"unicode":"nfkc"}"#,
    ] {
        assert!(decode_rich_search_query(bad).is_err(), "{bad}");
    }
    Ok(())
}

#[test]
fn canonical_replace_all_is_one_undo_step_and_keeps_unmatched_text() -> Result {
    let c = context()?;
    let mut a = owner(&c, &prose("Café, cafe\u{301} and STRASSE or Straße."))?;
    let before = a.state().document().clone();
    let found = find_rich_text(a.state().document(), &canonical("cafe\u{301}", false)?)?;
    assert_eq!(found.matches().len(), 2);
    a.replace_search_all(&a.snapshot(), &found, &literal("tea")?)?;
    let found = find_rich_text(a.state().document(), &canonical("strasse", false)?)?;
    a.replace_search_all(&a.snapshot(), &found, &literal("road")?)?;
    assert_eq!(block_text(&c, a.state().document(), 0)?, "tea, tea and road or road.");
    assert_eq!(a.undo_depth(), 2);
    a.undo(&a.snapshot())?;
    assert_eq!(block_text(&c, a.state().document(), 0)?, "tea, tea and STRASSE or Straße.");
    a.undo(&a.snapshot())?;
    assert_eq!(a.state().document().document(), before.document());
    a.redo(&a.snapshot())?;
    assert_eq!(block_text(&c, a.state().document(), 0)?, "tea, tea and STRASSE or Straße.");
    Ok(())
}

/// `p`: "Cafe @Cafe cafe" with the middle mention, a footnote anchor on the last
/// "e" of "note"; `b`: a collapsed section body; an image whose alt text is "cafe".
fn policy_root() -> Value {
    let p = fixture::element(
        "paragraph",
        "p",
        vec![
            run("Cafe ", &[]),
            run("@Cafe", &[mention()]),
            run(" cafe not", &[]),
            run("e", &[note("n1")]),
            run(" note", &[]),
        ],
    );
    let mut summary = fixture::paragraph("s", "Cafe summary");
    summary["type"] = json!("breditor/details-summary");
    let section = fixture::element("details", "d", vec![summary, fixture::paragraph("b", "cafe")]);
    let mut image = fixture::element("image", "image", vec![fixture::paragraph("caption", "x")]);
    image["properties"] = json!({"breditor/block-id":"image","breditor/image-id":"img","breditor/asset-id":"asset","breditor/asset-generation":"gen","breditor/decorative":false,"breditor/alt-text":"cafe"});
    document(vec![p, section, image])
}

#[test]
fn hidden_and_non_editable_content_policy() -> Result {
    let c = context()?;
    let d = admit(&c, &policy_root())?;
    for query in [
        canonical("cafe", false)?,
        RichSearchQuery::try_new("cafe", RichSearchMode::Literal, false, false)?,
        RichSearchQuery::try_new("c.fe", RichSearchMode::Regex, false, false)?,
    ] {
        // Mentions are never matched; the collapsed body and the summary are searched;
        // image alt text is not a search domain.
        let found = find_rich_text(&d, &query)?;
        assert_eq!(
            spans(&found),
            [("p".into(), 0, 4), ("p".into(), 11, 15), ("s".into(), 0, 4), ("b".into(), 0, 4)],
            "{query:?}"
        );
    }
    // Footnote anchors are found (visible text), including across the anchor run.
    let found = find_rich_text(&d, &canonical("note", false)?)?;
    assert_eq!(spans(&found), [("p".into(), 16, 20), ("p".into(), 21, 25)]);
    Ok(())
}

#[test]
fn replacement_never_changes_a_footnote_anchor_or_mention() -> Result {
    let c = context()?;
    let mut a = owner(&c, &policy_root())?;
    let found = find_rich_text(a.state().document(), &canonical("note", false)?)?;
    // "note" at [16, 20) ends on the anchor "e"; " note" at [21, 25) is plain.
    assert_eq!(found.matches().len(), 2);
    assert_eq!(
        plan_rich_search_replace_one(&found, 0, &literal("memo")?).err(),
        Some(RichSearchError::Protected)
    );
    // A mixed protected/editable Replace All refuses the entire change.
    assert_eq!(
        plan_rich_search_replace_all(&found, &literal("memo")?).err(),
        Some(RichSearchError::Protected)
    );
    // The results report the protected count before any replacement is chosen.
    assert_eq!(found.protected_matches()?, 1);
    let before = encode(&c, a.state().document())?;
    assert!(matches!(
        a.replace_search_one(&a.snapshot(), &found, 0, &literal("memo")?),
        Err(RichLocalSessionError::Search(RichSearchError::Protected))
    ));
    assert!(matches!(
        a.replace_search_all(&a.snapshot(), &found, &literal("memo")?),
        Err(RichLocalSessionError::Search(RichSearchError::Protected))
    ));
    assert_eq!(encode(&c, a.state().document())?, before);
    assert_eq!(a.undo_depth(), 0);
    // A separate query of only the eligible hit succeeds as one Undo step.
    let eligible = find_rich_text(
        a.state().document(),
        &RichSearchQuery::try_new("note$", RichSearchMode::Regex, false, false)?,
    )?;
    assert_eq!(eligible.protected_matches()?, 0);
    let plan = plan_rich_search_replace_all(&eligible, &literal("memo")?)?;
    assert_eq!((plan.selected_matches(), plan.protected_matches(), plan.edits().len()), (1, 0, 1));
    a.replace_search_all(&a.snapshot(), &eligible, &literal("memo")?)?;
    let runs = encode(&c, a.state().document())?["children"][0]["children"].clone();
    assert_eq!(runs[2]["text"], " cafe not");
    assert_eq!(runs[3]["text"], "e");
    assert_eq!(runs[3]["formats"][0]["type"], RICH_FOOTNOTE_FORMAT_V1);
    assert_eq!(runs[4]["text"], " memo");
    assert_eq!(runs[4]["formats"], json!([]));
    assert_eq!(a.undo_depth(), 1);
    // A zero-width hit that would inherit an entity format (at the start of the mention
    // at 5 or of the anchor at 19) is protected too; formats are never stripped.
    let found = find_rich_text(
        a.state().document(),
        &RichSearchQuery::try_new("(?:)", RichSearchMode::Regex, true, false)?,
    )?;
    let at = |offset: u64| -> Result<usize> {
        Ok(found
            .matches()
            .iter()
            .position(|m| m.block().as_str() == "p" && m.start().get() == offset)
            .ok_or("zero-width hit")?)
    };
    for offset in [5, 19] {
        assert_eq!(
            plan_rich_search_replace_one(&found, at(offset)?, &literal("+")?).err(),
            Some(RichSearchError::Protected),
            "{offset}"
        );
    }
    assert!(plan_rich_search_replace_one(&found, at(4)?, &literal("+")?).is_ok());
    // Any protected zero-width hit refuses the whole request, for every replacement.
    assert!(found.protected_matches()? >= 2);
    let before = encode(&c, a.state().document())?;
    for replacement in ["+", ""] {
        assert_eq!(
            plan_rich_search_replace_all(&found, &literal(replacement)?).err(),
            Some(RichSearchError::Protected),
            "independent of the replacement"
        );
        assert!(matches!(
            a.replace_search_all(&a.snapshot(), &found, &literal(replacement)?),
            Err(RichLocalSessionError::Search(RichSearchError::Protected))
        ));
    }
    let runs = encode(&c, a.state().document())?["children"][0]["children"].clone();
    assert_eq!(encode(&c, a.state().document())?, before);
    assert_eq!(runs[1]["text"], "@Cafe");
    assert_eq!(runs[3]["text"], "e");
    assert_eq!(runs[3]["formats"][0]["type"], RICH_FOOTNOTE_FORMAT_V1);
    assert_eq!(a.undo_depth(), 1);
    Ok(())
}

#[test]
fn change_case_keeps_footnote_anchors_and_their_notes() -> Result {
    let c = context()?;
    let root = document(vec![fixture::element(
        "paragraph",
        "p",
        vec![run("not", &[]), run("e", &[note("n1")]), run(" x", &[])],
    )]);
    let mut a = RichLocalSession::try_new(
        c.clone(),
        admit(&c, &root)?,
        Some(RichSelectionKind::TextRange { anchor: point("p", 0)?, focus: point("p", 6)? }),
        HistoryCapacity::default(),
    )?;
    a.change_selection_case(&a.snapshot(), &RichCaseRequest::new(RichCaseChange::Upper))?;
    assert_eq!(
        encode(&c, a.state().document())?["children"][0]["children"],
        json!([run("NOT", &[]), run("E", &[note("n1")]), run(" X", &[])])
    );
    assert_eq!(a.undo_depth(), 1);
    Ok(())
}

#[test]
fn ruby_base_text_is_replaced_and_inherits_its_ruby_format() -> Result {
    let c = context()?;
    let ruby = json!({"type":RICH_RUBY_FORMAT_V1,"properties":{RICH_RUBY_ANNOTATION_V1:"かんじ"}});
    let root = document(vec![fixture::element(
        "paragraph",
        "p",
        vec![run("漢字", std::slice::from_ref(&ruby)), run(" text", &[])],
    )]);
    let mut a = owner(&c, &root)?;
    // The annotation is a property, never a search domain.
    assert!(
        find_rich_text(a.state().document(), &canonical("かんじ", true)?)?.matches().is_empty()
    );
    let found = find_rich_text(a.state().document(), &canonical("漢", true)?)?;
    assert_eq!(found.matches().len(), 1);
    a.replace_search_all(&a.snapshot(), &found, &literal("感")?)?;
    assert_eq!(
        encode(&c, a.state().document())?["children"][0]["children"],
        json!([run("感字", &[ruby]), run(" text", &[])])
    );
    assert_eq!(a.undo_depth(), 1);
    Ok(())
}

#[test]
fn restricted_editing_refuses_a_replace_all_that_leaves_editable_regions() -> Result {
    let c = context()?;
    let mut a = owner(
        &c,
        &document(vec![fixture::paragraph("p", "cafe"), fixture::paragraph("q", "cafe")]),
    )?;
    a.set_restricted_editing(
        &a.snapshot(),
        Some(RichRestrictedPolicy::try_new([BlockId::try_new("p")?])?),
    )?;
    let before = a.state().document().clone();
    let found = find_rich_text(a.state().document(), &canonical("CAFE", false)?)?;
    assert_eq!(found.matches().len(), 2);
    assert!(matches!(
        a.replace_search_all(&a.snapshot(), &found, &literal("tea")?),
        Err(RichLocalSessionError::Restricted)
    ));
    assert_eq!(a.state().document().document(), before.document());
    assert_eq!(a.undo_depth(), 0);
    let one = find_rich_text(a.state().document(), &canonical("CAFE", false)?)?;
    assert_eq!(
        a.replace_search_one(&a.snapshot(), &one, 0, &literal("tea")?)?,
        RichLocalOutcome::ContentCommitted
    );
    Ok(())
}

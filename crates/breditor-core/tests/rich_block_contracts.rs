//! Local block contracts for blockquotes, code blocks and horizontal rules.
//!
//! These tests pin the native actions that the stock browser controller selects
//! for Enter, Backspace and Delete at block edges (see `docs/BLOCK_CONTRACTS.md`),
//! plus the code-block `breditor/language` grammar and its lifecycle.
#![cfg(feature = "experimental-rich-content")]

use breditor_core::{
    codec::{DocumentJsonCodecV2, RichSessionJsonCodec},
    document::{FormatSet, TextFragment, TextRun},
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, CausalStamp, CodeLanguage, FlowMove, RichClipboardError, RichClipboardFragment,
        RichClipboardIdAllocator, RichClipboardIdentityKind, RichDocument, RichFlowParent,
        RichFlowPosition, RichLocalOutcome, RichLocalSession, RichSelection, RichSelectionKind,
        RichSelectionUpdate, RichTextPoint,
        actions::{
            CodeFormatPolicy, InsertBlocks, JoinListItems, JoinTextBlocks, MoveBlock, RichAction,
            SetCodeBlock, SetCodeLanguage, SetHeading, SplitListItem, SplitTextBlock,
            UnwrapBlockquote, WrapBlockquote,
        },
    },
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
    session::HistoryCapacity,
    state::EditorContext,
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn id(value: &str) -> Result<BlockId> {
    Ok(BlockId::try_new(value)?)
}
fn context() -> Result<EditorContext> {
    let selector =
        SchemaId::new(QualifiedName::try_new("example/blocks")?, SchemaVersion::try_new(1)?);
    let extensions = ExtensionSet::try_new(vec![], ExtensionLimits::default())?;
    let schema = CompiledSchema::try_compile_rich_content_profile_v2(selector, &extensions)?;
    Ok(EditorContext::new(schema, DocumentLimits::default()))
}
fn node(kind: &str, block: &str, children: Vec<Value>) -> Value {
    let mut value = json!({"kind":"element","type":format!("breditor/{kind}"),"entityId":null,"properties":{"breditor/block-id":block}});
    value["children"] = Value::Array(children);
    value
}
fn runs(content: &str) -> Vec<Value> {
    if content.is_empty() {
        vec![]
    } else {
        vec![json!({"kind":"text","text":content,"formats":[]})]
    }
}
fn prose(block: &str, content: &str) -> Value {
    node("paragraph", block, runs(content))
}
fn code(block: &str, content: &str, language: Option<&str>) -> Value {
    let mut value = node("code-block", block, runs(content));
    if let Some(language) = language {
        value["properties"]["breditor/language"] = json!(language);
    }
    value
}
fn rule(block: &str) -> Value {
    node("horizontal-rule", block, vec![])
}
fn quote(block: &str, body: Vec<Value>) -> Value {
    node("blockquote", block, body)
}
fn envelope(c: &EditorContext, children: Vec<Value>) -> String {
    let mut value = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":c.schema().id().name().as_str(),"version":1},"schemaFingerprint":c.schema().fingerprint().to_string(),"root":{"kind":"element","type":"breditor/document","entityId":null,"properties":{"breditor/document-id":"room"}}});
    value["root"]["children"] = Value::Array(children);
    value.to_string()
}
fn admit(c: &EditorContext, children: Vec<Value>) -> Result<RichDocument> {
    let document = DocumentJsonCodecV2::new(c.schema().clone())
        .with_limits(c.limits().clone())
        .decode(&envelope(c, children))?;
    Ok(RichDocument::try_admit(c.schema(), document, c.limits())?)
}
fn owner(c: &EditorContext, children: Vec<Value>) -> Result<RichLocalSession> {
    Ok(RichLocalSession::try_new(c.clone(), admit(c, children)?, None, HistoryCapacity::default())?)
}
fn json_of(c: &EditorContext, session: &RichLocalSession) -> Result<Value> {
    let encoded = DocumentJsonCodecV2::new(c.schema().clone())
        .encode(session.state().document().document())?;
    Ok(serde_json::from_str(&encoded)?)
}
fn find<'a>(value: &'a Value, block: &str) -> Option<&'a Value> {
    if value["properties"]["breditor/block-id"] == block {
        return Some(value);
    }
    value.get("children")?.as_array()?.iter().find_map(|child| find(child, block))
}
fn ids(value: &Value) -> Vec<String> {
    value["children"]
        .as_array()
        .map(|children| {
            children
                .iter()
                .filter_map(|child| child["properties"]["breditor/block-id"].as_str())
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default()
}
fn text_of(value: &Value, block: &str) -> String {
    find(value, block)
        .and_then(|node| node["children"].as_array())
        .map(|runs| runs.iter().filter_map(|run| run["text"].as_str()).collect())
        .unwrap_or_default()
}
fn language_of(value: &Value, block: &str) -> Option<String> {
    find(value, block)?["properties"].get("breditor/language")?.as_str().map(str::to_owned)
}
fn point(block: &str, offset: u64) -> Result<RichTextPoint> {
    Ok(RichTextPoint::new(id(block)?, TextOffset::try_new(offset)?, Affinity::After))
}
fn caret(block: &str, offset: u64) -> Result<RichSelectionKind> {
    let p = point(block, offset)?;
    Ok(RichSelectionKind::TextRange { anchor: p.clone(), focus: p })
}
fn caret_of(session: &RichLocalSession) -> Result<(String, u64)> {
    match session.state().selection().ok_or("selection")?.kind() {
        RichSelectionKind::TextRange { anchor, focus } if anchor == focus => {
            Ok((focus.block().as_str().to_owned(), focus.offset().get()))
        }
        other => Err(format!("expected caret, got {other:?}").into()),
    }
}
fn dispatch(session: &mut RichLocalSession, action: RichAction) -> Result<RichLocalOutcome> {
    Ok(session.dispatch(&session.snapshot(), &[action], RichSelectionUpdate::Map)?)
}
fn select(session: &mut RichLocalSession, kind: RichSelectionKind) -> Result {
    session.set_selection(&session.snapshot(), Some(kind))?;
    Ok(())
}
fn set_language(session: &mut RichLocalSession, block: &str, language: Option<&str>) -> Result {
    let language = language.map(CodeLanguage::try_new).transpose()?;
    let action = RichAction::SetCodeLanguage(SetCodeLanguage::capture(
        session.state().document(),
        &id(block)?,
        language.as_ref(),
    )?);
    dispatch(session, action)?;
    Ok(())
}
/// Checkpoint, recover and walk every Undo/Redo step on both owners in lockstep.
fn future(session: &mut RichLocalSession) -> Result {
    let codec = RichSessionJsonCodec::new(session.context().clone());
    let checkpoint = codec.encode(session)?;
    let mut recovered = codec.decode(&checkpoint)?;
    assert_eq!(codec.encode(&recovered)?, checkpoint);
    let depth = session.undo_depth();
    for _ in 0..depth {
        session.undo(&session.snapshot())?;
        recovered.undo(&recovered.snapshot())?;
        assert_eq!(codec.encode(session)?, codec.encode(&recovered)?);
    }
    for _ in 0..depth {
        session.redo(&session.snapshot())?;
        recovered.redo(&recovered.snapshot())?;
        assert_eq!(codec.encode(session)?, codec.encode(&recovered)?);
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Code language: grammar, lifecycle and preservation
// ---------------------------------------------------------------------------

#[test]
fn code_language_grammar_is_exact_ascii_bounded_and_admits_unknown_tokens_inertly() -> Result {
    // Grammar: [A-Za-z0-9][A-Za-z0-9+_.#-]{0,63}, case preserved, no trimming.
    let max = format!("a{}", "+_.#-9Z".repeat(9));
    assert_eq!(max.len(), 64);
    for token in ["a", "Z", "0", "9", "x++", "F#", "objective-c", "a.b_c", max.as_str()] {
        assert_eq!(CodeLanguage::try_new(token)?.as_str(), token);
    }
    // Unknown languages are not a registry miss: any grammatical token is admitted verbatim.
    for token in ["brainfuck", "my-dsl.v2", "NotARealLanguage"] {
        assert_eq!(CodeLanguage::try_new(token)?.as_str(), token);
    }
    let too_long = format!("{max}a");
    for token in [
        "",
        too_long.as_str(),
        "+",
        "_x",
        ".x",
        "#x",
        "-x",
        " x",
        "x ",
        "x y",
        "x\t",
        "x/y",
        "x\\y",
        "x:y",
        "x\"",
        "x<y",
        "é",
        "xé",
        "x\u{200B}",
        "\u{FF41}",
    ] {
        assert!(CodeLanguage::try_new(token).is_err(), "admitted {token:?}");
    }

    // The same grammar guards saved documents; an unknown token round-trips unchanged.
    let c = context()?;
    let session = owner(&c, vec![code("code", "x", Some("NotARealLanguage"))])?;
    assert_eq!(
        language_of(&json_of(&c, &session)?["root"], "code").as_deref(),
        Some("NotARealLanguage")
    );
    for bad in [json!(""), json!(" rust"), json!(7), json!(null), json!(["rust"]), json!(too_long)]
    {
        let mut raw = code("code", "x", None);
        raw["properties"]["breditor/language"] = bad.clone();
        assert!(admit(&c, vec![raw]).is_err(), "admitted language {bad}");
    }
    // Only code blocks carry a language.
    let mut raw = prose("p", "x");
    raw["properties"]["breditor/language"] = json!("rust");
    assert!(admit(&c, vec![raw]).is_err());
    Ok(())
}

#[test]
fn code_language_set_change_case_change_and_clear_are_separate_exact_undo_steps() -> Result {
    let c = context()?;
    let mut session = owner(&c, vec![code("code", "fn main() {}\n", None)])?;
    let codec = RichSessionJsonCodec::new(c.clone());
    let mut states = vec![language_of(&json_of(&c, &session)?["root"], "code")];
    for next in [Some("rust"), Some("Rust"), Some("my-dsl"), None] {
        set_language(&mut session, "code", next)?;
        let current = language_of(&json_of(&c, &session)?["root"], "code");
        assert_eq!(current.as_deref(), next);
        states.push(current);
    }
    // Case is significant: "rust" -> "Rust" was a real change, so four groups.
    assert_eq!(session.undo_depth(), 4);
    // Clearing an absent language, or re-setting the current one, is a complete no-op.
    let before = codec.encode(&session)?;
    let noop = RichAction::SetCodeLanguage(SetCodeLanguage::capture(
        session.state().document(),
        &id("code")?,
        None,
    )?);
    assert_eq!(dispatch(&mut session, noop)?, RichLocalOutcome::Unchanged);
    assert_eq!(codec.encode(&session)?, before);
    for expected in states.iter().rev().skip(1) {
        session.undo(&session.snapshot())?;
        assert_eq!(&language_of(&json_of(&c, &session)?["root"], "code"), expected);
    }
    for expected in states.iter().skip(1) {
        session.redo(&session.snapshot())?;
        assert_eq!(&language_of(&json_of(&c, &session)?["root"], "code"), expected);
    }
    assert_eq!(text_of(&json_of(&c, &session)?["root"], "code"), "fn main() {}\n");
    // SetCodeLanguage targets only code; a paragraph has no language slot.
    let prose_owner = owner(&c, vec![prose("p", "x")])?;
    assert!(
        SetCodeLanguage::capture(
            prose_owner.state().document(),
            &id("p")?,
            Some(&CodeLanguage::try_new("rust")?)
        )
        .is_err()
    );
    future(&mut session)
}

#[test]
fn code_language_survives_lf_typing_exit_quote_wrap_unwrap_and_rejected_split_join() -> Result {
    let c = context()?;
    let mut session = owner(
        &c,
        vec![prose("before", "Intro"), code("code", "a\tb", Some("c++")), prose("after", "End")],
    )?;
    // Enter / Shift+Enter in code is LF text, never a split, so the single identity keeps its language.
    select(&mut session, caret("code", 1)?)?;
    session.insert_hard_break(&session.snapshot())?;
    session.insert_plain_text(&session.snapshot(), "x")?;
    // Explicit exit inserts a sibling paragraph; the code block is untouched.
    session.exit_code_block(&session.snapshot(), &id("exit")?)?;
    let wrap = RichAction::WrapBlockquote(WrapBlockquote::capture(
        session.state().document(),
        &id("before")?,
        &id("after")?,
        &id("quote")?,
    )?);
    dispatch(&mut session, wrap)?;
    let body = json_of(&c, &session)?;
    assert_eq!(
        ids(find(&body["root"], "quote").ok_or("quote")?),
        ["before", "code", "exit", "after"]
    );
    assert_eq!(language_of(&body["root"], "code").as_deref(), Some("c++"));
    assert_eq!(text_of(&body["root"], "code"), "a\nx\tb");
    let unwrap = RichAction::UnwrapBlockquote(UnwrapBlockquote::capture(
        session.state().document(),
        &id("quote")?,
    )?);
    dispatch(&mut session, unwrap)?;
    let body = json_of(&c, &session)?;
    assert_eq!(ids(&body["root"]), ["before", "code", "exit", "after"]);
    assert_eq!(language_of(&body["root"], "code").as_deref(), Some("c++"));
    // There is no code split/merge: generic split and join reject rather than guess a language.
    let document = session.state().document();
    assert!(SplitTextBlock::capture(document, &point("code", 1)?, &id("right")?, None).is_err());
    assert!(JoinTextBlocks::capture(document, &id("before")?, &id("code")?).is_err());
    assert!(JoinTextBlocks::capture(document, &id("code")?, &id("exit")?).is_err());
    future(&mut session)
}

#[test]
fn prose_conversion_drops_the_language_and_undo_restores_it_while_reconversion_chooses_anew()
-> Result {
    let c = context()?;
    let mut session = owner(&c, vec![code("code", "x = 1", Some("python"))])?;
    // Converting code back to a paragraph removes the code-only language property.
    let to_prose = RichAction::SetHeading(SetHeading::capture(
        session.state().document(),
        &id("code")?,
        None,
    )?);
    dispatch(&mut session, to_prose)?;
    let body = json_of(&c, &session)?;
    assert_eq!(find(&body["root"], "code").ok_or("block")?["type"], "breditor/paragraph");
    assert_eq!(language_of(&body["root"], "code"), None);
    // Reconverting supplies the language explicitly; nothing is remembered from before.
    let again = RichAction::SetCodeBlock(SetCodeBlock::capture(
        session.state().document(),
        &id("code")?,
        None,
        CodeFormatPolicy::RejectFormatted,
    )?);
    dispatch(&mut session, again)?;
    assert_eq!(language_of(&json_of(&c, &session)?["root"], "code"), None);
    // SetCodeBlock on existing code replaces the whole language slot too.
    let lua = CodeLanguage::try_new("lua")?;
    let replace = RichAction::SetCodeBlock(SetCodeBlock::capture(
        session.state().document(),
        &id("code")?,
        Some(&lua),
        CodeFormatPolicy::RejectFormatted,
    )?);
    dispatch(&mut session, replace)?;
    assert_eq!(language_of(&json_of(&c, &session)?["root"], "code").as_deref(), Some("lua"));
    session.undo(&session.snapshot())?;
    session.undo(&session.snapshot())?;
    session.undo(&session.snapshot())?;
    let body = json_of(&c, &session)?;
    assert_eq!(find(&body["root"], "code").ok_or("block")?["type"], "breditor/code-block");
    assert_eq!(language_of(&body["root"], "code").as_deref(), Some("python"));
    session.redo(&session.snapshot())?;
    session.redo(&session.snapshot())?;
    session.redo(&session.snapshot())?;
    future(&mut session)
}

struct Ids(u64);
impl RichClipboardIdAllocator for Ids {
    fn next(
        &mut self,
        _kind: RichClipboardIdentityKind,
    ) -> std::result::Result<String, RichClipboardError> {
        self.0 += 1;
        Ok(format!("paste-{}", self.0))
    }
    fn merge_stamp(&mut self) -> std::result::Result<CausalStamp, RichClipboardError> {
        Err(RichClipboardError::Allocation)
    }
}

#[test]
fn copy_paste_keeps_whole_code_language_and_partial_code_text_is_plain_exact_source() -> Result {
    let c = context()?;
    let mut session = owner(
        &c,
        vec![code("code", "a\r\n\tb🙂", Some("NotARealLanguage")), code("target", "", Some("go"))],
    )?;
    // Whole node copy carries the unknown token verbatim; paste rekeys identity only.
    let document = session.state().document().clone();
    let fragment = RichClipboardFragment::copy_selection(
        &c,
        &document,
        &RichSelection::try_new(&document, RichSelectionKind::Node(id("code")?))?,
    )?
    .ok_or("clipboard")?;
    assert_eq!(fragment.plain_text()?, "a\r\n\tb🙂");
    let drafts = fragment.flow_drafts(&c, &mut Ids(0))?;
    let paste = RichAction::InsertBlocks(InsertBlocks::capture(
        &document,
        &RichFlowPosition::new(RichFlowParent::Document, None),
        drafts,
    )?);
    dispatch(&mut session, paste)?;
    let body = json_of(&c, &session)?;
    assert_eq!(ids(&body["root"]), ["code", "target", "paste-1"]);
    assert_eq!(language_of(&body["root"], "paste-1").as_deref(), Some("NotARealLanguage"));
    assert_eq!(text_of(&body["root"], "paste-1"), "a\r\n\tb🙂");

    // A text range inside code copies plain text; pasting into other code keeps the target's language.
    let document = session.state().document().clone();
    let range = RichSelection::try_new(
        &document,
        RichSelectionKind::TextRange { anchor: point("code", 1)?, focus: point("code", 5)? },
    )?;
    let fragment = RichClipboardFragment::copy_selection(&c, &document, &range)?.ok_or("text")?;
    let inline = fragment.text_fragment(&c)?;
    assert!(inline.iter().all(|run| run.formats().is_empty()));
    select(&mut session, caret("target", 0)?)?;
    session.replace_selection_text(&session.snapshot(), &inline)?;
    let body = json_of(&c, &session)?;
    assert_eq!(text_of(&body["root"], "target"), "\r\n\tb");
    assert_eq!(language_of(&body["root"], "target").as_deref(), Some("go"));
    // Styled text cannot be pasted into code.
    let styled: TextFragment = TextRun::try_new(
        "s",
        FormatSet::try_from_formats(vec![breditor_core::document::Format::new(
            QualifiedName::try_new("breditor/strong")?,
            breditor_core::document::PropertyMap::default(),
        )])?,
    )?
    .into();
    let codec = RichSessionJsonCodec::new(c.clone());
    let before = codec.encode(&session)?;
    assert!(session.replace_selection_text(&session.snapshot(), &styled).is_err());
    assert_eq!(codec.encode(&session)?, before);
    // Undo removes the paste and then the inserted copy, exactly.
    session.undo(&session.snapshot())?;
    assert_eq!(text_of(&json_of(&c, &session)?["root"], "target"), "");
    session.undo(&session.snapshot())?;
    assert_eq!(ids(&json_of(&c, &session)?["root"]), ["code", "target"]);
    session.redo(&session.snapshot())?;
    session.redo(&session.snapshot())?;
    future(&mut session)
}

// ---------------------------------------------------------------------------
// Enter at block edges
// ---------------------------------------------------------------------------

#[test]
fn enter_in_a_quote_paragraph_splits_inside_the_quote_at_start_middle_and_end() -> Result {
    let c = context()?;
    for (offset, left, right) in [(0, "", "Quoted"), (3, "Quo", "ted"), (6, "Quoted", "")] {
        let mut session = owner(
            &c,
            vec![
                prose("before", "B"),
                quote("quote", vec![prose("q", "Quoted")]),
                prose("after", "A"),
            ],
        )?;
        select(&mut session, caret("q", offset)?)?;
        // Browser Enter in prose plans `insertParagraph`, i.e. SplitTextBlock at the caret.
        let split = RichAction::SplitTextBlock(SplitTextBlock::capture(
            session.state().document(),
            &point("q", offset)?,
            &id("fresh")?,
            None,
        )?);
        dispatch(&mut session, split)?;
        let body = json_of(&c, &session)?;
        // The fresh block stays inside the quote, right after the original identity.
        assert_eq!(ids(&body["root"]), ["before", "quote", "after"]);
        assert_eq!(ids(find(&body["root"], "quote").ok_or("quote")?), ["q", "fresh"]);
        assert_eq!(text_of(&body["root"], "q"), left);
        assert_eq!(text_of(&body["root"], "fresh"), right);
        assert_eq!(caret_of(&session)?, ("fresh".into(), 0));
        assert_eq!(session.undo_depth(), 1);
        future(&mut session)?;
    }
    Ok(())
}

#[test]
fn enter_in_code_inserts_lf_at_every_edge_and_repeated_enter_never_exits_implicitly() -> Result {
    let c = context()?;
    for (offset, expected) in [(0, "\nab"), (1, "a\nb"), (2, "ab\n")] {
        let mut session = owner(&c, vec![code("code", "ab", Some("rust")), prose("after", "A")])?;
        select(&mut session, caret("code", offset)?)?;
        session.insert_hard_break(&session.snapshot())?;
        let body = json_of(&c, &session)?;
        assert_eq!(text_of(&body["root"], "code"), expected);
        assert_eq!(ids(&body["root"]), ["code", "after"]);
        assert_eq!(caret_of(&session)?, ("code".into(), offset + 1));
        future(&mut session)?;
    }
    // Double (and triple) Enter at the end keeps adding LF: there is no implicit exit.
    let mut session = owner(&c, vec![code("code", "ab", Some("rust"))])?;
    select(&mut session, caret("code", 2)?)?;
    for _ in 0..3 {
        session.insert_hard_break(&session.snapshot())?;
    }
    let body = json_of(&c, &session)?;
    assert_eq!(ids(&body["root"]), ["code"]);
    assert_eq!(text_of(&body["root"], "code"), "ab\n\n\n");
    assert_eq!(caret_of(&session)?, ("code".into(), 5));
    // The explicit exit command (Ctrl/Cmd+Enter) is the only way out and keeps every LF.
    session.exit_code_block(&session.snapshot(), &id("out")?)?;
    let body = json_of(&c, &session)?;
    assert_eq!(ids(&body["root"]), ["code", "out"]);
    assert_eq!(text_of(&body["root"], "code"), "ab\n\n\n");
    assert_eq!(language_of(&body["root"], "code").as_deref(), Some("rust"));
    assert_eq!(caret_of(&session)?, ("out".into(), 0));
    // Each Enter and the exit are separate history groups (no typing history enabled).
    assert_eq!(session.undo_depth(), 4);
    future(&mut session)
}

#[test]
fn enter_beside_a_rule_inserts_paragraphs_in_its_actual_parent_without_touching_it() -> Result {
    let c = context()?;
    for (movement, expected) in [
        (FlowMove::After, ["p", "rule", "fresh", "q"]),
        (FlowMove::Before, ["p", "fresh", "rule", "q"]),
    ] {
        let mut session =
            owner(&c, vec![quote("quote", vec![prose("p", "P"), rule("rule"), prose("q", "Q")])])?;
        // Enter / Shift+Enter with a selected rule plan `insertParagraphAdjacent` after / before.
        select(&mut session, RichSelectionKind::Node(id("rule")?))?;
        session.insert_paragraph_adjacent(&session.snapshot(), &id("fresh")?, movement)?;
        let body = json_of(&c, &session)?;
        assert_eq!(ids(find(&body["root"], "quote").ok_or("quote")?), expected);
        assert_eq!(text_of(&body["root"], "fresh"), "");
        assert_eq!(caret_of(&session)?, ("fresh".into(), 0));
        future(&mut session)?;
    }
    // Enter at the end of the paragraph before a rule is an ordinary prose split.
    let mut session = owner(&c, vec![prose("p", "P"), rule("rule")])?;
    let split = RichAction::SplitTextBlock(SplitTextBlock::capture(
        session.state().document(),
        &point("p", 1)?,
        &id("fresh")?,
        None,
    )?);
    dispatch(&mut session, split)?;
    assert_eq!(ids(&json_of(&c, &session)?["root"]), ["p", "fresh", "rule"]);
    // A rule is never a text target: a caret or split there rejects.
    assert!(RichSelection::try_new(session.state().document(), caret("rule", 0)?).is_err());
    future(&mut session)
}

// ---------------------------------------------------------------------------
// Backspace / Delete at block edges
// ---------------------------------------------------------------------------

#[test]
fn backspace_at_quote_edges_never_merges_across_the_quote_boundary_and_unwrap_lifts_exactly()
-> Result {
    let c = context()?;
    let mut session = owner(
        &c,
        vec![
            prose("before", "B"),
            quote("quote", vec![prose("q1", "One"), prose("q2", "Two")]),
            prose("after", "A"),
        ],
    )?;
    let document = session.state().document();
    // Joining across the quote edge would silently move text in/out of the quote: rejected.
    assert!(JoinTextBlocks::capture(document, &id("before")?, &id("q1")?).is_err());
    assert!(JoinTextBlocks::capture(document, &id("q2")?, &id("after")?).is_err());
    assert!(JoinTextBlocks::capture(document, &id("before")?, &id("after")?).is_err());
    // Inside the quote, Backspace at the start of a later paragraph is an ordinary join.
    select(&mut session, caret("q2", 0)?)?;
    let document = session.state().document();
    let join =
        RichAction::JoinTextBlocks(JoinTextBlocks::capture(document, &id("q1")?, &id("q2")?)?);
    dispatch(&mut session, join)?;
    let body = json_of(&c, &session)?;
    assert_eq!(ids(find(&body["root"], "quote").ok_or("quote")?), ["q1"]);
    assert_eq!(text_of(&body["root"], "q1"), "OneTwo");
    assert_eq!(caret_of(&session)?, ("q1".into(), 3));
    // Lifting out of a quote is the explicit Remove quote (UnwrapBlockquote) action.
    let unwrap = RichAction::UnwrapBlockquote(UnwrapBlockquote::capture(
        session.state().document(),
        &id("quote")?,
    )?);
    dispatch(&mut session, unwrap)?;
    let body = json_of(&c, &session)?;
    assert_eq!(ids(&body["root"]), ["before", "q1", "after"]);
    assert_eq!(text_of(&body["root"], "q1"), "OneTwo");
    future(&mut session)
}

#[test]
fn backspace_at_code_start_does_not_join_or_convert_and_code_internal_deletion_is_text() -> Result {
    let c = context()?;
    let mut session = owner(
        &c,
        vec![prose("before", "B"), code("code", "a\nb", Some("sh")), prose("after", "A")],
    )?;
    let document = session.state().document();
    assert!(JoinTextBlocks::capture(document, &id("before")?, &id("code")?).is_err());
    assert!(JoinTextBlocks::capture(document, &id("code")?, &id("after")?).is_err());
    // Within code, Backspace over an LF is ordinary text deletion that keeps the language.
    select(
        &mut session,
        RichSelectionKind::TextRange { anchor: point("code", 1)?, focus: point("code", 2)? },
    )?;
    session.replace_selection_plain_text(&session.snapshot(), "")?;
    let body = json_of(&c, &session)?;
    assert_eq!(text_of(&body["root"], "code"), "ab");
    assert_eq!(language_of(&body["root"], "code").as_deref(), Some("sh"));
    // Deleting every character keeps an empty code block (with its language), not a paragraph.
    select(
        &mut session,
        RichSelectionKind::TextRange { anchor: point("code", 0)?, focus: point("code", 2)? },
    )?;
    session.replace_selection_plain_text(&session.snapshot(), "")?;
    let body = json_of(&c, &session)?;
    assert_eq!(find(&body["root"], "code").ok_or("code")?["type"], "breditor/code-block");
    assert_eq!(text_of(&body["root"], "code"), "");
    assert_eq!(language_of(&body["root"], "code").as_deref(), Some("sh"));
    assert_eq!(caret_of(&session)?, ("code".into(), 0));
    future(&mut session)
}

#[test]
fn backspace_and_delete_beside_a_rule_select_it_then_delete_it_with_directional_recovery() -> Result
{
    let c = context()?;
    for (movement, caret_block, caret_offset) in
        [(FlowMove::Before, "before", 6), (FlowMove::After, "after", 0)]
    {
        let mut session =
            owner(&c, vec![prose("before", "Before"), rule("rule"), prose("after", "After")])?;
        let document = session.state().document();
        // The first Backspace (caret at "after":0) or Delete (caret at "before":end) selects the
        // rule as a whole node; prose cannot join across it.
        assert!(JoinTextBlocks::capture(document, &id("before")?, &id("after")?).is_err());
        select(&mut session, RichSelectionKind::Node(id("rule")?))?;
        let codec = RichSessionJsonCodec::new(c.clone());
        let unchanged = codec.encode(&session)?;
        // The second key deletes the atom; the caret moves in the key's direction.
        session.delete_atom(&session.snapshot(), &id("unused")?, movement)?;
        let body = json_of(&c, &session)?;
        assert_eq!(ids(&body["root"]), ["before", "after"]);
        assert_eq!(caret_of(&session)?, (caret_block.into(), caret_offset));
        assert!(find(&body["root"], "unused").is_none());
        assert_eq!(session.undo_depth(), 1);
        session.undo(&session.snapshot())?;
        assert_eq!(ids(&json_of(&c, &session)?["root"]), ["before", "rule", "after"]);
        session.redo(&session.snapshot())?;
        future(&mut session)?;
        assert_ne!(codec.encode(&session)?, unchanged);
    }
    // A sole rule inside a quote is replaced by the supplied empty floor paragraph.
    let mut session = owner(&c, vec![prose("p", "P"), quote("quote", vec![rule("rule")])])?;
    select(&mut session, RichSelectionKind::Node(id("rule")?))?;
    session.delete_atom(&session.snapshot(), &id("floor")?, FlowMove::Before)?;
    let body = json_of(&c, &session)?;
    assert_eq!(ids(find(&body["root"], "quote").ok_or("quote")?), ["floor"]);
    assert_eq!(caret_of(&session)?, ("floor".into(), 0));
    future(&mut session)
}

#[test]
fn rule_deletion_failures_and_stale_selections_publish_nothing() -> Result {
    let c = context()?;
    let mut session = owner(&c, vec![prose("p", "P"), rule("rule")])?;
    let codec = RichSessionJsonCodec::new(c.clone());
    // A text caret is not an atom selection.
    select(&mut session, caret("p", 1)?)?;
    let before = codec.encode(&session)?;
    assert!(session.delete_atom(&session.snapshot(), &id("x")?, FlowMove::Before).is_err());
    assert_eq!(codec.encode(&session)?, before);
    // A stale snapshot rejects.
    select(&mut session, RichSelectionKind::Node(id("rule")?))?;
    let stale = session.snapshot();
    session.insert_paragraph_adjacent(&session.snapshot(), &id("fresh")?, FlowMove::After)?;
    let before = codec.encode(&session)?;
    assert!(session.delete_atom(&stale, &id("x")?, FlowMove::Before).is_err());
    assert_eq!(codec.encode(&session)?, before);
    // A sole rule requires a fresh floor identity; reusing one rejects atomically.
    let mut sole = owner(&c, vec![rule("rule")])?;
    select(&mut sole, RichSelectionKind::Node(id("rule")?))?;
    let before = codec.encode(&sole)?;
    assert!(sole.delete_atom(&sole.snapshot(), &id("rule")?, FlowMove::After).is_err());
    assert_eq!(codec.encode(&sole)?, before);
    Ok(())
}

#[test]
fn double_enter_at_code_end_drops_the_blank_line_and_exits_in_one_undo_step() -> Result {
    let c = context()?;
    let mut session = owner(
        &c,
        vec![
            code("code", "let x = 1;", Some("rust")),
            quote("quote", vec![code("quoted", "a", None), prose("tail", "End")]),
        ],
    )?;
    for (block, length, parent) in [("code", 10, None), ("quoted", 1, Some("quote"))] {
        select(&mut session, caret(block, length)?)?;
        // No trailing LF yet: refused, nothing published.
        let before = json_of(&c, &session)?;
        assert!(session.exit_code_block_from_blank_line(&session.snapshot(), &id("x")?).is_err());
        assert_eq!(json_of(&c, &session)?, before);
        session.insert_hard_break(&session.snapshot())?;
        let blank = json_of(&c, &session)?;
        // A caret before the trailing LF is refused.
        select(&mut session, caret(block, length)?)?;
        assert!(session.exit_code_block_from_blank_line(&session.snapshot(), &id("x")?).is_err());
        select(&mut session, caret(block, length + 1)?)?;
        let exit = format!("{block}-exit");
        session.exit_code_block_from_blank_line(&session.snapshot(), &id(&exit)?)?;
        assert_eq!(caret_of(&session)?, (exit.clone(), 0));
        let after = json_of(&c, &session)?;
        assert_eq!(text_of(&after["root"], block), text_of(&before["root"], block));
        assert_eq!(text_of(&after["root"], &exit), "");
        let siblings = parent.map_or_else(
            || ids(&after["root"]),
            |p| find(&after["root"], p).map(ids).unwrap_or_default(),
        );
        let at = siblings.iter().position(|b| b == block).ok_or("code")?;
        assert_eq!(siblings.get(at + 1), Some(&exit));
        // One Undo restores the LF and removes the paragraph; Redo reapplies both.
        session.undo(&session.snapshot())?;
        assert_eq!(json_of(&c, &session)?, blank);
        session.redo(&session.snapshot())?;
        assert_eq!(json_of(&c, &session)?, after);
    }
    future(&mut session)
}

#[test]
fn backspace_lift_moves_the_first_quote_block_out_with_the_caret_in_one_undo_step() -> Result {
    let c = context()?;
    let mut session = owner(
        &c,
        vec![
            prose("intro", "x"),
            quote("outer", vec![quote("q", vec![prose("first", "one"), prose("second", "two")])]),
        ],
    )?;
    let before = json_of(&c, &session)?;
    select(&mut session, caret("first", 0)?)?;
    // The browser maps Backspace at the start of a quote's first block to this retained-ID move.
    let lift = MoveBlock::capture(
        session.state().document(),
        &id("first")?,
        Some(&id("outer")?),
        Some(&id("q")?),
    )?;
    dispatch(&mut session, RichAction::MoveBlock(lift))?;
    let after = json_of(&c, &session)?;
    assert_eq!(ids(find(&after["root"], "outer").ok_or("outer")?), ["first", "q"]);
    assert_eq!(ids(find(&after["root"], "q").ok_or("q")?), ["second"]);
    assert_eq!(text_of(&after["root"], "first"), "one");
    assert_eq!(caret_of(&session)?, ("first".to_owned(), 0));
    session.undo(&session.snapshot())?;
    assert_eq!(json_of(&c, &session)?, before);
    // Lifting a quote's only block would leave an empty quote, so the browser unwraps instead.
    session.redo(&session.snapshot())?;
    assert!(
        MoveBlock::capture(
            session.state().document(),
            &id("second")?,
            Some(&id("outer")?),
            Some(&id("q")?)
        )
        .is_err()
    );
    future(&mut session)
}

fn task(block: &str, checked: bool, body: Vec<Value>) -> Value {
    let mut value = node("task-item", block, body);
    value["properties"]["breditor/checked"] = json!(checked);
    value
}

#[test]
fn multi_block_task_items_join_as_blocks_and_split_into_an_unchecked_task() -> Result {
    let c = context()?;
    let mut session = owner(
        &c,
        vec![node(
            "task-list",
            "tasks",
            vec![
                task("a", true, vec![prose("a-head", "A"), prose("a-more", "More")]),
                task("b", false, vec![prose("b-head", "")]),
            ],
        )],
    )?;
    let original = json_of(&c, &session)?;
    // Backspace in the empty head of `b`: its blocks join `a`, the left completion wins.
    let join = JoinListItems::capture_blocks(
        session.state().document(),
        &id("tasks")?,
        &id("a")?,
        &id("b")?,
    )?;
    dispatch(&mut session, RichAction::JoinListItems(join))?;
    let joined = json_of(&c, &session)?;
    assert_eq!(ids(find(&joined["root"], "tasks").ok_or("tasks")?), ["a"]);
    assert_eq!(ids(find(&joined["root"], "a").ok_or("a")?), ["a-head", "a-more", "b-head"]);
    assert_eq!(find(&joined["root"], "a").ok_or("a")?["properties"]["breditor/checked"], true);
    // Text joins still refuse task lists: they have their own join command.
    assert!(
        JoinListItems::capture(session.state().document(), &id("tasks")?, &id("a")?, &id("b")?)
            .is_err()
    );
    // Enter in the empty later paragraph: a fresh unchecked task.
    let split =
        SplitListItem::capture_block(session.state().document(), &id("b-head")?, &id("c")?)?;
    dispatch(&mut session, RichAction::SplitListItem(split))?;
    let after = json_of(&c, &session)?;
    assert_eq!(ids(find(&after["root"], "tasks").ok_or("tasks")?), ["a", "c"]);
    assert_eq!(ids(find(&after["root"], "c").ok_or("c")?), ["b-head"]);
    assert_eq!(find(&after["root"], "c").ok_or("c")?["properties"]["breditor/checked"], false);
    assert_eq!(find(&after["root"], "c").ok_or("c")?["type"], "breditor/task-item");
    session.undo(&session.snapshot())?;
    assert_eq!(json_of(&c, &session)?, joined);
    session.undo(&session.snapshot())?;
    assert_eq!(json_of(&c, &session)?, original);
    session.redo(&session.snapshot())?;
    session.redo(&session.snapshot())?;
    assert_eq!(json_of(&c, &session)?, after);
    future(&mut session)
}

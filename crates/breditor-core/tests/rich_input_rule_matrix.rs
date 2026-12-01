//! The input-rule matrix over the local owner: every native rule (enumerated from the kind and
//! typography registries) converts only through the exclusive local typing call, never through the
//! literal path that composition commits and remote edits use, never retroactively, and one Undo
//! restores exactly the literal typed text (`docs/RICH_INPUT_RULES.md`, "Rule matrix").
#![cfg(feature = "experimental-rich-content")]
#[path = "support/coverage_fixture.rs"]
#[allow(dead_code)]
mod fixture;
#[path = "support/input_rule_matrix.rs"]
mod matrix;
use breditor_core::{
    codec::DocumentJsonCodecV2,
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, RichDocument, RichInputRuleOutcome, RichInputRuleSet, RichLocalSession,
        RichSelectionKind, RichTextPoint, plan_rich_input_rule, standard_inline_extension_v1,
    },
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
    session::HistoryCapacity,
    state::EditorContext,
};
use matrix::{Case, NEUTRAL};
use serde_json::json;
use std::collections::BTreeSet;
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn setup(case: &Case, natural: bool) -> Result<(EditorContext, RichLocalSession)> {
    let id = SchemaId::new(QualifiedName::try_new("example/matrix")?, SchemaVersion::try_new(1)?);
    let extensions =
        ExtensionSet::try_new(vec![standard_inline_extension_v1()], ExtensionLimits::default())?;
    let schema = CompiledSchema::try_compile_rich_content_profile_v3(id, &extensions)?;
    let context = EditorContext::new(schema, DocumentLimits::default());
    let mut root = fixture::element("document", "unused", case.children.clone());
    root["properties"] = json!({"breditor/document-id":"room"});
    let input = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/matrix","version":1},"schemaFingerprint":context.schema().fingerprint().to_string(),"root":root});
    let document = RichDocument::try_admit(
        context.schema(),
        DocumentJsonCodecV2::new(context.schema().clone()).decode(&input.to_string())?,
        context.limits(),
    )?;
    let mut owner =
        RichLocalSession::try_new(context.clone(), document, None, HistoryCapacity::try_new(256)?)?;
    if natural {
        owner.enable_typing_history(&owner.snapshot())?;
    }
    let p = RichTextPoint::new(
        BlockId::try_new("body")?,
        TextOffset::try_new(u64::from(case.caret))?,
        Affinity::After,
    );
    owner.set_selection(
        &owner.snapshot(),
        Some(RichSelectionKind::TextRange { anchor: p.clone(), focus: p }),
    )?;
    Ok((context, owner))
}
/// The literal path: ordinary typing, as used for composition commits and every non-trigger key.
fn literal(owner: &mut RichLocalSession, text: &str, clock: &mut u64) -> Result {
    for c in text.chars() {
        *clock += 10;
        if owner.typing_history_enabled() {
            owner.insert_typing_text(&owner.snapshot(), &c.to_string(), *clock)?;
        } else {
            owner.insert_plain_text(&owner.snapshot(), &c.to_string())?;
        }
    }
    Ok(())
}
/// The exclusive local typing call under a selected rule set.
fn ruled(
    owner: &mut RichLocalSession,
    text: &str,
    rules: RichInputRuleSet,
    clock: &mut u64,
) -> Result<RichInputRuleOutcome> {
    *clock += 10;
    Ok(if owner.typing_history_enabled() {
        owner.insert_typing_text_with_input_rules(&owner.snapshot(), text, *clock, "ns", rules)?
    } else {
        owner.insert_plain_text_with_input_rules(&owner.snapshot(), text, "ns", rules)?
    })
}
fn selection(owner: &RichLocalSession) -> String {
    format!("{:?}", owner.state().selection().map(|s| s.kind().clone()))
}

#[test]
fn the_matrix_covers_every_registered_rule() -> Result {
    let cases = matrix::cases();
    assert_eq!(matrix::missing_inline_spellings(&cases), Vec::<&str>::new());
    let covered: BTreeSet<String> = cases.into_iter().map(|case| case.label).collect();
    let expected = matrix::expected_labels();
    assert_eq!(covered, expected);
    // The browser matrix (experiments/rich-browser/input-rule-matrix.mjs) covers this checked-in
    // list; regenerate it with BREDITOR_BLESS=1 when a native rule is added.
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/input-rule-matrix-labels.json");
    let current = serde_json::to_string_pretty(&expected)? + "\n";
    if std::env::var_os("BREDITOR_BLESS").is_some() {
        std::fs::write(path, &current)?;
    }
    let checked_in = std::fs::read_to_string(path)?;
    assert_eq!(checked_in, current, "{path} is stale: rerun with BREDITOR_BLESS=1");
    assert!(
        !RichInputRuleSet::MARKDOWN_V1.union(RichInputRuleSet::AUTOLINK_V1).is_trigger(NEUTRAL)
    );
    assert!(!matrix::Rules::Typography.set().is_trigger(NEUTRAL));
    Ok(())
}

#[test]
fn every_rule_is_literal_off_the_exclusive_call_and_one_undo_restores_the_literal() -> Result {
    for case in matrix::cases() {
        for natural in [false, true] {
            check(&case, natural)?;
        }
    }
    Ok(())
}

fn check(case: &Case, natural: bool) -> Result {
    let rules = case.rules.set();
    let name = format!("{} ({:?}{})", case.label, case.prefix, case.trigger.escape_debug());
    // Literal twin: prefix and trigger through the ordinary path (composition commit, remote text).
    let (context, mut twin) = setup(case, natural)?;
    let mut clock = 0;
    literal(&mut twin, case.prefix, &mut clock)?;
    literal(&mut twin, case.trigger, &mut clock)?;
    let literal_rich = twin.state().document().clone();
    let literal_document = literal_rich.document().clone();
    let literal_selection = selection(&twin);
    // The recognizer does match this exact source: the trigger was literal, not unmatched.
    let plan = plan_rich_input_rule(
        &context,
        &literal_rich,
        twin.state().selection(),
        case.trigger,
        "ns",
        rules,
    )?
    .ok_or_else(|| format!("{name}: no match"))?;
    assert_eq!(matrix::label(plan.kind()), case.label, "{name}");
    // No retroactive conversion: the next local key is no trigger and leaves the literal.
    assert_eq!(
        ruled(&mut twin, NEUTRAL, rules, &mut clock)?,
        RichInputRuleOutcome::Inserted,
        "{name}"
    );
    let (_, mut neutral) = setup(case, natural)?;
    let mut neutral_clock = 0;
    for text in [case.prefix, case.trigger, NEUTRAL] {
        literal(&mut neutral, text, &mut neutral_clock)?;
    }
    assert_eq!(twin.state().document().document(), neutral.state().document().document(), "{name}");

    // The exclusive call converts; exactly one Undo restores the literal document and caret.
    let (_, mut owner) = setup(case, natural)?;
    let mut clock = 0;
    literal(&mut owner, case.prefix, &mut clock)?;
    let depth = owner.undo_depth();
    assert_eq!(
        ruled(&mut owner, case.trigger, rules, &mut clock)?,
        RichInputRuleOutcome::Applied,
        "{name}"
    );
    assert!(owner.undo_depth() > depth, "{name}");
    let converted = owner.state().document().document().clone();
    assert_ne!(&converted, &literal_document, "{name}");
    owner.undo(&owner.snapshot())?;
    assert_eq!(owner.state().document().document(), &literal_document, "{name}: one Undo");
    assert_eq!(selection(&owner), literal_selection, "{name}: Undo caret");
    owner.redo(&owner.snapshot())?;
    assert_eq!(owner.state().document().document(), &converted, "{name}: Redo");
    Ok(())
}

//! Rich V6 merge fields and template slots (`docs/RICH_LANGUAGE_V6.md` slice 19): the field
//! format and the slot container; name, label, default, uniqueness and nesting laws; the
//! whole-unit law; the five commands are one history group each; V5 refuses all of it.
#![cfg(feature = "experimental-rich-content")]
#![allow(clippy::needless_pass_by_value, clippy::too_many_lines)]
#[path = "support/coverage_fixture.rs"]
#[allow(dead_code)]
mod fixture;
use breditor_core::{
    codec::DocumentJsonCodecV2,
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, CausalStamp, ChangeId, ReplicaId, RichClipboardError, RichClipboardFragment,
        RichClipboardIdAllocator, RichClipboardIdentityKind, RichDocument, RichFlowParent,
        RichFlowPosition, RichLocalOutcome, RichLocalSession, RichLocalSessionError, RichSelection,
        RichSelectionKind, RichSelectionUpdate, RichTemplateError, RichTextPoint,
        actions::{InsertBlocks, RichAction, RichActionError},
        standard_inline_extension_v1,
    },
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
    session::HistoryCapacity,
    state::EditorContext,
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn context(revision: u32) -> Result<EditorContext> {
    let id = SchemaId::new(QualifiedName::try_new("example/layout")?, SchemaVersion::try_new(1)?);
    let extensions =
        ExtensionSet::try_new(vec![standard_inline_extension_v1()], ExtensionLimits::default())?;
    let schema = match revision {
        5 => CompiledSchema::try_compile_rich_content_profile_v5(id, &extensions)?,
        6 => CompiledSchema::try_compile_rich_content_profile_v6(id, &extensions)?,
        _ => return Err("revision".into()),
    };
    Ok(EditorContext::new(schema, DocumentLimits::default()))
}
fn input(c: &EditorContext, root: &Value) -> String {
    let mut input = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/layout","version":1},"schemaFingerprint":c.schema().fingerprint().to_string(),"root":null});
    input["root"] = root.clone();
    input.to_string()
}
fn admit(c: &EditorContext, root: &Value) -> Result<RichDocument> {
    Ok(RichDocument::try_admit(
        c.schema(),
        DocumentJsonCodecV2::new(c.schema().clone()).decode(&input(c, root))?,
        c.limits(),
    )?)
}
fn encode(c: &EditorContext, d: &RichDocument) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(
        &DocumentJsonCodecV2::new(c.schema().clone()).encode(d.document())?,
    )?["root"]
        .clone())
}
fn root(children: Vec<Value>) -> Value {
    let mut root = fixture::element("document", "unused", children);
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn field(name: &str, label: &str, default: Option<&str>) -> Value {
    let mut format = json!({"type":"breditor/merge-field","properties":{"breditor/field-label":label,"breditor/field-name":name}});
    if let Some(value) = default {
        format["properties"]["breditor/field-default"] = json!(value);
    }
    format
}
fn runs(block: &str, runs: Vec<(&str, Vec<Value>)>) -> Value {
    let mut node = fixture::paragraph(block, "");
    node["children"] = Value::Array(
        runs.into_iter()
            .map(|(text, formats)| json!({"kind":"text","text":text,"formats":formats}))
            .collect(),
    );
    node
}
fn slot(id: &str, name: &str, label: &str, required: Option<Value>, children: Vec<Value>) -> Value {
    let mut node = fixture::element("template-slot", id, children);
    node["properties"]["breditor/slot-name"] = json!(name);
    node["properties"]["breditor/slot-label"] = json!(label);
    if let Some(value) = required {
        node["properties"]["breditor/slot-required"] = value;
    }
    node
}
fn range(block: &str, start: u64, end: u64) -> Result<RichSelectionKind> {
    let point = |offset| -> Result<RichTextPoint> {
        Ok(RichTextPoint::new(
            BlockId::try_new(block)?,
            TextOffset::try_new(offset)?,
            Affinity::After,
        ))
    };
    Ok(RichSelectionKind::TextRange { anchor: point(start)?, focus: point(end)? })
}
fn id(value: &str) -> Result<BlockId> {
    Ok(BlockId::try_new(value)?)
}
fn template_error(error: RichLocalSessionError) -> Option<RichTemplateError> {
    match error {
        RichLocalSessionError::Action(RichActionError::Template(error)) => Some(error),
        _ => None,
    }
}

#[test]
fn v6_admits_fields_and_slots_and_v5_refuses_them() -> Result {
    let c = context(6)?;
    let doc = root(vec![
        runs(
            "p",
            vec![
                ("Dear ", vec![]),
                ("First name", vec![field("first_name", "First name", Some("friend"))]),
            ],
        ),
        slot("s", "intro", "Intro", Some(json!(true)), vec![fixture::paragraph("sp", "Write")]),
        fixture::element(
            "blockquote",
            "q",
            vec![slot("t", "closing", "Closing", None, vec![fixture::paragraph("tp", "")])],
        ),
    ]);
    admit(&c, &doc)?;
    assert!(admit(&context(5)?, &doc).is_err());
    // Two whole copies of one unit, and an empty default, are valid.
    admit(&c, &root(vec![runs("p", vec![("AA", vec![field("x", "A", Some(""))])])]))?;
    let refused = [
        // Name token, label law, default law, unknown property.
        root(vec![runs("p", vec![("A", vec![field("1x", "A", None)])])]),
        root(vec![runs("p", vec![(" A", vec![field("x", " A", None)])])]),
        root(vec![runs("p", vec![("A", vec![field("x", "A", Some("a\nb"))])])]),
        // Whole-unit law: a partial copy.
        root(vec![runs(
            "p",
            vec![("AB", vec![field("x", "AB", None)]), ("A", vec![field("x", "AB", None)])],
        )]),
        // Slot laws: required must be true, unique names, no nesting, a bad name.
        root(vec![slot("s", "a", "A", Some(json!(false)), vec![fixture::paragraph("sp", "")])]),
        root(vec![
            slot("s", "a", "A", None, vec![fixture::paragraph("sp", "")]),
            slot("t", "a", "B", None, vec![fixture::paragraph("tp", "")]),
        ]),
        root(vec![slot(
            "s",
            "a",
            "A",
            None,
            vec![slot("t", "b", "B", None, vec![fixture::paragraph("tp", "")])],
        )]),
        root(vec![slot(
            "s",
            "a",
            "A",
            None,
            vec![fixture::element(
                "blockquote",
                "q",
                vec![slot("t", "b", "B", None, vec![fixture::paragraph("tp", "")])],
            )],
        )]),
        root(vec![slot("s", "a b", "A", None, vec![fixture::paragraph("sp", "")])]),
        // A slot is never empty.
        root(vec![slot("s", "a", "A", None, vec![])]),
    ];
    for (index, doc) in refused.iter().enumerate() {
        assert!(admit(&c, doc).is_err(), "case {index}");
    }
    Ok(())
}

#[test]
fn field_commands_are_whole_units_and_one_history_group_each() -> Result {
    let c = context(6)?;
    let start = root(vec![fixture::paragraph("p", "Dear X,")]);
    let mut a =
        RichLocalSession::try_new(c.clone(), admit(&c, &start)?, None, HistoryCapacity::default())?;
    let before = encode(&c, a.state().document())?;
    assert_eq!(
        a.insert_merge_field(
            &a.snapshot(),
            &range("p", 5, 6)?,
            "first_name",
            "First name",
            Some("friend")
        )?,
        RichLocalOutcome::ContentCommitted
    );
    let one = encode(&c, a.state().document())?;
    assert_eq!(one["children"][0]["children"][1]["text"], "First name");
    assert_eq!(
        one["children"][0]["children"][1]["formats"][0],
        field("first_name", "First name", Some("friend"))
    );
    // A range inside the unit snaps outward, so the set replaces the whole unit.
    a.set_merge_field(&a.snapshot(), &range("p", 7, 8)?, "name", "Name", None)?;
    let two = encode(&c, a.state().document())?;
    assert_eq!(two["children"][0]["children"][1]["text"], "Name");
    assert_eq!(two["children"][0]["children"][1]["formats"][0], field("name", "Name", None));
    // Setting needs a field; inserting refuses bad values atomically.
    assert_eq!(
        a.set_merge_field(&a.snapshot(), &range("p", 0, 2)?, "x", "X", None)
            .err()
            .and_then(template_error),
        Some(RichTemplateError::Target)
    );
    assert_eq!(
        a.insert_merge_field(&a.snapshot(), &range("p", 0, 0)?, "9", "X", None)
            .err()
            .and_then(template_error),
        Some(RichTemplateError::Name)
    );
    assert_eq!(encode(&c, a.state().document())?, two);
    a.undo(&a.snapshot())?;
    assert_eq!(encode(&c, a.state().document())?, one);
    a.undo(&a.snapshot())?;
    assert_eq!(encode(&c, a.state().document())?, before);
    // V5 refuses.
    let c5 = context(5)?;
    let mut b = RichLocalSession::try_new(
        c5.clone(),
        admit(&c5, &start)?,
        None,
        HistoryCapacity::default(),
    )?;
    assert!(b.insert_merge_field(&b.snapshot(), &range("p", 0, 0)?, "x", "X", None).is_err());
    Ok(())
}

#[test]
fn slot_commands_wrap_set_and_unwrap_with_exact_undo() -> Result {
    let c = context(6)?;
    let start = root(vec![
        fixture::paragraph("a", "One"),
        fixture::paragraph("b", "Two"),
        slot("s", "taken", "Taken", None, vec![fixture::paragraph("c", "Three")]),
    ]);
    let mut a =
        RichLocalSession::try_new(c.clone(), admit(&c, &start)?, None, HistoryCapacity::default())?;
    let before = encode(&c, a.state().document())?;
    a.wrap_template_slot(&a.snapshot(), &id("a")?, &id("b")?, &id("w")?, "intro", "Intro", true)?;
    let wrapped = encode(&c, a.state().document())?;
    assert_eq!(wrapped["children"][0]["type"], "breditor/template-slot");
    assert_eq!(wrapped["children"][0]["properties"]["breditor/slot-required"], true);
    assert_eq!(wrapped["children"][0]["children"].as_array().map(Vec::len), Some(2));
    // A used name, a nested wrap and a wrap around a slot are refused.
    assert_eq!(
        a.wrap_template_slot(&a.snapshot(), &id("c")?, &id("c")?, &id("x")?, "taken", "X", false)
            .err()
            .and_then(template_error),
        Some(RichTemplateError::Duplicate)
    );
    assert_eq!(
        a.wrap_template_slot(&a.snapshot(), &id("c")?, &id("c")?, &id("x")?, "fresh", "X", false)
            .err()
            .and_then(template_error),
        Some(RichTemplateError::Target)
    );
    assert_eq!(
        a.wrap_template_slot(&a.snapshot(), &id("w")?, &id("s")?, &id("x")?, "fresh", "X", false)
            .err()
            .and_then(template_error),
        Some(RichTemplateError::Target)
    );
    a.set_template_slot(&a.snapshot(), &id("w")?, "opening", "Opening", false)?;
    let set = encode(&c, a.state().document())?;
    assert_eq!(set["children"][0]["properties"]["breditor/slot-name"], "opening");
    assert!(set["children"][0]["properties"].get("breditor/slot-required").is_none());
    // Keeping one's own name is not a duplicate; another slot's name is.
    a.set_template_slot(&a.snapshot(), &id("w")?, "opening", "Opening", true)?;
    assert_eq!(
        a.set_template_slot(&a.snapshot(), &id("w")?, "taken", "T", false)
            .err()
            .and_then(template_error),
        Some(RichTemplateError::Duplicate)
    );
    a.unwrap_template_slot(&a.snapshot(), &id("w")?)?;
    let unwrapped = encode(&c, a.state().document())?;
    assert_eq!(unwrapped, before);
    a.undo(&a.snapshot())?;
    a.undo(&a.snapshot())?;
    assert_eq!(encode(&c, a.state().document())?, set);
    a.undo(&a.snapshot())?;
    assert_eq!(encode(&c, a.state().document())?, wrapped);
    a.undo(&a.snapshot())?;
    assert_eq!(encode(&c, a.state().document())?, before);
    Ok(())
}

#[derive(Default)]
struct Ids(u64);
impl RichClipboardIdAllocator for Ids {
    fn next(
        &mut self,
        kind: RichClipboardIdentityKind,
    ) -> std::result::Result<String, RichClipboardError> {
        self.0 += 1;
        Ok(format!("paste-{kind:?}-{}", self.0))
    }
    fn merge_stamp(&mut self) -> std::result::Result<CausalStamp, RichClipboardError> {
        Ok(CausalStamp::new(
            1,
            ChangeId::new(ReplicaId::try_new(7).map_err(|_| RichClipboardError::Allocation)?, 1),
        ))
    }
}

/// Slot names are document-unique: a slot pasted where its name is taken keeps only its content,
/// and a slot whose name is free stays a slot.
#[test]
fn a_slot_pasted_beside_itself_keeps_only_its_content() -> Result {
    let c = context(6)?;
    let raw = root(vec![
        slot("s", "intro", "Intro", None, vec![fixture::paragraph("a", "inside")]),
        fixture::paragraph("b", "after"),
    ]);
    let d = admit(&c, &raw)?;
    let all = RichSelection::try_new(&d, RichSelectionKind::Document)?;
    let fragment = RichClipboardFragment::copy_selection(&c, &d, &all)?.ok_or("fragment")?;
    let end = RichFlowPosition::new(RichFlowParent::Document, None);
    // Without the target the copy keeps its slot, which this document refuses.
    let blind = fragment.flow_drafts(&c, &mut Ids::default())?;
    let mut a = RichLocalSession::try_new(c.clone(), d.clone(), None, HistoryCapacity::default())?;
    let insert = InsertBlocks::capture(a.state().document(), &end, blind);
    assert!(
        insert.is_err()
            || a.dispatch(
                &a.snapshot(),
                &[RichAction::InsertBlocks(insert?)],
                RichSelectionUpdate::Map
            )
            .is_err()
    );
    let drafts = fragment.flow_drafts_for(&c, a.state().document(), &mut Ids::default())?;
    let insert = InsertBlocks::capture(a.state().document(), &end, drafts)?;
    a.dispatch(&a.snapshot(), &[RichAction::InsertBlocks(insert)], RichSelectionUpdate::Map)?;
    let kinds: Vec<Value> = encode(&c, a.state().document())?["children"]
        .as_array()
        .ok_or("children")?
        .iter()
        .map(|node| node["type"].clone())
        .collect();
    assert_eq!(
        kinds,
        [
            "breditor/template-slot",
            "breditor/paragraph",
            "breditor/paragraph",
            "breditor/paragraph"
        ]
    );
    // Into a document without the name, the slot survives.
    let other = admit(&c, &root(vec![fixture::paragraph("z", "")]))?;
    let drafts = fragment.flow_drafts_for(&c, &other, &mut Ids::default())?;
    let mut b = RichLocalSession::try_new(c.clone(), other, None, HistoryCapacity::default())?;
    let insert = InsertBlocks::capture(b.state().document(), &end, drafts)?;
    b.dispatch(&b.snapshot(), &[RichAction::InsertBlocks(insert)], RichSelectionUpdate::Map)?;
    assert_eq!(encode(&c, b.state().document())?["children"][1]["type"], "breditor/template-slot");
    Ok(())
}

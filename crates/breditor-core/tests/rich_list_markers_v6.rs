//! Rich V6 list markers: `decimal-leading-zero`, a stored bullet marker and explicit item
//! ordinals. Admission, V4 refusal, actions with exact Undo/Redo, continuation with
//! overrides, strict command decoding and native export.
#![cfg(feature = "experimental-rich-content")]
#[path = "support/coverage_fixture.rs"]
#[allow(dead_code)]
mod fixture;
use breditor_core::{
    codec::{
        DocumentJsonCodecV2, decode_rich_bullet_style_command, decode_rich_list_item_value_command,
        decode_rich_list_numbering_command,
    },
    extension::{ExtensionLimits, ExtensionSet},
    identity::QualifiedName,
    position::{Affinity, TextOffset},
    rich_content::{
        BlockId, RichBulletStyle, RichDocument, RichExportOptions, RichLayoutChange as Change,
        RichListKind, RichListNumberStyle as Style, RichListNumbering, RichListNumberingError,
        RichListNumberingPatch as Patch, RichLocalSession, RichSelectionKind, RichSelectionUpdate,
        RichTextPoint,
        actions::{
            IndentListItems, OutdentListItems, RichAction, RichActionError, SetBulletStyle,
            SetListItemValue, SetListKind, SetListNumbering,
        },
        displayed_ordinals, export_rich_html, export_rich_markdown, read_bullet_style,
        read_item_value, standard_inline_extension_v1,
    },
    schema::{CompiledSchema, DocumentLimits, SchemaId, SchemaVersion},
    session::HistoryCapacity,
    state::EditorContext,
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

fn id(s: &str) -> Result<BlockId> {
    Ok(BlockId::try_new(s)?)
}
fn caret(s: &str) -> Result<RichSelectionKind> {
    let point = RichTextPoint::new(id(s)?, TextOffset::try_new(0)?, Affinity::After);
    Ok(RichSelectionKind::TextRange { anchor: point.clone(), focus: point })
}
fn schema(revision: u32) -> Result<CompiledSchema> {
    let id = SchemaId::new(QualifiedName::try_new("example/layout")?, SchemaVersion::try_new(1)?);
    let extensions =
        ExtensionSet::try_new(vec![standard_inline_extension_v1()], ExtensionLimits::default())?;
    Ok(match revision {
        4 => CompiledSchema::try_compile_rich_content_profile_v4(id, &extensions)?,
        5 => CompiledSchema::try_compile_rich_content_profile_v5(id, &extensions)?,
        6 => CompiledSchema::try_compile_rich_content_profile_v6(id, &extensions)?,
        _ => return Err("revision".into()),
    })
}
fn context(revision: u32) -> Result<EditorContext> {
    Ok(EditorContext::new(schema(revision)?, DocumentLimits::default()))
}
fn document_json(c: &EditorContext, root: &Value) -> String {
    let mut input = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":"example/layout","version":1},"schemaFingerprint":c.schema().fingerprint().to_string(),"root":null});
    input["root"] = root.clone();
    input.to_string()
}
fn admit(c: &EditorContext, root: &Value) -> Result<RichDocument> {
    Ok(RichDocument::try_admit(
        c.schema(),
        DocumentJsonCodecV2::new(c.schema().clone()).decode(&document_json(c, root))?,
        c.limits(),
    )?)
}
fn encode(c: &EditorContext, d: &RichDocument) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(
        &DocumentJsonCodecV2::new(c.schema().clone()).encode(d.document())?,
    )?["root"]
        .clone())
}
fn item(n: &str, children: Vec<Value>) -> Value {
    let mut body = vec![fixture::paragraph(&format!("{n}-text"), n)];
    body.extend(children);
    fixture::element("list-item", n, body)
}
fn ordered(list: &str, start: i64, items: Vec<Value>) -> Value {
    let mut value = fixture::element("ordered-list", list, items);
    value["properties"]["breditor/start"] = json!(start);
    value
}
/// An ordered list (a, b, c, d) starting at 4, then a bullet list whose item "x" owns a
/// nested bullet list (y).
fn root() -> Value {
    let list = ordered(
        "num",
        4,
        vec![item("a", vec![]), item("b", vec![]), item("c", vec![]), item("d", vec![])],
    );
    let inner = fixture::element("bullet-list", "inner", vec![item("y", vec![])]);
    let bullets = fixture::element("bullet-list", "bul", vec![item("x", vec![inner])]);
    let mut root = fixture::element(
        "document",
        "unused",
        vec![list, bullets, fixture::paragraph("after", "After")],
    );
    root["properties"] = json!({"breditor/document-id":"room"});
    root
}
fn node<'a>(n: &'a Value, id: &str) -> Option<&'a Value> {
    if n["properties"]["breditor/block-id"] == id {
        return Some(n);
    }
    n.get("children")?.as_array()?.iter().find_map(|n| node(n, id))
}
fn node_mut<'a>(n: &'a mut Value, id: &str) -> Option<&'a mut Value> {
    if n["properties"]["breditor/block-id"] == id {
        return Some(n);
    }
    n.get_mut("children")?.as_array_mut()?.iter_mut().find_map(|n| node_mut(n, id))
}
fn with(target: &str, key: &str, value: Value) -> Result<Value> {
    let mut raw = root();
    node_mut(&mut raw, target).ok_or("target")?["properties"][format!("breditor/{key}")] = value;
    Ok(raw)
}
fn owner(c: &EditorContext, raw: &Value) -> Result<RichLocalSession> {
    Ok(RichLocalSession::try_new(
        c.clone(),
        admit(c, raw)?,
        Some(caret("after")?),
        HistoryCapacity::default(),
    )?)
}
fn dispatch(a: &mut RichLocalSession, action: RichAction) -> Result {
    a.dispatch(&a.snapshot(), &[action], RichSelectionUpdate::Map)?;
    Ok(())
}
fn ordinals(d: &RichDocument, list: &str) -> Result<Vec<i64>> {
    let path = d.block_path(&id(list)?).ok_or("list")?;
    let node = d.document().node_at(path)?;
    Ok(displayed_ordinals(node.as_element().ok_or("element")?))
}

#[test]
fn v6_admits_every_marker_and_v4_and_v5_refuse_them() -> Result {
    let v6 = context(6)?;
    let v4 = context(4)?;
    assert!(v6.schema().supports_rich_list_markers());
    assert!(!v4.schema().supports_rich_list_markers());
    assert_eq!(Style::ALL_V6.len(), 6);
    assert_eq!(Style::from_token("decimal-leading-zero"), Some(Style::DecimalLeadingZero));
    assert_eq!(Style::try_from(6)?, Style::DecimalLeadingZero);
    let markers = [
        with("num", "list-style", json!(6))?,
        with("bul", "bullet-style", json!(2))?,
        with("b", "list-item-value", json!(10))?,
        with("y", "list-item-value", json!(3))?,
    ];
    let v5 = context(5)?;
    assert!(!v5.schema().supports_rich_list_markers());
    for raw in &markers {
        admit(&v6, raw)?;
        assert!(admit(&v4, raw).is_err(), "V4 must refuse every V6 marker");
        assert!(admit(&v5, raw).is_err(), "V5 must refuse every V6 marker");
    }
    for style in RichBulletStyle::ALL {
        let d = admit(&v6, &with("inner", "bullet-style", json!(style.code()))?)?;
        assert_eq!(read_bullet_style(&v6, &d, &id("inner")?)?, Some(style));
        assert_eq!(RichBulletStyle::from_token(style.as_str()), Some(style));
    }
    let d = admit(&v6, &root())?;
    assert_eq!(read_bullet_style(&v6, &d, &id("bul")?)?, None);
    assert_eq!(read_item_value(&v6, &d, &id("b")?)?, None);
    assert_eq!(
        read_bullet_style(&v4, &admit(&v4, &root())?, &id("bul")?),
        Err(RichListNumberingError::MarkerProfile)
    );
    Ok(())
}

#[test]
fn out_of_domain_and_misplaced_markers_are_refused() -> Result {
    let c = context(6)?;
    for (target, key, value) in [
        ("num", "list-style", json!(7)),
        ("num", "list-style", json!(0)),
        ("bul", "bullet-style", json!(0)),
        ("bul", "bullet-style", json!(4)),
        ("bul", "bullet-style", json!("circle")),
        ("b", "list-item-value", json!(0)),
        ("b", "list-item-value", json!(-3)),
        ("b", "list-item-value", json!(1.5)),
        ("b", "list-item-value", json!(true)),
        // Each property belongs to exactly one element kind.
        ("num", "bullet-style", json!(1)),
        ("bul", "list-style", json!(1)),
        ("num", "list-item-value", json!(2)),
        ("b-text", "list-item-value", json!(2)),
    ] {
        assert!(admit(&c, &with(target, key, value.clone())?).is_err(), "{target} {key} {value}");
    }
    Ok(())
}

#[test]
fn item_ordinals_follow_html_value_semantics_in_ascending_and_reversed_lists() -> Result {
    let c = context(6)?;
    let d = admit(&c, &with("b", "list-item-value", json!(10))?)?;
    assert_eq!(ordinals(&d, "num")?, vec![4, 10, 11, 12]);
    let mut raw = with("c", "list-item-value", json!(2))?;
    node_mut(&mut raw, "num").ok_or("num")?["properties"]["breditor/list-reversed"] = json!(true);
    node_mut(&mut raw, "num").ok_or("num")?["properties"]["breditor/start"] = json!(8);
    let d = admit(&c, &raw)?;
    assert_eq!(ordinals(&d, "num")?, vec![8, 7, 2, 1]);
    Ok(())
}

#[test]
fn marker_actions_are_single_history_steps_with_exact_undo_and_redo() -> Result {
    let c = context(6)?;
    let original = admit(&c, &root())?;
    let mut a = owner(&c, &root())?;
    let doc = a.state().document().clone();
    dispatch(
        &mut a,
        RichAction::SetBulletStyle(SetBulletStyle::capture(
            &doc,
            &id("inner")?,
            Some(RichBulletStyle::Square),
        )?),
    )?;
    let doc = a.state().document().clone();
    dispatch(
        &mut a,
        RichAction::SetListItemValue(SetListItemValue::capture(&doc, &id("c")?, Some(20))?),
    )?;
    let doc = a.state().document().clone();
    let patch = Patch::try_new(Change::Set(Style::DecimalLeadingZero), None, None)?;
    dispatch(
        &mut a,
        RichAction::SetListNumbering(SetListNumbering::capture(&doc, &id("num")?, &patch)?),
    )?;
    let edited = a.state().document().clone();
    assert_eq!(a.undo_depth(), 3);
    // The parent bullet list keeps its derived marker; only the child changed.
    assert_eq!(read_bullet_style(&c, &edited, &id("bul")?)?, None);
    assert_eq!(read_bullet_style(&c, &edited, &id("inner")?)?, Some(RichBulletStyle::Square));
    assert_eq!(read_item_value(&c, &edited, &id("c")?)?, Some(20));
    assert_eq!(ordinals(&edited, "num")?, vec![4, 5, 20, 21]);
    assert_eq!(
        RichListNumbering::read(&c, &edited, &id("num")?)?.style(),
        Some(Style::DecimalLeadingZero)
    );
    for _ in 0..3 {
        a.undo(&a.snapshot())?;
    }
    assert_eq!(a.state().document().document(), original.document());
    for _ in 0..3 {
        a.redo(&a.snapshot())?;
    }
    assert_eq!(a.state().document().document(), edited.document());
    // Clearing restores the derived marker and the counted ordinal.
    let doc = a.state().document().clone();
    dispatch(
        &mut a,
        RichAction::SetListItemValue(SetListItemValue::capture(&doc, &id("c")?, None)?),
    )?;
    assert_eq!(ordinals(a.state().document(), "num")?, vec![4, 5, 6, 7]);
    Ok(())
}

#[test]
fn v4_owners_and_wrong_targets_refuse_marker_actions_atomically() -> Result {
    let v4 = context(4)?;
    let d = admit(&v4, &root())?;
    let action = SetBulletStyle::capture(&d, &id("bul")?, Some(RichBulletStyle::Disc))?;
    assert!(matches!(
        action.apply(&v4, &d),
        Err(RichActionError::ListNumbering(RichListNumberingError::MarkerProfile))
    ));
    let action = SetListItemValue::capture(&d, &id("a")?, Some(3))?;
    assert!(action.apply(&v4, &d).is_err());
    let patch = Patch::try_new(Change::Set(Style::DecimalLeadingZero), None, None)?;
    let action = SetListNumbering::capture(&d, &id("num")?, &patch)?;
    assert!(action.apply(&v4, &d).is_err());
    let c = context(6)?;
    let d = admit(&c, &root())?;
    assert!(SetBulletStyle::capture(&d, &id("num")?, None).is_err());
    assert!(SetListItemValue::capture(&d, &id("num")?, Some(2)).is_err());
    assert!(SetListItemValue::capture(&d, &id("a")?, Some(0)).is_err());
    assert!(SetListItemValue::capture(&d, &id("a")?, Some(2_147_483_648)).is_err());
    Ok(())
}

#[test]
fn rewrites_keep_markers_on_their_own_list_and_item() -> Result {
    let c = context(6)?;
    let mut raw = with("num", "list-style", json!(6))?;
    node_mut(&mut raw, "c").ok_or("c")?["properties"]["breditor/list-item-value"] = json!(9);
    node_mut(&mut raw, "bul").ok_or("bul")?["properties"]["breditor/bullet-style"] = json!(3);
    let d = admit(&c, &raw)?;
    // Outdenting "b" splits the list; the tail keeps the style and starts at the
    // displayed ordinal of its first item ("c" shows its explicit 9).
    let edit =
        OutdentListItems::capture(&d, &id("num")?, &id("b")?, &id("b")?, Some(&id("tail")?))?
            .apply(&c, &d)?
            .ok_or("no-op")?;
    let tail = RichListNumbering::read(&c, edit.document(), &id("tail")?)?;
    assert_eq!((tail.start().get(), tail.style()), (9, Some(Style::DecimalLeadingZero)));
    assert_eq!(ordinals(edit.document(), "tail")?, vec![9, 10]);
    assert_eq!(read_item_value(&c, edit.document(), &id("c")?)?, Some(9));
    // Splitting before an uncounted item continues from the override.
    let edit =
        OutdentListItems::capture(&d, &id("num")?, &id("c")?, &id("c")?, Some(&id("tail")?))?
            .apply(&c, &d)?
            .ok_or("no-op")?;
    assert_eq!(RichListNumbering::read(&c, edit.document(), &id("tail")?)?.start().get(), 10);
    // A kind change never carries a marker across; the item ordinal stays on its item.
    let bullets = SetListKind::capture(&d, &id("num")?, RichListKind::Bullet)?
        .apply(&c, &d)?
        .ok_or("no-op")?;
    let encoded = encode(&c, bullets.document())?;
    assert!(node(&encoded, "num").ok_or("num")?["properties"].get("breditor/list-style").is_none());
    assert_eq!(read_item_value(&c, bullets.document(), &id("c")?)?, Some(9));
    let back = SetListKind::capture(
        bullets.document(),
        &id("num")?,
        RichListKind::Ordered(breditor_core::block::OrderedListStart::try_new(4)?),
    )?
    .apply(&c, bullets.document())?
    .ok_or("no-op")?;
    assert_eq!(ordinals(back.document(), "num")?, vec![4, 5, 9, 10]);
    let encoded = encode(&c, back.document())?;
    assert!(
        node(&encoded, "num").ok_or("num")?["properties"].get("breditor/bullet-style").is_none()
    );
    // Indenting into a fresh nested bullet list starts without a stored marker.
    let edit = IndentListItems::capture(
        &d,
        &id("num")?,
        &id("b")?,
        &id("b")?,
        Some((
            id("nested")?,
            RichListKind::Ordered(breditor_core::block::OrderedListStart::try_new(1)?),
        )),
    )?
    .apply(&c, &d)?
    .ok_or("no-op")?;
    let nested = RichListNumbering::read(&c, edit.document(), &id("nested")?)?;
    assert_eq!(nested.style(), None);
    Ok(())
}

#[test]
fn strict_commands_admit_markers_only_in_v6() -> Result {
    let v6 = context(6)?;
    let v4 = context(4)?;
    let (_, patch) = decode_rich_list_numbering_command(
        &v6,
        r#"{"list":"num","style":"decimal-leading-zero"}"#,
    )?;
    assert_eq!(patch.style(), Change::Set(Style::DecimalLeadingZero));
    assert!(
        decode_rich_list_numbering_command(&v4, r#"{"list":"num","style":"decimal-leading-zero"}"#)
            .is_err()
    );
    let (list, style) =
        decode_rich_bullet_style_command(&v6, r#"{"list":"bul","style":"circle"}"#)?;
    assert_eq!((list.as_str(), style), ("bul", Some(RichBulletStyle::Circle)));
    assert_eq!(decode_rich_bullet_style_command(&v6, r#"{"list":"bul","style":null}"#)?.1, None);
    let (item, value) = decode_rich_list_item_value_command(&v6, r#"{"item":"b","value":7}"#)?;
    assert_eq!((item.as_str(), value), ("b", Some(7)));
    assert_eq!(decode_rich_list_item_value_command(&v6, r#"{"item":"b","value":null}"#)?.1, None);
    for bad in [
        r#"{"list":"bul"}"#,
        r#"{"list":"bul","style":"Disc"}"#,
        r#"{"list":"bul","style":"none"}"#,
        r#"{"list":"bul","style":"disc","extra":1}"#,
    ] {
        assert!(decode_rich_bullet_style_command(&v6, bad).is_err(), "{bad}");
    }
    for bad in [
        r#"{"item":"b"}"#,
        r#"{"item":"b","value":0}"#,
        r#"{"item":"b","value":-1}"#,
        r#"{"item":"b","value":"2"}"#,
    ] {
        assert!(decode_rich_list_item_value_command(&v6, bad).is_err(), "{bad}");
    }
    assert!(decode_rich_bullet_style_command(&v4, r#"{"list":"bul","style":"disc"}"#).is_err());
    assert!(decode_rich_list_item_value_command(&v4, r#"{"item":"b","value":2}"#).is_err());
    Ok(())
}

#[test]
fn native_export_writes_markers_and_markdown_keeps_html_for_unrepresentable_ones() -> Result {
    let c = context(6)?;
    let mut raw = with("num", "list-style", json!(6))?;
    node_mut(&mut raw, "inner").ok_or("inner")?["properties"]["breditor/bullet-style"] = json!(3);
    let source = document_json(&c, &raw);
    let html = export_rich_html(&source, RichExportOptions::default()).map_err(|_| "html")?;
    assert!(
        html.value.contains("<ol start=\"4\" style=\"list-style-type:decimal-leading-zero\">"),
        "{}",
        html.value
    );
    assert!(html.value.contains("<ul style=\"list-style-type:square\">"), "{}", html.value);
    let markdown =
        export_rich_markdown(&source, RichExportOptions::default()).map_err(|_| "markdown")?;
    assert!(markdown.value.starts_with("04. a\n05. b\n06. c\n07. d"), "{}", markdown.value);
    // The stored bullet marker has no Markdown form: the outer bullet list keeps HTML.
    assert!(markdown.losses.iter().any(|loss| loss.code == "markdown-feature"));
    // An explicit item ordinal is written as <li value> only inside an ordered list.
    let mut raw = with("b", "list-item-value", json!(10))?;
    node_mut(&mut raw, "y").ok_or("y")?["properties"]["breditor/list-item-value"] = json!(5);
    let source = document_json(&c, &raw);
    let html = export_rich_html(&source, RichExportOptions::default()).map_err(|_| "html")?;
    assert!(html.value.contains("<li value=\"10\"><p style=\"white-space:pre-wrap\">b</p>"));
    // Inside a bullet list the stored ordinal is retained in the model but never shown.
    assert!(html.value.contains("<ul><li><p style=\"white-space:pre-wrap\">y</p></li></ul>"));
    let markdown =
        export_rich_markdown(&source, RichExportOptions::default()).map_err(|_| "markdown")?;
    assert!(markdown.value.starts_with("<ol start=\"4\">"), "{}", markdown.value);
    Ok(())
}

#[test]
fn stored_legal_numbering_is_v6_only_and_follows_list_rewrites() -> Result {
    let c = context(6)?;
    let legal = with("num", "list-legal", json!(true))?;
    admit(&c, &legal)?;
    assert!(admit(&context(5)?, &legal).is_err());
    assert!(admit(&context(4)?, &legal).is_err());
    for bad in [json!(false), json!(1), json!("true")] {
        assert!(admit(&c, &with("num", "list-legal", bad)?).is_err());
    }
    assert!(admit(&c, &with("bul", "list-legal", json!(true))?).is_err());
    // Set and remove as one history step each, with exact Undo.
    let mut a = owner(&c, &root())?;
    let original = a.state().document().clone();
    let doc = a.state().document().clone();
    let on = Patch::try_with_legal(Change::Keep, None, None, Some(true))?;
    dispatch(
        &mut a,
        RichAction::SetListNumbering(SetListNumbering::capture(&doc, &id("num")?, &on)?),
    )?;
    assert!(RichListNumbering::read(&c, a.state().document(), &id("num")?)?.legal());
    a.undo(&a.snapshot())?;
    assert_eq!(a.state().document().document(), original.document());
    // Split tails keep it; a conversion to bullets drops it.
    let d = admit(&c, &legal)?;
    let edit =
        OutdentListItems::capture(&d, &id("num")?, &id("b")?, &id("b")?, Some(&id("tail")?))?
            .apply(&c, &d)?
            .ok_or("no-op")?;
    assert!(RichListNumbering::read(&c, edit.document(), &id("tail")?)?.legal());
    let bullets = SetListKind::capture(&d, &id("num")?, RichListKind::Bullet)?
        .apply(&c, &d)?
        .ok_or("no-op")?;
    let encoded = encode(&c, bullets.document())?;
    assert!(node(&encoded, "num").ok_or("num")?["properties"].get("breditor/list-legal").is_none());
    // Strict command: V6 only, Boolean only.
    let (_, patch) = decode_rich_list_numbering_command(&c, r#"{"list":"num","legal":true}"#)?;
    assert_eq!(patch.legal(), Some(true));
    assert!(decode_rich_list_numbering_command(&c, r#"{"list":"num","legal":null}"#).is_err());
    assert!(
        decode_rich_list_numbering_command(&context(5)?, r#"{"list":"num","legal":true}"#).is_err()
    );
    // Native export marks the list; Markdown keeps HTML.
    let source = document_json(&c, &legal);
    let html = export_rich_html(&source, RichExportOptions::default()).map_err(|_| "html")?;
    assert!(
        html.value.contains("<ol start=\"4\" data-breditor-list-legal=\"\">"),
        "{}",
        html.value
    );
    let markdown =
        export_rich_markdown(&source, RichExportOptions::default()).map_err(|_| "markdown")?;
    assert!(markdown.value.starts_with("<ol start=\"4\" data-breditor-list-legal"));
    Ok(())
}

#[test]
fn item_ordinals_cannot_push_displayed_ordinals_past_the_ceiling() -> Result {
    let c = context(6)?;
    // The last item may hold the ceiling; an earlier one may not, since later items count on past it.
    admit(&c, &with("d", "list-item-value", json!(2_147_483_647))?)?;
    assert!(admit(&c, &with("c", "list-item-value", json!(2_147_483_647))?).is_err());
    let d = admit(&c, &root())?;
    let action = SetListItemValue::capture(&d, &id("b")?, Some(2_147_483_646))?;
    assert!(action.apply(&c, &d).is_err());
    Ok(())
}

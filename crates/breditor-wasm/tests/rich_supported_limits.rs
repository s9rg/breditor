//! Supported V1 limits (`docs/SUPPORTED_LIMITS.md`): exactly at each limit is admitted, one over is
//! refused with its typed code at load, restore, paste and insert, and other failures keep theirs.
#![cfg(feature = "experimental-rich-content")]
#![allow(clippy::needless_pass_by_value, reason = "JSON builders read their owned test values")]

use breditor_wasm::{
    BreditorRichEditor, BreditorRichEditorResult, BreditorRichObservation, BreditorRichProfile,
    BreditorStringResult,
};
use serde_json::{Value, json};

type TestResult<T = ()> = Result<T, Box<dyn std::error::Error>>;

const DOCUMENT_LIMIT: &str = "breditor_rich.document_limit";
const TABLE_LIMIT: &str = "breditor_rich.table_limit";
const IMAGE_LIMIT: &str = "breditor_rich.image_limit";
type Restore = fn(&BreditorRichProfile, &str) -> BreditorRichEditorResult;
/// `DocumentLimits::default`: 1 MiB per text leaf and 8 MiB of text per document.
const LEAF: usize = 1024 * 1024;
const TOTAL_TEXT: usize = 8 * LEAF;

fn profile() -> TestResult<BreditorRichProfile> {
    let bootstrap = json!({"format":"breditor/profile-bootstrap","formatVersion":6,
        "schema":{"name":"example/rich-limits","version":1},"extensions":[]});
    Ok(BreditorRichProfile::from_bootstrap_json(&bootstrap.to_string())
        .take_profile()
        .ok_or("profile")?)
}
fn read(mut result: BreditorStringResult) -> TestResult<String> {
    Ok(result.take_value().ok_or("native read")?)
}
fn element(kind: &str, properties: Value, children: Vec<Value>) -> Value {
    json!({"kind":"element","type":format!("breditor/{kind}"),"entityId":null,
        "properties":properties,"children":children})
}
fn paragraph(block: &str, text: &str) -> Value {
    let children = if text.is_empty() {
        vec![]
    } else {
        vec![json!({"kind":"text","text":text,"formats":[]})]
    };
    element("paragraph", json!({"breditor/block-id":block}), children)
}
fn image(index: usize) -> Value {
    element(
        "image",
        json!({"breditor/block-id":format!("image-block-{index}"),"breditor/image-id":format!("image-{index}"),
            "breditor/asset-id":"asset","breditor/asset-generation":"generation",
            "breditor/decorative":false,"breditor/alt-text":"Diagram"}),
        vec![],
    )
}
fn table(id: &str, rows: usize, columns: usize) -> Value {
    let column_records: Vec<_> =
        (0..columns).map(|c| json!({"id":format!("{id}-c{c}"),"width":120})).collect();
    let rows = (0..rows)
        .map(|r| {
            let cells = (0..columns)
                .map(|c| {
                    element(
                        "table-cell",
                        json!({"breditor/block-id":format!("{id}-cell-{r}-{c}"),
                            "breditor/column-id":format!("{id}-c{c}"),"breditor/header":false}),
                        vec![paragraph(&format!("{id}-p-{r}-{c}"), "")],
                    )
                })
                .collect();
            element(
                "table-row",
                json!({"breditor/block-id":format!("{id}-row-{r}"),"breditor/row-id":format!("{id}-r{r}")}),
                cells,
            )
        })
        .collect();
    element(
        "table",
        json!({"breditor/block-id":format!("{id}-block"),"breditor/table-id":id,
            "breditor/columns":column_records,"breditor/merges":[],"breditor/retracted-merges":[]}),
        rows,
    )
}
fn binding(profile: &BreditorRichProfile) -> TestResult<Value> {
    Ok(serde_json::from_str(&read(profile.descriptor_json())?)?)
}
fn document(profile: &BreditorRichProfile, id: &str, children: Vec<Value>) -> TestResult<Value> {
    let binding = binding(profile)?;
    Ok(json!({"format":"breditor/document","formatVersion":2,"schema":binding["schema"],
        "schemaFingerprint":binding["schemaFingerprint"],
        "root":element("document", json!({"breditor/document-id":id}), children)}))
}
fn clipboard(
    profile: &BreditorRichProfile,
    kind: &str,
    children: Vec<Value>,
) -> TestResult<String> {
    Ok(json!({"format":"breditor/rich-clipboard","formatVersion":1,"kind":kind,
        "document":document(profile, "breditor-clipboard", children)?})
    .to_string())
}
fn create(profile: &BreditorRichProfile, children: Vec<Value>) -> TestResult<BreditorRichEditor> {
    let input = document(profile, "room", children)?.to_string();
    let mut result = profile.create_editor(&input, "100");
    let code = result.error().map(|error| error.code());
    Ok(result.take_editor().ok_or(format!("createEditor at the limit: {code:?}"))?)
}
fn create_refusal(profile: &BreditorRichProfile, children: Vec<Value>) -> TestResult<String> {
    let input = document(profile, "room", children)?.to_string();
    Ok(profile.create_editor(&input, "100").error().ok_or("createEditor over the limit")?.code())
}
fn execute(editor: &mut BreditorRichEditor, kind: &str, data: Value) -> (String, Option<String>) {
    let request =
        if data.is_null() { json!({"kind":kind}) } else { json!({"kind":kind,"data":data}) };
    let result = editor.execute(&editor.observe(), &request.to_string());
    (result.status(), result.error().map(|error| error.code()))
}
fn paste_flow(editor: &mut BreditorRichEditor, clipboard: &str) -> (String, Option<String>) {
    // Each paste allocates under a fresh namespace, so identities never collide across pastes.
    static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let prefix = format!("paste-{}", NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
    execute(
        editor,
        "pasteFlowClipboard",
        json!({"clipboardJson":clipboard,"position":{"parent":{"kind":"document"},"before":null},
            "allocation":{"prefix":prefix,"replica":"1","counter":"1","lamport":"2"}}),
    )
}
fn refused(outcome: (String, Option<String>), code: &str) {
    assert_eq!(outcome.0, "error");
    assert_eq!(outcome.1.as_deref(), Some(code));
}
fn text_leaves(total: usize) -> Vec<Value> {
    (0..total.div_ceil(LEAF))
        .map(|index| paragraph(&format!("p{index}"), &"x".repeat(LEAF.min(total - index * LEAF))))
        .collect()
}

#[test]
fn document_text_limit_is_typed_at_load_restore_and_paste() -> TestResult {
    let profile = profile()?;
    // One leaf at and over its own limit.
    create(&profile, vec![paragraph("p", &"x".repeat(LEAF))])?;
    assert_eq!(
        create_refusal(&profile, vec![paragraph("p", &"x".repeat(LEAF + 1))])?,
        DOCUMENT_LIMIT
    );
    // The whole document at and over its total text limit.
    let at = create(&profile, text_leaves(TOTAL_TEXT))?;
    let mut over = text_leaves(TOTAL_TEXT);
    over.push(paragraph("extra", "x"));
    assert_eq!(create_refusal(&profile, over)?, DOCUMENT_LIMIT);

    // Restore: the at-limit checkpoint restores; the same checkpoint one byte over is typed.
    let restores: [(String, Restore); 2] = [
        (read(at.checkpoint_json())?, BreditorRichProfile::restore_editor),
        (read(at.document_checkpoint_json())?, BreditorRichProfile::restore_document_editor),
    ];
    for (checkpoint, restore) in restores {
        restore(&profile, &checkpoint).take_editor().ok_or("restore at the limit")?;
        for over in [
            |children: &mut Vec<Value>| children.push(paragraph("extra", "x")),
            |children: &mut Vec<Value>| children[0] = paragraph("p0", &"x".repeat(LEAF + 1)),
        ] {
            let mut value: Value = serde_json::from_str(&checkpoint)?;
            let children = value["baseDocument"]["root"]["children"]
                .as_array_mut()
                .ok_or("base document children")?;
            over(children);
            assert_eq!(
                restore(&profile, &value.to_string()).error().ok_or("restore over")?.code(),
                DOCUMENT_LIMIT
            );
        }
    }

    // Post-paste admission: pasting one byte into a document one byte below the limit succeeds,
    // and the next byte is refused with the document code.
    let mut below = text_leaves(TOTAL_TEXT - 1);
    below.push(paragraph("anchor", ""));
    let mut editor = create(&profile, below)?;
    let one = clipboard(&profile, "flow", vec![paragraph("clip", "x")])?;
    assert_eq!(paste_flow(&mut editor, &one).0, "content");
    let before = read(editor.observe().document_json())?;
    refused(paste_flow(&mut editor, &one), DOCUMENT_LIMIT);
    assert_eq!(read(editor.observe().document_json())?, before);

    // Clipboard decode: the 1 MiB clipboard byte budget is a typed document refusal too.
    let mut small = create(&profile, vec![paragraph("p", "")])?;
    let big = clipboard(&profile, "flow", vec![paragraph("clip", &"x".repeat(LEAF))])?;
    // A command request above 1 MiB keeps its existing typed request-size code first.
    refused(paste_flow(&mut small, &big), "breditor_rich.command_limit");
    let observation = select_document(&mut small)?;
    assert_eq!(
        small
            .paste_document_clipboard(
                &observation,
                &json!({"clipboardJson":big,"prefix":"whole"}).to_string()
            )
            .error()
            .ok_or("document paste")?
            .code(),
        DOCUMENT_LIMIT
    );
    Ok(())
}

#[test]
fn typing_restores_enforce_the_text_leaf_limit_inside_the_checkpoint() -> TestResult {
    let profile = profile()?;
    let mut at = create(&profile, vec![paragraph("p", &"x".repeat(LEAF))])?;
    assert_eq!(read(at.enable_typing_history(&at.observe()))?, "true");
    let document = read(at.observe().document_json())?;
    let typing = read(at.checkpoint_json())?;
    select_document(&mut at)?;
    let document_typing = read(at.document_checkpoint_json())?;
    let entry_points: [(&str, String, Restore); 2] = [
        ("restoreTypingEditor", typing, BreditorRichProfile::restore_typing_editor),
        (
            "restoreDocumentTypingEditor",
            document_typing,
            BreditorRichProfile::restore_document_typing_editor,
        ),
    ];
    for (name, checkpoint, restore) in entry_points {
        let restored = restore(&profile, &checkpoint).take_editor().ok_or(name)?;
        assert_eq!(read(restored.observe().document_json())?, document, "{name}");

        // Change only the base text leaf. The complete typing envelope still fits its byte budget.
        let mut value: Value = serde_json::from_str(&checkpoint)?;
        let text = value
            .pointer_mut("/checkpoint/baseDocument/root/children/0/children/0/text")
            .ok_or("saved base text leaf")?;
        assert_eq!(text.as_str().map(str::len), Some(LEAF), "{name}");
        *text = Value::String("x".repeat(LEAF + 1));
        let oversized_leaf = value.to_string();
        assert!(oversized_leaf.len() < 16 * LEAF, "{name} checkpoint must fit the 16 MiB budget");

        let mut result = restore(&profile, &oversized_leaf);
        assert_eq!(result.error().ok_or(name)?.code(), DOCUMENT_LIMIT, "{name}");
        assert!(result.take_editor().is_none(), "{name}");
    }
    Ok(())
}

fn select_document(editor: &mut BreditorRichEditor) -> TestResult<BreditorRichObservation> {
    Ok(editor.select_document(&editor.observe()).take_observation().ok_or("document selection")?)
}

#[test]
fn table_limits_are_typed_at_load_restore_paste_and_insert() -> TestResult {
    let profile = profile()?;
    for (rows, columns) in [(256, 1), (1, 128), (40, 60)] {
        let editor = create(&profile, vec![table("t", rows, columns)])?;
        profile
            .restore_editor(&read(editor.checkpoint_json())?)
            .take_editor()
            .ok_or("restore at the table limit")?;
    }
    for (rows, columns) in [(257, 1), (1, 129)] {
        assert_eq!(create_refusal(&profile, vec![table("t", rows, columns)])?, TABLE_LIMIT);
    }
    // Every base cell carries at least four property values, so the 10,000-value document budget
    // refuses a table before its 4,096-cell ceiling can be reached; that refusal is typed too.
    assert_eq!(create_refusal(&profile, vec![table("t", 64, 64)])?, DOCUMENT_LIMIT);
    // Restore of an oversized table is typed as a table limit.
    let editor = create(&profile, vec![table("t", 256, 1)])?;
    let mut checkpoint: Value = serde_json::from_str(&read(editor.checkpoint_json())?)?;
    checkpoint["baseDocument"]["root"]["children"][0] = table("t", 257, 1);
    assert_eq!(
        profile.restore_editor(&checkpoint.to_string()).error().ok_or("restore")?.code(),
        TABLE_LIMIT
    );

    // Paste: a flow clipboard carrying a table at the limit pastes; one over is refused.
    for (rows, columns, admitted) in
        [(256, 1, true), (1, 128, true), (257, 1, false), (1, 129, false)]
    {
        let mut editor = create(&profile, vec![paragraph("p", "")])?;
        let flow = clipboard(&profile, "flow", vec![table("clip", rows, columns)])?;
        let outcome = paste_flow(&mut editor, &flow);
        if admitted {
            assert_eq!(outcome.0, "content", "{rows}x{columns}");
        } else {
            refused(outcome, TABLE_LIMIT);
        }
    }

    // Insert: a row into a 255-row table succeeds, then the 257th row is a typed refusal.
    let mut editor = create(&profile, vec![table("t", 255, 1)])?;
    let row = |index: usize| {
        json!({"table":"t","before":null,"row":{"block":format!("new-row-{index}"),"id":format!("new-r{index}"),
            "cells":[{"block":format!("new-cell-{index}"),"column":"t-c0","header":false,
                "body":[{"kind":"paragraph","block":format!("new-p-{index}"),"text":"","formatsJson":"[]"}]}]}})
    };
    assert_eq!(execute(&mut editor, "insertTableRow", row(0)).0, "content");
    refused(execute(&mut editor, "insertTableRow", row(1)), TABLE_LIMIT);
    // A non-limit failure (a reused row identity) keeps its generic code.
    let mut reused = row(2);
    reused["row"]["id"] = json!("t-r0");
    refused(execute(&mut editor, "insertTableRow", reused), "breditor_rich.command_rejected");
    Ok(())
}

const MERGE_RECORD_LIMIT: usize = 256;

fn merge_budget_id(index: usize) -> String {
    format!("merge-{index:03}")
}

fn merge_budget_data(index: usize) -> Value {
    json!({"merge":merge_budget_id(index),"replica":"1",
        "counter":index.to_string(),"lamport":(index + 1).to_string()})
}

fn select_merge_budget_cells(editor: &mut BreditorRichEditor) {
    let selection = json!({"kind":"setSelection","selection":{"kind":"grid",
        "anchor":{"table":"t","row":"t-r0","column":"t-c0"},
        "focus":{"table":"t","row":"t-r0","column":"t-c1"}}});
    let result = editor.execute(&editor.observe(), &selection.to_string());
    assert_eq!(result.status(), "selection");
    assert!(result.error().is_none());
}

fn first_table(document: &str) -> TestResult<Value> {
    let mut document: Value = serde_json::from_str(document)?;
    Ok(document["root"]["children"][0].take())
}

#[test]
fn table_merge_record_limit_preserves_the_selected_cut_and_history() -> TestResult {
    let profile = profile()?;
    let mut seed = table("t", 1, 2);
    let cells = seed["children"][0]["children"].as_array_mut().ok_or("two-cell table")?;
    cells[0]["children"][0] = paragraph("t-p-0-0", "Left");
    cells[1]["children"][0] = paragraph("t-p-0-1", "Right");
    let split = json!({"cell":{"table":"t","row":"t-r0","column":"t-c0"}});
    let mut source = create(&profile, vec![seed])?;
    select_merge_budget_cells(&mut source);
    assert_eq!(execute(&mut source, "mergeTableCells", merge_budget_data(0)).0, "content");
    assert_eq!(execute(&mut source, "splitTableCell", split.clone()).0, "content");

    // Seed the saved result of repeated merge/split operations from one native record.
    let mut seed = first_table(&read(source.observe().document_json())?)?;
    assert_eq!(seed["properties"]["breditor/retracted-merges"], json!([merge_budget_id(0)]));
    let template = seed["properties"]["breditor/merges"][0].clone();
    let record = |index: usize| {
        let mut record = template.clone();
        record["id"] = json!(merge_budget_id(index));
        record["counter"] = json!(index.to_string());
        record["lamport"] = json!((index + 1).to_string());
        record
    };
    seed["properties"]["breditor/merges"] =
        Value::Array((0..MERGE_RECORD_LIMIT - 1).map(&record).collect());
    seed["properties"]["breditor/retracted-merges"] = Value::Array(
        (0..MERGE_RECORD_LIMIT - 1).map(|index| json!(merge_budget_id(index))).collect(),
    );
    let mut editor = create(&profile, vec![seed])?;
    select_merge_budget_cells(&mut editor);
    let before = read(editor.observe().document_json())?;
    assert_eq!(
        execute(&mut editor, "mergeTableCells", merge_budget_data(MERGE_RECORD_LIMIT - 1)).0,
        "content"
    );
    let at = read(editor.observe().document_json())?;
    let at_table = first_table(&at)?;
    assert_eq!(
        at_table["properties"]["breditor/merges"].as_array().ok_or("merge records")?.len(),
        MERGE_RECORD_LIMIT
    );
    let view: Value = serde_json::from_str(&read(editor.observe().view_json())?)?;
    assert_eq!(view["tables"][0]["cells"][0]["columnSpan"], 2);
    let checkpoint = read(editor.checkpoint_json())?;
    refused(
        execute(&mut editor, "mergeTableCells", merge_budget_data(MERGE_RECORD_LIMIT)),
        TABLE_LIMIT,
    );
    assert_eq!(read(editor.checkpoint_json())?, checkpoint);

    let mut restored =
        profile.restore_editor(&checkpoint).take_editor().ok_or("restore at merge limit")?;
    assert_eq!(read(restored.checkpoint_json())?, checkpoint);
    assert_eq!(execute(&mut restored, "undo", Value::Null).0, "undo");
    assert_eq!(read(restored.observe().document_json())?, before);
    assert_eq!(execute(&mut restored, "redo", Value::Null).0, "redo");
    assert_eq!(read(restored.observe().document_json())?, at);

    let mut over = at_table;
    over["properties"]["breditor/merges"]
        .as_array_mut()
        .ok_or("merge records")?
        .push(record(MERGE_RECORD_LIMIT));
    over["properties"]["breditor/retracted-merges"]
        .as_array_mut()
        .ok_or("retractions")?
        .push(json!(merge_budget_id(MERGE_RECORD_LIMIT - 1)));
    assert_eq!(create_refusal(&profile, vec![over])?, TABLE_LIMIT);

    assert_eq!(execute(&mut restored, "splitTableCell", split).0, "content");
    let split_table = first_table(&read(restored.observe().document_json())?)?;
    assert_eq!(
        split_table["properties"]["breditor/retracted-merges"]
            .as_array()
            .ok_or("retractions")?
            .len(),
        MERGE_RECORD_LIMIT
    );
    Ok(())
}

fn images(count: usize) -> Vec<Value> {
    let mut children: Vec<_> = (0..count).map(image).collect();
    children.push(paragraph("p", ""));
    children
}
fn insert_image(editor: &mut BreditorRichEditor, index: usize) -> (String, Option<String>) {
    execute(
        editor,
        "insertImage",
        json!({"position":{"parent":{"kind":"document"},"before":null},
            "image":{"block":format!("new-image-block-{index}"),"image":format!("new-image-{index}"),
                "asset":"asset","generation":"generation","alt":{"kind":"decorative"},"size":null,"caption":null}}),
    )
}

#[test]
fn image_count_is_enforced_on_growth_only() -> TestResult {
    let profile = profile()?;
    // Insert: the 1024th image is admitted, the 1025th is refused and nothing is published.
    let mut editor = create(&profile, images(1023))?;
    assert_eq!(insert_image(&mut editor, 0).0, "content");
    let before = read(editor.checkpoint_json())?;
    refused(insert_image(&mut editor, 1), IMAGE_LIMIT);
    assert_eq!(read(editor.checkpoint_json())?, before);

    // Paste: a flow clipboard reaching exactly 1024 pastes; one more image is refused.
    let mut editor = create(&profile, images(1022))?;
    let two = clipboard(&profile, "flow", vec![image(9001), image(9002)])?;
    assert_eq!(paste_flow(&mut editor, &two).0, "content");
    let one = clipboard(&profile, "flow", vec![image(9003)])?;
    refused(paste_flow(&mut editor, &one), IMAGE_LIMIT);
    // Undo and redo restore earlier content and are never refused for image count.
    assert_eq!(execute(&mut editor, "undo", Value::Null).0, "undo");
    assert_eq!(execute(&mut editor, "redo", Value::Null).0, "redo");

    // A saved document above the limit (no cap existed before) still loads, restores and edits,
    // but cannot add images.
    let mut legacy = create(&profile, images(1025))?;
    let restored =
        profile.restore_editor(&read(legacy.checkpoint_json())?).take_editor().ok_or("restore")?;
    assert_eq!(read(restored.observe().document_json())?, read(legacy.observe().document_json())?);
    refused(insert_image(&mut legacy, 0), IMAGE_LIMIT);
    refused(paste_flow(&mut legacy, &one), IMAGE_LIMIT);
    // Non-image growth and image removal stay available.
    assert_eq!(
        paste_flow(&mut legacy, &clipboard(&profile, "flow", vec![paragraph("c", "x")])?).0,
        "content"
    );
    assert_eq!(
        execute(&mut legacy, "deleteImage", json!({"image":"image-0","replacement":null})).0,
        "content"
    );
    // Undo re-adds the deleted image (back to 1025) without a refusal.
    assert_eq!(execute(&mut legacy, "undo", Value::Null).0, "undo");
    Ok(())
}

#[test]
fn non_limit_failures_keep_their_existing_codes() -> TestResult {
    let profile = profile()?;
    let code = |mut result: BreditorRichEditorResult| {
        let error = result.error().map(|error| error.code());
        assert!(result.take_editor().is_none());
        error
    };
    assert_eq!(
        code(profile.create_editor("not JSON", "100")).as_deref(),
        Some("breditor_rich.document_rejected")
    );
    assert_eq!(
        code(profile.restore_editor("not JSON")).as_deref(),
        Some("breditor_rich.checkpoint_rejected")
    );
    assert_eq!(
        code(profile.restore_typing_editor("not JSON")).as_deref(),
        Some("breditor_rich.checkpoint_rejected")
    );
    assert_eq!(
        code(profile.restore_document_editor("not JSON")).as_deref(),
        Some("breditor_rich.document_checkpoint_restore")
    );
    assert_eq!(
        code(profile.restore_document_typing_editor("not JSON")).as_deref(),
        Some("breditor_rich.document_typing_checkpoint_restore")
    );
    let mut editor = create(&profile, vec![paragraph("p", "")])?;
    refused(paste_flow(&mut editor, "not JSON"), "breditor_rich.command_rejected");
    let observation = select_document(&mut editor)?;
    assert_eq!(
        editor
            .paste_document_clipboard(
                &observation,
                &json!({"clipboardJson":"not JSON","prefix":"whole"}).to_string()
            )
            .error()
            .ok_or("paste")?
            .code(),
        "breditor_rich.document_clipboard_admission"
    );
    Ok(())
}

#[test]
fn many_ordinary_validation_errors_are_not_reported_as_a_limit() -> TestResult {
    let profile = profile()?;
    // Over 1,024 ordinary issues adds a synthetic issue-count marker to the report; that marks a
    // malformed document, not a supported limit, so the generic load code must stay.
    let children = (0..1_100)
        .map(|index| {
            element(
                "paragraph",
                json!({"breditor/block-id":format!("p{index}"),"example/unknown":true}),
                vec![],
            )
        })
        .collect();
    assert_eq!(create_refusal(&profile, children)?, "breditor_rich.document_rejected");
    Ok(())
}

#[test]
fn paste_flow_at_text_reports_a_document_limit_after_admission() -> TestResult {
    let profile = profile()?;
    // Exactly at the total text limit, with a caret inside the last paragraph.
    let mut at = text_leaves(TOTAL_TEXT - 2);
    at.push(paragraph("anchor", "ab"));
    let mut editor = create(&profile, at)?;
    let caret = json!({"block":"anchor","offset":"1","affinity":"after"});
    let request =
        json!({"kind":"setSelection","selection":{"kind":"text","anchor":caret,"focus":caret}});
    let result = editor.execute(&editor.observe(), &request.to_string());
    assert_eq!(result.status(), "selection");
    let one = clipboard(&profile, "flow", vec![paragraph("clip", "xx")])?;
    let before = read(editor.observe().document_json())?;
    refused(
        execute(
            &mut editor,
            "pasteFlowAtText",
            json!({"clipboardJson":one,"allocation":{"prefix":"at-caret","replica":"1","counter":"1","lamport":"2"},
                "right":"paste-right"}),
        ),
        DOCUMENT_LIMIT,
    );
    assert_eq!(read(editor.observe().document_json())?, before);
    Ok(())
}

/// The supported 16 MiB encoded Document V2 limit (`DocumentLimits::default().max_json_bytes`).
const ENCODED: usize = 16 * LEAF;

/// Seven 1 MiB leaves of escaped quotes (two encoded bytes each) and a shorter eighth leaf bring
/// the encoded document to exactly 16 MiB while its text stays under the 8 MiB text limit. The
/// returned `anchor` paragraph holds that many plain letters, so typing there adds one byte each.
fn at_encoded_limit(profile: &BreditorRichProfile) -> TestResult<(Vec<Value>, usize)> {
    let children = |last: usize, letters: usize| -> Vec<Value> {
        let mut children: Vec<Value> = (0..8)
            .map(|index| {
                paragraph(&format!("q{index}"), &"\"".repeat(if index == 7 { last } else { LEAF }))
            })
            .collect();
        children.push(paragraph("anchor", &"a".repeat(letters)));
        children
    };
    let probe = document(profile, "room", children(1, 2))?.to_string().len();
    let remaining = ENCODED.checked_sub(probe).ok_or("probe above the limit")?;
    let letters = 2 + remaining % 2;
    let fitted = children(1 + remaining / 2, letters);
    assert_eq!(document(profile, "room", fitted.clone())?.to_string().len(), ENCODED);
    Ok((fitted, letters))
}

#[test]
fn encoded_document_limit_refuses_growth_at_commit_and_keeps_the_editor_usable() -> TestResult {
    let profile = profile()?;
    let (children, letters) = at_encoded_limit(&profile)?;
    let mut editor = create(&profile, children)?;
    let at = read(editor.observe().document_json())?;
    assert_eq!(at.len(), ENCODED);
    let point =
        |offset: usize| json!({"block":"anchor","offset":offset.to_string(),"affinity":"after"});
    let select = |editor: &mut BreditorRichEditor, anchor: usize, focus: usize| {
        let request = json!({"kind":"setSelection",
            "selection":{"kind":"text","anchor":point(anchor),"focus":point(focus)}});
        editor.execute(&editor.observe(), &request.to_string()).status()
    };
    let type_text = |editor: &mut BreditorRichEditor, text: &str| {
        let request = json!({"kind":"insertPlainText","text":text});
        let result = editor.execute(&editor.observe(), &request.to_string());
        (result.status(), result.error().map(|error| error.code()))
    };
    let view = |editor: &BreditorRichEditor| -> TestResult<Value> {
        Ok(serde_json::from_str(&read(editor.observe().view_json())?)?)
    };
    assert_eq!(view(&editor)?["documentJson"].as_str().map(str::len), Some(ENCODED));
    assert_eq!(select(&mut editor, letters, letters), "selection");

    // A letter, an escaped quote and a one-paragraph paste are each refused, and nothing changes.
    let clip = clipboard(&profile, "flow", vec![paragraph("clip", "x")])?;
    for outcome in
        [type_text(&mut editor, "x"), type_text(&mut editor, "\""), paste_flow(&mut editor, &clip)]
    {
        refused(outcome, DOCUMENT_LIMIT);
        assert_eq!(read(editor.observe().document_json())?, at);
        assert_eq!(view(&editor)?["undoDepth"], 0);
    }

    // Two letters replaced by one is one byte below; one more letter reaches exactly the limit.
    assert_eq!(select(&mut editor, 0, 2), "selection");
    assert_eq!(type_text(&mut editor, "b").0, "content");
    assert_eq!(read(editor.observe().document_json())?.len(), ENCODED - 1);
    assert_eq!(type_text(&mut editor, "c").0, "content");
    let exact = read(editor.observe().document_json())?;
    assert_eq!(exact.len(), ENCODED);
    refused(type_text(&mut editor, "d"), DOCUMENT_LIMIT);

    // Undo, Redo, the view and a reopen of the saved document all work afterwards.
    assert_eq!(execute(&mut editor, "undo", Value::Null).0, "undo");
    assert_eq!(read(editor.observe().document_json())?.len(), ENCODED - 1);
    assert_eq!(execute(&mut editor, "redo", Value::Null).0, "redo");
    assert_eq!(read(editor.observe().document_json())?, exact);
    assert_eq!(view(&editor)?["undoDepth"], 2);
    let reopened = profile.create_editor(&exact, "100").take_editor().ok_or("reopen")?;
    assert_eq!(read(reopened.observe().document_json())?, exact);
    Ok(())
}

/// Rich language 2, which adds blockquotes that can nest a paragraph to any depth.
fn blockquote_profile() -> TestResult<BreditorRichProfile> {
    let bootstrap = json!({"format":"breditor/profile-bootstrap","formatVersion":7,
        "schema":{"name":"example/rich-depth","version":1},"extensions":[]});
    Ok(BreditorRichProfile::from_structural_bootstrap_json_v2(&bootstrap.to_string())
        .take_profile()
        .ok_or("language 2 profile")?)
}

/// A paragraph whose text leaf is at node depth `depth` (the root is depth 0), wrapped in
/// `depth - 2` blockquotes. Its text is formatted, so the deepest JSON nesting in the document
/// is the format's property object below that leaf.
fn text_at_depth(depth: usize) -> Value {
    let mut value = paragraph("deep", "deep words");
    value["children"][0]["formats"] = json!([{"type":"breditor/strong","properties":{}}]);
    for level in (1..=depth - 2).rev() {
        value = element(
            "blockquote",
            json!({"breditor/block-id":format!("quote-{level}")}),
            vec![value],
        );
    }
    value
}

/// A test-side parse of JSON nested deeper than `serde_json`'s default 128-level guard.
fn deep_value(json: &str) -> TestResult<Value> {
    use serde::Deserialize as _;
    let mut deserializer = serde_json::Deserializer::from_str(json);
    deserializer.disable_recursion_limit();
    Ok(Value::deserialize(&mut deserializer)?)
}

#[test]
fn node_depth_64_round_trips_through_document_json_and_65_is_a_typed_limit() -> TestResult {
    let profile = blockquote_profile()?;
    for depth in [62, 63, 64] {
        let editor = create(&profile, vec![text_at_depth(depth)])?;
        let saved = read(editor.observe().document_json())?;
        let reopened =
            profile.create_editor(&saved, "100").take_editor().ok_or(format!("reopen {depth}"))?;
        assert_eq!(read(reopened.observe().document_json())?, saved, "depth {depth}");
        // Both checkpoint forms of the deepest document restore exactly too.
        let restored = profile
            .restore_editor(&read(editor.checkpoint_json())?)
            .take_editor()
            .ok_or(format!("restore {depth}"))?;
        assert_eq!(read(restored.observe().document_json())?, saved, "depth {depth}");
    }
    // One past the limit is admitted by the preflight and refused by validation; two past is
    // refused by the preflight itself. Both are the typed document limit, never a schema error.
    for depth in [65, 66, 200] {
        assert_eq!(
            create_refusal(&profile, vec![text_at_depth(depth)])?,
            DOCUMENT_LIMIT,
            "{depth}"
        );
    }
    let editor = create(&profile, vec![text_at_depth(64)])?;
    let mut checkpoint = deep_value(&read(editor.checkpoint_json())?)?;
    checkpoint["baseDocument"]["root"]["children"][0] = text_at_depth(65);
    assert_eq!(
        profile.restore_editor(&checkpoint.to_string()).error().ok_or("restore 65")?.code(),
        DOCUMENT_LIMIT
    );
    Ok(())
}

/// The supported 2 MiB `pasteDocumentClipboard`/`replaceDocumentClipboard` request limit.
const REQUEST: usize = 2 * LEAF;

/// A whole-document request of exactly `target` bytes: a small clipboard and trailing JSON space.
fn padded_request(clipboard: &str, prefix: &str, target: usize) -> TestResult<String> {
    let mut request = json!({"clipboardJson":clipboard,"prefix":prefix}).to_string();
    let padding = target.checked_sub(request.len()).ok_or("request longer than its target")?;
    request.push_str(&" ".repeat(padding));
    assert_eq!(request.len(), target);
    Ok(request)
}

/// A request of exactly `target` bytes whose clipboard carries escaped backslashes: each one is two
/// clipboard bytes and four request bytes, so a 2 MiB request carries just over a 1 MiB clipboard.
fn escaped_request(profile: &BreditorRichProfile, target: usize) -> TestResult<String> {
    let with = |plain: usize, escaped: usize| -> TestResult<String> {
        let text = format!("{}{}", "P".repeat(plain), "\\".repeat(escaped));
        let clip = clipboard(profile, "flow", vec![paragraph("clip", &text)])?;
        Ok(json!({"clipboardJson":clip,"prefix":"escaped"}).to_string())
    };
    // An empty paragraph has no text child, so measure the overhead around one plain byte.
    let overhead = with(1, 0)?.len() - 1;
    let escaped = (target - overhead) / 4;
    let request = with(target - overhead - 4 * escaped, escaped)?;
    assert_eq!(request.len(), target);
    Ok(request)
}

#[test]
fn document_clipboard_request_limit_is_two_mib_for_paste_and_replace() -> TestResult {
    let profile = profile()?;
    let clip = clipboard(&profile, "flow", vec![paragraph("clip", "x")])?;
    for replace in [false, true] {
        let run = |editor: &mut BreditorRichEditor, input: &str| -> TestResult<_> {
            let observation = select_document(editor)?;
            let result = if replace {
                editor.replace_document_clipboard(&observation, input)
            } else {
                editor.paste_document_clipboard(&observation, input)
            };
            Ok((result.status(), result.error().map(|error| error.code())))
        };
        // Exactly 2 MiB is admitted by the request budget and, with a small clipboard, pastes.
        let mut editor = create(&profile, vec![paragraph("p", "")])?;
        let at = padded_request(&clip, "at", REQUEST)?;
        assert_eq!(run(&mut editor, &at)?, ("content".to_owned(), None));
        // One byte more is refused by the request budget before parsing, leaving the document.
        let mut editor = create(&profile, vec![paragraph("p", "")])?;
        let before = read(editor.observe().document_json())?;
        let over = padded_request(&clip, "over", REQUEST + 1)?;
        refused(run(&mut editor, &over)?, "breditor_rich.document_clipboard_request_budget");
        assert_eq!(read(editor.observe().document_json())?, before);
        // A 2 MiB request filled with escaped text carries a clipboard over 1 MiB, which the
        // clipboard limit refuses: no admissible clipboard needs a larger request.
        let escaped = escaped_request(&profile, REQUEST)?;
        refused(run(&mut editor, &escaped)?, DOCUMENT_LIMIT);
        assert_eq!(read(editor.observe().document_json())?, before);
    }
    Ok(())
}

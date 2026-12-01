//! Concurrent unwrap versus blocks a peer creates inside the wrapper, for quotes, lists,
//! task lists and sections, plus exact replay of journals written before the unwrap marker.
//! See `docs/BLOCK_CONTRACTS.md` ("Shared conflict policy" and "Concurrent unwrap
//! compatibility").
use breditor_collaboration::{
    anchor::Affinity,
    rich_replica::{
        Command, RichReplica, SharedRichProfile,
        actions::{
            DeleteBlock, DeleteHorizontalRule, InsertBlocks, InsertHorizontalRule, InsertPageBreak,
            InsertText, PasteBlocks, SplitListItem, SplitTaskItem, SplitTextBlock,
            UnwrapBlockquote, UnwrapDetails, UnwrapList, UnwrapTaskList,
        },
        selection::{Selection, TextPoint},
    },
};
use breditor_core::{
    document::{FormatSet, TextFragment, TextRun},
    rich_content::BlockId,
};
use serde_json::{Value, json};
type Result<T = ()> = std::result::Result<T, Box<dyn std::error::Error>>;

const SCHEMA: &str = "example/shared-concurrent-unwrap";
fn el(kind: &str, id: &str, children: Vec<Value>) -> Value {
    let mut node = json!({"kind":"element","type":format!("breditor/{kind}"),"entityId":null,"properties":{"breditor/block-id":id}});
    node["children"] = Value::Array(children);
    node
}
fn para(id: &str, text: &str) -> Value {
    el("paragraph", id, vec![json!({"kind":"text","text":text,"formats":[]})])
}
fn task(id: &str, head: &str, text: &str) -> Value {
    let mut node = el("task-item", id, vec![para(head, text)]);
    node["properties"]["breditor/checked"] = json!(false);
    node
}
fn section(id: &str, body: Vec<Value>) -> Value {
    let mut children = vec![el(
        "details-summary",
        &format!("{id}-sum"),
        vec![json!({"kind":"text","text":"More","formats":[]})],
    )];
    children.extend(body);
    let mut node = el("details", id, children);
    node["properties"]["breditor/details-open"] = json!(true);
    node
}
fn profile() -> Result<SharedRichProfile> {
    Ok(SharedRichProfile::from_standard_configuration_json_v4(
        &json!({"format":"breditor/shared-rich-profile","formatVersion":4,"schema":{"name":SCHEMA,"version":1},"extensions":[]}).to_string(),
    )?)
}
/// Writer 101 creates the room; 202 and the observer 303 join from its genesis.
fn room(children: Vec<Value>) -> Result<(SharedRichProfile, Vec<RichReplica>)> {
    let profile = profile()?;
    let mut root = el("document", "unused", children);
    root["properties"] = json!({"breditor/document-id":"room"});
    let source = json!({"format":"breditor/document","formatVersion":2,"schema":{"name":SCHEMA,"version":1},"schemaFingerprint":profile.schema().fingerprint().to_string(),"root":root});
    let creator = profile.create(&source.to_string(), "101".into())?;
    let genesis = creator.update_frame()?;
    let mut replicas = vec![creator];
    for writer in ["202", "303"] {
        replicas.push(profile.join_frame("room".into(), writer.into(), &genesis)?);
    }
    Ok((profile, replicas))
}
fn ast(owner: &RichReplica) -> Result<Value> {
    Ok(serde_json::from_str::<Value>(owner.document_json())?["root"].clone())
}
fn find<'a>(node: &'a Value, id: &str) -> Option<&'a Value> {
    if node.pointer("/properties/breditor~1block-id").and_then(Value::as_str) == Some(id) {
        return Some(node);
    }
    node.get("children")?.as_array()?.iter().find_map(|child| find(child, id))
}
fn ids(node: &Value) -> Vec<String> {
    node["children"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|child| child.pointer("/properties/breditor~1block-id")?.as_str())
        .map(str::to_owned)
        .collect()
}
fn text(owner: &RichReplica, id: &str) -> Result<String> {
    Ok(find(&ast(owner)?, id).ok_or_else(|| format!("missing {id}"))?["children"]
        .as_array()
        .ok_or("runs")?
        .iter()
        .filter_map(|run| run["text"].as_str())
        .collect())
}
fn split(block: &str, offset: u32, right: &str) -> Command {
    Command::SplitTextBlock(SplitTextBlock {
        block: block.into(),
        offset,
        right: right.into(),
        right_heading: None,
    })
}
fn apply(owner: &mut RichReplica, commands: Vec<Command>) -> Result {
    assert!(owner.apply(commands)?);
    Ok(())
}
/// Full exchange among all replicas, then identical projections everywhere.
fn converge(replicas: &mut [RichReplica]) -> Result {
    for _ in 0..2 {
        for i in 0..replicas.len() {
            let frame = replicas[i].update_frame()?;
            for (j, other) in replicas.iter_mut().enumerate() {
                if i != j {
                    other.receive_frame(&frame)?;
                }
            }
        }
    }
    for other in replicas.iter() {
        assert_eq!(other.document_json(), replicas[0].document_json());
    }
    Ok(())
}
/// A restored checkpoint projects the same document and replays every Undo/Redo identically.
fn replay(profile: &SharedRichProfile, owner: &mut RichReplica) -> Result {
    let checkpoint = owner.checkpoint()?;
    let mut restored = profile.restore("room", &checkpoint)?;
    assert_eq!(restored.document_json(), owner.document_json());
    assert_eq!(restored.checkpoint()?, checkpoint);
    let steps = owner.undo_count() + 1;
    for redo in [false, true] {
        for _ in 0..steps {
            let live = if redo { owner.redo()? } else { owner.undo()? };
            assert_eq!(live, if redo { restored.redo()? } else { restored.undo()? });
            assert_eq!(owner.checkpoint()?, restored.checkpoint()?);
            assert_eq!(owner.document_json(), restored.document_json());
        }
    }
    Ok(())
}

struct Race {
    children: Vec<Value>,
    wrapper: &'static str,
    unwrap: Command,
    peer: Vec<Command>,
    lifted: &'static [&'static str],
    /// The wrapper's direct children once the unwrap is undone.
    restored: &'static [&'static str],
    texts: &'static [(&'static str, &'static str)],
}

/// Writer 101 unwraps while 202 creates blocks inside. The observer 303 receives the two
/// groups one at a time in both orders. Every replica converges on the lifted blocks; the
/// unwrapper's Undo restores the wrapper with the peer's blocks inside, and Redo lifts them.
fn check(race: impl Fn() -> Race) -> Result {
    for reversed in [false, true] {
        let race = race();
        let (profile, mut r) = room(race.children)?;
        apply(&mut r[0], vec![race.unwrap])?;
        apply(&mut r[1], race.peer)?;
        for index in if reversed { [1, 0] } else { [0, 1] } {
            let frame = r[index].update_frame()?;
            r[2].receive_frame(&frame)?;
        }
        let observed = r[2].document_json().to_owned();
        converge(&mut r)?;
        assert_eq!(r[0].document_json(), observed, "observer order reversed: {reversed}");
        let root = ast(&r[0])?;
        assert!(find(&root, race.wrapper).is_none());
        assert_eq!(ids(&root), race.lifted, "observer order reversed: {reversed}");
        for (block, expected) in race.texts {
            assert_eq!(text(&r[0], block)?, *expected);
        }
        for owner in &mut r {
            replay(&profile, owner)?;
        }
        assert!(r[0].undo()?);
        converge(&mut r)?;
        let root = ast(&r[0])?;
        assert_eq!(ids(find(&root, race.wrapper).ok_or("restored wrapper")?), race.restored);
        assert!(r[0].redo()?);
        converge(&mut r)?;
        assert_eq!(ids(&ast(&r[0])?), race.lifted);
        for owner in &mut r {
            replay(&profile, owner)?;
        }
    }
    Ok(())
}

#[test]
fn concurrent_quote_unwrap_lifts_peer_births() -> Result {
    check(|| Race {
        children: vec![
            para("before", "B"),
            el("blockquote", "quote", vec![para("q1", "One"), para("q2", "Two")]),
            para("after", "A"),
        ],
        wrapper: "quote",
        unwrap: Command::UnwrapBlockquote(UnwrapBlockquote { wrapper: "quote".into() }),
        peer: vec![split("q1", 1, "q1b"), split("q2", 1, "q3")],
        lifted: &["before", "q1", "q1b", "q2", "q3", "after"],
        restored: &["q1", "q1b", "q2", "q3"],
        texts: &[("q1b", "ne"), ("q3", "wo")],
    })
}

#[test]
fn concurrent_list_unwrap_lifts_a_peer_item_split_through_the_item_layer() -> Result {
    let item = |id: &str, head: &str, text: &str| el("list-item", id, vec![para(head, text)]);
    check(|| Race {
        children: vec![
            para("before", "B"),
            el("bullet-list", "list", vec![item("li1", "l1", "One"), item("li2", "l2", "Two")]),
            para("after", "A"),
        ],
        wrapper: "list",
        unwrap: Command::UnwrapList(UnwrapList { container: "list".into() }),
        peer: vec![
            // Enter in an item: a fresh item with a fresh paragraph inside the list.
            Command::SplitListItem(SplitListItem {
                block: "l1".into(),
                offset: 1,
                new_item: "li1b".into(),
                right: "l1b".into(),
                right_heading: None,
            }),
            // A paragraph split inside an existing item.
            split("l2", 1, "l3"),
        ],
        lifted: &["before", "l1", "l1b", "l2", "l3", "after"],
        restored: &["li1", "li1b", "li2"],
        texts: &[("l1", "O"), ("l1b", "ne"), ("l2", "T"), ("l3", "wo")],
    })
}

#[test]
fn concurrent_task_list_unwrap_lifts_a_peer_task_split() -> Result {
    check(|| Race {
        children: vec![
            para("before", "B"),
            el("task-list", "tasks", vec![task("t1", "tp1", "One"), task("t2", "tp2", "Two")]),
            para("after", "A"),
        ],
        wrapper: "tasks",
        unwrap: Command::UnwrapTaskList(UnwrapTaskList { container: "tasks".into() }),
        peer: vec![
            Command::SplitTaskItem(SplitTaskItem {
                block: "tp2".into(),
                offset: 1,
                new_item: "t3".into(),
                right: "tp3".into(),
                right_heading: None,
            }),
            split("tp1", 1, "tp1b"),
        ],
        lifted: &["before", "tp1", "tp1b", "tp2", "tp3", "after"],
        restored: &["t1", "t2", "t3"],
        texts: &[("tp1b", "ne"), ("tp2", "T"), ("tp3", "wo")],
    })
}

#[test]
fn concurrent_section_unwrap_lifts_peer_births_after_the_summary() -> Result {
    check(|| Race {
        children: vec![
            para("before", "B"),
            section("sec", vec![para("b1", "One"), para("b2", "Two")]),
            para("after", "A"),
        ],
        wrapper: "sec",
        unwrap: Command::UnwrapDetails(UnwrapDetails { wrapper: "sec".into() }),
        peer: vec![
            split("b2", 1, "b3"),
            Command::InsertText(InsertText { block: "b1".into(), offset: 3, text: "!".into() }),
        ],
        lifted: &["before", "sec-sum", "b1", "b2", "b3", "after"],
        restored: &["sec-sum", "b1", "b2", "b3"],
        texts: &[("sec-sum", "More"), ("b1", "One!"), ("b3", "wo")],
    })
}

#[test]
fn only_new_unwrap_entries_record_the_lowering_revision() -> Result {
    let (_, mut r) =
        room(vec![el("blockquote", "quote", vec![para("q1", "One")]), para("after", "A")])?;
    apply(
        &mut r[0],
        vec![Command::InsertText(InsertText { block: "q1".into(), offset: 0, text: ">".into() })],
    )?;
    apply(
        &mut r[0],
        vec![Command::UnwrapBlockquote(UnwrapBlockquote { wrapper: "quote".into() })],
    )?;
    let journal: Value = serde_json::from_str(&r[0].checkpoint()?)?;
    let entries = journal["entries"].as_array().ok_or("entries")?;
    assert_eq!(entries.len(), 2);
    assert!(entries[0].get("lowering").is_none());
    assert_eq!(entries[1]["lowering"], 1);
    // A general-range entry planned without any unwrapped wrapper stays unchanged.
    let b = &mut r[1];
    b.enable_general_ranges_guarded(&b.observe()?)?;
    let point = |offset| TextPoint { block: "after".into(), offset, affinity: Affinity::After };
    b.set_selection(Some(&Selection::TextRange { anchor: point(0), focus: point(1) }))?;
    let inserted: TextFragment =
        TextRun::try_new("Z", FormatSet::try_from_formats(vec![])?)?.into();
    assert!(b.replace_general_selection_text_guarded(&b.observe()?, &inserted, &[])?);
    let journal: Value = serde_json::from_str(&b.general_checkpoint()?)?;
    let entries = journal["entries"].as_array().ok_or("entries")?;
    let entry = entries.last().ok_or("general entry")?;
    assert_eq!(entry["kind"], "general_range_v1");
    assert!(entry.get("lowering").is_none());
    Ok(())
}

// ---------------------------------------------------------------------------
// Nested wrappers unwrapped at two levels by different writers
// ---------------------------------------------------------------------------

/// A unwraps the outer wrapper, B the inner one, and C splits paragraphs at both levels.
/// Every split-off block follows its source in every delivery order.
fn nested(children: &[Value], unwraps: &[Command; 2], splits: &[Command]) -> Result<Vec<String>> {
    let mut orders = vec![];
    for reversed in [false, true] {
        let (profile, mut r) = room(children.to_vec())?;
        let [outer, inner] = unwraps.clone();
        apply(&mut r[0], vec![outer])?;
        apply(&mut r[1], vec![inner])?;
        apply(&mut r[2], splits.to_vec())?;
        let frames = [r[0].update_frame()?, r[1].update_frame()?, r[2].update_frame()?];
        let mut observer = profile.join_frame("room".into(), "404".into(), &frames[0])?;
        for index in if reversed { [2, 1, 0] } else { [0, 1, 2] } {
            observer.receive_frame(&frames[index])?;
        }
        converge(&mut r)?;
        assert_eq!(observer.document_json(), r[0].document_json());
        orders.push(ids(&ast(&r[0])?));
        for owner in &mut r {
            replay(&profile, owner)?;
        }
    }
    assert_eq!(orders[0], orders[1]);
    Ok(orders.remove(0))
}

#[test]
fn nested_quote_unwraps_by_different_writers_keep_split_blocks_after_their_sources() -> Result {
    let order = nested(
        &[
            para("before", "B"),
            el(
                "blockquote",
                "outer",
                vec![
                    para("p1", "One"),
                    el("blockquote", "inner", vec![para("p2", "Two"), para("p3", "Three")]),
                    para("p4", "Four"),
                ],
            ),
            para("after", "A"),
        ],
        &[
            Command::UnwrapBlockquote(UnwrapBlockquote { wrapper: "outer".into() }),
            Command::UnwrapBlockquote(UnwrapBlockquote { wrapper: "inner".into() }),
        ],
        &[split("p2", 1, "p2b"), split("p1", 1, "p1b"), split("p3", 1, "p3b")],
    )?;
    assert_eq!(order, ["before", "p1", "p1b", "p2", "p2b", "p3", "p3b", "p4", "after"]);
    Ok(())
}

#[test]
fn nested_list_unwraps_by_different_writers_keep_a_split_item_after_its_source() -> Result {
    let item = |id: &str, head: &str, text: &str, more: Vec<Value>| {
        let mut children = vec![para(head, text)];
        children.extend(more);
        el("list-item", id, children)
    };
    let inner = el(
        "bullet-list",
        "inner",
        vec![item("i1", "ip1", "Alpha", vec![]), item("i2", "ip2", "Beta", vec![])],
    );
    let order = nested(
        &[
            para("before", "B"),
            el(
                "bullet-list",
                "outer",
                vec![item("o1", "op1", "One", vec![inner]), item("o2", "op2", "Two", vec![])],
            ),
            para("after", "A"),
        ],
        &[
            Command::UnwrapList(UnwrapList { container: "outer".into() }),
            Command::UnwrapList(UnwrapList { container: "inner".into() }),
        ],
        &[Command::SplitListItem(SplitListItem {
            block: "ip1".into(),
            offset: 1,
            new_item: "i1b".into(),
            right: "ip1b".into(),
            right_heading: None,
        })],
    )?;
    assert_eq!(order, ["before", "op1", "ip1", "ip1b", "ip2", "op2", "after"]);
    Ok(())
}

// ---------------------------------------------------------------------------
// Edits anchored on lifted blocks
// ---------------------------------------------------------------------------

/// After the race: root is `[lead?, q1, q1b, q2, q3, after]` with q1b and q3 lifted.
fn lifted_room(lead: bool) -> Result<(SharedRichProfile, Vec<RichReplica>)> {
    let mut children = vec![el("blockquote", "quote", vec![para("q1", "One"), para("q2", "Two")])];
    children.push(para("after", "A"));
    let (profile, mut r) = room(children)?;
    apply(
        &mut r[0],
        vec![Command::UnwrapBlockquote(UnwrapBlockquote { wrapper: "quote".into() })],
    )?;
    let mut peer = vec![split("q1", 1, "q1b"), split("q2", 1, "q3")];
    if lead {
        peer.push(Command::InsertHorizontalRule(InsertHorizontalRule {
            block: "lead".into(),
            parent: Some("quote".into()),
            before: Some("q1".into()),
        }));
    }
    apply(&mut r[1], peer)?;
    converge(&mut r)?;
    let mut expected = vec!["q1", "q1b", "q2", "q3", "after"];
    if lead {
        expected.insert(0, "lead");
    }
    assert_eq!(ids(&ast(&r[0])?), expected);
    Ok((profile, r))
}

#[test]
fn births_anchored_on_lifted_blocks_land_in_the_requested_slot() -> Result {
    let cases: Vec<(&str, Command, Vec<&str>)> = vec![
        (
            "paste before q3",
            Command::PasteBlocks(PasteBlocks {
                parent: None,
                before: Some("q3".into()),
                nodes: vec![para("pz", "Z")],
            }),
            vec!["q1", "q1b", "q2", "pz", "q3", "after"],
        ),
        (
            "paste before q1b",
            Command::PasteBlocks(PasteBlocks {
                parent: None,
                before: Some("q1b".into()),
                nodes: vec![para("pz", "Z"), para("pz2", "Y")],
            }),
            vec!["q1", "pz", "pz2", "q1b", "q2", "q3", "after"],
        ),
        (
            "insert before q3",
            Command::InsertBlocks(InsertBlocks {
                parent: None,
                before: Some("q3".into()),
                nodes: vec![para("pz", "Z")],
            }),
            vec!["q1", "q1b", "q2", "pz", "q3", "after"],
        ),
        (
            "page break before q1b",
            Command::InsertPageBreak(InsertPageBreak {
                block: "pb".into(),
                before: Some("q1b".into()),
            }),
            vec!["q1", "pb", "q1b", "q2", "q3", "after"],
        ),
        (
            "rule before q3",
            Command::InsertHorizontalRule(InsertHorizontalRule {
                block: "rz".into(),
                parent: None,
                before: Some("q3".into()),
            }),
            vec!["q1", "q1b", "q2", "rz", "q3", "after"],
        ),
    ];
    for (label, command, expected) in cases {
        let (profile, mut r) = lifted_room(false)?;
        r[2].apply(vec![command]).map_err(|error| format!("{label}: {error}"))?;
        assert_eq!(ids(&ast(&r[2])?), expected, "{label}");
        converge(&mut r)?;
        assert_eq!(ids(&ast(&r[0])?), expected, "{label}");
        for owner in &mut r {
            replay(&profile, owner)?;
        }
        // Undo of the edit keeps the settled projection unchanged apart from the birth.
        assert!(r[2].undo()?);
        converge(&mut r)?;
        assert_eq!(ids(&ast(&r[0])?), ["q1", "q1b", "q2", "q3", "after"], "{label}");
    }
    Ok(())
}

#[test]
fn a_lifted_rule_deleted_with_a_replacement_floor_takes_its_slot() -> Result {
    // `outer` keeps only the rule after C deletes q1, so deleting it needs a floor.
    let (profile, mut r) = room(vec![
        el("blockquote", "outer", vec![el("blockquote", "quote", vec![para("q1", "One")])]),
        para("after", "A"),
    ])?;
    apply(
        &mut r[0],
        vec![Command::UnwrapBlockquote(UnwrapBlockquote { wrapper: "quote".into() })],
    )?;
    apply(
        &mut r[1],
        vec![Command::InsertHorizontalRule(InsertHorizontalRule {
            block: "rule".into(),
            parent: Some("quote".into()),
            before: None,
        })],
    )?;
    apply(&mut r[2], vec![Command::DeleteBlock(DeleteBlock { block: "q1".into() })])?;
    converge(&mut r)?;
    assert_eq!(ids(find(&ast(&r[0])?, "outer").ok_or("outer")?), ["rule"]);
    let mut floor = para("floor", "");
    floor["children"] = json!([]);
    apply(
        &mut r[0],
        vec![Command::DeleteHorizontalRule(DeleteHorizontalRule {
            block: "rule".into(),
            replacement: Some(floor),
        })],
    )?;
    converge(&mut r)?;
    assert_eq!(ids(find(&ast(&r[0])?, "outer").ok_or("outer")?), ["floor"]);
    for owner in &mut r {
        replay(&profile, owner)?;
    }
    Ok(())
}

#[test]
fn a_document_paste_over_a_leading_lifted_block_replaces_the_whole_document() -> Result {
    let (profile, mut r) = lifted_room(true)?;
    let a = &mut r[0];
    a.enable_document_selection_guarded(&a.observe()?)?;
    let point = |offset| TextPoint { block: "after".into(), offset, affinity: Affinity::After };
    a.set_selection(Some(&Selection::TextRange { anchor: point(0), focus: point(1) }))?;
    let clip =
        a.copy_document_clipboard_guarded(&a.observe_document()?)?.ok_or("text copy")?.rich_json;
    a.select_document_guarded(&a.observe_document()?)?;
    assert!(a.paste_document_clipboard_namespace_json_guarded(
        &a.observe_document()?,
        &json!({"clipboardJson":clip,"prefix":"pasted"}).to_string()
    )?);
    let root = ast(a)?;
    assert_eq!(root["children"].as_array().ok_or("root")?.len(), 1);
    assert_eq!(root["children"][0]["children"], json!([{"kind":"text","text":"A","formats":[]}]));
    let checkpoint = a.document_checkpoint()?;
    let restored = profile.restore_document("room", &checkpoint)?;
    assert_eq!(restored.document_json(), r[0].document_json());
    Ok(())
}

#[test]
fn a_general_range_across_lifted_blocks_replaces_exactly() -> Result {
    let (profile, mut r) = lifted_room(false)?;
    let a = &mut r[2];
    a.enable_general_ranges_guarded(&a.observe()?)?;
    let point =
        |block: &str, offset| TextPoint { block: block.into(), offset, affinity: Affinity::After };
    a.set_selection(Some(&Selection::TextRange {
        anchor: point("q1b", 1),
        focus: point("q3", 1),
    }))?;
    let inserted: TextFragment =
        TextRun::try_new("X", FormatSet::try_from_formats(vec![])?)?.into();
    let plan = a.plan_general_selection_text_guarded(&a.observe()?, &inserted)?;
    let floors = (0..plan.empty_blocks().len())
        .map(|index| BlockId::try_new(format!("floor-{index}")))
        .collect::<std::result::Result<Vec<_>, _>>()?;
    assert!(a.replace_general_selection_text_guarded(&a.observe()?, &inserted, &floors)?);
    assert_eq!(text(a, "q1b")?, "nXo");
    let checkpoint = a.general_checkpoint()?;
    // Planned against lifted blocks: the general entry records the lowering revision.
    let journal: Value = serde_json::from_str(&checkpoint)?;
    let entry = journal["entries"]
        .as_array()
        .ok_or("entries")?
        .iter()
        .rfind(|entry| entry["kind"] == "general_range_v1")
        .ok_or("general entry")?;
    assert_eq!(entry["lowering"], 1);
    let restored = profile.restore_general("room", &checkpoint)?;
    assert_eq!(restored.document_json(), r[2].document_json());
    converge(&mut r)?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Journals written before the unwrap marker
// ---------------------------------------------------------------------------

const PRE_MARKER_PROFILE: &str = include_str!("fixtures/shared-unwrap-pre-marker/profile.json");
const PRE_MARKER_JOURNAL: &str = include_str!("fixtures/shared-unwrap-pre-marker/journal.json");
const PRE_MARKER_CURSORS: &str = include_str!("fixtures/shared-unwrap-pre-marker/cursors.json");

#[test]
fn a_pre_marker_journal_replays_to_the_same_documents() -> Result {
    let saved = PRE_MARKER_JOURNAL.strip_suffix('\n').ok_or("expected the terminal LF")?;
    let cursors: Vec<Value> = serde_json::from_str(PRE_MARKER_CURSORS)?;
    let profile = SharedRichProfile::from_standard_configuration_json_v4(PRE_MARKER_PROFILE)?;
    let mut owner = profile.restore("room", saved)?;
    assert_eq!(owner.checkpoint()?, saved);
    assert_eq!(owner.document_json(), cursors[0]["document"]);
    // An unwrap recorded without the marker keeps its original meaning: the peer's
    // concurrently split paragraph stays hidden until the unwrap is undone.
    assert!(find(&ast(&owner)?, "q3").is_none());
    for cursor in &cursors[1..] {
        let redo = cursor["step"] == "redo";
        assert!(if redo { owner.redo()? } else { owner.undo()? });
        assert_eq!(owner.document_json(), cursor["document"], "{}", cursor["step"]);
        let checkpoint = owner.checkpoint()?;
        owner = profile.restore("room", &checkpoint)?;
        assert_eq!(owner.checkpoint()?, checkpoint);
        assert_eq!(owner.document_json(), cursor["document"]);
    }
    // A later edit appends a current entry; the saved mix of old and new entries reopens.
    apply(
        &mut owner,
        vec![Command::InsertText(InsertText {
            block: "after".into(),
            offset: 5,
            text: "!".into(),
        })],
    )?;
    let future = owner.checkpoint()?;
    let mut reopened = profile.restore("room", &future)?;
    assert_eq!(reopened.checkpoint()?, future);
    assert_eq!(text(&reopened, "after")?, "After!");
    assert!(reopened.undo()?);
    assert_eq!(text(&reopened, "after")?, "After");
    Ok(())
}

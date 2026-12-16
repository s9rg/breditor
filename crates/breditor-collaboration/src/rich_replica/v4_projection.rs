//! Deterministic V4 projection repairs over a merged causal state (model 14 only).
//!
//! Every V4 invariant that two individually admitted concurrent edits can break is
//! repaired here, as a pure function of the converged replica, so every peer projects
//! the same admitted document. Repairs never delete causal state: they only choose how
//! retained content is shown, so later edits or selective Undo can make it visible
//! again. Local commands are still checked by complete native admission before
//! publication; these rules apply only where concurrency could combine valid edits
//! into an invalid document.
//!
//! - **Mention atomicity.** A maximal stretch carrying one equal mention value that is
//!   not whole copies of `@` + label (a concurrent insertion inside it, a partial
//!   concurrent deletion) is projected as plain text: the mention format is dropped on
//!   that stretch, the characters stay.
//! - **Bookmark uniqueness.** When several blocks carry the same bookmark name, the
//!   first in document (pre-)order keeps it; later blocks project without it.
//! - **Section summary first.** The first summary child of a section is moved to the
//!   front; any further summary projects as a paragraph; a section without a summary
//!   shows an empty derived summary, and an empty body shows the derived fallback
//!   paragraph (handled with the other container fallbacks).
//! - **Page break root-only.** Placement suspends incompatible moves; a page break
//!   that would still project below the document root is not shown.
//! - **Table caption last.** Rows keep their replicated order and the first caption
//!   paragraph is projected after every row (canonical, so appending a row after a
//!   caption is an ordinary edit); further caption candidates are not shown.
//! - **Document title first (V6).** The first title below the root (in replicated order)
//!   is projected first; any further title projects as a level-1 heading, and a title
//!   that would project inside a container is a level-1 heading too. Title text projects
//!   as plain text without line breaks, cut at 1024 bytes on a character boundary, so
//!   concurrent typing that overflows the bound stays causal but is not shown. A root
//!   holding only a title also shows the derived fallback paragraph after it.
//! - **Image link.** `image-link-new-window` without `image-href` is dropped, and a
//!   decorative image never projects a link (the accessible-name rule wins).
use super::model::virtual_id;
use serde_json::{Value, json};
use std::{cell::Cell, collections::BTreeSet};

thread_local! {
    static REPAIRS: Cell<usize> = const { Cell::new(0) };
}
pub(super) fn repaired() {
    REPAIRS.with(|count| count.set(count.get().saturating_add(1)));
}
/// Count the V4 repairs of one complete projection of `doc`.
/// # Errors
/// Projection failures propagate unchanged.
pub(super) fn repair_count(doc: &loro::LoroDoc) -> Result<usize, crate::Error> {
    let (value, count) = counted(|| super::materialize::envelope(doc));
    value.map(|_| count)
}
/// Run one projection and count the V4 repairs it applied.
///
/// A local command may never increase this count: repairs exist for concurrent
/// merges, not to make an invalid local edit look admitted.
pub(super) fn counted<T>(project: impl FnOnce() -> T) -> (T, usize) {
    let before = REPAIRS.with(Cell::get);
    let value = project();
    let after = REPAIRS.with(Cell::get);
    (value, after.wrapping_sub(before))
}

pub(super) const SUMMARY: &str = "breditor/details-summary";
const MENTION: &str = "breditor/mention";
const BOOKMARK: &str = "breditor/bookmark";

const MERGE_FIELD: &str = "breditor/merge-field";
const CROSS_REFERENCE: &str = "breditor/cross-reference";
const TEMPLATE_SLOT: &str = "breditor/template-slot";

/// The run's atomic unit literal: a mention, a V6 merge field or a cross-reference (never two).
fn mention_of(run: &Value) -> Option<&Value> {
    run["formats"].as_array()?.iter().find(|format| {
        format["type"] == MENTION
            || format["type"] == MERGE_FIELD
            || format["type"] == CROSS_REFERENCE
    })
}

/// Strip the mention format from every stretch that is not whole `{prefix}label` units.
pub(super) fn repair_mentions(runs: &mut Vec<Value>) {
    let mut start = 0;
    while start < runs.len() {
        let Some(value) = mention_of(&runs[start]).cloned() else {
            start += 1;
            continue;
        };
        let mut end = start + 1;
        while end < runs.len() && mention_of(&runs[end]) == Some(&value) {
            end += 1;
        }
        let text: String =
            runs[start..end].iter().filter_map(|run| run["text"].as_str()).collect::<String>();
        // V6 stores the trigger prefix; V4/V5 mentions are always `@`. A merge field's unit
        // is exactly its label.
        let kind = value["type"].clone();
        let unit = if kind == MERGE_FIELD {
            value["properties"]["breditor/field-label"].as_str().map(str::to_owned)
        } else if kind == CROSS_REFERENCE {
            value["properties"]["breditor/xref-cached"].as_str().map(str::to_owned)
        } else {
            let prefix = value["properties"]["breditor/mention-prefix"].as_str().unwrap_or("@");
            value["properties"]["breditor/mention-label"]
                .as_str()
                .map(|label| format!("{prefix}{label}"))
        };
        let whole = unit.is_some_and(|unit| {
            !text.is_empty()
                && text.len().is_multiple_of(unit.len())
                && text == unit.repeat(text.len() / unit.len())
        });
        if !whole {
            repaired();
            for run in &mut runs[start..end] {
                if let Some(formats) = run["formats"].as_array_mut() {
                    formats.retain(|format| format["type"] != kind);
                }
            }
        }
        start = end;
    }
    merge_equal_runs(runs);
}

fn merge_equal_runs(runs: &mut Vec<Value>) {
    let mut merged: Vec<Value> = Vec::with_capacity(runs.len());
    for run in runs.drain(..) {
        if let Some(prior) = merged.last_mut()
            && prior["formats"] == run["formats"]
        {
            let text = format!(
                "{}{}",
                prior["text"].as_str().unwrap_or_default(),
                run["text"].as_str().unwrap_or_default()
            );
            prior["text"] = json!(text);
        } else {
            merged.push(run);
        }
    }
    *runs = merged;
}

/// First summary first; later summaries become paragraphs; a missing one is derived.
/// Page breaks are never projected inside a section.
pub(super) fn order_details(block: &str, children: &mut Vec<Value>) {
    children.retain(|child| {
        let keep = child["type"] != "breditor/page-break";
        if !keep {
            repaired();
        }
        keep
    });
    let first = children.iter().position(|child| child["type"] == SUMMARY);
    if first.is_none_or(|index| index != 0) {
        repaired();
    }
    let summary = if let Some(index) = first {
        children.remove(index)
    } else {
        json!({"kind":"element","type":SUMMARY,"entityId":null,
            "properties":{"breditor/block-id":virtual_id("details-summary",&[block])},"children":[]})
    };
    for child in children.iter_mut() {
        if child["type"] == SUMMARY {
            repaired();
            child["type"] = json!("breditor/paragraph");
        }
    }
    children.insert(0, summary);
}

pub(super) const TITLE: &str = "breditor/document-title";

/// V6 slice 18: remove the root-placed notes in placement order; a later note repeating an
/// earlier note identity is dropped (a repair).
pub(super) fn take_notes(children: &mut Vec<Value>) -> Vec<Value> {
    let mut notes = Vec::new();
    let mut seen = std::collections::BTreeSet::new();
    children.retain(|child| {
        if child["type"] != "breditor/note" {
            return true;
        }
        let id = child["properties"]["breditor/note-id"].as_str().unwrap_or_default().to_owned();
        if seen.insert(id) {
            notes.push(child.clone());
        } else {
            repaired();
        }
        false
    });
    notes
}

/// A title out of its place is an ordinary level-1 heading (kind and rank only).
pub(super) fn title_as_heading(node: &mut Value) {
    if node["type"] == TITLE {
        repaired();
        node["type"] = json!("breditor/heading");
        node["properties"]["breditor/level"] = json!(1);
    }
}

/// The first root title first; later titles become level-1 headings.
pub(super) fn order_document_title(children: &mut Vec<Value>) {
    let Some(first) = children.iter().position(|child| child["type"] == TITLE) else { return };
    let title = children.remove(first);
    if first != 0 {
        repaired();
    }
    for child in children.iter_mut() {
        title_as_heading(child);
    }
    children.insert(0, title);
}

/// V6: a title is root-only; one projected inside a container is a level-1 heading.
pub(super) fn title_in_container(
    depth: usize,
    kind: &mut String,
    properties: &mut serde_json::Map<String, Value>,
) {
    if kind == TITLE && depth > 0 {
        repaired();
        *kind = "breditor/heading".into();
        properties.insert("breditor/level".into(), json!(1));
    }
}

/// Title text: one plain run, no line breaks, at most 1024 bytes (cut on a char boundary).
pub(super) fn project_title_text(kind: &str, runs: &mut Vec<Value>) {
    if kind != TITLE {
        return;
    }
    let raw: String = runs.iter().filter_map(|run| run["text"].as_str()).collect();
    let formatted = runs.iter().any(|run| run["formats"].as_array().is_some_and(|f| !f.is_empty()));
    let mut text: String = raw.chars().filter(|c| !matches!(c, '\n' | '\r')).collect();
    let limit = breditor_core::rich_content::RICH_DOCUMENT_TITLE_MAX_BYTES;
    if text.len() > limit {
        let mut end = limit;
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        text.truncate(end);
    }
    if formatted || text != raw {
        repaired();
    }
    *runs = if text.is_empty() {
        vec![]
    } else {
        vec![json!({"kind":"text","text":text,"formats":[]})]
    };
}

/// Keep rows in replicated order and return the single trailing caption, if any.
/// Only a second caption candidate (or any other non-row child) counts as a repair.
pub(super) fn take_table_caption(children: &mut Vec<Value>) -> Option<Value> {
    let mut caption = None;
    let mut misplaced = false;
    children.retain(|child| {
        // Rows are always projected before the caption: a row appended "at the end"
        // after a caption is canonical, not a repair (as in the local V4 grammar).
        if child["type"] == "breditor/table-row" {
            return true;
        }
        if caption.is_none() && child["type"] == "breditor/paragraph" {
            caption = Some(child.clone());
        } else {
            misplaced = true;
        }
        false
    });
    if misplaced {
        repaired();
    }
    caption
}

/// Image link pair repairs: a lone new-window flag or a link on a decorative image.
pub(super) fn repair_image_link(properties: &mut serde_json::Map<String, Value>) {
    if properties.get("breditor/decorative") == Some(&Value::Bool(true))
        && properties.remove("breditor/image-href").is_some()
    {
        repaired();
    }
    if !properties.contains_key("breditor/image-href")
        && properties.remove("breditor/image-link-new-window").is_some()
    {
        repaired();
    }
}

/// Every V4 per-node property rule of the projection.
pub(super) fn project_properties(kind: &str, properties: &mut serde_json::Map<String, Value>) {
    project_list_numbering(kind, properties);
    // A summary carries no block layout. An unwrapped summary is a paragraph that may own
    // layout; if a later Undo makes it a summary again, the values stay causal, unprojected.
    if kind == SUMMARY {
        properties.retain(|name, _| !super::layout_fields::is_property(name));
    }
    if kind == "breditor/image" {
        repair_image_link(properties);
    }
}

/// Numbering properties (including V6 legal numbering) belong only to ordered lists (and the
/// V6 bullet marker only to bullet lists, the V6 item ordinal only to list items); a concurrent kind change keeps
/// them causal (for selective Undo) but never projects them.
pub(super) fn project_list_numbering(kind: &str, properties: &mut serde_json::Map<String, Value>) {
    if kind != "breditor/ordered-list" {
        properties.remove("breditor/list-style");
        properties.remove("breditor/list-reversed");
        properties.remove("breditor/list-legal");
    }
    if kind != "breditor/bullet-list" {
        properties.remove("breditor/bullet-style");
    }
    if kind != "breditor/list-item" {
        properties.remove("breditor/list-item-value");
    }
}

/// V6 slice 19: template slots never nest and their names are unique. A slot inside another
/// slot, or whose name an earlier slot (in document pre-order) already uses, projects as its
/// content in place; the causal slot stays, so Undo or a rename can show it again. A slot holds
/// a quote's flow, so where its parent admits less (a whiteboard outside the document, quote,
/// section, HTML block or slot; a table in a note body) that child is not projected either.
pub(super) fn repair_slots(nodes: &mut Vec<Value>) {
    fn admits(parent: &str, child: &Value) -> bool {
        match child["type"].as_str() {
            Some("breditor/whiteboard") => matches!(
                parent,
                "breditor/document"
                    | "breditor/blockquote"
                    | "breditor/details"
                    | "breditor/html-block"
                    | TEMPLATE_SLOT
            ),
            Some("breditor/table") => parent != "breditor/note",
            _ => true,
        }
    }
    fn visit(parent: &str, nodes: &mut Vec<Value>, inside: bool, seen: &mut BTreeSet<String>) {
        let mut index = 0;
        while index < nodes.len() {
            if nodes[index]["kind"] != "element" {
                index += 1;
                continue;
            }
            let slot = nodes[index]["type"] == TEMPLATE_SLOT;
            let name = nodes[index]["properties"]["breditor/slot-name"].as_str().map(str::to_owned);
            if slot && (inside || name.as_ref().is_some_and(|name| seen.contains(name))) {
                repaired();
                let children: Vec<Value> = nodes[index]["children"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|child| admits(parent, child))
                    .cloned()
                    .collect();
                nodes.splice(index..=index, children);
                continue;
            }
            if slot && let Some(name) = name {
                seen.insert(name);
            }
            let kind = nodes[index]["type"].as_str().unwrap_or_default().to_owned();
            if let Some(children) = nodes[index].get_mut("children").and_then(Value::as_array_mut) {
                visit(&kind, children, inside || slot, seen);
            }
            index += 1;
        }
    }
    visit("breditor/document", nodes, false, &mut BTreeSet::new());
}

/// Document-order uniqueness of bookmark names over the projected tree. A block bookmark
/// whose name a V6 inline anchor also carries (concurrent edits) is dropped too: a name is
/// a block bookmark or an inline anchor, never both.
pub(super) fn dedupe_bookmarks(nodes: &mut [Value]) {
    fn anchors(node: &Value, out: &mut BTreeSet<String>) {
        for child in node["children"].as_array().into_iter().flatten() {
            if child["kind"] == "element" {
                anchors(child, out);
                continue;
            }
            for format in child["formats"].as_array().into_iter().flatten() {
                if format["type"] == breditor_core::rich_content::RICH_BOOKMARK_ANCHOR_FORMAT
                    && let Some(name) = format["properties"]
                        [breditor_core::rich_content::RICH_BOOKMARK_ANCHOR_NAME_PROPERTY]
                        .as_str()
                {
                    out.insert(name.to_owned());
                }
            }
        }
    }
    fn visit(node: &mut Value, seen: &mut BTreeSet<String>) {
        if let Some(properties) = node["properties"].as_object_mut()
            && let Some(name) = properties.get(BOOKMARK).and_then(Value::as_str).map(str::to_owned)
            && !seen.insert(name)
        {
            repaired();
            properties.remove(BOOKMARK);
        }
        if let Some(children) = node.get_mut("children").and_then(Value::as_array_mut) {
            for child in children {
                if child["kind"] == "element" {
                    visit(child, seen);
                }
            }
        }
    }
    let mut seen = BTreeSet::new();
    for node in nodes.iter() {
        anchors(node, &mut seen);
    }
    for node in nodes {
        visit(node, &mut seen);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn run(text: &str, formats: &Value) -> Value {
        json!({"kind":"text","text":text,"formats":formats})
    }
    fn mention(label: &str) -> Value {
        json!({"type":MENTION,"properties":{"breditor/mention-id":"u","breditor/mention-kind":"user","breditor/mention-label":label}})
    }
    fn block(id: &str, kind: &str) -> Value {
        json!({"kind":"element","type":kind,"properties":{"breditor/block-id":id},"children":[]})
    }
    #[test]
    fn split_merge_fields_become_plain_text_and_conflicting_slots_show_their_content() {
        let field = json!({"type":MERGE_FIELD,"properties":{"breditor/field-label":"Name","breditor/field-name":"n"}});
        let mut runs = vec![run("NameName", &json!([field])), run("!", &json!([]))];
        let original = runs.clone();
        let ((), count) = counted(|| repair_mentions(&mut runs));
        assert_eq!((runs, count), (original, 0));
        let mut runs =
            vec![run("Na", &json!([field])), run("!", &json!([])), run("me", &json!([field]))];
        let ((), count) = counted(|| repair_mentions(&mut runs));
        assert_eq!((runs, count), (vec![run("Na!me", &json!([]))], 2));
        let slot = |id: &str, name: &str, children: Vec<Value>| json!({"kind":"element","type":TEMPLATE_SLOT,"properties":{"breditor/block-id":id,"breditor/slot-name":name,"breditor/slot-label":"L"},"children":children});
        let mut nodes = vec![
            slot(
                "a",
                "x",
                vec![
                    block("p", "breditor/paragraph"),
                    slot("b", "y", vec![block("q", "breditor/paragraph")]),
                ],
            ),
            slot("c", "x", vec![block("r", "breditor/paragraph")]),
        ];
        let ((), count) = counted(|| repair_slots(&mut nodes));
        assert_eq!(count, 2);
        assert_eq!(nodes.len(), 2);
        assert_eq!(nodes[0]["children"][1]["properties"]["breditor/block-id"], "q");
        assert_eq!(nodes[1]["properties"]["breditor/block-id"], "r");
        // A dissolved slot keeps only what its parent admits.
        let cell = |children: Vec<Value>| {
            let mut cell = block("cell", "breditor/table-cell");
            cell["children"] = Value::Array(children);
            cell
        };
        let mut nodes = vec![
            slot("a", "x", vec![block("p", "breditor/paragraph")]),
            cell(vec![slot(
                "b",
                "x",
                vec![block("q", "breditor/paragraph"), block("w", "breditor/whiteboard")],
            )]),
        ];
        let ((), count) = counted(|| repair_slots(&mut nodes));
        assert_eq!(count, 1);
        assert_eq!(nodes[1]["children"], json!([block("q", "breditor/paragraph")]));
    }
    #[test]
    fn whole_mention_units_survive_and_partial_stretches_become_plain_text() {
        let bold = json!({"type":"breditor/strong","properties":{}});
        let mut runs = vec![
            run("@A", &json!([bold, mention("Ann")])),
            run("nn@Ann", &json!([mention("Ann")])),
            run(" ", &json!([])),
        ];
        let original = runs.clone();
        let ((), count) = counted(|| repair_mentions(&mut runs));
        assert_eq!((runs, count), (original, 0));
        let mut runs = vec![
            run("x", &json!([])),
            run("@Azznn", &json!([mention("Ann")])),
            run("y", &json!([])),
        ];
        let ((), count) = counted(|| repair_mentions(&mut runs));
        assert_eq!(count, 1);
        assert_eq!(runs, vec![run("x@Azznny", &json!([]))]);
    }
    #[test]
    fn prefixed_v6_mention_units_use_their_stored_prefix() {
        let ticket = json!({"type":MENTION,"properties":{"breditor/mention-id":"t","breditor/mention-kind":"ticket","breditor/mention-label":"T-7","breditor/mention-prefix":"#"}});
        let mut runs = vec![run("#T-7#T-7", &json!([ticket]))];
        let original = runs.clone();
        let ((), count) = counted(|| repair_mentions(&mut runs));
        assert_eq!((runs, count), (original, 0));
        // The `@` spelling of a `#` mention is not a whole unit.
        let mut runs = vec![run("@T-7", &json!([ticket]))];
        let ((), count) = counted(|| repair_mentions(&mut runs));
        assert_eq!((runs, count), (vec![run("@T-7", &json!([]))], 1));
    }
    #[test]
    fn sections_tables_images_and_bookmarks_repair_deterministically() {
        let mut children =
            vec![block("b", "breditor/paragraph"), block("s", SUMMARY), block("t", SUMMARY)];
        let ((), count) = counted(|| order_details("sec", &mut children));
        assert_eq!(count, 2);
        let kinds: Vec<_> = children.iter().map(|c| c["type"].clone()).collect();
        assert_eq!(
            kinds,
            [json!(SUMMARY), json!("breditor/paragraph"), json!("breditor/paragraph")]
        );
        let mut empty = vec![];
        order_details("sec", &mut empty);
        assert_eq!(
            empty[0]["properties"]["breditor/block-id"],
            json!(virtual_id("details-summary", &["sec"]))
        );
        let mut rows = vec![
            block("cap", "breditor/paragraph"),
            block("r", "breditor/table-row"),
            block("cap2", "breditor/paragraph"),
        ];
        let (caption, count) = counted(|| take_table_caption(&mut rows));
        assert_eq!(count, 1);
        assert_eq!(
            caption.map(|c| c["properties"]["breditor/block-id"].clone()),
            Some(json!("cap"))
        );
        assert_eq!(rows.len(), 1);
        let mut rows = vec![block("cap", "breditor/paragraph"), block("r", "breditor/table-row")];
        let (_, count) = counted(|| take_table_caption(&mut rows));
        assert_eq!(count, 0, "a row after the caption is canonical, not a repair");
        let mut image = serde_json::Map::new();
        image.insert("breditor/decorative".into(), json!(true));
        image.insert("breditor/image-href".into(), json!("https://example.com/"));
        image.insert("breditor/image-link-new-window".into(), json!(true));
        repair_image_link(&mut image);
        assert!(!image.contains_key("breditor/image-href"));
        assert!(!image.contains_key("breditor/image-link-new-window"));
        let mut tree = vec![block("one", "breditor/paragraph"), block("two", "breditor/heading")];
        for node in &mut tree {
            node["properties"]["breditor/bookmark"] = json!("same");
        }
        dedupe_bookmarks(&mut tree);
        assert_eq!(tree[0]["properties"]["breditor/bookmark"], "same");
        assert!(tree[1]["properties"].get("breditor/bookmark").is_none());
    }
}

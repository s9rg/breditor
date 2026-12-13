//! Whiteboard violations that can arise only after independently admitted edits merge.
use crate::Error;
use breditor_core::rich_content::{
    RICH_WHITEBOARD_ARROW_TEXT_BYTES, RICH_WHITEBOARD_OBJECTS, RICH_WHITEBOARD_STROKE_POINTS,
    RICH_WHITEBOARD_TEXT_BYTES,
};
use serde_json::{Map, Value, json};
use std::collections::BTreeSet;

const OBJECT: &str = "breditor/object-id";
const KIND: &str = "breditor/object-kind";

/// Preserve the first placements within the size and uniqueness limits. Hidden objects stay
/// causal, so a later removal can bring them back. Attachment repair is projection-only.
pub(super) fn project_objects(objects: &mut Vec<Value>) -> Result<(), Error> {
    let mut ids = BTreeSet::new();
    let mut targets = BTreeSet::new();
    let mut accepted = Vec::new();
    let mut points = 0;
    for object in std::mem::take(objects) {
        if accepted.len() == RICH_WHITEBOARD_OBJECTS {
            break;
        }
        let properties =
            object["properties"].as_object().ok_or(Error::Contract("whiteboard properties"))?;
        let id = properties
            .get(OBJECT)
            .and_then(Value::as_str)
            .ok_or(Error::Contract("whiteboard object identity"))?;
        let kind = properties
            .get(KIND)
            .and_then(Value::as_str)
            .ok_or(Error::Contract("whiteboard object kind"))?;
        let count = properties
            .get("breditor/path")
            .and_then(Value::as_array)
            .map_or(0, |path| path.len() / 2);
        if points + count > RICH_WHITEBOARD_STROKE_POINTS || !ids.insert(id.to_owned()) {
            continue;
        }
        points += count;
        if kind != "arrow" {
            targets.insert(id.to_owned());
        }
        accepted.push(object);
    }
    for object in &mut accepted {
        let properties =
            object["properties"].as_object_mut().ok_or(Error::Contract("whiteboard properties"))?;
        if properties.get(KIND).and_then(Value::as_str) == Some("arrow") {
            for field in ["breditor/arrow-start", "breditor/arrow-end"] {
                let endpoint = properties
                    .get_mut(field)
                    .and_then(Value::as_object_mut)
                    .ok_or(Error::Contract("whiteboard arrow endpoint"))?;
                if let Some(target) = endpoint.get("object").and_then(Value::as_str)
                    && !targets.contains(target)
                {
                    endpoint.remove("object");
                    endpoint.remove("anchor");
                }
            }
        }
    }
    *objects = accepted;
    Ok(())
}

pub(super) fn project_text(
    properties: &Map<String, Value>,
    runs: &mut Vec<Value>,
) -> Result<(), Error> {
    let limit = match properties.get(KIND).and_then(Value::as_str) {
        Some("arrow") => RICH_WHITEBOARD_ARROW_TEXT_BYTES,
        Some("stroke") => 0,
        _ => RICH_WHITEBOARD_TEXT_BYTES,
    };
    let mut text = String::new();
    for run in runs.iter() {
        let run = run["text"].as_str().ok_or(Error::Contract("whiteboard text run"))?;
        let mut end = run.len().min(limit.saturating_sub(text.len()));
        while !run.is_char_boundary(end) {
            end -= 1;
        }
        text.push_str(&run[..end]);
        if end != run.len() {
            break;
        }
    }
    *runs = if text.is_empty() {
        vec![]
    } else {
        vec![json!({"kind":"text","text":text,"formats":[]})]
    };
    Ok(())
}
